#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getKey, loadProject, projectGet, readJson, writeJsonAtomic, wantsHelp } from '../../lib/env.mjs';
import { plugSpec, loadPlug } from '../../lib/plugs.mjs';
import { verifyStamp, itemFiles, sha256File, stampId } from './approval.mjs';

export const SCHEMA = 'publicist.manifest/1';
export const EVENTS = ['approved', 'scheduled', 'published', 'week_done'];
export const CAPTION_CHANNELS = ['instagram', 'facebook', 'youtube', 'tiktok', 'linkedin', 'twitter'];
const MIME = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown' };
const isUrl = (s) => /^https?:\/\//i.test(String(s || ''));
const mimeOf = (f) => MIME[path.extname(String(f)).toLowerCase()] || 'application/octet-stream';

export async function hostCustom(spec, src) {
  const key = `${new Date().toISOString().slice(0, 10)}/${Date.now()}-${path.basename(src)}`.replace(/\s+/g, '_');
  if (spec.use === 'local') {
    if (!spec.dir || !spec.base_url) throw new Error('connections.storage local needs dir (a folder your web server serves) and base_url (the address of that folder)');
    const dest = path.join(String(spec.dir).replace(/^~(?=\/|$)/, process.env.HOME || ''), key);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
    return `${String(spec.base_url).replace(/\/$/, '')}/${encodeURI(key)}`;
  }
  const plug = await loadPlug(spec, 'storage');
  const r = await plug.put({ file: path.resolve(src), key, mime: mimeOf(src), bytes: fs.statSync(src).size });
  if (!r || r.ok === false || !isUrl(r.url)) throw new Error(`the storage plug ${plug.label} returned no public url${r && r.why ? `: ${r.why}` : ''}`);
  return r.url;
}

async function weekPush() { return import('../../scripts/week-push.mjs'); }

function approvedIds(sel, data, others) {
  const byId = new Map((data.creatives || []).map((c) => [c.id, c]));
  return (sel.approved || []).map((a) => a && a.id).filter((id) => byId.has(id) && !others[byId.get(id).kind]);
}

