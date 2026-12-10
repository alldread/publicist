#!/usr/bin/env node
/**
 * visitor-followup.mjs: one follow up email per person, picked for the "type" of visitor they are,
 * and only after the owner approves it on the review page.
 *
 * What a `plan` run does:
 *   1. Finds people who GAVE an email (on the site or in a DM) and carry a visitor id, so their page
 *      views can be tied to them.
 *   2. Waits until they have been quiet: their newest page view is at least 30 minutes old.
 *   3. Skips anyone already handled (the ledger holds one entry per email address, ever), anyone
 *      who sent an inquiry (a person answers those), tests and bot domains.
 *   4. Builds the evidence (pages in order, visits, days, source, lead magnet; never the email) and
 *      asks Claude ONCE per run to pick one visitor type per person with a confidence from 0 to 1.
 *   5. Under the confidence bar: no email; the entry is "unsure" and the person is looked at again
 *      only after NEW page views (3 tries at most).
 *   6. Over it: one card per person on a review page (the masked address, the type, why, and the exact
 *      email they would get). The entry is "pending". Nothing is sent.
 *
 * `send --review <dir>` then enrolls exactly the people approved on that page in their type's newsletter
 * automation (it sends the approved email), once each. Rejected people are marked "skipped" for good.
 *
 *   node visitor-followup.mjs plan [--dry-run] [--test] [--only <email>] [--limit N] --client <slug>
 *   node visitor-followup.mjs send --review <dir> [--dry-run] --client <slug>
 *   node visitor-followup.mjs counts --client <slug>
 *
 *   --dry-run         reads everything and asks Claude, writes nothing, makes no review page, sends nothing
 *   --test            also looks at test people (is_test rows, funnel.test_users, example.com, "+test")
 *   --only <email>    just this one person
 *   --from <file>     read { leads, pageviews, inquiries } from a JSON file instead of the database
 *   --answers <file>  use a saved classifier answer instead of asking Claude (rehearsals and tests)
 *
 * The personas file: <brand folder>/funnel/visitor-personas.json (examples/visitor-personas.example.json
 * shows every field). Nothing is proposed for sending until it says "approved": true, meaning the owner
 * approved the set of emails once; each send is still approved person by person.
 *
 * The ledger is a local file: <cache>/<brand>/state/visitor-ledger.json (VISITOR_LEDGER overrides it).
 * It is saved after EVERY person, so a crash can never forget a send and email someone twice.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getKey, cacheDir, projectGet, wantsHelp } from '../../lib/env.mjs';
import { normEmail, maskEmail, ms } from './lib.mjs';
import { openDb } from './db.mjs';
import { beehiivKeys, enroll, liveAutomations } from './newsletter.mjs';
import { funnelContext, parseFlags, readJson, testUsers, proposeRound, sendApproved, newReviewDir, log as mkLog, warn as mkWarn } from './common.mjs';

export { normEmail, maskEmail };
export const QUIET_MINUTES = 30;
export const MAX_TRIES = 3;
export const DEFAULT_MIN_CONFIDENCE = 0.6;
export const PENDING_DAYS = 7;            // a card nobody decided on comes back after this long
const DEFAULT_LIMIT = 25;
const LOOKBACK_DAYS = 60;
const MAX_PAGES_IN_EVIDENCE = 40;
const log = mkLog('visitor-followup'), warn = mkWarn('visitor-followup');

// --- pure parts (tested) -----------------------------------------------------------------------------

export function isQuiet(lastPvMs, nowMs, quietMin = QUIET_MINUTES) {
  if (!Number.isFinite(lastPvMs)) return false;
  return nowMs - lastPvMs >= quietMin * 60000;
}

export function isExcludedDomain(email, domains = []) {
  const host = normEmail(email).split('@')[1] || '';
  return !!host && domains.some((d) => host === d || host.endsWith(`.${d}`));
}

export function isTestEmail(email, testList = []) {
  const e = normEmail(email);
  if (!e) return true;
  if (testList.includes(e)) return true;
  return /@example\.(com|org|net)$/.test(e) || /\+test/.test(e);
}

/**
 * Should this person be looked at this run? { go: true } or { go: false, why }.
 *   enrolled / skipped   handled for good (one email per address, ever)
 *   pending              waiting for the owner's review; comes back after PENDING_DAYS undecided
 *   unsure               only again after page views newer than the last look, 3 tries max
 *   error                again on the next run, 3 tries max
 */
