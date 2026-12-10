/**
 * youtube.mjs: what yt-desc-links.mjs and yt-desc-answers.mjs share. Reading a brand's channels, and the
 * one way a description is ever written: the owner approves each change on the review page first.
 *
 * Channels come from brand.yaml (names of env variables only, never ids or tokens in the brand file):
 *   search:
 *     youtube:
 *       channels:
 *         - key: main
 *           name: Alex Sample
 *           channel_id_env: YOUTUBE_CHANNEL_ID_EXAMPLE      # the UC... id
 *           token_file_env: YOUTUBE_TOKEN_FILE_EXAMPLE      # path to an OAuth token json with youtube.force-ssl
 * The OAuth client is the file named by YOUTUBE_CLIENT_SECRET_FILE in the env file.
 * googleapis is an optional dependency (the root package.json); it is loaded only when YouTube is called.
 *
 * Writes: planChanges() opens a review folder (one card per video, a before and after page per video).
 * applyApproved() writes only the approved cards whose live description is still exactly the "before"
 * the owner saw, journals the old text first, and marks each approval used.
 */
import fs from 'node:fs';
import path from 'node:path';
import { getKey, projectGet } from '../../lib/env.mjs';
import { openReview, readApproval, requireApproved, markUsed } from '../funnel/approval.mjs';
import { escapeHtml } from './articles-lib.mjs';

export const MAX_DESC_BYTES = 5000;

/** { key: { key, name, id, token } } for the brand's channels. Ids and token paths are read from the env file. */
export function channelsFor(project) {
  const out = {};
  // default: the one channel publish.youtube names; search.youtube.channels lists more than one
  const yt = projectGet(project, 'publish.youtube', {}) || {};
  const list = projectGet(project, 'search.youtube.channels', null) || (yt.channel_id_env || yt.token_file_env
    ? [{ key: 'main', name: projectGet(project, 'name', 'main'), channel_id_env: yt.channel_id_env, token_file_env: yt.token_file_env }] : []);
  for (const c of list) {
    if (!c?.key) continue;
    for (const k of ['channel_id_env', 'token_file_env']) if (c[k] && !/^[A-Z][A-Z0-9_]*$/.test(c[k])) throw new Error(`search.youtube.channels[${c.key}].${k} must be the NAME of an env variable`);
    out[c.key] = { key: c.key, name: c.name || c.key, id: c.channel_id_env ? getKey(c.channel_id_env) : '', token: c.token_file_env ? getKey(c.token_file_env).replace(/^~(?=\/|$)/, process.env.HOME) : '' };
  }
  return out;
}

