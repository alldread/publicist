#!/usr/bin/env node
/**
 * week-push.mjs: the one script that puts an approved batch on the calendar. It reads the
 * second gate's folder and the project's posting rules and does the whole of scheduling:
 * the calendar, the keyword rules, the text for each channel, a dry run, the real booking,
 * and a read back from Buffer. Nothing about scheduling is worked out by hand in the session.
 *
 *   week-push.mjs check <gateDir> --client <slug>                 is the review data complete enough to post from?
 *   week-push.mjs plan  <gateDir> --client <slug> [--after-last]  print the calendar it would book; books nothing
 *   week-push.mjs dry   <gateDir> --client <slug> [--after-last]  every Buffer call checked, nothing created
 *   week-push.mjs real  <gateDir> --client <slug> [--after-last]  book it. Refuses without a clean dry run of the SAME plan
 *
 * What it will not do:
 *   - schedule anything without a selections.json submitted from the review page (the page stamps it);
 *     an approval typed in chat is not a pick list;
 *   - post a creative to a channel the project's matrix does not give it;
 *   - put a link in an Instagram caption, or "link in bio" on Facebook;
 *   - book a skip day, or a day that already holds a scheduled post on the main channel;
 *   - run for real twice: a second `real` books only what is not booked yet, never a second copy.
 *
 *   --after-last          start the day after the last post already scheduled (the run that starts by itself).
 *                         Default: tomorrow in the project's timezone, stepping around days already taken.
 *   --start YYYY-MM-DD    start on this day instead.
 *   --max-days N          schedule at most N days; the rest become extras (drafts dated the last day).
 *   --allow-chat-approval accept a selections.json without the page's stamp. Only when the owner said in this
 *                         session exactly which ones to post.
 *
 * Files it writes in <gateDir>: push-plan.json (the calendar and every Buffer call), push-results-dry.json,
 * push-results-real.json (the Buffer post ids). The run reads those for the ledger and the hub note.
 * Rules: rules/posting.md. Tests: tests/week-push.test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getKey, loadProject, projectGet, projectKey, moduleOn, bufferCmd, cacheDir, wantsHelp } from '../lib/env.mjs';
import { offsetAt, todayIn, addDays, arrange } from './schedule.mjs';
import { verifyStamp } from '../modules/publish/approval.mjs';
import { trialBufferIds } from '../modules/loops/trial-ids.mjs';
import { TEXT_KINDS } from '../modules/text-posts/push.mjs';

const SELF = path.dirname(fileURLToPath(import.meta.url));
const USAGE = 'usage: week-push.mjs <check|plan|dry|real> <gateDir> --client <slug> [--after-last] [--start YYYY-MM-DD] [--max-days N] [--allow-chat-approval]';
export const KINDS = ['clip', 'reel', 'ig-carousel', 'ig-image'];
/** Kinds a review gate can carry that week-push never books: each has its own poster, which checks the same stamp. */
export const OTHER_POSTERS = {
  'long-video': 'publish it with modules/publish/youtube.mjs upload (see docs/publish.md)',
  episode: 'publish it with modules/publish/podcast/release.mjs (see /podcast)',
  recut: 'the clip loop posts it (see /cliploop)',
  ...Object.fromEntries(TEXT_KINDS.map(k => [k, 'book it with modules/text-posts/push.mjs (see /posts book)'])),
};
const MATRIX_KEY = { clip: 'clip', reel: 'silent_reel', 'ig-carousel': 'carousel', 'ig-image': 'static' };
const MODES = ['auto', 'notify', 'draft'];
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const weekdayOf = ymd => { const [Y, M, D] = ymd.split('-').map(Number); return DAYS[new Date(Date.UTC(Y, M - 1, D)).getUTCDay()]; };

// ---- the channel table (rules/posting.md section 3) ---------------------------------------------------------

/** kind -> { channel: mode }, the default table with the project's `posting.matrix` laid over it. */
export function matrixFor(posting = {}, channels = {}) {
  const clipCh = posting.clip_channels || ['instagram', 'facebook', 'youtube'];
  const base = {
    clip: Object.fromEntries(clipCh.map(c => [c, 'auto'])),
    silent_reel: { instagram: 'notify' },
    carousel: { instagram: 'notify', facebook: 'auto' },
    static: { instagram: 'auto', facebook: 'auto' },
  };
  const over = posting.matrix || {};
  for (const k of Object.keys(base)) if (over[k]) base[k] = k === 'clip' ? { ...base.clip, ...over[k] } : { ...over[k] };
  // a clip goes to exactly the project's clip channels, whatever else the matrix names
  base.clip = Object.fromEntries(Object.entries(base.clip).filter(([c]) => clipCh.includes(c)));
  for (const k of Object.keys(base)) {
    for (const [c, mode] of Object.entries(base[k])) {
      if (!MODES.includes(mode)) throw new Error(`posting.matrix.${k}.${c} is "${mode}"; use auto, notify or draft`);
      if (!channels[c]) delete base[k][c];                              // a channel the project does not have
    }
  }
  return base;
}

