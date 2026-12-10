#!/usr/bin/env node
/**
 * captivate.mjs: publish a podcast episode's audio to Captivate (captivate.fm), the podcast host that
 * sends each episode on to Apple Podcasts, Spotify and the rest. The video goes to YouTube
 * (modules/publish/youtube.mjs); both carry the same title, number and show notes.
 *
 * Keys (names only, values in ~/.config/social-machine/.env):
 *   CAPTIVATE_USER_ID   the account's User ID (Captivate, My Account, API key)
 *   CAPTIVATE_API_KEY   the account's API key
 * The show: brand.yaml `podcast.captivate_show_env` names the variable holding the show id. Without it,
 * CAPTIVATE_SHOW_ID, then --show ID, then the account's only show. `whoami` lists the shows.
 *
 * How auth works: POST username + token to /authenticate/token with NO Authorization header, get back
 * user.token, then send `Authorization: Bearer <token>` on every other call. A 401 mid run re-auths once.
 *
 * Chapters: Captivate has no chapters API and needs none. Chapters are the timestamped lines in the show
 * notes (0:00 first); every podcast app reads them from there.
 *
 * Commands:
 *   whoami                                 prove the keys work and list the shows (read only)
 *   get <episodeId> [--json]               one episode as Captivate has it now (read only)
 *   list-episodes [--json] [--fresh]       every episode on the show (read only, cached)
 *   publish --file <mp3> --title "..." --number N --description-file <txt>
 *           [--status Draft] [--season N] [--date YYYY-MM-DD] [--itunes-title "..."]
 *           --gate <dir> --id <id> [--dry-run]
 *       Upload the audio and create the episode. The plain text description becomes the HTML show notes
 *       (chapters and links kept) and its first paragraph the short summary. Default status: Draft.
 *   update <episodeId> [--title "..."] [--status Draft|Published] [--date YYYY-MM-DD] [--summary "..."]
 *          [--description-file <txt>] [--link <https url>] [--keep-all] --gate <dir> --id <id> [--dry-run]
 *       Read the episode, change only what you pass, send every other field back as it is.
 *       --keep-all (and --link) also keeps the Apple title, the exact publish time and the optional
 *       fields, then reads back and exits 3 if anything else moved.
 *
 * Every command takes --client <slug>. A real publish or update needs --gate and --id: the episode must
 * be approved on the review page (modules/publish/approval.mjs), and the audio must be the approved file.
 * --dry-run needs no key and no approval, and sends nothing.
 *
 * Title rule: pass the same title YouTube gets. A leading "E<number>" (or "Episode <number>:") is taken
 * off the Captivate title, because the number lives in Captivate's own episode number field. No separate
 * Apple Podcasts title is set unless you pass --itunes-title (a non empty one switches that toggle on).
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireKey, getKey, cacheDir, clientSlug, loadProject, projectKey, wantsHelp } from '../../../lib/env.mjs';
import { requireApproval, approvalArgs } from '../approval.mjs';

const BASE = 'https://api.captivate.fm';
const USAGE = 'usage: captivate.mjs <whoami|get <id>|list-episodes|publish|update <id>> --client <slug> [--gate <dir> --id <id>] [--dry-run]';

// ---- pure helpers (exported for the tests) ----------------------------------------------------------------

const escapeHtml = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Plain text description to HTML show notes: blank line blocks become <p>, URLs become links, chapter lines stay. */
export function descToHtml(text) {
  const norm = String(text).replace(/\r\n/g, '\n').trim();
  return norm.split(/\n\s*\n/).map(block => {
    let safe = escapeHtml(block);
    safe = safe.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>');
    safe = safe.replace(/\n/g, '<br>\n');
    return `<p>${safe}</p>`;
  }).join('\n');
}
/** The short summary: the opening paragraph, on one line, at most 300 characters. */
export function deriveSummary(text) {
  const first = String(text).replace(/\r\n/g, '\n').trim().split(/\n\s*\n/)[0] || '';
  let s = first.replace(/\s+/g, ' ').trim();
  if (s.length > 300) s = s.slice(0, 300).replace(/\s+\S*$/, '') + '...';
  return s;
}
/** Take the episode number off the front of a title ("E667 ...", "667: ...", "Episode 667, ..."). */
export function cleanTitle(title, number) {
  let t = String(title).replace(/[\r\n]+/g, ' ').trim();
  if (number != null && number !== '' && !Number.isNaN(Number(number))) {
    const n = String(Number(number));
    const re = new RegExp(`^(?:E|EP|Ep|Episode)?\\s*${n}\\b[\\s:.,_\\-\\u2013\\u2014]*`, 'i');
    const stripped = t.replace(re, '').trim();
    if (stripped) t = stripped;
  }
  return t;
}
/** Captivate gives "2026/11/05 00:00:00"; hand the same clock time back as "2026-11-05 00:00:00". */
export function exactDate(v) {
  const m = /^(\d{4})[-/](\d{2})[-/](\d{2})[ T](\d{2}:\d{2}:\d{2})$/.exec(String(v || '').trim());
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}` : '';
}

// ---- the command line -------------------------------------------------------------------------------------

const argv = process.argv.slice(2);
const VALUE_FLAGS = new Set(['client', 'gate', 'id', 'file', 'title', 'number', 'description-file', 'status', 'season', 'date', 'itunes-title', 'summary', 'link', 'show', 'type']);
const cmd = argv[0];
const positionals = argv.slice(1).filter((a, i) => !a.startsWith('--') && !(i > 0 && VALUE_FLAGS.has(String(argv.slice(1)[i - 1]).replace(/^--/, ''))));
function flag(name, def) {
  const i = argv.findIndex(x => x === `--${name}` || x.startsWith(`--${name}=`));
  if (i === -1) return def;
  const a = argv[i];
  if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  const next = argv[i + 1];
  if (next != null && !next.startsWith('--')) return next;
  return true;
}
const DRY = argv.includes('--dry-run');

// ---- auth -------------------------------------------------------------------------------------------------

let cachedToken = null, cachedUser = null;
async function getToken(force = false) {
  if (cachedToken && !force) return cachedToken;
  const userId = requireKey('CAPTIVATE_USER_ID');
  const apiKey = requireKey('CAPTIVATE_API_KEY');
  const fd = new FormData();
  fd.append('username', userId);
  fd.append('token', apiKey);
  const res = await fetch(`${BASE}/authenticate/token`, { method: 'POST', body: fd });   // no Authorization header here
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = null; }
  if (!res.ok || !json?.user?.token) throw new Error(`Captivate sign in failed (HTTP ${res.status}). Check CAPTIVATE_USER_ID and CAPTIVATE_API_KEY.`);
  cachedToken = json.user.token; cachedUser = json.user;
  return cachedToken;
}
async function authedFetch(p, initFn = () => ({})) {
  let token = await getToken();
  const build = () => { const init = initFn(); return { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } }; };
  let res = await fetch(`${BASE}${p}`, build());
  if (res.status === 401) { token = await getToken(true); res = await fetch(`${BASE}${p}`, build()); }
  return res;
}
async function apiJson(p, initFn) {
  const res = await authedFetch(p, initFn);
  const text = await res.text();
  let json; try { json = text ? JSON.parse(text) : {}; } catch { json = null; }
  if (!res.ok || (json && json.success === false)) {
    const msg = (json && (json.message || json.error)) || (text || '').slice(0, 300) || `HTTP ${res.status}`;
    throw new Error(`Captivate ${res.status} on ${p.split('?')[0]}: ${msg}`);
  }
  return json ?? {};
}

// ---- shows ------------------------------------------------------------------------------------------------

let PROJECT = null;
async function project() {
  if (PROJECT !== null) return PROJECT;
  PROJECT = clientSlug(argv) ? await loadProject(clientSlug(argv)) : false;
  return PROJECT;
}
async function listShows() {
  await getToken();
  const userId = cachedUser?.id || requireKey('CAPTIVATE_USER_ID');
  return (await apiJson(`/users/${userId}/shows`, () => ({ method: 'GET' }))).shows || [];
}
/** The show id without asking Captivate: --show, the brand's variable, CAPTIVATE_SHOW_ID. '' when none is set. */
async function knownShowId() {
  const f = flag('show'); if (f && f !== true) return String(f);
  const p = await project();
  if (p) { const v = projectKey(p, 'podcast.captivate_show_env'); if (v) return v; }
  return getKey('CAPTIVATE_SHOW_ID');
}
async function resolveShowId() {
  const known = await knownShowId(); if (known) return known;
  const shows = await listShows();
  if (shows.length === 1) return shows[0].id;
  if (!shows.length) throw new Error('there are no shows on this Captivate account');
  throw new Error(`this account has ${shows.length} shows. Put the show id in the env file and name that variable in brand.yaml (podcast.captivate_show_env). Run "captivate.mjs whoami" to see them.`);
}

// ---- episodes ---------------------------------------------------------------------------------------------

const COMMON_PAGE_SIZES = new Set([25, 50, 100, 200]);
async function fetchAllEpisodes(showId) {
  const seen = new Map(); let total = null;
  for (let page = 1; page <= 100; page++) {
    const json = await apiJson(`/shows/${showId}/episodes${page === 1 ? '' : `?page=${page}`}`, () => ({ method: 'GET' }));
    const batch = Array.isArray(json) ? json : Array.isArray(json.episodes) ? json.episodes : [];
    if (total == null) { const t = Number(json.count ?? json.total); if (Number.isFinite(t) && t > 0) total = t; }
    const before = seen.size;
    for (const e of batch) if (e && e.id != null) seen.set(e.id, e);
    const complete = total != null ? seen.size >= total : !COMMON_PAGE_SIZES.has(batch.length);
    if (!batch.length || seen.size === before || complete) break;
  }
  return [...seen.values()];
}
async function loadEpisodes({ showId, fresh }) {
  const dir = path.join(cacheDir(clientSlug(argv)), 'captivate-episodes');
  const cachePath = path.join(dir, `episodes-${showId}.json`);
  if (!fresh && fs.existsSync(cachePath)) {
    const cached = JSON.parse(await fsp.readFile(cachePath, 'utf8'));
    process.stderr.write(`using the saved list from ${String(cached.fetched_at).slice(0, 10)} (${cached.count} episodes); pass --fresh to fetch again\n`);
    return { episodes: cached.episodes, fetchedAt: cached.fetched_at };
  }
  const episodes = await fetchAllEpisodes(showId);
  const fetchedAt = new Date().toISOString();
  fs.mkdirSync(dir, { recursive: true });
  await fsp.writeFile(cachePath, JSON.stringify({ fetched_at: fetchedAt, show_id: showId, count: episodes.length, episodes }, null, 2));
  return { episodes, fetchedAt };
}

const todayUTC = () => new Date().toISOString().slice(0, 10);
const dashboardUrl = id => `https://app.captivate.fm/episode/${id}`;
function printEpisode(ep) {
  const id = ep.id || ep.episode_id;
  console.log(`episode id:  ${id}`);
  console.log(`number:      ${ep.episode_number ?? '?'}`);
  console.log(`status:      ${ep.status ?? '?'}`);
  if (ep.published_date) console.log(`date:        ${ep.published_date}`);
  console.log(`dashboard:   ${dashboardUrl(id)}`);
}