export async function buildManifest(gateDir, project, { plan = null, start = null, now = new Date() } = {}) {
  gateDir = path.resolve(gateDir);
  const v = verifyStamp(gateDir);
  if (!v.ok) throw new Error(v.why);
  const { data, sel } = v;
  if (!data || data.mode !== 'creative') throw new Error('the manifest is made from the second gate: data.json must have "mode": "creative"');
  const wp = await weekPush();
  const st = sel._submitted;
  const sid = stampId(sel);
  const posting = projectGet(project, 'posting', {});
  const tz = posting.timezone;
  if (!tz) throw new Error(`project "${project.slug}" has no posting.timezone`);
  const { todayIn, addDays } = await import('../../scripts/schedule.mjs');
  const built = wp.buildPlan(data, sel, { gateDir, posting, channels: projectGet(project, 'channels', {}), magnets: projectGet(project, 'lead_magnets', []), start: start || addDays(todayIn(tz, now), 1), taken: [] });
  const wanted = new Set(approvedIds(sel, data, wp.OTHER_POSTERS));
  const saved = plan || readJson(path.join(gateDir, 'push-plan.json'));
  const savedIds = new Set(((saved && saved.calendar) || []).map((c) => c.id));
  const useSaved = Boolean(saved) && savedIds.size === wanted.size && [...wanted].every((id) => savedIds.has(id));
  const timeOf = new Map(((useSaved ? saved : built).calendar || []).map((c) => [c.id, c]));
  const rowsOf = (id) => ((useSaved ? saved.plan : built.plan) || []).filter((r) => r.id === id);
  const results = (readJson(path.join(gateDir, 'push-results-real.json'), []) || []).filter((r) => r && r.ok);
  const byId = new Map(data.creatives.map((c) => [c.id, c]));
  const items = [], skipped = [];
  for (const a of sel.approved || []) {
    const base = a && byId.get(a.id);
    if (!base) { skipped.push({ id: a && a.id, why: 'approved but not in data.json' }); continue; }
    const own = wp.OTHER_POSTERS[base.kind];
    const hashes = (st.files || {})[base.id] || {};
    const sources = own ? itemFiles(base, gateDir) : wp.filesOf(base, gateDir, a.pick || null);
    const files = sources.map((f) => {
      if (isUrl(f)) return { name: path.basename(new URL(f).pathname) || 'file', url: f, path: null, sha256: null, bytes: null, mime: mimeOf(new URL(f).pathname) };
      if (!fs.existsSync(f)) throw new Error(`${base.id}: the approved file is missing: ${f}`);
      const sha = sha256File(f);
      if (!Object.values(hashes).includes(sha)) throw new Error(`${base.id}: ${path.basename(f)} is not a file the reviewer approved (or it changed after approval). Put the new version through the review page`);
      return { name: path.basename(f), source: f, path: null, sha256: sha, bytes: fs.statSync(f).size, mime: mimeOf(f) };
    });
    const cal = own ? null : built.calendar.find((c) => c.id === base.id);
    const when = own ? null : timeOf.get(base.id) || cal;
    const caption = typeof a.caption === 'string' && a.caption.trim() ? a.caption : String(base.caption || '');
    const captions = cal ? Object.fromEntries(CAPTION_CHANNELS.filter((c) => typeof cal.texts[c] === 'string').map((c) => [c, cal.texts[c]])) : { default: caption };
    const rows = own ? [] : rowsOf(base.id);
    items.push({
      id: base.id,
      kind: base.kind,
      title: base.title || base.hook || base.ytTitle || null,
      approval_stamp_id: sid,
      approved_at: st.at,
      scheduled_at: when && !when.draft ? when.when : null,
      draft: Boolean(when && when.draft),
      schedule: own ? 'own_poster' : useSaved ? 'planned' : 'proposed',
      posted_by: own ? `other: ${own}` : 'publicist',
      captions,
      youtube_title: cal && cal.texts.youtubeTitle ? cal.texts.youtubeTitle : null,
      first_comment: cal && cal.texts.firstComment ? cal.texts.firstComment : null,
      channels: rows.map((r) => ({ channel: r.channel, type: r.type || null, mode: r.mode, when: r.when, text: r.text, title: r.title || null, first_comment: r.firstComment || null })),
      files,
      magnet: cal && cal.magnet ? cal.magnet : null,
      duration: Number(base.duration) > 0 ? Number(base.duration) : null,
      note: a.note || null,
      posts: results.filter((r) => r.id === base.id).map((r) => ({ channel: r.channel, post_id: r.post_id || null, when: r.when, mode: r.mode })),
    });
  }
  for (const id of sel.rejected || []) skipped.push({ id, why: 'rejected on the review page' });
  for (const f of sel.fixes || []) skipped.push({ id: f.id, why: 'sent back for a fix' });
  return {
    schema: SCHEMA,
    client: project.slug,
    brand: project.data.brand_name || project.data.name || project.slug,
    week: path.basename(gateDir),
    gate: gateDir,
    created_at: now.toISOString(),
    timezone: tz,
    approval: { stamp_id: sid, submitted_at: st.at, via: st.via, data_sha256: st.data },
    items,
    skipped,
    notes: built.notes,
  };
}

