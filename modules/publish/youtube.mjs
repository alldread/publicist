#!/usr/bin/env node
/**
 * youtube.mjs: everything Social Machine does on YouTube, straight through the YouTube Data API v3
 * (no extra packages: plain HTTPS calls). Long videos, podcast episodes, thumbnails, the launch hour
 * swap, and reading and answering comments.
 *
 * One time setup (the docs walk through it, docs/publish.md "YouTube"):
 *   1. In Google Cloud, turn on "YouTube Data API v3" and make an OAuth client of type "Desktop app".
 *      Put its consent screen "In production" (in Testing the sign in dies after 7 days).
 *   2. Save the downloaded JSON somewhere private and put its path in the env file as YOUTUBE_CLIENT_SECRET_FILE.
 *   3. node youtube.mjs auth --client <slug>   (sign in AS THE CHANNEL; Google's chooser lists brand channels)
 *      The sign in is saved to the file the brand names (publish.youtube.token_file_env), else
 *      ~/.config/social-machine/youtube-token-<slug>.json, readable by you only. Never printed.
 *
 * Reads (no approval needed):
 *   whoami                         the channel the saved sign in acts as
 *   status <videoId>               one JSON line {id, privacyStatus, title, publishAt, publishedAt, thumbnail}
 *   comments [--days 8] [--max 200]  top level comments on the channel's videos, newest first, as a JSON array:
 *                                  [{id, videoId, author, text, publishedAt, likes, replyCount, mine}]
 *   next-slot                      the next free long video slot (publish.youtube.day and time, one a week)
 *   list                           what this tool has scheduled for the brand
 *
 * Sends (each needs --gate <review folder> --id <item id>, approved on the review page; --dry-run needs neither):
 *   upload --file <mp4> --title "..." [--description "..." | --description-file f] [--tags a,b] [--thumbnail <png>]
 *          [--privacy private|unlisted|public] [--publish-at <ISO>] [--category 22] [--playlist-env NAME] [--notify]
 *                                  upload one video. Prints the video id on the last line. Default privacy: private.
 *   schedule <gateDir> --id <id>   a long video approved in a gate (kind long-video): the next free slot, uploaded
 *                                  private with that publish time, its thumbnail, a launch pair if the item has one.
 *                                  Never uploads the same item twice.
 *   swap                           the launch hour: once a scheduled video has been public for
 *                                  publish.youtube.launch_swap_minutes, change its launch title and thumbnail to the
 *                                  pair it keeps (both were on the approved item). Run by the scheduled job.
 *   thumbnail <videoId> --file <img>    set a custom thumbnail (the file must be an approved file of the item)
 *   reply --parent <commentId> --text "..."   answer a comment as the channel (the text must be the approved reply)
 *   make-public <videoId>          make an approved, already uploaded private video public now
 *
 * Every upload checks first that the sign in is the brand's channel (publish.youtube.channel_id_env) when one is set.
 * Quota: an upload costs 1,600 of the 10,000 daily units, a thumbnail 50, a comment reply 50, a read 1.
 * Tests: modules/publish/tests/publish.test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getKey, loadProject, projectGet, projectKey, clientSlug, CONFIG_DIR, cacheDir, wantsHelp } from '../../lib/env.mjs';
import { makeClock, defaultZone } from '../../lib/clock.mjs';
import { notify } from '../../lib/notify.mjs';
import { requireApproval, approvalArgs, verifyStamp } from './approval.mjs';

export const SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.force-ssl'];
const API = 'https://www.googleapis.com/youtube/v3';
const UPLOAD = 'https://www.googleapis.com/upload/youtube/v3';
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const USAGE = `usage: youtube.mjs <command> --client <slug> [...]
  reads:  auth | whoami | status <videoId> | comments [--days 8] | next-slot | list
  sends:  upload --file f --title t ... | schedule <gateDir> --id <id> | swap | thumbnail <videoId> --file f | reply --parent <commentId> --text "..." | make-public <videoId>
  every send takes --gate <review folder> --id <item id> (or --dry-run, which needs no key and sends nothing)`;

// ---- pure parts (tested) ------------------------------------------------------------------------------------

/** The brand's weekly long video slot: publish.youtube.day and time, in the brand's zone. */
export function slotConfig(yt = {}, tz) {
  const day = String(yt.day || 'saturday').toLowerCase();
  const dow = DAYS.indexOf(day);
  if (dow < 0) throw new Error(`publish.youtube.day "${yt.day}" is not a day of the week`);
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(yt.time || '09:00'));
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`publish.youtube.time "${yt.time}" is not a 24 hour time like 09:00`);
  return { dow, hh: Number(m[1]), mm: Number(m[2]), tz, perWeek: Number(yt.per_week || 1), notifySubscribers: yt.notify_subscribers !== false };
}