/** The approval check every send makes first. A dry run skips it (it sends nothing). */
function approve(file = null) {
  if (DRY) return;
  const a = approvalArgs(argv);
  requireApproval({ gateDir: a.gateDir, id: a.id, file, allowChat: a.allowChat });
}

// ---- commands ---------------------------------------------------------------------------------------------

async function cmdWhoami() {
  const shows = await listShows();
  console.log(`signed in: user ${cachedUser?.id || '?'}`);
  const pinned = await knownShowId();
  for (const s of shows) console.log(`  ${s.id}  ${s.title}${pinned === s.id ? '  <- this brand\'s show' : ''}`);
  if (!pinned && shows.length > 1) console.log('tip: put the show id in the env file and name that variable in brand.yaml as podcast.captivate_show_env');
}

async function cmdPublish() {
  const file = flag('file'), title = flag('title'), number = flag('number'), descFile = flag('description-file');
  if (!file || file === true || !title || title === true || number == null || number === true || !descFile || descFile === true) {
    throw new Error('usage: captivate.mjs publish --file <mp3> --title "..." --number N --description-file <txt> [--status Draft] [--date YYYY-MM-DD] --gate <dir> --id <id> [--dry-run]');
  }
  if (Number.isNaN(Number(number))) throw new Error('--number must be a number');
  if (!fs.existsSync(file)) throw new Error(`file not found: ${file}`);
  if (!fs.existsSync(descFile)) throw new Error(`description file not found: ${descFile}`);
  const status = String(flag('status', 'Draft'));
  if (!['Draft', 'Scheduled', 'Published'].includes(status)) throw new Error('--status must be Draft, Scheduled or Published');
  approve(file);                                                      // before any key or network
  const descText = await fsp.readFile(descFile, 'utf8');
  const fields = {
    title: cleanTitle(title, number),
    episode_number: String(Number(number)),
    episode_type: String(flag('type', 'full')),
    date: String(flag('date') || todayUTC()),
    status,
    summary: deriveSummary(descText),
    shownotes: descToHtml(descText),
  };
  const it = flag('itunes-title'); if (it && it !== true) fields.itunes_title = String(it).replace(/[\r\n]+/g, ' ').trim();
  const season = flag('season'); if (season != null && season !== true) fields.episode_season = String(Number(season));
  if (DRY) {
    const show = (await knownShowId()) ? '<show id: set>' : '<show id: not set, would ask Captivate>';
    console.log(JSON.stringify({ show, upload: `${path.basename(file)} (${(fs.statSync(file).size / 1e6).toFixed(1)} MB)`, episode: { ...fields, shownotes: `${fields.shownotes.length} characters of HTML` } }, null, 2));
    console.log(`dry-run OK (a ${status} episode; nothing uploaded, nothing created)`);
    return;
  }
  const showId = await resolveShowId();
  const buf = await fsp.readFile(file);
  process.stderr.write(`uploading ${path.basename(file)} (${(buf.length / 1e6).toFixed(1)} MB)...\n`);
  const media = await apiJson(`/shows/${showId}/media`, () => { const fd = new FormData(); fd.append('file', new Blob([buf]), path.basename(file)); return { method: 'POST', body: fd }; });
  const mediaId = media.media?.id;
  if (!mediaId) throw new Error('Captivate returned no media id for the upload');
  const json = await apiJson('/episodes', () => {
    const fd = new FormData();
    fd.append('shows_id', showId); fd.append('media_id', mediaId);
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    return { method: 'POST', body: fd };
  });
  printEpisode(json.episode || json);
}

