#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { CONFIG_DIR, PLUGIN_ROOT, loadEnv, cacheDir, clientSlug, readJson } from '../../lib/env.mjs';

export const VIA = 'review-server';

export function stampKeyFile() {
  loadEnv();
  return process.env.PUBLICIST_STAMP_KEY_FILE || path.join(CONFIG_DIR, 'review-stamp.key');
}

export function stampKey({ create = false } = {}) {
  const file = stampKeyFile();
  try { const k = fs.readFileSync(file, 'utf8').trim(); if (k.length >= 32) return k; } catch {}
  if (!create) return null;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const k = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(file, k + '\n', { mode: 0o600 });
  return k;
}

export const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');
export function sha256File(f) {
  const h = crypto.createHash('sha256'); const buf = Buffer.alloc(8 << 20); const fd = fs.openSync(f, 'r');
  try { for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) h.update(buf.subarray(0, n)); } finally { fs.closeSync(fd); }
  return h.digest('hex');
}
const isUrl = s => /^https?:\/\//i.test(String(s || ''));

export function itemsOf(data) {
  if (!data) return [];
  return data.mode === 'creative' ? (data.creatives || []) : (data.directions || data.creatives || []);
}

export function itemFiles(item, gateDir) {
  const out = new Set();
  const add = f => { if (!f || isUrl(f)) return; const p = path.isAbsolute(String(f)) ? String(f) : path.join(gateDir, String(f).split('#')[0]); out.add(p); };
  for (const f of item.fullFiles || []) add(f);
  add(item.fullFile);
  for (const f of item.assets || []) add(f);
  for (const v of item.variants || []) { add(v.file); add(v.fullFile); }
  add(item.hookAltFile);
  add(item.thumbnail);
  add(item.launch && item.launch.thumbnail);
  for (const f of item.files || []) add(f);
  return [...out];
}

export const stampId = sel => (sel && sel._submitted && sel._submitted.sig ? sha256(String(sel._submitted.sig)).slice(0, 16) : null);

const signed = (picks, stamp) => JSON.stringify({ picks, at: stamp.at, via: stamp.via, data: stamp.data, files: stamp.files });
const hmac = (key, text) => crypto.createHmac('sha256', key).update(text).digest('hex');
const withoutStamp = sel => { const { _submitted, ...rest } = sel || {}; return rest; };

export function makeStamp(gateDir, picks, { now = new Date() } = {}) {
  const key = stampKey({ create: true });
  const clean = withoutStamp(picks);
  const dataPath = path.join(gateDir, 'data.json');
  const data = fs.existsSync(dataPath) ? fs.readFileSync(dataPath) : Buffer.from('');
  const parsed = readJson(dataPath, null);
  const byId = new Map(itemsOf(parsed).filter(x => x && x.id).map(x => [x.id, x]));
  const files = {};
  for (const a of clean.approved || []) {
    const item = byId.get(a && a.id); if (!item) continue;
    const hashes = {};
    for (const f of itemFiles(item, gateDir)) { try { hashes[f] = sha256File(f); } catch {} }
    files[a.id] = hashes;
  }
  const stamp = { at: now.toISOString(), via: VIA, data: sha256(data), files };
  stamp.sig = hmac(key, signed(clean, stamp));
  return { ...clean, _submitted: stamp };
}

export function verifyStamp(gateDir, { sel = undefined } = {}) {
  const selPath = path.join(gateDir, 'selections.json');
  const s = sel === undefined ? readJson(selPath) : sel;
  if (!s) return { ok: false, why: `no selections.json in ${gateDir}. Nothing was submitted on the review page, so nothing is approved. An approval typed in chat is not a pick list.` };
  const st = s._submitted;
  if (!st || st.via !== VIA) return { ok: false, why: 'selections.json was not submitted from the review page (it carries no stamp). Have the reviewer submit the page.', sel: s };
  const forged = { ok: false, why: 'the stamp on selections.json does not match: the file was written or changed by hand after the page submitted it. Have the reviewer submit the page again.', sel: s };
  if (!st.sig) return forged;
  const key = stampKey();
  if (!key) return { ok: false, why: `there is no review stamp key on this computer (${stampKeyFile()}), so no stamp can be checked. Open the review page and submit it here.`, sel: s };
  if (hmac(key, signed(withoutStamp(s), st)) !== st.sig) return { ok: false, why: 'the stamp on selections.json does not match: the file was written or changed by hand after the page submitted it. Have the reviewer submit the page again.', sel: s };
  const dataPath = path.join(gateDir, 'data.json');
  const data = fs.existsSync(dataPath) ? fs.readFileSync(dataPath) : Buffer.from('');
  if (sha256(data) !== st.data) return { ok: false, why: 'data.json changed after the reviewer submitted the page, so what would be posted is not what was approved. Open the gate and have it reviewed again.', sel: s };
  return { ok: true, why: '', sel: s, data: readJson(dataPath) };
}

