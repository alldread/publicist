#!/usr/bin/env node
/**
 * vimeo.mjs: pull a client's call recordings, transcripts and media from the Vimeo
 * API (v3.4). Reads VIMEO_ACCESS_TOKEN from the social-machine env file. Mirrors riverside.mjs.
 *
 * The recordings live in one Vimeo folder (a "project" in API terms). With --client <slug>
 * the folder id comes from the env variable the project names in sources.coaching.folder_id_env;
 * without it, from VIMEO_FOLDER_ID (or --folder=ID). Downloads must be enabled on the videos.
 * Progressive `files` links support HTTP range, so ffmpeg can seek a clip window without
 * downloading the whole video.
 *
 * Commands:
 *   list [--folder=ID] [--limit=N] [--json]
 *       Videos in the folder (newest first). Shows id, date, duration,
 *       and whether a transcript (text track) exists.
 *
 *   get <id> [--json]
 *       Full video detail.
 *
 *   transcript <id> [--type=vtt|txt] [--out=PATH]
 *       Download the active auto-caption track (VTT). --type=txt strips the cue
 *       numbers/timestamps to plain text. Saved under the cache dir; prints path.
 *
 *   signed-url <id> [--quality=hd|sd]
 *       Resolve a short-lived progressive (mp4) file URL for ffmpeg seek + clip.
 *
 *   download <id> [--quality=hd|sd|smallest] [--out=PATH]
 *       Stream a progressive file to disk (default smallest, e.g. for Whisper).
 *
 * Auth = `Authorization: bearer <token>`; version pinned to 3.4.
 */
import { requireKey, getKey, cacheDir, clientSlug, loadProject, projectKey, wantsHelp } from '../lib/env.mjs';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const API = 'https://api.vimeo.com';
const USAGE = 'usage: vimeo.mjs <list|get|transcript|signed-url|download> [--client <slug>] [...]';
if (wantsHelp() || !process.argv[2]) { console.log(USAGE); process.exit(wantsHelp() ? 0 : 1); }
const TOKEN = requireKey('VIMEO_ACCESS_TOKEN');
const HEADERS = {
  Authorization: `bearer ${TOKEN}`,
  Accept: 'application/vnd.vimeo.*+json;version=3.4',
};

// ---- CLI parsing ----
const argv = process.argv.slice(2);
const cmd = argv[0];
const positionals = argv.slice(1).filter((a, i, arr) => !a.startsWith('--') && arr[i - 1] !== '--client');
function flag(name, def) {
  const i = argv.findIndex(x => x === `--${name}` || x.startsWith(`--${name}=`));
  if (i === -1) return def;
  const a = argv[i];
  if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  const next = argv[i + 1];
  if (next != null && !next.startsWith('--')) return next;
  return true;
}

async function api(pathOrUrl) {
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${API}${pathOrUrl}`;
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} for ${url}\n${body.slice(0, 400)}`);
  }
  return res.json();
}

function ensureDir(p) { fs.mkdirSync(p, { recursive: true }); }
function idOf(v) { return (v.uri || '').split('/').pop(); }
function coachingDir() { const d = path.join(cacheDir(), 'coaching'); ensureDir(d); return d; }

// ---- enumerate a folder (paginated) ----
const LIST_FIELDS = 'uri,name,created_time,duration,metadata.connections.texttracks.total,privacy.download';
async function listFolder(folder, limit) {
  let url = `/me/projects/${folder}/videos?per_page=100&sort=date&direction=desc&fields=${LIST_FIELDS}`;
  const out = [];
  while (url && (!limit || out.length < limit)) {
    const data = await api(url);
    out.push(...(data.data || []));
    url = data.paging?.next || null;
  }
  return limit ? out.slice(0, limit) : out;
}

// ---- commands ----
async function cmdList() {
  let folder = flag('folder');
  if (!folder && clientSlug()) folder = projectKey(await loadProject(), 'sources.coaching.folder_id_env');
  if (!folder) folder = getKey('VIMEO_FOLDER_ID');
  if (!folder) throw new Error('no Vimeo folder: pass --folder=ID, or --client <slug> with sources.coaching.folder_id_env set, or VIMEO_FOLDER_ID in the env file');
  const limit = flag('limit') ? Number(flag('limit')) : null;
  const items = await listFolder(folder, limit);
  if (flag('json')) { console.log(JSON.stringify(items, null, 2)); return; }
  console.log(`${items.length} videos in the folder (newest first):\n`);
  for (const v of items) {
    const tx = (v.metadata?.connections?.texttracks?.total || 0) > 0 ? 'transcript' : 'no-transcript';
    console.log(`  ${(v.created_time || '').slice(0, 10)}  ${Math.round((v.duration || 0) / 60)}min  [${tx}]  ${v.name}`);
    console.log(`    id: ${idOf(v)}`);
  }
}