export function writeExport(manifest, outDir) {
  outDir = path.resolve(outDir);
  if (fs.existsSync(outDir) && fs.readdirSync(outDir).length && !fs.existsSync(path.join(outDir, 'manifest.json'))) throw new Error(`${outDir} is not empty and holds no manifest.json: pick an empty folder (the export replaces what is inside it)`);
  fs.rmSync(path.join(outDir, 'items'), { recursive: true, force: true });
  const out = structuredClone(manifest);
  for (const it of out.items) {
    const dir = path.join(outDir, 'items', it.id);
    fs.mkdirSync(dir, { recursive: true });
    const used = new Set();
    for (const f of it.files) {
      if (!f.source) continue;
      let name = f.name, n = 1;
      while (used.has(name)) name = `${path.parse(f.name).name}-${++n}${path.extname(f.name)}`;
      used.add(name);
      fs.copyFileSync(f.source, path.join(dir, name));
      if (sha256File(path.join(dir, name)) !== f.sha256) throw new Error(`${it.id}: ${name} changed while it was being copied`);
      f.name = name;
      f.path = path.posix.join('items', it.id, name);
    }
    for (const [ch, text] of Object.entries(it.captions)) fs.writeFileSync(path.join(dir, `caption.${ch}.txt`), `${text}\n`);
  }
  writeJsonAtomic(path.join(outDir, 'manifest.json'), out);
  return { outDir, manifest: out };
}

export function hooksOf(project) {
  const raw = projectGet(project, 'connections.hooks', null);
  if (!raw) return {};
  const out = {};
  for (const [event, v] of Object.entries(raw)) {
    if (!EVENTS.includes(event)) throw new Error(`connections.hooks.${event}: unknown event (${EVENTS.join(', ')})`);
    const list = (Array.isArray(v) ? v : [v]).filter(Boolean).map((t) => (typeof t === 'string' ? (isUrl(t) ? { url: t } : { command: t }) : { ...t }));
    for (const t of list) {
      if (!t.command && !t.url && !t.url_env) throw new Error(`connections.hooks.${event}: each target needs command, url or url_env`);
      for (const k of ['url_env', 'secret_env']) if (t[k] && !/^[A-Z][A-Z0-9_]*$/.test(String(t[k]))) throw new Error(`connections.hooks.${event}.${k} must be the NAME of an env variable`);
    }
    if (list.length) out[event] = list;
  }
  return out;
}

const targetLabel = (t) => (t.command ? `command "${t.command}"` : t.url_env ? `webhook ${t.url_env}` : `webhook ${t.url}`);

function runHookCommand(t, envelope) {
  return new Promise((resolve) => {
    const child = spawn('/bin/sh', ['-c', t.command], { env: { ...process.env, PUBLICIST_EVENT: envelope.event, PUBLICIST_CLIENT: envelope.client, PUBLICIST_ITEM_ID: envelope.entry ? envelope.entry.id : '' }, stdio: ['pipe', 'ignore', 'pipe'] });
    let err = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), Math.max(1, Number(t.timeout_s) || 60) * 1000);
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, why: e.message }); });
    child.on('close', (code) => { clearTimeout(timer); resolve(code === 0 ? { ok: true } : { ok: false, why: (err.trim().split('\n').pop() || `exit ${code}`).slice(0, 200) }); });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(envelope));
  });
}