const LINK_UPDATE_KEEP = ['itunes_subtitle', 'author', 'episode_art', 'explicit', 'donation_link', 'donation_text', 'itunes_block'];

async function cmdUpdate() {
  const id = positionals[0];
  if (!id) throw new Error('usage: captivate.mjs update <episodeId> [--title "..."] [--status Draft|Published] [--date YYYY-MM-DD] [--link <url>] [--keep-all] --gate <dir> --id <id> [--dry-run]');
  const linkFlag = flag('link'); let link = null;
  if (linkFlag != null) {
    let u; try { u = new URL(String(linkFlag)); } catch { throw new Error(`--link is not a web address: ${linkFlag}`); }
    if (u.protocol !== 'https:') throw new Error('--link must start with https://');
    link = u.toString();
  }
  approve();                                                          // before any key or network
  if (DRY && !getKey('CAPTIVATE_API_KEY')) {
    const changes = ['title', 'number', 'status', 'date', 'summary', 'description-file', 'itunes-title'].filter(k => flag(k) != null).map(k => `${k}=${flag(k)}`);
    if (link) changes.push(`link=${link}`);
    console.log(`DRY RUN, nothing sent. Would read episode ${id} and change: ${changes.join(', ') || 'nothing'}`);
    console.log('dry-run OK (checked on this machine only; no CAPTIVATE_API_KEY set)');
    return;
  }
  const keepAll = !!flag('keep-all') || !!link;
  const cur = (await apiJson(`/episodes/${id}`, () => ({ method: 'GET' }))).episode;
  if (!cur) throw new Error(`episode ${id} not found`);
  const number = flag('number', cur.episode_number);
  const title = (keepAll && flag('title') == null) ? String(cur.title ?? '') : cleanTitle(flag('title', cur.title), number);
  let summary = flag('summary', cur.summary || '');
  let shownotes = cur.shownotes || '';
  const descFile = flag('description-file');
  if (descFile && descFile !== true) { const d = await fsp.readFile(descFile, 'utf8'); shownotes = descToHtml(d); if (flag('summary') == null) summary = deriveSummary(d); }
  const itunesFlag = flag('itunes-title', keepAll ? (cur.itunes_title || '') : '');
  const mediaId = cur.media_id || cur.media?.id;
  const date = flag('date') || (keepAll && exactDate(cur.published_date)) || String(cur.published_date || '').replace(/[/]/g, '-').slice(0, 10) || todayUTC();
  if (keepAll && !flag('date') && !exactDate(cur.published_date)) throw new Error(`cannot read the exact publish time from "${cur.published_date}", nothing sent`);
  const fields = [['shows_id', cur.shows_id], ...(mediaId ? [['media_id', mediaId]] : []), ['title', title], ['itunes_title', itunesFlag === true ? '' : itunesFlag],
    ['date', date], ['episode_number', String(Number(number))], ['episode_type', cur.episode_type || 'full'], ['shownotes', shownotes], ['summary', summary],
    ['status', flag('status', cur.status)], ...(cur.episode_season != null ? [['episode_season', String(cur.episode_season)]] : [])];
  if (keepAll) { for (const k of LINK_UPDATE_KEEP) if (cur[k] != null && cur[k] !== '') fields.push([k, String(cur[k])]); const kl = link || cur.link; if (kl) fields.push(['link', kl]); }
  if (DRY) {
    console.log(`DRY RUN, nothing sent. PUT /episodes/${id}`);
    for (const [k, v] of fields) { const t = String(v); console.log(`  ${k.padEnd(16)} ${t.length > 120 ? `${t.slice(0, 80).replace(/\s+/g, ' ')}... (${t.length} characters)` : t}`); }
    return;
  }
  const json = await apiJson(`/episodes/${id}`, () => { const fd = new FormData(); for (const [k, v] of fields) fd.append(k, v); return { method: 'PUT', body: fd }; });
  printEpisode(json.episode || json);
  if (keepAll) {
    const after = (await apiJson(`/episodes/${id}`, () => ({ method: 'GET' }))).episode || {};
    const asked = new Set([...(link ? ['link'] : []), ...(descFile ? ['shownotes', 'summary'] : [])]);
    for (const [f, k] of [['title', 'title'], ['number', 'episode_number'], ['status', 'status'], ['itunes-title', 'itunes_title'], ['date', 'published_date'], ['summary', 'summary']]) if (flag(f) != null) asked.add(k);
    const norm = (k, v) => { const x = String(v ?? '').replace(/\r\n/g, '\n'); if (k === 'itunes_block' && x === '') return 'false'; if (k === 'episode_private' && x === '') return '0'; return x; };
    const watch = ['title', 'itunes_title', 'published_date', 'status', 'media_id', 'episode_number', 'episode_type', 'episode_season', 'shownotes', 'summary', 'explicit', 'itunes_block', 'link', 'episode_private'];
    const moved = watch.filter(k => !asked.has(k) && norm(k, cur[k]) !== norm(k, after[k]));
    console.log(moved.length ? `CHANGED besides what was asked: ${moved.join(', ')}` : 'nothing else changed');
    if ((link && after.link !== link) || moved.length) process.exitCode = 3;
  }
}

