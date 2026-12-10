#!/usr/bin/env node
import { cacheDir, tool, pythonBin, clientSlug, loadProject, projectGet, wantsHelp } from '../lib/env.mjs';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileP = promisify(execFile);
const SELF = path.dirname(fileURLToPath(import.meta.url));
if (wantsHelp()) { console.log('usage: coaching-clip.mjs (--video <vimeo id> | --recording <riverside id> | --src <file|url>) [--client <slug>] (--cut "START+DUR"... | --edl <json> | --start <t> --dur <sec>) --hook "words with the *aha* starred" [--frame bars|bars169|full] [--words <clip words json>] [--out <clip.mp4>]\nSee the comment at the top of this file for every flag.'); process.exit(0); }
const FFMPEG = tool('ffmpeg'), FFPROBE = tool('ffprobe');
const VENV_PY = pythonBin();
const CLIENT = clientSlug();
const CLIENT_ARGS = CLIENT ? ['--client', CLIENT] : [];
let PROJECT = null;
if (CLIENT) { try { PROJECT = await loadProject(CLIENT); } catch (e) { console.error(`error: ${e.message}`); process.exit(1); } }
const brand = (k, d) => (PROJECT && projectGet(PROJECT, `brand.${k}`)) || d;

const W = 1080, H = 1920, FPS = 30;
const FRAME_RAW = (() => { const eq = process.argv.find(a => a.startsWith('--frame=')); if (eq) return eq.slice(8); const i = process.argv.indexOf('--frame'); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : 'crop'; })();
const FRAME = FRAME_RAW;
if (!['crop', 'full', 'bars', 'bars169'].includes(FRAME)) { console.error(`error: --frame must be full, bars or bars169 (default: the face crop), not "${FRAME_RAW}"`); process.exit(1); }
const FULL = FRAME === 'full';
const BARS = FRAME === 'bars' || FRAME === 'bars169';
const BARS_CROP = FRAME === 'bars';
const TOPH = FULL ? 1500 : 1190;
let VH = FULL ? H : (BARS_CROP ? 810 : (FRAME === 'bars169' ? 0 : TOPH));
const FACE_ASPECT_H = BARS_CROP ? 810 : TOPH;
const FEATHER_Y = FULL ? 1150 : 920;
const CAP_TOP = FULL ? 1130 : 950, CAP_H = 240;
const HOOK_TOP = FULL ? 1540 : 1240, HOOK_H = FULL ? 340 : 520;
const PANEL_ALPHA = FULL ? 0.9 : 1;

const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v) : d);
const GOLD = hex(brand('colors.accent'), '#EBB94A'), GOLD2 = hex(brand('colors.accent_soft'), GOLD), CREAM = hex(brand('colors.light'), '#F3ECDD'), INK = hex(brand('colors.ink'), '#151515');
const INK_RGB = [1, 3, 5].map(i => parseInt(INK.slice(i, i + 2), 16)).join(',');
const fontName = (v, d) => (/^[A-Za-z0-9 ]{2,40}$/.test(String(v || '')) ? String(v) : d);
const FONT_HOOK = fontName(brand('fonts.hook'), 'Fraunces'), FONT_CAPTION = fontName(brand('fonts.caption'), 'Montserrat');
const FONT_CSS = String(brand('fonts.css_url', 'https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,500;0,9..144,650;1,9..144,700&family=Montserrat:wght@700;800;900&display=swap'));

const argv = process.argv.slice(2);
function flag(name, def) {
  const i = argv.findIndex(x => x === `--${name}` || x.startsWith(`--${name}=`));
  if (i === -1) return def;
  const a = argv[i];
  if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  const next = argv[i + 1];
  if (next != null && !next.startsWith('--')) return next;
  return true;
}
function flagAll(name) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === `--${name}`) { const n = argv[i + 1]; if (n != null && !n.startsWith('--')) out.push(n); }
    else if (a.startsWith(`--${name}=`)) out.push(a.slice(name.length + 3));
  }
  return out;
}
function toSeconds(t) {
  if (t == null) return null;
  const s = String(t);
  if (!s.includes(':')) return Number(s);
  return s.split(':').map(Number).reduce((a, p) => a * 60 + p, 0);
}
const die = m => { console.error(`error: ${m}`); process.exit(1); };
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const videoId = flag('video');
const recordingId = flag('recording');
const srcArg = flag('src');
const startMain = toSeconds(flag('start'));
const durMain = flag('dur') != null ? Number(flag('dur')) : (flag('end') != null ? toSeconds(flag('end')) - startMain : null);
const setupStart = flag('setup-start');
const setupDur = flag('setup-dur') != null ? Number(flag('setup-dur')) : null;
const hookRaw = flag('hook', '');
const HOOK_POS = String(flag('hook-pos', BARS ? 'top' : 'bottom'));
const HOOK_CENTER = HOOK_POS === 'center';
const HOOK_BG = String(flag('hook-bg', HOOK_CENTER ? 'gradient' : (HOOK_POS === 'top' ? 'none' : 'band')));
const HOOK_HOLD = Number(flag('hook-hold', 0));
const HOOK_FADE = Number(flag('hook-fade', 0.6));
const handle = flag('handle', '');
const variant = Number(flag('variant', 2));
const mockArg = flag('mock');
const mockOut = flag('mock-out', path.join(os.tmpdir(), 'clip-mock'));
const debugFlag = flag('debug') === true;
const GRADE_ARG = flag('grade');
const EVENT_GRADE = "curves=all='0/0 0.06/0.03 0.3/0.36 0.55/0.63 0.8/0.86 1/1',eq=saturation=1.22,unsharp=5:5:0.45";
const GRADE = !GRADE_ARG || GRADE_ARG === 'none' ? null
  : GRADE_ARG === 'event' ? EVENT_GRADE : fs.readFileSync(String(GRADE_ARG), 'utf8').trim();
const faceZoom = flag('face-zoom');
const faceFollow = flag('face-follow') != null ? !['0', 'false', 'no'].includes(String(flag('face-follow'))) : !!faceZoom;
const FOLLOW_FPS = 4, FOLLOW_SMOOTH = 3;
const faceHint = flag('face-hint') ? String(flag('face-hint')) : null;
const faceHintArgs = faceHint ? ['--hint', faceHint] : [];
const cuts = flagAll('cut');
const edlPath = typeof flag('edl') === 'string' ? flag('edl') : null;
const tightenArg = flag('tighten');
const tighten = tightenArg == null ? null : (tightenArg === true ? 0.9 : Number(tightenArg));
const faceGroupArg = flag('face-group');
const faceGroupSec = faceGroupArg == null ? 8 : (faceGroupArg === 'all' ? Infinity : Number(faceGroupArg));
let outPath = flag('out');
const STUDIO_OK = fs.existsSync(path.join(SELF, '..', 'modules', 'studio', 'node_modules', '@remotion', 'renderer'));
const ENGINE = String(flag('engine', process.env.CLIP_ENGINE || (STUDIO_OK ? 'remotion' : 'legacy')));
if (!['remotion', 'legacy'].includes(ENGINE)) die('--engine must be remotion or legacy');
if (ENGINE === 'remotion' && !STUDIO_OK) die('--engine remotion needs the studio: cd modules/studio && npm install (or pass --engine legacy)');
const CUES = String(flag('cues', 'auto'));
const CUE_URLS = flag('cue-urls');
const CUE_TRACK = flag('cue-track');
const PACK = flag('pack');