const CH_KEY = t => { const x = String(t || '').toLowerCase().trim().split(/\s+/)[0] || ''; return x === 'ig' || x.startsWith('insta') ? 'instagram' : x === 'fb' || x.startsWith('face') ? 'facebook' : x === 'tt' || x.startsWith('tik') ? 'tiktok' : x === 'yt' || x.startsWith('you') ? 'youtube' : x.startsWith('linked') ? 'linkedin' : x === 'x' || x.startsWith('twit') ? 'twitter' : null; };
/** The channels named in a label like "instagram + facebook" (the reviewer's edit at the gate). */
export const channelsIn = label => [...new Set(String(label || '').replace(/\(.*?\)/g, '').split(/[+,]/).map(CH_KEY).filter(Boolean))];

/** The pushes one creative gets. The reviewer's channel edit can remove channels from the table, never add one. */
export function pushesFor(kind, matrix, { channelLabel = null, draft = false, fileCount = 1 } = {}) {
  const row = matrix[MATRIX_KEY[kind]]; if (!row) throw new Error(`unknown kind "${kind}" (expected ${KINDS.join(', ')})`);
  const keep = channelsIn(channelLabel);
  const names = Object.keys(row).filter(c => !keep.length || keep.includes(c) || !Object.keys(row).some(x => keep.includes(x)));
  return names.map(channel => {
    let type = null;
    if (channel === 'instagram') type = kind === 'clip' || kind === 'reel' ? 'reel' : fileCount > 1 ? 'carousel' : 'post';
    else if (channel === 'facebook' && kind !== 'clip' && kind !== 'reel') type = fileCount > 1 ? 'carousel' : 'post';
    return { channel, type, mode: draft ? 'draft' : row[channel] };
  });
}

// ---- the words each channel carries (rules/posting.md section 6) ------------------------------------------

