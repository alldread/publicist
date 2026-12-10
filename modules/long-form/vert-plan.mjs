#!/usr/bin/env node
// vert-plan.mjs <job> --client <slug> [--count 6] [--dry-run] [--style stack|letterbox|room|push|cutout] [--render [--only a,b]]
// The planner for vertical clips: a finished long video in, five or six vertical clips out, with no hand work.
//   1 pick      one model call reads the long video's words and proposes clips; code keeps the ones that are 35 to
//               60 s, start and end on a sentence, do not overlap, pass the scorecard gates, and can be found by vert.mjs
//   2 graphics  one model call per clip writes its graphics; code checks reading time and the busy rule with vert.mjs's
//               own maths (lib/vert-rules.mjs), that every number and name is something the speaker says, and the
//               logos; one retry with the exact problems, then a graphic that still fails is dropped
//   3 write     verts/<name>.json per clip and verts/manifest.json in the job folder
//   4 render    each clip through vert.mjs (skipped by --dry-run)
// --render skips 1 to 3 and renders what the manifest already holds (--only picks clips by name).
// Logos: <name>.png in the brand's logo folder (brand.yaml paths.logos, else <cache>/<client>/logos). A company with no
// logo file is named in the notes; its graphic runs without the logo.
// Model calls: lib/claude.mjs (the model always named). Answers are kept in the job folder (vertplan/) so a bad pick
// can be read back. Offline: LONG_FORM_VERTPLAN_REPLAY=<folder of pick.1.txt, graphics.<name>.1.txt ...>.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { jobDir, outDir as jobOut, readJob, readJSON, writeJSON, logosDir } from './lib/job.mjs';
import { progress, note, main, projectId } from './lib/progress.mjs';
import { buildPickPrompt, checkPicks, buildGraphicsPrompt, checkGraphics, problemsOf, finalize, boardEvents, styleFor, STYLES, GATE, LEN, GRAPHICS } from './lib/vert-plan-rules.mjs';
import { claude as ask } from '../research/lib/claude.mjs';
import { pngLooksLikeLogo } from './lib/logo-check.mjs';
import { loadSettings } from './lib/settings.mjs';
import { clientSlug } from '../../lib/env.mjs';

const id = await projectId();
const argv = process.argv.slice(3);
const has = (f) => argv.includes(f);
const val = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : null);
const count = Math.max(1, Math.min(10, Number(val('--count')) || 6));
const forced = val('--style');
if (forced && !STYLES.includes(forced)) { console.error(`--style must be one of ${STYLES.join(', ')}`); process.exit(2); }
const dir = jobDir(id);
const rawDir = path.join(dir, 'vertplan');
const outDir = path.join(dir, 'verts');
const LOGOS = await logosDir();
const PREFIX = 'auto-';   // a planned clip never takes a hand made clip's name

function claude(prompt, tag) {
  const replay = process.env.LONG_FORM_VERTPLAN_REPLAY && path.join(process.env.LONG_FORM_VERTPLAN_REPLAY, `${tag}.txt`);
  const p = replay && fs.existsSync(replay) ? Promise.resolve(fs.readFileSync(replay, 'utf8')) : ask(prompt, { label: `the planner call (${tag})`, timeoutMs: 15 * 60000 });
  return p.then((raw) => { fs.mkdirSync(rawDir, { recursive: true }); fs.writeFileSync(path.join(rawDir, `${tag}.txt`), raw); calls++; return raw; });
}
let calls = 0;
const parse = (raw) => JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
const again = (prompt, problems, raw) => `${prompt}\n\n# Your last answer had these problems; fix them and answer with the whole JSON again\n${problems.map((e) => `- ${e}`).join('\n')}\n\nYour last answer:\n${raw}`;
// a logo counts only when its file opens as a real, drawable PNG (an error page saved as .png never goes on screen)
const logosOnFile = () => new Set(fs.existsSync(LOGOS) ? fs.readdirSync(LOGOS).filter((f) => f.endsWith('.png') && pngLooksLikeLogo(fs.readFileSync(path.join(LOGOS, f))).ok).map((f) => f.slice(0, -4)) : []);
const missingLogos = new Map();

/** Step 2 for one clip: the graphics, checked, one retry, then the list vert.mjs will take. Null when the clip cannot carry them. */
async function graphicsFor(clip, { plan, lw, title, slideTexts, settings }) {
  const events = boardEvents(plan, clip.segs, slideTexts);
  const prompt = buildGraphicsPrompt({ clip, lw, events, logos: [...logosOnFile()], title, settings });
  const tries = [];
  let raw = '', res = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    raw = await claude(attempt === 1 ? prompt : again(prompt, problemsOf(res), raw), `graphics.${clip.name}.${attempt}`);
    try { res = checkGraphics(parse(raw), { clip, words: plan.words, lw, logos: logosOnFile(), events }); } catch (e) { res = { items: [], soft: [`not valid JSON (${e.message.slice(0, 60)})`], needLogos: [], companies: {} }; }
    for (const name of res.needLogos) missingLogos.set(name, res.companies[name] || name);
    let fin;
    try { fin = finalize(res, { clip, words: plan.words, logos: logosOnFile(), events }); } catch (e) { fin = { ok: false, why: e.message, dropped: [], notes: [] }; }
    const problems = problemsOf(res);
    note(`${clip.name} graphics, attempt ${attempt}: ${res.items.length} written, ${problems.length} problems${problems.length ? `: ${problems.slice(0, 4).join('; ')}` : ''}`);
    tries.push({ attempt, fin, problems: problems.length });
    if (!problems.length) break;
  }
  // the better of the two answers: one that passes, then the one that lost the fewest graphics
  const good = tries.filter((t) => t.fin.ok).sort((a, b) => (a.fin.dropped.length + a.fin.notes.length) - (b.fin.dropped.length + b.fin.notes.length) || b.attempt - a.attempt)[0];
  if (!good) { note(`${clip.name}: left out, ${tries[tries.length - 1].fin.why}`); return null; }
  return { ...good.fin, attempts: tries.length };
}

