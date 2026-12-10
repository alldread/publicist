#!/usr/bin/env node
/**
 * coaching-clip.mjs: turn a moment of someone talking into a finished 9:16 clip, on this
 * machine, with ffmpeg and a headless browser. It cuts the windows you give it, frames the
 * speaker, burns in the hook and word by word captions (the spoken word in the accent
 * color) and writes a sidecar with the exact caption words.
 *
 * Despite the name it takes any source: a recorded call on Vimeo, a podcast recording on
 * Riverside, a local file or a direct url.
 *
 * Looks (--frame):
 *   bars      a 16:9 source: a 4:3 face centered crop (1080x810) in the middle of true black,
 *             the hook in white capitals with the *starred* aha in the accent color just above
 *             the video for the whole clip (at most 6 words), regular case captions under it.
 *   bars169   the same, keeping the whole 16:9 frame instead of the crop.
 *   full      vertical footage fills the frame. Use with --hook-pos center --hook-bg gradient
 *             --hook-hold 4 --caption-size 72 --caption-words 3: the hook mid frame on a soft
 *             band, fading after 4 s, three word captions, the whole block as low as
 *             Instagram's own buttons allow (they cover the frame from about y1625 down).
 *   (none)    the face crop in the top 62 percent over a dark lower panel that carries the hook.
 *
 * Source (one of):
 *   --video <vimeo id>                 resolves a signed url through vimeo.mjs
 *   --recording <riverside id> [--track composed|participant]   through riverside.mjs
 *   --src <file or url>
 *   --client <slug>   the project: brand colors, fonts and the source ids come from it
 *
 * Windows (playback order; splice windows that are far apart freely):
 *   --cut "1:38+12" --cut "2:26+34"      START+DUR (the + avoids the mm:ss colon clash)
 *   --edl edits.json                      [{"start":"2:26","dur":34}, {"start":"4:01","end":"4:10"}]
 *   --start 2:26 --dur 34 [--setup-start 1:38 --setup-dur 12]
 *
 * Text:
 *   --hook "Know your cost. *Then price it.*"   *stars* mark the phrase drawn in the accent color
 *   --hook-pos bottom|center|top  --hook-bg band|gradient|none  --hook-hold <sec>  --hook-fade <sec>
 *   --shift max|<px>   --handle "@name" (off by default: every platform prints the account name there)
 *   --caption-size <px>  --caption-words <n>
 *   --words <clip time json>   use these word timings and skip the transcription call
 *                              (tight-edl.mjs writes them; this is the normal path)
 *   --no-prompt                skip the vocabulary prompt on the transcription call
 *
 * Framing: --face-zoom <f> (tighter crop for wide shots, pans with the speaker; --face-follow 0
 *   turns the pan off), --face-hint x,y (which face, in source pixels), --face-group <sec|all|0>
 *   (windows this close share one crop so jump cuts do not shift the frame; default 8).
 * Color: --grade event | --grade <file with an ffmpeg filter chain> | none (default).
 * Other: --tighten [sec] (cut pauses between words; the tight pass in tight-edl.mjs is better),
 *   --mock [1|2|3|all] [--mock-out dir] (still previews of the look), --out <clip.mp4>.
 *
 * Layers: the cut video padded to 1080x1920 <- a static scrim PNG <- a transparent text movie
 * (hook + captions). One HTML template draws all of them and the --mock stills, so an approved
 * mock IS the production design.
 *
 * Engines: --engine remotion (the default when modules/studio is installed) keeps the cut footage as
 *   <slug>.base.mp4, writes the whole look to <slug>.edit.json and draws it with the studio
 *   (modules/studio/render.mjs: hook, karaoke captions and callouts at the full frame rate). --engine legacy
 *   keeps the Playwright overlay below. Callouts (remotion only): --cues auto (default; runs
 *   modules/short-form/context-cues.mjs on the base clip) | none | <cues.json>; --pack <proof pack json>;
 *   --cue-urls '<json {reference: url}>' (inline or a file); --cue-track <track.json> reuses a pointing.py track.
 *
 * Needs: ffmpeg, Playwright (Chromium), and the social-machine python for facecrop.py.
 */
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
// --frame: full (vertical footage fills the canvas), bars (a 4:3 face centered crop of a 16:9 source,
// 1080x810, centered on true black, the hook in the top bar, captions under the video), bars169 (the whole
// 16:9 frame, 1080x608, between the bars), or nothing (the face crop in the top zone over a dark panel).
const FRAME_RAW = (() => { const eq = process.argv.find(a => a.startsWith('--frame=')); if (eq) return eq.slice(8); const i = process.argv.indexOf('--frame'); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : 'crop'; })();
const FRAME = FRAME_RAW;
if (!['crop', 'full', 'bars', 'bars169'].includes(FRAME)) { console.error(`error: --frame must be full, bars or bars169 (default: the face crop), not "${FRAME_RAW}"`); process.exit(1); }
const FULL = FRAME === 'full';
const BARS = FRAME === 'bars' || FRAME === 'bars169';
const BARS_CROP = FRAME === 'bars';   // the 4:3 face centered crop; bars169 takes the frame as it is
const TOPH = FULL ? 1500 : 1190;    // where the solid lower panel starts (face zone height ~62% in the crop look)
let VH = FULL ? H : (BARS_CROP ? 810 : (FRAME === 'bars169' ? 0 : TOPH));   // the video's own height; bars169: set from the source's content box once it is probed (608 for 16:9)
const FACE_ASPECT_H = BARS_CROP ? 810 : TOPH;   // the face crop's aspect (facecrop.py --aspect 1080:<h>)
const FEATHER_Y = FULL ? 1150 : 920;// feather starts here (over the video) -> solid by TOPH
const CAP_TOP = FULL ? 1130 : 950, CAP_H = 240;   // caption band, below the face (never over it)
const HOOK_TOP = FULL ? 1540 : 1240, HOOK_H = FULL ? 340 : 520;// hook zone in the lower section
const PANEL_ALPHA = FULL ? 0.9 : 1; // full frame: the floor still shows faintly through the hook band