let googleMod;
async function google() {
  if (googleMod) return googleMod;
  try { googleMod = (await import('googleapis')).google; }
  catch { throw new Error('the "googleapis" package is not installed. Run: node scripts/doctor.mjs --install (it is an optional dependency, only needed for YouTube descriptions)'); }
  return googleMod;
}
/** A YouTube client acting as one channel. Refreshed access tokens are saved without ever dropping the refresh token. */
export async function ytFor(ch) {
  const secretFile = getKey('YOUTUBE_CLIENT_SECRET_FILE').replace(/^~(?=\/|$)/, process.env.HOME);
  if (!secretFile || !fs.existsSync(secretFile)) throw new Error('YOUTUBE_CLIENT_SECRET_FILE is not set (or the file is missing) in the env file');
  if (!ch?.token || !fs.existsSync(ch.token)) throw new Error(`no OAuth token for channel ${ch?.key}: set the env variable its token_file_env names`);
  const g = await google();
  const cs = JSON.parse(fs.readFileSync(secretFile, 'utf8')), c = cs.installed || cs.web;
  const oauth2 = new g.auth.OAuth2(c.client_id, c.client_secret);
  oauth2.setCredentials(JSON.parse(fs.readFileSync(ch.token, 'utf8')));
  oauth2.on('tokens', (t) => {
    const merged = { ...JSON.parse(fs.readFileSync(ch.token, 'utf8')), ...t };
    fs.writeFileSync(ch.token, JSON.stringify(merged, null, 2), { mode: 0o600 });
  });
  return g.youtube({ version: 'v3', auth: oauth2 });
}
/** The token must act as the channel the brand names (1 unit). */
export async function checkChannel(yt, ch) {
  const r = await yt.channels.list({ part: 'id', mine: true });
  const id = r.data.items?.[0]?.id;
  if (!ch.id || id !== ch.id) throw new Error(`${ch.key} token acts as a different channel than ${ch.key}'s channel_id_env names`);
}
export async function listUploads(yt, channelId) {
  const playlistId = `UU${channelId.slice(2)}`, out = [];
  let pageToken;
  do {
    const r = await yt.playlistItems.list({ part: 'contentDetails,status', playlistId, maxResults: 50, pageToken });
    for (const i of r.data.items || []) out.push({ id: i.contentDetails.videoId, privacy: i.status?.privacyStatus });
    pageToken = r.data.nextPageToken;
  } while (pageToken);
  return out;
}
export async function getVideos(yt, ids) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const r = await yt.videos.list({ part: 'snippet,contentDetails,status', id: ids.slice(i, i + 50).join(','), maxResults: 50 });
    for (const v of r.data.items || []) out.set(v.id, v);
  }
  return out;
}
export function seconds(iso = '') {
  const m = String(iso).match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/) || [];
  return (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0);
}
export function isShort(v) {
  const text = `${v.snippet.title}\n${v.snippet.description || ''}\n${(v.snippet.tags || []).join(' ')}`.toLowerCase();
  return /#shorts?\b/.test(text) || seconds(v.contentDetails?.duration) <= 60;
}
export const isQuota = (e) => /quota/i.test(e?.message || '') || e?.errors?.some?.((x) => /quota/i.test(x.reason || ''));
export function readJsonl(p) {
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
/** videos.update replaces the whole snippet: every writable field is copied from the live video; only the description changes. */
export function snippetFor(live, description) {
  const s = live.snippet, out = { title: s.title, description, categoryId: s.categoryId };
  if (s.tags) out.tags = s.tags;
  if (s.defaultLanguage) out.defaultLanguage = s.defaultLanguage;
  if (s.defaultAudioLanguage) out.defaultAudioLanguage = s.defaultAudioLanguage;
  return out;
}
export const descOk = (d) => Buffer.byteLength(d) <= MAX_DESC_BYTES && !/[<>]/.test(d);
/** What the owner approves for one video. */
export const changePayload = (r) => ({ id: r.id, oldDescription: r.oldDescription, newDescription: r.newDescription });

function diffPage(r, openUrl, openLabel) {
  const pre = (s) => `<pre>${escapeHtml(s)}</pre>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(r.title)}</title>
<style>:root{color-scheme:light dark;font-family:system-ui,sans-serif;line-height:1.5}body{max-width:1100px;margin:auto;padding:20px}pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:16px;border-radius:12px;background:#f1f1ee;font-size:15px}@media(prefers-color-scheme:dark){pre{background:#23262a}}.cols{display:grid;gap:20px}@media(min-width:900px){.cols{grid-template-columns:1fr 1fr}}h1{font-size:22px}</style></head>
<body><h1>${escapeHtml(r.title)}</h1><p>${openUrl(r) ? `<a href="${escapeHtml(openUrl(r))}">${escapeHtml(openLabel)}</a>. ` : ''}${escapeHtml(r.why || '')}</p>
<div class="cols"><section><h2>Now</h2>${pre(r.oldDescription)}</section><section><h2>After your OK</h2>${pre(r.newDescription)}</section></div></body></html>`;
}
/**
 * Open a review of planned text changes (a YouTube description by default; show notes reuse it).
 * rows: [{ channel, id, title, oldDescription, newDescription, why, summary }] (the two texts are "before" and "after").
 * Writes <dir>/plan.json, <dir>/videos/<id>.html and the review page. Returns the folder.
 */
export function planChanges(dir, { client, dateline, note, rows, format = 'YouTube description change',
  openUrl = (r) => `https://www.youtube.com/watch?v=${encodeURIComponent(r.id)}`, openLabel = 'Open the video' }) {
  fs.mkdirSync(path.join(dir, 'videos'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify({ at: new Date().toISOString(), rows }, null, 2));
  for (const r of rows) fs.writeFileSync(path.join(dir, 'videos', `${r.id}.html`), diffPage(r, openUrl, openLabel));
  openReview(dir, {
    client, dateline, note,
    items: rows.map((r) => ({ id: r.id, title: r.title, format, lane: 'core', pillar: r.channelName,
      link: { label: 'See before and after', url: `videos/${r.id}.html` }, summary: r.summary || r.why, detail: r.why, payload: changePayload(r) })),
  });
  return dir;
}
/**
 * Write the approved changes of one review folder.
 *   getLive(row)            -> the live object, or null; liveText(live) reads its current text (default snippet.description)
 *   validate(text)          -> false when the target would refuse the new text (default: YouTube's limits)
 *   write(row, live, text)  -> performs videos.update
 *   journal                 path of applied.jsonl (the old text goes there BEFORE the write)
 * A change is written only when: the page was submitted and stamped, this card was approved, the payload is
 * exactly what was shown, it was not used before, and the live description still equals the "before".
 * Returns { written: [id], refused: [{ id, reason }], stoppedForQuota }.
 */
export async function applyApproved({ dir, getLive, write, journal, undone, limit = Infinity, dry = false, log = () => {},
  liveText = (live) => live.snippet.description || '', validate = descOk }) {
  const plan = JSON.parse(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8'));
  const decision = readApproval(dir);
  const out = { written: [], refused: [], stoppedForQuota: false };
  if (!decision.submitted) { log('nothing submitted on the review page yet; nothing written'); return out; }
  if (!decision.stamped) { log(decision.why); for (const id of decision.picked) if (plan.rows.some((r) => r.id === id)) out.refused.push({ id, reason: decision.why }); return out; }
  for (const r of plan.rows) {
    if (out.written.length >= limit) break;
    if (!decision.approved.has(r.id)) continue;
    try {
      requireApproved(dir, r.id, changePayload(r));
      if (!validate(r.newDescription)) throw new Error('the new text would not be accepted by the target');
      const live = await getLive(r);
      if (!live) throw new Error('video not found');
      if (String(liveText(live) ?? '') !== r.oldDescription) throw new Error('the live text changed since the review opened; open a new review');
      if (dry) { out.written.push(r.id); log(`would write ${r.id}  ${r.title}`); continue; }
      const at = new Date().toISOString();
      fs.mkdirSync(path.dirname(journal), { recursive: true });
      fs.appendFileSync(journal, JSON.stringify({ at, channel: r.channel, id: r.id, title: r.title, kind: r.kind || 'change', oldDescription: r.oldDescription, newDescription: r.newDescription, ...(r.extra || {}) }) + '\n');
      try { await write(r, live, r.newDescription); }
      catch (e) {
        if (undone) fs.appendFileSync(undone, JSON.stringify({ id: r.id, appliedAt: at, at: new Date().toISOString(), note: `write failed, nothing changed: ${String(e.message).slice(0, 200)}` }) + '\n');
        if (isQuota(e)) { out.stoppedForQuota = true; log(`quota used up after ${out.written.length} updates; run again tomorrow`); break; }
        throw e;
      }
      markUsed(dir, r.id);
      out.written.push(r.id);
      log(`updated ${r.id}  ${r.title}`);
    } catch (e) { out.refused.push({ id: r.id, reason: e.message }); log(`refused ${r.id}: ${e.message}`); }
  }
  return out;
}
/** The newest review folder under root, or null. */
export function latestDir(root) {
  try { const d = fs.readdirSync(root, { withFileTypes: true }).filter((x) => x.isDirectory()).map((x) => x.name).sort(); return d.length ? path.join(root, d.at(-1)) : null; } catch { return null; }
}
/** --name value or --name=value from argv. */
export function opt(argv, name, def) {
  const i = argv.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (i === -1) return def;
  if (argv[i].includes('=')) return argv[i].split('=').slice(1).join('=');
  const n = argv[i + 1];
  return n && !n.startsWith('--') ? n : def;
}
/** --limit N, or "all" for no cap. */
export function parseLimit(v) {
  if (/^(all|none|0)$/i.test(String(v).trim())) return Infinity;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new Error('--limit must be a whole number of videos, or "all" for no cap');
  return n;
}
