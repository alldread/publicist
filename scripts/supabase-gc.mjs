#!/usr/bin/env node
/**
 * supabase-gc.mjs: delete old files from the media bucket.
 *
 * The bucket is only a hand off: Buffer keeps the public URL of each video or image and
 * fetches it when the post publishes. After that the file is not needed (the keeper copy is
 * in the Drive archive), so anything older than the time to live is removed. Files are stored
 * under a folder per upload day (YYYY-MM-DD/), and whole days are removed at once.
 *
 * Usage: supabase-gc.mjs [--days N] [--dry-run]
 * --days defaults to SUPABASE_TTL_DAYS in the env file, else 30. Keep it longer than your
 * longest posting window: a draft that publishes after its media is deleted will fail.
 */
import { requireKey, getKey, wantsHelp } from '../lib/env.mjs';

const argv = process.argv.slice(2);
if (wantsHelp(argv)) { console.log('usage: supabase-gc.mjs [--days N] [--dry-run]'); process.exit(0); }
const dryRun = argv.includes('--dry-run');
const daysArg = (() => { const i = argv.indexOf('--days'); return i >= 0 ? Number(argv[i + 1]) : null; })();
const days = daysArg || Number(getKey('SUPABASE_TTL_DAYS', '30'));
if (!(days >= 1)) { console.error('error: --days must be 1 or more'); process.exit(1); }

const BASE = requireKey('SUPABASE_URL').replace(/\/$/, '');
const KEY = requireKey('SUPABASE_SERVICE_KEY');
const BUCKET = getKey('SUPABASE_BUCKET', 'social-machine');
const H = { Authorization: `Bearer ${KEY}`, apikey: KEY, 'Content-Type': 'application/json' };

const cutoff = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);

async function listFolders() {
  const res = await fetch(`${BASE}/storage/v1/object/list/${BUCKET}`, {
    method: 'POST', headers: H, body: JSON.stringify({ prefix: '', limit: 1000 }),
  });
  if (!res.ok) throw new Error(`list HTTP ${res.status}`);
  // the top level returns the day folders as entries with a null id
  return (await res.json()).filter(o => o.id === null).map(o => o.name);
}
async function listObjects(prefix) {
  const res = await fetch(`${BASE}/storage/v1/object/list/${BUCKET}`, {
    method: 'POST', headers: H, body: JSON.stringify({ prefix: prefix + '/', limit: 1000 }),
  });
  if (!res.ok) throw new Error(`list HTTP ${res.status}`);
  return (await res.json()).filter(o => o.id !== null).map(o => `${prefix}/${o.name}`);
}
async function remove(paths) {
  const res = await fetch(`${BASE}/storage/v1/object/${BUCKET}`, {
    method: 'DELETE', headers: H, body: JSON.stringify({ prefixes: paths }),
  });
  if (!res.ok) throw new Error(`delete HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

try {
  const folders = await listFolders();
  const stale = folders.filter(f => /^\d{4}-\d{2}-\d{2}$/.test(f) && f < cutoff);
  if (!stale.length) { console.log(`nothing older than ${cutoff} (time to live ${days} days)`); process.exit(0); }
  let total = 0;
  for (const f of stale) {
    const objs = await listObjects(f);
    if (!objs.length) continue;
    total += objs.length;
    if (dryRun) { console.log(`would delete ${objs.length} from ${f}/`); continue; }
    await remove(objs);
    console.log(`deleted ${objs.length} from ${f}/`);
  }
  console.log(`${dryRun ? 'would remove' : 'removed'} ${total} file(s) older than ${cutoff}`);
} catch (e) {
  console.error(`error: ${e.message}`); process.exit(1);
}
