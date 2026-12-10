#!/usr/bin/env node
/**
 * visitors-refresh.mjs: the numbers behind the twice a month visitor types check (/visitors).
 *
 * Read only. It never changes the personas file, the ledger, the database or the newsletter. It
 * gathers what the check needs and hands it to Claude; the command does the judgment.
 *
 *   node visitors-refresh.mjs snapshot [--from <file>] --client <slug>   gather, save snapshot.json, print a summary
 *   node visitors-refresh.mjs done --client <slug>                       after a good check: remember now as "the last check"
 *
 * A snapshot holds:
 *   - the live types (id, name, the email's link, whether that link's magnet still exists, the automation env name)
 *   - follow up emails from the ledger per type: since the last check and all time, plus unsure and errors
 *   - the last 30 days of page views (people, no tests), every visitor sorted into a type by the rough
 *     rules in the personas file (first match in priority order wins), how many gave an email, and the
 *     paths of visitors no type fits
 *   - the previous snapshot's counts, so the check can say what moved
 *
 * Files: <cache>/<brand>/funnel/visitors/ snapshot.json, snapshot.previous.json, state.json, run-result.json
 * (run-result.json is written by the command, not this script).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { wantsHelp } from '../../lib/env.mjs';
import { normEmail } from './lib.mjs';
import { openDb } from './db.mjs';
import { readLedger, ledgerFile, isExcludedDomain, isTestEmail } from './visitor-followup.mjs';
import { funnelContext, parseFlags, readJson, writeJsonAtomic, testUsers } from './common.mjs';

const WINDOW_DAYS = 30;

// --- pure parts (tested) -----------------------------------------------------------------------------

export const cleanPath = (p) => (String(p || '/').split('?')[0].split('#')[0].replace(/\/+$/, '') || '/');

/** "/tools/*" matches /tools and everything under it; anything else is an exact page. */
export function pathMatches(pattern, p) {
  const pat = String(pattern);
  if (pat.endsWith('/*')) { const base = cleanPath(pat.slice(0, -2)); return p === base || p.startsWith(`${base === '/' ? '' : base}/`); }
  return cleanPath(pat) === p;
}

/** One visitor's page views -> the facts the rules look at. */
export function visitorFacts(rows) {
  const views = rows.map((r) => ({ path: cleanPath(r.path), day: String(r.created_at || '').slice(0, 10) }));
  return {
    views,
    paths: views.map((v) => v.path),
    srcs: new Set(rows.map((r) => String(r.src || '').toLowerCase()).filter(Boolean)),
    kws: new Set(rows.map((r) => String(r.kw || '').toLowerCase()).filter(Boolean)),
  };
}

/**
 * Does one condition hold? Every part it names must hold:
 *   paths + min_views (default 1) + min_days (default 1)   views of those pages, on enough different days
 *   with_paths      ...and at least one view of one of these pages too
 *   srcs / kws / magnets   the visitor came from one of these sources, keywords, or gave one of these magnets
 *   only_paths      every view was one of these pages (a first look)
 */
export function conditionHolds(c, f, magnets = []) {
  if (!c || typeof c !== 'object') return false;
  const any = (list, p) => (list || []).some((pat) => pathMatches(pat, p));
  let named = false;
  if (Array.isArray(c.paths)) {
    named = true;
    const hits = f.views.filter((v) => any(c.paths, v.path));
    if (hits.length < (Number(c.min_views) || 1)) return false;
    if (new Set(hits.map((v) => v.day)).size < (Number(c.min_days) || 1)) return false;
  }
  if (Array.isArray(c.with_paths)) { named = true; if (!f.paths.some((p) => any(c.with_paths, p))) return false; }
  if (Array.isArray(c.srcs)) { named = true; if (!c.srcs.some((s) => f.srcs.has(String(s).toLowerCase()))) return false; }
  if (Array.isArray(c.kws)) { named = true; if (!c.kws.some((k) => f.kws.has(String(k).toLowerCase()))) return false; }
  if (Array.isArray(c.magnets)) { named = true; if (!c.magnets.some((m) => magnets.includes(m))) return false; }
  if (Array.isArray(c.only_paths)) { named = true; if (!f.paths.length || !f.paths.every((p) => any(c.only_paths, p))) return false; }
  return named;
}

/**
 * The rough type of one visitor: "inquired" (sent a form: never emailed), the first type in priority
 * order whose rule holds (a rule is one condition or a list of conditions, any of which is enough),
 * or "other" (no type fits; their pages hint at a missing type).
 */
export function ruleType(f, types, { priority = [], magnets = [], inquired = false } = {}) {
  if (inquired) return 'inquired';
  const order = [...priority.map((id) => types.find((t) => t.id === id)).filter(Boolean), ...types.filter((t) => !priority.includes(t.id))];
  for (const t of order) {
    const conds = Array.isArray(t.rule) ? t.rule : t.rule ? [t.rule] : [];
    if (conds.some((c) => conditionHolds(c, f, magnets))) return t.id;
  }
  return 'other';
}

