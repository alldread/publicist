import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cacheDir, clientSlug, loadProject, projectDir, PLUGIN_ROOT, getKey, pythonBin, tool } from '../../../lib/env.mjs';
import YAML from 'yaml';
import { lookOf, stagePresets } from '../../design/look.mjs';

export { PLUGIN_ROOT };
export const MODULE = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const MODULES = path.dirname(MODULE);
export const SCRIPTS = path.join(PLUGIN_ROOT, 'scripts');

export function checkId(id) {
  if (!id || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id)) throw new Error(`not a valid job id: ${id || '(none)'} (letters, digits, dashes and underscores)`);
  return id;
}

export function client(slug = clientSlug()) {
  if (!slug) throw new Error('no client given: pass --client <slug> (or set PUBLICIST_CLIENT)');
  return slug;
}
const jobsHome = (slug = client()) => path.join(cacheDir(slug), 'long-form');
export const jobDir = (id, slug = client()) => path.join(jobsHome(slug), checkId(id));
export const footageDir = (id, slug) => path.join(jobDir(id, slug), 'footage');
export const workDir = (id, slug) => path.join(jobDir(id, slug), 'work');
export const outDir = (id, slug) => path.join(jobDir(id, slug), 'out');

export function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (fallback !== undefined) return fallback; throw new Error(`could not read ${path.basename(file)}: ${e.message}`); }
}
export function writeJSON(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
  fs.renameSync(tmp, file);
  return file;
}

export const LOOKS = ['studio', 'loft', 'gallery', 'paper', 'ink', 'split', 'fullframe', 'letterbox'];
export const CUTOUT_LOOKS = new Set(['studio', 'loft', 'gallery', 'paper', 'ink', 'split']);

export function brandStages(slug = clientSlug()) {
  try {
    const dir = slug ? projectDir(slug) : null;
    if (!dir) return {};
    return stagePresets(lookOf({ dir, data: YAML.parse(fs.readFileSync(path.join(dir, 'brand.yaml'), 'utf8')) || {} }));
  } catch { return {}; }
}
export const BRAND_STAGES = brandStages();
for (const name of Object.keys(BRAND_STAGES)) { if (!LOOKS.includes(name)) LOOKS.push(name); CUTOUT_LOOKS.add(name); }

export function readJob(id, slug) {
  const file = path.join(jobDir(id, slug), 'job.json');
  if (!fs.existsSync(file)) throw new Error(`no job "${id}" for this client yet (expected ${file}). Start one with run.mjs <footage> --client <slug>.`);
  const p = readJSON(file);
  if (p.id && p.id !== id) throw new Error(`job.json says ${p.id}, not ${id}`);
  const look = String(p.look || 'ink');
  if (!LOOKS.includes(look)) throw new Error(`unknown look "${look}" (one of ${LOOKS.join(', ')})`);
  const shorts = Math.max(0, Math.min(10, Number.isFinite(Number(p.shorts)) ? Math.round(Number(p.shorts)) : 3));
  return { ...p, id, kind: 'footage', look, shorts, note: p.note || '', notes: p.notes || {} };
}

export function newJobId(file, date = new Date()) {
  const stem = path.basename(String(file)).replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'talk';
  return `${stem}-${date.toISOString().slice(0, 10).replace(/-/g, '')}`;
}

export async function logosDir(slug = client()) {
  try {
    const p = await loadProject(slug);
    if (p.data?.paths?.logos) return p.path('logos');
  } catch { }
  return path.join(cacheDir(slug), 'logos');
}

let last = '';
let span = [0, 1];

export function phase(a, b) { span = [a, b]; }

export function progress(p, words) {
  const v = span[0] + (span[1] - span[0]) * Math.max(0, Math.min(1, Number(p) || 0));
  const line = `PROGRESS ${v.toFixed(3)} ${String(words).replace(/\s+/g, ' ').trim()}`;
  if (line === last) return;
  last = line;
  console.log(line);
}

export function note(s) { process.stderr.write(`[long-form] ${s}\n`); }

export function fail(reason) {
  const one = String(reason && reason.message ? reason.message : reason).split('\n').map((s) => s.trim()).filter(Boolean)[0] || 'unknown error';
  process.stderr.write(`${one}\n`);
  process.exit(1);
}

export async function main(fn) {
  try { await fn(); process.exit(0); } catch (e) {
    if (process.env.PUBLICIST_DEBUG) process.stderr.write(`${e.stack}\n`);
    fail(e);
  }
}

export async function projectId() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log('');
    process.exit(0);
  }
  try { return checkId(process.argv[2]); } catch (e) { fail(e); }
}

const DASH = /[‐-―-]/;

function get(data, dotted, def) {
  let cur = data;
  for (const k of dotted.split('.')) { if (cur == null) return def; cur = cur[k]; }
  return cur == null ? def : cur;
}

function topicPattern(list) {
  const items = (list || []).map((s) => String(s).trim()).filter(Boolean);
  if (!items.length) return null;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  return new RegExp(`\\b(${items.map(esc).join('|')})\\b`, 'i');
}

