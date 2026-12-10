#!/usr/bin/env node
/**
 * podcast-compose.mjs — speaker-aware vertical podcast clip.
 *
 * Uses the separate full-resolution participant tracks (face-centered, crisp) and
 * switches layout by who's talking: the HERO speaking -> solo hero; anyone else
 * speaking -> split (hero on top, other on bottom). Audio + captions come from the
 * synced composed track, so everything stays in sync. The participant tracks carry a
 * constant offset vs the composed timeline; it's measured per clip by audio
 * cross-correlation and applied to the participant seeks.
 *
 * Usage:
 *   podcast-compose.mjs --recording <id> --start <t> --dur <s> [--client <slug>] \
 *     [--hero "<host name>"] [--clean] \
 *     [--offset <sec>] [--caption-offset <sec>] [--caption-size <px>] [--caption-words <n>] --out <mp4>
 *   (t = seconds or HH:MM:SS / MM:SS; --hero defaults to sources.podcast.host in brand.yaml)
 *   Studio path: add --topic "<lower third>" and the clip comes out framed and captioned in one
 *   pass (engine remotion: <slug>.base.mp4 + <slug>.edit.json next to it, drawn by modules/studio/render.mjs;
 *   --cues auto|none|<file>, --cue-urls <json>, --pack <pack.json> (real screenshots beside the host's head),
 *   --label, --handle, --life override the brand's show_card block). Without --topic the legacy path runs and
 *   podcast-brand.mjs frames the clip afterwards. --engine legacy|remotion overrides.
 */
import { PLUGIN_ROOT, cacheDir, tool, pythonBin, wantsHelp, clientSlug, loadProject, projectGet } from '../../lib/env.mjs';
import { brandConfig, cardBlock } from './podcast-brand.mjs';
import { W, H, FPS } from './caption-render.mjs';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const SELF = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS = path.join(PLUGIN_ROOT, 'scripts');
const FFMPEG = tool('ffmpeg');
const VENV_PY = pythonBin();

const argv = process.argv.slice(2);
const USAGE = 'usage: podcast-compose.mjs --recording <id> --start <t> --dur <s> [--client <slug>] [--hero "<host>"] [--topic "<lower third>"] [--out <mp4>] [--clean] [--offset <s>] [--solo-all] [--cutaways N] [--cues auto|none|<file>] [--pack <pack.json>] [--engine legacy|remotion]';
if (wantsHelp(argv)) { console.log(USAGE); process.exit(0); }
const CLIENT = clientSlug(argv);
const CLIENT_ARGS = CLIENT ? ['--client', CLIENT] : [];
const project = CLIENT ? await loadProject(CLIENT) : null;
function flag(name, def) {
  const i = argv.findIndex(x => x === `--${name}` || x.startsWith(`--${name}=`));
  if (i === -1) return def;
  const a = argv[i];
  if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  const nx = argv[i + 1];
  return (nx != null && !nx.startsWith('--')) ? nx : true;
}
function toSec(t) { if (t == null) return null; const s = String(t); if (!s.includes(':')) return Number(s); return s.split(':').map(Number).reduce((a, b) => a * 60 + b, 0); }
function die(m) { console.error(`error: ${m}`); process.exit(1); }
function sh(cmd, args) { return execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 24 }).trim(); }

const recording = flag('recording'); if (!recording) die('need --recording');
const start = toSec(flag('start')); if (start == null) die('need --start');
const dur = flag('dur') != null ? Number(flag('dur')) : (flag('end') != null ? toSec(flag('end')) - start : null);
if (!(dur > 0)) die('need --dur (or --end)');
const srtPath = flag('srt'); const txtPath = flag('txt');
const heroName = String(flag('hero', projectGet(project, 'sources.podcast.host', '')) || '');
const clean = !!flag('clean');
const capOffset = Number(flag('caption-offset', 0)) || 0;
let outPath = flag('out');

function riverside(...a) { return sh(process.execPath, [path.join(SCRIPTS, 'riverside.mjs'), ...a, ...CLIENT_ARGS]); }
function signed(trackArg) { return riverside('signed-url', recording, `--participant`, trackArg); }
// Optional override for recordings whose server-side composed (all_participants) video
// was never rendered: supply a local audio file (--composed-audio) already aligned to the
// COMPOSED timeline. When set, the composed-track URL is never resolved.
const composedAudioOverride = (typeof flag('composed-audio') === 'string') ? flag('composed-audio') : null;
function signedComposed() { return riverside('signed-url', recording, '--track', 'composed'); }