async function cmdGet() {
  const id = positionals[0];
  if (!id) throw new Error('usage: vimeo.mjs get <id>');
  const v = await api(`/videos/${id}`);
  if (flag('json')) { console.log(JSON.stringify(v, null, 2)); return; }
  console.log(`${v.name}  (${(v.created_time || '').slice(0, 10)})`);
  console.log(`duration: ${Math.round((v.duration || 0) / 60)}min   privacy.download: ${v.privacy?.download}`);
  console.log(`text tracks: ${v.metadata?.connections?.texttracks?.total ?? '?'}`);
  console.log(`files: ${(v.files || []).map(f => f.quality).join(', ') || 'none (need video_files scope)'}`);
}

// VTT -> plain text (drop WEBVTT header, numeric cue ids, timestamp lines)
function vttToText(vtt) {
  const lines = vtt.split(/\r?\n/);
  const out = [];
  for (const ln of lines) {
    const t = ln.trim();
    if (!t || t === 'WEBVTT' || /^\d+$/.test(t) || /-->/.test(t) || t.startsWith('NOTE')) continue;
    out.push(t);
  }
  return out.join(' ') + '\n';
}

async function fetchActiveTrack(id) {
  const tt = await api(`/videos/${id}/texttracks`);
  const tracks = tt.data || [];
  if (!tracks.length) return null;
  return tracks.find(t => t.active) || tracks[0];
}

async function cmdTranscript() {
  const id = positionals[0];
  if (!id) throw new Error('usage: vimeo.mjs transcript <id> [--type=vtt|txt]');
  const type = (flag('type', 'vtt') || 'vtt').toLowerCase();
  const track = await fetchActiveTrack(id);
  if (!track) throw new Error(`no text track for ${id} (needs Whisper backfill)`);
  const res = await fetch(track.link); // caption link is pre-signed, no auth
  if (!res.ok) throw new Error(`transcript download HTTP ${res.status}`);
  let text = await res.text();
  if (type === 'txt') text = vttToText(text);
  let out = flag('out');
  if (!out) { out = path.join(coachingDir(), 'transcripts', `${id}.${type}`); ensureDir(path.dirname(out)); }
  await fsp.writeFile(out, text);
  console.log(out);
}

// pick a progressive (mp4) file; quality 'hd'|'sd'|'smallest'
function pickFile(v, quality) {
  const prog = (v.files || []).filter(f => f.quality !== 'hls' && f.link);
  if (!prog.length) throw new Error(`no progressive files (have: ${(v.files || []).map(f => f.quality).join(', ') || 'none'}) — needs video_files scope/plan`);
  if (quality === 'smallest') {
    return prog.slice().sort((a, b) => (a.size || a.height || 0) - (b.size || b.height || 0))[0];
  }
  return prog.find(f => f.quality === quality) || prog.find(f => f.quality === 'hd') || prog[0];
}

async function cmdSignedUrl() {
  const id = positionals[0];
  if (!id) throw new Error('usage: vimeo.mjs signed-url <id> [--quality=hd|sd]');
  const v = await api(`/videos/${id}?fields=files`);
  const file = pickFile(v, flag('quality', 'hd'));
  console.log(file.link);
}

async function cmdDownload() {
  const id = positionals[0];
  if (!id) throw new Error('usage: vimeo.mjs download <id> [--quality=hd|sd|smallest]');
  const v = await api(`/videos/${id}?fields=name,files`);
  const file = pickFile(v, flag('quality', 'smallest'));
  let out = flag('out');
  if (!out) { out = path.join(coachingDir(), 'video', `${id}_${file.quality}.mp4`); ensureDir(path.dirname(out)); }
  process.stderr.write(`downloading ${file.quality}${file.size ? ` (${(file.size / 1e6).toFixed(0)} MB)` : ''}...\n`);
  const res = await fetch(file.link);
  if (!res.ok) throw new Error(`download HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(out));
  console.log(out);
}

const commands = { list: cmdList, get: cmdGet, transcript: cmdTranscript, 'signed-url': cmdSignedUrl, download: cmdDownload };
(async () => {
  const fn = commands[cmd];
  if (!fn) { console.error(USAGE); process.exit(1); }
  try { await fn(); }
  catch (e) { console.error(`error: ${e.message}`); process.exit(1); }
})();