async function postHook(t, envelope) {
  const url = t.url_env ? getKey(String(t.url_env)) : t.url;
  if (!url) return { ok: false, why: `${t.url_env} is not set in the env file` };
  const body = JSON.stringify(envelope);
  const headers = { 'Content-Type': 'application/json', 'X-Publicist-Event': envelope.event };
  if (t.secret_env) {
    const secret = getKey(String(t.secret_env));
    if (!secret) return { ok: false, why: `${t.secret_env} is not set in the env file` };
    headers['X-Publicist-Signature'] = `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
  }
  try {
    const res = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(Math.max(1, Number(t.timeout_s) || 15) * 1000) });
    return res.ok ? { ok: true } : { ok: false, why: `HTTP ${res.status}` };
  } catch (e) { return { ok: false, why: e.name === 'TimeoutError' ? 'timed out' : e.message }; }
}

export function envelopesFor(event, manifest, { ids = null, extra = {}, now = new Date() } = {}) {
  const head = { event, client: manifest.client, week: manifest.week, at: now.toISOString(), stamp_id: manifest.approval.stamp_id };
  if (event === 'week_done') return [{ ...head, manifest }];
  const want = ids ? new Set(ids) : null;
  return manifest.items.filter((it) => !want || want.has(it.id)).map((it) => ({ ...head, entry: { ...it, ...(extra[it.id] || {}) } }));
}

export async function fireHooks(event, { project, gateDir, manifest = null, ids = null, extra = {}, dryRun = false, say = (m) => console.log(`[hooks] ${m}`) } = {}) {
  if (!EVENTS.includes(event)) throw new Error(`unknown event "${event}" (${EVENTS.join(', ')})`);
  const targets = hooksOf(project)[event];
  if (!targets) return { fired: 0, failed: 0, skipped: 0, payloads: [] };
  gateDir = path.resolve(gateDir);
  const v = verifyStamp(gateDir);
  if (!v.ok) { say(`${event}: not fired. ${v.why}`); return { fired: 0, failed: 0, skipped: 0, payloads: [], refused: v.why }; }
  const m = manifest || await buildManifest(gateDir, project);
  if (m.approval.stamp_id !== stampId(v.sel)) throw new Error('the manifest was made from a different review page submit; make it again');
  const approved = new Set((v.sel.approved || []).map((a) => a && a.id));
  const envelopes = envelopesFor(event, m, { ids, extra }).filter((e) => !e.entry || approved.has(e.entry.id));
  const logFile = path.join(gateDir, 'hooks-sent.json');
  const sent = readJson(logFile, {}) || {};
  const out = { fired: 0, failed: 0, skipped: 0, payloads: envelopes };
  for (const env of envelopes) {
    for (const [i, t] of targets.entries()) {
      const key = `${event}:${env.entry ? env.entry.id : 'week'}:${env.stamp_id}:${i}`;
      if (dryRun) { say(`dry run: ${event} ${env.entry ? env.entry.id : '(week)'} -> ${targetLabel(t)}\n${JSON.stringify(env, null, 2)}`); continue; }
      if (sent[key] && sent[key].ok) { out.skipped++; continue; }
      const r = t.command ? await runHookCommand(t, env) : await postHook(t, env);
      sent[key] = { ok: r.ok, at: new Date().toISOString(), ...(r.ok ? {} : { why: r.why }) };
      writeJsonAtomic(logFile, sent);
      if (r.ok) out.fired++; else { out.failed++; say(`${event} ${env.entry ? env.entry.id : '(week)'} -> ${targetLabel(t)} failed: ${r.why}`); }
    }
  }
  if (!dryRun && (out.fired || out.failed)) say(`${event}: ${out.fired} sent, ${out.failed} failed${out.skipped ? `, ${out.skipped} already sent` : ''}`);
  return out;
}

const USAGE = 'usage: connect.mjs fire <approved|scheduled|published|week_done> <gateDir> --client <slug> [--id <item id>]... [--dry-run] | manifest <gateDir> --client <slug>';

async function main() {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv) || !argv.length) { console.log(USAGE); return 0; }
  const VALUE = new Set(['--client', '--id']);
  const pos = argv.filter((a, i) => !a.startsWith('--') && !VALUE.has(argv[i - 1]));
  const ids = argv.flatMap((a, i) => (argv[i - 1] === '--id' ? [a] : []));
  const project = await loadProject();
  if (pos[0] === 'manifest' && pos[1]) { console.log(JSON.stringify(await buildManifest(pos[1], project), null, 2)); return 0; }
  if (pos[0] !== 'fire' || !pos[1] || !pos[2]) { console.error(USAGE); return 1; }
  const r = await fireHooks(pos[1], { project, gateDir: pos[2], ids: ids.length ? ids : null, dryRun: argv.includes('--dry-run') });
  if (r.refused) return 1;
  if (!hooksOf(project)[pos[1]]) console.log(`[hooks] no hook is set for "${pos[1]}" in connections.hooks`);
  return r.failed ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().then((c) => process.exit(c)).catch((e) => { console.error(`[connect] ${e.message}`); process.exit(1); });