const KW_LINE = /\bComment\s+["“]?([A-Z0-9]{3,})["”]?\b/;
/** Take the keyword sentence out of a caption. `ctaLines` are every lead magnet's own lines. */
export function splitKeyword(caption, ctaLines = []) {
  const lines = String(caption || '').split('\n');
  const known = new Set(ctaLines.map(l => l.trim()));
  const i = lines.findIndex(l => known.has(l.trim()) || KW_LINE.test(l));
  return i < 0 ? { body: String(caption || '').trim(), kw: null } : { body: lines.filter((_, j) => j !== i).join('\n').replace(/\n{3,}/g, '\n\n').trim(), kw: lines[i].trim() };
}
/** Put a keyword sentence into a caption: after the text, before a trailing hashtag line. */
export function withKeyword(body, line) {
  const lines = String(body).trim().split('\n');
  const tagAt = lines.length > 1 && /^\s*(#\w+\s*)+$/.test(lines.at(-1)) ? lines.length - 1 : -1;
  if (tagAt < 0) return `${String(body).trim()}\n\n${line}`;
  return `${lines.slice(0, tagAt).join('\n').trim()}\n\n${line}\n\n${lines[tagAt]}`;
}
const plainAddress = url => String(url || '').replace(/^https?:\/\//i, '').replace(/\/$/, '');

/**
 * The text one creative carries on each channel. `magnet` is the project's lead magnet row or null.
 * `rotation` picks which of the magnet's lines to use when the reviewer swapped the magnet in.
 */
export function textsFor(c, { magnet = null, ctaLines = [], rotation = 0, facebookLink = '' } = {}) {
  let { body, kw } = splitKeyword(c.caption, ctaLines);
  const lines = (magnet && magnet.cta_lines) || [];
  if (!magnet) kw = null;
  else if (!kw || !new RegExp(`\\b${magnet.keyword}\\b`).test(kw)) kw = lines.length ? lines[rotation % lines.length] : `Comment ${magnet.keyword} and I will send it to you.`;
  const noBio = s => (facebookLink ? s.replace(/\b(the\s+)?link\s+(is\s+)?in\s+(my\s+|the\s+)?bio\b/gi, facebookLink) : s);
  const t = { instagram: magnet ? withKeyword(body, kw) : body, firstComment: magnet ? kw : '' };
  t.facebook = noBio(magnet && magnet.landing_url ? `${body}\n\n${magnet.fb_lead || `${magnet.label} is here:`} ${magnet.landing_url}` : body);
  t.youtube = magnet && magnet.landing_url ? `${body}\n\n${magnet.landing_url}` : body;
  t.tiktok = magnet && magnet.landing_url ? `${body}\n\n${magnet.label} is at ${plainAddress(magnet.landing_url)}` : body;
  t.linkedin = t.facebook; t.twitter = body;
  t.youtubeTitle = c.ytTitle || '';
  return t;
}

// ---- the calendar (rules/posting.md section 4) -------------------------------------------------------------

/** One post a day from `start`, skipping the project's skip days and days that already hold a post. */
export function assignDays(count, { start, skip = [], taken = [] }) {
  if (DAYS.every(d => skip.includes(d))) throw new Error('every day of the week is a skip day');
  const busy = new Set(taken); const days = []; let d = start;
  for (let guard = 0; days.length < count && guard < 800; guard++, d = addDays(d, 1)) { if (skip.includes(weekdayOf(d)) || busy.has(d)) continue; days.push(d); }
  return days;
}

/**
 * The keyword rules over the scheduled order (section 6). Returns { keep: Set(id), dropped: [{id, keyword, why}] }.
 * rows: [{ id, kind, magnetId, keyword, pinned, draft }] in posting order, extras last.
 * About one scheduled post in three carries a keyword, never two in a row, never on a silent reel, extras carry
 * none unless the reviewer set one. A keyword the reviewer chose at the gate is always kept.
 */
export function rotateMagnets(rows) {
  const keep = new Set(), dropped = [];
  const scheduled = rows.filter(r => !r.draft);
  const cap = Math.max(1, Math.ceil(scheduled.length / 3));
  let used = scheduled.filter(r => r.magnetId && r.pinned && r.kind !== 'reel').length;
  let prev = null;                                                     // the keyword on the scheduled post before this one
  for (const r of rows) {
    if (!r.magnetId) { if (!r.draft) prev = null; continue; }
    const drop = why => { dropped.push({ id: r.id, keyword: r.keyword, why }); if (!r.draft) prev = null; };
    if (r.kind === 'reel') { drop('a silent reel never carries a keyword'); continue; }
    if (r.draft) { if (r.pinned) keep.add(r.id); else drop('extras carry none unless the reviewer sets one at the gate'); continue; }
    if (r.pinned) { keep.add(r.id); prev = r.magnetId; continue; }     // the reviewer's choice wins
    if (prev) { drop('the post before it already carries a keyword'); continue; }
    if (used >= cap) { drop(`about one post in three carries a keyword (${cap} of ${scheduled.length} this batch)`); continue; }
    keep.add(r.id); used++; prev = r.magnetId;
  }
  return { keep, dropped };
}

export const planHash = plan => crypto.createHash('sha256').update(JSON.stringify(plan.map(p => [p.id, p.channel, p.type, p.mode, p.when, p.text, p.title || '', p.firstComment || '', p.files]))).digest('hex').slice(0, 16);

// ---- checks -----------------------------------------------------------------------------------------------

/** Posting problems in the review data, as plain lines. `gate.mjs check` covers the rest. Empty = ready. */
export function checkData(data, { gateDir = null, exists = fs.existsSync, matrix = null } = {}) {
  const out = []; const ids = new Set();
  if (!Array.isArray(data?.creatives) || !data.creatives.length) return ['data.json has no creatives'];
  const wantsYoutube = !!(matrix && matrix.clip && matrix.clip.youtube);
  for (const c of data.creatives) {
    const who = c.id || '(no id)';
    if (!c.id) out.push('a creative has no id'); else if (ids.has(c.id)) out.push(`${who}: the id is used twice`); ids.add(c.id);
    if (OTHER_POSTERS[c.kind]) continue;
    if (!KINDS.includes(c.kind)) { out.push(`${who}: kind "${c.kind}" is not one of ${KINDS.join(', ')} (an animated text reel is "reel", never "clip")`); continue; }
    if (!String(c.caption || '').trim()) out.push(`${who}: no caption`);
    let files = [];
    try { files = filesOf(c, gateDir || ''); } catch (e) { out.push(e.message); }
    for (const f of files) if (!/^https?:/.test(f) && gateDir && !exists(f)) out.push(`${who}: the file to post is missing: ${f}`);
    if (c.kind === 'clip') {
      if (!(Number(c.duration) > 0)) out.push(`${who}: no duration`);
      if (wantsYoutube && !String(c.ytTitle || '').trim()) out.push(`${who}: no ytTitle for the YouTube Short (100 characters or fewer)`);
      if (String(c.ytTitle || '').length > 100) out.push(`${who}: the ytTitle is ${String(c.ytTitle).length} characters; the limit is 100`);
    }
    if (c.kind === 'reel' && c.magnet) out.push(`${who}: a silent reel never carries a lead magnet`);
    if ('defaultTime' in c) out.push(`${who}: remove defaultTime; times are set by the calendar, not per creative`);
  }
  return out;
}

/** The files that get posted for a creative: its full quality file when it names one, else the gate folder's copy. */
export function filesOf(c, gateDir, pick = null) {
  const full = c.fullFiles || (c.fullFile ? [c.fullFile] : null);
  if (Array.isArray(c.variants) && c.variants.length >= 2) {
    const v = c.variants.find(x => x.label === pick) || c.variants[0];
    return [v.fullFile || path.join(gateDir, String(v.file).split('#')[0])];
  }
  if (full) return full;
  if (!Array.isArray(c.assets) || !c.assets.length) throw new Error(`${c.id}: no assets, so nothing to post`);
  return c.assets.map(a => (/^https?:/.test(a) ? a : path.join(gateDir, String(a).split('#')[0])));
}

// ---- building the plan ------------------------------------------------------------------------------------

/**
 * data + selections -> { plan: [one row per Buffer post], calendar: [one row per creative], dropped, notes }
 * opts: { gateDir, posting, channels, magnets, start, taken, maxDays }
 */
export function buildPlan(data, selections, opts) {
  const posting = opts.posting || {};
  const tz = posting.timezone, time = String(posting.time || '09:00');
  const order = (posting.calendar_order || ['text', 'clip', 'clip']).map(s => String(s).toLowerCase());
  const skip = (posting.skip_days || []).map(s => String(s).toLowerCase());
  const matrix = matrixFor(posting, opts.channels || {});
  const reg = new Map((opts.magnets || []).map(m => [m.id, m]));
  const ctaLines = (opts.magnets || []).flatMap(m => m.cta_lines || []);
  const byId = new Map(data.creatives.map(c => [c.id, c]));
  const slotOn = ymd => ({ ymd, when: `${ymd}T${time}:00${offsetAt(tz, ymd, time)}` });

  const picked = [];
  for (const a of selections.approved || []) {
    const base = byId.get(a.id); if (!base) throw new Error(`the selections approve "${a.id}", which is not in data.json`);
    if (OTHER_POSTERS[base.kind]) continue;                            // posted by its own module, never through Buffer here
    const c = { ...base, caption: typeof a.caption === 'string' && a.caption.trim() ? a.caption : base.caption };
    const proposed = base.magnet?.id || null;
    const chosen = a.magnet === undefined ? proposed : (a.magnet && typeof a.magnet === 'object' ? a.magnet.id : a.magnet) || null;
    if (chosen && !reg.has(chosen)) throw new Error(`${a.id}: lead magnet "${chosen}" is not in the project's lead_magnets`);
    picked.push({ c, sel: a, base, magnetId: chosen, pinned: a.magnet !== undefined && chosen !== proposed && chosen !== null,
      draft: /^\s*draft/i.test(String(base.proposedSlot || '')), time: a.time && Number.isFinite(Date.parse(a.time)) ? a.time : null });
  }
  let sched = picked.filter(p => !p.draft); const extras = picked.filter(p => p.draft);
  const arranged = arrange(sched.map(p => ({ id: p.c.id, kind: p.c.kind })), order);
  sched = arranged.ordered.map(o => sched.find(p => p.c.id === o.id));
  const notes = [...arranged.notes];
  if (opts.maxDays && sched.length > opts.maxDays) { const over = sched.splice(opts.maxDays); for (const p of over) p.draft = true; extras.unshift(...over); notes.push(`${over.length} approved creative(s) past the ${opts.maxDays} day limit go to Buffer as drafts.`); }

  const fixedDays = sched.filter(p => p.time).map(p => todayIn(tz, new Date(p.time)));
  const days = assignDays(sched.filter(p => !p.time).length, { start: opts.start, skip, taken: [...(opts.taken || []), ...fixedDays] });
  let k = 0;
  for (const p of sched) p.slot = p.time ? { ymd: todayIn(tz, new Date(p.time)), when: p.time } : slotOn(days[k++]);
  sched.sort((x, y) => Date.parse(x.slot.when) - Date.parse(y.slot.when));
  const lastDay = sched.length ? sched.at(-1).slot.ymd : opts.start;
  for (const p of extras) p.slot = slotOn(lastDay);                    // extras: drafts dated the last posting day

  const all = [...sched, ...extras];
  const rot = rotateMagnets(all.map(p => ({ id: p.c.id, kind: p.c.kind, magnetId: p.magnetId, keyword: reg.get(p.magnetId)?.keyword || p.magnetId, pinned: p.pinned, draft: p.draft })));
  const plan = [], calendar = []; let n = 0;
  for (const p of all) {
    const magnet = p.magnetId && rot.keep.has(p.c.id) ? reg.get(p.magnetId) : null;
    const t = textsFor(p.c, { magnet, ctaLines, rotation: n++, facebookLink: posting.facebook_link || '' });
    const files = filesOf(p.base, opts.gateDir || '', p.sel.pick || null);
    const edited = p.sel.channel && p.sel.channel !== (p.base.channel || 'instagram') ? p.sel.channel : null;   // only a channel changed at the gate narrows the table
    let pushes = pushesFor(p.c.kind, matrix, { channelLabel: edited, draft: p.draft, fileCount: files.length });
    if (p.base.refeed) { pushes = pushes.filter(r => r.channel === 'instagram'); notes.push(`${p.c.id}: a trial reel winner going round again, so Instagram only.`); }
    if (!pushes.length) notes.push(`${p.c.id}: the project has no channel for a ${p.c.kind}, so it is not posted anywhere.`);
    const went = [];
    for (const r of pushes) {
      if (r.channel === 'youtube' && Number(p.c.duration) > 180) { notes.push(`${p.c.id}: over 3 minutes, so no YouTube Short.`); continue; }
      went.push(r.channel);
      plan.push({ id: p.c.id, kind: p.c.kind, channel: r.channel, type: r.type, mode: r.mode, when: p.slot.when, ymd: p.slot.ymd,
        text: t[r.channel] ?? t.twitter, title: r.channel === 'youtube' ? t.youtubeTitle : null,
        firstComment: r.channel === 'instagram' && t.firstComment ? t.firstComment : null, files });
    }
    calendar.push({ id: p.c.id, kind: p.c.kind, ymd: p.slot.ymd, when: p.slot.when, weekday: weekdayOf(p.slot.ymd), draft: p.draft, channels: went,
      magnet: magnet ? { id: magnet.id, keyword: magnet.keyword } : null, duration: p.c.duration || null, files, texts: t });
  }
  return { plan, calendar, dropped: rot.dropped, notes };
}

/** The last checks before anything is sent. Throws on the first problem, with what to do. */
export function guardPlan(plan, { exists = fs.existsSync, skip = [] } = {}) {
  const seen = new Set();
  for (const p of plan) {
    const key = `${p.id}|${p.channel}`; if (seen.has(key)) throw new Error(`${p.id} is booked twice on ${p.channel}`); seen.add(key);
    if (!p.files?.length) throw new Error(`${p.id}: no file to post`);
    for (const f of p.files) if (!/^https?:/.test(f) && !exists(f)) throw new Error(`${p.id}: file is missing: ${f}`);
    if (!String(p.text || '').trim()) throw new Error(`${p.id}: empty text for ${p.channel}`);
    if (p.channel === 'instagram' && /https?:\/\/|\bwww\.|\b[\w-]+\.(com|co|io|net|org)\b/i.test(p.text)) throw new Error(`${p.id}: a link in the Instagram caption. Instagram gets the keyword sentence only`);
    if (p.channel === 'facebook' && /link\s+(is\s+)?in\s+(my\s+|the\s+)?bio/i.test(p.text)) throw new Error(`${p.id}: "link in bio" on Facebook. Set posting.facebook_link in the project, or use the real link`);
    if (/[‒–—―]/.test(p.text)) throw new Error(`${p.id}: a long dash in the ${p.channel} text. Rewrite the sentence`);
    if (p.mode !== 'draft' && skip.includes(weekdayOf(p.ymd))) throw new Error(`${p.id}: booked on a ${weekdayOf(p.ymd)}, which the project skips`);
    if (p.channel === 'youtube' && !p.title) throw new Error(`${p.id}: the YouTube Short has no title`);
    if (!MODES.includes(p.mode)) throw new Error(`${p.id}: unknown mode ${p.mode}`);
  }
  const perDay = {};
  for (const p of plan) if (p.mode !== 'draft' && p.channel === 'instagram') { perDay[p.ymd] = (perDay[p.ymd] || 0) + 1; if (perDay[p.ymd] > 1) throw new Error(`two Instagram posts on ${p.ymd}; one post a day`); }
}

// ---- running ----------------------------------------------------------------------------------------------

const readJson = (p, d = null) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const writeJson = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v, null, 1)); };
const sh = (cmd, a, o = {}) => { const r = spawnSync(cmd, a, { encoding: 'utf8', maxBuffer: 1 << 26, ...o }); return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() }; };