function chatAudit(gateDir, id, file) {
  try {
    const dir = cacheDir(clientSlug());
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'approvals-by-chat.jsonl'), JSON.stringify({ at: new Date().toISOString(), gateDir, id, file: file || null }) + '\n');
  } catch {}
}

export function requireApproval({ gateDir, id, file = null, source = null, allowChat = false } = {}) {
  if (!gateDir || !id) throw new Error('a real send needs --gate <review folder> and --id <item id>: only items approved on the review page can be posted');
  gateDir = path.resolve(gateDir);
  const data = readJson(path.join(gateDir, 'data.json'));
  if (!data) throw new Error(`no data.json in ${gateDir}: that is not a review gate`);
  const item = itemsOf(data).find(x => x && x.id === id);
  if (!item) throw new Error(`"${id}" is not an item in the review gate ${gateDir}`);
  if (allowChat) {
    console.error(`[approval] WARNING: posting "${id}" on an approval given in chat (--allow-chat-approval), not from the review page. This is written to approvals-by-chat.jsonl.`);
    chatAudit(gateDir, id, file);
    return { item, approval: { id, byChat: true } };
  }
  const v = verifyStamp(gateDir);
  if (!v.ok) throw new Error(v.why);
  const approval = (v.sel.approved || []).find(a => a && a.id === id);
  if (!approval) {
    const why = (v.sel.rejected || []).includes(id) ? 'it was rejected' : (v.sel.fixes || []).some(f => f.id === id) ? 'it was sent back for a fix' : 'nobody approved it';
    throw new Error(`"${id}" was not approved on the review page (${why}). Nothing is posted.`);
  }
  const check = source || file;
  if (check && !isUrl(check)) {
    const p = path.resolve(check);
    if (!fs.existsSync(p)) throw new Error(`the file to post is missing: ${p}`);
    const hashes = (v.sel._submitted.files || {})[id] || {};
    const h = sha256File(p);
    if (!Object.values(hashes).includes(h)) {
      throw new Error(`${path.basename(p)} is not a file the reviewer approved for "${id}" (or it changed after approval). Put the new version through the review page.`);
    }
  }
  return { item, approval };
}

export function approvalArgs(argv = process.argv.slice(2)) {
  const val = n => { const i = argv.indexOf(`--${n}`); if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1]; const eq = argv.find(a => a.startsWith(`--${n}=`)); return eq ? eq.slice(n.length + 3) : null; };
  return { gateDir: val('gate'), id: val('id'), allowChat: argv.includes('--allow-chat-approval') };
}

const DASHBOARD = path.join(PLUGIN_ROOT, 'scripts', 'review-dashboard.html');
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

export function fingerprint(value) {
  const canon = (v) => {
    if (Array.isArray(v)) return v.map(canon);
    if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]));
    return v;
  };
  return crypto.createHash('sha256').update(JSON.stringify(canon(value ?? null))).digest('hex').slice(0, 32);
}

export function cardFor(item) {
  if (!item || !ID_RE.test(String(item.id || ''))) throw new Error(`every item needs an id of letters, digits, dashes and underscores (got ${JSON.stringify(item && item.id)})`);
  if (!String(item.title || '').trim()) throw new Error(`${item.id}: every item needs a title`);
  return {
    id: String(item.id),
    hook: String(item.title),
    format: String(item.format || 'Needs your OK'),
    lane: item.lane === 'reach' ? 'reach' : 'core',
    ...(item.pillar ? { pillar: String(item.pillar) } : {}),
    ...(item.link && item.link.url ? { source: { label: String(item.link.label || 'Open it'), url: String(item.link.url) } } : {}),
    ...(item.summary ? { gold: String(item.summary) } : {}),
    ...(item.detail ? { angle: String(item.detail) } : {}),
  };
}