/**
 * The next free slot: the brand's weekday and time, at least leadMs away, in a week that has fewer than
 * perWeek videos already. taken: ISO instants already scheduled. Returns { publishAt (ISO UTC), date, label }.
 */
export function nextSlot({ now = new Date(), config, taken = [], leadMs = 2 * 3600e3 }) {
  const clock = makeClock(config.tz);
  const used = taken.map(t => Date.parse(t)).filter(Number.isFinite);
  const today = clock.ymd(now);
  let add = (config.dow - clock.weekday(today) + 7) % 7;
  for (let i = 0; i < 520; i++, add += 7) {
    const date = clock.ymdShift(today, add);
    const at = clock.clockMs(date, config.hh, config.mm);
    if (at - now.getTime() < leadMs) continue;
    if (used.filter(u => Math.abs(u - at) < 6.5 * 86400e3).length >= (config.perWeek || 1)) continue;
    return { publishAt: new Date(at).toISOString(), date, label: slotLabel(at, config.tz) };
  }
  throw new Error('no free publish slot in the next ten years');
}

export function slotLabel(at, tz) {
  const d = new Date(at);
  return `${new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long', month: 'long', day: 'numeric' }).format(d)} at ${new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(d)}`;
}

const stampOf = t => { const s = Math.max(0, Math.floor(Number(t) || 0)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };

/** The description YouTube gets: the text, with the chapter list under it (YouTube reads three or more, the first at 0:00). */
export function buildDescription(description, chapters) {
  const text = String(description || '').trim();
  if (/^\s*0:00\b/m.test(text)) return text;
  const list = (Array.isArray(chapters) ? chapters : []).filter(c => c && c.title).map((c, i) => ({ t: i === 0 ? 0 : Number(c.t) || 0, title: String(c.title).trim() }));
  if (list.length < 3) return text;
  return `${text}\n\n${list.map(c => `${stampOf(c.t)} ${c.title}`).join('\n')}`.trim();
}

/** YouTube's own limits, in plain words. */
export function metaProblems({ title, description }) {
  const out = [];
  if (!String(title || '').trim()) out.push('the video has no title');
  else if (String(title).length > 100) out.push(`the title is ${String(title).length} characters; YouTube allows 100`);
  if (/[<>]/.test(title || '')) out.push('the title has a < or > in it; YouTube refuses those');
  if (Buffer.byteLength(description || '') > 5000) out.push('the description is over 5,000 bytes');
  if (/[<>]/.test(description || '')) out.push('the description has a < or > in it; YouTube refuses those');
  return out;
}

/** The videos.insert request: the query string and the JSON body. */
export function uploadRequest({ title, description = '', tags = [], categoryId = '22', privacy = 'private', publishAt = null, notify = false, aiAltered = false, now = Date.now() }) {
  if (!['private', 'unlisted', 'public'].includes(privacy)) throw new Error(`privacy must be private, unlisted or public, not "${privacy}"`);
  if (publishAt) {
    if (Number.isNaN(Date.parse(publishAt))) throw new Error('--publish-at needs an ISO time like 2030-01-12T17:00:00Z');
    if (privacy !== 'private') throw new Error('--publish-at only works with private (YouTube schedules private videos only)');
    if (Date.parse(publishAt) <= now) throw new Error('--publish-at must be in the future');
  }
  const p = metaProblems({ title, description }); if (p.length) throw new Error(p[0]);
  return {
    query: `part=snippet,status&notifySubscribers=${notify ? 'true' : 'false'}&uploadType=resumable`,
    body: { snippet: { title, description, ...(tags.length ? { tags } : {}), categoryId: String(categoryId) },
      status: { privacyStatus: privacy, selfDeclaredMadeForKids: false, containsSyntheticMedia: Boolean(aiAltered), ...(publishAt ? { publishAt: new Date(publishAt).toISOString() } : {}) } },
  };
}

/**
 * The pair a video keeps and the pair it launches with. The approved item may carry
 * `launch: { title, thumbnail }`: it goes up with that, then swaps to its own title and thumbnail.
 */
export function launchPair(item) {
  const keep = { title: item.title, thumbnail: item.thumbnail || null };
  const l = item.launch;
  if (!l || !String(l.title || '').trim() || (l.title === keep.title && (l.thumbnail || null) === keep.thumbnail)) return { keep, launch: null };
  return { keep, launch: { title: String(l.title).slice(0, 100), thumbnail: l.thumbnail || keep.thumbnail } };
}

/** Ledger rows whose launch hour is over and whose swap is still owed. */
export function swapsDue(ledger, now = Date.now()) {
  return ledger.filter(r => r.swap && !r.swap.doneAt && !r.swap.gaveUp && Date.parse(r.swap.at) <= now);
}

// ---- the sign in ---------------------------------------------------------------------------------------------

const readJson = (p, d = null) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const writeJson = (p, v, mode) => { fs.mkdirSync(path.dirname(p), { recursive: true }); const t = `${p}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(v, null, 2), mode ? { mode } : undefined); fs.renameSync(t, p); };

function clientSecret() {
  const file = getKey('YOUTUBE_CLIENT_SECRET_FILE') || path.join(CONFIG_DIR, 'youtube-client.json');
  if (!fs.existsSync(file)) throw new Error(`no YouTube OAuth client at ${file}. Make a "Desktop app" OAuth client in Google Cloud (YouTube Data API v3 on), save its JSON, and put its path in the env file as YOUTUBE_CLIENT_SECRET_FILE. docs/publish.md walks through it.`);
  const j = readJson(file, {}); const c = j.installed || j.web || j;
  if (!c.client_id || !c.client_secret) throw new Error(`the OAuth client file at ${file} is not in Google's format`);
  return c;
}
export function tokenFile(project) {
  const named = project ? projectKey(project, 'publish.youtube.token_file_env') : '';
  return (named || path.join(CONFIG_DIR, `youtube-token-${project ? project.slug : 'default'}.json`)).replace(/^~(?=\/|$)/, process.env.HOME);
}

async function accessToken(project) {
  const file = tokenFile(project);
  const t = readJson(file);
  if (!t || !t.refresh_token) throw new Error(`no YouTube sign in for ${project.slug} yet (${file}). Run: node youtube.mjs auth --client ${project.slug}`);
  if (t.access_token && t.expiry_date && t.expiry_date - Date.now() > 120e3) return t.access_token;
  const c = clientSecret();
  const res = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ client_id: c.client_id, client_secret: c.client_secret, refresh_token: t.refresh_token, grant_type: 'refresh_token' }) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(`Google refused to refresh the YouTube sign in (${j.error || res.status}). Run auth again.`);
  writeJson(file, { ...t, access_token: j.access_token, expiry_date: Date.now() + (j.expires_in || 3600) * 1000 }, 0o600);
  return j.access_token;
}

