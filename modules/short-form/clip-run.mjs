#!/usr/bin/env node
/**
 * clip-run.mjs — the /clip engine: any video of the speaker in, a finished clip out (nothing posted).
 *
 *   source -> local copy -> word timing (transcribe-words) -> the tight pass (tight-edl.mjs: ums, pauses, stutters)
 *   -> coaching-clip.mjs --engine remotion (cut, face crop when 16:9, master) -> context-cues.mjs (what the speaker
 *   references + where they point) -> the studio render -> checks (filler check, frame sheet, proof card layers)
 *   -> a 720x1280 preview -> <slug>.meta.json beside the clip.
 *
 * Usage:
 *   node clip-run.mjs --src <file | https://... | vimeo:<id> | riverside:<id> | drive:<fileId>> --hook "<hook with *accent*>"
 *        (--from <mm:ss> --to <mm:ss> | --cuts "START+DUR,START+DUR") [--client <slug>] [--slug <id>] [--out-dir <dir>]
 *        [--takes <dir>] [--look fullframe|bars|bars169|coaching] [--cues auto|none|<file>] [--cue-urls <json>] [--pack <pack.json>]
 *        [--style <file>] [--shift 0|max] [--no-tighten] [--probe-only] [--engine remotion|legacy] [--face-zoom F]
 *        [--face-hint x,y] [--grade event|none|<file>]
 *   --probe-only   stop after the word timing (writes <slug>.words.json / .txt so the moment can be picked)
 *   --face-zoom F  punch in on wide stage footage (a 4K event camera): the crop is F face heights tall (4 = head and
 *                  hands, 5 when the speaker is tiny in frame) and FOLLOWS the face: sampled 4 times a second inside
 *                  every window, the crop pans with it (coaching-clip --face-follow, on with --face-zoom)
 *   --face-hint x,y the speaker's position in source pixels when someone else shares the frame (a bigger face beside
 *                  them on stage): read it off one frame, the tracker locks to that face
 *   --takes <dir>  every video in the folder is a take of the same piece: the best take of each sentence wins
 *   --style <file> a style note from a reference reel: {calloutDensity, captionsPerGroup, hookHoldS}
 *   --grade        event = the measured grade for washed out stage footage; a file = your own ffmpeg filter chain;
 *                  none = untouched. Default: brand.yaml clips.grade, else none
 *   drive:<id>     needs the Google Workspace CLI (gws) signed in on this computer; it only downloads
 * After the render: any proof card gets modules/cutout/layer-check.py (the speaker on top, from the pixels) and a red tint matte
 * proof; a window where the face is gone for over a second (a cut to slides alone) is reported as SLIDE ONLY, so it
 * can be covered with other b roll.
 * Default out dir: <cache>/<client>/clips/<today>/. Prints the finished paths; the summary goes to stderr.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PLUGIN_ROOT, cacheDir, tool, pythonBin, wantsHelp, clientSlug, loadProject, projectGet } from '../../lib/env.mjs';
import { durationProblem, CLIP_AIM, CLIP_CEILING } from '../../scripts/clip-rules.mjs';

const SELF = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS = path.join(PLUGIN_ROOT, 'scripts');
const FFMPEG = tool('ffmpeg'), FFPROBE = tool('ffprobe');
const VENV_PY = pythonBin();
export const USAGE = 'usage: clip-run.mjs --src <file|https://...|vimeo:<id>|riverside:<id>|drive:<fileId>> [--hook "<hook with *accent*>"] [--from mm:ss --to mm:ss | --cuts "START+DUR,..."] [--client <slug>] [--slug <id>] [--out-dir <dir>] [--takes <dir>] [--look fullframe|bars|bars169|coaching] [--cues auto|none|<file>] [--cue-urls <json>] [--pack <pack.json>] [--style <file>] [--shift 0|max] [--no-tighten] [--probe-only] [--engine remotion|legacy] [--face-zoom F] [--face-hint x,y] [--grade event|none|<file>]';
if (wantsHelp()) { console.log(USAGE); process.exit(0); }
const CLIENT = clientSlug();
const CLIENT_ARGS = CLIENT ? ['--client', CLIENT] : [];
const project = CLIENT ? await loadProject(CLIENT) : null;
const CACHE = cacheDir(CLIENT);
const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.findIndex((x) => x === `--${n}` || x.startsWith(`--${n}=`)); if (i < 0) return d; const a = argv[i]; return a.includes('=') ? a.slice(n.length + 3) : (argv[i + 1] != null && !argv[i + 1].startsWith('--') ? argv[i + 1] : true); };
const has = (n) => argv.some((x) => x === `--${n}` || x.startsWith(`--${n}=`));
const log = (m) => process.stderr.write(`[clip] ${m}\n`);
const die = (m) => { console.error(`error: ${m}`); process.exit(1); };
const toSec = (t) => { if (t == null) return null; const s = String(t); return s.includes(':') ? s.split(':').map(Number).reduce((a, p) => a * 60 + p, 0) : Number(s); };
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'inherit'], ...opts }).trim();
const probe = (file, what) => sh(FFPROBE, ['-v', 'error', ...(what === 'duration' ? ['-show_entries', 'format=duration'] : ['-select_streams', 'v:0', '-show_entries', 'stream=width,height']), '-of', 'csv=p=0', file]);

const src = flag('src'), takesDir = flag('takes');
if (!src && !takesDir) die(`need --src <source> (or --takes <dir>)\n${USAGE}`);
const today = new Date().toISOString().slice(0, 10);
const outDir = path.resolve(String(flag('out-dir', path.join(CACHE, 'clips', today))));
fs.mkdirSync(outDir, { recursive: true });
const batch = /\d{4}-\d{2}-\d{2}$/.test(path.basename(outDir)) ? path.basename(outDir) : today;
const hook = String(flag('hook', ''));
const slug = String(flag('slug', (() => { const b = path.basename(String(takesDir || src)).replace(/\.[^.]+$/, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase().replace(/^-|-$/g, ''); return `c-${b || 'clip'}`; })()));
const style = flag('style') ? JSON.parse(fs.readFileSync(String(flag('style')), 'utf8')) : {};
const probeDir = path.join(outDir, 'probes'); fs.mkdirSync(probeDir, { recursive: true });

// ---- 1. a local source ----
function localSource(s) {
  if (fs.existsSync(s)) return path.resolve(s);
  const localDir = path.join(CACHE, 'clip-sources'); fs.mkdirSync(localDir, { recursive: true });
  const from = toSec(flag('from')), to = toSec(flag('to'));
  const target = path.join(localDir, `${slug}-source.mp4`);
  let url = null;
  if (/^vimeo:/.test(s)) url = sh(process.execPath, [path.join(SCRIPTS, 'vimeo.mjs'), 'signed-url', s.slice(6), '--quality=hd', ...CLIENT_ARGS]).split('\n').pop();
  else if (/^riverside:/.test(s)) url = sh(process.execPath, [path.join(SCRIPTS, 'riverside.mjs'), 'signed-url', s.slice(10), '--track', 'composed', ...CLIENT_ARGS]).split('\n').pop();
  else if (/^drive:/.test(s)) {
    log('downloading from Google Drive...');
    const r = spawnSync('gws', ['drive', 'files', 'download', '--params', JSON.stringify({ fileId: s.slice(6), alt: 'media' }), '-o', target], { stdio: ['ignore', 'pipe', 'inherit'] });
    if (r.status !== 0 || !fs.existsSync(target)) die('Drive download failed (gws drive files download)');
    return target;
  } else if (/^https?:\/\//.test(s)) url = s;
  else die(`cannot read source ${s}`);
  // a remote file: keep only the window (with 3 s of room) as a local copy, so the aligner seeks a small file
  const args = ['-y', '-loglevel', 'error'];
  if (from != null) args.push('-ss', String(Math.max(0, from - 3)));
  args.push('-i', url);
  if (from != null && to != null) args.push('-t', String(to - from + 6));
  args.push('-c', 'copy', '-movflags', '+faststart', target);
  log(`fetching the moment from ${s.split(':')[0]}...`);
  execFileSync(FFMPEG, args, { stdio: ['ignore', 'ignore', 'inherit'] });
  if (from != null) { fs.writeFileSync(target + '.offset', String(Math.max(0, from - 3))); }
  return target;
}

// ---- words for a file (media seconds, plus an offset when the local copy starts late) ----
function wordsFor(file, name, offset = 0) {
  const wav = path.join(probeDir, `${name}.wav`), raw = path.join(probeDir, `${name}.raw.json`), out = path.join(probeDir, `${name}.words.json`);
  if (fs.existsSync(out)) return JSON.parse(fs.readFileSync(out, 'utf8'));
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '16000', wav]);
  const j = JSON.parse(sh(process.execPath, [path.join(SCRIPTS, 'transcribe-words.mjs'), wav]));
  const w = (j.words || j).map((x) => ({ word: (x.word || x.text || '').trim(), start: +(x.start + offset).toFixed(2), end: +(x.end + offset).toFixed(2) }));
  fs.writeFileSync(raw, JSON.stringify(j)); fs.writeFileSync(out, JSON.stringify(w));
  fs.writeFileSync(out.replace('.json', '.txt'), w.map((x) => `${x.start.toFixed(2)} ${x.end.toFixed(2)} ${x.word}`).join('\n'));
  fs.rmSync(wav, { force: true });
  return w;
}

// ---- takes mode: the best take of each sentence ----
const FILLER = /^(um+|uh+|uhm|hmm+|mm+|ah+|er+|erm)[.,!?]*$/i;
function sentences(words) {
  const out = []; let cur = [];
  for (const w of words) { cur.push(w); if (/[.!?]$/.test(w.word) || cur.length >= 28) { out.push(cur); cur = []; } }
  if (cur.length) out.push(cur);
  return out.map((ws) => ({ words: ws, start: ws[0].start, end: ws[ws.length - 1].end, text: ws.map((w) => w.word).join(' '),
    key: ws.map((w) => w.word.toLowerCase().replace(/[^a-z0-9']/g, '')).filter((w) => w && !FILLER.test(w)),
    fillers: ws.filter((w) => FILLER.test(w.word)).length + ws.filter((w, i) => i && w.word.toLowerCase() === ws[i - 1].word.toLowerCase()).length }));
}
const dice = (a, b) => { if (!a.length || !b.length) return 0; const bg = (x) => new Set(x.slice(0, -1).map((w, i) => w + ' ' + x[i + 1])); const A = bg(a), B = bg(b); let n = 0; for (const x of A) if (B.has(x)) n++; return (2 * n) / (A.size + B.size || 1); };

let source, cuts = null, srcOffset = 0, takeReport = [];
if (takesDir) {
  const files = fs.readdirSync(String(takesDir)).filter((f) => /\.(mp4|mov|m4v|mkv)$/i.test(f)).sort().map((f) => path.join(String(takesDir), f));
  if (!files.length) die(`no videos in ${takesDir}`);
  log(`${files.length} take(s): ${files.map((f) => path.basename(f)).join(', ')}`);
  // one source file: the takes joined back to back (same camera, same settings), with each take's offset
  const takes = []; let off = 0;
  const list = path.join(probeDir, 'takes.txt'); const lines = [];
  for (const f of files) { const d = Number(probe(f, 'duration')); takes.push({ file: f, off, dur: d, words: wordsFor(f, `take-${path.basename(f).replace(/\.[^.]+$/, '')}`, off) }); lines.push(`file '${f.replace(/'/g, "'\\''")}'`); off += d; }
  fs.writeFileSync(list, lines.join('\n'));
  source = path.join(CACHE, 'clip-sources', `${slug}-takes.mp4`); fs.mkdirSync(path.dirname(source), { recursive: true });
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', source]);
  // the longest take sets the sentence order; every other take offers its version of each sentence
  const ref = takes.reduce((a, b) => (b.words.length > a.words.length ? b : a));
  const refS = sentences(ref.words);
  const others = takes.filter((t) => t !== ref).map((t) => ({ take: t, s: sentences(t.words), cursor: 0 }));
  cuts = [];
  for (const rs of refS) {
    const options = [{ take: ref, s: rs }];
    for (const o of others) {
      let best = null;
      for (let i = o.cursor; i < Math.min(o.s.length, o.cursor + 6); i++) { const d = dice(rs.key, o.s[i].key); if (d >= 0.5 && (!best || d > best.d)) best = { i, d }; }
      if (best) { options.push({ take: o.take, s: o.s[best.i] }); o.cursor = best.i + 1; }
    }
    // fewest fillers, then the tighter delivery (seconds per word), then the later take (speakers warm up)
    options.sort((a, b) => a.s.fillers - b.s.fillers || ((a.s.end - a.s.start) / a.s.words.length) - ((b.s.end - b.s.start) / b.s.words.length) || b.take.off - a.take.off);
    const win = options[0];
    cuts.push([+(win.s.start - 0.05).toFixed(3), +(win.s.end - win.s.start + 0.15).toFixed(3)]);
    takeReport.push(`${path.basename(win.take.file)}  ${win.s.fillers} filler(s)  "${win.s.text.slice(0, 70)}"${options.length > 1 ? `  (over ${options.length - 1} other take${options.length > 2 ? 's' : ''})` : ''}`);
  }
  log(`best take per line:\n  ${takeReport.join('\n  ')}`);
} else {
  source = localSource(String(src));
  if (fs.existsSync(source + '.offset')) srcOffset = Number(fs.readFileSync(source + '.offset', 'utf8'));
}

// ---- 2. word timing ----
const probeName = `${slug}-probe`;
const words = takesDir ? JSON.parse(fs.readFileSync(path.join(probeDir, `${probeName}.words.json`), 'utf8') || '[]') : wordsFor(source, probeName, srcOffset);
if (takesDir) { /* takes already carry words per take; the concat source needs them in concat time, which is what the offsets gave */ }
const allWords = takesDir ? (() => { const w = []; for (const f of fs.readdirSync(probeDir).filter((x) => x.startsWith('take-') && x.endsWith('.words.json')).sort()) w.push(...JSON.parse(fs.readFileSync(path.join(probeDir, f), 'utf8'))); w.sort((a, b) => a.start - b.start); fs.writeFileSync(path.join(probeDir, `${probeName}.words.json`), JSON.stringify(w)); return w; })() : words;
log(`${allWords.length} words timed (${probeDir}/${probeName}.words.txt)`);
if (has('probe-only')) { console.log(path.join(probeDir, `${probeName}.words.json`)); process.exit(0); }