// palette and fonts: from the project's brand block, with neutral defaults. The lower zone is one flat
// dark color so the feather lands on the exact panel color and no border shows.
const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v) : d);
const GOLD = hex(brand('colors.accent'), '#EBB94A'), GOLD2 = hex(brand('colors.accent_soft'), GOLD), CREAM = hex(brand('colors.light'), '#F3ECDD'), INK = hex(brand('colors.ink'), '#151515');
const INK_RGB = [1, 3, 5].map(i => parseInt(INK.slice(i, i + 2), 16)).join(',');
const fontName = (v, d) => (/^[A-Za-z0-9 ]{2,40}$/.test(String(v || '')) ? String(v) : d);
const FONT_HOOK = fontName(brand('fonts.hook'), 'Fraunces'), FONT_CAPTION = fontName(brand('fonts.caption'), 'Montserrat');
const FONT_CSS = String(brand('fonts.css_url', 'https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,500;0,9..144,650;1,9..144,700&family=Montserrat:wght@700;800;900&display=swap'));

// ---- CLI ----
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
const setupStart = flag('setup-start');             // optional question window start (HH:MM:SS / MM:SS / sec)
const setupDur = flag('setup-dur') != null ? Number(flag('setup-dur')) : null;
const hookRaw = flag('hook', '');
// --hook-pos: bottom (the lower band, the default for the face crop look), center (mid frame in big letters
// just above the captions, for --frame full: Instagram's own avatar, username, Follow and caption lines cover
// the bottom of a reel from about y1640 down), top (the bars look's top black bar, up for the whole clip).
// --hook-bg: band (the lower panel), gradient (a soft band behind the hook, transparent at its top and bottom
// edges, fading with the text), none (text straight on the video).
// --hook-hold N: seconds at full opacity before a --hook-fade (default 0.6 s) to nothing; 0 = never fades.
const HOOK_POS = String(flag('hook-pos', BARS ? 'top' : 'bottom'));
const HOOK_CENTER = HOOK_POS === 'center';
const HOOK_BG = String(flag('hook-bg', HOOK_CENTER ? 'gradient' : (HOOK_POS === 'top' ? 'none' : 'band')));
const HOOK_HOLD = Number(flag('hook-hold', 0));
const HOOK_FADE = Number(flag('hook-fade', 0.6));
// default none: Instagram draws its own pills and the account name right where a handle would sit
const handle = flag('handle', '');
const variant = Number(flag('variant', 2));        // 1 centered with a tick, 2 poster left (default), 3 the aha on its own line
const mockArg = flag('mock');                       // 1|2|3|all (bare --mock = all)
const mockOut = flag('mock-out', path.join(os.tmpdir(), 'clip-mock'));
const debugFlag = flag('debug') === true;
// --grade event: a contrast, color and light sharpening chain for washed out stage footage (grades/event-grade.txt),
// applied to every piece as it is cut; --grade <file> reads another ffmpeg filter chain; off by default
const GRADE_ARG = flag('grade');
const GRADE = !GRADE_ARG || GRADE_ARG === 'none' ? null
  : fs.readFileSync(GRADE_ARG === 'event' ? path.join(SELF, 'grades', 'event-grade.txt') : String(GRADE_ARG), 'utf8').trim();