async function api(project, method, url, { body, headers = {}, raw = null } = {}) {
  const token = await accessToken(project);
  const res = await fetch(url.startsWith('http') ? url : `${API}${url}`, {
    method, headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: raw != null ? raw : body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) { let m = text.slice(0, 300); try { m = JSON.parse(text).error.message; } catch {} throw new Error(`YouTube ${method} ${url.split('?')[0].replace(/^https:\/\/[^/]+/, '')} ${res.status}: ${m}`); }
  return { data: text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null, headers: res.headers };
}

async function cmdAuth(project, flag) {
  const c = clientSecret();
  const port = Number(flag('port') || 8976);
  const redirect = `http://127.0.0.1:${port}`;
  const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: c.client_id, redirect_uri: redirect, response_type: 'code', access_type: 'offline', prompt: 'consent', scope: SCOPES.join(' ') })}`;
  const code = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, redirect);
      if (!u.searchParams.has('code') && !u.searchParams.has('error')) { res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<h2>Signed in. You can close this tab.</h2>'); server.close();
      u.searchParams.get('error') ? reject(new Error(`Google said: ${u.searchParams.get('error')}`)) : resolve(u.searchParams.get('code'));
    });
    server.listen(port, '127.0.0.1', () => {
      console.log(`Opening Google sign in. In the account chooser, pick the CHANNEL for ${project.data.name || project.slug}, not a personal account.`);
      console.log(`If no browser opens, paste this address into one:\n\n${url}\n`);
      execFile(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], () => {});
    });
    server.on('error', reject);
  });
  const res = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ code, client_id: c.client_id, client_secret: c.client_secret, redirect_uri: redirect, grant_type: 'authorization_code' }) });
  const j = await res.json().catch(() => ({}));
  if (!j.refresh_token) throw new Error('Google gave no lasting sign in (refresh token). Run auth again.');
  writeJson(tokenFile(project), { ...j, expiry_date: Date.now() + (j.expires_in || 3600) * 1000 }, 0o600);
  console.log(`saved the sign in to ${tokenFile(project)}`);
  await cmdWhoami(project);
}

async function channel(project) {
  const { data } = await api(project, 'GET', '/channels?part=snippet,statistics&mine=true');
  return data.items?.[0] || null;
}
async function cmdWhoami(project) {
  const c = await channel(project);
  if (!c) { console.log('this Google sign in has NO YouTube channel: run auth again and pick the channel'); return; }
  console.log(`channel: ${c.snippet.title}, ${c.statistics?.subscriberCount ?? '?'} subscribers, ${c.statistics?.videoCount ?? '?'} videos`);
}
/** Stop unless the sign in is the brand's own channel (when the brand names one). */
async function checkChannel(project) {
  const want = projectKey(project, 'publish.youtube.channel_id_env');
  if (!want) return;
  const c = await channel(project);
  if (!c || c.id !== want) throw new Error(`the YouTube sign in is not ${project.data.name || project.slug}'s channel (${c ? c.snippet.title : 'no channel'}); nothing was sent`);
}

