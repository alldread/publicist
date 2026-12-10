import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasSupabase, jsonStore, sb, sbSelect, sbUpsert, inList } from '../../lib/store.mjs';
import { wantsHelp } from '../../lib/env.mjs';

export const TABLES = Object.freeze({
  clicks: 'funnel_clicks',
  pageviews: 'funnel_pageviews',
  dms: 'funnel_dm_events',
  leads: 'funnel_leads',
  inquiries: 'funnel_inquiries',
  posts: 'funnel_posts',
  daily: 'funnel_post_daily',
  comments: 'funnel_ig_comments',
  account: 'funnel_ig_account_daily',
});

export const eq = (col, val) => ({ filter: `${col}=eq.${encodeURIComponent(val)}`, where: (r) => String(r[col]) === String(val) });
export const and = (...fs) => ({ filter: fs.map((f) => f.filter).join('&'), where: (r) => fs.every((f) => f.where(r)) });
export const inValues = (col, vals) => ({ filter: `${col}=${inList(vals)}`, where: (r) => vals.map(String).includes(String(r[col])) });

function localDb(slug) {
  const store = (name) => jsonStore(`funnel-db-${name}`, { slug });
  const rows = (name) => store(name).read({ rows: [] }).rows || [];
  const save = (name, list) => store(name).write({ rows: list });
  return {
    remote: false,
    where: () => `local files under ${path.dirname(store('x').file)}`,
    async select(name, { where } = {}) { const r = rows(name); return where ? r.filter(where) : r; },
    async upsert(name, list, keys) {
      const all = rows(name);
      const k = (r) => keys.map((c) => String(r[c])).join('|');
      const at = new Map(all.map((r, i) => [k(r), i]));
      for (const r of list) { const i = at.get(k(r)); if (i === undefined) { at.set(k(r), all.length); all.push({ ...r }); } else all[i] = { ...all[i], ...r }; }
      save(name, all);
      return list.length;
    },
    async insert(name, list) { save(name, [...rows(name), ...list]); return list.length; },
    async patch(name, { where }, body) {
      const all = rows(name); let n = 0;
      for (const r of all) if (where(r)) { Object.assign(r, body); n++; }
      if (n) save(name, all);
      return n;
    },
    async remove(name, { where }) {
      const all = rows(name); const keep = all.filter((r) => !where(r));
      if (keep.length !== all.length) save(name, keep);
      return all.length - keep.length;
    },
  };
}

function remoteDb() {
  return {
    remote: true,
    where: () => 'Supabase',
    async select(name, { query = '', where } = {}) {
      const r = await sbSelect(`${TABLES[name]}?select=*${query ? `&${query}` : ''}`);
      return where ? r.filter(where) : r;
    },
    async upsert(name, list, keys) { return sbUpsert(TABLES[name], list, keys.join(',')); },
    async insert(name, list) {
      for (let i = 0; i < list.length; i += 200) await sb('POST', TABLES[name], { body: list.slice(i, i + 200), prefer: 'return=minimal' });
      return list.length;
    },
    async patch(name, { filter }, body) {
      const { data } = await sb('PATCH', `${TABLES[name]}?${filter}`, { body, prefer: 'return=representation' });
      return Array.isArray(data) ? data.length : 0;
    },
    async remove(name, { filter }) {
      const { data } = await sb('DELETE', `${TABLES[name]}?${filter}`, { prefer: 'return=representation' });
      return Array.isArray(data) ? data.length : 0;
    },
  };
}

export function openDb(slug) {
  if (process.env.FUNNEL_DB === 'local' || !hasSupabase()) return localDb(slug);
  return remoteDb();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2).filter((a, i, all) => a !== '--client' && all[i - 1] !== '--client');
  const USAGE = `usage: node db.mjs where | import <table> <rows.json> [--client <slug>]
  where   says whether the funnel tables are in Supabase or in local files
  import  adds rows from a JSON array (an export from your site or ManyChat) to a local table.
          tables: ${Object.keys(TABLES).join(', ')}`;
  if (wantsHelp() || !argv.length) { console.log(USAGE); process.exit(0); }
  const db = openDb();
  if (argv[0] === 'where') console.log(db.where());
  else if (argv[0] === 'import') {
    const [, table, file] = argv;
    if (!TABLES[table]) { console.error(USAGE); process.exit(1); }
    if (db.remote) { console.error('Supabase is set up: import rows there with the Supabase table editor instead (this keeps the database the one source).'); process.exit(1); }
    const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(rows)) { console.error('the file must hold a JSON array of rows'); process.exit(1); }
    console.log(`imported ${await db.insert(table, rows)} rows into ${table} (${db.where()})`);
  } else { console.error(USAGE); process.exit(1); }
}
