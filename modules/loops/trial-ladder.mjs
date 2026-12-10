#!/usr/bin/env node
/**
 * trial-ladder.mjs: every approved clip gets up to three more shots at people who do not follow the account, as
 * Instagram TRIAL reels, and the numbers come back so you can see what each change did. Off unless the brand says
 * `modules.trials: true`. Method: modules/loops/rules/trials.md.
 *
 * The ladder for one clip, built around the main feed post the weekly run booked:
 *
 *   first   the clip as shipped, as a trial reel, the day BEFORE its main feed post (a trial posted after the
 *           main feed copy gets held back, so the trial goes first)
 *   (main)  the weekly run's own Instagram post. Not this script's.
 *   zoom    the same clip zoomed in a little (1.05x), as a trial reel, a week after the main post
 *   hook    the clip's second version (`hookAltFile`: new hook words, a different hook look, or no hook on screen,
 *           ONE change), as a trial reel, two weeks after the main post and never under 6 days after the zoom.
 *   refeed  about 90 days on, the best clips are OFFERED to the weekly run for the main feed again (`refeed` prints
 *           them; they go through the review page like any creative; nothing reposts by itself)
 *
 * One thing changes per step, so a better number can be put down to that one change (`variables` shows it).
 *
 * Always checked by a human: a clip only joins the ladder from a stamped review gate (week-push.mjs real registers
 * it with its gate folder and id), and before every real booking the tick asks modules/publish/approval.mjs whether
 * that exact file was approved: the first trial posts the approved file itself, the zoom trial is a mechanical crop
 * of the approved file (the original is checked), the hook trial's second version must itself be an approved file of
 * the item. A clip registered without its gate folder is never booked.
 *
 *   trial-ladder.mjs status   --client <slug>                    every clip on the ladder, each step, numbers so far
 *   trial-ladder.mjs plan     --client <slug>                    what the next tick would book (books nothing)
 *   trial-ladder.mjs tick     --client <slug> [--dry-run]        book the trials due in the next days, then read numbers
 *   trial-ladder.mjs register <file.json> --client <slug>        add clips (week-push.mjs real does this)
 *   trial-ladder.mjs skip     <clip> <first|zoom|hook> "<why>" --client <slug>
 *   trial-ladder.mjs measure  --client <slug>                    read the numbers of the trials already out
 *   trial-ladder.mjs record   <clip> <main|first|zoom|hook> --views N [--reach N --likes N --saves N --shares N] --client <slug>
 *   trial-ladder.mjs variables --client <slug> [--json]          what each tested change did across clips
 *   trial-ladder.mjs refeed   --client <slug> [--n 2]            JSON: clips past the refeed age, best first, for Gate 2
 *   trial-ladder.mjs offered  <clip>... --client <slug>          mark clips as offered for the main feed again
 *   trial-ladder.mjs make     <clip> zoom --client <slug>        render the zoomed copy to look at; books nothing
 *
 * State: <cache>/<slug>/trials/state.json (trial-ids.mjs). Tests: modules/loops/tests/trial-ladder.test.mjs and
 * tests/week-push.test.mjs (through the scripts/trial-ladder.mjs forwarder).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PLUGIN_ROOT, loadProject, projectGet, projectKey, moduleOn, getKey, bufferCmd, tool, wantsHelp } from '../../lib/env.mjs';
import { offsetAt, todayIn, addDays } from '../../scripts/schedule.mjs';
import { trialDir, loadTrialState, saveTrialState } from './trial-ids.mjs';

export const USAGE = 'usage: trial-ladder.mjs <status|plan|tick|register <file>|skip <clip> <step> "<why>"|measure|record <clip> <step> --views N|variables|refeed|offered <clip>...|make <clip> zoom> --client <slug> [--dry-run]';
export const STEPS = ['first', 'zoom', 'hook'];
export const STEP_NAME = { first: 'trial before the main post', zoom: 'trial, zoomed in', hook: 'trial, second version' };
export const ZOOM = 1.05;
export const FIRST_BEFORE_MAIN_H = 10;   // the first trial is out at least this long before the main post
export const FIRST_BACK_DAYS = 3;        // how many posting days before the main post a first trial may sit
export const LEAD_MIN = 45;              // never book a slot closer than this
export const HORIZON_DAYS = 45;          // how far ahead slots are reserved on paper
export const DEFAULTS = { times: ['12:00', '18:00'], firstExtra: ['15:00', '21:00'], zoomAfter: 7, hookAfter: 14, stepGap: 6, refeedAfter: 90, lookahead: 3 };
const H = 3600000, D = 86400000;
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const weekdayOf = ymd => { const [Y, M, Dd] = ymd.split('-').map(Number); return DAYS[new Date(Date.UTC(Y, M - 1, Dd)).getUTCDay()]; };
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The brand's trial settings with their defaults. */
export function trialConfig(project) {
  const t = projectGet(project, 'trials', {}) || {};
  const times = (t.times || DEFAULTS.times).map(String);
  const firstExtra = (t.first_extra_times || DEFAULTS.firstExtra).map(String);
  for (const x of [...times, ...firstExtra]) if (!HM.test(x)) throw new Error(`trials times entry "${x}" must look like "12:00"`);
  const graduation = t.graduation || 'manual';
  if (!['manual', 'automatic'].includes(graduation)) throw new Error('trials.graduation must be manual or automatic');
  const metrics = t.metrics || {};
  return {
    enabled: moduleOn(project, 'trials', 'trials.enabled'), graduation, times, firstExtra,
    zoomAfter: Number(t.zoom_after_days ?? DEFAULTS.zoomAfter), hookAfter: Number(t.hook_after_days ?? DEFAULTS.hookAfter),
    stepGap: Number(t.step_gap_days ?? DEFAULTS.stepGap), refeedAfter: Number(t.refeed_after_days ?? DEFAULTS.refeedAfter),
    lookahead: Number(t.lookahead_days ?? DEFAULTS.lookahead),
    metrics: { source: metrics.source || 'manual', tokenEnv: metrics.token_env || projectGet(project, 'publish.instagram.token_env') || null, userEnv: metrics.user_env || projectGet(project, 'publish.instagram.user_id_env') || null },
    tz: projectGet(project, 'posting.timezone'), skip: (projectGet(project, 'posting.skip_days', []) || []).map(s => String(s).toLowerCase()),
  };
}

