#!/usr/bin/env node
/**
 * push.mjs: puts approved LinkedIn, X and Threads posts on the calendar, through Buffer. The sister of
 * scripts/week-push.mjs (Instagram, Facebook, TikTok, YouTube Shorts): same review folder, same signed
 * approval stamp, same "dry run first" rule.
 *
 *   node push.mjs check <gateDir> --client <slug>   is every text post card complete and inside the rules?
 *   node push.mjs plan  <gateDir> --client <slug>   print the calendar it would book (writes text-plan.json in the gate)
 *   node push.mjs dry   <gateDir> --client <slug>   every Buffer payload built and checked, nothing created (needs no key)
 *   node push.mjs real  <gateDir> --client <slug>   book it. Refuses without the review page's stamp and a clean
 *                                                   dry run of the SAME plan. Safe to run again: it books only
 *                                                   what is not booked yet.
 *   flags: --start YYYY-MM-DD (first day to fill), --allow-chat-approval (the owner named these exact posts in
 *          this session; logged), --draft (book them as Buffer drafts instead of auto publish)
 *
 * The cards live in the gate's data.json `creatives`, told apart by kind:
 *   li-text   a long text post                      li-image  one tall picture (fullFile)
 *   li-doc    a document deck: fullFile the PDF, thumb a picture of page one, docTitle, assets the page pictures
 *   li-video  a wide video, three minutes or longer (fullFile, duration, width, height)
 *   x-text    a short post (280 or fewer)           x-story   one long post (the account needs Premium)
 *   x-thread  a chain: thread: ["first", "second", ...], each 280 or fewer
 *   x-image   one picture (fullFile)                x-video   a tall video (fullFile, duration)
 *   x-link    a post that links the new long video (the URL in the text)
 *   x-quote   a take on someone's post (quoteId, the id of the post quoted)
 *   th-text   a Threads post (500 or fewer)         th-image  one picture (fullFile)
 *   th-thread a Threads chain: thread: [...], each 500 or fewer
 * Every card: id, kind, caption (the text as reviewed), source: { label } (where the words came from) and
 * voice: how the words were written ("transcript", "model" or "owner"; the brand decides which are allowed).
 * A card may carry notBefore (ISO time): it is never booked earlier (a link to a video that is not out yet).
 *
 * The calendar, the limits and the taste rules come from brand.yaml `text_posts:` (defaults in
 * projects/example/brand.yaml). Channel ids come from brand.yaml channels.<linkedin|twitter|threads>.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { getKey, loadProject, clientSlug, projectGet, projectKey, bufferCmd, wantsHelp } from '../../lib/env.mjs';
import { makeClock, defaultZone, ymdShift } from '../../lib/clock.mjs';
import { verifyStamp, requireApproval } from '../publish/approval.mjs';

const execFileP = promisify(execFile);

export const KINDS = {
  linkedin: ['li-text', 'li-image', 'li-doc', 'li-video'],
  twitter: ['x-text', 'x-story', 'x-thread', 'x-image', 'x-video', 'x-link', 'x-quote'],
  threads: ['th-text', 'th-image', 'th-thread'],
};
export const TEXT_KINDS = Object.values(KINDS).flat();
export const isTextPost = (c) => TEXT_KINDS.includes(c && c.kind);
export const channelOf = (kind) => Object.keys(KINDS).find((ch) => KINDS[ch].includes(kind)) || null;
export const NEEDS_FILE = ['li-image', 'li-doc', 'li-video', 'x-image', 'x-video', 'th-image'];

// ---- settings: every taste is a brand setting with a default ---------------------------------------------
export const DEFAULTS = {
  linkedin: { enabled: true, days: [1, 2, 3, 4], times: ['12:30'], per_day: 1, per_week: 4, min_chars: 1000, deck_pages: [7, 10], video_min_seconds: 180 },
  twitter: { enabled: true, days: [1, 2, 3, 4, 5, 6], times: ['07:00', '10:00', '13:00'], per_day: 3, per_week: 10, premium: true, max_chars: 280, video_max_seconds: 140, premium_video_max_seconds: 180 },
  threads: { enabled: false, days: [1, 2, 3, 4, 5], times: ['09:00', '17:00'], per_day: 2, per_week: 6, max_chars: 500 },
  rules: { hashtags: 0, no_bait: true, require_source: true, voices: ['transcript', 'model', 'owner'], tracked_links: true, tracked_path: '/go/', link_delay_minutes: 10 },
  mode: 'auto',               // auto: publishes itself at its time; draft: a dated Buffer draft someone finishes
};
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const merge = (a, b) => { if (!isObj(b)) return b === undefined ? a : b; const o = { ...a }; for (const [k, v] of Object.entries(b)) o[k] = isObj(v) && isObj(a[k]) ? merge(a[k], v) : v; return o; };

/** The text_posts settings of a project (or the defaults), plus what the checks need from the rest of brand.yaml. */
export function settingsOf(project) {
  const data = (project && project.data) || {};
  const s = merge(DEFAULTS, data.text_posts || {});
  let host = null; try { host = data.site ? new URL(data.site).host.replace(/^www\./, '') : null; } catch {}
  s.site = host;
  s.banned = ((data.voice && data.voice.banned_phrases) || []).map(String);
  s.longDash = data.voice && data.voice.no_dashes !== undefined ? data.voice.no_dashes === false : !!(data.design && data.design.punctuation && data.design.punctuation.long_dash);
  return s;
}

