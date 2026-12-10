/**
 * host.mjs: put a local file somewhere public for a few days, so a platform that only takes a link
 * (Instagram's API, Buffer) can fetch it. The same Supabase bucket buffer-push.mjs uses:
 * SUPABASE_URL, SUPABASE_SERVICE_KEY and SUPABASE_BUCKET in the env file. scripts/supabase-gc.mjs
 * removes old files after SUPABASE_TTL_DAYS.
 *
 *   import { hostMedia } from './host.mjs';
 *   const url = await hostMedia('/path/clip.mp4', { dryRun });   // dry run: a placeholder, nothing uploaded
 */
import fs from 'node:fs';
import path from 'node:path';
import { getKey } from '../../lib/env.mjs';

export const MIME = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4' };

export async function hostMedia(src, { dryRun = false } = {}) {
  if (/^https?:\/\//.test(src)) return src;
  if (!fs.existsSync(src)) throw new Error(`media not found: ${src}`);
  const ext = path.extname(src).toLowerCase();
  if (!MIME[ext]) throw new Error(`unsupported media type "${ext}" (${path.basename(src)})`);
  if (dryRun) return `<would upload ${path.basename(src)}, ${(fs.statSync(src).size / 1e6).toFixed(1)} MB>`;
  const supaUrl = getKey('SUPABASE_URL').replace(/\/$/, '');
  const supaKey = getKey('SUPABASE_SERVICE_KEY');
  const bucket = getKey('SUPABASE_BUCKET', 'social-machine');
  if (!supaUrl || !supaKey) throw new Error(`cannot host "${path.basename(src)}": set SUPABASE_URL and SUPABASE_SERVICE_KEY in the env file, or pass an https link`);
  const key = `${new Date().toISOString().slice(0, 10)}/${Date.now()}-${path.basename(src)}`.replace(/\s+/g, '_');
  const res = await fetch(`${supaUrl}/storage/v1/object/${bucket}/${encodeURI(key)}`, {
    method: 'POST', headers: { Authorization: `Bearer ${supaKey}`, 'Content-Type': MIME[ext], 'x-upsert': 'true' }, body: fs.readFileSync(src),
  });
  if (!res.ok) throw new Error(`media upload failed (HTTP ${res.status}): ${(await res.text()).slice(0, 200)}`);
  return `${supaUrl}/storage/v1/object/public/${bucket}/${encodeURI(key)}`;
}