const instant = (tz, ymd, hm) => Date.parse(`${ymd}T${hm}:00${offsetAt(tz, ymd, hm)}`);
export const isoIn = (tz, ms) => { const ymd = todayIn(tz, new Date(ms)); const hm = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms)); return `${ymd}T${hm}:00${offsetAt(tz, ymd, hm)}`; };
const minuteOf = t => Math.round(t / 60000);

// ---- pure core (tested) -------------------------------------------------------------------------------------

/**
 * Decide every step still owed, on paper, out to the horizon. Books nothing.
 *   clips: { key: { mainAt (ISO), hookAltFile?, steps: {step: {at}}, skipped: {step: why} } }
 *   cfg:   { tz, skip, times, firstExtra?, zoomAfter, hookAfter, stepGap? }
 * Returns { assign: [{ id (the clip key), step, at (ms), when (ISO) }], skip: [{ id, step, why }] }.
 */
export function planLadder(clips, cfg, now = Date.now()) {
  const firstExtra = cfg.firstExtra || DEFAULTS.firstExtra;
  const stepGap = (cfg.stepGap ?? DEFAULTS.stepGap) * D;
  const busy = new Set();
  for (const c of Object.values(clips)) for (const s of Object.values(c.steps || {})) if (s && s.at) busy.add(minuteOf(Date.parse(s.at)));
  const assign = [], skip = [];
  const earliest = now + LEAD_MIN * 60000, horizon = now + HORIZON_DAYS * D;
  const ids = Object.keys(clips).sort((a, b) => Date.parse(clips[a].mainAt) - Date.parse(clips[b].mainAt) || a.localeCompare(b));
  const owed = (c, step) => !(c.steps && c.steps[step]) && !(c.skipped && c.skipped[step]);
  const placed = {};                                                       // key -> instants of its steps (booked and planned)
  for (const id of ids) placed[id] = Object.values(clips[id].steps || {}).filter(s => s && s.at).map(s => Date.parse(s.at));
  const take = (id, step, t) => { busy.add(minuteOf(t)); placed[id].push(t); assign.push({ id, step, at: t, when: isoIn(cfg.tz, t) }); };
  const slotsOn = (ymd, times = cfg.times) => (cfg.skip.includes(weekdayOf(ymd)) ? [] : times.map(hm => instant(cfg.tz, ymd, hm)));

  // 1. the first trials have a deadline, so they pick before anything else: the usual times first, then the extra ones
  for (const id of ids) {
    const c = clips[id]; if (!owed(c, 'first')) continue;
    const main = Date.parse(c.mainAt);
    if (!(main > now)) { skip.push({ id, step: 'first', why: 'it was already on the main feed before the ladder reached it' }); continue; }
    const mainDay = todayIn(cfg.tz, new Date(main)); let picked = null;
    for (const times of [cfg.times, firstExtra]) {
      for (let back = 1, used = 0; used < FIRST_BACK_DAYS && back <= FIRST_BACK_DAYS + 4 && picked === null; back++) {
        const ymd = addDays(mainDay, -back); const slots = slotsOn(ymd, times); if (!slots.length) continue;
        used++;
        picked = slots.find(t => t >= earliest && t <= main - FIRST_BEFORE_MAIN_H * H && !busy.has(minuteOf(t))) ?? null;
      }
      if (picked !== null) break;
    }
    if (picked === null) { skip.push({ id, step: 'first', why: 'no trial slot was left before its main post' }); continue; }
    take(id, 'first', picked);
  }
  // 2. zoom, then hook: the first free usual slot on or after their day, never on the main post's day,
  //    never closer than the step gap to the clip's other trials; a hook waits for its zoom unless the zoom is skipped
  for (const [step, after] of [['zoom', cfg.zoomAfter], ['hook', cfg.hookAfter]]) {
    for (const id of ids) {
      const c = clips[id]; if (!owed(c, step)) continue;
      if (step === 'hook' && !c.hookAltFile) { skip.push({ id, step, why: 'no second hook version was rendered for this clip' }); continue; }
      let from = Math.max(earliest, Date.parse(c.mainAt) + after * D);
      if (step === 'hook' && !(c.skipped && c.skipped.zoom)) {
        const z = c.steps && c.steps.zoom ? Date.parse(c.steps.zoom.at) : assign.find(a => a.id === id && a.step === 'zoom')?.at;
        if (z === undefined) continue;                                     // its zoom is past the horizon: a later tick places both
        from = Math.max(from, z + stepGap);
      }
      if (from > horizon) continue;
      const mainDay = todayIn(cfg.tz, new Date(Date.parse(c.mainAt)));
      let picked = null;
      for (let ymd = todayIn(cfg.tz, new Date(from)), n = 0; n < 21 && picked === null; ymd = addDays(ymd, 1), n++) {
        if (ymd === mainDay) continue;
        picked = slotsOn(ymd).find(t => t >= from && !busy.has(minuteOf(t)) && placed[id].every(x => Math.abs(t - x) >= stepGap)) ?? null;
      }
      if (picked !== null) take(id, step, picked);
    }
  }
  return { assign: assign.sort((a, b) => a.at - b.at), skip };
}