export function longFormSettings(data = {}) {
  const lf = get(data, 'long_form', {}) || {};
  const houseRules = (get(data, 'voice.house_rules', []) || []).join(' ');
  const noDashes = get(data, 'voice.no_dashes') ?? lf.no_dashes ?? /no hyphens|no dashes/i.test(houseRules);
  const avoidTopics = [...(lf.avoid_topics || [])];
  const colors = get(data, 'brand.colors', {}) || {};
  return {
    speaker: get(data, 'name', 'the speaker'),
    brand: get(data, 'brand_name', ''),
    about: get(data, 'one_line', ''),
    audience: get(data, 'audience.who', ''),
    avoid: (get(data, 'content.avoid', []) || []).map(String),
    avoidTopics,
    avoidRe: topicPattern(avoidTopics),
    noDashes: Boolean(noDashes),
    dashRe: noDashes ? DASH : /(?!)/,
    privateNote: lf.private_note || 'Never keep a private person\'s name, a customer\'s or member\'s details, or anything said off the record.',
    look: lf.look || 'ink',
    shorts: Number.isFinite(Number(lf.shorts)) ? Number(lf.shorts) : 3,
    shortSeconds: lf.short_seconds || get(data, 'clips.target_seconds') || [18, 32],
    shortCeiling: lf.short_ceiling || get(data, 'clips.max_seconds') || 40,
    gate: { c: 4, u: 4, e: 4, conf: 75, ...(lf.gate || {}) },
    cutout: { engine: 'auto', subject: 'person, microphone, microphone stand', corridorkey: 'intro', ...(lf.cutout || {}) },
    intro: lf.intro ?? true,
    overlays: lf.overlays || 'auto',
    dropCardKinds: lf.drop_card_kinds || ['type'],
    colors,
    fonts: get(data, 'brand.fonts', {}) || {},
    slideLook: {
      dark: lf.slide_look?.dark || colors.ink || '#13213C',
      light: lf.slide_look?.light || colors.paper || '#F5F1E6',
      accent: lf.slide_look?.accent || colors.accent || '#B34915',
      accentSoft: lf.slide_look?.accent_soft || colors.accent_soft || '#EC8D55',
      font: lf.slide_look?.font || get(data, 'brand.fonts.slides') || get(data, 'brand.fonts.hook', 'Bricolage Grotesque'),
    },
  };
}

export function houseRules(s) {
  return [
    s.noDashes ? 'Written copy (title, description, chapter titles, hooks, card labels) uses no hyphens and no dashes of any kind, sentence case, plain words.' : 'Written copy (title, description, chapter titles, hooks, card labels) uses sentence case and plain words.',
    s.privateNote,
    ...(s.avoidTopics.length ? [`Never keep a story about: ${s.avoidTopics.join(', ')}.`] : []),
    ...s.avoid.map((a) => `Avoid: ${a}`),
  ];
}

export async function loadSettings() {
  const project = await loadProject();
  return longFormSettings(project.data || {});
}

export const STUDIO = path.join(MODULES, 'studio');

let core;
export async function planCore() {
  if (core !== undefined) return core;
  const file = path.join(STUDIO, 'src', 'plan-core.js');
  try { core = fs.existsSync(file) ? await import(pathToFileURL(file).href) : null; } catch { core = null; }
  return core;
}

function renderCommand() {
  const own = getKey('STUDIO_RENDER');
  if (own) return own;
  for (const f of ['render.mjs', 'scripts/render.mjs', 'cli.mjs']) if (fs.existsSync(path.join(STUDIO, f))) return path.join(STUDIO, f);
  return null;
}

export function studioProblem() {
  return renderCommand() ? '' : 'the studio module (modules/studio) is not installed, so there is nothing to render with';
}

