#!/usr/bin/env node
/**
 * format-lab.mjs: the format test. Use TikTok (or another channel the brand names) as the testing ground for new
 * looks: bigger captions, a hook that stays, punch in cuts, a graphic behind the speaker. Each format is scored
 * against the SAME clips in other formats, on the retention numbers (held at 3 seconds, how far through, saves),
 * never raw views. Method: modules/loops/rules/formats.md.
 *
 * Two modes (format-lab/formats.json, or the brand's own copy named by loops.formats.config):
 *   arms   every enabled format at once. One post is one clip in one format; a clip never posts twice inside 48
 *          hours; formats get equal turns; a format is ranked once it has enough measured posts. Only a standout
 *          (clearly ahead of the average AND of the second) is worth switching the house look for.
 *   tests  one A/B question at a time. A PAIR is one moment rendered both ways, posted at least 48 hours apart with
 *          the same caption, order alternated. A test is decided when one side wins 9 of 12 judged pairs.
 *
 * Always checked by a human, twice:
 *   1. a format only runs once it is switched on (`enable <format|test>`) after its samples were looked at;
 *   2. every variant FILE goes through the review page: `gate` (and every tick) puts the variants made since the
 *      last review into a review gate (kind "recut"). A post is booked only when modules/publish/approval.mjs says
 *      that exact file was approved there. The "house" format posts the clip approved at Gate 2, checked the same way.
 *
 *   format-lab.mjs status   --client <slug>                    formats or tests, posts, the ranking so far
 *   format-lab.mjs plan     --client <slug> [--days 3]         what the next tick would book (writes nothing)
 *   format-lab.mjs tick     --client <slug> [--dry-run]        judge, make variants, open a review, book approved posts
 *   format-lab.mjs register <file.json> --client <slug>        add approved clips (rows like the trial ladder's)
 *   format-lab.mjs enable   <format|test|group> --client <slug>   switch a format on (after looking at samples)
 *   format-lab.mjs made     <post id> <mp4> --client <slug>    hand in a variant someone built
 *   format-lab.mjs gate     --client <slug>                    put the made variants into a review gate now
 *   format-lab.mjs record   <post id> --views N --hold3 0.62 --watched 0.41 --saves N --client <slug>
 *   format-lab.mjs judge    --client <slug>                    judge only
 *
 * Clips: the ones registered here plus every clip on the trial ladder (both come from a stamped Gate 2).
 * Numbers: modules/loops/clip-lab.mjs when it exports `postNumbers(slug)` ({ <post slug>: { views, ageH, hold3,
 * pctWatched, saveRate, saves } }), else <cache>/<slug>/state/tiktok-numbers.json in that shape, else `record`.
 * State: lib/store.mjs jsonStore('format-lab'). Tests: modules/loops/tests/format-lab.test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PLUGIN_ROOT, loadProject, projectGet, projectKey, moduleOn, getKey, cacheDir, tool, wantsHelp } from '../../lib/env.mjs';
import { jsonStore } from '../../lib/store.mjs';
import { makeClock, defaultZone } from '../../lib/clock.mjs';
import { loadTrialState } from './trial-ids.mjs';

const SELF = path.dirname(fileURLToPath(import.meta.url));
export const USAGE = 'usage: format-lab.mjs <status|plan|tick|register <file>|enable <format|test|group>|made <post> <mp4>|gate|record <post> --views N ...|judge> --client <slug> [--dry-run]';
export const DEFAULTS = {
  times: ['11:00', '13:00', '15:00', '17:00', '19:00'], trialTimes: ['15:00', '21:00'], pairGapH: 48, rootGapH: 48, lookahead: 3, leadMin: 90,
  pairsNeeded: 12, winsNeeded: 9, armMinPosts: 5, standoutLift: 0.15, standoutGap: 0.10, minViews: 150, minAgeH: 48,
};
const D = 86400000;
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** The brand's format test settings with their defaults. */
export function labConfig(project) {
  const f = projectGet(project, 'loops.formats', {}) || {};
  const tz = defaultZone(project);
  const skip = (projectGet(project, 'posting.skip_days', []) || []).map(s => String(s).toLowerCase());
  return {
    enabled: moduleOn(project, 'formats', 'loops.formats.enabled'), channel: f.channel || 'tiktok', tz, skip, weekdays: [0, 1, 2, 3, 4, 5, 6].filter(d => !skip.includes(DAYS[d])),
    times: f.times || DEFAULTS.times, trialTimes: f.ig_trial_times || DEFAULTS.trialTimes, lookahead: Number(f.lookahead_days ?? DEFAULTS.lookahead),
    pairsNeeded: Number(f.pairs_needed ?? DEFAULTS.pairsNeeded), winsNeeded: Number(f.wins_needed ?? DEFAULTS.winsNeeded), armMinPosts: Number(f.min_posts_per_format ?? DEFAULTS.armMinPosts),
    renderCmd: f.render_cmd || null, tagEnv: f.buffer_tag_env || null, configFile: f.config ? (path.isAbsolute(f.config) ? f.config : path.join(project.dir, f.config)) : path.join(SELF, 'format-lab', 'formats.json'),
  };
}