export function decideSkip(row, newestPvMs, { maxTries = MAX_TRIES, nowMs = Date.now() } = {}) {
  if (!row) return { go: true };
  if (row.status === 'enrolled') return { go: false, why: 'already got their email' };
  if (row.status === 'skipped') return { go: false, why: 'marked skip' };
  if (row.status === 'pending') {
    if (nowMs - (ms(row.updated_at) || nowMs) < PENDING_DAYS * 86400000) return { go: false, why: 'waiting for your review' };
    return { go: true };
  }
  const tries = Number(row.tries) || 0;
  if (tries >= maxTries) return { go: false, why: `gave up after ${tries} tries` };
  if (row.status === 'unsure') {
    const seen = ms(row.last_pv_at);
    if (Number.isFinite(seen) && !(newestPvMs > seen)) return { go: false, why: 'no new visits since the last look' };
  }
  return { go: true };
}

/** The evidence Claude sees for one person. No email: a short key ("p1") stands in. */
export function buildEvidence({ key, leadSources = [], magnets = [], signupSources = [], firstSignupAt = null }, pageviews, clicks = []) {
  const pvs = [...pageviews].sort((a, b) => ms(a.created_at) - ms(b.created_at));
  const counts = {};
  for (const v of pvs) counts[v.path] = (counts[v.path] || 0) + 1;
  const trail = [];
  for (const v of pvs) if (trail[trail.length - 1] !== v.path) trail.push(v.path);
  const uniq = (xs) => [...new Set(xs.filter(Boolean))];
  const most = (field) => { const c = {}; for (const v of pvs) if (v[field]) c[v[field]] = (c[v[field]] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || null; };
  return {
    key,
    gave_email_via: uniq(leadSources),
    lead_magnets: uniq(magnets),
    signup_pages: uniq(signupSources),
    signed_up_at: firstSignupAt,
    page_views: pvs.length,
    distinct_days: new Set(pvs.map((v) => String(v.created_at || '').slice(0, 10)).filter(Boolean)).size,
    first_visit: pvs[0]?.created_at || null,
    last_visit: pvs[pvs.length - 1]?.created_at || null,
    pages_in_order: trail.slice(-MAX_PAGES_IN_EVIDENCE),
    page_counts: counts,
    came_from: uniq(pvs.map((v) => v.src)),
    ig_keywords: uniq(pvs.map((v) => v.kw)),
    from_posts: uniq(pvs.map((v) => v.post)),
    magnet_pages: uniq(pvs.map((v) => v.page_magnet)),
    referrers: uniq(pvs.map((v) => { try { return v.referer ? new URL(v.referer).hostname : null; } catch { return null; } })),
    device: most('device'),
    country: most('country'),
    clicks: clicks.slice(0, 30),
  };
}

/** Normalize the personas file. Throws with a plain message when it cannot be used. */
export function loadPersonas(obj) {
  if (!obj || !Array.isArray(obj.types) || !obj.types.length) throw new Error('the personas file has no types');
  const types = obj.types.map((t) => ({
    id: String(t.id || '').trim(),
    name: String(t.name || t.id || '').trim(),
    description: String(t.description || '').trim(),
    signals: Array.isArray(t.signals) ? t.signals.map(String) : t.signals ? [String(t.signals)] : [],
    pages: Array.isArray(t.pages) ? t.pages.map(String) : [],
    rule: t.rule || null,
    count: Number.isFinite(Number(t.count_30d ?? t.count)) ? Number(t.count_30d ?? t.count) : null,
    email: t.email || null,
    automationEnv: t.automation_env || null,
  }));
  const bad = types.filter((t) => !/^[a-z0-9_]+$/.test(t.id));
  if (bad.length) throw new Error(`type ids must be lowercase letters, digits and underscores: ${bad.map((t) => JSON.stringify(t.id)).join(', ')}`);
  const ids = new Set();
  for (const t of types) { if (ids.has(t.id)) throw new Error(`type id "${t.id}" is used twice`); ids.add(t.id); }
  const envBad = types.filter((t) => t.automationEnv && !/^[A-Z][A-Z0-9_]*$/.test(t.automationEnv));
  if (envBad.length) throw new Error(`automation_env must be the NAME of an env variable (CAPS_AND_UNDERSCORES), not an id: ${envBad.map((t) => t.id).join(', ')}`);
  const min = Number(obj.min_confidence);
  return {
    approved: obj.approved === true,
    minConfidence: Number.isFinite(min) && min > 0 && min <= 1 ? min : DEFAULT_MIN_CONFIDENCE,
    priority: (Array.isArray(obj.priority) ? obj.priority.map(String) : []).filter((id) => ids.has(id)),
    excludeDomains: (Array.isArray(obj.exclude_email_domains) ? obj.exclude_email_domains : []).map((d) => String(d).trim().toLowerCase().replace(/^@/, '')).filter(Boolean),
    types,
  };
}

/** The one prompt per run: the brand in a line, the types, every person's evidence, the answer format. */
export function buildPrompt(types, evidences, priority = [], about = 'this website') {
  const tie = priority.length ? `\nWhen more than one type fits about equally, prefer the one that comes first in this order: ${priority.join(', ')}.\n` : '';
  return `You sort website visitors into visitor types for ${about}.

The visitor types (pick ONLY from these ids):
${types.map((t) => JSON.stringify({ id: t.id, name: t.name, description: t.description, signals: t.signals, pages: t.pages })).join('\n')}
${tie}
For each person below, pick the ONE type that best explains what they did on the site. Weigh the pages they read and how much, where they came from, what they signed up for, and repeat visits. "confidence" is how clearly the evidence fits that type, from 0 to 1. If nothing fits well, still pick the closest type and give a low confidence. "reason" is one short plain sentence about the evidence (no email addresses, no names).

People:
${evidences.map((e) => JSON.stringify(e)).join('\n')}

Reply with ONLY a JSON array, no prose, no code fences: [{"key":"<key>","type_id":"<id>","confidence":<0..1>,"reason":"..."}]`;
}

/** Parse and check Claude's answer: known key, known type, confidence 0..1, first answer per key wins. */
export function validateClassifications(raw, typeIds, keys) {
  const problems = [];
  const m = String(raw || '').match(/\[[\s\S]*\]/);
  if (!m) return { rows: [], problems: ['no JSON array in the answer'] };
  let arr;
  try { arr = JSON.parse(m[0]); } catch (e) { return { rows: [], problems: [`the JSON did not parse: ${e.message}`] }; }
  if (!Array.isArray(arr)) return { rows: [], problems: ['the answer is not an array'] };
  const typeSet = new Set(typeIds), keySet = new Set(keys), seen = new Set(), rows = [];
  for (const r of arr) {
    if (!r || typeof r !== 'object') { problems.push('a row is not an object'); continue; }
    const key = String(r.key || '');
    if (!keySet.has(key)) { problems.push(`unknown person key ${JSON.stringify(key)}`); continue; }
    if (seen.has(key)) { problems.push(`${key} answered twice, kept the first`); continue; }
    const type = String(r.type_id || '');
    if (!typeSet.has(type)) { problems.push(`${key}: unknown type ${JSON.stringify(type)}`); continue; }
    const c = Number(r.confidence);
    if (!Number.isFinite(c) || c < 0 || c > 1) { problems.push(`${key}: confidence ${JSON.stringify(r.confidence)} is not between 0 and 1`); continue; }
    seen.add(key);
    rows.push({ key, type_id: type, confidence: Math.round(c * 100) / 100, reason: String(r.reason || '').slice(0, 300) });
  }
  for (const k of keySet) if (!seen.has(k)) problems.push(`${k}: no usable answer`);
  return { rows, problems };
}

/**
 * Everyone who gave an email, merged per address. Pure.
 *   leads      [{ email, kind: newsletter|magnet, magnet, source, visitor_id, is_test, created_at }]
 */
export function peopleFrom(leads) {
  const people = new Map();
  for (const row of leads) {
    const e = normEmail(row.email || row.email_norm);
    if (!e || !row.visitor_id) continue;
    if (!people.has(e)) people.set(e, { email: e, visitorIds: new Set(), leadSources: [], magnets: [], signupSources: [], firstSignupAt: row.created_at, isTest: false });
    const p = people.get(e);
    p.visitorIds.add(row.visitor_id);
    p.leadSources.push(row.kind || (row.magnet ? 'magnet' : 'newsletter'));
    if (row.magnet) p.magnets.push(row.magnet);
    if (row.source) p.signupSources.push(row.source);
    if (row.is_test) p.isTest = true;
    if (ms(row.created_at) < ms(p.firstSignupAt)) p.firstSignupAt = row.created_at;
  }
  return [...people.values()];
}

/**
 * Who is due this run. Pure: every rule that decides who may get an email lives here.
 * Returns { due: [person + pvs + newestIso], waiting: { quiet, noVisits, handled, excluded } }.
 */
export function selectDue({ people, pageviews, inquiredEmails = [], ledger, personas, testList = [], includeTests = false, only = null, nowMs = Date.now() }) {
  const inquired = new Set(inquiredEmails.map(normEmail));
  const pvByVid = new Map();
  for (const r of pageviews) { if (r.is_bot) continue; if (!includeTests && r.is_test) continue; if (!pvByVid.has(r.visitor_id)) pvByVid.set(r.visitor_id, []); pvByVid.get(r.visitor_id).push(r); }
  const waiting = { quiet: 0, noVisits: 0, handled: 0, excluded: 0 };
  const due = [];
  for (const p of people) {
    if (only && p.email !== normEmail(only)) continue;
    if (!only && (inquired.has(p.email) || isExcludedDomain(p.email, personas.excludeDomains) || (!includeTests && (p.isTest || isTestEmail(p.email, testList))))) { waiting.excluded++; continue; }
    const pvs = [...p.visitorIds].flatMap((v) => pvByVid.get(v) || []);
    if (!pvs.length) { waiting.noVisits++; continue; }
    const newest = Math.max(...pvs.map((v) => ms(v.created_at)));
    if (!decideSkip(ledger.people[p.email], newest, { nowMs }).go) { waiting.handled++; continue; }
    if (!isQuiet(newest, nowMs)) { waiting.quiet++; continue; }
    due.push({ ...p, pvs, newestIso: new Date(newest).toISOString() });
  }
  due.sort((a, b) => ms(b.newestIso) - ms(a.newestIso));
  return { due, waiting };
}

/** The review card for one person. The payload is exactly what `send` will do. */
export function cardFor(person, cls, type) {
  const email = type.email || {};
  return {
    id: `v-${person.key}-${Buffer.from(person.email).toString('hex').slice(0, 12)}`,
    title: `${maskEmail(person.email)}: ${type.name}`,
    format: `Follow up email, confidence ${cls.confidence}`,
    summary: cls.reason,
    detail: `Subject: ${email.subject || '(no subject)'}\n\n${email.body || '(the email in the newsletter automation)'}`,
    payload: { email: person.email, type_id: type.id, automation_env: type.automationEnv, subject: email.subject || null },
  };
}

// --- the ledger: one entry per email address, ever ------------------------------------------------------

export const ledgerFile = (slug) => process.env.VISITOR_LEDGER || path.join(cacheDir(slug), 'state', 'visitor-ledger.json');

export function readLedger(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return { version: 1, updatedAt: null, people: {} }; throw e; }
  const obj = JSON.parse(text);   // a broken file stops the run rather than starting over and emailing twice
  if (!obj || typeof obj.people !== 'object' || obj.people === null) throw new Error(`${file} has no "people" object`);
  return obj;
}

