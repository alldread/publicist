#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { CONFIG_DIR, loadEnv, cacheDir, clientSlug } from '../../lib/env.mjs';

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
const readJson = (p, d = null) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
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