// ---- participants ----
const trackLines = riverside('tracks', recording).split('\n');
const participants = trackLines.filter(l => l.startsWith('participant:')).map(l => l.replace('participant:', '').replace(/\[.*/, '').trim());
if (participants.length < 2) die(`need 2 participant tracks, found: ${participants.join(', ') || 'none'}`);
const hero = (heroName && participants.find(p => p.toLowerCase().includes(heroName.toLowerCase()))) || participants[0];
const other = participants.find(p => p !== hero);
process.stderr.write(`hero=${hero} | other=${other}\n`);

// --src-crop-top <px|frac>: crop N source pixels (or a fraction <1 of source height)
// off the TOP of the HERO track before ANY face-crop math (a teleprompter hood can show
// as a dark band at the top of the frame; this zooms in but keeps the bottom pinned). Because the face crops span the full remaining
// height, the bottom edge of the framing is unchanged and only the top band is lost.
// Applied to the hero's face-sample frame, solo renders, and split top panels alike,
// so captions/compositing downstream see already-clean footage.
const srcCropTop = flag('src-crop-top') != null ? Number(flag('src-crop-top')) : 0;
const srcCropFilter = srcCropTop > 0
  ? (srcCropTop < 1
    ? `crop=iw:ih-floor(ih*${srcCropTop}/2)*2:0:floor(ih*${srcCropTop}/2)*2`
    : `crop=iw:ih-${Math.round(srcCropTop / 2) * 2}:0:${Math.round(srcCropTop / 2) * 2}`)
  : null;
const heroPre = trackArg => (srcCropFilter && trackArg === hero) ? srcCropFilter + ',' : '';
if (srcCropFilter) process.stderr.write(`src-crop-top: ${srcCropTop} (hero track only)\n`);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'compose-'));
const ff = (args) => execFileP(FFMPEG, ['-y', '-loglevel', 'error', ...args], { maxBuffer: 1 << 26 });

// two-stage accurate seek args for a single input (fast HTTP seek to ~3s before, then accurate)
function seekIn(url, target, d) {
  const coarse = Math.max(0, target - 3);
  const fine = target - coarse;
  return ['-ss', String(coarse), '-i', url, '-ss', String(fine), '-t', String(d)];
}

// ---- measure offset (participant time = composed time + offset) ----
async function wav(url, t, d, out) { await ff([...seekIn(url, t, d), '-vn', '-ac', '1', '-ar', '16000', out]); }
let offset = flag('offset') != null ? Number(flag('offset')) : null;
if (offset == null) {
  process.stderr.write('measuring track offset...\n');
  // The participant tracks share one constant offset vs the composed timeline, so
  // measure against BOTH speakers and keep the higher-confidence result — whoever is
  // actually talking in this window gives a sharp peak; a mostly-silent mic gives a
  // spurious one. Correlate over a long, speech-rich window (short windows alias).
  async function corr(trackArg, win, cw) {
    const w = path.join(tmp, `m-${trackArg.replace(/\W/g, '')}-${win}.wav`);
    await wav(signed(trackArg), start, win, w);
    const [lag, conf] = sh(VENV_PY, [path.join(SELF, 'sync-offset.py'), w, cw]).split(/\s+/).map(Number);
    return { lag, conf, who: trackArg };
  }
  async function measure(win) {
    const cw = path.join(tmp, `c${win}.wav`);
    await wav(signedComposed(), start, win, cw);
    const a = await corr(hero, win, cw), b = await corr(other, win, cw);
    return a.conf >= b.conf ? a : b;
  }
  let m = await measure(Math.min(Math.max(dur, 30), 60));
  if (!(m.conf >= 80)) { process.stderr.write(`  low confidence (${m.conf}); widening to 60s\n`); m = await measure(60); }
  offset = Number.isFinite(m.lag) ? m.lag : 0;
  process.stderr.write(`offset = ${offset}s (via ${m.who}, confidence ${m.conf})\n`);
} else {
  process.stderr.write(`offset = ${offset}s (manual)\n`);
}

