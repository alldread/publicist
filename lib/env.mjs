/**
 * env.mjs: shared config for every publicist script.
 *
 * Two kinds of settings, kept apart on purpose:
 *   1. Secrets and ids live in ONE env file outside the plugin, ~/.config/publicist/.env
 *      (KEY=VALUE lines, # comments). Nothing secret is ever written into the repo.
 *   2. Everything about a client (name, handles, colors, sources, channels, calendar) lives in
 *      that client's project file, <projects home>/<slug>/brand.yaml. A project file never
 *      holds a key or an id: it holds the NAME of the env variable that does.
 *
 * Where things are:
 *   env file        PUBLICIST_ENV        default ~/.config/publicist/.env
 *   projects home   PUBLICIST_HOME       default ~/Publicist   (projects in <home>/projects/<slug>/)
 *   cache           PUBLICIST_CACHE_DIR  default ~/.cache/publicist
 *   python          PUBLICIST_PYTHON     default ~/.config/publicist/venv/bin/python
 *   ffmpeg/ffprobe  FFMPEG_PATH / FFPROBE_PATH, default: whatever is on PATH
 *
 * Every script takes --client <slug> (or the PUBLICIST_CLIENT variable) to say which
 * project it is working for.
 *
 * Usage:
 *   import { requireKey, getKey, cacheDir, loadProject, projectKey } from './env.mjs';
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONFIG_DIR = path.join(os.homedir(), '.config', 'publicist');
export const ENV_PATH = process.env.PUBLICIST_ENV || path.join(CONFIG_DIR, '.env');

function expand(value) {
  return value
    .replace(/\$\{(\w+)\}/g, (_, n) => process.env[n] ?? '')
    .replace(/\$(\w+)/g, (_, n) => process.env[n] ?? '');
}

let loaded = false;
export function loadEnv() {
  if (loaded) return;
  loaded = true;
  if (!fs.existsSync(ENV_PATH)) return;   // a missing file is fine until a key is actually needed
  const text = fs.readFileSync(ENV_PATH, 'utf8');
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    val = expand(val);
    if (!(key in process.env)) process.env[key] = val;   // a value already in the shell wins
  }
}

export function getKey(name, def = '') {
  loadEnv();
  return process.env[name] || def;
}

export function requireKey(name) {
  const v = getKey(name);
  if (!v) {
    console.error(`[publicist] missing key: ${name}. Add a line "${name}=..." to ${ENV_PATH} (see .env.example).`);
    process.exit(1);
  }
  return v;
}

export function projectsHome() {
  loadEnv();
  const home = process.env.PUBLICIST_HOME || path.join(os.homedir(), 'Publicist');
  return path.join(home.replace(/^~(?=\/|$)/, os.homedir()), 'projects');
}

/** The slug named by --client <slug> / --client=<slug>, else PUBLICIST_CLIENT, else null. */
export function clientSlug(argv = process.argv.slice(2)) {
  const i = argv.findIndex(a => a === '--client' || a.startsWith('--client='));
  if (i >= 0) {
    const a = argv[i];
    const v = a.includes('=') ? a.slice('--client='.length) : argv[i + 1];
    if (v && !v.startsWith('--')) return v;
  }
  loadEnv();
  return process.env.PUBLICIST_CLIENT || null;
}

/** Cache folder. With a client slug it is that client's own folder, so two clients never share a transcript or a clip. */
export function cacheDir(slug = clientSlug()) {
  loadEnv();
  const base = (process.env.PUBLICIST_CACHE_DIR || path.join(os.homedir(), '.cache', 'publicist')).replace(/^~(?=\/|$)/, os.homedir());
  return slug ? path.join(base, slug) : base;
}

export function pythonBin() {
  loadEnv();
  return process.env.PUBLICIST_PYTHON || path.join(CONFIG_DIR, 'venv', 'bin', 'python');
}

/** ffmpeg / ffprobe: an explicit path from the env file, else the one on PATH. */
export function tool(name) {
  loadEnv();
  return process.env[`${name.toUpperCase()}_PATH`] || name;
}

