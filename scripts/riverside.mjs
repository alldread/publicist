#!/usr/bin/env node
import { requireKey, getKey, cacheDir, clientSlug, loadProject, projectKey, wantsHelp } from '../lib/env.mjs';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const API = 'https://platform.riverside.fm/api/v3';
const USAGE = 'usage: riverside.mjs <list|get|transcript|download|signed-url|tracks|edits|exports|download-export> [--client <slug>] [...]';
if (wantsHelp() || !process.argv[2]) { console.log(USAGE); process.exit(wantsHelp() ? 0 : 1); }
const KEY = requireKey('RIVERSIDE_API_KEY');
const AUTH = { Authorization: `Bearer ${KEY}` };

let clientStudio = null;
async function defaultStudio() {
  if (clientStudio === null) {
    clientStudio = '';
    if (clientSlug()) clientStudio = projectKey(await loadProject(), 'sources.podcast.studio_id_env') || '';
    if (!clientStudio) clientStudio = getKey('RIVERSIDE_STUDIO_ID');
  }
  return clientStudio;
}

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
  const res = await fetch(url, { headers: AUTH });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} for ${url}\n${body.slice(0, 500)}`);
  }
  return res.json();
}

function ensureDir(p) { fs.mkdirSync(p, { recursive: true }); }

function slugify(s) {
  return (s || 'recording').normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '_').slice(0, 60);
}

async function cmdList() {
  const days = Number(flag('days', 30));
  const limit = Number(flag('limit', 20));
  const studio = flag('all') ? null : (flag('studio') || await defaultStudio());
  const since = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
  const params = new URLSearchParams({ page: '0', start_date: since });
  if (studio) params.set('studioId', studio);

  const collected = [];
  let page = 0;
  while (collected.length < limit) {
    params.set('page', String(page));
    const data = await api(`/recordings?${params.toString()}`);
    const rows = data.data || [];
    collected.push(...rows);
    if (!data.next_page_url || rows.length === 0 || page + 1 >= (data.total_pages || 1)) break;
    page++;
  }
  const items = collected.slice(0, limit);

  if (flag('json')) { console.log(JSON.stringify(items, null, 2)); return; }

  console.log(`Recent recordings (since ${since}${studio ? `, studio ${studio}` : ', all studios'}):\n`);
  for (const r of items) {
    const composed = (r.tracks || []).find(t => t.type === 'all_participants');
    const vid = composed ? composed.status : 'n/a';
    console.log(`  ${r.created_date?.slice(0, 10)}  [${r.status}]  ${r.name}`);
    console.log(`    id: ${r.recording_id}   studio: ${r.studio_name}   composed: ${vid}`);
  }
  console.log(`\n${items.length} shown. Use: riverside.mjs get <id>  |  transcript <id>  |  download <id>`);
}

async function cmdGet() {
  const id = positionals[0];
  if (!id) throw new Error('usage: riverside.mjs get <recording_id>');
  const rec = await api(`/recordings/${id}`);
  if (flag('json')) { console.log(JSON.stringify(rec, null, 2)); return; }
  console.log(`${rec.name}  (${rec.created_date})`);
  console.log(`status: ${rec.status}   studio: ${rec.studio_name}`);
  console.log(`transcription: ${rec.transcription?.status || 'none'}  formats: ${(rec.transcription?.files || []).map(f => f.type).join(', ') || '-'}`);
  console.log('tracks:');
  for (const t of rec.tracks || []) {
    const kinds = (t.files || []).map(f => f.type).join(', ');
    console.log(`  - ${t.type}${t.track_name ? ` (${t.track_name})` : ''}  [${t.status}]  ${kinds || 'no files yet'}`);
  }
}

async function cmdTranscript() {
  const id = positionals[0];
  if (!id) throw new Error('usage: riverside.mjs transcript <recording_id> [--type=txt|srt]');
  const type = (flag('type', 'txt') || 'txt').toLowerCase();
  const rec = await api(`/recordings/${id}`);
  if (rec.transcription?.status !== 'done') {
    throw new Error(`transcription not ready (status: ${rec.transcription?.status || 'none'})`);
  }
  const file = (rec.transcription.files || []).find(f => f.type === type);
  if (!file) throw new Error(`no ${type} transcript available (have: ${(rec.transcription.files || []).map(f => f.type).join(', ')})`);

  const res = await fetch(file.download_url, { headers: AUTH });
  if (!res.ok) throw new Error(`transcript download HTTP ${res.status}`);
  const text = await res.text();

  let out = flag('out');
  if (!out) {
    const dir = path.join(cacheDir(), 'transcripts');
    ensureDir(dir);
    out = path.join(dir, `${rec.created_date?.slice(0, 10)}_${slugify(rec.name)}.${type}`);
  }
  await fsp.writeFile(out, text);
  console.log(out);
}

function pickVideoFile(rec, trackPref) {
  let track;
  if (trackPref === 'composed') {
    track = (rec.tracks || []).find(t => t.type === 'all_participants');
  } else if (trackPref === 'participant') {
    track = (rec.tracks || []).find(t => t.type === 'participant' && (t.files || []).some(f => f.type === 'raw_video'));
  } else {
    const want = trackPref.toLowerCase();
    track = (rec.tracks || []).find(t => t.type === 'participant' && (t.track_name || '').toLowerCase().includes(want));
    if (!track) throw new Error(`no participant matching "${trackPref}" (have: ${(rec.tracks || []).filter(t => t.type === 'participant').map(t => t.track_name).join(', ')})`);
  }
  if (!track) throw new Error(`no ${trackPref} track found`);
  if (track.status !== 'done') {
    throw new Error(`${trackPref} track not ready (status: ${track.status}). The composed episode video can take a while after recording ends; try --track=participant or wait.`);
  }
  const videoTypes = ['cloud_recording', 'raw_video'];
  const files = track.files || [];
  const file = videoTypes.map(t => files.find(f => f.type === t)).find(Boolean)
    || files.find(f => /video|recording/.test(f.type || ''));
  if (!file) throw new Error(`no video file in ${trackPref} track (have: ${files.map(f => f.type).join(', ')})`);
  return file;
}

async function resolveSignedUrl(apiDownloadUrl) {
  const res = await fetch(apiDownloadUrl, { headers: AUTH, redirect: 'manual' });
  const loc = res.headers.get('location');
  if (res.status >= 300 && res.status < 400 && loc) return loc;
  if (res.ok) return apiDownloadUrl;
  throw new Error(`could not resolve signed URL (HTTP ${res.status})`);
}

async function cmdSignedUrl() {
  const id = positionals[0];
  if (!id) throw new Error('usage: riverside.mjs signed-url <recording_id> [--track=composed|participant] [--participant "Name"]');
  const trackPref = flag('participant') || flag('track', 'composed');
  const rec = await api(`/recordings/${id}`);
  const file = pickVideoFile(rec, trackPref);
  const signed = await resolveSignedUrl(file.download_url);
  console.log(signed);
}

async function cmdTracks() {
  const id = positionals[0];
  if (!id) throw new Error('usage: riverside.mjs tracks <recording_id>');
  const rec = await api(`/recordings/${id}`);
  for (const t of rec.tracks || []) {
    if (t.type === 'participant') console.log(`participant: ${t.track_name}  [${t.status}]`);
    else console.log(`${t.type}  [${t.status}]`);
  }
}

async function listPaged(resource, { projectId, studioId, limit = 20, keep = () => true }) {
  const params = new URLSearchParams();
  if (projectId) params.set('projectId', projectId);
  else if (studioId) params.set('studioId', studioId);
  const collected = [];
  let page = 1;
  while (collected.length < limit) {
    params.set('page', String(page));
    const data = await api(`/${resource}?${params.toString()}`);
    const rows = data.data || [];
    collected.push(...rows.filter(keep));
    if (rows.length === 0 || page >= (data.total_pages || 1)) break;
    page++;
  }
  return collected.slice(0, limit);
}

async function editScope() {
  const recId = flag('recording');
  if (recId) {
    const rec = await api(`/recordings/${recId}`);
    return { projectId: rec.project_id, studioId: null };
  }
  const projectId = flag('project');
  if (projectId) return { projectId, studioId: null };
  return { projectId: null, studioId: flag('all') ? null : (flag('studio') || await defaultStudio()) };
}

async function cmdEdits() {
  const limit = Number(flag('limit', 20));
  const scope = await editScope();
  const items = await listPaged('edits', { ...scope, limit });

  if (flag('json')) { console.log(JSON.stringify(items, null, 2)); return; }

  const where = scope.projectId ? `project ${scope.projectId}` : scope.studioId ? `studio ${scope.studioId}` : 'all studios';
  console.log(`Edits (${where}):\n`);
  for (const e of items) {
    console.log(`  ${e.created_date?.slice(0, 10)}  [${e.status}]  ${e.name}`);
    console.log(`    clip: ${e.clip_id}   project: ${e.project_id}`);
  }
  console.log(`\n${items.length} shown. Exported edits appear in: riverside.mjs exports`);
}

async function cmdExports() {
  const limit = Number(flag('limit', 20));
  const type = flag('type');
  const scope = await editScope();
  const keep = type ? (x => x.type === type) : () => true;
  const items = await listPaged('exports', { ...scope, limit, keep });

  if (flag('json')) { console.log(JSON.stringify(items, null, 2)); return; }

  const where = scope.projectId ? `project ${scope.projectId}` : scope.studioId ? `studio ${scope.studioId}` : 'all studios';
  console.log(`Exports (${where}${type ? `, ${type} only` : ''}):\n`);
  for (const x of items) {
    console.log(`  ${x.created_date?.slice(0, 10)}  [${x.status}]  ${x.name}  (${x.type} ${x.quality})`);
    console.log(`    export: ${x.export_id}   project: ${x.project_name}${x.error ? `   error: ${x.error}` : ''}`);
  }
  console.log(`\n${items.length} shown. Use: riverside.mjs download-export <export_id>`);
}

async function cmdDownloadExport() {
  const id = positionals[0];
  if (!id) throw new Error('usage: riverside.mjs download-export <export_id> [--out=PATH]');
  const x = await api(`/exports/${id}`);
  if (x.status !== 'ready' || !x.download_url) {
    throw new Error(`export "${x.name}" is not ready (status: ${x.status}${x.error ? `, error: ${x.error}` : ''})`);
  }

  let out = flag('out');
  if (!out) {
    const dir = path.join(cacheDir(), 'video');
    ensureDir(dir);
    const ext = x.type === 'audio' ? 'mp3' : 'mp4';
    out = path.join(dir, `${x.created_date?.slice(0, 10)}_${slugify(x.name)}_${x.type}.${ext}`);
  }
  process.stderr.write(`downloading export "${x.name}" (${x.type} ${x.quality})...\n`);
  const res = await fetch(x.download_url, { headers: AUTH });
  if (!res.ok) throw new Error(`export download HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(out));
  console.log(out);
}