export function writeLedger(ledger, file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(ledger, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

const LEDGER_FIELDS = ['email_norm', 'visitor_id', 'lead_source', 'status', 'type_id', 'confidence', 'reason', 'last_pv_at', 'review_dir', 'card_id', 'tries', 'is_test', 'created_at', 'updated_at'];

export function upsertLedger(ledger, entry, nowIso = new Date().toISOString()) {
  const key = normEmail(entry.email_norm);
  const prev = ledger.people[key];
  const next = {};
  for (const k of LEDGER_FIELDS) next[k] = entry[k] !== undefined ? entry[k] : prev?.[k] ?? null;
  next.email_norm = key;
  next.created_at = prev?.created_at || nowIso;
  next.updated_at = nowIso;
  ledger.people[key] = next;
  ledger.updatedAt = nowIso;
  return next;
}

/** Counts only (no emails): per type sent in 7 days and all time; unsure, waiting and not sent. Tests never count. */
export function ledgerCounts(ledger, typeIds, nowMs = Date.now()) {
  const rows = Object.values(ledger?.people || {}).filter((r) => r && !r.is_test);
  const byType = Object.fromEntries(typeIds.map((id) => [id, { sentWeek: 0, sentAll: 0 }]));
  for (const r of rows) {
    if (r.status !== 'enrolled' || !byType[r.type_id]) continue;
    byType[r.type_id].sentAll++;
    if (ms(r.updated_at) >= nowMs - 7 * 86400000) byType[r.type_id].sentWeek++;
  }
  return { byType, unsure: rows.filter((r) => r.status === 'unsure').length, pending: rows.filter((r) => r.status === 'pending').length, notSent: rows.filter((r) => r.status === 'error').length };
}

// --- the outside world ----------------------------------------------------------------------------------

function askClaude(prompt) {
  return new Promise((resolve, reject) => {
    const neutral = path.join(os.tmpdir(), 'sm-visitor-followup-neutral');
    fs.mkdirSync(neutral, { recursive: true });
    execFile(getKey('CLAUDE_BIN', 'claude'), ['-p', prompt, '--model', getKey('SOCIAL_MACHINE_MODEL', 'opus'), '--setting-sources', ''],
      { cwd: neutral, timeout: 300000, maxBuffer: 10 * 1024 * 1024 },
      (err, stdout) => (err ? reject(new Error(`claude: ${err.message.split('\n')[0]}`)) : resolve(stdout.trim())));
  });
}

/** Optional: the person's PostHog clicks, when a PostHog personal API key is set. Silent on any failure. */
async function posthogClicks(project, email) {
  const key = getKey(projectGet(project, 'funnel.posthog.personal_key_env', 'POSTHOG_PERSONAL_API_KEY'));
  const pid = getKey(projectGet(project, 'funnel.posthog.project_id_env', 'POSTHOG_PROJECT_ID'));
  if (!key || !pid) return [];
  const host = getKey('POSTHOG_HOST', 'https://us.posthog.com').replace(/\.i\.posthog\.com/, '.posthog.com').replace(/\/$/, '');
  const query = `select event, properties.$el_text, properties.$pathname, timestamp from events where person.properties.email = {email} and timestamp > now() - interval ${LOOKBACK_DAYS} day order by timestamp desc limit 30`;
  try {
    const res = await fetch(`${host}/api/projects/${encodeURIComponent(pid)}/query/`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: { kind: 'HogQLQuery', query, values: { email } } }), signal: AbortSignal.timeout(10000) });
    if (!res.ok) return [];
    return ((await res.json()).results || []).map(([event, text, page]) => ({ event, text: text ? String(text).slice(0, 60) : null, page }));
  } catch { return []; }
}

