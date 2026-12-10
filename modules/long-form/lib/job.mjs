import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cacheDir, clientSlug, PLUGIN_ROOT } from '../../../lib/env.mjs';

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
export const jobsHome = (slug = client()) => path.join(cacheDir(slug), 'long-form');
export const jobDir = (id, slug = client()) => path.join(jobsHome(slug), checkId(id));
export const footageDir = (id, slug) => path.join(jobDir(id, slug), 'footage');
export const workDir = (id, slug) => path.join(jobDir(id, slug), 'work');
export const outDir = (id, slug) => path.join(jobDir(id, slug), 'out');
export const cacheDirOf = jobDir;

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
export const readProject = readJob;

export function jobIdArg(argv = process.argv) {
  return checkId(argv[2]);
}

export function newJobId(file, date = new Date()) {
  const stem = path.basename(String(file)).replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'talk';
  return `${stem}-${date.toISOString().slice(0, 10).replace(/-/g, '')}`;
}

export async function logosDir(slug = client()) {
  try {
    const { loadProject } = await import('../../../lib/env.mjs');
    const p = await loadProject(slug);
    if (p.data?.paths?.logos) return p.path('logos');
  } catch { }
  return path.join(cacheDir(slug), 'logos');
}