export function studioRender(planFile, { composition, out, args = [], onLine, props = false } = {}) {
  const cmd = renderCommand();
  if (!cmd) return Promise.reject(new Error(studioProblem()));
  const client = clientSlug();
  return new Promise((resolve, reject) => {
    const c = spawn(process.execPath, [cmd, ...(props ? ['--props', planFile] : [planFile]), ...(composition ? ['--composition', composition] : []), ...(out ? ['--out', out] : []), ...(client ? ['--client', client] : []), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '', all = '';
    const feed = (d) => { for (const l of String(d).split('\n')) if (l.trim()) onLine?.(l.trim()); };
    c.stdout.on('data', (d) => { all += d; feed(d); });
    c.stderr.on('data', (d) => { err = (err + d).slice(-6000); feed(d); });
    c.on('error', (e) => reject(e));
    c.on('close', (code) => (code === 0 ? resolve(all + err) : reject(new Error(`the render stopped: ${(err.trim().split('\n').filter((l) => /error|problem|fail/i.test(l)).pop() || err.trim().split('\n').pop() || `exit ${code}`).slice(0, 300)}`))));
  });
}

const OPS = path.join(path.dirname(new URL(import.meta.url).pathname), 'media-ops.mjs');

export function media(args, { onLine, timeout = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const c = spawn(process.execPath, [OPS, ...args.map(String)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', buf = '';
    const timer = timeout ? setTimeout(() => c.kill('SIGTERM'), timeout) : null;
    c.stdout.on('data', (d) => {
      out += d;
      if (onLine) { buf += d; const lines = buf.split(/\r?\n/); buf = lines.pop(); for (const l of lines) if (l.trim()) onLine(l.trim()); }
    });
    c.stderr.on('data', (d) => { err = (err + d).slice(-8000); });
    c.on('error', (e) => { if (timer) clearTimeout(timer); reject(e); });
    c.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (onLine && buf.trim()) onLine(buf.trim());
      if (code === 0) resolve(out);
      else reject(new Error(`${args[0]}: ${err.trim().split('\n').pop() || `exit ${code}`}`.slice(0, 400)));
    });
  });
}

export const lastJSON = (out) => JSON.parse(String(out).trim().split('\n').pop());

export const exists = (p) => Boolean(p) && fs.existsSync(p);
export function mkdirs(...dirs) { for (const d of dirs.flat()) fs.mkdirSync(d, { recursive: true }); }
export function rmPaths(...paths) { for (const p of paths.flat().filter(Boolean)) fs.rmSync(p, { recursive: true, force: true }); }

const MASK_LIMITS = { trail: 340, stray: 30 };
const W = 480, H = 270;

export async function shakyShifts(matte, beats) {
  const shifted = beats.filter((b) => b.layout === 'left' || b.layout === 'right');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-mask-'));
  const bad = [];
  try {
    for (const [i, b] of shifted.entries()) {
      const raw = path.join(tmp, `${i}.raw`);
      const f = spawnSync(tool('ffmpeg'), ['-nostdin', '-v', 'error', '-y', '-c:v', 'libvpx-vp9', '-ss', b.t0.toFixed(2), '-t', (b.t1 - b.t0).toFixed(2), '-i', matte, '-vf', `alphaextract,scale=${W}:${H},fps=10`, '-f', 'rawvideo', '-pix_fmt', 'gray', raw], { timeout: 5 * 60000 });
      if (f.status !== 0 || !fs.existsSync(raw)) continue;
      const r = spawnSync(pythonBin(), [path.join(import.meta.dirname, 'checks.py'), 'mask', raw, String(W), String(H)], { encoding: 'utf8', timeout: 120000 });
      let s = {};
      try { s = JSON.parse((r.stdout || '{}').trim() || '{}'); } catch { }
      if ((s.trail || 0) > MASK_LIMITS.trail || (s.stray || 0) > MASK_LIMITS.stray) bad.push({ t0: b.t0, t1: b.t1, ...s });
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  return bad;
}

export function baseSize(look, kind) {
  if (kind === 'long') return { w: 1920, h: 1080 };
  if (CUTOUT_LOOKS.has(look)) return { w: 1620, h: 1920, srcW: 1620 };
  if (look === 'letterbox') return { w: 1080, h: 810 };
  return { w: 1080, h: 1920 };
}

const even = (n) => Math.max(2, Math.round(n / 2) * 2);

export function cropFor(src, out, face = null) {
  const { w: W, h: H } = src, { w, h } = out;
  const fx = face && Number.isFinite(face.x) ? face.x : W / 2, fy = face && Number.isFinite(face.y) ? face.y : H * 0.4;
  if (H > W * 1.05 && w / h > 1.5) {
    const vf = `split[a][b];[a]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},gblur=sigma=40,eq=brightness=-0.08[bg];[b]scale=${w}:${h}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2`;
    return { mode: 'fit', cw: W, ch: H, cx: 0, cy: 0, vf };
  }
  let cw, ch;
  if (W / H > w / h) { ch = H; cw = Math.min(W, even((H * w) / h)); } else { cw = W; ch = Math.min(H, even((W * h) / w)); }
  const cx = Math.round(Math.max(0, Math.min(W - cw, fx - cw / 2)));
  const cy = Math.round(Math.max(0, Math.min(H - ch, fy - ch * 0.4)));
  const vf = `${cw === W && ch === H ? '' : `crop=${cw}:${ch}:${cx}:${cy},`}scale=${w}:${h}:flags=lanczos`;
  return { mode: 'crop', cw, ch, cx, cy, vf };
}

export function faceInFrame(crop, out, face, frameW = out.w) {
  if (!face || crop.mode !== 'crop') return null;
  const s = out.w / crop.cw, shift = (out.w - frameW) / 2;
  const x = (face.x - crop.cx) * s - shift, y = (face.y - crop.cy) * s;
  const r = { x: Math.round(x), y: Math.round(y) };
  if (face.w > 0 && face.h > 0) r.box = [Math.round(x - face.w * s * 0.6), Math.round(y - face.h * s * 0.8), Math.round(face.w * s * 1.2), Math.round(face.h * s * 1.45)];
  return r;
}