// ---- 3. the cut windows ----
if (!cuts) {
  if (flag('cuts')) cuts = String(flag('cuts')).split(',').map((c) => { const [a, d] = c.trim().split('+').map(Number); if (!(a >= 0) || !(d > 0)) die(`bad --cuts part "${c}" (START+DUR in media seconds)`); return [a, d]; });
  else if (flag('from') != null && flag('to') != null) { const a = toSec(flag('from')), b = toSec(flag('to')); cuts = [[a, +(b - a).toFixed(3)]]; }
  else { const first = allWords[0], last = allWords[allWords.length - 1]; cuts = [[Math.max(0, first.start - 0.2), +(last.end - first.start + 0.5).toFixed(3)]]; log('no window given: using the whole file'); }
}
// the local copy of a remote file starts at srcOffset; the words are in media seconds, so the cuts are too.
// tight-edl reads the source at media seconds: give it a source whose time base matches (seek with -ss offset)
let cutSource = source;
// setsar=1 on both inputs: copies with no SAR make concat refuse the pad (SAR 0:1 vs 9:16)
if (srcOffset > 0) {
  cutSource = source.replace(/\.mp4$/, '-mediatime.mp4');
  if (!fs.existsSync(cutSource)) execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=black:s=16x16:r=30:d=${srcOffset}`, '-f', 'lavfi', '-i', `anullsrc=r=48000:cl=stereo:d=${srcOffset}`, '-i', source, '-filter_complex', `[0:v]scale=${probe(source, 'dims').replace(',', ':')},setsar=1[pad];[2:v]setsar=1[sv];[pad][1:a][sv][2:a]concat=n=2:v=1:a=1[v][a]`, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'aac', cutSource]);
}
if (!hook) log('no --hook given: the clip renders without one (add --hook "<the speaker\'s words with the *aha*>")');
const dims = probe(cutSource, 'dims').split(',').map(Number);
const vertical = dims[1] > dims[0];
// 16:9 (a video call) = the black bar look by default (the 4:3 crop between black bars, the hook in caps on top, at
// most 6 words); --look bars169 keeps the whole frame, --look coaching is the face crop
const look = String(flag('look', vertical ? projectGet(project, 'clips.frame_vertical', 'fullframe') : projectGet(project, 'clips.frame_16x9', 'bars'))).replace(/^full$/, 'fullframe');
if (!['fullframe', 'bars', 'bars169', 'coaching'].includes(look)) { console.error(`--look must be fullframe, bars, bars169 or coaching, not "${look}"`); process.exit(1); }
log(`source ${dims[0]}x${dims[1]} -> ${look} look, ${cuts.length} window(s), ${cuts.reduce((s, c) => s + c[1], 0).toFixed(1)}s before the tight pass`);

// ---- 4. the plan, the tight pass, the render ----
const plan = { [slug]: {
  probe: probeName, src: cutSource, hook: hook || ' ', cuts,
  ...(look === 'fullframe' ? { frame: 'full', captionSize: 72, captionWords: style.captionsPerGroup || 3, hookPos: 'center', hookBg: 'gradient', hookHold: style.hookHoldS ?? 4, shift: flag('shift', 'max') }
    : look === 'bars' || look === 'bars169' ? { frame: look, captionSize: 48, captionWords: style.captionsPerGroup || 4 }
    : { captionWords: style.captionsPerGroup || 4 }),
  ...(has('no-tighten') ? { noTighten: true } : {}),
  // --face-zoom F: punch in on wide stage footage; the crop becomes F face heights tall and re centers on the face at every cut
  ...(flag('face-zoom') ? { faceZoom: Number(flag('face-zoom')) } : {}),
  // --face-hint x,y: the speaker's position in source pixels when someone else shares the frame (pick it once from a frame)
  ...(flag('face-hint') ? { faceHint: String(flag('face-hint')) } : {}),
  engine: String(flag('engine', 'remotion')),
  cues: String(flag('cues', style.calloutDensity === 'none' ? 'none' : 'auto')),
  ...(flag('pack') ? { pack: path.resolve(String(flag('pack'))) } : {}),
  ...(() => {
    // --grade, else brand.yaml clips.grade (event, none, or a filter chain file relative to the project folder)
    let g = String(flag('grade', projectGet(project, 'clips.grade', 'none')));
    if (g !== 'none' && g !== 'event' && project && !path.isAbsolute(g) && fs.existsSync(path.join(project.dir, g))) g = path.join(project.dir, g);
    return g !== 'none' ? { grade: g } : {};
  })(),
  ...(flag('cue-urls') ? { cueUrls: fs.existsSync(String(flag('cue-urls'))) ? JSON.parse(fs.readFileSync(String(flag('cue-urls')), 'utf8')) : JSON.parse(String(flag('cue-urls'))) } : {}),
} };
const planFile = path.join(outDir, `${slug}.plan.json`); fs.writeFileSync(planFile, JSON.stringify(plan, null, 1));
const renderSh = path.join(outDir, `${slug}.render.sh`);
log('tight pass (ums, pauses, stutters)...');
const tightOut = sh(process.execPath, [path.join(SCRIPTS, 'tight-edl.mjs'), planFile, probeDir, outDir, renderSh, '--engine', 'align', '--py', VENV_PY, ...CLIENT_ARGS]);
log(tightOut);
log('cutting, tracking, callouts, rendering...');
const r = spawnSync('bash', [renderSh], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', maxBuffer: 1 << 26 });
const clip = path.join(outDir, `${slug}.mp4`);
if (!fs.existsSync(clip)) die(`render failed; see ${renderSh}`);

// ---- 5. checks ----
const duration = Number(probe(clip, 'duration'));
const sheet = path.join(outDir, `${slug}-sheet.png`);
{
  const frames = [];
  [0, 0.3, 0.6, 0.997].forEach((pct, i) => { const f = path.join(outDir, `${slug}-f${i}.png`); execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-ss', String(+(duration * pct).toFixed(3)), '-i', clip, '-frames:v', '1', '-vf', 'scale=270:480', f]); frames.push(f); });
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-framerate', '1', '-i', path.join(outDir, `${slug}-f%d.png`), '-vf', 'tile=4x1:padding=6:margin=6:color=0x111111', '-frames:v', '1', sheet]);
  frames.forEach((f) => fs.rmSync(f, { force: true }));
}
const preview = path.join(outDir, `${slug}-preview.mp4`);
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', clip, '-vf', 'scale=720:1280', '-c:v', 'libx264', '-crf', '23', '-preset', 'fast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', preview]);
const fillers = (() => { try { return JSON.parse(fs.readFileSync(path.join(outDir, `${slug}.fillers.after.json`), 'utf8')).stats; } catch { return null; } })();
const edl = (() => { try { return JSON.parse(fs.readFileSync(path.join(outDir, `${slug}.tight.edl.json`), 'utf8')); } catch { return null; } })();
const cuesInfo = (() => { try { return JSON.parse(fs.readFileSync(path.join(outDir, `${slug}.cues.json`), 'utf8')).cues; } catch { return []; } })();
// ---- 5b. proof cards: the speaker on top, proven from the pixels, plus the red tint proof of the cutout ----
const PY = VENV_PY;
const editFile = path.join(outDir, `${slug}.edit.json`), baseFile = path.join(outDir, `${slug}.base.mp4`);
let layer = null;
// the two checks live in the cutout module (modules/cutout/layer-check.py, matte-proof.py)
const CUTOUT = path.join(SELF, '..', 'cutout');
if (cuesInfo.some((c) => c.render && c.kind === 'proof') && !fs.existsSync(path.join(CUTOUT, 'layer-check.py'))) log('layer check skipped: modules/cutout is not installed');
else if (cuesInfo.some((c) => c.render && c.kind === 'proof')) {
  const lr = spawnSync(PY, [path.join(CUTOUT, 'layer-check.py'), clip, editFile], { encoding: 'utf8' });
  layer = { ok: lr.status === 0, report: String(lr.stdout || '').trim() };
  log(`layer check: ${layer.ok ? 'the speaker is on top of every card' : 'FAILED, ship the plain version'}\n${layer.report}`);
  const shown = cuesInfo.filter((c) => c.render && c.kind === 'proof').map((c) => String(+((c.t0 + c.t1) / 2).toFixed(2)));
  try { sh(PY, [path.join(CUTOUT, 'matte-proof.py'), baseFile, baseFile.replace(/\.mp4$/, '.alpha.mp4'), path.join(outDir, `${slug}-matte-proof.png`), ...shown]); } catch { /* optional */ }
  if (fs.existsSync(path.join(SELF, 'card-mock.py'))) { try { sh(PY, [path.join(SELF, 'card-mock.py'), editFile, '--out-dir', outDir]); } catch { /* optional */ } }
}
// ---- 5c. a cut to slides alone (the face gone for over a second) is not a clip moment ----
let slideOnly = [];
try {
  const trackFile = baseFile.replace(/\.mp4$/, '.track.json');
  if (!fs.existsSync(trackFile)) sh(PY, [path.join(SELF, 'pointing.py'), '--video', baseFile, '--out', trackFile]);
  const tr = JSON.parse(fs.readFileSync(trackFile, 'utf8'));
  let start = null;
  for (const f of [...tr.frames, { t: duration + 1, face: [0, 0, 1, 1] }]) {
    if (!f.face && start == null) start = f.t;
    else if (f.face && start != null) { if (f.t - start > 1) slideOnly.push([+start.toFixed(1), +f.t.toFixed(1)]); start = null; }
  }
  if (slideOnly.length) log(`SLIDE ONLY: the face is gone at ${slideOnly.map(([a, b]) => `${a}-${b}s`).join(', ')}; recut around it or cover it with other b roll`);
} catch (e) { log(`slide check skipped (${String(e.message).split('\n')[0].slice(0, 80)})`); }

// ---- 6. the record beside the clip (<slug>.meta.json: what it is, where it came from, how it was cut) ----
try {
  const meta = { asset: `${slug}.mp4`, hook, lane: 'clip', sourceKind: /^vimeo:/.test(String(src)) ? 'coaching' : /^riverside:/.test(String(src)) ? 'podcast' : 'footage', sourceId: String(src || takesDir), source: { label: `clip ${today}: ${path.basename(String(src || takesDir))}` }, duration: +duration.toFixed(1), edit: path.join(outDir, `${slug}.edit.json`), base: path.join(outDir, `${slug}.base.mp4`), windows: cuts.map(([s, d]) => ({ start: s, end: +(s + d).toFixed(3) })), ...(takeReport.length ? { takes: takeReport } : {}), ...(style.note ? { styleNote: style.note } : {}) };
  fs.writeFileSync(path.join(outDir, `${slug}.meta.json`), JSON.stringify({ batch, slug, client: CLIENT || null, created: new Date().toISOString(), ...meta }, null, 1));
} catch (e) { log(`meta not written (${String(e.message).split('\n')[0].slice(0, 100)})`); }

log(`done: ${duration.toFixed(1)}s${edl ? `, ${edl.fillers?.cut ?? 0} filler(s) cut, ${edl.gapsCut} pause(s) cut, ${edl.removedPhrases} text cut(s)` : ''}${fillers ? `, ${fillers.cut + fillers.flagged} left after render` : ''}, ${cuesInfo.filter((c) => c.render).length} callout(s) shown of ${cuesInfo.length} found`);
{
  // the client's own aim and ceiling when brand.yaml sets them (clips.target_seconds, clips.max_seconds)
  const aim = projectGet(project, 'clips.target_seconds', CLIP_AIM), ceiling = Number(projectGet(project, 'clips.max_seconds', CLIP_CEILING));
  const why = durationProblem(duration, {}, { aim: Array.isArray(aim) && aim.length === 2 ? aim.map(Number) : CLIP_AIM, ceiling });
  if (why) log(`WARNING: ${why}`);
}
console.log([clip, preview, sheet, path.join(outDir, `${slug}.edit.json`)].filter(Boolean).join('\n'));