/** The ffmpeg picture filter for the zoom trial: scale up, crop the middle back to exactly the same size. */
export function zoomFilter(w = 1080, h = 1920, z = ZOOM) {
  const even = n => 2 * Math.round(n / 2);
  return `scale=${even(w * z)}:${even(h * z)}:flags=lanczos,crop=${w}:${h}`;
}

/**
 * Which second version a clip's hook trial should test, so the weekly run knows what to render as `hookAltFile`.
 * ONE change per test, three kinds: 'words' (new hook words, same look), 'look' (same words, a different hook look),
 * 'none' (no hook on screen at all). A clip with alternative hook words gets 'words' or 'none'; one without gets
 * 'look' or 'none'. Fixed per clip by its id, so it never changes between runs and clips split about evenly.
 */
export function hookTrialVariable(meta = {}, id = '') {
  const pair = String(meta.hookAlt || '').trim() ? ['words', 'none'] : ['look', 'none'];
  let h = 0; for (const ch of String(id || meta.id || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return pair[h % 2];
}

/** The head of a caption, for matching a clip to its Instagram post in Buffer. */
export const normCaption = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 60);

/**
 * Follow each clip's main feed post in Buffer. clips: { key: { mainPostId?, caption, mainAt } }; posts: [{ id, status,
 * dueAt, text, type }] from the Instagram queue; trialIds: Buffer ids that are trial reels (never a main post).
 * A clip that knows its post id follows that post (a reschedule moves the ladder); one that does not is matched by the
 * head of its caption, earliest reel first. Returns { key: { postId, mainAt (ISO), status } } for the clips found.
 */
export function matchMains(clips, posts, trialIds = new Set()) {
  const out = {};
  const byId = new Map(posts.map(p => [p.id, p]));
  const usable = posts.filter(p => !trialIds.has(p.id) && (p.type || 'reel') === 'reel' && ['scheduled', 'sent'].includes(p.status)).sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
  for (const [key, c] of Object.entries(clips)) {
    const live = c.mainPostId ? byId.get(c.mainPostId) : null;
    const hit = live || (!c.mainPostId ? usable.find(p => normCaption(p.text) === normCaption(c.caption) && normCaption(c.caption)) : null);
    if (hit) out[key] = { postId: hit.id, mainAt: new Date(Date.parse(hit.dueAt)).toISOString(), status: hit.status };
  }
  return out;
}

/** The short code in an Instagram post link (/reel/<code>/ or /p/<code>/), or null. */
export const shortcode = u => String(u || '').match(/\/(?:reel|reels|p)\/([^/?#]+)/)?.[1] || null;

/**
 * Pair each posted trial (and main post) with its Instagram media id, through the post links Buffer gives back.
 * clips: the ladder state's clips; media: [{ id, permalink }] from the Instagram account.
 * Returns [[clipKey, step ('main'|'first'|'zoom'|'hook'), mediaId]].
 */
export function matchMedia(clips, media) {
  const byCode = new Map(media.map(m => [shortcode(m.permalink), m.id]).filter(([c]) => c));
  const out = [];
  for (const [key, c] of Object.entries(clips)) {
    if (c.mainUrl && byCode.get(shortcode(c.mainUrl))) out.push([key, 'main', byCode.get(shortcode(c.mainUrl))]);
    for (const [step, s] of Object.entries(c.steps || {})) { const id = s && byCode.get(shortcode(s.url)); if (id) out.push([key, step, id]); }
  }
  return out;
}

/** Turn one media's insights answer (Graph API `data: [{ name, values: [{ value }] }]`) into the numbers kept. */
export function insightNumbers(answer) {
  const val = n => { const row = (answer?.data || []).find(d => d.name === n); const v = row?.values?.[0]?.value ?? row?.total_value?.value; return v == null ? null : Number(v); };
  return { views: val('views') ?? val('plays'), reach: val('reach'), likes: val('likes'), comments: val('comments'), saves: val('saved'), shares: val('shares') };
}

/**
 * What each tested change did, across clips: for every clip whose first trial (the control, the clip as shipped) and
 * a later trial both have views, the later trial's views divided by the control's, grouped by what that trial changed
 * ('zoom', and the hook trial's 'words', 'look', 'none', or 'hook' when the run did not say). 1.0 = no difference.
 * Returns [{ variable, clips, median, ratios }], best first.
 */
export function variableReport(clips = {}, results = {}) {
  const by = {};
  for (const [key, c] of Object.entries(clips)) {
    for (const step of ['zoom', 'hook']) {
      const s = c.steps && c.steps[step]; if (!s) continue;
      const v = step === 'zoom' ? 'zoom' : (s.changed || c.hookAltChange || 'hook');
      const r = results[key] || {};
      const ctrl = Number(r.first?.views), test = Number(r[step]?.views);
      if (!(ctrl > 0) || !(test >= 0) || r[step]?.views == null) continue;
      (by[v] ||= []).push(+(test / ctrl).toFixed(2));
    }
  }
  return Object.entries(by).map(([variable, ratios]) => {
    const a = [...ratios].sort((x, y) => x - y), m = a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2;
    return { variable, clips: a.length, median: +m.toFixed(2), ratios: a };
  }).sort((x, y) => y.median - x.median);
}

/** Clips ready for the main feed again: main post at least `afterDays` old, best views first, never offered twice. */
export function refeedPicks({ now = Date.now(), clips, results = {}, offered = [], n = 2, afterDays = DEFAULTS.refeedAfter }) {
  return Object.entries(clips)
    .filter(([key, c]) => Date.parse(c.mainAt) < now && now - Date.parse(c.mainAt) >= afterDays * D && !offered.includes(key) && !offered.includes(c.id))
    .map(([key, c]) => { const r = results[key] || {}; return { key, id: c.id, mainAt: c.mainAt, bestViews: Math.max(0, ...Object.values(r).map(x => Number(x?.views || 0))), gateDir: c.gateDir || null, file: c.file, caption: c.caption }; })
    .sort((a, b) => b.bestViews - a.bestViews || a.mainAt.localeCompare(b.mainAt)).slice(0, n);
}

/**
 * The approval check one step needs before it is booked for real: which file to check, and whether it is the
 * approved file itself or a copy made from one.
 */
export function approvalFor(c, step, file) {
  if (step === 'zoom') return { gateDir: c.gateDir, id: c.id, file, source: c.file };
  if (step === 'hook') return { gateDir: c.gateDir, id: c.id, file: c.hookAltFile };
  return { gateDir: c.gateDir, id: c.id, file: c.file };
}

// ---- disk, media and booking --------------------------------------------------------------------------------

const readJson = (p, d = null) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const run = (cmd, a, o = {}) => { const r = spawnSync(cmd, a, { encoding: 'utf8', maxBuffer: 1 << 26, ...o }); return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() }; };
const isUrl = s => /^https?:\/\//i.test(String(s || ''));

function probe(mp4) {
  const r = run(tool('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', mp4]);
  const info = JSON.parse(r.out || '{}');
  const v = (info.streams || []).find(s => s.codec_type === 'video') || {};
  return { duration: Number(info.format?.duration || 0), audio: (info.streams || []).some(s => s.codec_type === 'audio'), w: v.width || 0, h: v.height || 0 };
}

/** Make the zoomed copy of a clip, the same length, size and sound. Returns its path. */
export function zoomFile(src, outDir, name) {
  const out = path.join(outDir, `${name}-zoom.mp4`);
  if (fs.existsSync(out)) return out;
  if (isUrl(src)) throw new Error('the clip is only a link, not a file on this computer, so it cannot be zoomed here');
  fs.mkdirSync(outDir, { recursive: true });
  const s = probe(src);
  const r = run(tool('ffmpeg'), ['-nostdin', '-y', '-loglevel', 'error', '-i', src, '-vf', zoomFilter(s.w || 1080, s.h || 1920), '-c:v', 'libx264', '-crf', '17', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-c:a', 'copy', '-movflags', '+faststart', out], { timeout: 10 * 60000 });
  if (r.code !== 0 || !fs.existsSync(out)) throw new Error(`could not make the zoomed copy: ${r.err.split('\n').pop()}`);
  const o = probe(out);
  const bad = !o.audio ? 'has no sound' : Math.abs(o.duration - s.duration) > 0.75 ? `is ${o.duration.toFixed(1)}s but the clip is ${s.duration.toFixed(1)}s` : (o.w !== s.w || o.h !== s.h) ? `is ${o.w}x${o.h}, the clip is ${s.w}x${s.h}` : '';
  if (bad) { fs.rmSync(out, { force: true }); throw new Error(`the zoomed copy ${bad}; a trial must not change the cut`); }
  return out;
}

/** The Instagram queue in Buffer between two instants (scheduled and sent). Throws with a plain reason. */
function igQueue(project, fromMs, toMs) {
  const org = getKey('BUFFER_ORG_ID'), key = getKey('BUFFER_API_KEY'), ch = projectKey(project, 'channels.instagram.buffer_channel_env');
  if (!org || !key || !ch) throw new Error('Buffer cannot be read (BUFFER_API_KEY, BUFFER_ORG_ID and the Instagram channel id must be set)');
  const t = bufferCmd();
  const read = (a, b) => {
    const filter = { organizationId: org, filter: { channelIds: [ch], dueAt: { start: new Date(a).toISOString(), end: new Date(b).toISOString() }, status: ['scheduled', 'sent'] }, sort: [{ field: 'dueAt', direction: 'asc' }] };
    const r = run(t.cmd, [...t.pre, 'posts', 'list', '--organization-id', org, '--limit', '100', '--output', 'json', '--quiet', '--json', JSON.stringify(filter), '--fields', 'items.id,items.status,items.dueAt,items.text,items.metadata.type']);
    if (r.code !== 0) throw new Error(`could not read the Instagram queue in Buffer: ${(r.err || r.out).slice(0, 200)}`);
    return (JSON.parse(r.out).items || []).map(i => ({ id: i.id, status: i.status, dueAt: i.dueAt, text: i.text, type: i.metadata?.type || null }));
  };
  const now = Date.now();
  return [...read(fromMs, now), ...read(now, toMs)];
}

/**
 * Read the numbers back. Two parts, each optional:
 *   1. Buffer: each booked trial's state and its Instagram link (the newer Buffer tool; needs BUFFER_API_KEY).
 *   2. Instagram: when trials.metrics.source is "graph", the Graph API (the token and account id named by
 *      publish.instagram.token_env / user_id_env) gives each post's views, reach, likes, saves and shares.
 * Otherwise numbers come in by hand with `record`. Returns how many numbers were read.
 */
async function measure(project, cfg, state, log) {
  const now = Date.now(); let n = 0;
  const newer = bufferCmd(2);
  if (getKey('BUFFER_API_KEY') && newer.found) {
    for (const c of Object.values(state.clips)) for (const s of Object.values(c.steps || {})) {
      if (!s?.postId || Date.parse(s.at) > now - 2 * H || Date.parse(s.at) < now - 45 * D) continue;
      const g = run(newer.cmd, [...newer.pre, 'posts', 'get', '--id', s.postId, '--fields', 'id,status,externalLink', '--output', 'json', '--quiet']);
      if (g.code !== 0) { if (/not found/i.test(g.err + g.out)) s.status = 'gone'; continue; }
      try { const j = JSON.parse(g.out); const p = j.post || j; s.status = p.status; s.url = p.externalLink || s.url || null; } catch {}
    }
  } else log('post links not read: BUFFER_API_KEY or the newer Buffer tool is missing');
  if (cfg.metrics.source !== 'graph') return 0;
  const token = cfg.metrics.tokenEnv ? getKey(cfg.metrics.tokenEnv) : '', user = cfg.metrics.userEnv ? getKey(cfg.metrics.userEnv) : '';
  if (!token || !user) { log(`numbers not read: publish.instagram.token_env and user_id_env must name variables that are set`); return 0; }
  const G = 'https://graph.facebook.com/v21.0';
  const media = [];
  let url = `${G}/${encodeURIComponent(user)}/media?fields=id,permalink&limit=100&access_token=${encodeURIComponent(token)}`;
  for (let page = 0; url && page < 5; page++) { const r = await fetch(url); if (!r.ok) throw new Error(`Instagram media list: HTTP ${r.status}`); const j = await r.json(); media.push(...(j.data || [])); url = j.paging?.next || null; }
  for (const [key, step, id] of matchMedia(state.clips, media)) {
    const r = await fetch(`${G}/${id}/insights?metric=views,reach,likes,comments,saved,shares&access_token=${encodeURIComponent(token)}`);
    if (!r.ok) continue;
    (state.results[key] ||= {})[step] = { ...insightNumbers(await r.json()), at: new Date().toISOString().slice(0, 10) }; n++;
  }
  return n;
}

function cleanup(slug, state, now) {
  const dir = path.join(trialDir(slug), 'media');
  if (!fs.existsSync(dir)) return;
  const keep = new Set(Object.values(state.clips).flatMap(c => Object.values(c.steps || {})).filter(s => s && Date.parse(s.at) > now - 3 * D).map(s => path.basename(s.file || '')));
  for (const f of fs.readdirSync(dir)) { const full = path.join(dir, f); if (!keep.has(f) && now - fs.statSync(full).mtimeMs > 3 * D) fs.rmSync(full, { force: true }); }
}

// ---- command line -------------------------------------------------------------------------------------------

export async function main(argv = process.argv.slice(2)) {
  if (wantsHelp(argv) || !argv.length) { console.log(USAGE); return; }
  const VALUE = new Set(['--client', '--views', '--reach', '--likes', '--saves', '--shares', '--comments', '--n']);
  const pos = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && VALUE.has(argv[i - 1])));
  const flag = n => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : null; };
  const cmd = pos[0]; const DRY = argv.includes('--dry-run');
  if (!['status', 'plan', 'tick', 'register', 'skip', 'measure', 'record', 'variables', 'refeed', 'offered', 'make'].includes(cmd)) { console.error(USAGE); process.exitCode = 1; return; }
  const project = await loadProject();
  const cfg = trialConfig(project);
  const slug = project.slug;
  const state = loadTrialState(slug);
  const save = () => { if (!DRY) saveTrialState(slug, state); };
  const log = (...a) => console.log('[trials]', ...a);
  const findKey = id => Object.keys(state.clips).find(k => k === id) || Object.keys(state.clips).filter(k => state.clips[k].id === id).sort().pop();

  if (cmd === 'register') {
    const rows = readJson(pos[1]); if (!Array.isArray(rows)) throw new Error('register needs a JSON file: [{ id, gateDir, mainAt, mainPostId, file, caption, firstComment?, hookAltFile?, hookAltChange? }]');
    let n = 0;
    for (const r of rows) {
      if (!r.id || !r.mainAt || !r.file) continue;
      const key = `${todayIn(cfg.tz || 'UTC', new Date(r.mainAt))}_${r.id}`;   // the same id next month is a different clip
      if (state.clips[key]) continue;
      if (!r.gateDir) log(`${r.id}: registered without its review gate folder, so it will never be booked (only approved clips post)`);
      state.clips[key] = { id: r.id, gateDir: r.gateDir ? path.resolve(r.gateDir) : null, mainAt: r.mainAt, mainPostId: r.mainPostId || null, file: r.file, caption: r.caption || '', firstComment: r.firstComment || null,
        hookAltFile: r.hookAltFile || null, hookAltChange: r.hookAltChange || null, registeredAt: new Date().toISOString(), steps: {}, skipped: {} };
      n++;
    }
    saveTrialState(slug, state); log(`${n} clip(s) added to the ladder`); return;
  }
  if (cmd === 'skip') {
    const [, id, step, why] = pos; const key = findKey(id);
    if (!key || !STEPS.includes(step)) throw new Error('skip needs <clip id> <first|zoom|hook> "<why>"');
    state.clips[key].skipped[step] = why || 'skipped by hand'; saveTrialState(slug, state); log(`${id}: ${step} will not be made`); return;
  }
  if (cmd === 'record') {
    const [, id, step] = pos; const key = findKey(id);
    if (!key || !['main', ...STEPS].includes(step) || flag('views') == null) throw new Error('record needs <clip id> <main|first|zoom|hook> --views N');
    const num = n => (flag(n) == null ? null : Number(flag(n)));
    (state.results[key] ||= {})[step] = { views: num('views'), reach: num('reach'), likes: num('likes'), comments: num('comments'), saves: num('saves'), shares: num('shares'), at: new Date().toISOString().slice(0, 10), by: 'hand' };
    saveTrialState(slug, state); log(`${id} ${step}: ${num('views')} views written down`); return;
  }
  if (cmd === 'variables') {
    const rows = variableReport(state.clips, state.results);
    if (argv.includes('--json')) { console.log(JSON.stringify(rows, null, 1)); return; }
    if (!rows.length) { console.log('No trial has numbers next to its control (the first trial) yet.'); return; }
    const name = { zoom: 'zoomed in', words: 'new hook words', look: 'a different hook look', none: 'no hook on screen', hook: 'the second hook version' };
    for (const r of rows) console.log(`${name[r.variable] || r.variable}: ${r.median}x the control's views (median of ${r.clips} clip${r.clips === 1 ? '' : 's'})`);
    return;
  }
  if (cmd === 'refeed') { console.log(JSON.stringify(refeedPicks({ clips: state.clips, results: state.results, offered: state.refeedOffered, n: Number(flag('n') || 2), afterDays: cfg.refeedAfter }), null, 1)); return; }
  if (cmd === 'offered') { state.refeedOffered = [...new Set([...(state.refeedOffered || []), ...pos.slice(1)])]; saveTrialState(slug, state); log(`marked as offered: ${pos.slice(1).join(', ')}`); return; }
  if (cmd === 'status') {
    if (!cfg.enabled) console.log(`trial reels are OFF for ${slug} (set modules.trials: true in brand.yaml)`);
    const keys = Object.keys(state.clips).sort((a, b) => Date.parse(state.clips[a].mainAt) - Date.parse(state.clips[b].mainAt));
    if (!keys.length) { console.log('no clips on the ladder yet'); return; }
    const num = r => (r && r.views != null ? `  ${Number(r.views).toLocaleString('en-US')} views` : '');
    console.log(`Last tick: ${state.lastTick || 'never'}${state.lastTickNote ? ` (${state.lastTickNote})` : ''}`);
    for (const k of keys) {
      const c = state.clips[k]; const res = state.results[k] || {};
      console.log(`${c.id}  main ${c.mainAt}${num(res.main)}${c.gateDir ? '' : '  (no review gate: never booked)'}`);
      for (const s of STEPS) console.log(`    ${s.padEnd(6)} ${c.steps[s] ? `booked ${c.steps[s].at} (${c.steps[s].postId})${num(res[s])}` : c.skipped[s] ? `skipped: ${c.skipped[s]}` : 'not yet'}`);
    }
    return;
  }
  if (cmd === 'make') {
    const [, id, step] = pos; const key = findKey(id);
    if (!key || step !== 'zoom') throw new Error('make needs <clip id> zoom');
    console.log(zoomFile(state.clips[key].file, path.join(trialDir(slug), 'media'), key)); return;
  }
  if (!cfg.enabled) { log(`off for ${slug}: nothing booked (set modules.trials: true in brand.yaml to turn trial reels on)`); return; }
  if (!cfg.tz) throw new Error(`project "${slug}" has no posting.timezone`);
  if (!projectGet(project, 'channels.instagram')) { log('the project has no Instagram channel; trial reels are an Instagram feature'); return; }
  if (cmd === 'measure') { const n = await measure(project, cfg, state, log); saveTrialState(slug, state); log(`numbers read for ${n} posts`); return; }

  // follow the main posts in Buffer (a rescheduled main post moves its ladder); without Buffer the registered times stand
  try {
    const now = Date.now();
    const ids = new Set(Object.values(state.clips).flatMap(c => Object.values(c.steps || {}).map(s => s?.postId)).filter(Boolean));
    const found = matchMains(state.clips, igQueue(project, now - 40 * D, now + 45 * D), ids);
    for (const [k, m] of Object.entries(found)) Object.assign(state.clips[k], { mainPostId: m.postId, mainAt: m.mainAt, mainStatus: m.status });
  } catch (e) { log(`main posts not re read: ${e.message}. The registered times are used.`); }

  // a clip with no review gate is never booked
  for (const c of Object.values(state.clips)) if (!c.gateDir) for (const s of STEPS) if (!c.steps[s] && !c.skipped[s]) c.skipped[s] = 'it was registered without its review gate, so nobody can show it was approved';

  const P = planLadder(state.clips, cfg);
  for (const s of P.skip) state.clips[s.id].skipped[s.step] = s.why;
  const due = P.assign.filter(a => a.at <= Date.now() + cfg.lookahead * D);
  if (cmd === 'plan') {
    for (const a of P.assign) console.log(`  ${a.when}  ${state.clips[a.id].id.padEnd(22)} ${STEP_NAME[a.step]}${due.includes(a) ? '   (the next tick books this)' : ''}`);
    for (const s of P.skip) console.log(`  skipped ${state.clips[s.id].id} ${s.step}: ${s.why}`);
    if (!P.assign.length && !P.skip.length) console.log('  nothing owed');
    return;
  }

  // tick
  const { requireApproval } = await import('../publish/approval.mjs');
  let booked = 0, failed = 0, refused = 0;
  for (const a of due) {
    const c = state.clips[a.id];
    try {
      let file = a.step === 'hook' ? c.hookAltFile : c.file;
      if (!isUrl(file) && !fs.existsSync(file)) { c.skipped[a.step] = `the file is gone (${path.basename(file)})`; log(`${c.id} ${a.step}: skipped, the file is gone`); continue; }
      if (!DRY) requireApproval(approvalFor(c, a.step, null));                  // the approved original, before any work
      if (a.step === 'zoom') {
        const made = path.join(trialDir(slug), 'media', `${a.id}-zoom.mp4`);
        file = DRY && !fs.existsSync(made) ? c.file : zoomFile(c.file, path.join(trialDir(slug), 'media'), a.id);
      }
      if (!DRY) requireApproval(approvalFor(c, a.step, file));
      const args = [path.join(PLUGIN_ROOT, 'scripts', 'buffer-push.mjs'), '--client', slug, '--channel', 'instagram', '--type', 'reel', '--auto', '--trial', cfg.graduation,
        '--text', c.caption, '--media', file, '--when', a.when, '--gate', c.gateDir, '--id', c.id];
      if (a.step === 'zoom' && file !== c.file) args.push('--source', c.file);   // the zoomed copy is checked through its approved original
      if (c.firstComment) args.push('--first-comment', c.firstComment);
      if (DRY) args.push('--dry-run');
      const r = run(process.execPath, args);
      const tail = r.out.split('\n').pop() || '';
      if (r.code !== 0) throw new Error(r.err.split('\n').pop() || 'buffer-push failed');
      if (DRY) { log(`would book ${c.id} ${a.step} at ${a.when}`); continue; }
      const postId = tail.match(/[0-9a-f]{24}/)?.[0]; if (!postId) throw new Error('Buffer returned no post id');
      c.steps[a.step] = { at: a.when, postId, file, bookedAt: new Date().toISOString(), status: 'scheduled', ...(a.step === 'hook' ? { changed: c.hookAltChange || 'hook' } : a.step === 'zoom' ? { changed: 'zoom' } : {}) };
      booked++; saveTrialState(slug, state);
      log(`booked ${c.id} ${a.step} at ${a.when}`);
    } catch (e) {
      const approvalProblem = /approv|stamp|review page|selections|review gate|data\.json/i.test(e.message);
      if (approvalProblem) { refused++; log(`REFUSED ${c.id} ${a.step}: ${e.message}`); continue; }
      failed++; log(`FAILED ${c.id} ${a.step}: ${e.message}`);
      const k = `${a.id}|${a.step}`; state.fails[k] = (state.fails[k] || 0) + 1;
      if (state.fails[k] >= 3 && a.step !== 'first') { c.skipped[a.step] = `could not be made after 3 tries: ${e.message.slice(0, 160)}`; log(`${c.id} ${a.step}: will not be made`); }
    }
  }
  if (!DRY) {
    try { const n = await measure(project, cfg, state, log); if (n) log(`numbers read for ${n} posts`); } catch (e) { log(`numbers skipped: ${e.message}`); }
    cleanup(slug, state, Date.now());
    state.lastTick = new Date().toISOString(); state.lastTickNote = `${booked} booked, ${failed} failed, ${refused} refused`;
  }
  save();
  log(`${DRY ? 'dry run: ' : ''}${booked} trial(s) booked, ${failed} failed, ${refused} refused (not approved), ${P.assign.length - due.length} more owed later`);
  if (failed || refused) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch(e => { console.error(`[trials] ${e.message}`); process.exit(1); });
