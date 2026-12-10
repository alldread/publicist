#!/usr/bin/env node
/**
 * latest.mjs: the "newest episode" pointer. One small JSON file that answers "what is the newest public
 * episode right now?", so a page, a link in bio or a keyword reply can always send people to the newest
 * episode without anyone editing a link.
 *
 * Where the answer comes from, in order:
 *   1. The podcast host (Captivate). The newest episode that is Published, a full episode (not a trailer
 *      or a bonus) and dated in the past wins; ties go to the higher episode number.
 *   2. Its YouTube id, from the publish map release.mjs writes when it stages an episode.
 *   3. Whether that video is public yet, read with `youtube.mjs status <id>` (optional: when it cannot be
 *      read, the pointer says not public and links the channel instead).
 *
 *   latest.mjs run --client <slug> [--force]      refresh; write the file, and upload it when it changed
 *   latest.mjs run --client <slug> --dry-run      print the pointer; writes and uploads nothing
 *   latest.mjs show --client <slug>               print the saved pointer
 *   --from <episodes.json>                         read the episode list from a file (a saved `captivate.mjs
 *                                                  list-episodes --json`) instead of asking Captivate
 *
 * Output: <cache>/<brand>/podcast/latest-episode.json. When SUPABASE_URL and SUPABASE_SERVICE_KEY are set, it
 * is also put in the public bucket at podcast/<brand>/latest-episode.json (only when the content changed, plus
 * a heartbeat every 6 hours so its updatedAt stays fresh). Links come from brand.yaml podcast.links.
 * A hard failure writes nothing, so a page keeps the last good pointer.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getKey, loadProject, projectGet, clientSlug, cacheDir, wantsHelp } from '../../../lib/env.mjs';
import { jsonStore } from '../../../lib/store.mjs';

const SELF = path.dirname(fileURLToPath(import.meta.url));
const USAGE = 'usage: latest.mjs <run|show> --client <slug> [--dry-run] [--force] [--from <episodes.json>]';
export const PUBLISHED_STATUS = 'Published';
export const FULL_TYPE = 'full';
const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/** A Captivate date as ms. A date with no zone is read as UTC. */
export function parseDate(v) {
  if (v == null || v === '') return NaN;
  let s = String(v).trim().replace(/\//g, '-');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) s += 'T00:00:00Z';
  else if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(s)) s = s.replace(' ', 'T') + 'Z';
  return Date.parse(s);
}
/** The live episodes, newest first. Throws when the host's words for status or type look changed. */
export function pickLive(episodes, now = Date.now()) {
  const statuses = [...new Set(episodes.map(e => String(e.status)))];
  if (!statuses.includes(PUBLISHED_STATUS)) throw new Error(`no episode has status "${PUBLISHED_STATUS}" (saw: ${statuses.join(', ')}); the host may have changed its words`);
  const live = episodes.filter(e => e.status === PUBLISHED_STATUS && (e.episode_type || FULL_TYPE) === FULL_TYPE && parseDate(e.published_date) <= now);
  live.sort((a, b) => (parseDate(b.published_date) - parseDate(a.published_date)) || ((Number(b.episode_number) || 0) - (Number(a.episode_number) || 0)));
  if (!live.length) throw new Error('no published full episode with a date in the past');
  return live;
}
const clean = t => String(t || '').replace(/\s+/g, ' ').trim();
const stable = v => Array.isArray(v) ? `[${v.map(stable).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}` : JSON.stringify(v);

export function buildPointer(ep, live, yt, links = {}, channelUrl = null) {
  return {
    episode_number: Number(ep.episode_number), title: clean(ep.title), published_date: ep.published_date, captivate_id: ep.id, media_url: ep.media_url || null,
    youtube_id: yt.id, youtube_public: yt.public,
    links: { ...links, youtube: yt.public ? `https://www.youtube.com/watch?v=${yt.id}` : (channelUrl || null) },
    recent: live.slice(0, 5).map(e => ({ episode_number: Number(e.episode_number), title: clean(e.title), published_date: e.published_date })),
  };
}

