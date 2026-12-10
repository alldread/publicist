import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { PLUGIN_ROOT } from '../../lib/env.mjs';
import { verifyStamp } from '../publish/approval.mjs';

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

const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };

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