// ---- face crop boxes (sample one frame mid-clip per participant) ----
// --face-at <t, composed timeline> overrides the sample time: use when the mid-clip
// frame has the face occluded/out-of-frame (YuNet returns face:false -> room crop).
const mid = flag('face-at') != null ? toSec(flag('face-at')) : (start + dur / 2);
async function frame(trackArg, out) {
  const pre = heroPre(trackArg);
  await ff([...seekIn(signed(trackArg), mid + offset, 0.1), ...(pre ? ['-vf', srcCropFilter] : []), '-frames:v', '1', out]);
}
function facecrop(img, aspect) {
  const j = JSON.parse(sh(VENV_PY, [path.join(SCRIPTS, 'facecrop.py'), '--aspect', aspect, img]));
  return `${j.w}:${j.h}:${j.x}:${j.y}`;
}
const hf = path.join(tmp, 'hf.png'), of = path.join(tmp, 'of.png');
await frame(hero, hf); await frame(other, of);
const cropHeroSolo = facecrop(hf, '9:16');      // 1080x1920
const cropHeroHalf = facecrop(hf, '1080:960');  // top panel
const cropOtherHalf = facecrop(of, '1080:960'); // bottom panel

// ---- speaker spans from AUDIO diarization (isolated mics, not transcript labels) ----
const clipEnd = start + dur;
const dHero = path.join(tmp, 'dz_hero.wav'), dOther = path.join(tmp, 'dz_other.wav');
await wav(signed(hero), start + offset, dur, dHero);
await wav(signed(other), start + offset, dur, dOther);
const diar = JSON.parse(sh(VENV_PY, [path.join(SELF, 'diarize.py'), dHero, dOther]));
// Layout: solo the hero only on a substantial (>= MIN_SOLO) continuous hero stretch
// (his real moment); everything else is split (both faces visible, never mis-attributed).
const MIN_SOLO = Number(flag('min-solo', 6));
// --solo-all: force full-screen hero for the ENTIRE clip (skip the diarization split).
// Use when the co-host only backchannels ("yeah"/"ok") and mic bleed makes the diarizer
// over-split, leaving the other host stuck on the bottom the whole time .
let spans3;
if (flag('solo-all')) {
  // full-screen hero, with optional --cutaways N short (~3s) splits for visual variety,
  // so it is mostly the host full screen but breaks to the split a couple of times.
  const cuts = Number(flag('cutaways', 0));
  if (cuts > 0) {
    const CUT = 3, total = clipEnd - start, out = [];
    let t = start;
    for (let k = 1; k <= cuts; k++) {
      const cs = start + (total * k / (cuts + 1)) - CUT / 2;
      out.push({ s: t, e: cs, solo: true });          // full-screen host
      out.push({ s: cs, e: cs + CUT, solo: false });  // brief cut to the host-top/guest-bottom split
      t = cs + CUT;
    }
    out.push({ s: t, e: clipEnd, solo: true });
    spans3 = out;
  } else {
    spans3 = [{ s: start, e: clipEnd, solo: true }];
  }
} else {
  spans3 = (diar.segments || []).map(s => ({
    s: start + s.s, e: start + s.e,
    solo: s.who === 'hero' && (s.e - s.s) >= MIN_SOLO,
  }));
  if (!spans3.length) spans3 = [{ s: start, e: clipEnd, solo: false }];
}
const remerged = [];
for (const sp of spans3) {
  const last = remerged[remerged.length - 1];
  if (last && last.solo === sp.solo) last.e = sp.e; else remerged.push({ ...sp });
}
spans3 = remerged;
process.stderr.write(`${spans3.length} layout spans: ${spans3.map(s => (s.solo ? 'SOLO' : 'split') + `(${(s.e - s.s).toFixed(1)}s)`).join(' ')}\n`);