// ---- state ---------------------------------------------------------------------------------------------------

const ledgerFile = slug => path.join(cacheDir(slug), 'state', 'youtube-schedule.json');
const loadLedger = slug => readJson(ledgerFile(slug), []);

// ---- sends -----------------------------------------------------------------------------------------------------

async function resumableUpload(project, file, req) {
  const size = fs.statSync(file).size;
  const start = await api(project, 'POST', `${UPLOAD}/videos?${req.query}`, { body: req.body, headers: { 'X-Upload-Content-Length': String(size), 'X-Upload-Content-Type': 'video/*' } });
  const where = start.headers.get('location');
  if (!where) throw new Error('YouTube did not open an upload session');
  process.stderr.write(`uploading ${path.basename(file)} (${(size / 1e6).toFixed(0)} MB)\n`);
  const token = await accessToken(project);
  const res = await fetch(where, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'video/*', 'Content-Length': String(size) }, body: fs.createReadStream(file), duplex: 'half' });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.id) throw new Error(`YouTube did not take the upload (${res.status}${j.error ? `: ${j.error.message}` : ''})`);
  return j;
}

async function setThumbnail(project, videoId, file) {
  const ext = path.extname(file).toLowerCase();
  if (fs.statSync(file).size > 2e6) throw new Error('the thumbnail is over 2 MB; YouTube refuses it');
  await api(project, 'POST', `${UPLOAD}/thumbnails/set?videoId=${encodeURIComponent(videoId)}&uploadType=media`, { raw: fs.readFileSync(file), headers: { 'Content-Type': ext === '.png' ? 'image/png' : 'image/jpeg' } });
}

async function addToPlaylist(project, videoId, playlistId) {
  await api(project, 'POST', '/playlistItems?part=snippet', { body: { snippet: { playlistId, resourceId: { kind: 'youtube#video', videoId } } } });
}

