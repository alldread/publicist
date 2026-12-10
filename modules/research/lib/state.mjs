/**
 * state.mjs: where the research, ideas and scripts modules keep their files, plus the small
 * helpers every state script needs.
 *
 *   await openState('radar', { argv })   -> { dir, project, slug, file(name), read(name, def), write(name, data) }
 *
 * The folder is, first match wins:
 *   --dir <path>                     (tests and one off runs)
 *   SM_<NAME>_DIR in the environment (tests)
 *   the brand's paths.<name>         (brand.yaml, relative to the brand folder)
 *   <brand folder>/research/<name>   (the default: state lives with the brand, so it travels with it)
 *   <cache>/<slug>/state/<name>      (no brand loaded at all)
 *
 *   arg(argv, 'since')  value of --since x / --since=x      has(argv, 'force')  --force present
 *   todayYmd(tz)        today in the brand's zone; SM_TODAY=YYYY-MM-DD pins it for tests
 */
import fs from 'node:fs';
import path from 'node:path';
import { cacheDir, clientSlug, loadProject } from '../../../lib/env.mjs';
import { makeClock, defaultZone } from '../../../lib/clock.mjs';

export function arg(argv, name, def = undefined) {
  const i = argv.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (i < 0) return def;
  const a = argv[i];
  if (a.includes('=')) return a.slice(name.length + 3);
  const v = argv[i + 1];
  return v && !v.startsWith('--') ? v : def;
}
export const has = (argv, name) => argv.includes(`--${name}`);
/** positional words: everything that is not a flag or a flag's value */
export function positionals(argv, valued = ['client', 'dir', 'why', 'reason', 'since', 'date', 'file', 'out', 'limit', 'model', 'tools', 'mode', 'id', 'note', 'status', 'every-hours', 'pad', 'doc-url', 'folder']) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) { if (!a.includes('=') && valued.includes(a.slice(2))) i++; continue; }
    out.push(a);
  }
  return out;
}

export function readJson(file, def) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return structuredClone(def); }
}
export function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
  fs.renameSync(tmp, file);
  return file;
}

export async function tryProject(argv) {
  const slug = clientSlug(argv);
  if (!slug) return null;
  try { return await loadProject(slug); } catch (e) {
    if (arg(argv, 'dir') || process.env.SM_ALLOW_NO_PROJECT) return null;
    throw e;
  }
}

export async function openState(name, { argv = process.argv.slice(2), project } = {}) {
  const p = project === undefined ? await tryProject(argv) : project;
  const envName = `SM_${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_DIR`;
  let dir = arg(argv, 'dir') || process.env[envName];
  if (!dir && p) dir = p.path(name, path.join('research', name));
  if (!dir) dir = path.join(cacheDir(clientSlug(argv)), 'state', name);
  dir = path.resolve(dir);
  return {
    dir, project: p, slug: p?.slug || clientSlug(argv) || null,
    file: (f) => path.join(dir, f),
    read: (f, def) => readJson(path.join(dir, f), def),
    write: (f, data) => writeJsonAtomic(path.join(dir, f), data),
  };
}

export function todayYmd(project) {
  if (process.env.SM_TODAY) return process.env.SM_TODAY;
  return makeClock(defaultZone(project)).ymd();
}
export const nowMs = () => (process.env.SM_TODAY ? Date.parse(`${process.env.SM_TODAY}T12:00:00Z`) : Date.now());
export function daysBetween(a, b) { return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000); }
export function addDays(ymd, n) { const d = new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86400000); return d.toISOString().slice(0, 10); }

/** a lock folder; stale after staleMs. Returns release() or null when someone else holds it. */
export function acquireLock(dir, staleMs = 2 * 3600 * 1000) {
  const lock = path.join(dir, '.lock');
  fs.mkdirSync(dir, { recursive: true });
  try { fs.mkdirSync(lock); } catch {
    let age = Infinity; try { age = Date.now() - fs.statSync(lock).mtimeMs; } catch {}
    if (age < staleMs) return null;
    fs.rmSync(lock, { recursive: true, force: true });
    fs.mkdirSync(lock);
  }
  return () => fs.rmSync(lock, { recursive: true, force: true });
}
