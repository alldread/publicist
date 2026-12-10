#!/usr/bin/env node
/**
 * render.mjs: render a clip or a 16:9 video from an edit plan with the studio (Remotion).
 *
 * The cut chain (coaching-clip.mjs, tight-edl.mjs, podcast-compose.mjs, the long form pipeline) makes the footage and
 * the plan; this draws the hook, the karaoke captions, the callouts and the stage over it at the clip's full frame rate.
 * It renders on THIS computer by default. With --gpu it sends the bundle to the optional GPU box (lib/gpu.mjs) and
 * renders there with render-box.mjs; when the box cannot be reached it falls back to this computer.
 *
 * Usage:
 *   node render.mjs <slug>.edit.json --out <clip.mp4> [--client <slug>] [--preview] [--master] [--debug] [--no-sfx]
 *        [--still <sec> --out <frame.png>] [--frames 0,60,120 --out <dir>] [--composition Reel|Long|LongVert]
 *        [--concurrency N] [--no-hw] [--gpu] [--studio] [--verbose]
 *   node render.mjs --props <props.json> --composition Animatic|ThumbWall|YTGraphic|YTKit|GuestClip --out <file.mp4>
 *   --client    loads brand.yaml: brand.colors and brand.fonts theme every layer; show_card fills the card look's
 *               label, handle and logo; brand.colors.never is checked against the theme
 *   --preview   two thirds size (720x1280 for a reel), for a quick look; --master runs scripts/clip-master.mjs after
 *   --debug     draws the tracker's view (face box, fingertip, status line) on the render
 *   --studio    stage the plan as jobs/last.json in the cache's public folder only, print how to open Remotion Studio, exit
 *   --gpu       render on the GPU box (GPU_HOST, GPU_WORKDIR); falls back to this computer when it is not reachable
 *
 * Plan shape: src/plan-core.js (normalizePlan / validatePlan, normalizeLong / validateLongPlan). Paths in the plan
 * may be absolute or relative to the plan's folder; they are copied into the cache's public/jobs/<slug>/ so Remotion can
 * serve them (nothing is written inside the repo).
 * The full contract is in docs/studio.md.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PLUGIN_ROOT, cacheDir, tool, wantsHelp, clientSlug, loadProject, projectGet, getKey } from '../../lib/env.mjs';
import { publicRoot } from './paths.mjs';

const STUDIO = path.dirname(fileURLToPath(import.meta.url));
const FFMPEG = tool('ffmpeg');
const FFPROBE = tool('ffprobe');

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.findIndex((x) => x === `--${n}` || x.startsWith(`--${n}=`)); if (i < 0) return d; const a = argv[i]; return a.includes('=') ? a.slice(n.length + 3) : (argv[i + 1] != null && !argv[i + 1].startsWith('--') ? argv[i + 1] : true); };
const has = (n) => argv.some((x) => x === `--${n}` || x.startsWith(`--${n}=`));
const die = (m) => { console.error(`error: ${m}`); process.exit(1); };
const log = (m) => process.stderr.write(`[studio] ${m}\n`);
const USAGE = 'usage: render.mjs <slug>.edit.json --out <clip.mp4> [--client <slug>] [--preview] [--master] [--still <sec>] [--frames a,b] [--composition Reel|Long|LongVert] [--gpu]\n       render.mjs --props <props.json> --composition Animatic|ThumbWall|YTGraphic|YTKit|GuestClip --out <file.mp4>';
if (wantsHelp(argv)) { console.log(USAGE); process.exit(0); }

const PLAN_COMPS = ['Reel', 'Long', 'LongVert'];
const PROP_COMPS = ['Animatic', 'ThumbWall', 'YTGraphic', 'YTKit', 'GuestClip'];
const propsFile = has('props') ? String(flag('props')) : null;
const planFile = propsFile || argv.find((a) => !a.startsWith('--') && a.endsWith('.json') && fs.existsSync(a));
if (!planFile || !fs.existsSync(planFile)) die(USAGE);

if (!fs.existsSync(path.join(STUDIO, 'node_modules', '@remotion', 'renderer'))) die(`the studio is not installed. Run: cd "${STUDIO}" && npm install`);
const { normalizePlan, validatePlan, renderableCues, lintPalette, normalizeLong, validateLongPlan } = await import(pathToFileURL(path.join(STUDIO, 'src', 'plan-core.js')).href);
const { COLORS, applyBrand } = await import(pathToFileURL(path.join(STUDIO, 'src', 'theme.js')).href);

// ---- the brand ----
const slugArg = clientSlug(argv);
const project = slugArg ? await loadProject(slugArg) : null;
const pget = (k, d) => (project ? projectGet(project, k, d) : d);
const brandColors = pget('brand.colors', {}) || {};
const brand = project ? { colors: brandColors, fonts: pget('brand.fonts', {}) || {} } : null;
const never = Array.isArray(brandColors.never) ? brandColors.never.map(String) : [];
const fromProject = (p) => (p && project && !path.isAbsolute(p) ? path.join(project.dir, p) : p);

// ---- the plan (or the props) ----
const raw = JSON.parse(fs.readFileSync(planFile, 'utf8'));
const planDir = path.dirname(path.resolve(planFile));
const compId = String(flag('composition', propsFile ? '' : (raw.format === 'long' ? 'Long' : 'Reel')));
if (propsFile && !PROP_COMPS.includes(compId)) die(`--props needs --composition ${PROP_COMPS.join('|')}`);
if (!propsFile && !PLAN_COMPS.includes(compId)) die(`--composition is ${PLAN_COMPS.join(', ')} for a plan (use --props for ${PROP_COMPS.join(', ')})`);
const isLong = compId === 'Long' || compId === 'LongVert';
// nothing binary lives in the repo: the sounds (make-sfx.mjs), the fonts (fetch-fonts.mjs), the drop in kit art and
// every render's staged media sit in the cache's public folder, which is copied into the bundle at render time
const PUBLIC = publicRoot();
fs.mkdirSync(PUBLIC, { recursive: true });
// the client's own drop in art (<project>/kit/...: painted sets, a backdrop) joins the cache's kit folder
if (project && fs.existsSync(path.join(project.dir, 'kit'))) fs.cpSync(path.join(project.dir, 'kit'), path.join(PUBLIC, 'kit'), { recursive: true });
const isPublic = (p) => typeof p === 'string' && /^(jobs|fonts|kit|sfx)\//.test(p);
const abs = (p) => (!p || typeof p !== 'string' || isPublic(p) || path.isAbsolute(p) ? p : path.resolve(planDir, p));

let props;
let jobSlug;
if (propsFile) {
  // a non plan composition: its props pass through as written; the brand rides along; media paths are staged below
  jobSlug = String(raw.slug || path.basename(planFile).replace(/\.json$/i, '')).replace(/[^a-z0-9_-]+/gi, '-');
  props = { ...raw, ...(brand ? { brand: { ...brand, ...(raw.brand || {}) } } : {}) };
} else {
  raw.base = abs(raw.base);
  if (raw.matte) raw.matte = abs(raw.matte);
  for (const c of raw.cues || []) { if (c.src) c.src = abs(c.src); if (c.mast) c.mast = abs(c.mast); }
  if (raw.stage?.plate) raw.stage.plate = abs(raw.stage.plate);
  if (raw.stage?.set) raw.stage.set = abs(raw.stage.set);
  if (typeof raw.track === 'string') { const tp = abs(raw.track); raw.track = fs.existsSync(tp) ? JSON.parse(fs.readFileSync(tp, 'utf8')) : null; }
  if (!raw.duration && raw.base && fs.existsSync(raw.base)) raw.duration = probeDuration(raw.base);
  // the bars look centers the base at its own size: a plan without `video` gets it from the file
  if (raw.look === 'bars' && !raw.video && raw.base && fs.existsSync(raw.base)) {
    const [w, h] = execFileSync(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', raw.base], { encoding: 'utf8' }).trim().split(',').map(Number);
    if (w > 0 && h > 0) raw.video = { w, h };
  }
  // the card look: the plan's own card wins; brand.yaml's show_card fills what it leaves out
  if (project && (raw.look === 'card' || raw.card || isLong)) {
    const card = raw.card || {};
    raw.card = {
      ...card,
      label: card.label ?? (pget('show_card.label', '') || pget('sources.podcast.name', '') || ''),   // the same fallbacks as podcast-brand.mjs
      handle: card.handle ?? (pget('show_card.handle', '') || pget('handles.instagram', '') || ''),
      logo: card.logo ?? (pget('show_card.logo', null) ? fromProject(pget('show_card.logo')) : null),
    };
  }
  if (raw.card?.logo) raw.card.logo = abs(raw.card.logo);
  if (brand) raw.brand = { ...brand, ...(raw.brand || {}), colors: { ...brand.colors, ...(raw.brand?.colors || {}) }, fonts: { ...brand.fonts, ...(raw.brand?.fonts || {}) } };
  if (has('debug')) raw.debug = true;
  if (has('no-sfx')) raw.sfx = false;
  props = isLong ? normalizeLong(raw) : normalizePlan(raw);
  const errs = isLong ? validateLongPlan(props) : validatePlan(props);
  if (errs.length) die(`plan problems:\n  ${errs.join('\n  ')}`);
  jobSlug = props.slug;
}

// the theme after the brand is applied, checked against the colours the brand rules out
applyBrand(props.brand || brand || null);
const bad = lintPalette(COLORS, never);
if (bad.length) die(`the theme carries a colour brand.colors.never rules out: ${bad.join(', ')}`);

// ---- stage the assets where Remotion can serve them (public/jobs/<slug>/) ----
const jobsRoot = path.join(PUBLIC, 'jobs');
const jobDir = path.join(jobsRoot, jobSlug);
fs.rmSync(jobDir, { recursive: true, force: true });
fs.mkdirSync(jobDir, { recursive: true });
// staged copies of footage add up: keep this job and the three most recent others
for (const j of fs.readdirSync(jobsRoot).filter((d) => d !== jobSlug && fs.statSync(path.join(jobsRoot, d)).isDirectory())
  .map((d) => ({ d, m: fs.statSync(path.join(jobsRoot, d)).mtimeMs })).sort((a, b) => b.m - a.m).slice(3)) fs.rmSync(path.join(jobsRoot, j.d), { recursive: true, force: true });
function stage(file, name) {
  if (!file || typeof file !== 'string') return file;
  if (isPublic(file)) return file;   // already a public path
  if (/^https?:\/\//.test(file)) return file;
  if (!fs.existsSync(file)) die(`asset not found: ${file}`);
  fs.copyFileSync(path.resolve(file), path.join(jobDir, name));   // a real copy: the bundler and the static server both skip symlinks
  return `jobs/${jobSlug}/${name}`;
}
const ext = (f, d) => path.extname(String(f || '')) || d;
if (propsFile) {
  // the prop compositions carry media anywhere (audio, cover, base.src, sketch poses, cue pictures, thumbs): every
  // string that names a real file (absolute, or relative to the props file) is staged; a thumbDir folder is copied whole
  let n = 0;
  const MEDIA = /\.(mp4|mov|webm|m4a|mp3|wav|aac|png|jpe?g|webp|gif|svg)$/i;
  const walk = (v, key) => {
    if (typeof v === 'string') {
      if (key === 'thumbDir' && path.isAbsolute(v) && fs.existsSync(v) && fs.statSync(v).isDirectory()) { fs.cpSync(v, path.join(jobDir, 'thumbs'), { recursive: true }); return `jobs/${jobSlug}/thumbs`; }
      if (!MEDIA.test(v) || isPublic(v) || /^(https?:|data:)/.test(v)) return v;
      const f = abs(v);
      return fs.existsSync(f) && fs.statSync(f).isFile() ? stage(f, `m${n++}-${path.basename(f).replace(/[^a-z0-9._-]+/gi, '-')}`) : v;
    }
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'brand' ? x : walk(x, k)]));
    return v;
  };
  props = walk(props);
} else {
  const plan = props;
  plan.base = stage(plan.base, `base${ext(plan.base, '.mp4')}`);
  plan.cues = plan.cues.map((c, i) => ({ ...c, src: c.src ? stage(c.src, `${c.id || 'cue' + i}${ext(c.src, '.png')}`) : c.src, ...(c.mast ? { mast: fs.existsSync(c.mast) ? stage(c.mast, `${c.id || 'cue' + i}-mast${ext(c.mast, '.png')}`) : undefined } : {}) }));
  if (plan.stage?.plate) plan.stage.plate = stage(plan.stage.plate, `plate${ext(plan.stage.plate, '.png')}`);
  // a preset's painted set (kit/stage/<name>.jpg) is a drop in: when it is not there, the set is drawn in code
  if (plan.stage?.set && isPublic(plan.stage.set) && !fs.existsSync(path.join(PUBLIC, plan.stage.set))) {
    plan.stage.drawn = path.basename(plan.stage.set).replace(/\.[^.]+$/, '');
    plan.stage.set = null;
  } else if (plan.stage?.set) plan.stage.set = stage(plan.stage.set, `set${ext(plan.stage.set, '.png')}`);
  if (plan.card?.logo) plan.card.logo = stage(plan.card.logo, `card-logo${ext(plan.card.logo, '.png')}`);
  // LongVert: the logos its graphics name ({name: path}); a missing file is left out (the name falls back to kit/logos)
  if (plan.clip?.logos && typeof plan.clip.logos === 'object') {
    plan.clip.logos = Object.fromEntries(Object.entries(plan.clip.logos).map(([n, f]) => [n, abs(f)]).filter(([, f]) => isPublic(f) || fs.existsSync(f))
      .map(([n, f]) => [n, stage(f, `logo-${String(n).replace(/[^a-z0-9_-]+/gi, '-')}${ext(f, '.png')}`)]));
  }
  if (plan.matte) plan.matte = stage(plan.matte, 'matte.webm');
  // a beat item's own picture (the speaker's slide) goes with the bundle
  // a slide used twice is copied once
  const slideOf = new Map();
  const slide = (src, name) => { const f = abs(src); if (!slideOf.has(f)) slideOf.set(f, stage(f, name)); return slideOf.get(f); };
  if (Array.isArray(plan.beats)) plan.beats = plan.beats.map((b, i) => ({ ...b, items: (b.items || []).map((it, k) => (it.src ? { ...it, src: slide(it.src, `item-${i}-${k}${ext(it.src, '.png')}`) } : it)) }));
}
fs.writeFileSync(path.join(jobDir, 'plan.json'), JSON.stringify(props, null, 1));
if (!propsFile) fs.writeFileSync(path.join(jobsRoot, 'last.json'), JSON.stringify(props, null, 1));
const liveCues = propsFile ? [] : renderableCues(props);
if (propsFile) log(`${compId} ${jobSlug}`);
else log(`${compId} ${jobSlug}: ${props.look} look, ${props.duration.toFixed(1)}s, ${props.words.length} words, ${liveCues.length} of ${props.cues.length} cues render${props.track ? `, track ${props.track.frames.length} frames` : ''}${props.matte ? ', matte' : ''}${props.stage?.drawn ? `, drawn set ${props.stage.drawn}` : ''}`);
// the sound effects are drawn by make-sfx.mjs (none ship with the repo): the first render makes them
if (!fs.existsSync(path.join(PUBLIC, 'sfx', 'stage', 'whoosh.wav'))) execFileSync(process.execPath, [path.join(STUDIO, 'make-sfx.mjs')], { stdio: ['ignore', 'ignore', 'inherit'] });
if (has('studio')) {
  console.log(path.join(jobsRoot, 'last.json'));
  log(`open it with: cd "${STUDIO}" && npx remotion studio src/index.ts --public-dir "${PUBLIC}"`);
  process.exit(0);
}

// ---- bundle once per source version (cached under the cache folder) ----
const { bundle } = await import(pathToFileURL(path.join(STUDIO, 'node_modules', '@remotion', 'bundler', 'dist', 'index.js')).href);
const { renderMedia, renderStill, selectComposition, renderFrames } = await import(pathToFileURL(path.join(STUDIO, 'node_modules', '@remotion', 'renderer', 'dist', 'index.js')).href);

function srcHash() {
  const h = crypto.createHash('sha1');
  const walk = (d) => { for (const f of fs.readdirSync(d).sort()) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else h.update(f + fs.readFileSync(p)); } };
  walk(path.join(STUDIO, 'src'));
  h.update(fs.readFileSync(path.join(STUDIO, 'package.json')));
  return h.digest('hex').slice(0, 12);
}
const bundleRoot = path.join(cacheDir(null), 'studio');
fs.mkdirSync(bundleRoot, { recursive: true });
const bundleDir = path.join(bundleRoot, `bundle-${srcHash()}`);
let serveUrl = bundleDir;
if (!fs.existsSync(path.join(bundleDir, 'index.html'))) {
  for (const old of fs.readdirSync(bundleRoot).filter((f) => f.startsWith('bundle-'))) fs.rmSync(path.join(bundleRoot, old), { recursive: true, force: true });
  log('bundling the studio (first run for this source version)...');
  // the bundle carries public/ minus the jobs; this job's files are copied in below
  const empty = path.join(bundleRoot, 'empty-public');
  fs.mkdirSync(empty, { recursive: true });
  serveUrl = await bundle({ entryPoint: path.join(STUDIO, 'src', 'index.ts'), publicDir: empty, outDir: bundleDir, onProgress: () => {}, ignoreRegisterRootWarning: true });
}
{
  // the shared assets (sounds, fonts, kit art) and this job's files go into the bundle's own public folder
  for (const d of ['sfx', 'fonts', 'kit']) if (fs.existsSync(path.join(PUBLIC, d))) fs.cpSync(path.join(PUBLIC, d), path.join(bundleDir, 'public', d), { recursive: true });
  const pubJobs = path.join(bundleDir, 'public', 'jobs');
  fs.mkdirSync(pubJobs, { recursive: true });
  fs.rmSync(path.join(pubJobs, jobSlug), { recursive: true, force: true });
  fs.cpSync(jobDir, path.join(pubJobs, jobSlug), { recursive: true });
  if (fs.existsSync(path.join(jobsRoot, 'last.json'))) fs.copyFileSync(path.join(jobsRoot, 'last.json'), path.join(pubJobs, 'last.json'));
  const others = fs.readdirSync(pubJobs).filter((d) => d !== jobSlug && fs.statSync(path.join(pubJobs, d)).isDirectory())
    .map((d) => ({ d, m: fs.statSync(path.join(pubJobs, d)).mtimeMs })).sort((a, b) => b.m - a.m);
  for (const j of others.slice(2)) fs.rmSync(path.join(pubJobs, j.d), { recursive: true, force: true });
}

// a Chrome headless shell Playwright already installed saves Remotion a download; STUDIO_CHROME names one by hand
function playwrightChrome() {
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright'),
    path.join(os.homedir(), '.cache', 'ms-playwright'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'ms-playwright'),
  ].filter(Boolean);
  const names = ['chrome-headless-shell-mac-arm64/chrome-headless-shell', 'chrome-headless-shell-mac-x64/chrome-headless-shell', 'chrome-linux/headless_shell', 'chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-headless-shell-win64/chrome-headless-shell.exe', 'chrome-win/headless_shell.exe'];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    for (const d of fs.readdirSync(root).filter((x) => x.startsWith('chromium_headless_shell-')).sort().reverse()) {
      for (const n of names) { const p = path.join(root, d, n); if (fs.existsSync(p)) return p; }
    }
  }
  return null;
}

const preview = has('preview');
const outArg = flag('out');
const verbose = has('verbose');
const concurrency = Number(flag('concurrency', 0)) || undefined;
const scale = preview ? 2 / 3 : 1;
const fps = props.fps || 30;
let browserExecutable = getKey('STUDIO_CHROME') || playwrightChrome() || undefined;
const inputProps = props;

async function pick() {
  try { return await selectComposition({ serveUrl, id: compId, inputProps, browserExecutable }); }
  catch (e) {
    if (!browserExecutable) throw e;
    log(`that Chrome did not work (${String(e.message).split('\n')[0].slice(0, 120)}); using Remotion's own`);
    browserExecutable = undefined;
    return selectComposition({ serveUrl, id: compId, inputProps });
  }
}
const composition = await pick();
const common = () => ({ serveUrl, composition, inputProps, browserExecutable, logLevel: verbose ? 'verbose' : 'warn', chromiumOptions: { gl: 'angle' } });

// ---- stills / frames (always on this computer) ----
if (has('still')) {
  const sec = Number(flag('still'));
  const out = outArg && outArg !== true ? String(outArg) : path.join(planDir, `${jobSlug}-f${sec}.png`);
  await renderStill({ ...common(), frame: Math.min(composition.durationInFrames - 1, Math.round(sec * fps)), output: out, imageFormat: 'png', scale });
  console.log(out); process.exit(0);
}
if (has('frames')) {
  const dir = outArg && outArg !== true ? String(outArg) : path.join(planDir, `${jobSlug}-frames`);
  fs.mkdirSync(dir, { recursive: true });
  const list = String(flag('frames')).split(',').map(Number).filter((n) => Number.isFinite(n)).map((n) => Math.min(composition.durationInFrames - 1, Math.max(0, n)));
  const out = [];
  for (const f of list) {   // one still per frame asked for: exact frames, no range in between
    const file = path.join(dir, `${jobSlug}-${String(f).padStart(5, '0')}.png`);
    await renderStill({ ...common(), frame: f, output: file, imageFormat: 'png', scale });
    out.push(file);
  }
  console.log(out.join('\n')); process.exit(0);
}

// ---- the clip ----
const out = outArg && outArg !== true ? String(outArg) : path.join(planDir, `${jobSlug}${preview ? '-preview' : ''}.mp4`);
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
const tmpOut = out.replace(/\.mp4$/i, '') + '.render.mp4';
const hw = has('no-hw') ? 'disabled' : 'if-possible';
const t0 = Date.now();
let where = null;
if (has('gpu')) {
  try { where = await renderOnBox(tmpOut); }
  catch (e) { log(`the GPU box render did not work (${String(e.message).split('\n')[0].slice(0, 160)}); rendering here`); }
}
if (!where) {
  let lastPct = -1;
  await renderMedia({
    ...common(),
    codec: 'h264', outputLocation: tmpOut,
    hardwareAcceleration: hw,
    videoBitrate: preview ? '4M' : '8M',
    audioCodec: 'aac', audioBitrate: '160k',
    scale, concurrency,
    onProgress: ({ progress }) => { const pct = Math.floor(progress * 10) * 10; if (pct !== lastPct) { lastPct = pct; log(`${pct}%`); } },
  });
  where = hw === 'disabled' ? 'this computer, software encode' : 'this computer';
}
// faststart and 48 kHz stereo, the container every later step expects
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', tmpOut, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-ar', '48000', '-movflags', '+faststart', out]);
fs.rmSync(tmpOut, { force: true });
log(`rendered ${path.basename(out)} in ${((Date.now() - t0) / 1000).toFixed(0)}s (${where})`);
if (has('master')) execFileSync(process.execPath, [path.join(PLUGIN_ROOT, 'scripts', 'clip-master.mjs'), out, '--in-place'], { stdio: ['ignore', 'inherit', 'inherit'] });
// the sidecar the review step reads: duration, word count, the exact caption words
if (!preview && compId === 'Reel') fs.writeFileSync(out + '.captions.txt', `duration: ${probeDuration(out).toFixed(1)}s\nwords: ${props.words.length}\ncues: ${liveCues.map((c) => `${c.kind}@${c.t0.toFixed(1)}`).join(' ') || 'none'}\n\n` + props.words.map((w) => w.word.trim()).join(' ') + '\n');
console.log(out);

/**
 * The optional GPU box: send this bundle (with only this job's files), render there with render-box.mjs from the
 * repo copy at GPU_WORKDIR (its modules/studio must have run `npm install`), copy the file back, and always remove the
 * temporary folder on the box.
 */