// ---- pure core (tested) -------------------------------------------------------------------------------------

/** Deep merge a format's patch onto an edit plan. Arrays and plain values replace; objects merge. */
export function applyPatch(plan, patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return patch;
  const out = { ...(plan && typeof plan === 'object' && !Array.isArray(plan) ? plan : {}) };
  for (const [k, v] of Object.entries(patch)) out[k] = v && typeof v === 'object' && !Array.isArray(v) ? applyPatch(out[k], v) : v;
  return out;
}

/** Clips a test can still use: approved (a review gate and a file), a caption, not yet in this test. Newest first. */
export function eligibleRoots(roots, pairs, testId) {
  const used = new Set(pairs.filter(p => p.test === testId).map(p => p.root));
  return roots.filter(r => r.gateDir && r.file && r.caption && !used.has(r.id))
    .sort((a, b) => String(b.mainAt || '').localeCompare(String(a.mainAt || '')) || a.id.localeCompare(b.id));
}

/**
 * Book slots. `want`: [{ key, pairId, notBefore? }] in priority order; `taken`: instants already booked.
 * The slot grid is the brand's times on its posting days, at least leadMin ahead; the halves of a pair (or two posts
 * of one clip) are at least gapH apart.
 */
export function bookSlots({ now = Date.now(), want, taken = [], lastByPair = {}, days = DEFAULTS.lookahead, tz, times = DEFAULTS.times, weekdays = [1, 2, 3, 4, 5, 6], leadMin = DEFAULTS.leadMin, gapH = DEFAULTS.pairGapH }) {
  const C = makeClock(tz);
  const busy = new Set(taken.map(t => Math.round(t / 60000)));
  const last = { ...lastByPair }; const out = []; const grid = [];
  const today = C.ymd(now);
  for (let d = 0; d <= days; d++) {
    const ymd = C.ymdShift(today, d);
    if (!weekdays.includes(C.weekday(ymd))) continue;
    for (const hm of times) { const [h, mi] = hm.split(':').map(Number); const t = C.clockMs(ymd, h, mi); if (t >= now + leadMin * 60000) grid.push(t); }
  }
  grid.sort((a, b) => a - b);
  for (const w of want) {
    const t = grid.find(g => !busy.has(Math.round(g / 60000)) && (last[w.pairId] === undefined || Math.abs(g - last[w.pairId]) >= gapH * 3600000) && (!w.notBefore || g >= w.notBefore));
    if (t === undefined) continue;
    busy.add(Math.round(t / 60000));
    if (last[w.pairId] === undefined || t > last[w.pairId]) last[w.pairId] = t;
    out.push({ ...w, at: t, iso: C.iso(t) });
  }
  return out;
}

/** Which half of pair number n posts first: alternate so neither format always gets the earlier day. */
export const orderFor = n => (n % 2 === 0 ? 'ab' : 'ba');

/**
 * Compare two posts on the retention numbers (rules/formats.md): thin data is never judged; a gap counts only when it
 * is at least 2 points and bigger than what the view counts could wobble; saves count only with 8 saves between them;
 * "ahead" means winning at least two of held at 3 seconds, watched, saves per view, and losing fewer.
 * a, b: { views, ageH, hold3, pctWatched, saveRate, saves }. Returns { verdict: 'too early'|'a ahead'|'b ahead'|'mixed', rows }.
 */