/** Run up to `n` jobs at a time, in order. */
async function pool(list, n, fn) {
  const out = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (next < list.length) { const k = next++; out[k] = await fn(list[k], k); } }));
  return out;
}

async function planIt() {
  const plan = readJSON(path.join(dir, 'plan.long.json'));
  const lw = readJSON(path.join(dir, 'words.long.json'));
  if (lw.length !== plan.words.length || lw.some((w, i) => Math.abs(w.start - plan.words[i].start) > 0.02)) throw new Error('words.long.json and plan.long.json do not hold the same words; plan the long video again first');
  const slideTexts = readJSON(path.join(dir, 'slides', 'texts.json'), []);
  const proj = readJob(id);
  const settings = await loadSettings();
  const title = String(proj.title || readJSON(path.join(dir, 'edit.long.json'), {}).title || '') || 'the long video';

  // step 1: pick
  progress(0.02, 'Reading the long video for its best clips');
  const pickPrompt = buildPickPrompt({ lw, title, count, settings });
  let raw = await claude(pickPrompt, 'pick.1');
  let picks;
  try { picks = checkPicks(parse(raw), { words: plan.words, lw, duration: plan.duration, count: 99 }); } catch (e) { picks = { clips: [], reserve: [], errors: [`not valid JSON (${e.message.slice(0, 60)})`] }; }
  note(`pick, attempt 1: ${picks.clips.length} passed, ${picks.errors.length} turned down${picks.errors.length ? `: ${picks.errors.join('; ')}` : ''}`);
  if (picks.clips.length < count) {
    progress(0.12, 'Asking for more clips');
    const more = again(pickPrompt, [...picks.errors, `only ${picks.clips.length} of your clips passed and ${count} are needed: fix the ones above and add new ones that do not overlap the clips that passed (${picks.clips.map((c) => `words ${c.pieces.map((p) => p.join(' to ')).join(' and ')}`).join('; ') || 'none'})`], raw);
    raw = await claude(more, 'pick.2');
    try {
      const second = checkPicks(parse(raw), { words: plan.words, lw, duration: plan.duration, count: 99, taken: picks.clips.map((c) => c.name) });
      const all = [...picks.clips];
      for (const c of second.clips) if (!all.some((k) => k.pieces.some(([i, j]) => c.pieces.some(([p, q]) => i <= q && p <= j)))) all.push(c);
      all.sort((a, b) => b.confidence - a.confidence);
      note(`pick, attempt 2: ${all.length} passed in all, ${second.errors.length} turned down${second.errors.length ? `: ${second.errors.join('; ')}` : ''}`);
      picks = { clips: all, reserve: [], errors: [...picks.errors, ...second.errors] };
    } catch (e) { note(`pick, attempt 2: not valid JSON (${e.message.slice(0, 60)})`); }
  }
  if (!picks.clips.length) throw new Error(`no clip passed the checks: ${picks.errors[0] || 'unknown'}`);
  const queue = picks.clips.map((c) => ({ ...c, name: PREFIX + c.name }));

  // step 2: graphics, best clips first; a clip that cannot carry its graphics gives its place to the next best
  const done = [];
  let at = 0;
  while (done.length < count && at < queue.length) {
    const batch = queue.slice(at, at + (count - done.length));
    at += batch.length;
    progress(0.2 + 0.6 * (done.length / count), `Writing the graphics for ${batch.length} clip${batch.length > 1 ? 's' : ''}`);
    const res = await pool(batch, 3, (clip) => graphicsFor(clip, { plan, lw, title, slideTexts, settings }).catch((e) => { note(`${clip.name}: ${e.message}`); return null; }));
    batch.forEach((clip, k) => { if (res[k]) done.push({ clip, g: res[k] }); });
  }
  if (!done.length) throw new Error('no clip could carry its graphics; see the notes above');
  done.sort((a, b) => a.clip.segs[0][0] - b.clip.segs[0][0]);   // the video's order, so the styles spread along it

  // step 3: write
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of fs.readdirSync(outDir)) if (f.startsWith(PREFIX) && f.endsWith('.json')) fs.rmSync(path.join(outDir, f));   // last run's clips
  const clips = done.map(({ clip, g }, k) => {
    writeJSON(path.join(outDir, `${clip.name}.json`), g.file);
    return {
      id: `yt-${clip.name}`, project: id, name: clip.name, files: `vert-${clip.name}.mp4`, style: styleFor(k, forced),
      ranges: clip.ranges, words: clip.pieces, seconds: clip.seconds, hook: clip.hook, first_line: clip.first_line, landing_line: clip.landing_line, why: clip.why,
      scores: clip.scores, confidence: clip.confidence, edges: clip.edges,
      visuals: path.join(outDir, `${clip.name}.json`), graphics: g.count, per_minute: g.perMin, on_screen: g.onScreen, logos: g.logos,
      caption: '', captions: { tiktok: '', ig: '', igFirstComment: '', youtube: '', facebook: '', linkedin: '' },
      notes: [...clip.notes, ...g.notes, ...g.dropped.map((d) => `dropped ${d}`)],
    };
  });
  const manifest = {
    note: 'Vertical clips planned by vert-plan.mjs from the finished long video: the ranges, hooks and graphics were picked by the planner and checked by code. Captions are left empty for the caption step. Render: node vert-plan.mjs <job> --client <slug> --render',
    project: id, video: title, batch: new Date().toISOString().slice(0, 10), made_by: 'vert-plan.mjs', styles: STYLES,
    gates: { seconds: [LEN.min, LEN.max], graphics: [GRAPHICS.min, GRAPHICS.max], ...GATE }, model_calls: calls,
    clips, turned_down: picks.errors, logos_missing: Object.fromEntries(missingLogos), logos_dir: LOGOS,
  };
  writeJSON(path.join(outDir, 'manifest.json'), manifest);
  for (const c of clips) console.log(`clip ${c.name}: ${c.seconds} s, ${c.style}, confidence ${c.confidence} (C${c.scores.completeness} U${c.scores.understandability} E${c.scores.editing}), ${c.graphics} graphics, "${c.hook}"\n   ${c.ranges.join('  +  ')}${c.notes.length ? `\n   notes: ${c.notes.join(' | ')}` : ''}`);
  console.log(`manifest: ${path.join(outDir, 'manifest.json')}  (${calls} model calls)`);
  if (missingLogos.size) console.log(`logos to add to ${LOGOS} (a <name>.png each, then plan again): ${[...missingLogos].map(([k, v]) => `${k} (${v})`).join(', ')}`);
  return manifest;
}