function show(o) { return JSON.stringify(o, null, 2).split('\n').map(l => `  ${l}`).join('\n'); }

async function cmdUpload(project, flag, argv, { dry }) {
  const file = flag('file'), title = flag('title');
  if (!file || !title) throw new Error('upload needs --file <mp4> --title "..."');
  if (!fs.existsSync(file)) throw new Error(`file not found: ${file}`);
  const description = flag('description-file') ? fs.readFileSync(flag('description-file'), 'utf8') : (flag('description') || '');
  const yt = projectGet(project, 'publish.youtube', {}) || {};
  const req = uploadRequest({ title, description, tags: String(flag('tags') || '').split(',').map(s => s.trim()).filter(Boolean),
    categoryId: flag('category') || yt.category_id || projectGet(project, 'posting.youtube_category_id') || '22',
    privacy: flag('privacy') || 'private', publishAt: flag('publish-at') || null, notify: argv.includes('--notify'), aiAltered: argv.includes('--ai-altered') });
  const thumb = flag('thumbnail'); if (thumb && !fs.existsSync(thumb)) throw new Error(`thumbnail not found: ${thumb}`);
  const playlistEnv = flag('playlist-env');
  if (dry) {
    console.log(`DRY RUN: nothing is uploaded. It would send ${path.basename(file)} (${(fs.statSync(file).size / 1e6).toFixed(1)} MB) with:`);
    console.log(show(req.body));
    if (thumb) console.log(`  then set the thumbnail to ${path.basename(thumb)}`);
    if (playlistEnv) console.log(`  then add it to the playlist named by ${playlistEnv}`);
    console.log('dry-run OK');
    return null;
  }
  const ap = approvalArgs(argv);
  requireApproval({ ...ap, file });
  if (thumb) requireApproval({ ...ap, file: thumb });
  await checkChannel(project);
  const v = await resumableUpload(project, file, req);
  if (thumb) { try { await setThumbnail(project, v.id, thumb); } catch (e) { console.error(`the thumbnail was not set (${e.message}); set it in YouTube Studio`); } }
  if (playlistEnv) { const pl = getKey(playlistEnv); if (pl) { try { await addToPlaylist(project, v.id, pl); } catch (e) { console.error(`not added to the playlist (${e.message})`); } } }
  console.error(`uploaded as ${v.status?.privacyStatus}${v.status?.publishAt ? `, goes public ${v.status.publishAt}` : ''}: https://youtu.be/${v.id}`);
  console.log(v.id);
  return v.id;
}