// ---- render each span (video only) ----
async function renderPanel(trackArg, target, d, crop, ow, oh, out) {
  await ff([...seekIn(signed(trackArg), target, d), '-an',
    '-vf', `${heroPre(trackArg)}crop=${crop},scale=${ow}:${oh},setsar=1,fps=${FPS}`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', out]);
}
// Solo framing. Default is FULL-BLEED (zoom 1.0): show card clips are framed by the
// card look (or podcast-brand), whose border and mat supply the breathing room; a 0.85
// inset (face panel centered on a blurred pad) reads as a dark mat ring INSIDE the border.
// Pass --solo-zoom 0.85 for the padded look on unframed one-offs.
const SOLO_ZOOM = Number(flag('solo-zoom', 1.0));
async function renderSolo(trackArg, target, d, crop, out) {
  if (SOLO_ZOOM >= 0.999) {
    await ff([...seekIn(signed(trackArg), target, d), '-an',
      '-vf', `${heroPre(trackArg)}crop=${crop},scale=${W}:${H},setsar=1,fps=${FPS}`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', out]);
    return;
  }
  const fgW = Math.round(W * SOLO_ZOOM / 2) * 2; // even
  const fc =
    `[0:v]${heroPre(trackArg)}crop=${crop}[c];[c]split=2[bg][fg];` +
    `[bg]scale=${W / 4}:${H / 4},gblur=sigma=8,eq=brightness=-0.18,scale=${W}:${H}[bgb];` +
    `[fg]scale=${fgW}:-2[fgs];` +
    `[bgb][fgs]overlay=(W-w)/2:(H-h)/2,fps=${FPS},setsar=1[v]`;
  await ff([...seekIn(signed(trackArg), target, d), '-an', '-filter_complex', fc, '-map', '[v]',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', out]);
}
const spanFiles = [];
for (let i = 0; i < spans3.length; i++) {
  const sp = spans3[i]; const d = sp.e - sp.s; const tgt = sp.s + offset;
  const out = path.join(tmp, `span-${i}.mp4`);
  if (sp.solo) {
    await renderSolo(hero, tgt, d, cropHeroSolo, out);
  } else {
    const top = path.join(tmp, `t-${i}.mp4`), bot = path.join(tmp, `b-${i}.mp4`);
    await renderPanel(hero, tgt, d, cropHeroHalf, W, H / 2, top);
    await renderPanel(other, tgt, d, cropOtherHalf, W, H / 2, bot);
    await ff(['-i', top, '-i', bot, '-filter_complex', '[0:v][1:v]vstack=inputs=2[v]', '-map', '[v]',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', out]);
  }
  spanFiles.push(out);
  process.stderr.write(`  span ${i + 1}/${spans3.length} done\n`);
}

// ---- concat spans (demuxer, uniform params) ----
const listFile = path.join(tmp, 'list.txt');
fs.writeFileSync(listFile, spanFiles.map(f => `file '${f}'`).join('\n'));
const bodyVid = path.join(tmp, 'body.mp4');
await ff(['-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', bodyVid]);

// ---- composed audio for the window (accurate) ----
const audio = path.join(tmp, 'audio.m4a');
if (composedAudioOverride) {
  // local file is already on the composed timeline; seek to `start` within it.
  await ff(['-ss', String(start), '-i', composedAudioOverride, '-t', String(dur), '-vn', '-c:a', 'aac', '-b:a', '160k', audio]);
} else {
  await ff([...seekIn(signedComposed(), start, dur), '-vn', '-c:a', 'aac', '-b:a', '160k', audio]);
}

// ---- Studio path: --topic "<lower third>" renders the captions AND the show card frame
// in one pass (replaces caption-video.mjs + podcast-brand.mjs). The composed body + audio become <slug>.base.mp4,
// the look goes to <slug>.edit.json, modules/studio/render.mjs draws it. --engine legacy keeps the two step path.
const ENGINE = String(flag('engine', flag('topic') ? 'remotion' : 'legacy'));
if (ENGINE === 'remotion') {
  if (!flag('topic')) die('--engine remotion needs --topic "<lower third>"');
  if (!outPath) { const d = path.join(cacheDir(CLIENT), 'clips'); fs.mkdirSync(d, { recursive: true }); outPath = path.join(d, `compose_${Math.floor(start)}.mp4`); }
  const slug = path.basename(outPath).replace(/\.mp4$/i, '');
  const dir = path.dirname(outPath); fs.mkdirSync(dir, { recursive: true });
  const basePath = path.join(dir, `${slug}.base.mp4`);
  await ff(['-i', bodyVid, '-i', audio, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', basePath]);
  let words = [];
  if (!flag('no-captions')) {
    try { process.stderr.write('transcribing for captions...\n'); words = JSON.parse(sh(process.execPath, [path.join(SCRIPTS, 'transcribe-words.mjs'), audio])); }
    catch (e) { process.stderr.write(`captions failed (${e.message.slice(0, 120)}); rendering without\n`); }
  }
  const wordsPath = path.join(dir, `${slug}.words.clip.json`); fs.writeFileSync(wordsPath, JSON.stringify(words));
  const brand = brandConfig(project, { label: typeof flag('label') === 'string' ? flag('label') : undefined, handle: typeof flag('handle') === 'string' ? flag('handle') : undefined });
  const plan = {
    slug, base: basePath, duration: dur, fps: FPS, size: [W, H], look: 'card',
    hook: { text: '', holdS: 0 },
    words, captions: { size: Number(flag('caption-size', 84)), perGroup: Number(flag('caption-words', 3)), seamSpans: spans3.filter(s => !s.solo).map(s => [+(s.s - start).toFixed(2), +(s.e - start).toFixed(2)]) },
    cues: [], track: null,
    card: cardBlock(brand, String(flag('topic')), Number(flag('life', 5.6))),
  };
  const CUES = String(flag('cues', 'auto'));
  if (CUES !== 'none' && words.length) {
    let cuesFile = CUES;
    if (CUES === 'auto') {
      cuesFile = path.join(dir, `${slug}.cues.json`);
      // --look card: the show card's inset maps the host's face and matte onto the canvas (without it placement
      // measures the wrong pixels); --pack: a proof pack's real screenshots, placed beside the head, behind the host
      const cueArgs = [path.join(SELF, 'context-cues.mjs'), '--words', wordsPath, '--base', basePath, '--out', cuesFile, '--look', 'card', ...CLIENT_ARGS];
      if (flag('cue-urls')) cueArgs.push('--urls', String(flag('cue-urls')));
      if (flag('pack')) cueArgs.push('--pack', path.resolve(String(flag('pack'))));
      try { execFileSync(process.execPath, cueArgs, { stdio: ['ignore', 'ignore', 'inherit'] }); }
      catch (e) { process.stderr.write(`callouts skipped (${String(e.message).split('\n')[0].slice(0, 120)})\n`); cuesFile = null; }
    }
    if (cuesFile && fs.existsSync(cuesFile)) { const c = JSON.parse(fs.readFileSync(cuesFile, 'utf8')); plan.cues = Array.isArray(c) ? c : (c.cues || []); if (c.track && fs.existsSync(c.track)) plan.track = c.track; if (c.matte && fs.existsSync(c.matte)) plan.matte = c.matte; }
  }
  const editPath = path.join(dir, `${slug}.edit.json`);
  fs.writeFileSync(editPath, JSON.stringify(plan, null, 1));
  process.stderr.write(`rendering with the studio renderer (${plan.cues.filter(c => c.render !== false).length} callout(s), ${plan.captions.seamSpans.length} split span(s))...\n`);
  execFileSync(process.execPath, [path.join(PLUGIN_ROOT, 'modules', 'studio', 'render.mjs'), editPath, '--out', outPath, ...CLIENT_ARGS], { stdio: ['ignore', 'ignore', 'inherit'] });
  await fsp.rm(tmp, { recursive: true, force: true });
  console.log(outPath);
  process.exit(0);
}

// ---- karaoke captions: Whisper word-timestamps on the composed clip audio ----
// (same audio we mux -> exact sync). Rendered to one transparent alpha overlay,
// positioned at the seam during split and lower-third during solo.
let capMov = null;
if (!flag('no-captions')) {
  try {
    process.stderr.write('transcribing for captions...\n');
    const wf = path.join(tmp, 'words.json');
    fs.writeFileSync(wf, sh(process.execPath, [path.join(SCRIPTS, 'transcribe-words.mjs'), audio]));
    const lf = path.join(tmp, 'layout.json');
    fs.writeFileSync(lf, JSON.stringify(spans3.map(s => ({ split: !s.solo, s: s.s - start, e: s.e - start }))));
    capMov = path.join(tmp, 'caps.mov');
    const capArgs = [path.join(SELF, 'caption-video.mjs'), '--words', wf, '--layout', lf, '--dur', String(dur), '--out', capMov, ...CLIENT_ARGS];
    if (flag('caption-size')) capArgs.push('--size', String(flag('caption-size')));   // --caption-size <px> (84 reads well on the show card clips)
    if (flag('caption-words')) capArgs.push('--max-words', String(flag('caption-words')));   // --caption-words <n> words per group (3 at 84px so a group stays on one line)
    sh(process.execPath, capArgs);
  } catch (e) { process.stderr.write(`captions failed (${e.message.slice(0, 120)}); rendering without\n`); capMov = null; }
}

// ---- final: overlay caption track on body + composed audio ----
if (!outPath) { const d = path.join(cacheDir(CLIENT), 'clips'); fs.mkdirSync(d, { recursive: true }); outPath = path.join(d, `compose_${Math.floor(start)}.mp4`); }
const finalArgs = ['-y', '-loglevel', 'error', '-i', bodyVid, '-i', audio];
if (capMov) {
  finalArgs.push('-i', capMov, '-filter_complex', '[0:v][2:v]overlay=0:0[outv]', '-map', '[outv]');
} else {
  finalArgs.push('-map', '0:v');
}
finalArgs.push('-map', '1:a', '-c:v', 'libx264', '-profile:v', 'high', '-crf', '19', '-preset', 'medium',
  '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-r', String(FPS), '-movflags', '+faststart', outPath);
await execFileP(FFMPEG, finalArgs, { maxBuffer: 1 << 26 });
await fsp.rm(tmp, { recursive: true, force: true });
console.log(outPath);
