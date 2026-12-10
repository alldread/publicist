// job.mjs: where one long form job keeps its files, and the job settings every step reads.
//
// A job is one recording (or a few cameras of one recording) turned into a YouTube video, its vertical shorts and its
// thumbnails. Everything lives in the client's cache folder, never in the project folder (heavy video stays out of it):
//   <cache>/<client>/long-form/<job>/
//     job.json        {id, client, look, shorts, note, notes, files: [{name, path}]}  what the steps read
//     footage/        links to the source files (the originals are never moved or changed)
//     work/           bases, mattes, plates, chunk folders (big, safe to delete once the job is done)
//     out/            the finished videos, previews, frame sheets
//     *.json          words, marks, plans, beats, outputs (small)
//
// The cache folder is ~/.cache/social-machine/<client> (SOCIAL_MACHINE_CACHE_DIR moves it). Every step script is run as
//   node <step>.mjs <job> --client <slug>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cacheDir, clientSlug, PLUGIN_ROOT } from '../../../lib/env.mjs';

export { PLUGIN_ROOT };
export const MODULE = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const MODULES = path.dirname(MODULE);
export const SCRIPTS = path.join(PLUGIN_ROOT, 'scripts');

/** Job ids go into file names and child process arguments: keep them to a safe alphabet. */
export function checkId(id) {
  if (!id || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id)) throw new Error(`not a valid job id: ${id || '(none)'} (letters, digits, dashes and underscores)`);
  return id;
}

export function client(slug = clientSlug()) {
  if (!slug) throw new Error('no client given: pass --client <slug> (or set SOCIAL_MACHINE_CLIENT)');
  return slug;
}
export const jobsHome = (slug = client()) => path.join(cacheDir(slug), 'long-form');
export const jobDir = (id, slug = client()) => path.join(jobsHome(slug), checkId(id));
export const footageDir = (id, slug) => path.join(jobDir(id, slug), 'footage');
export const workDir = (id, slug) => path.join(jobDir(id, slug), 'work');
export const outDir = (id, slug) => path.join(jobDir(id, slug), 'out');
// the names the original steps used, kept so the ported code reads the same
export const cacheDirOf = jobDir;

export function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (fallback !== undefined) return fallback; throw new Error(`could not read ${path.basename(file)}: ${e.message}`); }
}
/** Write through a temp file so a crash never leaves half a JSON file behind (the next run resumes from it). */
export function writeJSON(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
  fs.renameSync(tmp, file);
  return file;
}

// The looks. The stage looks cut the speaker out and set them on a stage (the studio module draws the stage);
// fullframe and letterbox are plain crops of the camera.
export const LOOKS = ['studio', 'loft', 'gallery', 'paper', 'ink', 'split', 'fullframe', 'letterbox'];
export const CUTOUT_LOOKS = new Set(['studio', 'loft', 'gallery', 'paper', 'ink', 'split']);

/** job.json as run.mjs writes it: {id, client, look, shorts, note?, notes?}. */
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
// the original name
export const readProject = readJob;

/** The job id a step was started with (argv[2]); a bad one is the one line failure, not a stack trace. */
export function jobIdArg(argv = process.argv) {
  return checkId(argv[2]);
}

/** A readable job id from a file name and the date: "my-talk-20261209". */
export function newJobId(file, date = new Date()) {
  const stem = path.basename(String(file)).replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'talk';
  return `${stem}-${date.toISOString().slice(0, 10).replace(/-/g, '')}`;
}

/**
 * The brand's logo folder: <name>.png files (lower case, no spaces) the graphics may put next to a company's name.
 * brand.yaml paths.logos when it is set, else <cache>/<client>/logos. Logos are never fetched by themselves: a
 * graphic that names a company with no logo file runs without it, and the run says which ones to add.
 */
export async function logosDir(slug = client()) {
  try {
    const { loadProject } = await import('../../../lib/env.mjs');
    const p = await loadProject(slug);
    if (p.data?.paths?.logos) return p.path('logos');
  } catch { /* no project file: the cache folder */ }
  return path.join(cacheDir(slug), 'logos');
}