export function openReview(dir, { client, dateline, note = '', items = [] } = {}) {
  if (!client) throw new Error('openReview needs client (the name shown at the top of the page)');
  if (!dateline) throw new Error('openReview needs dateline (it also keys the reviewer\'s saved choices)');
  if (!items.length) throw new Error('openReview needs at least one item');
  const cards = items.map(cardFor);
  const ids = new Set();
  for (const c of cards) { if (ids.has(c.id)) throw new Error(`id "${c.id}" is used twice`); ids.add(c.id); }
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(DASHBOARD)) fs.copyFileSync(DASHBOARD, path.join(dir, 'index.html'));
  fs.rmSync(path.join(dir, 'selections.json'), { force: true });
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({ mode: 'send', client, dateline, note, directions: cards }, null, 2));
  const prints = Object.fromEntries(items.map((it) => [String(it.id), fingerprint(it.payload ?? it)]));
  fs.writeFileSync(path.join(dir, 'approval-items.json'), JSON.stringify({ openedAt: new Date().toISOString(), items: prints }, null, 2));
  return { dir, count: cards.length };
}

export function serveHint(dir, port = 7843) {
  return `node "${path.join(PLUGIN_ROOT, 'scripts', 'review-server.mjs')}" "${dir}" --port ${port}`;
}

export function readApproval(dir) {
  const sel = readJson(path.join(dir, 'selections.json'));
  const opened = readJson(path.join(dir, 'approval-items.json')) || { items: {} };
  const used = readJson(path.join(dir, 'approval-used.json')) || {};
  const all = Object.keys(opened.items || {});
  if (!sel) return { submitted: false, stamped: false, why: 'nothing was submitted on the review page', picked: [], approved: new Set(), rejected: new Set(), undecided: all, notes: {}, used };
  const stamp = verifyStamp(dir, { sel });
  const stamped = stamp.ok;
  const approvedList = (sel.approved || []).map((a) => (typeof a === 'string' ? { id: a } : a)).filter((a) => a && a.id);
  const notes = Object.fromEntries(approvedList.filter((a) => a.note).map((a) => [a.id, a.note]));
  const approved = new Set(stamped ? approvedList.map((a) => String(a.id)) : []);
  const rejected = new Set((sel.rejected || []).map(String));
  const undecided = all.filter((id) => !approved.has(id) && !rejected.has(id) && !approvedList.some((a) => a.id === id));
  return { submitted: true, stamped, why: stamp.why || '', picked: approvedList.map((a) => String(a.id)), approved, rejected, undecided, notes, used };
}

export function requireApproved(dir, id, payload) {
  const opened = readJson(path.join(dir, 'approval-items.json'));
  if (!opened) throw new Error(`no review was opened in ${dir}. Open one with openReview() and have the owner submit the page first`);
  const r = readApproval(dir);
  if (!r.submitted) throw new Error(`nothing was submitted on the review page in ${dir}. An approval typed in chat does not count: open the page and press Submit`);
  if (!r.stamped) throw new Error(`the choices in ${dir} do not carry a valid review page stamp (${r.why}). Only the page's own Submit counts`);
  if (!r.approved.has(String(id))) throw new Error(`"${id}" was not approved on the review page`);
  const want = opened.items && opened.items[String(id)];
  if (!want) throw new Error(`"${id}" was not on the review page that was opened`);
  if (payload !== undefined && fingerprint(payload) !== want) throw new Error(`"${id}" changed after it was shown for review. Open a new review so the owner sees what will actually go out`);
  if (r.used[String(id)]) throw new Error(`"${id}" already went out on ${r.used[String(id)]}. An approval is used once`);
  return true;
}

export function markUsed(dir, id, at = new Date().toISOString()) {
  const p = path.join(dir, 'approval-used.json');
  const used = readJson(p) || {};
  used[String(id)] = at;
  fs.writeFileSync(p, JSON.stringify(used, null, 2));
  return used;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const USAGE = 'usage: approval.mjs check <gateDir> [<id>] [--file <path>] | key-path';
  const pos = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1] === '--file'));
  if (argv.includes('--help') || argv.includes('-h') || !pos.length) { console.log(USAGE); process.exit(0); }
  if (pos[0] === 'key-path') { console.log(stampKeyFile()); process.exit(0); }
  if (pos[0] !== 'check' || !pos[1]) { console.error(USAGE); process.exit(1); }
  const fi = argv.indexOf('--file');
  try {
    if (pos[2]) { requireApproval({ gateDir: pos[1], id: pos[2], file: fi >= 0 ? argv[fi + 1] : null }); console.log(`approved: ${pos[2]}`); }
    else { const v = verifyStamp(path.resolve(pos[1])); if (!v.ok) throw new Error(v.why); console.log(`stamp OK: ${(v.sel.approved || []).length} approved`); }
  } catch (e) { console.error(`NOT APPROVED: ${e.message}`); process.exit(1); }
}