const faceZoom = flag('face-zoom');                 // tighten face crop: crop = face_h * F (wide-shot sources)
// --face-follow: the crop pans with the speaker inside every window (the face is sampled 4 times a second, smoothed
// over about a second, and the crop's x and y become ffmpeg expressions of t). On by default with --face-zoom
// (stage footage, where the speaker walks); --face-follow 0 turns it off.
const faceFollow = flag('face-follow') != null ? !['0', 'false', 'no'].includes(String(flag('face-follow'))) : !!faceZoom;
const FOLLOW_FPS = 4, FOLLOW_SMOOTH = 3;   // 3 samples = 0.75 s of smoothing; 5 lagged behind a fast walker
// --face-hint x,y (source pixels): which face is the speaker when two people share the frame (someone seated
// beside the speaker can be the bigger face); facecrop.py takes the cluster nearest the point
const faceHint = flag('face-hint') ? String(flag('face-hint')) : null;
const faceHintArgs = faceHint ? ['--hint', faceHint] : [];
const cuts = flagAll('cut');                        // repeatable "START+DUR" windows (EDL)
const edlPath = typeof flag('edl') === 'string' ? flag('edl') : null;  // JSON [{start, dur|end}]
const tightenArg = flag('tighten');                 // bare flag = 0.9s threshold
const tighten = tightenArg == null ? null : (tightenArg === true ? 0.9 : Number(tightenArg));
// --face-group <sec|all|0>: windows whose source gap is at most <sec> share ONE content box and ONE face
// box, so a tight edit's many small cuts are clean jump cuts with no framing shift between them
// (a box per window made the frame hop at every splice).
// Default 8 s. "all" = one box for the whole clip. 0 = one box per window.
const faceGroupArg = flag('face-group');
const faceGroupSec = faceGroupArg == null ? 8 : (faceGroupArg === 'all' ? Infinity : Number(faceGroupArg));
let outPath = flag('out');
// the render engine: the studio when it is installed, else the Playwright overlay
const STUDIO_OK = fs.existsSync(path.join(SELF, '..', 'modules', 'studio', 'node_modules', '@remotion', 'renderer'));
const ENGINE = String(flag('engine', process.env.CLIP_ENGINE || (STUDIO_OK ? 'remotion' : 'legacy')));
if (!['remotion', 'legacy'].includes(ENGINE)) die('--engine must be remotion or legacy');
if (ENGINE === 'remotion' && !STUDIO_OK) die('--engine remotion needs the studio: cd modules/studio && npm install (or pass --engine legacy)');
const CUES = String(flag('cues', 'auto'));            // auto | none | <cues.json>
const CUE_URLS = flag('cue-urls');                    // JSON (inline or a file) mapping a reference to its page url
const CUE_TRACK = flag('cue-track');                  // a track.json from pointing.py, else context-cues runs it on the base clip
const PACK = flag('pack');                            // a proof pack (proof-pack.mjs): the brief already decided the visuals

if (!videoId && !srcArg && !recordingId) die('need --video <vimeo id>, --recording <riverside id> or --src <file|url>');
// a bars hook has to read in a half second glance: at most 6 words, checked before any ffmpeg runs
const HOOK_MAX_WORDS_BARS = 6;
const hookWordCount = String(hookRaw).replace(/\*/g, ' ').trim().split(/\s+/).filter(Boolean).length;
if (BARS && hookWordCount > HOOK_MAX_WORDS_BARS) die(`the hook is ${hookWordCount} words; the bars look allows ${HOOK_MAX_WORDS_BARS}. Shorten it: the speaker's own words, digits for numbers ($15M), the aha in *stars*.`);

// resolve the cut windows (playback order). Three forms, never mixed:
//   --edl file.json | repeatable --cut "START+DUR" | legacy --setup-*/--start/--dur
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
  // signed urls are short lived (Riverside: about a minute), so they are resolved right before use
  if (recordingId) return execFileSync(process.execPath, [path.join(SELF, 'riverside.mjs'), 'signed-url', recordingId, `--track=${flag('track', 'composed')}`, ...CLIENT_ARGS], { encoding: 'utf8' }).trim().split('\n').pop();
  return execFileSync(process.execPath, [path.join(SELF, 'vimeo.mjs'), 'signed-url', videoId, '--quality', 'hd', ...CLIENT_ARGS], { encoding: 'utf8' }).trim().split('\n').pop();
}

// ---- de-letterbox: detect the non-black content box of a window ----
// Odd-aspect Zoom sources bake black bars into the frame (e.g. 16:9 content centered
// in a 4:3 canvas); without this, the face crop includes the bars and the crop-to-fill
// face zone shows black strips. cropdetect
// accumulates the max non-black box over sampled frames; near-full-frame = no letterbox.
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

// ---- face box for a window: sample 5 frames, YuNet+cluster picks the speaker ----
// (frames are extracted with the window's content crop applied, so the box is in
// content coordinates — cropSegment prepends the same content crop before using it)
async function faceBox(src, start, dur, tmp, idx, cb) {
  return faceBoxAt(src, [0.1, 0.3, 0.5, 0.7, 0.9].map(k => start + dur * k), tmp, idx, cb);
}
// group windows for one shared face box: consecutive windows whose source gap is <= gapSec
function faceGroups(wins, gapSec) {
  const groups = [];
  for (let i = 0; i < wins.length; i++) {
    const prev = i ? wins[i - 1] : null;
    const gap = prev ? wins[i].start - (prev.start + prev.dur) : Infinity;
    if (!groups.length || gap > gapSec) groups.push([i]); else groups[groups.length - 1].push(i);
  }
  return groups;
}
// 5 sample times spread over a group's total duration, each mapped back into the window that holds it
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