async function main() {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv)) { console.log(USAGE); return; }
  const cmd = argv.find((a, i) => !a.startsWith('--') && !(i > 0 && ['--client', '--from'].includes(argv[i - 1]))) || 'run';
  const DRY = argv.includes('--dry-run'), FORCE = argv.includes('--force');
  const fi = argv.indexOf('--from'); const from = fi >= 0 ? argv[fi + 1] : null;
  const project = await loadProject(clientSlug(argv));
  const slug = project.slug;
  const dir = path.join(cacheDir(slug), 'podcast');
  const local = path.join(dir, 'latest-episode.json');
  const log = (...a) => process.stderr.write(`[latest] ${a.join(' ')}\n`);
  if (cmd === 'show') { if (!fs.existsSync(local)) throw new Error(`no pointer yet at ${local}`); process.stdout.write(fs.readFileSync(local, 'utf8')); return; }
  if (cmd !== 'run') throw new Error(USAGE);

  let dump;
  if (from) dump = JSON.parse(fs.readFileSync(from, 'utf8'));
  else {
    const r = spawnSync(process.execPath, [path.join(SELF, 'captivate.mjs'), 'list-episodes', '--json', '--client', slug, ...(DRY ? [] : ['--fresh'])], { encoding: 'utf8', maxBuffer: 1 << 28 });
    if (r.status !== 0) throw new Error(`could not read the episode list: ${(r.stderr || '').trim().split('\n').pop()}`);
    dump = JSON.parse(r.stdout);
  }
  const live = pickLive(dump.episodes || []);
  const ep = live[0];
  const map = jsonStore('podcast-publish-map', { slug }).read({});
  const ytId = YT_ID_RE.test(String(map[ep.id] || '')) ? map[ep.id] : null;
  let isPublic = false;
  const yt = path.join(SELF, '..', 'youtube.mjs');
  if (ytId && fs.existsSync(yt)) {
    const r = spawnSync(process.execPath, [yt, 'status', ytId, '--client', slug], { encoding: 'utf8' });
    try { isPublic = JSON.parse(r.stdout).privacyStatus === 'public'; } catch { log(`could not read the YouTube status of ${ytId}; treated as not public`); }
  }
  const pointer = buildPointer(ep, live, { id: ytId, public: isPublic }, projectGet(project, 'podcast.links', {}) || {}, projectGet(project, 'podcast.youtube.channel_url', null));
  const prev = (() => { try { return JSON.parse(fs.readFileSync(local, 'utf8')); } catch { return null; } })();
  const prevBody = prev ? (({ updatedAt, ...rest }) => rest)(prev) : null;
  const changed = !prevBody || stable(prevBody) !== stable(pointer);
  const summary = `episode ${pointer.episode_number} "${pointer.title}" youtube=${pointer.youtube_id || 'none'} public=${pointer.youtube_public ? 'yes' : 'no'}`;
  if (DRY) { console.log(JSON.stringify({ ...pointer, updatedAt: new Date().toISOString() }, null, 2)); log(`dry run: ${changed ? 'CHANGED' : 'unchanged'}; nothing written or uploaded`); return; }
  const heartbeat = Date.now() - (Date.parse(prev?.updatedAt || '') || 0) > 6 * 3600000;
  if (!changed && !FORCE && !heartbeat) { console.log(`${summary} -> unchanged`); return; }
  const body = JSON.stringify({ ...pointer, updatedAt: new Date().toISOString() }, null, 2);
  const url = getKey('SUPABASE_URL').replace(/\/$/, ''), key = getKey('SUPABASE_SERVICE_KEY');
  if (url && key) {   // upload BEFORE writing locally, so a failed upload is retried next run
    const bucket = getKey('SUPABASE_BUCKET', 'social-machine'), objKey = `podcast/${slug}/latest-episode.json`;
    const res = await fetch(`${url}/storage/v1/object/${bucket}/${objKey}`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'x-upsert': 'true', 'cache-control': 'no-store, max-age=0' }, body });
    if (!res.ok) throw new Error(`upload failed (HTTP ${res.status})`);
    log(`uploaded to the public bucket at ${objKey}`);
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(local, body + '\n');
  console.log(`${summary} -> ${changed ? 'written' : 'refreshed'}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(`[latest] error: ${e.message}`); process.exit(1); });
}
