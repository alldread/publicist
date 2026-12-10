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
  const home = process.env.PUBLICIST_HOME || path.join(os.homedir(), 'PublicistHome');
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

export function publicRoot() {
  return getKey('STUDIO_PUBLIC_DIR') || path.join(cacheDir(null), 'studio', 'public');
}

export function defaultZone(project) {
  return (project && project.data && project.data.posting && project.data.posting.timezone)
    || getKey('PUBLICIST_TZ')
    || Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function ymdShift(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

export function makeClock(tz = defaultZone()) {
  const fmt = (instant, opts) => new Date(instant).toLocaleString('en-US', { timeZone: tz, ...opts });
  function ymd(d = new Date()) {
    const [m, dd, y] = fmt(d, { year: 'numeric', month: '2-digit', day: '2-digit' }).split('/');
    return `${y}-${m}-${dd}`;
  }
  function offsetMs(instant) {
    const [date, time] = fmt(instant, { hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).split(', ');
    const [m, d, y] = date.split('/').map(Number);
    const [h, mi, sec] = time.split(':').map(Number);
    return Date.UTC(y, m - 1, d, h % 24, mi, sec) - Math.floor(new Date(instant).getTime() / 1000) * 1000;
  }
  function clockMs(day, h, mi = 0) {
    const [y, m, d] = day.split('-').map(Number);
    const naive = Date.UTC(y, m - 1, d, h, mi);
    let t = naive - offsetMs(naive);
    t = naive - offsetMs(t);
    return t;
  }
  function weekday(day) {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  }
  function parts(instant) {
    const [date, time] = fmt(instant, { hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).split(', ');
    const [m, d, y] = date.split('/');
    const [h, mi] = time.split(':').map(Number);
    return { ymd: `${y}-${m}-${d}`, h: h % 24, mi };
  }
  function iso(instant) {
    const off = offsetMs(instant);
    const local = new Date(new Date(instant).getTime() + off);
    const sign = off >= 0 ? '+' : '-';
    const a = Math.abs(off) / 60000;
    return `${local.toISOString().slice(0, 19)}${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
  }
  return { tz, ymd, offsetMs, clockMs, midnightMs: (day) => clockMs(day, 0, 0), weekday, parts, iso, ymdShift };
}

export function jsonStore(name, { slug } = {}) {
  const dir = path.join(cacheDir(slug), 'state');
  const file = path.join(dir, `${name}.json`);
  return {
    file,
    read(def = {}) {
      try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return structuredClone(def); }
    },
    write(data) {
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
      fs.renameSync(tmp, file);
      return file;
    },
  };
}

export function hasSupabase() {
  return Boolean(getKey('SUPABASE_URL') && getKey('SUPABASE_SERVICE_KEY'));
}

let SB = null;
function sbConfig() {
  if (SB) return SB;
  const url = getKey('SUPABASE_URL').replace(/\/$/, '');
  const key = getKey('SUPABASE_SERVICE_KEY');
  if (!url || !key) throw new Error(`SUPABASE_URL / SUPABASE_SERVICE_KEY are not set in ${ENV_PATH}. This feature needs Supabase (see docs/setup.md).`);
  SB = { url, key };
  return SB;
}

export async function sb(method, pathQ, { body, prefer } = {}) {
  const { url, key } = sbConfig();
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(`${url}/rest/v1/${pathQ}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`supabase ${method} ${pathQ.split('?')[0]} ${res.status}: ${text.slice(0, 300)}`);
  return { data: text ? JSON.parse(text) : null, range: res.headers.get('content-range') };
}

export async function sbSelect(pathQ) {
  const out = [];
  const LIMIT = 1000;
  for (let offset = 0; ; offset += LIMIT) {
    const sep = pathQ.includes('?') ? '&' : '?';
    const { data } = await sb('GET', `${pathQ}${sep}limit=${LIMIT}&offset=${offset}`);
    out.push(...(data || []));
    if (!data || data.length < LIMIT) break;
  }
  return out;
}

export async function sbUpsert(table, rows, onConflict) {
  if (!rows.length) return 0;
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const uniform = rows.map((r) => Object.fromEntries(keys.map((k) => [k, r[k] === undefined ? null : r[k]])));
  for (let i = 0; i < uniform.length; i += 200) {
    await sb('POST', `${table}?on_conflict=${onConflict}`, { body: uniform.slice(i, i + 200), prefer: 'resolution=merge-duplicates,return=minimal' });
  }
  return uniform.length;
}

export async function sbInsert(table, rows) {
  if (!rows.length) return 0;
  for (let i = 0; i < rows.length; i += 200) await sb('POST', table, { body: rows.slice(i, i + 200), prefer: 'return=minimal' });
  return rows.length;
}

export async function sbPatch(table, filter, body, select = '*') {
  const { data } = await sb('PATCH', `${table}?${filter}&select=${select}`, { body, prefer: 'return=representation' });
  return Array.isArray(data) ? data.length : 0;
}

export const inList = (vals) => `in.(${vals.map((v) => `"${String(v).replace(/"/g, '\\"')}"`).join(',')})`;

export const readJson = (p, d = null) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };

export function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
  fs.renameSync(tmp, file);
  return file;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