/** Posts on one Buffer channel between two instants. Throws with a plain reason when Buffer cannot be read. */
export function bufferQueue(channelId, fromMs, toMs, statuses = ['scheduled']) {
  const org = getKey('BUFFER_ORG_ID'), key = getKey('BUFFER_API_KEY');
  if (!org || !key || !channelId) throw new Error('Buffer cannot be read: BUFFER_API_KEY, BUFFER_ORG_ID and the channel id must all be set in the env file');
  const filter = { organizationId: org, filter: { channelIds: [channelId], dueAt: { start: new Date(fromMs).toISOString(), end: new Date(toMs).toISOString() }, status: statuses }, sort: [{ field: 'dueAt', direction: 'asc' }] };
  const tool = bufferCmd();
  const r = sh(tool.cmd, [...tool.pre, 'posts', 'list', '--organization-id', org, '--limit', '100', '--output', 'json', '--quiet', '--json', JSON.stringify(filter), '--fields', 'items.id,items.status,items.dueAt,items.text']);
  if (r.code !== 0) throw new Error(`could not read the Buffer queue: ${(r.err || r.out).slice(0, 200)}`);
  return JSON.parse(r.out).items || [];
}

/** Buffer post ids that are trial reels (the ladder's and the format test's): they sit in the same queue but followers never see them, so they hold no day. */
export function trialIds(slug) { return trialBufferIds(slug); }

