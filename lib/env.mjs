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
  if (!fs.existsSync(ENV_PATH)) return;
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
    if (!(key in process.env)) process.env[key] = val;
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

export function cacheDir(slug = clientSlug()) {
  loadEnv();
  const base = (process.env.PUBLICIST_CACHE_DIR || path.join(os.homedir(), '.cache', 'publicist')).replace(/^~(?=\/|$)/, os.homedir());
  return slug ? path.join(base, slug) : base;
}

export function pythonBin() {
  loadEnv();
  return process.env.PUBLICIST_PYTHON || path.join(CONFIG_DIR, 'venv', 'bin', 'python');
}

export function tool(name) {
  loadEnv();
  return process.env[`${name.toUpperCase()}_PATH`] || name;
}

export function projectDir(slug) {
  if (!slug) return null;
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error(`bad client slug "${slug}" (lowercase letters, digits and dashes only)`);
  for (const dir of [path.join(projectsHome(), slug), path.join(PLUGIN_ROOT, 'projects', slug)]) {
    if (fs.existsSync(path.join(dir, 'brand.yaml'))) return dir;
  }
  return null;
}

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

export function projectGet(project, dotted, def = undefined) {
  let cur = project && project.data;
  for (const k of dotted.split('.')) { if (cur == null) return def; cur = cur[k]; }
  return cur == null ? def : cur;
}

export function moduleOn(project, name, legacyKey = null, def = false) {
  const v = projectGet(project, `modules.${name}`);
  if (v !== undefined) return v === true || v === 'on';
  if (legacyKey) { const old = projectGet(project, legacyKey); if (old !== undefined) return Boolean(old); }
  return def;
}

export function projectKey(project, dotted) {
  const name = projectGet(project, dotted);
  if (!name) return '';
  if (!/^[A-Z][A-Z0-9_]*$/.test(String(name))) throw new Error(`${dotted} in project "${project.slug}" must be the NAME of an env variable (CAPS_AND_UNDERSCORES), not a value`);
  return getKey(String(name));
}

export function bufferCmd(major = 1) {
  const pkgDir = path.join(PLUGIN_ROOT, 'node_modules', ...(major === 2 ? ['buffer-cli-2'] : ['@bufferapp', 'cli']));
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
    const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin && (pkg.bin.buffer || Object.values(pkg.bin)[0]);
    if (bin) return { cmd: process.execPath, pre: [path.join(pkgDir, bin)], found: true };
  } catch {}
  return { cmd: 'buffer', pre: [], found: false };
}

export function wantsHelp(argv = process.argv.slice(2)) {
  return argv.includes('--help') || argv.includes('-h');
}
