/**
 * loop-store.mjs: where the clip loop keeps its tables. The loop logic is the same either way:
 *
 *   - Supabase, when SUPABASE_URL and SUPABASE_SERVICE_KEY are set (the tables are in
 *     modules/loops/schema.sql; every row carries the brand's slug in `brand`, so several brands
 *     share one project safely);
 *   - otherwise plain JSON files under <cache>/<brand>/state/loop-<table>.json (lib/store.mjs).
 *
 *   import { loopStore } from './loop-store.mjs';
 *   const db = loopStore({ slug: 'example' });
 *   const rows = await db.all('clip_lineages', { status: ['waiting', 'round_due'] });   // eq, or in for an array
 *   await db.upsert('clip_lineages', [row]);          // matched on the table's key columns
 *   await db.insert('tiktok_metric_snapshots', rows); // append only
 *   await db.patch('clip_lineages', { lineage_id: 'x' }, { status: 'done' });
 *
 * Filters are deliberately simple (equals, or one of a list). Anything finer is done in JavaScript by the
 * caller, so both back ends behave the same.
 */
import { jsonStore, hasSupabase, sb, sbSelect, sbUpsert, sbInsert, inList } from '../../lib/store.mjs';

/** The columns that identify one row of each table (besides `brand`). */
export const KEYS = {
  clip_registry: ['creative_id'],
  clip_lineages: ['lineage_id'],
  tiktok_metrics: ['tiktok_id'],
  tiktok_metric_snapshots: null,          // append only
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

/** The store for one brand. `supabase` forces a back end (tests pass false). */
export function loopStore({ slug, supabase = hasSupabase() } = {}) {
  if (!slug) throw new Error('loopStore needs the brand slug');
  return supabase ? supabaseBackend(slug) : jsonBackend(slug);
}