async function load(gateDir, argv, { needPicks = true } = {}) {
  const has = n => argv.includes(`--${n}`);
  const flag = n => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : null; };
  const project = await loadProject();
  const posting = projectGet(project, 'posting', {});
  const tz = posting.timezone; if (!tz) throw new Error(`project "${project.slug}" has no posting.timezone`);
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { throw new Error(`posting.timezone "${tz}" is not a timezone name this machine knows`); }
  const channels = projectGet(project, 'channels', {});
  const data = readJson(path.join(gateDir, 'data.json')); if (!data) throw new Error(`no data.json in ${gateDir}`);
  if (data.mode !== 'creative') throw new Error('this is not the second gate: data.json must have "mode": "creative"');
  if (!needPicks) return { project, posting, channels, data };
  const sel = readJson(path.join(gateDir, 'selections.json'));
  if (!sel) throw new Error(`no selections.json in ${gateDir}. Nothing is scheduled until the review page is submitted. An approval typed in chat is not a pick list: reopen the page, or ask which ones were rejected`);
  const chat = has('allow-chat-approval');
  if (!chat) {
    // the signed stamp, data.json unchanged since the submit (modules/publish/approval.mjs). buffer-push checks each file again.
    const v = verifyStamp(gateDir, { sel });
    if (!v.ok) throw new Error(`${v.why}${/no stamp/.test(v.why) ? ' Use --allow-chat-approval only when they said in this session exactly which ones to post' : ''}`);
  }

  // what the main channel already holds: those days are taken
  const main = channels.instagram ? 'instagram' : Object.keys(channels)[0];
  const now = Date.now(); let taken = [], lastDay = null, queueNote = null;
  try {
    const trials = trialIds(project.slug);
    const queue = bufferQueue(projectKey(project, `channels.${main}.buffer_channel_env`), now, now + 120 * 86400e3).filter(q => !trials.has(q.id));
    taken = [...new Set(queue.filter(q => Date.parse(q.dueAt) > now).map(q => todayIn(tz, new Date(q.dueAt))))].sort();
    lastDay = taken.length ? taken.at(-1) : null;
  } catch (e) { queueNote = `${e.message}. The calendar starts tomorrow and may collide with posts already scheduled.`; }
  const tomorrow = addDays(todayIn(tz), 1);
  const start = flag('start') || (has('after-last') && lastDay ? addDays(lastDay, 1) : tomorrow);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) throw new Error('--start must be YYYY-MM-DD');
  const maxDays = flag('max-days') ? Number(flag('max-days')) : null;
  const built = buildPlan(data, sel, { gateDir, posting, channels, magnets: projectGet(project, 'lead_magnets', []), start, taken, maxDays });
  if (queueNote) built.notes.unshift(queueNote);
  guardPlan(built.plan, { skip: (posting.skip_days || []).map(s => String(s).toLowerCase()) });
  // the items in this gate that are not Buffer posts (a long video, a podcast episode, a recut, a text post) have their own posters
  const own = (sel.approved || []).map(a => data.creatives.find(c => c.id === a.id)).filter(c => c && OTHER_POSTERS[c.kind]);
  for (const c of own) built.notes.push(`${c.id}: a ${c.kind} is not booked here; ${OTHER_POSTERS[c.kind]}`);
  return { project, posting, channels, data, sel, chat, ...built, start, taken, lastDay, main, hash: planHash(built.plan) };
}