if (!videoId && !srcArg && !recordingId) die('need --video <vimeo id>, --recording <riverside id> or --src <file|url>');
const HOOK_MAX_WORDS_BARS = 6;
const hookWordCount = String(hookRaw).replace(/\*/g, ' ').trim().split(/\s+/).filter(Boolean).length;
if (BARS && hookWordCount > HOOK_MAX_WORDS_BARS) die(`the hook is ${hookWordCount} words; the bars look allows ${HOOK_MAX_WORDS_BARS}. Shorten it: the speaker's own words, digits for numbers ($15M), the aha in *stars*.`);

function buildWindows() {
  if (edlPath) {
    if (cuts.length || flag('start') != null) die('--edl cannot be mixed with --cut/--start');
    const arr = JSON.parse(fs.readFileSync(edlPath, 'utf8'));
    if (!Array.isArray(arr) || !arr.length) die('--edl: expected a non-empty JSON array');
    return arr.map(e => {
      const start = toSeconds(e.start);
      const dur = e.dur != null ? toSeconds(String(e.dur)) : toSeconds(e.end) - start;
      if (!(start >= 0) || !(dur > 0)) die(`--edl: bad entry ${JSON.stringify(e)}`);
      return { start, dur };
    });
  }
  if (cuts.length) {
    if (flag('start') != null) die('--cut cannot be mixed with --start');
    return cuts.map(c => {
      const [s, d] = String(c).split('+');
      if (d == null) die(`bad --cut "${c}" (use START+DUR, e.g. --cut 2:26+34)`);
      const start = toSeconds(s), dur = toSeconds(d);
      if (!(start >= 0) || !(dur > 0)) die(`bad --cut "${c}"`);
      return { start, dur };
    });
  }
  if (startMain == null || durMain == null) die('need --start and --dur/--end (or --cut/--edl)');
  const w = [];
  if (setupStart != null && setupDur != null) w.push({ start: toSeconds(setupStart), dur: setupDur });
  w.push({ start: startMain, dur: durMain });
  return w;
}
const windows = buildWindows();

async function resolveSrc() {
  if (srcArg) return srcArg;
  if (recordingId) return execFileSync(process.execPath, [path.join(SELF, 'riverside.mjs'), 'signed-url', recordingId, `--track=${flag('track', 'composed')}`, ...CLIENT_ARGS], { encoding: 'utf8' }).trim().split('\n').pop();
  return execFileSync(process.execPath, [path.join(SELF, 'vimeo.mjs'), 'signed-url', videoId, '--quality', 'hd', ...CLIENT_ARGS], { encoding: 'utf8' }).trim().split('\n').pop();
}

let srcDims = null;
function probeDims(src) {
  if (!srcDims) {
    const [w, h] = execFileSync(FFPROBE, ['-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height', '-of', 'csv=p=0', src], { encoding: 'utf8' }).trim().split(',').map(Number);
    srcDims = { w, h };
  }
  return srcDims;
}
async function contentBox(src, start, dur, idx) {
  try {
    const { stderr } = await execFileP(FFMPEG, ['-ss', String(start), '-t', String(Math.min(dur, 6)),
      '-i', src, '-vf', 'fps=2,cropdetect=limit=24:round=2:reset=0', '-f', 'null', '-'], { maxBuffer: 1 << 26 });
    const m = [...String(stderr).matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g)].pop();
    if (!m) return null;
    const [w, h, x, y] = m.slice(1).map(Number);
    const dims = probeDims(src);
    if (!(w > 0 && h > 0) || (w >= dims.w - 8 && h >= dims.h - 8)) return null;
    process.stderr.write(`  window ${idx}: letterboxed source -> content ${w}x${h}+${x}+${y} (canvas ${dims.w}x${dims.h})\n`);
    return { w, h, x, y, filter: `crop=${w}:${h}:${x}:${y}` };
  } catch { return null; }
}

async function faceBox(src, start, dur, tmp, idx, cb) {
  return faceBoxAt(src, [0.1, 0.3, 0.5, 0.7, 0.9].map(k => start + dur * k), tmp, idx, cb);
}
function faceGroups(wins, gapSec) {
  const groups = [];
  for (let i = 0; i < wins.length; i++) {
    const prev = i ? wins[i - 1] : null;
    const gap = prev ? wins[i].start - (prev.start + prev.dur) : Infinity;
    if (!groups.length || gap > gapSec) groups.push([i]); else groups[groups.length - 1].push(i);
  }
  return groups;
}
function groupSampleTimes(wins, idxs) {
  const total = idxs.reduce((s, i) => s + wins[i].dur, 0);
  return [0.1, 0.3, 0.5, 0.7, 0.9].map(k => {
    let t = k * total;
    for (const i of idxs) { if (t <= wins[i].dur) return wins[i].start + t; t -= wins[i].dur; }
    const last = wins[idxs[idxs.length - 1]]; return last.start + last.dur * 0.9;
  });
}
async function faceBoxAt(src, times, tmp, idx, cb) {
  const frames = [];
  for (let n = 0; n < times.length; n++) {
    const t = times[n];
    const fp = path.join(tmp, `seg${idx}_f${n}.jpg`);
    await execFileP(FFMPEG, ['-y', '-ss', String(t), '-i', src, ...(cb ? ['-vf', cb.filter] : []),
      '-frames:v', '1', '-q:v', '3', fp, '-loglevel', 'error'], { maxBuffer: 1 << 26 });
    if (fs.existsSync(fp)) frames.push(fp);
  }
  try {
    const fcArgs = [path.join(SELF, 'facecrop.py'), '--aspect', `${W}:${FACE_ASPECT_H}`, ...(faceZoom ? ['--zoom', String(faceZoom)] : []), ...faceHintArgs, ...(debugFlag ? ['--debug'] : []), ...frames];
    const out = execFileSync(VENV_PY, fcArgs, { encoding: 'utf8', stdio: ['ignore', 'pipe', debugFlag ? 'inherit' : 'pipe'] });
    const box = JSON.parse(out);
    return box && !box.error ? box : null;
  } catch { return null; }
}

function cropFilter(box) {
  if (box && box.xExpr) return `crop=${box.w}:${box.h}:x='${box.xExpr}':y='${box.yExpr}':exact=1,scale=${W}:${VH}:flags=lanczos,setsar=1`;
  if (box) return `crop=${box.w}:${box.h}:${box.x}:${box.y},scale=${W}:${VH}:flags=lanczos,setsar=1`;
  return `scale=${W}:${VH}:force_original_aspect_ratio=increase,crop=${W}:${VH},setsar=1`;
}

