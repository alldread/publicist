import fs from 'node:fs';
import path from 'node:path';
import { cacheDir, jsonStore, hasSupabase, sb, sbSelect, sbUpsert, sbInsert, inList, readJson } from '../../lib/env.mjs';

export const KEYS = {
  clip_registry: ['creative_id'],
  clip_lineages: ['lineage_id'],
  tiktok_metrics: ['tiktok_id'],
  tiktok_metric_snapshots: null,
  post_metrics: ['creative_id', 'channel'],
  post_metrics_daily: ['ig_media_id', 'pulled_on'],
};

const matches = (row, where) => Object.entries(where || {}).every(([k, v]) => (Array.isArray(v) ? v.map(String).includes(String(row[k])) : v === null ? row[k] == null : String(row[k]) === String(v)));
const keyOf = (table, row) => (KEYS[table] || []).map((k) => String(row[k])).join('|');

function jsonBackend(slug) {
  const file = (table) => jsonStore(`loop-${table}`, { slug });
  const read = (table) => file(table).read({ rows: [] }).rows || [];
  const write = (table, rows) => file(table).write({ rows });
  return {
    kind: 'json',
    async all(table, where = {}) { return read(table).filter((r) => matches(r, where)).map((r) => structuredClone(r)); },
    async upsert(table, rows) {
      if (!rows.length) return 0;
      if (!KEYS[table]) throw new Error(`${table} is append only`);
      const all = read(table);
      const at = new Map(all.map((r, i) => [keyOf(table, r), i]));
      for (const r of rows) {
        const k = keyOf(table, r);
        if (at.has(k)) all[at.get(k)] = { ...all[at.get(k)], ...r };
        else { at.set(k, all.length); all.push({ ...r }); }
      }
      write(table, all);
      return rows.length;
    },
    async insert(table, rows) { if (!rows.length) return 0; write(table, [...read(table), ...rows.map((r) => ({ ...r }))]); return rows.length; },
    async patch(table, where, patch) {
      const all = read(table); let n = 0;
      for (let i = 0; i < all.length; i++) if (matches(all[i], where)) { all[i] = { ...all[i], ...patch }; n++; }
      if (n) write(table, all);
      return n;
    },
  };
}

function supabaseBackend(slug) {
  const filt = (where) => Object.entries({ brand: slug, ...where }).map(([k, v]) => (Array.isArray(v) ? `${k}=${inList(v)}` : v === null ? `${k}=is.null` : `${k}=eq.${encodeURIComponent(String(v))}`)).join('&');
  const tag = (rows) => rows.map((r) => ({ ...r, brand: slug }));
  const strip = (rows) => rows.map(({ brand, ...r }) => r);
  return {
    kind: 'supabase',
    async all(table, where = {}) { return strip(await sbSelect(`${table}?select=*&${filt(where)}`)); },
    async upsert(table, rows) {
      if (!KEYS[table]) throw new Error(`${table} is append only`);
      return sbUpsert(table, tag(rows), ['brand', ...KEYS[table]].join(','));
    },
    async insert(table, rows) { return sbInsert(table, tag(rows)); },
    async patch(table, where, patch) {
      const { data } = await sb('PATCH', `${table}?${filt(where)}`, { body: patch, prefer: 'return=representation' });
      return Array.isArray(data) ? data.length : 0;
    },
  };
}

export function loopStore({ slug, supabase = hasSupabase() } = {}) {
  if (!slug) throw new Error('loopStore needs the brand slug');
  return supabase ? supabaseBackend(slug) : jsonBackend(slug);
}


export const trialDir = (slug) => path.join(cacheDir(slug), 'trials');
export const trialStateFile = (slug) => path.join(trialDir(slug), 'state.json');

export function loadTrialState(slug) {
  const s = readJson(trialStateFile(slug), {}) || {};
  return { clips: {}, results: {}, refeedOffered: [], fails: {}, ...s };
}

export function saveTrialState(slug, state) {
  const file = trialStateFile(slug);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 1));
  fs.renameSync(tmp, file);
  return file;
}

export function trialBufferIds(slug) {
  const ids = new Set();
  for (const c of Object.values(loadTrialState(slug).clips || {})) for (const s of Object.values(c.steps || {})) if (s && s.postId) ids.add(s.postId);
  const lab = readJson(path.join(cacheDir(slug), 'state', 'format-lab.json'), {}) || {};
  for (const p of lab.posts || []) if (p.trial && p.trial.bufferId) ids.add(p.trial.bufferId);
  return ids;
}