function pushOne(p, slug, dry, { gateDir, chat = false } = {}) {
  const a = [path.join(SELF, 'buffer-push.mjs'), '--client', slug, '--channel', p.channel, '--text', p.text, '--when', p.when, ...p.files.flatMap(f => ['--media', f])];
  if (gateDir) a.push('--gate', gateDir, '--id', p.id);                // buffer-push checks the stamp and each file again
  if (chat) a.push('--allow-chat-approval');
  if (p.type) a.push('--type', p.type);
  if (p.title) a.push('--title', p.title);
  if (p.firstComment) a.push('--first-comment', p.firstComment);
  if (p.mode === 'auto') a.push('--auto'); if (p.mode === 'notify') a.push('--notify'); if (dry) a.push('--dry-run');
  const r = sh(process.execPath, a);
  const tail = r.out.split('\n').pop() || '';
  const id = dry ? null : (tail.match(/[0-9a-f]{24}/)?.[0] || null);
  return { id: p.id, channel: p.channel, when: p.when, mode: p.mode, ok: r.code === 0 && (dry || Boolean(id)), post_id: id, tail: (r.code === 0 ? tail : r.err.split('\n').pop() || tail).slice(0, 240) };
}

async function main() {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv) || !argv.length) { console.log(USAGE); process.exit(0); }
  const VALUE_FLAGS = new Set(['client', 'start', 'max-days']);
  const pos = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--') && VALUE_FLAGS.has(argv[i - 1].slice(2))));
  const [cmd, dirArg] = pos;
  if (!['check', 'plan', 'dry', 'real'].includes(cmd) || !dirArg) { console.error(USAGE); process.exit(1); }
  const gateDir = path.resolve(dirArg);
  const log = (...a) => console.log('[week-push]', ...a);

  if (cmd === 'check') {
    const L = await load(gateDir, argv, { needPicks: false });
    const g = sh(process.execPath, [path.join(SELF, 'gate.mjs'), 'check', gateDir, '--client', L.project.slug]);
    const probs = [...(g.code === 0 ? [] : (g.err || g.out).split('\n').filter(l => l.trim().startsWith('- ')).map(l => l.trim().slice(2))), ...checkData(L.data, { gateDir, matrix: matrixFor(L.posting, L.channels) })];
    if (!probs.length) { log('check: PASS'); return; }
    for (const p of [...new Set(probs)]) console.log(`[week-push] ${p}`);
    log(`check: FAIL, ${new Set(probs).size} problem(s). Fix the data, never the check.`); process.exit(1);
  }

  const L = await load(gateDir, argv);
  const slug = L.project.slug;
  writeJson(path.join(gateDir, 'push-plan.json'), { hash: L.hash, start: L.start, calendar: L.calendar, plan: L.plan, dropped: L.dropped, notes: L.notes });
  const showExtras = () => { for (const d of L.dropped) log(`dropped keyword ${d.keyword} from ${d.id}: ${d.why}`); for (const n of L.notes) log(`note: ${n}`); };

  if (cmd === 'plan') {
    console.log(`${L.project.data.name || slug}: start ${L.start}${L.lastDay ? ` (${L.main} is booked through ${L.lastDay})` : ''}. ${L.calendar.filter(c => !c.draft).length} scheduled, ${L.calendar.filter(c => c.draft).length} drafts, ${L.plan.length} Buffer posts. Plan ${L.hash}.`);
    for (const c of L.calendar) console.log(`  ${(c.draft ? 'draft, post anytime' : `${c.ymd} ${c.weekday.slice(0, 3)}`).padEnd(20)} ${c.id.padEnd(22)} ${c.kind.padEnd(12)} ${c.channels.join(' + ')}${c.magnet ? `  [${c.magnet.keyword}]` : ''}`);
    showExtras();
    const rej = (L.sel.rejected || []).length, fix = (L.sel.fixes || []).length; if (rej || fix) console.log(`  not posted: ${rej} rejected, ${fix} held for a fix`);
    return;
  }
  const dryFile = path.join(gateDir, 'push-results-dry.json'), realFile = path.join(gateDir, 'push-results-real.json');
  if (cmd === 'dry') {
    const res = L.plan.map(p => { const r = pushOne(p, slug, true, { gateDir, chat: L.chat }); console.log(r.ok ? 'ok ' : 'ERR', r.id.padEnd(22), r.channel.padEnd(10), r.mode.padEnd(6), r.ok ? '' : r.tail); return r; });
    writeJson(dryFile, { hash: L.hash, at: new Date().toISOString(), results: res });
    const bad = res.filter(r => !r.ok).length; log(`dry run: ${res.length - bad} ok, ${bad} failed (plan ${L.hash})`); showExtras(); if (bad) process.exit(1); return;
  }

  // real
  const dry = readJson(dryFile);
  if (!dry || dry.hash !== L.hash || dry.results.some(r => !r.ok)) throw new Error(`no clean dry run of this exact plan (${L.hash}). Run "week-push.mjs dry" with the same options first; the plan changes when the picks, the captions or the Buffer queue change`);
  if (!getKey('BUFFER_API_KEY')) throw new Error('BUFFER_API_KEY is not set in the env file, so nothing can be booked');
  const done = (readJson(realFile, []) || []).filter(r => r.ok); const have = new Set(done.map(r => `${r.id}|${r.channel}`));
  const res = [...done];
  for (const p of L.plan) {
    if (have.has(`${p.id}|${p.channel}`)) continue;                     // resume: never a second copy
    const r = pushOne(p, slug, false, { gateDir, chat: L.chat }); res.push(r); writeJson(realFile, res);
    console.log(r.ok ? 'ok ' : 'ERR', r.id.padEnd(22), r.channel.padEnd(10), r.mode.padEnd(6), r.ok ? r.post_id : r.tail);
  }
  const bad = res.filter(r => !r.ok);
  // read Buffer back: every post we made must be there
  const made = new Set(res.filter(r => r.ok).map(r => r.post_id)); const found = new Set(); let readBack = true;
  const span = [Date.now() - 86400e3, Date.now() + 150 * 86400e3];
  for (const ch of new Set(L.plan.map(p => p.channel))) {
    try { for (const q of bufferQueue(projectKey(L.project, `channels.${ch}.buffer_channel_env`), ...span, ['scheduled', 'draft', 'sent'])) found.add(q.id); }
    catch (e) { readBack = false; log(`read back skipped for ${ch}: ${e.message}`); }
  }
  const missing = readBack ? [...made].filter(id => !found.has(id)) : [];
  log(`real: ${res.length - bad.length} booked, ${bad.length} failed, ${missing.length} not found on read back (plan ${L.hash})`);
  showExtras();
  // trial reels: each clip's first trial goes out the day BEFORE its main post, so they are booked now
  if (!bad.length && moduleOn(L.project, 'trials', 'trials.enabled')) {
    const reg = L.calendar.filter(c => c.kind === 'clip' && !c.draft && c.channels.includes('instagram')).map(c => {
      const src = L.data.creatives.find(x => x.id === c.id);
      return { id: c.id, gateDir, mainAt: c.when, mainPostId: res.find(r => r.id === c.id && r.channel === 'instagram')?.post_id || null, file: c.files[0], caption: c.texts.instagram,
        hookAltFile: src.hookAltFile || null, hookAltChange: src.hookAltChange || null, firstComment: L.plan.find(p => p.id === c.id && p.channel === 'instagram')?.firstComment || null, tiktokCaption: c.texts.tiktok || null,
        planFile: src.planFile || null, duration: src.duration || null };
    });
    const regFile = path.join(gateDir, 'trials-register.json'); writeJson(regFile, reg);
    const t = sh(process.execPath, [path.join(SELF, '..', 'modules', 'loops', 'trial-ladder.mjs'), 'register', regFile, '--client', slug]);
    const k = sh(process.execPath, [path.join(SELF, '..', 'modules', 'loops', 'trial-ladder.mjs'), 'tick', '--client', slug]);
    log(`trial reels: ${(t.out || t.err).split('\n').pop()}; ${(k.out || k.err).split('\n').pop()}`);
  }
  if (bad.length || missing.length) {
    for (const r of bad) log(`FAILED ${r.id} ${r.channel}: ${r.tail}`); for (const id of missing) log(`MISSING in Buffer: ${id}`);
    log('Fix the cause and run "real" again; it books only what is not booked yet.'); process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch(e => { console.error(`[week-push] ${e.message}`); process.exit(1); });