async function faceTrack(src, start, dur, tmp, idx, cb, box) {
  if (!box || !box.face) return box;
  const n = Math.floor(dur * FOLLOW_FPS) + 1;
  if (n < 3) return box;
  const pat = path.join(tmp, `seg${idx}_t%03d.jpg`);
  await execFileP(FFMPEG, ['-y', '-ss', String(start), '-t', String(dur), '-i', src,
    '-vf', `${cb ? cb.filter + ',' : ''}fps=${FOLLOW_FPS}`, '-q:v', '3', pat, '-loglevel', 'error'], { maxBuffer: 1 << 26 });
  const frames = fs.readdirSync(tmp).filter(f => f.startsWith(`seg${idx}_t`) && f.endsWith('.jpg')).sort().map(f => path.join(tmp, f));
  if (frames.length < 3) return box;
  let tr;
  try {
    const out = execFileSync(VENV_PY, [path.join(SELF, 'facecrop.py'), '--aspect', `${W}:${FACE_ASPECT_H}`, '--track',
      ...(faceZoom ? ['--zoom', String(faceZoom)] : []), ...faceHintArgs, ...frames], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    tr = JSON.parse(out);
  } catch { return box; }
  for (const f of frames) fs.rmSync(f, { force: true });
  if (!tr || !Array.isArray(tr.track)) return box;
  const faceH = tr.face_h || box.h / (faceZoom ? Number(faceZoom) : 4);
  const xs = [], ys = [];
  let last = null;
  for (let k = 0; k < frames.length; k++) {
    const p = tr.track[k] || last;
    if (!p) { xs.push(null); ys.push(null); continue; }
    last = p;
    xs.push(p.cx - box.w / 2);
    ys.push(faceZoom ? (p.cy - faceH / 2) - 0.10 * box.h : p.cy - box.h / 2);
  }
  const firstK = xs.findIndex(v => v != null);
  if (firstK < 0) return box;
  for (let k = 0; k < firstK; k++) { xs[k] = xs[firstK]; ys[k] = ys[firstK]; }
  const clampX = v => Math.max(0, Math.min(v, tr.W - box.w)), clampY = v => Math.max(0, Math.min(v, tr.H - box.h));
  const smooth = (arr) => arr.map((_, k) => {
    let s = 0, c = 0;
    for (let j = k - Math.floor(FOLLOW_SMOOTH / 2); j <= k + Math.floor(FOLLOW_SMOOTH / 2); j++) { const v = arr[Math.max(0, Math.min(arr.length - 1, j))]; s += v; c++; }
    return s / c;
  });
  const X = smooth(xs.map(clampX)).map(clampX), Y = smooth(ys.map(clampY)).map(clampY);
  const travel = Math.max(...X) - Math.min(...X) + Math.max(...Y) - Math.min(...Y);
  if (travel < 4) return { ...box, x: Math.round(X[0]), y: Math.round(Y[0]) };
  const T = X.map((_, k) => k / FOLLOW_FPS);
  const expr = (V) => {
    let e = V[V.length - 1].toFixed(1);
    for (let k = V.length - 2; k >= 0; k--) e = `if(lt(t,${T[k + 1].toFixed(2)}),${V[k].toFixed(1)}+(${(V[k + 1] - V[k]).toFixed(1)})*(t-${T[k].toFixed(2)})/${(T[k + 1] - T[k]).toFixed(2)},${e})`;
    return e;
  };
  process.stderr.write(`  window ${idx}: follow ${frames.length} samples, ${tr.track.filter(Boolean).length} hits, travel ${Math.round(travel)}px\n`);
  return { ...box, xExpr: expr(X), yExpr: expr(Y), span: [Math.min(...X), Math.min(...Y), Math.max(...X) - Math.min(...X) + box.w, Math.max(...Y) - Math.min(...Y) + box.h].map(Math.round) };
}

async function cropSegment(src, start, dur, tmp, idx, cbIn, boxIn) {
  const cb = cbIn !== undefined ? cbIn : await contentBox(src, start, dur, idx);
  const box = boxIn !== undefined ? boxIn : await faceBox(src, start, dur, tmp, idx, cb);
  const seg = path.join(tmp, `seg${idx}.mp4`);
  const fadeOut = Math.max(0, dur - 0.012);
  await execFileP(FFMPEG, ['-y', '-ss', String(start), '-t', String(dur), '-i', src,
    '-vf', `${cb ? cb.filter + ',' : ''}${cropFilter(box)},fps=${FPS}${GRADE ? ',' + GRADE : ''}`, '-map', '0:v:0', '-map', '0:a:0?',
    '-af', `afade=t=in:st=0:d=0.012,afade=t=out:st=${fadeOut.toFixed(3)}:d=0.012`,
    '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k', '-r', String(FPS), seg, '-loglevel', 'error'], { maxBuffer: 1 << 26 });
  return seg;
}

async function concatSegs(segs, tmp) {
  if (segs.length === 1) return segs[0];
  const inputs = segs.flatMap(s => ['-i', s]);
  const norm = segs.map((_, i) => `[${i}:v:0]scale=${W}:${VH},setsar=1,fps=${FPS}[v${i}]`).join(';');
  const streams = segs.map((_, i) => `[v${i}][${i}:a:0]`).join('');
  const fc = `${norm};${streams}concat=n=${segs.length}:v=1:a=1[v][a]`;
  const out = path.join(tmp, 'top.mp4');
  await execFileP(FFMPEG, ['-y', ...inputs, '-filter_complex', fc, '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k', '-r', String(FPS), out, '-loglevel', 'error'], { maxBuffer: 1 << 26 });
  return out;
}

function vttWindowText() {
  try {
    if (!videoId) return null;
    const vtt = fs.readFileSync(path.join(cacheDir(CLIENT), 'coaching', 'transcripts', `${videoId}.vtt`), 'utf8');
    const cues = [];
    for (const m of vtt.matchAll(/(\d\d):(\d\d):(\d\d)\.\d+ --> (\d\d):(\d\d):(\d\d)\.\d+\s*\n(.*?)(?=\n\n|$)/gs)) {
      cues.push({ t0: (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]), t1: (+m[4]) * 3600 + (+m[5]) * 60 + (+m[6]) + 1, text: m[7].replace(/\s+/g, ' ').trim() });
    }
    if (!cues.length) return null;
    return windows.map(w => cues.filter(c => c.t0 < w.start + w.dur && c.t1 > w.start).map(c => c.text).join(' ')).join(' ');
  } catch { return null; }
}