/** A long video approved in a gate: the next free slot, private with that publish time, thumbnail, launch pair. */
async function cmdSchedule(project, flag, argv, { dry }, gateArg) {
  const ap = approvalArgs(argv);
  const gateDir = path.resolve(gateArg || ap.gateDir || '');
  if (!gateArg && !ap.gateDir) throw new Error('schedule needs the review folder: schedule <gateDir> --id <id>');
  if (!ap.id) throw new Error('schedule needs --id <the long video\'s id in the gate>');
  const data = readJson(path.join(gateDir, 'data.json'));
  const item = (data?.creatives || []).find(c => c.id === ap.id);
  if (!item) throw new Error(`"${ap.id}" is not in ${gateDir}/data.json`);
  if (item.kind !== 'long-video') throw new Error(`"${ap.id}" is a ${item.kind}, not a long-video`);
  const sel = readJson(path.join(gateDir, 'selections.json'));
  const approved = (sel?.approved || []).find(a => a.id === ap.id);
  const description = buildDescription(approved && typeof approved.caption === 'string' && approved.caption.trim() ? approved.caption : item.caption, item.chapters);
  const file = item.fullFile || path.join(gateDir, String(item.assets[0]).split('#')[0]);
  const tz = defaultZone(project);
  const yt = projectGet(project, 'publish.youtube', {}) || {};
  const config = slotConfig(yt, tz);
  const ledger = loadLedger(project.slug);
  const done = ledger.find(r => r.gateDir === gateDir && r.id === ap.id);
  if (done) { console.log(`already scheduled: ${done.url}, goes public ${slotLabel(done.publishAt, tz)}. Nothing uploaded twice.`); return; }
  const slot = nextSlot({ config, taken: ledger.map(r => r.publishAt) });
  const { keep, launch } = launchPair(item);
  const first = launch || keep;
  const thumbOf = t => (t ? (path.isAbsolute(t) ? t : path.join(gateDir, t)) : null);
  const req = uploadRequest({ title: first.title, description, categoryId: yt.category_id || '22', privacy: 'private', publishAt: slot.publishAt, notify: config.notifySubscribers });
  const swapMin = Number(yt.launch_swap_minutes ?? 60);
  if (dry) {
    console.log(`DRY RUN: schedule ${ap.id}. Nothing is uploaded or written.`);
    console.log(`  slot      ${slot.label} (${tz})`);
    console.log(`  file      ${file}${fs.existsSync(file) ? '' : '   (NOT FOUND: a real run stops)'}`);
    console.log(`  goes up   "${first.title}"${first.thumbnail ? ` with ${path.basename(first.thumbnail)}` : ''}`);
    if (launch) console.log(`  launch    after ${swapMin} minutes public it changes to "${keep.title}"${keep.thumbnail ? ` and ${path.basename(keep.thumbnail)}` : ''}`);
    console.log(show(req.body));
    const v = verifyStamp(gateDir);
    console.log(v.ok ? '  approval  the review page approved this gate' : `  approval  a real run would STOP: ${v.why}`);
    console.log('dry-run OK');
    return;
  }
  requireApproval({ gateDir, id: ap.id, file, allowChat: ap.allowChat });
  for (const t of [first.thumbnail, keep.thumbnail]) if (t) requireApproval({ gateDir, id: ap.id, file: thumbOf(t), allowChat: ap.allowChat });
  await checkChannel(project);
  const v = await resumableUpload(project, file, req);
  const rec = { gateDir, id: ap.id, videoId: v.id, url: `https://youtu.be/${v.id}`, publishAt: slot.publishAt, title: keep.title, scheduledAt: new Date().toISOString() };
  if (launch) rec.swap = { at: new Date(Date.parse(slot.publishAt) + swapMin * 60000).toISOString(), title: keep.title, thumb: thumbOf(keep.thumbnail), from: launch.title };
  writeJson(ledgerFile(project.slug), [...loadLedger(project.slug), rec]);             // recorded first: never a second upload
  writeJson(path.join(gateDir, `published-${ap.id}.json`), rec);
  if (first.thumbnail) { try { await setThumbnail(project, v.id, thumbOf(first.thumbnail)); } catch (e) { console.error(`the thumbnail was not set (${e.message}); set it in YouTube Studio`); } }
  console.log(JSON.stringify({ ...rec, label: slot.label }));
}

async function cmdSwap(project, flag, argv, { dry }) {
  const ledger = loadLedger(project.slug);
  const due = swapsDue(ledger);
  if (!due.length) { console.log('no swap is due'); return; }
  for (const r of due) {
    if (dry) { console.log(`would change ${r.url} to "${r.swap.title}"${r.swap.thumb ? ` and ${path.basename(r.swap.thumb)}` : ''}`); continue; }
    try {
      requireApproval({ gateDir: r.gateDir, id: r.id });
      if (r.swap.thumb) requireApproval({ gateDir: r.gateDir, id: r.id, file: r.swap.thumb });
      const cur = (await api(project, 'GET', `/videos?part=snippet,status&id=${encodeURIComponent(r.videoId)}`)).data.items?.[0];
      if (!cur) throw new Error('the video is gone');
      if (cur.status.privacyStatus !== 'public') { console.log(`${r.url} is not public yet; the swap waits`); continue; }
      await api(project, 'PUT', '/videos?part=snippet', { body: { id: r.videoId, snippet: { ...cur.snippet, title: r.swap.title } } });
      if (r.swap.thumb) await setThumbnail(project, r.videoId, r.swap.thumb);
      r.swap.doneAt = new Date().toISOString();
      console.log(`swapped ${r.url} to "${r.swap.title}"`);
    } catch (e) {
      r.swap.tries = (r.swap.tries || 0) + 1;
      if (Date.now() - Date.parse(r.swap.at) > 86400e3) { r.swap.gaveUp = new Date().toISOString(); await notify({ title: 'Launch swap failed', body: `${r.url}: ${e.message}. Change the title and thumbnail in YouTube Studio.`, kind: 'failed' }); }
      console.error(`swap of ${r.url} failed: ${e.message}`);
    }
  }
  if (!dry) writeJson(ledgerFile(project.slug), ledger);
}