async function main() {
  const { flags, pos } = parseFlags(process.argv.slice(2), ['test']);
  const cmd = pos[0] || 'plan';
  if (flags.help) { console.log(USAGE); return 0; }
  const DRY = !!flags['dry-run'];
  const ctx = await funnelContext();
  const { project } = ctx;
  const personasFile = process.env.VISITOR_PERSONAS || path.join(project.dir, 'funnel', 'visitor-personas.json');
  let personas;
  try { personas = loadPersonas(JSON.parse(fs.readFileSync(personasFile, 'utf8'))); }
  catch (e) { warn(`personas file ${personasFile}: ${e.code === 'ENOENT' ? 'not written yet (/visitors makes it; examples/visitor-personas.example.json shows the shape)' : e.message}`); return 2; }
  const file = ledgerFile(project.slug);
  const ledger = readLedger(file);
  const record = (entry) => { if (DRY) return; upsertLedger(ledger, entry); writeLedger(ledger, file); };

  if (cmd === 'counts') { console.log(JSON.stringify(ledgerCounts(ledger, personas.types.map((t) => t.id)), null, 2)); return 0; }

  if (cmd === 'send') {
    if (!flags.review) { console.error('send needs --review <dir> (the folder the plan run made)'); return 1; }
    const dir = path.resolve(flags.review);
    const keys = beehiivKeys(project);
    if (!DRY && (!keys.apiKey || !keys.pubId)) { warn(`${keys.keyName} / ${keys.pubName} are not set: nothing can be sent.`); return 2; }
    const typeById = new Map(personas.types.map((t) => [t.id, t]));
    const out = await sendApproved(dir, async (p) => {
      const t = typeById.get(p.type_id);
      const automationId = t?.automationEnv ? getKey(t.automationEnv) : '';
      if (!automationId) return { ok: false, why: `the type "${p.type_id}" has no automation id (set ${t?.automationEnv || 'automation_env'} in the env file)` };
      const live = await liveAutomations(keys, [automationId]);
      if (!live || !live.has(automationId)) return { ok: false, why: 'its newsletter automation is not live yet (press Publish in Beehiiv)' };
      const r = await enroll({ ...keys, email: p.email, automationId, tag: `type_${p.type_id}` });
      const prev = ledger.people[normEmail(p.email)];
      record({ email_norm: p.email, status: r.ok ? 'enrolled' : 'error', type_id: p.type_id, tries: (Number(prev?.tries) || 0) + 1, ...(r.ok ? {} : { reason: `${prev?.reason || ''} | ${r.why}`.slice(0, 300) }) });
      return r;
    }, { dryRun: DRY, say: (m) => log(m.replace(/[^\s]+@[^\s]+/g, (e) => maskEmail(e))) });
    // people the owner rejected never get a follow up
    const payloads = readJson(path.join(dir, 'payloads.json'), {});
    for (const id of out.rejected) if (payloads[id]) record({ email_norm: payloads[id].email, status: 'skipped', reason: 'rejected on the review page' });
    log(`send: ${out.sent.length} ${DRY ? 'would be ' : ''}sent, ${out.failed.length} not sent, ${out.refused.length} refused, ${out.rejected.length} rejected`);
    return out.failed.length ? 1 : 0;
  }

  if (cmd !== 'plan') { console.error(USAGE); return 1; }
  if (!personas.approved && !DRY) { log('the visitor type emails are not approved yet ("approved": true in the personas file). Run with --dry-run to see the decisions first.'); return 0; }

  // the people and their visits
  let leads, pageviews, inquiries;
  if (flags.from) ({ leads = [], pageviews = [], inquiries = [] } = JSON.parse(fs.readFileSync(flags.from, 'utf8')));
  else {
    const db = openDb(project.slug);
    if (!db.remote) { warn('no database is set up and no --from file was given: there are no visits to look at. See docs/funnel.md.'); return 2; }
    const since = new Date(Date.now() - LOOKBACK_DAYS * 86400000).toISOString();
    leads = await db.select('leads', { query: 'visitor_id=not.is.null' });
    inquiries = await db.select('inquiries');
    pageviews = await db.select('pageviews', { query: `is_bot=eq.false&created_at=gte.${since}&visitor_id=not.is.null` });
  }
  const testList = testUsers(project).filter((s) => s.includes('@'));
  const { due, waiting } = selectDue({ people: peopleFrom(leads), pageviews, inquiredEmails: inquiries.map((q) => q.email), ledger, personas, testList, includeTests: !!flags.test || !!flags.only, only: flags.only || null });
  const batch = due.slice(0, Math.max(1, Number(flags.limit) || DEFAULT_LIMIT));
  log(`${due.length} due (${batch.length} this run) · ${waiting.handled} handled or waiting for review · ${waiting.quiet} still browsing · ${waiting.noVisits} with no visits · ${waiting.excluded} left out (inquiries, tests, bot domains)`);
  if (!batch.length) return 0;

  batch.forEach((b, i) => { b.key = `p${i + 1}`; });
  const evidences = [];
  for (const b of batch) evidences.push(buildEvidence({ key: b.key, leadSources: b.leadSources, magnets: b.magnets, signupSources: b.signupSources, firstSignupAt: b.firstSignupAt }, b.pvs, flags.from ? [] : await posthogClicks(project, b.email)));
  const about = `${project.data.brand_name || project.data.name || 'this brand'}${project.data.site ? ` (${project.data.site})` : ''}${project.data.one_line ? `: ${project.data.one_line}` : ''}`;
  let answer;
  try { answer = flags.answers ? fs.readFileSync(flags.answers, 'utf8') : await askClaude(buildPrompt(personas.types, evidences, personas.priority, about)); }
  catch (e) { warn(`sorting failed: ${e.message}. Nothing changed; the next run tries again.`); return 1; }
  const { rows, problems } = validateClassifications(answer, personas.types.map((t) => t.id), batch.map((b) => b.key));
  for (const p of problems) warn(`answer: ${p}`);
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const typeById = new Map(personas.types.map((t) => [t.id, t]));
  const cards = [];
  for (const p of batch) {
    const c = byKey.get(p.key);
    if (!c) continue;
    const t = typeById.get(c.type_id);
    const prev = ledger.people[p.email];
    const base = { email_norm: p.email, visitor_id: [...p.visitorIds][0] || null, lead_source: [...new Set(p.leadSources)].join('+'), type_id: c.type_id, confidence: c.confidence, reason: c.reason, last_pv_at: p.newestIso, is_test: p.isTest || isTestEmail(p.email, testList) };
    if (c.confidence < personas.minConfidence) {
      log(`${maskEmail(p.email)} -> ${t.name} at ${c.confidence}, under ${personas.minConfidence}: no email (${c.reason})`);
      record({ ...base, status: 'unsure', tries: (Number(prev?.tries) || 0) + 1 });
      continue;
    }
    cards.push({ person: p, base, card: cardFor(p, c, t) });
    log(`${maskEmail(p.email)} -> ${t.name} at ${c.confidence}${t.email?.subject ? `: "${t.email.subject}"` : ''}`);
  }
  if (!cards.length) return 0;
  if (DRY) { log(`[dry-run] ${cards.length} would go on a review page. Nothing written.`); return 0; }
  const dir = newReviewDir(ctx.dir, ctx.clock, 'visitor-followup');
  const r = proposeRound(dir, { client: project.data.brand_name || project.data.name || project.slug, dateline: `Visitor follow ups ${ctx.clock.ymd()}`,
    note: 'Each card is one person who gave their email, the visitor type Claude picked, and the email they would get a day later. Approve the ones to send; a rejected person never gets a follow up.', items: cards.map((c) => c.card) });
  for (const c of cards) record({ ...c.base, status: 'pending', review_dir: dir, card_id: c.card.id, tries: Number(ledger.people[c.person.email]?.tries) || 0 });
  log(`${r.count} waiting for your OK. Open: ${r.serve}\nAfter Submit: node visitor-followup.mjs send --review "${dir}" --client ${project.slug}`);
  return 0;
}

const USAGE = 'usage: node visitor-followup.mjs plan [--dry-run] [--test] [--only <email>] [--limit N] [--from <file>] [--answers <file>] | send --review <dir> [--dry-run] | counts   --client <slug>';

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (wantsHelp()) { console.log(USAGE); process.exit(0); }
  main().then((c) => process.exit(c)).catch((e) => { console.error(`[visitor-followup] failed: ${e.message}`); process.exit(1); });
}