function whisperPrompt(refText) {
  const seen = new Set(); const terms = [];
  for (const w of ((refText || '').toLowerCase().match(/[a-z][a-z'-]{4,}/g) || [])) {
    if (!seen.has(w)) { seen.add(w); terms.push(w); }
  }
  const hookPlain = String(hookRaw).replace(/\*/g, '');
  return `${hookPlain}. Vocabulary: ${terms.slice(0, 150).join(', ')}`.trim();
}

const normW = s => String(s).toLowerCase().replace(/[^a-z0-9']/g, '');
function alignCaptions(words, refText) {
  const ref = refText.split(/\s+/).map(s => s.replace(/[*_]/g, '').replace(/^[.,!?;:"()]+|[.,!?;:"()]+$/g, ''))
    .filter(s => normW(s).length > 0);
  const a = words.map(w => normW(w.word)), b = ref.map(normW);
  const n = a.length, m = b.length;
  if (!n || !m) return { words, report: 'caption QA skipped (empty)' };
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  if (dp[0][0] / n < 0.5) return { words, report: `caption QA skipped: whisper/VTT agree on only ${Math.round(100 * dp[0][0] / n)}% — VTT may not match this audio` };
  const out = [];
  let i = 0, j = 0, matched = 0, fixed = 0, whisperOnly = 0;
  const restored = [], fixes = [];
  const wedge = (refWord, next) => {
    const prev = out[out.length - 1];
    if (!prev || !next) return false;
    const e = next.start;
    const s = Math.max(Math.min(prev.end, e - 0.25), prev.start + 0.06);
    if (e - s < 0.05) return false;
    out.push({ word: ' ' + refWord, start: s, end: e });
    if (prev.end > s) prev.end = s;
    restored.push(refWord);
    return true;
  };
  let overflowRuns = 0;
  while (i < n && j < m) {
    if (a[i] !== b[j] && i + 1 < n && a[i] + a[i + 1] === b[j]) {
      out.push({ word: ' ' + ref[j], start: words[i].start, end: words[i + 1].end });
      fixes.push(`${a[i]}+${a[i + 1]}->${ref[j]}`); fixed++; i += 2; j++;
    }
    else if (a[i] === b[j]) { out.push(words[i]); matched++; i++; j++; }
    else if (dp[i + 1][j] > dp[i][j + 1]) { out.push(words[i]); whisperOnly++; i++; }
    else if (dp[i][j + 1] > dp[i + 1][j]) {
      const run = [];
      while (j < m && i < n && a[i] !== b[j] && dp[i][j + 1] > dp[i + 1][j]) { run.push(ref[j]); j++; }
      if (run.length <= 2) run.forEach(w => wedge(w, words[i]));
      else overflowRuns++;
    }
    else {
      out.push({ word: ' ' + ref[j], start: words[i].start, end: words[i].end });
      fixes.push(`${normW(words[i].word)}->${ref[j]}`); fixed++; i++; j++;
    }
  }
  while (i < n) { out.push(words[i++]); whisperOnly++; }
  const report = `caption QA: ${matched}/${n} whisper words matched the source transcript; `
    + `${fixed} fixed${fixes.length ? ` (${fixes.slice(0, 6).join(', ')}${fixes.length > 6 ? ', …' : ''})` : ''}; `
    + `${restored.length} dropped word${restored.length === 1 ? '' : 's'} restored${restored.length ? ` (${restored.slice(0, 6).join(', ')}${restored.length > 6 ? ', …' : ''})` : ''}; `
    + `${whisperOnly} whisper-only kept; ${overflowRuns} window-edge overflow run${overflowRuns === 1 ? '' : 's'} ignored`;
  return { words: out, report };
}

function probeDuration(file) {
  const out = execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], { encoding: 'utf8' });
  return Number(out.trim());
}

const snapT = t => Math.max(0, Math.round(t * FPS) / FPS);

function detectGaps(words, total0, boundaries, thresh) {
  const PAD = 0.25, MIN_SUB = 1.0, GAP_CAP = 10.0;
  const cands = [];
  if (words[0].start > thresh) cands.push([0.3, words[0].start - PAD]);
  for (let i = 1; i < words.length; i++) {
    if (words[i].start - words[i - 1].end > thresh) cands.push([words[i - 1].end + PAD, words[i].start - PAD]);
  }
  const last = words[words.length - 1];
  if (total0 - last.end > thresh) cands.push([last.end + PAD + 0.2, total0 - 0.3]);
  const removals = [];
  for (let [a, b] of cands) {
    if (b - a < 0.1) continue;
    if (boundaries.some(x => a < x && x < b)) continue;
    if (b - a > GAP_CAP) {
      process.stderr.write(`--tighten: suspicious ${(b - a).toFixed(1)}s gap at ${a.toFixed(1)}s capped to ${GAP_CAP}s (whisper may have dropped words)\n`);
      b = a + GAP_CAP;
    }
    a = snapT(a); b = snapT(b);
    if (b - a >= 1 / FPS) removals.push({ a, b });
  }
  removals.sort((x, y) => x.a - y.a);
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i <= removals.length; i++) {
      const prevEnd = i === 0 ? 0 : removals[i - 1].b;
      const nextStart = i === removals.length ? total0 : removals[i].a;
      if (removals.length && nextStart - prevEnd < MIN_SUB) {
        const di = i === 0 ? 0 : i === removals.length ? removals.length - 1
          : (removals[i - 1].b - removals[i - 1].a) <= (removals[i].b - removals[i].a) ? i - 1 : i;
        removals.splice(di, 1);
        changed = true; break;
      }
    }
  }
  return removals;
}

async function applyRemovals(input, removals, total0, out) {
  const keep = [];
  let pos = 0;
  for (const r of removals) { if (r.a - pos >= 1 / FPS) keep.push({ a: pos, b: r.a }); pos = r.b; }
  if (total0 - pos >= 1 / FPS) keep.push({ a: pos, b: null });
  const parts = keep.map((r, i) =>
    `[0:v]trim=start=${r.a}${r.b != null ? `:end=${r.b}` : ''},setpts=PTS-STARTPTS[v${i}];` +
    `[0:a]atrim=start=${r.a}${r.b != null ? `:end=${r.b}` : ''},asetpts=PTS-STARTPTS[a${i}]`);
  const fc = parts.join(';') + ';' + keep.map((_, i) => `[v${i}][a${i}]`).join('') + `concat=n=${keep.length}:v=1:a=1[v][a]`;
  await execFileP(FFMPEG, ['-y', '-i', input, '-filter_complex', fc, '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k', '-r', String(FPS), out, '-loglevel', 'error'], { maxBuffer: 1 << 26 });
}

function remapWords(words, removals) {
  const remap = t => {
    let removed = 0;
    for (const r of removals) {
      if (t >= r.b) removed += r.b - r.a;
      else if (t > r.a) { removed += t - r.a; break; }
      else break;
    }
    return t - removed;
  };
  return words.map(w => ({ word: w.word, start: remap(w.start), end: remap(w.end) }));
}

const CAP_WORDS = Number(flag('caption-words', 4)), CAP_SIZE = Number(flag('caption-size', BARS ? 48 : 58));
function groupWords(words) {
  const groups = []; let cur = null;
  for (const w of words) {
    const brk = !cur || cur.words.length >= CAP_WORDS || w.br === true || (w.start - cur.words[cur.words.length - 1].end > 0.6);
    if (brk) { cur = { words: [w], start: w.start, end: w.end }; groups.push(cur); }
    else { cur.words.push(w); cur.end = w.end; }
  }
  return groups;
}

function hookSpans(raw, v) {
  const parts = String(raw).split('*');
  const out = [];
  parts.forEach((part, pi) => {
    const gold = pi % 2 === 1;
    const words = part.trim().split(/\s+/).filter(Boolean)
      .map(w => `<span class="hw${gold ? ' g' : ''}">${esc(w)}</span>`);
    if (!words.length) return;
    if (gold && v === 3) out.push(`<span class="gline">${words.join(' ')}</span>`);
    else out.push(words.join(' '));
  });
  return out.reduce((acc, piece) => acc + ((acc && !/^<span class="hw[^>]*>[.,!?;:]/.test(piece)) ? ' ' : '') + piece, '');
}

function pageHtml({ mode, v, groups = [], total = 30, frameSrc = null }) {
  const showFrame = mode === 'mock';
  const showScrim = mode === 'mock' || mode === 'scrim';
  const showText = mode === 'mock' || mode === 'overlay';
  const left = v === 2 && !BARS;
  const VY = BARS ? Math.round((H - VH) / 2) : 0;
  const hookLeft = left && !HOOK_CENTER;
  const SHIFT_MAX = 1600 - (CAP_TOP + CAP_H + 30 + 36);
  const shiftArg = flag('shift', 'max');
  const SHIFT = HOOK_CENTER ? (shiftArg === 'max' || shiftArg === true ? SHIFT_MAX : Math.max(0, Math.min(Number(shiftArg) || 0, SHIFT_MAX))) : 0;
  const capTop = BARS ? VY + VH + 4 : CAP_TOP + SHIFT;
  const capH = BARS ? 130 : CAP_H;
  const hzPad = BARS ? 60 : HOOK_CENTER ? 72 : 96;
  const BARS_HOOK_TOP = 150;
  const hzH = BARS ? Math.max(120, VY - 24 - BARS_HOOK_TOP) : HOOK_CENTER ? 520 : HOOK_H;
  const hzTop = BARS ? VY - 24 - hzH : HOOK_CENTER ? capTop - 40 - hzH : HOOK_TOP;
  const hookEnd = BARS || HOOK_CENTER;
  const hookShadow = HOOK_BG === 'none' ? '0 2px 6px rgba(0,0,0,.7),0 0 36px rgba(0,0,0,.6)' : '0 2px 24px rgba(0,0,0,.5)';
  const fy = HOOK_CENTER ? 1300 : FEATHER_Y, fh = HOOK_CENTER ? H - 1300 : TOPH - FEATHER_Y;
  const featherBg = HOOK_CENTER
    ? `linear-gradient(180deg,rgba(${INK_RGB},0) 0%,rgba(${INK_RGB},.22) 40%,rgba(${INK_RGB},.45) 75%,rgba(${INK_RGB},.55) 100%)`
    : `linear-gradient(180deg,rgba(${INK_RGB},0) 0%,rgba(${INK_RGB},.18) 30%,rgba(${INK_RGB},.52) 60%,rgba(${INK_RGB},.85) 85%,rgba(${INK_RGB},${PANEL_ALPHA}) 100%)`;
  const handlePos = HOOK_CENTER ? `top:${capTop + CAP_H + 30}px` : 'bottom:56px';
  const MASK_IMAGE = ['ma', 'sk', '-image'].join('');
  const noise = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`;
  return `<!doctype html><html><head><meta charset="utf-8">
  <link href="${esc(FONT_CSS)}" rel="stylesheet">
  <style>*{margin:0;box-sizing:border-box}html,body{width:${W}px;height:${H}px;overflow:hidden;
    background:${mode === 'mock' ? (BARS ? '#000' : INK) : 'transparent'}}
  ${showFrame ? `#frame{position:absolute;top:${VY}px;left:0;width:${W}px;height:${VH}px;object-fit:cover}` : ''}
  ${showScrim && !BARS ? `
  #feather{position:absolute;left:0;top:${fy}px;width:${W}px;height:${fh}px;background:${featherBg}}
  ${HOOK_CENTER ? '' : `#panel{position:absolute;left:0;top:${TOPH}px;width:${W}px;height:${H - TOPH}px;background:rgba(${INK_RGB},${PANEL_ALPHA})}`}
  #grain{position:absolute;left:0;top:${fy}px;width:${W}px;height:${H - fy}px;opacity:.04;
    background-image:${noise};-webkit-${MASK_IMAGE}:linear-gradient(180deg,transparent 0,#000 ${fh}px,#000 100%)}
  #handle{position:absolute;${handlePos};${left ? 'left:64px;text-align:left' : 'left:0;right:0;text-align:center'};
    font-family:'${FONT_CAPTION}',sans-serif;font-weight:700;font-size:32px;letter-spacing:3px;color:${CREAM};opacity:.85}
  #handle .at{color:${GOLD}}
  ${left ? `#handle .dot{display:inline-block;width:12px;height:12px;border-radius:50%;background:${GOLD};margin-right:18px;vertical-align:2px}` : ''}` : ''}
  ${showText ? `
  #capwrap{position:absolute;left:${BARS ? 60 : 90}px;width:${W - (BARS ? 120 : 180)}px;top:${capTop}px;height:${capH}px;
    display:flex;align-items:${BARS ? 'flex-start' : 'center'};justify-content:center}
  #cap{display:flex;flex-wrap:wrap;justify-content:center;align-items:baseline;gap:${BARS ? '4px 14px' : '6px 28px'};
    font-family:'${FONT_CAPTION}',sans-serif;font-weight:${BARS ? 700 : 900};font-size:${CAP_SIZE}px;line-height:1.22;
    text-align:center;${BARS ? '' : 'text-transform:uppercase;'}opacity:0
    ${v === 3 && !BARS ? `;background:rgba(10,8,5,.55);border-radius:26px;padding:16px 34px` : ''}}
  #cap .w{display:inline-block;color:#fff;${BARS ? '' : '-webkit-text-stroke:8px rgba(0,0,0,.85);paint-order:stroke fill;text-shadow:0 4px 18px rgba(0,0,0,.85)'}}
  #cap .w.on{color:${GOLD2}${BARS ? '' : ';transform:scale(1.05)'}}
  #hookzone{position:absolute;left:${hzPad}px;right:${hzPad}px;top:${hzTop}px;height:${hzH}px;
    display:flex;flex-direction:column;justify-content:${hookEnd ? 'flex-end' : 'center'};${hookLeft ? 'align-items:flex-start' : 'align-items:center'}}
  ${HOOK_BG === 'gradient' ? `#hookbg{position:absolute;left:0;width:${W}px;top:0;height:0;
    background:linear-gradient(180deg,rgba(${INK_RGB},0) 0%,rgba(${INK_RGB},.82) 22%,rgba(${INK_RGB},.82) 78%,rgba(${INK_RGB},0) 100%)}` : ''}
  ${v === 1 && !BARS ? `#tick{width:64px;height:5px;border-radius:3px;background:${GOLD};margin-bottom:30px}` : ''}
  ${BARS ? `#hook{font-family:'${FONT_CAPTION}',sans-serif;font-weight:800;color:#fff;line-height:1.12;letter-spacing:-.5px;
    text-transform:uppercase;text-align:center;width:100%}
  #hook .g{color:${GOLD}}` : `#hook{font-family:'${FONT_HOOK}',serif;font-weight:650;color:${CREAM};line-height:1.08;letter-spacing:-1.5px;
    ${hookLeft ? 'text-align:left' : 'text-align:center'};text-shadow:${hookShadow};width:100%}
  #hook .g{color:${GOLD};font-style:italic;font-weight:700}`}
  ${v === 3 && !BARS ? `#hook .gline{display:block;font-size:1.2em;margin:8px 0}` : ''}
  #hook .hw{display:inline-block}` : ''}
  </style></head><body>
  ${showFrame ? `<img id="frame" src="${frameSrc}">` : ''}
  ${showScrim && !BARS ? `<div id="feather"></div>${HOOK_CENTER ? '' : '<div id="panel"></div>'}<div id="grain"></div>
  ${handle ? `<div id="handle">${left ? '<span class="dot"></span>' : ''}${esc(handle).replace(/^@/, '<span class="at">@</span>')}</div>` : ''}` : ''}
  ${showText ? `${HOOK_BG === 'gradient' ? '<div id="hookbg"></div>' : ''}<div id="capwrap"><div id="cap"></div></div>
  <div id="hookzone">${BARS ? '' : variantTick(v)}<div id="hook">${hookSpans(hookRaw, BARS ? 2 : v)}</div></div>
  <script>
  const GROUPS=${JSON.stringify(groups)};const TOTAL=${total};const HOLD=${HOOK_HOLD};const FADE=${HOOK_FADE};
  const cap=document.getElementById('cap');
  const hookzone=document.getElementById('hookzone');
  const hookbg=document.getElementById('hookbg');
  const HWS=[].slice.call(document.querySelectorAll('#hook .hw'));
  const SMALL={a:1,an:1,the:1,of:1,to:1,in:1,on:1,at:1,for:1,and:1,or:1,but:1,is:1,by:1,my:1,your:1,i:1};
  function chooseBreaks(words,space,maxW,maxLines){
    const n=words.length;if(!n)return{sizes:[],split:false};
    if(n>14||words.some(function(x){return x.w>maxW+0.5}))return null;
    const gi=[];words.forEach(function(x,i){if(x.gold)gi.push(i)});
    const g0=gi.length?gi[0]:-1,g1=gi.length?gi[gi.length-1]:-1;
    let goldW=0;for(let i=g0;i>=0&&i<=g1;i++)goldW+=words[i].w+(i>g0?space:0);
    const goldFits=g0>=0&&goldW<=maxW+0.5;
    let best=null;
    for(let mask=0;mask<(1<<(n-1));mask++){
      const lines=[];let start=0;
      for(let i=0;i<n-1;i++)if(mask&(1<<i)){lines.push([start,i]);start=i+1}
      lines.push([start,n-1]);
      if(maxLines&&lines.length>maxLines)continue;
      const widths=lines.map(function(l){let w=0;for(let i=l[0];i<=l[1];i++)w+=words[i].w+(i>l[0]?space:0);return w});
      if(widths.some(function(w){return w>maxW+0.5}))continue;
      const widest=Math.max.apply(null,widths);
      let cost=widths.reduce(function(c,w){const d=(widest-w)/maxW;return c+d*d},0)*100;
      cost+=(lines.length-1)*18;
      const split=g0>=0&&lines.some(function(l){return l[0]>g0&&l[0]<=g1});
      if(goldFits){if(split)cost+=400;else if(g0>0&&!lines.some(function(l){return l[0]===g0}))cost+=10;}
      const last=lines[lines.length-1];
      if(lines.length>1&&last[0]===last[1]&&words[last[0]].t.replace(/[^a-z0-9]/gi,'').length<=4)cost+=120;
      for(let k=0;k<lines.length-1;k++)if(SMALL[words[lines[k][1]].t.toLowerCase().replace(/[^a-z]/g,'')])cost+=60;
      if(!best||cost<best.cost)best={cost:cost,sizes:lines.map(function(l){return l[1]-l[0]+1}),split:split};
    }
    return best;
  }
  const UNITS=(function(){const hk=document.getElementById('hook');if(!hk||hk.querySelector('.gline'))return null;
    const out=[];let glue=false;
    for(const nd of [].slice.call(hk.childNodes)){
      if(nd.nodeType===3){if(nd.nodeValue.length)glue=nd.nodeValue.trim().length>0;continue}
      if(!nd.classList||!nd.classList.contains('hw'))return null;
      if(glue&&out.length){const u=out[out.length-1];u.els.push(nd);u.t+=nd.textContent}
      else out.push({els:[nd],t:nd.textContent,gold:nd.classList.contains('g')});
      glue=true;}
    return out.length?out:null;})();
  function layoutHook(hk,size,maxLines,allowSplit){
    hk.style.fontSize=size+'px';
    [].slice.call(hk.querySelectorAll('br.lb')).forEach(function(b){b.remove()});
    if(!UNITS)return true;
    const probe=document.createElement('span');probe.style.cssText='display:inline-block;white-space:pre;visibility:hidden;position:absolute';
    probe.textContent='a a';hk.appendChild(probe);const w3=probe.offsetWidth;probe.textContent='aa';const w2=probe.offsetWidth;probe.remove();
    const words=UNITS.map(function(u){return{w:u.els.reduce(function(a,e){return a+e.offsetWidth},0),gold:u.gold,t:u.t}});
    const pick=chooseBreaks(words,Math.max(1,w3-w2),hk.clientWidth-2,maxLines);
    if(!pick)return false;
    if(pick.split&&!allowSplit)return false;
    let at=0;pick.sizes.slice(0,-1).forEach(function(nw){at+=nw;const br=document.createElement('br');br.className='lb';hk.insertBefore(br,UNITS[at].els[0])});
    return true;}
  function fitHook(){const hk=document.getElementById('hook');const tick=document.getElementById('tick');
    const avail=${hzH}-(tick?tick.offsetHeight+30:0);
    const LO=${BARS ? 52 : HOOK_CENTER ? 76 : 56},HI=${BARS ? 84 : HOOK_CENTER ? 136 : (v === 2 ? 96 : 92)};
    const maxLines=${BARS ? 2 : 0};
    function search(allowSplit){let lo=LO,hi=HI,best=0;
      while(lo<=hi){const mid=(lo+hi)>>1;
        const ok=layoutHook(hk,mid,maxLines,allowSplit);
        const cap=maxLines?Math.min(avail,mid*1.12*maxLines+4):avail;
        if(ok&&hk.scrollHeight<=cap){best=mid;lo=mid+1}else hi=mid-1}
      return best;}
    let allow=false,best=search(false);
    if(!best){allow=true;best=search(true)}
    if(!best||!layoutHook(hk,best,maxLines,allow)){best=best||LO;hk.style.fontSize=best+'px';[].slice.call(hk.querySelectorAll('br.lb')).forEach(function(b){b.remove()})}
    if(hookbg){const r=hk.getBoundingClientRect();hookbg.style.top=(r.top-120)+'px';hookbg.style.height=(r.height+240)+'px';}}
  function render(t){
    ${BARS ? '' : "hookzone.style.transform='scale('+(1+0.015*Math.min(1,t/TOTAL))+')';"}
    const op=HOLD>0?(t<=HOLD?1:Math.max(0,1-(t-HOLD)/Math.max(0.05,FADE))):1;
    hookzone.style.opacity=op;if(hookbg)hookbg.style.opacity=op;
    let g=null;for(const x of GROUPS){if(x.start<=t+0.05)g=x;else break;}
    if(!g||t>g.end+1.0){cap.innerHTML='';cap.style.opacity=0;return;}
    const pop=Math.min(1,Math.max(0,(t-g.start+0.05)/0.2));
    cap.style.opacity=pop;${BARS ? '' : "cap.style.transform='scale('+(0.9+0.1*pop)+')';"}
    cap.innerHTML=g.words.map(function(w){const on=t>=w.start-0.03&&t<=w.end+0.03;
      return '<span class="w'+(on?' on':'')+'">'+String(w.word).trim().replace(/[<>&]/g,'')+'</span>';}).join('');
  }
  window.__fit=fitHook;window.__render=render;fitHook();
  </script>` : ''}
  </body></html>`;
}
function variantTick(v) { return v === 1 ? '<div id="tick"></div>' : ''; }

async function launchBrowser() {
  let chromium;
  try { ({ chromium } = await import('playwright')); }
  catch { die('Playwright is not installed. Run: node scripts/doctor.mjs --install'); }
  try { return await chromium.launch(); }
  catch (e) { die(`the headless browser did not start (${String(e.message).split('\n')[0]}). Run: node scripts/doctor.mjs --install`); }
}

async function loadPage(browser, html, tmp, name) {
  const f = path.join(tmp, `${name}.html`); fs.writeFileSync(f, html);
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  await page.goto('file://' + f, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => { if (window.__fit) window.__fit(); });
  return page;
}

async function renderScrimPng(browser, file, tmp) {
  const page = await loadPage(browser, pageHtml({ mode: 'scrim', v: variant }), tmp, 'scrim');
  await page.screenshot({ path: file, omitBackground: true });
  await page.close();
}

async function renderOverlayMov(browser, groups, total, tmp) {
  const page = await loadPage(browser, pageHtml({ mode: 'overlay', v: variant, groups, total }), tmp, 'ov');
  const dir = path.join(tmp, 'ovframes'); fs.mkdirSync(dir, { recursive: true });
  const OV_FPS = 15;
  const frames = Math.ceil(total * OV_FPS);
  for (let i = 0; i < frames; i++) {
    await page.evaluate(t => window.__render(t), i / OV_FPS);
    await page.screenshot({ path: path.join(dir, `f-${String(i).padStart(5, '0')}.png`), omitBackground: true });
  }
  await page.close();
  if (process.env.CC_DEBUG_DIR) fs.copyFileSync(path.join(dir, 'f-00000.png'), path.join(process.env.CC_DEBUG_DIR, 'overlay-f0.png'));
  const mov = path.join(tmp, 'ov.mov');
  await execFileP(FFMPEG, ['-y', '-framerate', String(OV_FPS), '-i', path.join(dir, 'f-%05d.png'),
    '-c:v', 'qtrle', '-pix_fmt', 'argb', mov, '-loglevel', 'error'], { maxBuffer: 1 << 26 });
  return mov;
}

async function renderMocks(which) {
  const src = await resolveSrc();
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'clip-mock-'));
  fs.mkdirSync(mockOut, { recursive: true });
  try {
    const main = windows[windows.length - 1];
    const cb = FULL ? null : await contentBox(src, main.start, main.dur, 0);
    if (BARS && !VH) { const d = cb ? { w: cb.w, h: cb.h } : probeDims(src); VH = Math.min(1080, 2 * Math.round(W * d.h / d.w / 2)); }
    const box = FULL || FRAME === 'bars169' ? null : await faceBox(src, main.start, main.dur, tmp, 0, cb);
    const framePng = path.join(tmp, 'frame.png');
    await execFileP(FFMPEG, ['-y', '-ss', String(main.start + main.dur / 2), '-i', src, '-frames:v', '1',
      '-vf', `${cb ? cb.filter + ',' : ''}${cropFilter(box)}`, framePng, '-loglevel', 'error'], { maxBuffer: 1 << 26 });
    const mockGroups = [{ start: 2.0, end: 3.4, words: [
      { word: 'the', start: 2.0, end: 2.2 }, { word: 'first', start: 2.2, end: 2.5 },
      { word: 'thing', start: 2.5, end: 2.9 }, { word: 'I check', start: 2.9, end: 3.4 }] }];
    const variants = which === 'all' || which === true ? [1, 2, 3] : [Number(which)];
    const browser = await launchBrowser();
    const outs = [];
    for (const v of variants) {
      const page = await loadPage(browser, pageHtml({
        mode: 'mock', v, groups: mockGroups, total: 30, frameSrc: 'file://' + framePng,
      }), tmp, `mock-v${v}`);
      await page.evaluate(t => window.__render(t), 2.7);
      const out = path.join(mockOut, `v${v}.png`);
      await page.screenshot({ path: out });
      await page.close();
      outs.push(out);
    }
    await browser.close();
    outs.forEach(o => console.log(o));
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
}

(async () => {
  if (mockArg != null) { await renderMocks(mockArg); return; }

  const src = await resolveSrc();
  if (!outPath) { const d = path.join(cacheDir(CLIENT), 'clips'); fs.mkdirSync(d, { recursive: true }); outPath = path.join(d, `clip_${videoId || recordingId || 'local'}.mp4`); }
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'clip-'));
  try {
    const fgroups = faceGroupSec > 0 ? faceGroups(windows, faceGroupSec) : windows.map((_, i) => [i]);
    process.stderr.write(`face-cropping ${windows.length} segment(s) in ${fgroups.length} face group(s)...\n`);
    const segs = new Array(windows.length);
    for (let g = 0; g < fgroups.length; g++) {
      const idxs = fgroups[g];
      const first = windows[idxs[0]];
      const groupDur = idxs.reduce((s, i) => s + windows[i].dur, 0);
      const cb = FULL ? null : await contentBox(src, first.start, groupDur, idxs[0]);
      if (BARS && !VH) {
        const d = cb ? { w: cb.w, h: cb.h } : probeDims(src);
        VH = Math.min(1080, 2 * Math.round(W * d.h / d.w / 2));
        process.stderr.write(`bars169: the video is ${W}x${VH}, centered on black\n`);
      }
      const box = FULL || FRAME === 'bars169' ? null : await faceBoxAt(src, groupSampleTimes(windows, idxs), tmp, `g${g}`, cb);
      for (const i of idxs) {
        const b = faceFollow && box ? await faceTrack(src, windows[i].start, windows[i].dur, tmp, i, cb, box) : box;
        segs[i] = await cropSegment(src, windows[i].start, windows[i].dur, tmp, i, cb, b);
      }
    }
    const boundaries = [];
    { let acc = 0; for (let i = 0; i < segs.length - 1; i++) { acc += probeDuration(segs[i]); boundaries.push(acc); } }
    let top = await concatSegs(segs, tmp);
    let total = probeDuration(top);

    process.stderr.write('transcribing words for captions...\n');
    const wav = path.join(tmp, 'a.m4a');
    await execFileP(FFMPEG, ['-y', '-i', top, '-vn', '-c:a', 'aac', '-b:a', '128k', wav, '-loglevel', 'error']);
    let words = [];
    const refText = vttWindowText();
    const wordsFile = flag('words');
    const givenWords = typeof wordsFile === 'string' && fs.existsSync(wordsFile);
    if (typeof wordsFile === 'string' && !givenWords) die(`--words file not found: ${wordsFile}`);
    if (givenWords) { words = JSON.parse(fs.readFileSync(wordsFile, 'utf8')); process.stderr.write(`captions: ${words.length} words from --words ${wordsFile}\n`); }
    else {
      const txArgs = [path.join(SELF, 'transcribe-words.mjs'), wav]; if (!argv.includes('--no-prompt')) txArgs.push('--prompt', whisperPrompt(refText));
      try { words = JSON.parse(execFileSync(process.execPath, txArgs, { encoding: 'utf8', maxBuffer: 1 << 26 })); }
      catch (e) { process.stderr.write('caption transcription failed, continuing without captions\n'); }
    }
    words = words.filter(w => Number.isFinite(w.start) && Number.isFinite(w.end) && w.end >= w.start).sort((a, b) => a.start - b.start)
      .map((w, i, a) => w.end > w.start ? w : { ...w, end: Math.min(w.start + 0.15, a[i + 1] && a[i + 1].start > w.start ? a[i + 1].start : w.start + 0.15) });

    if (refText && words.length && !givenWords) {
      const qa = alignCaptions(words, refText);
      words = qa.words;
      process.stderr.write(qa.report + '\n');
    }

    if (tighten != null && words.length) {
      const removals = detectGaps(words, total, boundaries, tighten);
      if (removals.length) {
        const tightFile = path.join(tmp, 'tight.mp4');
        await applyRemovals(top, removals, total, tightFile);
        words = remapWords(words, removals);
        const before = total;
        top = tightFile; total = probeDuration(top);
        const cut = removals.reduce((s, r) => s + (r.b - r.a), 0);
        process.stderr.write(`tightened ${before.toFixed(1)}s -> ${total.toFixed(1)}s (${removals.length} gap${removals.length > 1 ? 's' : ''}, ${cut.toFixed(1)}s removed)\n`);
      } else process.stderr.write(`--tighten: no gaps > ${tighten}s found\n`);
    } else if (tighten != null) {
      process.stderr.write('--tighten skipped: no transcript\n');
    }
    const MAX_S = Number((PROJECT && projectGet(PROJECT, 'clips.max_seconds')) || 40);
    if (total > MAX_S) process.stderr.write(`WARNING: clip is ${total.toFixed(1)}s (over the ${MAX_S}s ceiling; flag long:true on the scorecard or rescope)\n`);

    if (ENGINE === 'remotion') {
      const slug = path.basename(outPath).replace(/\.mp4$/i, '');
      const dir = path.dirname(path.resolve(outPath));
      const basePath = path.join(dir, `${slug}.base.mp4`);
      fs.copyFileSync(top, basePath);
      const plan = {
        slug, base: basePath, duration: total, fps: FPS, size: [W, H], look: FULL ? 'fullframe' : (BARS ? 'bars' : 'coaching'),
        ...(BARS ? { video: { w: W, h: VH }, frame: FRAME } : {}),
        hook: { text: String(hookRaw), holdS: HOOK_HOLD, fadeS: HOOK_FADE, shift: flag('shift', 'max'), pos: HOOK_POS, bg: HOOK_BG },
        words, captions: { size: CAP_SIZE, perGroup: CAP_WORDS }, cues: [], track: null,
      };
      if (CUES !== 'none' && words.length) {
        let cuesFile = CUES;
        if (CUES === 'auto') {
          cuesFile = path.join(dir, `${slug}.cues.json`);
          const wordsPath = path.join(dir, `${slug}.words.clip.json`);
          if (!fs.existsSync(wordsPath)) fs.writeFileSync(wordsPath, JSON.stringify(words));
          const cueArgs = [path.join(SELF, '..', 'modules', 'short-form', 'context-cues.mjs'), '--words', wordsPath, '--base', basePath, '--out', cuesFile, ...(BARS ? ['--look', 'bars'] : []), ...CLIENT_ARGS];
          if (typeof CUE_TRACK === 'string') cueArgs.push('--track', CUE_TRACK);
          if (typeof CUE_URLS === 'string') cueArgs.push('--urls', CUE_URLS);
          if (typeof PACK === 'string') cueArgs.push('--pack', PACK);
          try { execFileSync(process.execPath, cueArgs, { stdio: ['ignore', 'ignore', 'inherit'] }); }
          catch (e) { process.stderr.write(`callouts skipped (${String(e.message).split('\n')[0].slice(0, 120)})\n`); cuesFile = null; }
        }
        if (cuesFile && fs.existsSync(cuesFile)) {
          const c = JSON.parse(fs.readFileSync(cuesFile, 'utf8'));
          plan.cues = Array.isArray(c) ? c : (c.cues || []);
          if (c.track && fs.existsSync(c.track)) plan.track = c.track;
          if (c.matte && fs.existsSync(c.matte)) plan.matte = c.matte;
        }
      }
      if (!plan.track && typeof CUE_TRACK === 'string' && fs.existsSync(CUE_TRACK)) plan.track = CUE_TRACK;
      const editPath = path.join(dir, `${slug}.edit.json`);
      fs.writeFileSync(editPath, JSON.stringify(plan, null, 1));
      process.stderr.write(`rendering with the studio (${plan.cues.filter(c => c.render !== false).length} callout(s))...\n`);
      execFileSync(process.execPath, [path.join(SELF, '..', 'modules', 'studio', 'render.mjs'), editPath, '--out', outPath, ...CLIENT_ARGS], { stdio: ['ignore', 'ignore', 'inherit'] });
      console.log(outPath);
      return;
    }

    const groups = groupWords(words);

    process.stderr.write('rendering scrim + hook + captions...\n');
    const browser = await launchBrowser();
    const scrimPng = path.join(tmp, 'scrim.png');
    await renderScrimPng(browser, scrimPng, tmp);
    const ovMov = await renderOverlayMov(browser, groups, total, tmp);
    await browser.close();

    process.stderr.write('compositing...\n');
    const fc = `[0:v]pad=${W}:${H}:0:${BARS ? Math.round((H - VH) / 2) : 0}:color=${BARS ? 'black' : '0x' + INK.slice(1)}[vid];[vid][1:v]overlay=0:0[b1];[b1][2:v]overlay=0:0[outv]`;
    await execFileP(FFMPEG, ['-y',
      '-i', top,
      '-loop', '1', '-i', scrimPng,
      '-i', ovMov,
      '-filter_complex', fc, '-map', '[outv]', '-map', '0:a?',
      '-t', String(total),
      '-c:v', 'libx264', '-profile:v', 'high', '-crf', '18', '-preset', 'medium', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-ar', '48000', '-r', String(FPS), '-movflags', '+faststart', outPath, '-loglevel', 'error'], { maxBuffer: 1 << 26 });
    fs.writeFileSync(outPath + '.captions.txt', `duration: ${total.toFixed(1)}s\nwords: ${words.length}\n\n` + words.map(w => w.word.trim()).join(' ') + '\n');
    console.log(outPath);
  } catch (e) {
    die(e.message);
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
})();