// ---- checks -----------------------------------------------------------------------------------------------
const DASH = /[‒–—―]/;
const BAIT = /\b(reply|comment|retweet|repost|like|follow|share)\b[^.?!\n]{0,40}\b(if you|below|to get|for more|and i(?:'|’)ll|this post)\b|\bfollow me\b|\bRT if\b|\blike if\b/i;
const firstLine = (t) => String(t || '').trim().split('\n')[0].trim();
const len = (t) => [...String(t || '')].length;
const partsOf = (c) => (Array.isArray(c.thread) ? c.thread.map(String) : []);

/** Every problem with the text post cards, as plain lines. Empty means ready to show. */
export function checkCards(cards, s, { gateDir = null, exists = fs.existsSync } = {}) {
  const out = [], R = s.rules;
  for (const c of (cards || []).filter(isTextPost)) {
    const who = c.id || '(no id)', ch = channelOf(c.kind), C = s[ch] || {};
    const text = String(c.caption || '').trim(), parts = partsOf(c), all = [text, ...parts].join('\n'), n = len(text);
    if (!C.enabled) out.push(`${who}: ${ch} is switched off for this brand (text_posts.${ch}.enabled)`);
    if (!text && !parts.length && !['x-video', 'li-doc', 'li-image', 'th-image', 'x-image'].includes(c.kind)) out.push(`${who}: no text`);
    if (!s.longDash && DASH.test(all)) out.push(`${who}: a long dash in the text. Rewrite the sentence`);
    const tags = all.match(/(^|\s)#\w+/g) || [];
    if (tags.length > R.hashtags) out.push(`${who}: ${tags.length} hashtag(s); this brand allows ${R.hashtags} (text_posts.rules.hashtags)`);
    if (R.no_bait && BAIT.test(all)) out.push(`${who}: asks for replies, likes, follows or reposts. X takes credit away for that and LinkedIn reads it as bait`);
    for (const b of s.banned) if (b && all.toLowerCase().includes(b.toLowerCase())) out.push(`${who}: says "${b}", which this brand never says (voice.banned_phrases)`);
    if (R.require_source && !(c.source && c.source.label)) out.push(`${who}: no source (which call, episode, issue or video the words came from)`);
    if (!R.voices.includes(c.voice)) out.push(`${who}: voice must be one of ${R.voices.join(', ')} (how the words were written)`);
    for (const a of c.assets || []) if (gateDir && !/^https?:/.test(a) && !exists(path.join(gateDir, a))) out.push(`${who}: ${a} is not in the review folder`);
    if (NEEDS_FILE.includes(c.kind) && !c.fullFile) out.push(`${who}: no fullFile (the file that gets posted)`);
    if (c.fullFile && !/^https?:/.test(c.fullFile) && !exists(gateDir && !path.isAbsolute(c.fullFile) ? path.join(gateDir, c.fullFile) : c.fullFile)) out.push(`${who}: the file is missing: ${c.fullFile}`);
    if (c.notBefore && Number.isNaN(Date.parse(c.notBefore))) out.push(`${who}: notBefore "${c.notBefore}" is not a date`);
    // a link to the brand's own site is a tracked link that names the platform and this post, so clicks can be counted
    if (R.tracked_links && s.site) for (const u of all.match(/https?:\/\/[^\s)]+/gi) || []) {
      let q = null; try { q = new URL(u); } catch {}
      if (!q || q.host.replace(/^www\./, '') !== s.site) continue;
      const src = { linkedin: 'li', twitter: 'x', threads: 'th' }[ch];
      if (!q.pathname.startsWith(R.tracked_path) || q.searchParams.get('src') !== src || q.searchParams.get('post') !== who) out.push(`${who}: the link ${u} is not a tracked link for this post (want ${R.tracked_path}...?src=${src}&post=${who}; the funnel module makes these)`);
    }
    switch (c.kind) {
      case 'li-doc': {
        const pages = (c.assets || []).length, [lo, hi] = C.deck_pages;
        if (!/\.pdf$/i.test(c.fullFile || '')) out.push(`${who}: a document post needs a PDF`);
        if (pages < lo || pages > hi) out.push(`${who}: ${pages} pages. Decks of ${lo} to ${hi} pages reach furthest`);
        if (!c.thumb) out.push(`${who}: no thumb (a picture of page one; Buffer refuses a document without one)`);
        if (!c.docTitle) out.push(`${who}: no docTitle (the name LinkedIn shows on the deck)`);
        break;
      }
      case 'li-text':
        if (n < C.min_chars) out.push(`${who}: ${n} characters. A LinkedIn text post under ${C.min_chars} loses reach`);
        if (/\?\s*$/.test(firstLine(text))) out.push(`${who}: opens on a question. Open on a number or a personal line`);
        break;
      case 'li-image': if (c.width && c.height && c.height <= c.width) out.push(`${who}: the picture is not tall. Tall pictures beat square and wide on LinkedIn`); break;
      case 'li-video':
        if (!(Number(c.duration) >= C.video_min_seconds)) out.push(`${who}: ${Math.round(c.duration || 0)} seconds. A LinkedIn video earns its slot at ${C.video_min_seconds} seconds or longer`);
        if (c.width && c.height && c.width <= c.height) out.push(`${who}: the video is not wide. Wide beats tall on LinkedIn`);
        break;
      case 'x-text': if (n > C.max_chars) out.push(`${who}: ${n} characters. A short X post is ${C.max_chars} or fewer (aim for 100 to 200)`); break;
      case 'x-story':
        if (n <= C.max_chars) out.push(`${who}: ${n} characters; this is a short post, make it x-text`);
        if (!C.premium) out.push(`${who}: a long X post needs Premium, and text_posts.twitter.premium is false`);
        break;
      case 'x-thread': case 'th-thread':
        if (parts.length < 2) out.push(`${who}: a thread needs thread: [at least two parts]`);
        parts.forEach((p, i) => { if (len(p) > C.max_chars) out.push(`${who}: part ${i + 1} runs ${len(p)} characters; the limit is ${C.max_chars}`); if (!p.trim()) out.push(`${who}: part ${i + 1} is empty`); });
        if (parts.length > 25) out.push(`${who}: ${parts.length} parts; keep a thread under 25`);
        break;
      case 'x-video': {
        const cap = C.premium ? C.premium_video_max_seconds : C.video_max_seconds;
        if (!(Number(c.duration) > 0)) out.push(`${who}: no duration`);
        else if (c.duration > cap) out.push(`${who}: ${Math.round(c.duration)} seconds. X wants tall video under ${cap} seconds`);
        if (/youtu\.?be/i.test(text)) out.push(`${who}: a YouTube link on a video post. The video is uploaded to X itself`);
        if (n > C.max_chars && !C.premium) out.push(`${who}: ${n} characters on a video post`);
        break;
      }
      case 'x-image': case 'th-image': if (n > C.max_chars && !(ch === 'twitter' && C.premium)) out.push(`${who}: ${n} characters; the limit is ${C.max_chars}`); break;
      case 'x-link':
        if (!/https?:\/\//i.test(text)) out.push(`${who}: no link in the text`);
        if (n < 80) out.push(`${who}: say what the link is; a bare link is held back`);
        if (n > C.max_chars) out.push(`${who}: ${n} characters; the limit is ${C.max_chars}`);
        break;
      case 'x-quote':
        if (!/^\d{6,}$/.test(String(c.quoteId || ''))) out.push(`${who}: no quoteId (the id of the post being quoted)`);
        if (n > C.max_chars) out.push(`${who}: ${n} characters; the limit is ${C.max_chars}`);
        break;
      case 'th-text': if (n > C.max_chars) out.push(`${who}: ${n} characters. A Threads post is ${C.max_chars} or fewer`); break;
    }
  }
  return out;
}

// ---- the plan ---------------------------------------------------------------------------------------------
const hm = (t) => String(t).split(':').map(Number);
/** Spread kinds so text leads and a day never carries two videos. */
export function orderMixed(items) {
  const text = items.filter((c) => /-(text|thread|story|quote)$/.test(c.kind)), rich = items.filter((c) => !/-(text|thread|story|quote)$/.test(c.kind));
  const out = [];
  while (text.length || rich.length) { if (text.length) out.push(text.shift()); if (rich.length) out.push(rich.shift()); }
  return out;
}

/**
 * cards + selections -> { plan, held, flags }.
 * opts: { now (ms), clock (makeClock), start (YYYY-MM-DD), taken: { linkedin: [iso], twitter: [iso], threads: [iso] } }
 */
export function buildPlan(cards, selections, s, opts) {
  const { clock, now } = opts;
  const byId = new Map(cards.map((c) => [c.id, c]));
  const picked = [];
  for (const a of selections.approved || []) {
    const base = byId.get(a.id); if (!base || !isTextPost(base)) continue;
    picked.push({ ...base, caption: typeof a.caption === 'string' && a.caption.trim() ? a.caption : base.caption });
  }
  const plan = [], held = [];
  const start = opts.start || ymdShift(clock.ymd(now), 1);
  const nb = (c) => (c.notBefore ? Date.parse(c.notBefore) : 0);
  const book = (c, at) => {
    const ymd = clock.parts(at).ymd;
    plan.push({ id: c.id, kind: c.kind, channel: channelOf(c.kind), when: clock.iso(at), ymd, at,
      text: Array.isArray(c.thread) && c.thread.length ? String(c.thread[0]) : String(c.caption || ''),
      thread: Array.isArray(c.thread) && c.thread.length ? c.thread.map(String) : null,
      files: c.fullFile ? [c.fullFile] : [], thumb: c.thumb || null, docTitle: c.docTitle || null, quoteId: c.quoteId || null });
  };
  for (const ch of Object.keys(KINDS)) {
    const C = s[ch]; if (!C.enabled) { for (const c of picked.filter((x) => channelOf(x.kind) === ch)) held.push({ id: c.id, why: `${ch} is switched off for this brand` }); continue; }
    const dayCount = {}; const takenAt = new Set();
    for (const t of (opts.taken && opts.taken[ch]) || []) { const ms = Date.parse(t); const y = clock.parts(ms).ymd; dayCount[y] = (dayCount[y] || 0) + 1; takenAt.add(Math.round(ms / 6e5)); }
    let queue = picked.filter((c) => channelOf(c.kind) === ch);
    // a link post rides just behind the thing it links to
    if (ch === 'twitter') for (const c of queue.filter((x) => x.kind === 'x-link' && x.notBefore)) {
      const at = Math.max(nb(c) + s.rules.link_delay_minutes * 60e3, now + 15 * 60e3); book(c, at); const y = clock.parts(at).ymd; dayCount[y] = (dayCount[y] || 0) + 1;
    }
    queue = orderMixed(queue.filter((x) => !(x.kind === 'x-link' && x.notBefore)));
    let d = start;
    for (let guard = 0; queue.length && guard < 200; guard++, d = ymdShift(d, 1)) {
      if (!C.days.includes(clock.weekday(d))) continue;
      let videoToday = plan.some((p) => p.ymd === d && p.channel === ch && /-video$/.test(p.kind));
      for (const t of C.times) {
        if (!queue.length || (dayCount[d] || 0) >= C.per_day) break;
        const at = clock.clockMs(d, ...hm(t));
        if (at <= now || takenAt.has(Math.round(at / 6e5))) continue;
        const i = queue.findIndex((c) => at > nb(c) && !(videoToday && /-video$/.test(c.kind))); if (i < 0) continue;
        const c = queue.splice(i, 1)[0]; if (/-video$/.test(c.kind)) videoToday = true;
        book(c, at); dayCount[d] = (dayCount[d] || 0) + 1;
      }
    }
    for (const c of queue) held.push({ id: c.id, why: 'no free slot in the next 200 days' });
  }
  plan.sort((a, b) => a.at - b.at);
  const flags = [];
  for (const ch of Object.keys(KINDS)) {
    if (!s[ch].enabled) continue;
    const n = plan.filter((p) => p.channel === ch).length;
    if (!n) flags.push(`nothing approved for ${ch} this round`);
    else if (n < s[ch].per_week) flags.push(`${ch} has ${n} post(s); the plan is ${s[ch].per_week} a week`);
  }
  return { plan, held, flags };
}

/** Throws on the first thing that must never be booked. */
export function guardPlan(plan, s, { exists = fs.existsSync, gateDir = '.' } = {}) {
  const seen = new Set(), perDay = {};
  for (const p of plan) {
    if (seen.has(p.id)) throw new Error(`${p.id} is booked twice`); seen.add(p.id);
    for (const f of p.files) if (!/^https?:/.test(f) && !exists(path.isAbsolute(f) ? f : path.join(gateDir, f))) throw new Error(`${p.id}: the file is missing: ${f}`);
    if (!String(p.text).trim() && !p.files.length) throw new Error(`${p.id}: nothing to post`);
    if (!s.longDash && DASH.test([p.text, ...(p.thread || [])].join(' '))) throw new Error(`${p.id}: a long dash in the text`);
    const k = `${p.channel} ${p.ymd}`; perDay[k] = (perDay[k] || 0) + 1;
    if (perDay[k] > s[p.channel].per_day + (p.channel === 'twitter' ? 1 : 0)) throw new Error(`too many ${p.channel} posts on ${p.ymd}`);
  }
}

export const planHash = (plan) => crypto.createHash('sha256').update(JSON.stringify(plan.map((p) => [p.id, p.channel, p.when, p.text, p.thread || [], p.files, p.quoteId || '', p.docTitle || '']))).digest('hex').slice(0, 16);

/** The Buffer payload for one plan row. `urls` are the public URLs of p.files (and the thumb), in order. */
export function payloadFor(p, { channelId, urls = [], thumbUrl = null, mode = 'auto' }) {
  const payload = { channelId, schedulingType: 'automatic', mode: 'customScheduled', dueAt: p.when, text: p.text, saveToDraft: mode === 'draft' };
  const isVid = (u) => /\.(mp4|mov)(\?|$|>)/i.test(u);
  if (p.kind === 'li-doc') payload.assets = [{ document: { url: urls[0], title: p.docTitle, thumbnailUrl: thumbUrl } }];
  else if (urls.length) payload.assets = urls.map((u) => (isVid(u) ? { video: { url: u } } : { image: { url: u } }));
  if (p.kind === 'x-quote') payload.metadata = { twitter: { retweet: { id: String(p.quoteId), comment: p.text } } };
  if (p.thread) {
    const service = p.channel === 'threads' ? 'threads' : 'twitter';
    payload.text = p.thread[0];                      // Buffer rejects a chain whose outer text differs from part one
    payload.metadata = { ...(payload.metadata || {}), [service]: { thread: p.thread.map((t) => ({ text: t })) } };
  }
  return payload;
}

// ---- running ----------------------------------------------------------------------------------------------
const argv = process.argv.slice(2);
const has = (n) => argv.includes(`--${n}`);
const flag = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null; };
const log = (...a) => console.log('[text-posts]', ...a);
const readJson = (p, d = null) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const writeJson = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v, null, 1)); };
const MIME = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.pdf': 'application/pdf' };

