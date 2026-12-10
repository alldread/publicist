/**
 * approval.mjs: the human approval step for anything in the search and funnel modules that
 * leaves this computer (an article going onto the site, a YouTube description change, a
 * ManyChat flow, a direct message or an email to a real person).
 *
 * It reuses the plugin's own review page (scripts/review-dashboard.html, served by
 * scripts/review-server.mjs). Each thing to approve is one card. The reviewer presses Approve
 * or Reject and then Submit; the review server stamps the file it writes, and only a stamped
 * file counts. Typing "approved" in chat never approves anything.
 *
 * Two more guarantees on top of the stamp:
 *   - What was approved is what goes out. openReview() records a fingerprint of each item's
 *     exact content. requireApproved() refuses an item whose content changed after the page
 *     was opened (edit it, then open a new review).
 *   - An approval is used once. markUsed() writes the id down; requireApproved() refuses an
 *     id that already went out, so a re run never sends twice.
 *
 *   import { openReview, readApproval, requireApproved, markUsed, serveHint } from '../funnel/approval.mjs';
 *
 *   openReview(dir, { client: 'Example Garden Co', dateline: 'Articles 2026-12-09',
 *                     note: 'Three articles are ready. Open each one, then approve or reject.',
 *                     items: [{ id: 'pricing-hub', title: 'How to price for the slow season',
 *                               format: 'Article, 1,400 words', summary: '...', link: { label: 'Read it', url: 'drafts/pricing-hub.html' },
 *                               payload: { markdown } }] });
 *   // then: node "$PLUGIN/scripts/review-server.mjs" <dir> --port 7843   (serveHint(dir) prints this)
 *   const ok = readApproval(dir);           // { stamped, approved: Set, rejected: Set, undecided, notes }
 *   requireApproved(dir, 'pricing-hub', { markdown });  // throws unless stamped, approved, unchanged and unused
 *   markUsed(dir, 'pricing-hub');
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { PLUGIN_ROOT } from '../../lib/env.mjs';
import { verifyStamp } from '../publish/approval.mjs';

const DASHBOARD = path.join(PLUGIN_ROOT, 'scripts', 'review-dashboard.html');
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** A stable fingerprint of any JSON value (object keys sorted, so key order never matters). */
export function fingerprint(value) {
  const canon = (v) => {
    if (Array.isArray(v)) return v.map(canon);
    if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]));
    return v;
  };
  return crypto.createHash('sha256').update(JSON.stringify(canon(value ?? null))).digest('hex').slice(0, 32);
}

/** Card for the review page (the page's "direction" card: a title, a format line, a link and two text wells). */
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

/**
 * Write a review folder: index.html (the review page), data.json (the cards) and
 * approval-items.json (each item's fingerprint). Removes any older selections.json so a
 * previous round can never be read as this one.
 */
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

/** The command that serves the page (the run starts it in the background and waits for selections.json). */
export function serveHint(dir, port = 7843) {
  return `node "${path.join(PLUGIN_ROOT, 'scripts', 'review-server.mjs')}" "${dir}" --port ${port}`;
}

const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };

/**
 * What the reviewer decided. `stamped` is true only when the review page itself wrote the file.
 * Without a stamp nothing counts as approved.
 */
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

/**
 * Throws unless the item was approved on the review page, its content is exactly what was
 * shown, and it has not gone out already. Pass the same payload that openReview() was given.
 */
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

/** Record that an approved item went out, so the same approval can never send it twice. */
export function markUsed(dir, id, at = new Date().toISOString()) {
  const p = path.join(dir, 'approval-used.json');
  const used = readJson(p) || {};
  used[String(id)] = at;
  fs.writeFileSync(p, JSON.stringify(used, null, 2));
  return used;
}