async function cmdDownload() {
  const id = positionals[0];
  if (!id) throw new Error('usage: riverside.mjs download <recording_id> [--track=composed|participant]');
  const trackPref = flag('track', 'composed');
  const rec = await api(`/recordings/${id}`);
  const file = pickVideoFile(rec, trackPref);

  let out = flag('out');
  if (!out) {
    const dir = path.join(cacheDir(), 'video');
    ensureDir(dir);
    out = path.join(dir, `${rec.created_date?.slice(0, 10)}_${slugify(rec.name)}_${trackPref}.mp4`);
  }
  process.stderr.write(`downloading ${file.file_name || 'video'} (${file.size ? (file.size / 1e6).toFixed(0) + ' MB' : 'size unknown'})...\n`);
  const res = await fetch(file.download_url, { headers: AUTH });
  if (!res.ok) throw new Error(`video download HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(out));
  console.log(out);
}

const commands = { list: cmdList, get: cmdGet, transcript: cmdTranscript, download: cmdDownload, 'signed-url': cmdSignedUrl, tracks: cmdTracks, edits: cmdEdits, exports: cmdExports, 'download-export': cmdDownloadExport };

(async () => {
  const fn = commands[cmd];
  if (!fn) {
    console.error(USAGE);
    process.exit(1);
  }
  try {
    await fn();
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(1);
  }
})();
