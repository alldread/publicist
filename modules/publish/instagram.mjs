#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getKey, loadProject, projectGet, projectKey, clientSlug, wantsHelp, sleep } from '../../lib/env.mjs';
import { requireApproval, approvalArgs } from './approval.mjs';

const MIME = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4' };

async function hostMedia(src, { dryRun = false } = {}) {
  if (/^https?:\/\//.test(src)) return src;
  if (!fs.existsSync(src)) throw new Error(`media not found: ${src}`);
  const ext = path.extname(src).toLowerCase();
  if (!MIME[ext]) throw new Error(`unsupported media type "${ext}" (${path.basename(src)})`);
  if (dryRun) return `<would upload ${path.basename(src)}, ${(fs.statSync(src).size / 1e6).toFixed(1)} MB>`;
  const supaUrl = getKey('SUPABASE_URL').replace(/\/$/, '');
  const supaKey = getKey('SUPABASE_SERVICE_KEY');
  const bucket = getKey('SUPABASE_BUCKET', 'publicist');
  if (!supaUrl || !supaKey) throw new Error(`cannot host "${path.basename(src)}": set SUPABASE_URL and SUPABASE_SERVICE_KEY in the env file, or pass an https link`);
  const key = `${new Date().toISOString().slice(0, 10)}/${Date.now()}-${path.basename(src)}`.replace(/\s+/g, '_');
  const res = await fetch(`${supaUrl}/storage/v1/object/${bucket}/${encodeURI(key)}`, {
    method: 'POST', headers: { Authorization: `Bearer ${supaKey}`, 'Content-Type': MIME[ext], 'x-upsert': 'true' }, body: fs.readFileSync(src),
  });
  if (!res.ok) throw new Error(`media upload failed (HTTP ${res.status}): ${(await res.text()).slice(0, 200)}`);
  return `${supaUrl}/storage/v1/object/public/${bucket}/${encodeURI(key)}`;
}

export const GRAPH = 'https://graph.facebook.com/v25.0';
export const PUBLISH_SCOPE = 'instagram_content_publish';
export const GRADUATION = { manual: 'MANUAL', automatic: 'SS_PERFORMANCE' };
const POLL_MS = 10000, POLL_MAX_MS = 10 * 60000;
const USAGE = 'usage: instagram.mjs check --client <slug> | publish --client <slug> --file <mp4|url> --caption "..." [--first-comment "..."] [--trial manual|automatic] [--no-feed] [--cover-url <url>] (--gate <dir> --id <id> | --dry-run) | status --container <id>';

export const hasPublishScope = scopes => Array.isArray(scopes) && scopes.includes(PUBLISH_SCOPE);

export function containerParams({ videoUrl, caption = '', trial = null, shareToFeed = true, coverUrl = null }) {
  if (trial && !GRADUATION[trial]) throw new Error('--trial takes manual or automatic');
  if (/[‒–—―]/.test(caption)) throw new Error('a long dash in the caption; rewrite the sentence');
  if (/https?:\/\/|\bwww\./i.test(caption)) throw new Error('a link in an Instagram caption does nothing; use the keyword sentence instead');
  if (caption.length > 2200) throw new Error(`the caption is ${caption.length} characters; Instagram allows 2,200`);
  const p = { media_type: 'REELS', video_url: videoUrl, caption, share_to_feed: shareToFeed ? 'true' : 'false' };
  if (trial) p.trial_params = JSON.stringify({ graduation_strategy: GRADUATION[trial] });
  if (coverUrl) p.cover_url = coverUrl;
  return p;
}

export async function pollUntilFinished(read, { sleep, pollMs = POLL_MS, maxMs = POLL_MAX_MS, now = Date.now } = {}) {
  const t0 = now();
  for (;;) {
    const r = await read();
    const code = String(r?.status_code || '').toUpperCase();
    if (code === 'FINISHED' || code === 'PUBLISHED') return r;
    if (code === 'ERROR' || code === 'EXPIRED') throw new Error(`Meta could not process the video (${code}${r?.status ? `: ${r.status}` : ''})`);
    if (now() - t0 >= maxMs) throw new Error(`the video was still ${code || 'processing'} after ${Math.round(maxMs / 60000)} minutes`);
    await sleep(pollMs);
  }
}
const redact = s => String(s).replace(/(access|input)_token=[^&\s]+/g, '$1_token=...');
const log = (...a) => console.error('[instagram]', ...a);

function creds(project) {
  const token = projectKey(project, 'publish.instagram.token_env');
  const userId = projectKey(project, 'publish.instagram.user_id_env');
  if (!token || !userId) {
    const names = [projectGet(project, 'publish.instagram.token_env'), projectGet(project, 'publish.instagram.user_id_env')].filter(Boolean);
    const e = new Error(`Instagram is not set up for ${project.slug}: ${names.length ? `put values for ${names.join(' and ')} in the env file` : 'name publish.instagram.token_env and user_id_env in brand.yaml'} (docs/publish.md "Instagram").`);
    e.code = 2; throw e;
  }
  return { token, userId };
}
async function graph(method, p, params, token) {
  const url = new URL(p.startsWith('http') ? p : `${GRAPH}${p}`);
  const init = { method };
  if (method === 'GET') { for (const [k, v] of Object.entries(params || {})) if (v != null) url.searchParams.set(k, String(v)); url.searchParams.set('access_token', token); }
  else { const b = new URLSearchParams(); for (const [k, v] of Object.entries(params || {})) if (v != null) b.set(k, String(v)); b.set('access_token', token); init.body = b; init.headers = { 'Content-Type': 'application/x-www-form-urlencoded' }; }
  const res = await fetch(url, init);
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.error) { const e = j.error || {}; throw new Error(`Meta ${method} ${p.split('?')[0]} ${res.status}${e.code ? ` (#${e.code})` : ''}: ${redact(e.message || JSON.stringify(j).slice(0, 200))}`); }
  await sleep(120);
  return j;
}
async function scopes(token) {
  const d = (await graph('GET', '/debug_token', { input_token: token }, token)).data || {};
  if (d.is_valid === false) throw new Error('Meta says the token is not valid; make a new one');
  return Array.isArray(d.scopes) ? d.scopes : [];
}
async function quota({ token, userId }) {
  try { const d = ((await graph('GET', `/${userId}/content_publishing_limit`, { fields: 'quota_usage,config' }, token)).data || [])[0] || {}; return { used: d.quota_usage ?? null, total: d.config?.quota_total ?? null }; }
  catch (e) { return { used: null, total: null, error: e.message }; }
}

async function cmdCheck(project) {
  const c = creds(project);
  const s = await scopes(c.token); const q = await quota(c);
  if (!hasPublishScope(s)) { const e = new Error(`the token lacks ${PUBLISH_SCOPE} (has: ${s.join(', ') || 'none'}). Make a new token with it (docs/publish.md).`); e.code = 2; throw e; }
  console.log(`ok: the token carries ${PUBLISH_SCOPE}; ${q.used ?? '?'} of ${q.total ?? '?'} posts used in the last 24 hours`);
}

async function cmdPublish(project, flag, argv) {
  const dry = argv.includes('--dry-run');
  const file = flag('file'); const caption = String(flag('caption') || '');
  if (!file) throw new Error('publish needs --file <mp4 or https link>');
  const trialRaw = flag('trial'); const trial = trialRaw ? (trialRaw === true ? 'manual' : String(trialRaw)) : null;
  const firstComment = flag('first-comment') || null;
  const isUrl = /^https?:\/\//.test(file);
  if (!isUrl && !fs.existsSync(file)) throw new Error(`file not found: ${file}`);
  const params = containerParams({ videoUrl: isUrl ? file : '<hosted link>', caption, trial, shareToFeed: !argv.includes('--no-feed'), coverUrl: flag('cover-url') || null });
  if (dry) {
    console.log(JSON.stringify({ ...params, video_url: isUrl ? file : `<would upload ${path.basename(file)}>` }, null, 2));
    console.log(`dry-run OK (${trial ? `trial reel, ${trial}` : 'reel'}${firstComment ? ', then the first comment' : ''}; nothing hosted, nothing published)`);
    return;
  }
  const ap = approvalArgs(argv);
  const { item } = requireApproval({ ...ap, file: isUrl ? null : file });
  if (isUrl && !ap.allowChat && ![...(item.assets || []), item.fullFile].includes(file)) throw new Error(`${file} is not a file of the approved item "${ap.id}"`);
  const c = creds(project);
  if (!hasPublishScope(await scopes(c.token))) { const e = new Error(`the token lacks ${PUBLISH_SCOPE}; nothing published`); e.code = 2; throw e; }
  params.video_url = await hostMedia(file);
  const box = await graph('POST', `/${c.userId}/media`, params, c.token);
  log(`container ${box.id} made${trial ? ' (trial reel)' : ''}; waiting for Meta to process the video`);
  await pollUntilFinished(() => graph('GET', `/${box.id}`, { fields: 'status_code,status' }, c.token), { sleep });
  const pub = await graph('POST', `/${c.userId}/media_publish`, { creation_id: box.id }, c.token);
  const mediaId = String(pub.id);
  let media = {}, partial = false;
  try { media = await graph('GET', `/${mediaId}`, { fields: 'id,permalink,timestamp,media_product_type' }, c.token); } catch (e) { log(`published as ${mediaId}, but reading it back failed: ${e.message}`); }
  if (firstComment) { try { await graph('POST', `/${mediaId}/comments`, { message: firstComment }, c.token); } catch (e) { partial = true; log(`the first comment failed: ${e.message}`); } }
  log(`published ${ap.id} as ${mediaId}${media.permalink ? ` ${media.permalink}` : ''}${trial ? ` (trial reel, ${trial})` : ''}`);
  console.log(JSON.stringify({ mediaId, permalink: media.permalink || null, containerId: box.id, trial: trial || false, postedAt: media.timestamp || null }));
  if (partial) process.exitCode = 3;
}

async function main() {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv) || !argv.length) { console.log(USAGE); return; }
  const flag = n => { const i = argv.indexOf(`--${n}`); if (i >= 0) return argv[i + 1] != null && !argv[i + 1].startsWith('--') ? argv[i + 1] : true; return null; };
  const project = await loadProject(clientSlug(argv));
  const cmd = argv.find(a => ['check', 'publish', 'status'].includes(a));
  if (cmd === 'check') return cmdCheck(project);
  if (cmd === 'publish') return cmdPublish(project, flag, argv);
  if (cmd === 'status') { const c = creds(project); if (!flag('container')) throw new Error('status needs --container <id>'); console.log(JSON.stringify(await graph('GET', `/${flag('container')}`, { fields: 'status_code,status' }, c.token))); return; }
  console.error(USAGE); process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(`[instagram] ${e.message}`); process.exit(e.code === 2 ? 2 : 1); });
}