/** The magnet a follow up email's link points at: /go/<id> links, or a link equal to a magnet's landing page. */
export function linkMagnet(link, magnets = []) {
  try {
    const u = new URL(link);
    const m = u.pathname.match(/^\/go\/([^/]+)/);
    if (m) return m[1];
    const bare = `${u.origin}${cleanPath(u.pathname)}`;
    const hit = magnets.find((x) => x.landing && (() => { try { const l = new URL(x.landing); return `${l.origin}${cleanPath(l.pathname)}` === bare; } catch { return false; } })());
    return hit ? hit.id : null;
  } catch { return null; }
}

/** Per type counts from the ledger: since a moment, and all time. Tests never count. */
export function ledgerByType(ledger, typeIds, sinceMs) {
  const out = Object.fromEntries(typeIds.map((id) => [id, { since: 0, all: 0 }]));
  let unsure = 0, errors = 0, pending = 0;
  for (const r of Object.values(ledger?.people || {})) {
    if (!r || r.is_test) continue;
    if (r.status === 'unsure') unsure++;
    if (r.status === 'error') errors++;
    if (r.status === 'pending') pending++;
    if (r.status !== 'enrolled' || !out[r.type_id]) continue;
    out[r.type_id].all++;
    const t = Date.parse(r.updated_at || r.created_at || '');
    if (!Number.isFinite(sinceMs) || (Number.isFinite(t) && t >= sinceMs)) out[r.type_id].since++;
  }
  return { byType: out, unsure, errors, pending };
}

// --- the snapshot (reads only) -------------------------------------------------------------------------