function channelIdOf(project, ch, dry) {
  const env = projectGet(project, `channels.${ch}.buffer_channel_env`) || `BUFFER_CH_${ch.toUpperCase()}`;
  const id = projectGet(project, `channels.${ch}`) ? projectKey(project, `channels.${ch}.buffer_channel_env`) : getKey(env);
  if (!id && !dry) throw new Error(`no Buffer channel id for ${ch}: add channels.${ch}.buffer_channel_env to brand.yaml and put the id in that variable in the env file`);
  return id || `<channel id for ${ch}: ${env} not set>`;
}

async function hostFile(src, gateDir, dry) {
  if (!src || /^https?:\/\//.test(src)) return src;
  const f = path.isAbsolute(src) ? src : path.join(gateDir, src);
  if (!fs.existsSync(f)) throw new Error(`file not found: ${f}`);
  const ext = path.extname(f).toLowerCase();
  if (!MIME[ext]) throw new Error(`unsupported file type ${ext} (${path.basename(f)})`);
  if (dry) return `<would upload ${path.basename(f)}>${ext}`;
  const url = getKey('SUPABASE_URL'), key = getKey('SUPABASE_SERVICE_KEY'), bucket = getKey('SUPABASE_BUCKET', 'publicist');
  if (!url || !key) throw new Error(`cannot host ${path.basename(f)}: set SUPABASE_URL and SUPABASE_SERVICE_KEY in the env file, or give an http(s) URL`);
  const name = `${new Date().toISOString().slice(0, 10)}/${Date.now()}-${path.basename(f)}`.replace(/\s+/g, '_');
  const res = await fetch(`${url.replace(/\/$/, '')}/storage/v1/object/${bucket}/${encodeURI(name)}`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': MIME[ext], 'x-upsert': 'true' }, body: fs.readFileSync(f) });
  if (!res.ok) throw new Error(`upload failed (HTTP ${res.status})`);
  return `${url.replace(/\/$/, '')}/storage/v1/object/public/${bucket}/${encodeURI(name)}`;
}

async function bufferQueue(project, ch, fromMs, toMs) {
  const org = getKey('BUFFER_ORG_ID'), key = getKey('BUFFER_API_KEY'), id = channelIdOf(project, ch, true);
  if (!org || !key || id.startsWith('<')) return null;
  const filter = { organizationId: org, filter: { channelIds: [id], dueAt: { start: new Date(fromMs).toISOString(), end: new Date(toMs).toISOString() }, status: ['scheduled'] }, sort: [{ field: 'dueAt', direction: 'asc' }] };
  const B = bufferCmd();
  const { stdout } = await execFileP(B.cmd, [...B.pre, 'posts', 'list', '--organization-id', org, '--limit', '100', '--output', 'json', '--quiet', '--json', JSON.stringify(filter), '--fields', 'items.id,items.status,items.dueAt'], { env: { ...process.env, BUFFER_API_KEY: key }, maxBuffer: 1 << 24 });
  return (JSON.parse(stdout).items || []).map((q) => q.dueAt);
}

async function load(gateDir, cmd) {
  const project = await loadProject(clientSlug(argv));
  const s = settingsOf(project);
  const clock = makeClock(defaultZone(project));
  const data = readJson(path.join(gateDir, 'data.json')); if (!data) throw new Error(`no data.json in ${gateDir}`);
  let sel = readJson(path.join(gateDir, 'selections.json'));
  if (cmd === 'real') {
    if (!has('allow-chat-approval')) { const v = verifyStamp(gateDir); if (!v.ok) throw new Error(v.why); sel = v.sel; }
    else console.error('[text-posts] WARNING: booking on an approval given in chat (--allow-chat-approval). Every post is logged.');
  }
  if (!sel) throw new Error(`no selections.json in ${gateDir}. Nothing is scheduled until the review page is submitted (a dry run needs the picks too)`);
  const approved = (data.creatives || []).filter((c) => (sel.approved || []).some((a) => a.id === c.id));
  const probs = checkCards(approved, s, { gateDir });
  if (probs.length) throw new Error(`approved cards fail the check:\n  ${probs.join('\n  ')}`);
  const now = Date.now(), taken = {};
  for (const ch of Object.keys(KINDS)) if (s[ch].enabled) { try { taken[ch] = (await bufferQueue(project, ch, now, now + 120 * 86400e3)) || []; } catch (e) { if (cmd === 'real') throw e; taken[ch] = []; } }
  const built = buildPlan(data.creatives || [], sel, s, { now, clock, taken, start: flag('start') });
  guardPlan(built.plan, s, { gateDir });
  return { project, s, data, sel, ...built, hash: planHash(built.plan) };
}

async function pushOne(p, L, gateDir, dry) {
  try {
    if (!dry) for (const f of [...p.files, p.thumb].filter(Boolean)) if (!/^https?:/.test(f)) requireApproval({ gateDir, id: p.id, file: path.isAbsolute(f) ? f : path.join(gateDir, f), allowChat: has('allow-chat-approval') });
    if (!dry && !p.files.length) requireApproval({ gateDir, id: p.id, allowChat: has('allow-chat-approval') });
    const urls = []; for (const f of p.files) urls.push(await hostFile(f, gateDir, dry));
    const thumbUrl = p.thumb ? await hostFile(p.thumb, gateDir, dry) : null;
    const payload = payloadFor(p, { channelId: channelIdOf(L.project, p.channel, dry), urls, thumbUrl, mode: has('draft') ? 'draft' : L.s.mode });
    const key = getKey('BUFFER_API_KEY');
    if (dry && (!key || urls.some((u) => String(u).startsWith('<')) || String(payload.channelId).startsWith('<'))) return { id: p.id, channel: p.channel, when: p.when, ok: true, local: true, payload: { ...payload, channelId: String(payload.channelId).startsWith('<') ? payload.channelId : '<set>' } };
    if (!key) throw new Error('BUFFER_API_KEY is not set in the env file');
    const B = bufferCmd();
    const args = [...B.pre, 'posts', 'create', '--json', JSON.stringify(payload), '--output', 'json']; if (dry) args.push('--dry-run');
    const { stdout } = await execFileP(B.cmd, args, { env: { ...process.env }, maxBuffer: 1 << 24 });
    let id = null; try { const j = JSON.parse(stdout); id = j.id || (j.post && j.post.id) || null; } catch {}
    return { id: p.id, channel: p.channel, when: p.when, ok: dry || !!id, post_id: id };
  } catch (e) { return { id: p.id, channel: p.channel, when: p.when, ok: false, tail: String(e.stderr || e.message).split('\n').pop().slice(0, 240) }; }
}

async function main() {
  const cmd = argv[0], gateArg = argv[1] && !argv[1].startsWith('--') ? argv[1] : null;
  if (wantsHelp(argv) || !cmd || !gateArg) { console.log('usage: push.mjs check|plan|dry|real <gateDir> --client <slug> [--start YYYY-MM-DD] [--draft] [--allow-chat-approval]'); process.exit(cmd ? 2 : 0); }
  const gateDir = path.resolve(gateArg);
  if (cmd === 'check') {
    const project = await loadProject(clientSlug(argv));
    const probs = checkCards((readJson(path.join(gateDir, 'data.json')) || {}).creatives || [], settingsOf(project), { gateDir });
    if (!probs.length) { log('check: PASS'); return; }
    probs.forEach((p) => console.log(`[text-posts] ${p}`)); log(`check: FAIL, ${probs.length} problem(s). Fix the cards, never the check.`); process.exit(1);
  }
  if (!['plan', 'dry', 'real'].includes(cmd)) throw new Error(`unknown command "${cmd}"`);
  const L = await load(gateDir, cmd);
  writeJson(path.join(gateDir, 'text-plan.json'), { hash: L.hash, plan: L.plan, held: L.held, flags: L.flags });
  if (cmd === 'plan') {
    console.log(Object.keys(KINDS).map((ch) => `${L.plan.filter((p) => p.channel === ch).length} ${ch}`).join(', ') + `. Plan ${L.hash}.`);
    for (const p of L.plan) console.log(`  ${p.when}  ${p.channel.padEnd(9)} ${p.kind.padEnd(9)} ${p.id}`);
    for (const h of L.held) console.log(`  held ${h.id}: ${h.why}`);
    for (const f of L.flags) console.log(`  flag: ${f}`);
    return;
  }
  const dryFile = path.join(gateDir, 'text-results-dry.json'), realFile = path.join(gateDir, 'text-results-real.json');
  if (cmd === 'dry') {
    const res = []; for (const p of L.plan) { const r = await pushOne(p, L, gateDir, true); res.push(r); console.log(r.ok ? 'ok ' : 'ERR', r.id.padEnd(22), r.channel.padEnd(9), r.ok ? (r.local ? '(checked on this machine)' : '(Buffer accepted)') : r.tail); }
    writeJson(dryFile, { hash: L.hash, at: new Date().toISOString(), results: res });
    const bad = res.filter((r) => !r.ok).length; log(`dry run: ${res.length - bad} ok, ${bad} failed (plan ${L.hash}). Payloads in ${dryFile}`); if (bad) process.exit(1); return;
  }
  const dry = readJson(dryFile);
  if (!dry || dry.hash !== L.hash || dry.results.some((r) => !r.ok)) throw new Error(`no clean dry run of this exact plan (${L.hash}). Run \`push.mjs dry ${gateArg}\` first`);
  const done = (readJson(realFile, []) || []).filter((r) => r.ok), have = new Set(done.map((r) => r.id)), res = [...done];
  for (const p of L.plan) {
    if (have.has(p.id)) continue;                         // resume: never a second copy
    const r = await pushOne(p, L, gateDir, false); res.push(r); writeJson(realFile, res);
    console.log(r.ok ? 'ok ' : 'ERR', r.id.padEnd(22), r.channel.padEnd(9), r.ok ? r.post_id : r.tail);
  }
  const bad = res.filter((r) => !r.ok);
  log(`real: ${res.length - bad.length} booked, ${bad.length} failed (plan ${L.hash})`);
  for (const h of L.held) log(`held ${h.id}: ${h.why}`);
  if (bad.length) { log('Fix the cause and run `real` again; it books only what is not booked yet.'); process.exit(1); }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch((e) => { console.error(`[text-posts] ${e.message}`); process.exit(1); });