async function renderOnBox(localOut) {
  const gpu = await import(pathToFileURL(path.join(PLUGIN_ROOT, 'lib', 'gpu.mjs')).href);
  if (!gpu.hasGpuHost()) throw new Error('GPU_HOST is not set');
  const work = String(gpu.gpuWorkdir() || '').replace(/\\/g, '/').replace(/\/$/, '');
  if (!work) throw new Error('GPU_WORKDIR is not set');
  if (!(await gpu.gpuReachable())) throw new Error('the GPU box is not reachable');
  const win = gpu.gpuOs() === 'windows';
  const key = `studio-${jobSlug}-${Date.now().toString(36)}`;
  const remote = `${work}/tmp/${key}`;
  const tar = path.join(os.tmpdir(), `${key}.tar`);
  const name = path.basename(bundleDir), root = path.dirname(bundleDir);
  fs.writeFileSync(path.join(bundleDir, 'box-props.json'), JSON.stringify(inputProps));
  const env = { ...process.env, COPYFILE_DISABLE: '1' };
  execFileSync('tar', ['-cf', tar, '--exclude', `${name}/public/jobs`, '-C', root, name], { env });
  execFileSync('tar', ['-rf', tar, '-C', root, `${name}/public/jobs/${jobSlug}`], { env });
  log(`sending the bundle to the GPU box (${(fs.statSync(tar).size / 1e6).toFixed(1)} MB)...`);
  const ok = (r, what) => { if (r.code !== 0) throw new Error(`${what}: ${(r.stderr || r.stdout || '').slice(-400)}`); return r; };
  const mkdir = win ? `New-Item -ItemType Directory -Force '${remote}' | Out-Null` : `mkdir -p '${remote}'`;
  ok(await gpu.gpuSsh(mkdir), 'mkdir on the box');
  try {
    ok(await gpu.gpuCopyTo(tar, `${remote}/b.tar`), 'copy to the box');
    fs.rmSync(tar, { force: true });
    const b = `${remote}/${name}`;
    const cmd = `cd '${remote}'; tar -xf b.tar; node '${work}/modules/studio/render-box.mjs' '${b}' '${b}/box-props.json' '${remote}/out.mp4' ${compId} ${scale} ${preview ? 23 : 17}`;
    log(`rendering ${compId} on the GPU box...`);
    const r = ok(await gpu.gpuSsh(cmd, { timeout: 3 * 3600 * 1000 }), 'render on the box');
    if (r.stdout) log(r.stdout.split('\n').pop());
    ok(await gpu.gpuCopyFrom(`${remote}/out.mp4`, localOut), 'copy back from the box');
    return 'the GPU box';
  } finally {
    fs.rmSync(tar, { force: true });
    fs.rmSync(path.join(bundleDir, 'box-props.json'), { force: true });
    await gpu.gpuSsh(win ? `Remove-Item -Recurse -Force '${remote}'` : `rm -rf '${remote}'`);
  }
}

function probeDuration(file) {
  return Number(execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], { encoding: 'utf8' }).trim());
}
