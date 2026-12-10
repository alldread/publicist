/**
 * store.mjs: where Social Machine keeps its state.
 *
 * Out of the box everything is plain JSON files under the cache folder, so a laptop with no
 * database runs every module. Supabase is optional: set SUPABASE_URL and SUPABASE_SERVICE_KEY
 * and the modules that need a shared database (the clip loop, the funnel, the live page) use it.
 *
 *   import { jsonStore, hasSupabase, sb, sbSelect, sbUpsert, sbInsert, sbPatch, inList } from '../../lib/store.mjs';
 *
 *   const s = jsonStore('trial-ladder');      // <cache>/<brand>/state/trial-ladder.json
 *   const state = s.read({ booked: [] });     // default when the file does not exist yet
 *   s.write(state);                           // atomic write (temp file, then rename)
 */
import fs from 'node:fs';
import path from 'node:path';
import { getKey, cacheDir, ENV_PATH } from './env.mjs';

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

/** One PostgREST call with the service key. Never prints the key. */
export async function sb(method, pathQ, { body, prefer } = {}) {
  const { url, key } = sbConfig();
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(`${url}/rest/v1/${pathQ}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`supabase ${method} ${pathQ.split('?')[0]} ${res.status}: ${text.slice(0, 300)}`);
  return { data: text ? JSON.parse(text) : null, range: res.headers.get('content-range') };
}

/** GET every row, in pages of 1000. */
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

/** Upsert rows (made uniform, chunks of 200) on the given conflict columns. */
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