export function compareCuts(a, b, { minViews = DEFAULTS.minViews, minAgeH = DEFAULTS.minAgeH } = {}) {
  const thin = x => !x || !(Number(x.views) >= minViews) || !(Number(x.ageH) >= minAgeH);
  if (thin(a) || thin(b)) return { verdict: 'too early', rows: [] };
  const noise = (p, q, na, nb) => { const m = Math.min(0.99, Math.max(0.01, (p + q) / 2)); return Math.max(0.02, 1.6 * Math.sqrt(m * (1 - m) * (1 / na + 1 / nb))); };
  const rows = [];
  for (const k of ['hold3', 'pctWatched', 'saveRate']) {
    const x = Number(a[k]), y = Number(b[k]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    let lead = 'even';
    if (k === 'saveRate') { if ((Number(a.saves) || 0) + (Number(b.saves) || 0) >= 8 && Math.abs(x - y) >= Math.max(0.002, 0.25 * Math.max(x, y))) lead = x > y ? 'a' : 'b'; }
    else if (Math.abs(x - y) >= noise(x, y, Number(a.views), Number(b.views))) lead = x > y ? 'a' : 'b';
    rows.push({ measure: k, a: x, b: y, lead });
  }
  const wa = rows.filter(r => r.lead === 'a').length, wb = rows.filter(r => r.lead === 'b').length;
  const verdict = wa >= 2 && wa > wb ? 'a ahead' : wb >= 2 && wb > wa ? 'b ahead' : 'mixed';
  return { verdict, rows };
}

/** A comparison -> 'a' | 'b' | 'tie' | 'early'. */
export function pairResult(cmp) {
  if (!cmp || cmp.verdict === 'too early') return 'early';
  return cmp.verdict === 'a ahead' ? 'a' : cmp.verdict === 'b ahead' ? 'b' : 'tie';
}

/** The state of an A/B test from its judged pairs. */
export function decide(results, { pairsNeeded = DEFAULTS.pairsNeeded, winsNeeded = DEFAULTS.winsNeeded } = {}) {
  const judged = results.filter(r => r === 'a' || r === 'b' || r === 'tie').slice(0, pairsNeeded);
  const a = judged.filter(r => r === 'a').length, b = judged.filter(r => r === 'b').length, tie = judged.length - a - b;
  const left = pairsNeeded - judged.length;
  let state = 'running';
  if (b >= winsNeeded) state = 'b wins';
  else if (a >= winsNeeded) state = 'a wins';
  else if (left === 0 || (a + left < winsNeeded && b + left < winsNeeded)) state = 'no clear difference';
  return { state, a, b, tie, judged: judged.length, left: state === 'running' ? left : 0 };
}

/**
 * The next (clip, format) posts to make in arms mode. roots: [{ id, look }], arms: [{ id, looks? }], posts: [{ root, arm }].
 * Fewest posted format first, then the clip used least; never a (clip, format) twice; a format with `looks` only
 * goes on clips of those looks.
 */
export function pickNext({ roots, arms, posts, want }) {
  const done = new Set(posts.map(p => `${p.root}|${p.arm}`));
  const armCount = Object.fromEntries(arms.map(a => [a.id, posts.filter(p => p.arm === a.id).length]));
  const rootCount = Object.fromEntries(roots.map(r => [r.id, posts.filter(p => p.root === r.id).length]));
  const out = [];
  for (let n = 0; n < want; n++) {
    let best = null;
    for (const a of arms) for (const r of roots) {
      if (done.has(`${r.id}|${a.id}`) || (a.looks && !a.looks.includes(r.look))) continue;
      const key = [armCount[a.id], rootCount[r.id], `${a.id}|${r.id}`];
      if (!best || key[0] < best.key[0] || (key[0] === best.key[0] && (key[1] < best.key[1] || (key[1] === best.key[1] && key[2] < best.key[2])))) best = { key, root: r.id, arm: a.id };
    }
    if (!best) break;
    out.push({ root: best.root, arm: best.arm }); done.add(`${best.root}|${best.arm}`); armCount[best.arm]++; rootCount[best.root]++;
  }
  return out;
}

/**
 * Rank the formats. rows: [{ root, arm, hold3, pctWatched, saveRate }] for posts with enough views. Each number is
 * compared with the average of the SAME clip across its formats, so a strong clip lifts nothing.
 * Returns [{ arm, n, lift, hold3, pctWatched, saveRate, ranked }] best first.
 */
export function rankArms(rows, { minPosts = DEFAULTS.armMinPosts } = {}) {
  const KEYS = ['hold3', 'pctWatched', 'saveRate'];
  const byRoot = {}; for (const r of rows) (byRoot[r.root] ||= []).push(r);
  const lifts = {};
  for (const list of Object.values(byRoot)) {
    if (list.length < 2) continue;
    for (const k of KEYS) {
      const vals = list.map(r => r[k]).filter(v => typeof v === 'number');
      const mean = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
      if (!(mean > 0)) continue;
      for (const r of list) if (typeof r[k] === 'number') ((lifts[r.arm] ||= {})[k] ||= []).push(r[k] / mean - 1);
    }
  }
  const avg = a => (a && a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  return Object.entries(lifts).map(([arm, m]) => {
    const per = Object.fromEntries(KEYS.map(k => [k, avg(m[k])]));
    const have = KEYS.map(k => per[k]).filter(v => v !== null);
    return { arm, n: Math.max(0, ...KEYS.map(k => (m[k] || []).length)), lift: have.length ? have.reduce((a, b) => a + b, 0) / have.length : null, ...per };
  }).filter(x => x.lift !== null).map(x => ({ ...x, ranked: x.n >= minPosts })).sort((a, b) => Number(b.ranked) - Number(a.ranked) || b.lift - a.lift);
}

/** Is the top format a standout? Only a clear winner is worth making the default; a narrow lead decides nothing. */
export function standout(ranked, { lift = DEFAULTS.standoutLift, gap = DEFAULTS.standoutGap } = {}) {
  const r = (ranked || []).filter(x => x.ranked);
  if (r.length < 2) return false;
  return r[0].lift >= lift && r[0].lift - r[1].lift >= gap;
}

/** The first free Instagram trial slot for a format at or after fromMs (formats marked igTrial). */
export function trialSlot({ fromMs, now = Date.now(), taken = [], days = 6, tz, times = DEFAULTS.trialTimes, weekdays = [1, 2, 3, 4, 5, 6], leadMin = DEFAULTS.leadMin }) {
  const C = makeClock(tz);
  const busy = new Set(taken.map(t => Math.round(t / 60000)));
  for (let d = 0; d <= days; d++) {
    const ymd = C.ymdShift(C.ymd(fromMs), d);
    if (!weekdays.includes(C.weekday(ymd))) continue;
    for (const hm of times) { const [h, mi] = hm.split(':').map(Number); const t = C.clockMs(ymd, h, mi); if (t >= fromMs && t >= now + leadMin * 60000 && !busy.has(Math.round(t / 60000))) return t; }
  }
  return null;
}

export const postSlug = (root, fmt) => `${root}-f${String(fmt).replace(/[^a-z0-9]/gi, '').slice(0, 14)}`;

/** Where a variant stands before it may post: 'post' | 'make' | 'review' | 'waiting'. Pure; the tick acts on it. */
export function variantStage(p, fmt) {
  if (p.failed) return 'failed';
  if (fmt.asShipped) return 'post';
  if (!p.mp4) return 'make';
  if (!p.review) return 'review';
  return 'post';
}

// ---- disk and booking -----------------------------------------------------------------------------------------

const readJson = (p, d = null) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const run = (cmd, a, o = {}) => { const r = spawnSync(cmd, a, { encoding: 'utf8', maxBuffer: 1 << 26, ...o }); return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() }; };
const isUrl = s => /^https?:\/\//i.test(String(s || ''));

/** Every approved clip a format can use: registered here, plus the trial ladder's. */
function rootsOf(slug, state) {
  const out = new Map();
  for (const c of Object.values(loadTrialState(slug).clips || {})) if (c.gateDir) out.set(c.id, { id: c.id, gateDir: c.gateDir, file: c.file, caption: c.tiktokCaption || c.caption, mainAt: c.mainAt, look: c.look || 'default', planFile: c.planFile || null, duration: c.duration || null });
  for (const r of Object.values(state.roots || {})) out.set(r.id, r);
  return [...out.values()];
}

/** Numbers per post slug: the clip lab when it offers them, else the numbers file, then anything recorded by hand. */
async function numbers(slug, state) {
  let got = {};
  try { const lab = await import('./clip-lab.mjs'); if (typeof lab.postNumbers === 'function') got = (await lab.postNumbers(slug)) || {}; } catch {}
  const file = readJson(path.join(cacheDir(slug), 'state', 'tiktok-numbers.json'), {}) || {};
  return { ...file, ...got, ...(state.recorded || {}) };
}

/** Make one variant file. Returns the mp4 path or throws; throws { needsMaker } when nobody can make it here. */
function makeVariant(cfg, root, fmt, slug, outDir) {
  const mp4 = path.join(outDir, `${slug}.mp4`);
  if (fs.existsSync(mp4)) return mp4;
  if (fmt.maker || !cfg.renderCmd || !root.planFile) throw Object.assign(new Error(fmt.maker ? `needs the maker "${fmt.maker}"` : !cfg.renderCmd ? 'no renderer is set (loops.formats.render_cmd)' : 'the clip has no edit plan to render from'), { needsMaker: true });
  fs.mkdirSync(outDir, { recursive: true });
  const planOut = path.join(outDir, `${slug}.plan.json`);
  fs.writeFileSync(planOut, JSON.stringify(applyPatch(readJson(root.planFile, {}), fmt.patch || {}), null, 1));
  const r = run('/bin/sh', ['-c', cfg.renderCmd], { env: { ...process.env, SM_PLAN: planOut, SM_SOURCE_PLAN: root.planFile, SM_PATCH: JSON.stringify(fmt.patch || {}), SM_OUT: mp4, SM_CLIP: root.file }, timeout: 30 * 60000 });
  if (r.code !== 0 || !fs.existsSync(mp4)) throw new Error(`render failed for ${slug}: ${(r.err || r.out).split('\n').slice(-2).join(' | ').slice(0, 300)}`);
  const pr = run(tool('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', mp4]);
  const info = JSON.parse(pr.out || '{}');
  if (!(info.streams || []).some(s => s.codec_type === 'audio')) { fs.rmSync(mp4); throw new Error(`${slug} rendered with no sound`); }
  if (root.duration && Math.abs(Number(info.format?.duration || 0) - Number(root.duration)) > 0.75) { fs.rmSync(mp4); throw new Error(`${slug} changed length; a format must not change the cut`); }
  return mp4;
}

/** Put every made variant that has not been reviewed into one new review gate. Returns its folder or null. */
function openReview(project, cfg, state, items, log, dry) {
  const todo = items.filter(x => x.p.mp4 && !x.p.review && !x.p.failed && !x.fmt.asShipped);
  if (!todo.length) return null;
  const C = makeClock(cfg.tz);
  const dir = path.join(cacheDir(project.slug), 'formatlab', 'review', `${C.ymd()}-${Date.now().toString(36)}`);
  if (dry) { log(`[dry-run] would put ${todo.length} variant(s) into a review gate`); return null; }
  fs.mkdirSync(dir, { recursive: true });
  const g = run(process.execPath, [path.join(PLUGIN_ROOT, 'scripts', 'gate.mjs'), 'init', dir]);
  if (g.code !== 0) throw new Error(`could not open a review gate: ${g.err}`);
  const creatives = todo.map(({ p, fmt, root }) => {
    const asset = `${p.slug}.mp4`;
    try { fs.linkSync(p.mp4, path.join(dir, asset)); } catch { fs.copyFileSync(p.mp4, path.join(dir, asset)); }
    return { id: p.slug, kind: 'recut', assets: [asset], caption: root.caption, captionShape: 'line', duration: root.duration || 1, hook: `${root.id}: ${fmt.name}`,
      context: { lineage: root.id, round: 0, change: `format test: ${fmt.name}` }, channel: cfg.channel };
  });
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({ mode: 'creative', client: projectGet(project, 'name', project.slug), dateline: `Format test variants, ${C.ymd()}`, channels: [cfg.channel], creatives }, null, 1));
  for (const { p } of todo) p.review = { gateDir: dir, id: p.slug };
  log(`${todo.length} variant(s) wait for review: node "${path.join(PLUGIN_ROOT, 'scripts', 'review-server.mjs')}" "${dir}"`);
  return dir;
}