function vert(args) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(import.meta.dirname, 'vert.mjs'), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = '';
    const keep = (d) => { tail = (tail + d).slice(-8000); process.stderr.write(d); };
    c.stdout.on('data', keep); c.stderr.on('data', keep);
    c.on('close', (code) => resolve({ code, tail }));
  });
}

async function renderIt(manifest) {
  const only = val('--only') ? new Set(val('--only').split(',').map((s) => s.trim()).flatMap((s) => [s, PREFIX + s])) : null;
  const clips = manifest.clips.filter((c) => !only || only.has(c.name));
  if (!clips.length) throw new Error('no clip of that name in the manifest');
  // every logo a clip names must be a file before anything renders
  const missing = [...new Set(clips.flatMap((c) => c.logos || []))].filter((n) => !fs.existsSync(path.join(LOGOS, `${n}.png`)));
  if (missing.length) throw new Error(`no logo file for ${missing.join(', ')} in ${LOGOS}; plan the clips again`);
  const made = [], failed = [];
  for (const [k, c] of clips.entries()) {
    progress(0.82 + 0.18 * (k / clips.length), `Rendering clip ${k + 1} of ${clips.length}`);
    const args = [id, c.name, ...c.ranges, '--client', clientSlug() || '', '--style', forced || c.style, '--visuals', c.visuals, '--title', c.hook, '--outro', manifest.video];
    const r = await vert(args);
    const mp4 = path.join(jobOut(id), `vert-${c.name}.mp4`), sheet = path.join(jobOut(id), 'preview', `vert-${c.name}.sheet.jpg`);
    if (r.code === 0 && fs.existsSync(mp4)) made.push({ name: c.name, mp4, sheet }); else failed.push(`${c.name}: ${(r.tail.split('\n').filter((l) => /Failed to load|Error:|not enough|too busy|not found/.test(l)).pop() || r.tail.trim().split('\n').pop() || `exit ${r.code}`).replace(/\x1b\[[0-9;]*m/g, '').trim().slice(0, 220)}`);
  }
  for (const m of made) console.log(`rendered ${m.name}: ${m.mp4}\n   sheet: ${m.sheet}`);
  if (failed.length) throw new Error(`${failed.length} clip(s) did not render: ${failed.join(' | ')}`);
}

await main(async () => {
  if (has('--render')) {
    const manifest = readJSON(path.join(outDir, 'manifest.json'));
    await renderIt(manifest);
  } else {
    const manifest = await planIt();
    if (has('--dry-run')) { progress(1, `${manifest.clips.length} clips planned (dry run, nothing rendered)`); return; }
    await renderIt(manifest);
  }
  progress(1, 'Vertical clips done');
});