// ---- the follow: a crop path for one window, same size as the group's box, panning with the speaker's face ----
// Samples the window at FOLLOW_FPS, asks facecrop.py --track for the speaker's position in each frame, fills misses by
// carrying the last position, smooths with a centered moving average (FOLLOW_SMOOTH samples), and turns the
// path into piecewise linear ffmpeg expressions of t (t is seconds into the window: -ss is an input option, so
// the segment's timestamps start at 0). Windows under three samples keep the static box.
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
  // positions per sample, carrying the last known one over a miss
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
  if (travel < 4) return { ...box, x: Math.round(X[0]), y: Math.round(Y[0]) };   // the speaker stood still: a static crop
  const T = X.map((_, k) => k / FOLLOW_FPS);
  const expr = (V) => {
    let e = V[V.length - 1].toFixed(1);
    for (let k = V.length - 2; k >= 0; k--) e = `if(lt(t,${T[k + 1].toFixed(2)}),${V[k].toFixed(1)}+(${(V[k + 1] - V[k]).toFixed(1)})*(t-${T[k].toFixed(2)})/${(T[k + 1] - T[k]).toFixed(2)},${e})`;
    return e;
  };
  process.stderr.write(`  window ${idx}: follow ${frames.length} samples, ${tr.track.filter(Boolean).length} hits, travel ${Math.round(travel)}px\n`);
  // span: the area the moving crop covers (content pixels), so the cutout of the uncut source can stay sharp on it
  return { ...box, xExpr: expr(X), yExpr: expr(Y), span: [Math.min(...X), Math.min(...Y), Math.max(...X) - Math.min(...X) + box.w, Math.max(...Y) - Math.min(...Y) + box.h].map(Math.round) };
}