/** Book one approved post on the format channel (and an Instagram trial when the format says so). */
function book(project, cfg, p, fmt, root, slot, dry, state) {
  const appr = fmt.asShipped ? { gateDir: root.gateDir, id: root.id } : p.review;
  const file = fmt.asShipped ? root.file : p.mp4;
  const args = [path.join(PLUGIN_ROOT, 'scripts', 'buffer-push.mjs'), '--client', project.slug, '--channel', cfg.channel, '--auto', '--when', slot.iso, '--text', root.caption, '--media', file, '--gate', appr.gateDir, '--id', appr.id];
  const tag = cfg.tagEnv ? getKey(cfg.tagEnv) : ''; if (tag) args.push('--tag', tag);
  const r = run(process.execPath, dry ? [...args, '--dry-run'] : args);
  if (r.code !== 0) throw new Error(r.err.split('\n').pop() || 'buffer-push failed');
  if (dry) return null;
  const id = r.out.split('\n').pop().match(/[0-9a-f]{24}/)?.[0]; if (!id) throw new Error('Buffer returned no post id');
  const out = { bufferId: id, at: slot.iso };
  if (fmt.igTrial && projectGet(project, 'channels.instagram')) {
    const taken = (state.posts || []).map(x => x.trial?.at && Date.parse(x.trial.at)).filter(Boolean);
    const t = trialSlot({ fromMs: slot.at, taken, tz: cfg.tz, times: cfg.trialTimes, weekdays: cfg.weekdays });
    if (t) {
      const C = makeClock(cfg.tz);
      const tr = run(process.execPath, [path.join(PLUGIN_ROOT, 'scripts', 'buffer-push.mjs'), '--client', project.slug, '--channel', 'instagram', '--type', 'reel', '--auto', '--trial', 'manual', '--when', C.iso(t), '--text', root.caption, '--media', file, '--gate', appr.gateDir, '--id', appr.id]);
      const tid = tr.out.split('\n').pop().match(/[0-9a-f]{24}/)?.[0];
      if (tr.code === 0 && tid) out.trial = { bufferId: tid, at: C.iso(t) };
    }
  }
  return out;
}