async function cmdGet() {
  const id = positionals[0];
  if (!id) throw new Error('usage: captivate.mjs get <episodeId> [--json]');
  const ep = (await apiJson(`/episodes/${id}`, () => ({ method: 'GET' }))).episode;
  if (!ep) throw new Error(`episode ${id} not found`);
  if (flag('json')) { console.log(JSON.stringify(ep, null, 2)); return; }
  printEpisode(ep);
}

async function cmdListEpisodes() {
  const showId = await resolveShowId();
  const { episodes, fetchedAt } = await loadEpisodes({ showId, fresh: !!flag('fresh') });
  const sorted = [...episodes].sort((a, b) => ((Number(b.episode_number) || 0) - (Number(a.episode_number) || 0)) || String(b.published_date || '').localeCompare(String(a.published_date || '')));
  if (flag('json')) { console.log(JSON.stringify({ fetched_at: fetchedAt, show_id: '<show id>', count: sorted.length, episodes: sorted }, null, 2)); return; }
  for (const e of sorted) console.log(`${String(e.episode_number ?? '-').padStart(4)}  ${String(e.published_date || '').replace(/[/]/g, '-').slice(0, 10).padEnd(10)}  ${String(e.status || '?').padEnd(9)}  ${String(e.title || '(untitled)').replace(/[\r\n]+/g, ' ')}`);
  process.stderr.write(`\n${sorted.length} episodes\n`);
}

const COMMANDS = { whoami: cmdWhoami, publish: cmdPublish, update: cmdUpdate, get: cmdGet, 'list-episodes': cmdListEpisodes };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (wantsHelp(argv)) { console.log(USAGE); process.exit(0); }
  if (!COMMANDS[cmd]) { console.error(USAGE); process.exit(1); }
  try { await COMMANDS[cmd](); }
  catch (e) { console.error(`error: ${e.message}`); process.exit(1); }
}