/** Folder of a project: the user's own projects first, then the examples shipped with the plugin. */
export function projectDir(slug) {
  if (!slug) return null;
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error(`bad client slug "${slug}" (lowercase letters, digits and dashes only)`);
  for (const dir of [path.join(projectsHome(), slug), path.join(PLUGIN_ROOT, 'projects', slug)]) {
    if (fs.existsSync(path.join(dir, 'brand.yaml'))) return dir;
  }
  return null;
}

/**
 * Load a project. Returns { slug, dir, data, path(name) }.
 * path(name) resolves an entry of the project's `paths:` block (relative paths are relative
 * to the project folder; ~ is the home folder).
 */
export async function loadProject(slug = clientSlug()) {
  if (!slug) throw new Error('no client given: pass --client <slug> (or set PUBLICIST_CLIENT)');
  const dir = projectDir(slug);
  if (!dir) throw new Error(`no project "${slug}": expected ${path.join(projectsHome(), slug, 'brand.yaml')}. Run /social-setup to create it.`);
  let YAML;
  try { YAML = (await import('yaml')).default; }
  catch { throw new Error(`the "yaml" package is not installed. Run: node "${path.join(PLUGIN_ROOT, 'scripts', 'doctor.mjs')}" --install`); }
  const data = YAML.parse(fs.readFileSync(path.join(dir, 'brand.yaml'), 'utf8')) || {};
  const resolve = p => {
    const s = String(p).replace(/^~(?=\/|$)/, os.homedir());
    return path.isAbsolute(s) ? s : path.join(dir, s);
  };
  return {
    slug, dir, data,
    path(name, fallback) {
      const v = data.paths && data.paths[name];
      if (v) return resolve(v);
      if (fallback) return resolve(fallback);
      throw new Error(`project "${slug}" has no paths.${name}`);
    },
  };
}

/** Read a dotted key out of the project data ("sources.podcast.studio_id_env"). */
export function projectGet(project, dotted, def = undefined) {
  let cur = project && project.data;
  for (const k of dotted.split('.')) { if (cur == null) return def; cur = cur[k]; }
  return cur == null ? def : cur;
}

/**
 * Is a part of the system switched on for this brand? The brand's `modules:` list is the one switch
 * (modules: { trials: true, aeo: false }). A brand file without that entry falls back to the part's old
 * switch (legacyKey, for example 'trials.enabled'), else to def.
 */
export function moduleOn(project, name, legacyKey = null, def = false) {
  const v = projectGet(project, `modules.${name}`);
  if (v !== undefined) return v === true || v === 'on';
  if (legacyKey) { const old = projectGet(project, legacyKey); if (old !== undefined) return Boolean(old); }
  return def;
}

/**
 * A project names env variables, never values. This reads the variable a project field names:
 * projectKey(project, 'sources.podcast.studio_id_env') -> the value of that variable, or ''.
 */
export function projectKey(project, dotted) {
  const name = projectGet(project, dotted);
  if (!name) return '';
  if (!/^[A-Z][A-Z0-9_]*$/.test(String(name))) throw new Error(`${dotted} in project "${project.slug}" must be the NAME of an env variable (CAPS_AND_UNDERSCORES), not a value`);
  return getKey(String(name));
}

/**
 * The Buffer command line tool, started through node so the choice of version is exact.
 *   bufferCmd()    the tool every post is created with (@bufferapp/cli 1.x)
 *   bufferCmd(2)   the newer tool, used only to read back settings the old one cannot show
 *                  (installed under the name buffer-cli-2 so the two never shadow each other)
 * Returns { cmd, pre } to run as execFile(cmd, [...pre, ...args]); cmd is "buffer" on PATH when
 * the package is not installed in the plugin folder.
 */
export function bufferCmd(major = 1) {
  const pkgDir = path.join(PLUGIN_ROOT, 'node_modules', ...(major === 2 ? ['buffer-cli-2'] : ['@bufferapp', 'cli']));
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
    const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin && (pkg.bin.buffer || Object.values(pkg.bin)[0]);
    if (bin) return { cmd: process.execPath, pre: [path.join(pkgDir, bin)], found: true };
  } catch {}
  return { cmd: 'buffer', pre: [], found: false };
}

/** True when the script was asked for help; scripts check this before they demand any key. */
export function wantsHelp(argv = process.argv.slice(2)) {
  return argv.includes('--help') || argv.includes('-h');
}