async function cmdThumbnail(project, flag, argv, { dry }, videoId) {
  const file = flag('file');
  if (!videoId || !file) throw new Error('thumbnail needs <videoId> --file <img>');
  if (!fs.existsSync(file)) throw new Error(`file not found: ${file}`);
  if (dry) { console.log(`DRY RUN: would set the thumbnail of ${videoId} to ${path.basename(file)}\ndry-run OK`); return; }
  requireApproval({ ...approvalArgs(argv), file });
  await setThumbnail(project, videoId, file);
  console.log(`thumbnail set on ${videoId}`);
}

/** The caption (or reply text) the reviewer approved: their edit on the page wins over the draft. */
export function approvedCaption(gateDir, id) {
  const data = readJson(path.join(gateDir, 'data.json'), {});
  const sel = readJson(path.join(gateDir, 'selections.json'), {});
  const item = (data.creatives || []).find(c => c.id === id) || {};
  const a = (sel.approved || []).find(x => x.id === id) || {};
  return String(typeof a.caption === 'string' && a.caption.trim() ? a.caption : item.caption || '').trim();
}

async function cmdReply(project, flag, argv, { dry }) {
  const parent = flag('parent'); const text = String(flag('text-file') ? fs.readFileSync(flag('text-file'), 'utf8') : flag('text') || '').trim();
  if (!parent || !text) throw new Error('reply needs --parent <commentId> --text "..."');
  if (text.length > 600) throw new Error('the reply is longer than 600 characters');
  if (dry) { console.log(`DRY RUN: would reply to ${parent}: ${text}\ndry-run OK`); return; }
  const ap = approvalArgs(argv);
  const { item } = requireApproval(ap);
  if (item.kind !== 'reply') throw new Error(`"${ap.id}" is a ${item.kind}, not a reply`);
  if (item.context?.commentId && item.context.commentId !== parent) throw new Error(`the approved reply answers comment ${item.context.commentId}, not ${parent}`);
  if (!ap.allowChat && approvedCaption(path.resolve(ap.gateDir), ap.id) !== text) throw new Error('the text is not the reply the reviewer approved; nothing was posted');
  const r = await api(project, 'POST', '/comments?part=snippet', { body: { snippet: { parentId: parent, textOriginal: text } } });
  console.log(r.data.id);
}

/** Make an approved, already uploaded video public now (the podcast release uses this when go_public is auto). */
async function cmdMakePublic(project, flag, argv, { dry }, videoId) {
  if (!videoId) throw new Error('make-public needs <videoId>');
  if (dry) { console.log(`DRY RUN: would make ${videoId} public\ndry-run OK`); return; }
  requireApproval(approvalArgs(argv));
  const cur = (await api(project, 'GET', `/videos?part=status&id=${encodeURIComponent(videoId)}`)).data.items?.[0];
  if (!cur) throw new Error(`video ${videoId} not found (or not this channel's)`);
  if (cur.status.privacyStatus === 'public') { console.log('already public'); return; }
  await api(project, 'PUT', '/videos?part=status', { body: { id: videoId, status: { privacyStatus: 'public', selfDeclaredMadeForKids: cur.status.selfDeclaredMadeForKids ?? false, embeddable: cur.status.embeddable, license: cur.status.license, publicStatsViewable: cur.status.publicStatsViewable } } });
  console.log(`public: https://youtu.be/${videoId}`);
}