// ---- command line ---------------------------------------------------------------------------------------------

export async function main(argv = process.argv.slice(2)) {
  if (wantsHelp(argv) || !argv.length) { console.log(USAGE); return; }
  const VALUE = new Set(['--client', '--views', '--hold3', '--watched', '--saves', '--age-h', '--days']);
  const pos = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && VALUE.has(argv[i - 1])));
  const flag = n => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : null; };
  const cmd = pos[0]; const DRY = argv.includes('--dry-run') || cmd === 'plan';   // plan is a dry run that says so
  if (!['status', 'plan', 'tick', 'register', 'enable', 'made', 'gate', 'record', 'judge'].includes(cmd)) { console.error(USAGE); process.exitCode = 1; return; }
  const project = await loadProject();
  const cfg = labConfig(project);
  const store = jsonStore('format-lab', { slug: project.slug });
  const state = store.read({ roots: {}, posts: [], pairs: [], decided: [], recorded: {}, enabled: [] });
  const config = readJson(cfg.configFile); if (!config) throw new Error(`no formats file at ${cfg.configFile}`);
  const log = (...a) => console.log('[format-lab]', ...a);
  const save = () => { if (!DRY) store.write(state); };
  const isOn = f => f && (f.enabled === true || state.enabled.includes(f.id) || (f.group && state.enabled.includes(f.group)));
  const formats = config.mode === 'tests' ? config.tests.flatMap(t => [{ ...t.a, id: `${t.id}:a`, test: t.id }, { ...t.b, id: `${t.id}:b`, test: t.id }]) : config.arms;
  const fmtOf = id => formats.find(f => f.id === id);

  if (cmd === 'register') {
    const rows = readJson(pos[1]); if (!Array.isArray(rows)) throw new Error('register needs a JSON file: [{ id, gateDir, file, caption, mainAt?, planFile?, duration?, look? }]');
    let n = 0; for (const r of rows) { if (!r.id || !r.gateDir || !r.file) { log(`${r.id || '(no id)'}: needs id, gateDir and file; only approved clips are used`); continue; } state.roots[r.id] = { ...r, gateDir: path.resolve(r.gateDir) }; n++; }
    store.write(state); log(`${n} clip(s) added`); return;
  }
  if (cmd === 'enable') {
    const id = pos[1]; const hit = [...(config.arms || []), ...(config.tests || [])].some(f => f.id === id || f.group === id);
    if (!hit) throw new Error(`no format, test or group "${id}" in ${cfg.configFile}`);
    state.enabled = [...new Set([...state.enabled, id])]; store.write(state); log(`${id} is on: its variants go to the review page from the next tick`); return;
  }
  if (cmd === 'made') {
    const [, postId, mp4] = pos; const p = state.posts.find(x => x.slug === postId || x.id === postId);
    if (!p || !mp4 || !fs.existsSync(mp4)) throw new Error('made needs <post id> <existing mp4>');
    p.mp4 = path.resolve(mp4); delete p.review; delete p.failed; store.write(state); log(`${postId} handed in; it goes to the review page next`); return;
  }
  if (cmd === 'record') {
    const id = pos[1]; if (!id || flag('views') == null) throw new Error('record needs <post id> --views N [--hold3 0.6 --watched 0.4 --saves N --age-h 72]');
    const views = Number(flag('views')), saves = flag('saves') == null ? null : Number(flag('saves'));
    state.recorded[id] = { views, hold3: flag('hold3') == null ? null : Number(flag('hold3')), pctWatched: flag('watched') == null ? null : Number(flag('watched')), saves, saveRate: saves != null && views ? saves / views : null, ageH: Number(flag('age-h') || 999), by: 'hand' };
    store.write(state); log(`${id}: numbers written down`); return;
  }

  const roots = rootsOf(project.slug, state);
  const rootById = new Map(roots.map(r => [r.id, r]));
  const nums = await numbers(project.slug, state);

  // judge: arms rank every format against the same clips; tests judge each pair
  const rows = state.posts.filter(p => p.postedAt && nums[p.slug] && Number(nums[p.slug].views) >= DEFAULTS.minViews).map(p => ({ root: p.root, arm: p.arm, ...nums[p.slug] }));
  const ranking = rankArms(rows, { minPosts: cfg.armMinPosts });
  for (const pr of state.pairs) {
    if (['a', 'b', 'tie'].includes(pr.result) || !pr.a.postedAt || !pr.b.postedAt) continue;
    pr.result = pairResult(compareCuts(nums[pr.a.slug], nums[pr.b.slug]));
  }
  const lines = [];
  if (config.mode === 'tests') for (const t of config.tests) {
    const res = state.pairs.filter(p => p.test === t.id).map(p => p.result || 'early'); if (!res.length) continue;
    const d = decide(res, cfg); lines.push(`${t.id}: ${t.b.name} ${d.b}, ${t.a.name} ${d.a}, even ${d.tie} of ${d.judged} judged pairs (${d.state}${d.state === 'running' ? `, ${d.left} to go` : ''})`);
    if (d.state !== 'running' && !state.decided.some(x => x.test === t.id)) {
      state.decided.push({ test: t.id, at: new Date().toISOString(), ...d });
      if (!DRY) { const { notify } = await import('../../lib/notify.mjs'); await notify({ title: `Format test decided: ${t.id}`, body: `${t.question} ${t.b.name} won ${d.b}, ${t.a.name} won ${d.a}, even ${d.tie}. Result: ${d.state}.`, kind: 'review' }); }
    }
  } else {
    const name = id => fmtOf(id)?.name || id;
    for (const r of ranking) lines.push(`${name(r.arm)}: ${r.lift >= 0 ? '+' : ''}${(r.lift * 100).toFixed(0)}% against the same clips, ${r.n} posts${r.ranked ? '' : ' (too few yet)'}`);
    if (standout(ranking) && !state.standoutTold && !DRY) {
      const { notify } = await import('../../lib/notify.mjs');
      await notify({ title: `Format test: ${name(ranking[0].arm)} is clearly ahead`, body: `${name(ranking[0].arm)} holds viewers ${(ranking[0].lift * 100).toFixed(0)}% better than the same clips in other formats. Worth making it the house look? Nothing changes until you say so.`, kind: 'review' });
      state.standoutTold = new Date().toISOString();
    }
  }
  if (cmd === 'judge') { lines.forEach(l => log(l)); if (!lines.length) log('nothing judged yet'); save(); return; }
  if (cmd === 'status') {
    console.log(`format test is ${cfg.enabled ? 'ON' : 'off'} for ${project.slug} (${config.mode} mode, channel ${cfg.channel}); ${roots.length} approved clip(s) to use`);
    for (const f of config.mode === 'tests' ? config.tests : config.arms) console.log(`  ${isOn(f) ? 'on ' : 'off'}  ${f.id.padEnd(20)} ${f.name || f.question}`);
    lines.forEach(l => console.log(`  ${l}`));
    for (const p of state.posts.slice(-20)) console.log(`   ${String(p.postedAt || p.failed || (p.review ? 'at review' : p.mp4 ? 'made' : 'to make')).slice(0, 25).padEnd(26)} ${p.slug}`);
    return;
  }
  if (!cfg.enabled) { log(`off for ${project.slug}: nothing made or booked (set modules.formats: true in brand.yaml)`); return; }
  if (!projectGet(project, `channels.${cfg.channel}`)) { log(`the brand has no "${cfg.channel}" channel; set loops.formats.channel to one of its channels`); return; }

  // open new posts for the look ahead window
  const slotsWanted = cfg.times.length * cfg.lookahead;
  if (config.mode === 'tests') {
    const test = config.tests.find(t => isOn(t) && !state.decided.some(d => d.test === t.id));
    if (test) {
      const mine = state.pairs.filter(p => p.test === test.id);
      const open = mine.reduce((n, p) => n + ['a', 'b'].filter(s => !p[s].postedAt && !p[s].failed).length, 0);
      const free = eligibleRoots(roots, state.pairs, test.id);
      for (let i = 0; open + i * 2 < slotsWanted && i < free.length && mine.length < cfg.pairsNeeded + 4; i++) {
        const r = free[i];
        const pr = { id: `${test.id}:${r.id}`, test: test.id, root: r.id, order: orderFor(mine.length), a: { slug: postSlug(r.id, `${test.id}a`), arm: `${test.id}:a`, root: r.id }, b: { slug: postSlug(r.id, `${test.id}b`), arm: `${test.id}:b`, root: r.id } };
        state.pairs.push(pr); mine.push(pr);
      }
    } else log('no test is switched on: look at samples, then run "enable <test>"');
  } else {
    const on = config.arms.filter(isOn);
    const open = state.posts.filter(p => !p.postedAt && !p.failed).length;
    for (const n of pickNext({ roots: roots.map(r => ({ id: r.id, look: r.look || 'default' })), arms: on, posts: state.posts, want: Math.max(0, slotsWanted - open) })) state.posts.push({ ...n, slug: postSlug(n.root, n.arm), openedAt: new Date().toISOString() });
  }

  // every variant that is not booked yet: make it, send it to review, or book it
  const halves = config.mode === 'tests'
    ? state.pairs.filter(p => !['a', 'b', 'tie'].includes(p.result)).flatMap(pr => { const [f, s] = pr.order === 'ab' ? ['a', 'b'] : ['b', 'a']; return [pr[f], ...(pr[f].postedAt ? [pr[s]] : [])].map(h => ({ p: h, pair: pr.id })); })
    : state.posts.map(p => ({ p, pair: p.root }));
  const work = halves.filter(({ p }) => !p.postedAt && !p.failed).map(x => ({ ...x, fmt: fmtOf(x.p.arm), root: rootById.get(x.p.root) })).filter(x => x.fmt && x.root);
  const needMaker = [];
  for (const x of work) {
    if (variantStage(x.p, x.fmt) !== 'make') continue;
    if (DRY) continue;
    try { x.p.mp4 = makeVariant(cfg, x.root, x.fmt, x.p.slug, path.join(cacheDir(project.slug), 'formatlab', 'variants')); }
    catch (e) { if (e.needsMaker) needMaker.push({ post: x.p.slug, clip: x.root.id, format: x.fmt.name, patch: x.fmt.patch || null, maker: x.fmt.maker || null, why: e.message }); else { x.p.failed = e.message; log(`not made (${x.p.slug}): ${e.message}`); } }
  }
  openReview(project, cfg, state, work, log, DRY);
  if (cmd === 'gate') { save(); log(`${work.filter(x => x.p.review && !x.p.postedAt).length} variant(s) at review`); return; }

  // book the posts whose file passed review: the channel's own queue counts as taken, so nothing shares a slot
  const { requireApproval, verifyStamp } = await import('../publish/approval.mjs');
  const ready = [];
  for (const x of work) {
    if (variantStage(x.p, x.fmt) !== 'post') continue;
    const appr = x.fmt.asShipped ? { gateDir: x.root.gateDir, id: x.root.id, file: x.root.file } : { ...x.p.review, file: x.p.mp4 };
    if (!DRY) {
      if (!x.fmt.asShipped) {
        const v = verifyStamp(appr.gateDir);
        if (!v.sel) { continue; }                                              // not reviewed yet: it waits, quietly
        const sel = v.sel; if ((sel.rejected || []).includes(appr.id)) { x.p.failed = 'rejected at review'; continue; }
        if ((sel.fixes || []).some(f => f.id === appr.id)) { x.p.failed = 'sent back for a fix at review'; continue; }
      }
      try { requireApproval(appr); } catch (e) { log(`REFUSED ${x.p.slug}: ${e.message}`); continue; }
    }
    ready.push(x);
  }
  const taken = [...state.posts, ...state.pairs.flatMap(pr => [pr.a, pr.b])].map(p => p.postedAt && Date.parse(p.postedAt)).filter(Boolean);
  try {
    const { bufferQueue } = await import('../../scripts/week-push.mjs');
    for (const q of bufferQueue(projectKey(project, `channels.${cfg.channel}.buffer_channel_env`), Date.now(), Date.now() + (cfg.lookahead + 2) * D)) taken.push(Date.parse(q.dueAt));
  } catch (e) { if (!DRY) { log(`nothing booked: the ${cfg.channel} queue cannot be read, so a slot could collide (${e.message})`); ready.length = 0; } }
  const lastBy = {}; for (const p of [...state.posts, ...state.pairs.flatMap(pr => [pr.a, pr.b])]) if (p.postedAt) { const k = config.mode === 'tests' ? `${p.root}:pair` : p.root; lastBy[k] = Math.max(lastBy[k] || 0, Date.parse(p.postedAt)); }
  const slots = bookSlots({ want: ready.map(x => ({ key: x.p.slug, pairId: config.mode === 'tests' ? `${x.root.id}:pair` : x.root.id, x })), taken, lastByPair: lastBy, days: cfg.lookahead, tz: cfg.tz, times: cfg.times, weekdays: cfg.weekdays, gapH: config.mode === 'tests' ? DEFAULTS.pairGapH : DEFAULTS.rootGapH });
  let booked = 0;
  for (const s of slots) {
    const { x } = s;
    try {
      const done = book(project, cfg, x.p, x.fmt, x.root, s, DRY, state);
      if (DRY) { log(`[dry-run] would post ${x.p.slug} (${x.fmt.name}) at ${s.iso}`); continue; }
      x.p.postedAt = done.at; x.p.bufferId = done.bufferId; if (done.trial) x.p.trial = done.trial; booked++;
      log(`${x.p.slug} (${x.fmt.name}) booked for ${s.iso}`); save();
    } catch (e) { x.p.tries = (x.p.tries || 0) + 1; if (x.p.tries >= 2) x.p.failed = e.message; log(`not posted (${x.p.slug}): ${e.message}`); }
  }
  if (needMaker.length && !DRY) fs.writeFileSync(path.join(cacheDir(project.slug), 'formatlab-make.json'), JSON.stringify(needMaker, null, 1));
  save();
  lines.forEach(l => log(l));
  log(`${DRY ? 'dry run: ' : ''}${booked} post(s) booked, ${ready.length - slots.length} approved and waiting for a slot, ${work.filter(x => x.p.review && !x.p.postedAt).length} at review${needMaker.length ? `, ${needMaker.length} waiting on someone to make them (formatlab-make.json)` : ''}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch(e => { console.error(`[format-lab] ${e.message}`); process.exit(1); });