async function snapshot(ctx, flags) {
  const { project, registry } = ctx;
  const dir = path.join(ctx.dir, 'visitors');
  const SNAP = path.join(dir, 'snapshot.json'), PREV = path.join(dir, 'snapshot.previous.json'), STATE = path.join(dir, 'state.json');
  const personasFile = process.env.VISITOR_PERSONAS || path.join(project.dir, 'funnel', 'visitor-personas.json');
  const personas = readJson(personasFile, null);
  if (!personas || !Array.isArray(personas.types)) { console.error(`[visitors-refresh] no usable personas file at ${personasFile}`); return 2; }
  const typeIds = personas.types.map((t) => t.id);
  const state = readJson(STATE, {});
  const now = new Date();
  const fromIso = new Date(now.getTime() - WINDOW_DAYS * 86400000).toISOString();
  const testList = testUsers(project).filter((s) => s.includes('@'));
  const excluded = (personas.exclude_email_domains || []).map((d) => String(d).toLowerCase().replace(/^@/, ''));
  const ids = new Set(registry.magnets.map((m) => m.id));
  const types = personas.types.map((t) => {
    const slug = t.email?.link ? linkMagnet(t.email.link, registry.magnets) : null;
    return { id: t.id, name: t.name, link: t.email?.link || null, magnet: slug, link_ok: t.email?.link ? (slug ? ids.has(slug) : false) : null, automation_env: t.automation_env || null };
  });
  const sent = ledgerByType(readLedger(ledgerFile(project.slug)), typeIds, Date.parse(state.lastCheckAt || ''));

  let pv, leads, inq;
  if (flags.from) ({ pageviews: pv = [], leads = [], inquiries: inq = [] } = JSON.parse(fs.readFileSync(flags.from, 'utf8')));
  else {
    const db = openDb(project.slug);
    if (!db.remote) { console.error('[visitors-refresh] no database and no --from file: there are no page views to sort.'); return 2; }
    pv = await db.select('pageviews', { query: `is_bot=eq.false&is_test=eq.false&created_at=gte.${encodeURIComponent(fromIso)}` });
    leads = await db.select('leads', { query: `created_at=gte.${encodeURIComponent(fromIso)}` });
    inq = await db.select('inquiries', { query: `created_at=gte.${encodeURIComponent(fromIso)}` });
  }
  pv = pv.filter((r) => !r.is_bot && !r.is_test && Date.parse(r.created_at) >= Date.parse(fromIso));
  const real = (e, flagged) => { const n = normEmail(e); return n && !flagged && !isTestEmail(n, testList) && !isExcludedDomain(n, excluded); };
  const givers = new Map(); let noVid = 0, bots = 0;
  for (const l of leads) {
    if (isExcludedDomain(l.email || l.email_norm, excluded)) { bots++; continue; }
    if (!real(l.email || l.email_norm, l.is_test)) continue;
    if (!l.visitor_id) { noVid++; continue; }
    if (!givers.has(l.visitor_id)) givers.set(l.visitor_id, new Set());
    givers.get(l.visitor_id).add(l.magnet || '');
  }
  const inquiredVids = new Set(inq.filter((r) => r.visitor_id && real(r.email, r.is_test)).map((r) => r.visitor_id));
  const byVisitor = new Map(); let anon = 0;
  for (const r of pv) { if (!r.visitor_id) { anon++; continue; } if (!byVisitor.has(r.visitor_id)) byVisitor.set(r.visitor_id, []); byVisitor.get(r.visitor_id).push(r); }
  const perType = Object.fromEntries([...typeIds, 'inquired', 'other'].map((id) => [id, { visitors: 0, email_givers: 0 }]));
  const otherPaths = new Map();
  for (const [vid, rows] of byVisitor) {
    const f = visitorFacts(rows);
    const type = ruleType(f, personas.types, { priority: personas.priority || [], magnets: [...(givers.get(vid) || [])], inquired: inquiredVids.has(vid) });
    perType[type].visitors++;
    if (givers.has(vid)) perType[type].email_givers++;
    if (type === 'other') for (const p of new Set(f.paths)) otherPaths.set(p, (otherPaths.get(p) || 0) + 1);
  }
  for (const b of Object.values(perType)) b.signup_rate_pct = b.visitors ? Math.round((1000 * b.email_givers) / b.visitors) / 10 : 0;
  const totals = { visitors_with_id: byVisitor.size, pageviews: pv.length, anonymous_pageviews: anon, email_givers_with_id: givers.size, email_givers_without_id: noVid, bot_signups: bots, inquiries: inq.filter((r) => real(r.email, r.is_test)).length };
  const prev = readJson(SNAP, null);
  if (prev) writeJsonAtomic(PREV, prev);
  const snap = { at: now.toISOString(), window: { from: fromIso, days: WINDOW_DAYS }, last_check_at: state.lastCheckAt || null, personas_approved: personas.approved === true, types, sent, per_type_30d: perType,
    other_top_paths: [...otherPaths].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([p, n]) => ({ path: p, visitors: n })), totals, previous: prev ? { at: prev.at, totals: prev.totals, per_type_30d: prev.per_type_30d } : null };
  writeJsonAtomic(SNAP, snap);
  const L = [`# Visitor types snapshot ${snap.at.slice(0, 10)} (last ${WINDOW_DAYS} days; last check ${snap.last_check_at ? snap.last_check_at.slice(0, 10) : 'never'})`,
    `Emails approved: ${snap.personas_approved}. Visitors with an id: ${totals.visitors_with_id}. Page views: ${totals.pageviews} (${totals.anonymous_pageviews} anonymous). Email givers: ${totals.email_givers_with_id} linked + ${totals.email_givers_without_id} without a visitor id. Bot signups skipped: ${totals.bot_signups}. Inquiries: ${totals.inquiries}.`, '',
    '| type | visitors 30d | gave email | rate | emails since last check | emails all time | link ok | automation env |', '|---|---|---|---|---|---|---|---|'];
  for (const t of types) { const b = perType[t.id], s = sent.byType[t.id]; L.push(`| ${t.id} | ${b.visitors} | ${b.email_givers} | ${b.signup_rate_pct}% | ${s.since} | ${s.all} | ${t.link_ok === null ? 'no link' : t.link_ok ? 'yes' : `NO (${t.magnet || 'not a magnet link'})`} | ${t.automation_env || 'none yet'} |`); }
  L.push(`| inquired (never emailed) | ${perType.inquired.visitors} | | | | | | |`, `| other (no type fits) | ${perType.other.visitors} | ${perType.other.email_givers} | ${perType.other.signup_rate_pct}% | | | | |`);
  L.push(`Unsure: ${sent.unsure}. Waiting for review: ${sent.pending}. Not sent (errors): ${sent.errors}.`);
  if (snap.other_top_paths.length) L.push(`Pages of visitors no type fits: ${snap.other_top_paths.slice(0, 10).map((o) => `${o.path} (${o.visitors})`).join(', ')}`);
  L.push(`Snapshot file: ${SNAP}`);
  console.log(L.join('\n'));
  return 0;
}

const USAGE = 'usage: node visitors-refresh.mjs snapshot [--from <file>] | done   --client <slug>';

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (wantsHelp()) { console.log(USAGE); process.exit(0); }
  const { flags, pos } = parseFlags(process.argv.slice(2));
  const cmd = pos[0] || 'snapshot';
  (async () => {
    const ctx = await funnelContext();
    if (cmd === 'snapshot') return snapshot(ctx, flags);
    if (cmd === 'done') { const f = path.join(ctx.dir, 'visitors', 'state.json'); writeJsonAtomic(f, { ...readJson(f, {}), lastCheckAt: new Date().toISOString() }); console.log('[visitors-refresh] last check stamped'); return 0; }
    console.error(USAGE); return 2;
  })().then((c) => process.exit(c)).catch((e) => { console.error('[visitors-refresh]', e.message || e); process.exit(1); });
}