async function cmdStatus(project, videoId) {
  if (!videoId) throw new Error('status needs <videoId>');
  const v = (await api(project, 'GET', `/videos?part=status,snippet&id=${encodeURIComponent(videoId)}`)).data.items?.[0];
  console.log(JSON.stringify({ id: videoId, privacyStatus: v?.status?.privacyStatus ?? null, title: v?.snippet?.title ?? null, publishAt: v?.status?.publishAt ?? null,
    publishedAt: v?.snippet?.publishedAt ?? null, thumbnail: v?.snippet?.thumbnails?.maxres?.url || v?.snippet?.thumbnails?.high?.url || null }));
}

async function cmdComments(project, flag) {
  const c = await channel(project); if (!c) throw new Error('this sign in has no channel');
  const since = Date.now() - Number(flag('days') || 8) * 86400e3, max = Number(flag('max') || 200);
  const out = []; let pageToken = '';
  do {
    const { data } = await api(project, 'GET', `/commentThreads?part=snippet,replies&allThreadsRelatedToChannelId=${c.id}&order=time&maxResults=100&textFormat=plainText${pageToken ? `&pageToken=${pageToken}` : ''}`);
    pageToken = data.nextPageToken || '';
    for (const t of data.items || []) {
      const sn = t.snippet.topLevelComment.snippet;
      if (Date.parse(sn.publishedAt) < since) { pageToken = ''; break; }
      const reps = t.replies?.comments || [];
      out.push({ id: t.snippet.topLevelComment.id, videoId: sn.videoId, author: sn.authorDisplayName, text: sn.textOriginal || sn.textDisplay, publishedAt: sn.publishedAt,
        likes: sn.likeCount || 0, replyCount: t.snippet.totalReplyCount || 0, mine: sn.authorChannelId?.value === c.id || reps.some(x => x.snippet.authorChannelId?.value === c.id) });
    }
  } while (pageToken && out.length < max);
  console.log(JSON.stringify(out));
}

// ---- command line --------------------------------------------------------------------------------------------

async function main() {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv) || !argv.length) { console.log(USAGE); return; }
  const VALUE = new Set(['client', 'file', 'title', 'description', 'description-file', 'tags', 'thumbnail', 'privacy', 'publish-at', 'category', 'playlist-env', 'gate', 'id', 'days', 'max', 'parent', 'text', 'text-file', 'port']);
  const flag = n => { const i = argv.indexOf(`--${n}`); if (i >= 0) return argv[i + 1] != null && !argv[i + 1].startsWith('--') ? argv[i + 1] : true; const eq = argv.find(a => a.startsWith(`--${n}=`)); return eq ? eq.slice(n.length + 3) : null; };
  const pos = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--') && VALUE.has(argv[i - 1].slice(2))));
  const [cmd, arg] = pos;
  const dry = argv.includes('--dry-run');
  const project = await loadProject(clientSlug(argv));
  const tz = defaultZone(project);
  switch (cmd) {
    case 'auth': return cmdAuth(project, flag);
    case 'whoami': return cmdWhoami(project);
    case 'status': return cmdStatus(project, arg);
    case 'comments': return cmdComments(project, flag);
    case 'next-slot': { const s = nextSlot({ config: slotConfig(projectGet(project, 'publish.youtube', {}) || {}, tz), taken: loadLedger(project.slug).map(r => r.publishAt) }); console.log(`${s.label} (${tz}) = ${s.publishAt}`); return; }
    case 'list': { for (const r of loadLedger(project.slug)) console.log(`${r.publishAt}  ${r.url}  ${r.title}${r.swap ? (r.swap.doneAt ? '  (launch swap done)' : '  (launch swap owed)') : ''}`); return; }
    case 'upload': return cmdUpload(project, flag, argv, { dry });
    case 'schedule': return cmdSchedule(project, flag, argv, { dry }, arg);
    case 'swap': return cmdSwap(project, flag, argv, { dry });
    case 'thumbnail': return cmdThumbnail(project, flag, argv, { dry }, arg);
    case 'reply': return cmdReply(project, flag, argv, { dry });
    case 'make-public': return cmdMakePublic(project, flag, argv, { dry }, arg);
    default: console.error(USAGE); process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(`[youtube] ${e.message}`); process.exit(1); });
}