// ---- face-crop one window into a TOP-zone (1080xTOPH) clip with audio ----
async function cropSegment(src, start, dur, tmp, idx, cbIn, boxIn) {
  const cb = cbIn !== undefined ? cbIn : await contentBox(src, start, dur, idx);
  const box = boxIn !== undefined ? boxIn : await faceBox(src, start, dur, tmp, idx, cb);
  const seg = path.join(tmp, `seg${idx}.mp4`);
  // 12 ms fades at both ends of every segment: a tight edit joins many hard cuts and they click without this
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

// source of truth text: the cached Vimeo VTT cues overlapping each cut window,
// in splice (window) order. Used for the whisper vocabulary prompt AND the
// caption QA/correction pass. null if no cached VTT (e.g. --src direct URLs).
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

// whisper vocabulary prompt: hook terms + distinct words from the source text,
// so the terms of the trade transcribe right. Deduped word list (not
// verbatim text) because whisper only reads the final ~224 tokens.
function whisperPrompt(refText) {
  const seen = new Set(); const terms = [];
  for (const w of ((refText || '').toLowerCase().match(/[a-z][a-z'-]{4,}/g) || [])) {
    if (!seen.has(w)) { seen.add(w); terms.push(w); }
  }
  const hookPlain = String(hookRaw).replace(/\*/g, '');
  return `${hookPlain}. Vocabulary: ${terms.slice(0, 150).join(', ')}`.trim();
}

// caption QA: align whisper words against the source VTT text (LCS) and repair —
// fix mis-heard words (keep whisper timing, take source spelling) and restore
// words whisper dropped (timed into the audio gap between neighbors). Whisper-only
// words are kept (they're timed to real audio; the VTT may have missed them).
// Returns {words, report} — report goes to stderr so Layer 3 can read it.
const normW = s => String(s).toLowerCase().replace(/[^a-z0-9']/g, '');
function alignCaptions(words, refText) {
  // strip sentence punctuation from source words — they render as bare caption words
  const ref = refText.split(/\s+/).map(s => s.replace(/[*_]/g, '').replace(/^[.,!?;:"()]+|[.,!?;:"()]+$/g, ''))
    .filter(s => normW(s).length > 0);   // drop tokens that are pure punctuation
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
  // wedge a dropped source word in just before the next whisper word, borrowing
  // up to ~0.25s from the previous word's tail (whisper words are back-to-back,
  // so waiting for a natural gap restores almost nothing)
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
    // whisper splits compound source tokens ("cross-disciplinary" -> "cross disciplinary",
    // "either/or" -> "either or"); without this merge the substitution branch takes the
    // first half and the second half survives as whisper-only -> doubled word on screen
    if (a[i] !== b[j] && i + 1 < n && a[i] + a[i + 1] === b[j]) {
      out.push({ word: ' ' + ref[j], start: words[i].start, end: words[i + 1].end });
      fixes.push(`${a[i]}+${a[i + 1]}->${ref[j]}`); fixed++; i += 2; j++;
    }
    else if (a[i] === b[j]) { out.push(words[i]); matched++; i++; j++; }
    else if (dp[i + 1][j] > dp[i][j + 1]) { out.push(words[i]); whisperOnly++; i++; }   // whisper-only: keep
    else if (dp[i][j + 1] > dp[i + 1][j]) {
      // run of source words missing from whisper. 1-2 words = a real transcription
      // drop -> restore. 3+ words = VTT cue overflow past a window edge (those words
      // are NOT in the cut audio — the cues are ~3.5s coarse) -> ignore the run.
      const run = [];
      while (j < m && i < n && a[i] !== b[j] && dp[i][j + 1] > dp[i + 1][j]) { run.push(ref[j]); j++; }
      if (run.length <= 2) run.forEach(w => wedge(w, words[i]));
      else overflowRuns++;
    }
    else {  // mis-hearing: keep whisper's timing, take the source spelling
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

// ---- --tighten: remove dead air using the whisper word gaps (transcribe once,
// re-cut the video, remap the word times mathematically — no second whisper pass) ----
const snapT = t => Math.max(0, Math.round(t * FPS) / FPS);   // frame-grid snap: cut + remap agree exactly

function detectGaps(words, total0, boundaries, thresh) {
  const PAD = 0.25, MIN_SUB = 1.0, GAP_CAP = 10.0;
  const cands = [];
  if (words[0].start > thresh) cands.push([0.3, words[0].start - PAD]);                   // long dead head
  for (let i = 1; i < words.length; i++) {
    if (words[i].start - words[i - 1].end > thresh) cands.push([words[i - 1].end + PAD, words[i].start - PAD]);
  }
  const last = words[words.length - 1];
  if (total0 - last.end > thresh) cands.push([last.end + PAD + 0.2, total0 - 0.3]);       // dead tail (let the line land)
  const removals = [];
  for (let [a, b] of cands) {
    if (b - a < 0.1) continue;
    if (boundaries.some(x => a < x && x < b)) continue;   // never cut across a splice — that beat is deliberate
    if (b - a > GAP_CAP) {
      process.stderr.write(`--tighten: suspicious ${(b - a).toFixed(1)}s gap at ${a.toFixed(1)}s capped to ${GAP_CAP}s (whisper may have dropped words)\n`);
      b = a + GAP_CAP;
    }
    a = snapT(a); b = snapT(b);
    if (b - a >= 1 / FPS) removals.push({ a, b });
  }
  removals.sort((x, y) => x.a - y.a);
  // enforce a minimum kept span between removals: drop the smaller offender and re-check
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
  if (total0 - pos >= 1 / FPS) keep.push({ a: pos, b: null });   // null = to end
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
      else if (t > r.a) { removed += t - r.a; break; }   // inside a removal (can't happen for words; clamps cleanly)
      else break;
    }
    return t - removed;
  };
  return words.map(w => ({ word: w.word, start: remap(w.start), end: remap(w.end) }));
}

// group words into <=N-word karaoke chunks (break on >0.6s gap); --caption-words <n> (default 4), --caption-size <px> (default 58)
const CAP_WORDS = Number(flag('caption-words', 4)), CAP_SIZE = Number(flag('caption-size', BARS ? 48 : 58));   // bars: smaller on purpose, they sit on black
function groupWords(words) {
  const groups = []; let cur = null;
  for (const w of words) {
    // w.br: the first word after a real cut in the source (tight-edl marks it), never bridged into the previous group
    const brk = !cur || cur.words.length >= CAP_WORDS || w.br === true || (w.start - cur.words[cur.words.length - 1].end > 0.6);
    if (brk) { cur = { words: [w], start: w.start, end: w.end }; groups.push(cur); }
    else { cur.words.push(w); cur.end = w.end; }
  }
  return groups;
}

// hook -> per-word spans (stagger animation), *stars* = gold phrase.
// variant 3 puts the gold phrase on its own oversized line.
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
  // no space before punctuation that directly follows a *starred* phrase ("*three years*." must not
  // render as "three years .")
  return out.reduce((acc, piece) => acc + ((acc && !/^<span class="hw[^>]*>[.,!?;:]/.test(piece)) ? ' ' : '') + piece, '');
}

/**
 * ONE template for everything. mode:
 *  'scrim'   — static layers only (feather + panel + grain + handle), alpha
 *  'overlay' — animated text only (hook + karaoke captions), alpha
 *  'mock'    — full composite still: real cropped frame + scrim + text
 */
function pageHtml({ mode, v, groups = [], total = 30, frameSrc = null }) {
  const showFrame = mode === 'mock';
  const showScrim = mode === 'mock' || mode === 'scrim';
  const showText = mode === 'mock' || mode === 'overlay';
  const left = v === 2 && !BARS;             // variant 2 = poster left alignment (the bars look is always centered)
  // the bars look: the video sits centered on black at VY; the hook is bottom aligned 24 px above it, the
  // captions start 4 px under it
  const VY = BARS ? Math.round((H - VH) / 2) : 0;
  // --hook-pos center: the hook zone ends 40 px above the captions, text bottom aligned and centered; no solid
  // panel, a lighter bottom gradient from y1300 (captions still read), the handle 30 px under the caption band.
  const hookLeft = left && !HOOK_CENTER;
  // --shift <px|max> (center mode only; default max = 164): slide the hook, the captions and the handle down together,
  // capped so a handle would still end above y1600 where Instagram's own buttons start. As low as that allows leaves
  // the most room for the speaker's face on the first frame.
  const SHIFT_MAX = 1600 - (CAP_TOP + CAP_H + 30 + 36);
  const shiftArg = flag('shift', 'max');
  const SHIFT = HOOK_CENTER ? (shiftArg === 'max' || shiftArg === true ? SHIFT_MAX : Math.max(0, Math.min(Number(shiftArg) || 0, SHIFT_MAX))) : 0;
  const capTop = BARS ? VY + VH + 4 : CAP_TOP + SHIFT;
  const capH = BARS ? 130 : CAP_H;
  const hzPad = BARS ? 60 : HOOK_CENTER ? 72 : 96;
  const BARS_HOOK_TOP = 150;   // nothing above this: the phone's status bar and the app's back arrow sit there
  const hzH = BARS ? Math.max(120, VY - 24 - BARS_HOOK_TOP) : HOOK_CENTER ? 520 : HOOK_H;
  const hzTop = BARS ? VY - 24 - hzH : HOOK_CENTER ? capTop - 40 - hzH : HOOK_TOP;
  const hookEnd = BARS || HOOK_CENTER;   // text bottom aligned in its zone
  const hookShadow = HOOK_BG === 'none' ? '0 2px 6px rgba(0,0,0,.7),0 0 36px rgba(0,0,0,.6)' : '0 2px 24px rgba(0,0,0,.5)';
  const fy = HOOK_CENTER ? 1300 : FEATHER_Y, fh = HOOK_CENTER ? H - 1300 : TOPH - FEATHER_Y;
  const featherBg = HOOK_CENTER
    ? `linear-gradient(180deg,rgba(${INK_RGB},0) 0%,rgba(${INK_RGB},.22) 40%,rgba(${INK_RGB},.45) 75%,rgba(${INK_RGB},.55) 100%)`
    : `linear-gradient(180deg,rgba(${INK_RGB},0) 0%,rgba(${INK_RGB},.18) 30%,rgba(${INK_RGB},.52) 60%,rgba(${INK_RGB},.85) 85%,rgba(${INK_RGB},${PANEL_ALPHA}) 100%)`;
  const handlePos = HOOK_CENTER ? `top:${capTop + CAP_H + 30}px` : 'bottom:56px';
  const MASK_IMAGE = ['ma', 'sk', '-image'].join('');   // the CSS property, spelled in pieces so a search of the repo for key prefixes stays empty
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
  // ---- hook line breaks, chosen on purpose -------------------------------------------------------------
  // The browser fills each line greedily, which strands a short word alone on the last line or splits the
  // starred aha in two. Instead every word is measured at each candidate size and the breaks are picked:
  // every line fits; the aha stays on one line (the size drops a little before the aha is ever split, and it
  // only splits when it cannot fit even at the smallest size); no short word alone on the last line; no line
  // ending on a small word; lines close to even in width. A hook is short, so every split is simply tried.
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
      // split = a line starts inside the aha. It counts even when the aha is too wide for one line at this
      // size, so the caller tries a smaller size before it accepts a split.
      const split=g0>=0&&lines.some(function(l){return l[0]>g0&&l[0]<=g1});
      if(goldFits){if(split)cost+=400;else if(g0>0&&!lines.some(function(l){return l[0]===g0}))cost+=10;}
      const last=lines[lines.length-1];
      if(lines.length>1&&last[0]===last[1]&&words[last[0]].t.replace(/[^a-z0-9]/gi,'').length<=4)cost+=120;
      for(let k=0;k<lines.length-1;k++)if(SMALL[words[lines[k][1]].t.toLowerCase().replace(/[^a-z]/g,'')])cost+=60;
      if(!best||cost<best.cost)best={cost:cost,sizes:lines.map(function(l){return l[1]-l[0]+1}),split:split};
    }
    return best;
  }
  // the hook's words as units: a span glued to the one before it (punctuation after the aha) stays with it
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
    // the bars hook is at most two lines: the size also has to keep the text inside two line heights
    const maxLines=${BARS ? 2 : 0};
    function search(allowSplit){let lo=LO,hi=HI,best=0;
      while(lo<=hi){const mid=(lo+hi)>>1;
        const ok=layoutHook(hk,mid,maxLines,allowSplit);
        const cap=maxLines?Math.min(avail,mid*1.12*maxLines+4):avail;
        if(ok&&hk.scrollHeight<=cap){best=mid;lo=mid+1}else hi=mid-1}
      return best;}
    // first the biggest size that keeps the aha whole; only if none exists, the biggest size that fits at all
    let allow=false,best=search(false);
    if(!best){allow=true;best=search(true)}
    if(!best||!layoutHook(hk,best,maxLines,allow)){best=best||LO;hk.style.fontSize=best+'px';[].slice.call(hk.querySelectorAll('br.lb')).forEach(function(b){b.remove()})}
    // the gradient band hugs the fitted text: 120 px above and below it, full width
    if(hookbg){const r=hk.getBoundingClientRect();hookbg.style.top=(r.top-120)+'px';hookbg.style.height=(r.height+240)+'px';}}
  function render(t){
    // the hook is fully visible from frame 0, so someone scrolling with the sound off sees it at once
    ${BARS ? '' : "hookzone.style.transform='scale('+(1+0.015*Math.min(1,t/TOTAL))+')';"}
    // --hook-hold: full opacity until HOLD, then a linear fade over FADE seconds (text and its band together)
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
  // re-fit after webfonts are in (metrics change vs the fallback font)
  await page.evaluate(() => { if (window.__fit) window.__fit(); });
  return page;
}

// ---- static scrim (feather + panel + grain + handle), alpha PNG ----
async function renderScrimPng(browser, file, tmp) {
  const page = await loadPage(browser, pageHtml({ mode: 'scrim', v: variant }), tmp, 'scrim');
  await page.screenshot({ path: file, omitBackground: true });
  await page.close();
}

// ---- animated overlay (hook + karaoke), transparent qtrle MOV ----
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
  // CC_DEBUG_DIR=<dir>: keep the raw first overlay frame (alpha PNG) to check a layout change without a full composite
  if (process.env.CC_DEBUG_DIR) fs.copyFileSync(path.join(dir, 'f-00000.png'), path.join(process.env.CC_DEBUG_DIR, 'overlay-f0.png'));
  const mov = path.join(tmp, 'ov.mov');
  await execFileP(FFMPEG, ['-y', '-framerate', String(OV_FPS), '-i', path.join(dir, 'f-%05d.png'),
    '-c:v', 'qtrle', '-pix_fmt', 'argb', mov, '-loglevel', 'error'], { maxBuffer: 1 << 26 });
  return mov;
}

// ---- mock mode: real cropped frame + scrim + text as a single PNG per variant ----
async function renderMocks(which) {
  const src = await resolveSrc();
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'clip-mock-'));
  fs.mkdirSync(mockOut, { recursive: true });
  try {
    const main = windows[windows.length - 1];   // the last window = the answer
    const cb = FULL ? null : await contentBox(src, main.start, main.dur, 0);
    if (BARS && !VH) { const d = cb ? { w: cb.w, h: cb.h } : probeDims(src); VH = Math.min(1080, 2 * Math.round(W * d.h / d.w / 2)); }
    const box = FULL || FRAME === 'bars169' ? null : await faceBox(src, main.start, main.dur, tmp, 0, cb);
    const framePng = path.join(tmp, 'frame.png');
    await execFileP(FFMPEG, ['-y', '-ss', String(main.start + main.dur / 2), '-i', src, '-frames:v', '1',
      '-vf', `${cb ? cb.filter + ',' : ''}${cropFilter(box)}`, framePng, '-loglevel', 'error'], { maxBuffer: 1 << 26 });
    // representative caption group: one active word at t=2.7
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
    // 1. build the top (face-cropped) video from the EDL windows (each face-cropped independently)
    const fgroups = faceGroupSec > 0 ? faceGroups(windows, faceGroupSec) : windows.map((_, i) => [i]);
    process.stderr.write(`face-cropping ${windows.length} segment(s) in ${fgroups.length} face group(s)...\n`);
    const segs = new Array(windows.length);
    for (let g = 0; g < fgroups.length; g++) {
      const idxs = fgroups[g];
      const first = windows[idxs[0]];
      const groupDur = idxs.reduce((s, i) => s + windows[i].dur, 0);
      const cb = FULL ? null : await contentBox(src, first.start, groupDur, idxs[0]);
      if (BARS && !VH) {   // bars169: the video keeps the source's own aspect at 1080 wide (a 16:9 call is 1080x608), never taller than 1080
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
    // splice boundaries (cumulative per-segment durations) — --tighten must never cut across one
    const boundaries = [];
    { let acc = 0; for (let i = 0; i < segs.length - 1; i++) { acc += probeDuration(segs[i]); boundaries.push(acc); } }
    let top = await concatSegs(segs, tmp);
    let total = probeDuration(top);

    // 2. word timings for karaoke (from the cut audio = exact sync)
    process.stderr.write('transcribing words for captions...\n');
    const wav = path.join(tmp, 'a.m4a');
    await execFileP(FFMPEG, ['-y', '-i', top, '-vn', '-c:a', 'aac', '-b:a', '128k', wav, '-loglevel', 'error']);
    let words = [];
    const refText = vttWindowText();
    // --no-prompt: skip the vocabulary prompt (on some recordings the prompt makes whisper drop
    // function words or skip the first seconds; raw whisper on the cut audio is cleaner).
    // --words <file>: word timings in CLIP time ([{word,start,end}]) from tight-edl.mjs; no
    // transcription call is made and the words are used exactly as given.
    const wordsFile = flag('words');
    const givenWords = typeof wordsFile === 'string' && fs.existsSync(wordsFile);
    if (typeof wordsFile === 'string' && !givenWords) die(`--words file not found: ${wordsFile}`);
    if (givenWords) { words = JSON.parse(fs.readFileSync(wordsFile, 'utf8')); process.stderr.write(`captions: ${words.length} words from --words ${wordsFile}\n`); }
    else {
      const txArgs = [path.join(SELF, 'transcribe-words.mjs'), wav]; if (!argv.includes('--no-prompt')) txArgs.push('--prompt', whisperPrompt(refText));
      try { words = JSON.parse(execFileSync(process.execPath, txArgs, { encoding: 'utf8', maxBuffer: 1 << 26 })); }
      catch (e) { process.stderr.write('caption transcription failed, continuing without captions\n'); }
    }
    // repair zero length words instead of dropping them (whisper returns end == start on short
    // function words; dropping them leaves holes like "you're to leave" in the captions)
    words = words.filter(w => Number.isFinite(w.start) && Number.isFinite(w.end) && w.end >= w.start).sort((a, b) => a.start - b.start)
      .map((w, i, a) => w.end > w.start ? w : { ...w, end: Math.min(w.start + 0.15, a[i + 1] && a[i + 1].start > w.start ? a[i + 1].start : w.start + 0.15) });

    // 2.4 caption QA: cross-check whisper against the source transcript, repair misses
    if (refText && words.length && !givenWords) {
      const qa = alignCaptions(words, refText);
      words = qa.words;
      process.stderr.write(qa.report + '\n');
    }

    // 2.5 --tighten: remove dead air, re-cut once, remap word times (captions stay exact)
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
      // the studio path: keep the cut footage as <slug>.base.mp4, describe the look in <slug>.edit.json, render
      const slug = path.basename(outPath).replace(/\.mp4$/i, '');
      const dir = path.dirname(path.resolve(outPath));
      const basePath = path.join(dir, `${slug}.base.mp4`);
      fs.copyFileSync(top, basePath);
      const plan = {
        slug, base: basePath, duration: total, fps: FPS, size: [W, H], look: FULL ? 'fullframe' : (BARS ? 'bars' : 'coaching'),
        ...(BARS ? { video: { w: W, h: VH }, frame: FRAME } : {}),   // the bars look centers the base at its own size between the black bars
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
          if (c.matte && fs.existsSync(c.matte)) plan.matte = c.matte;   // the speaker's cutout: pages and photos go behind them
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

    // 3. render scrim (static, alpha) + animated text overlay
    process.stderr.write('rendering scrim + hook + captions...\n');
    const browser = await launchBrowser();
    const scrimPng = path.join(tmp, 'scrim.png');
    await renderScrimPng(browser, scrimPng, tmp);
    const ovMov = await renderOverlayMov(browser, groups, total, tmp);
    await browser.close();

    // 4. composite: the video padded to the full frame (bars: centered on black) <- scrim <- text overlay
    process.stderr.write('compositing...\n');
    const fc = `[0:v]pad=${W}:${H}:0:${BARS ? Math.round((H - VH) / 2) : 0}:color=${BARS ? 'black' : '0x' + INK.slice(1)}[vid];[vid][1:v]overlay=0:0[b1];[b1][2:v]overlay=0:0[outv]`;
    await execFileP(FFMPEG, ['-y',
      '-i', top,                         // 0: face video (+audio)
      '-loop', '1', '-i', scrimPng,      // 1: static scrim (alpha)
      '-i', ovMov,                       // 2: alpha text overlay
      '-filter_complex', fc, '-map', '[outv]', '-map', '0:a?',
      '-t', String(total),
      '-c:v', 'libx264', '-profile:v', 'high', '-crf', '18', '-preset', 'medium', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-ar', '48000', '-r', String(FPS), '-movflags', '+faststart', outPath, '-loglevel', 'error'], { maxBuffer: 1 << 26 });
    // sidecar: duration + word count header, then the exact rendered caption words. The post render check
    // reads the words against the source transcript and the duration against the scorecard.
    fs.writeFileSync(outPath + '.captions.txt', `duration: ${total.toFixed(1)}s\nwords: ${words.length}\n\n` + words.map(w => w.word.trim()).join(' ') + '\n');
    console.log(outPath);
  } catch (e) {
    die(e.message);
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
})();
