// Visitor follow up: who is due, how a person is sorted, and the weekly type check. Offline, no keys.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  isQuiet, isExcludedDomain, isTestEmail, decideSkip, loadPersonas, validateClassifications, peopleFrom,
  selectDue, cardFor, upsertLedger, ledgerCounts, readLedger, buildEvidence, buildPrompt, PENDING_DAYS,
} from '../visitor-followup.mjs';
import { pathMatches, visitorFacts, conditionHolds, ruleType, linkMagnet, ledgerByType, cleanPath } from '../visitors-refresh.mjs';
import { buildRegistry } from '../lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FUNNEL = path.resolve(HERE, '..');
const EXAMPLE = JSON.parse(fs.readFileSync(path.join(FUNNEL, 'examples', 'visitor-personas.example.json'), 'utf8'));
const MIN = 60000, H = 60 * MIN, D = 24 * H;
const NOW = Date.parse('2026-12-09T18:00:00Z');
const iso = (t) => new Date(t).toISOString();

test('quiet window: a visit has to be 30 minutes old', () => {
  assert.equal(isQuiet(NOW - 29 * MIN, NOW), false);
  assert.equal(isQuiet(NOW - 30 * MIN, NOW), true);
  assert.equal(isQuiet(NaN, NOW), false);
});

test('excluded domains and test emails', () => {
  assert.equal(isExcludedDomain('a@bots.test', ['bots.test']), true);
  assert.equal(isExcludedDomain('a@mx.bots.test', ['bots.test']), true);
  assert.equal(isExcludedDomain('a@notbots.test', ['bots.test']), false);
  assert.equal(isTestEmail('someone@example.com'), true);
  assert.equal(isTestEmail('me+test@mail.test'), true);
  assert.equal(isTestEmail('Owner@Mail.test', ['owner@mail.test']), true);
  assert.equal(isTestEmail(''), true);
  assert.equal(isTestEmail('reader@mail.test'), false);
});

test('decideSkip: one email per address ever, pending waits, unsure needs new visits, retries capped', () => {
  assert.deepEqual(decideSkip(null, NOW), { go: true });
  assert.equal(decideSkip({ status: 'enrolled' }, NOW).go, false);
  assert.equal(decideSkip({ status: 'skipped' }, NOW).go, false);
  assert.equal(decideSkip({ status: 'pending', updated_at: iso(NOW - D) }, NOW, { nowMs: NOW }).go, false);
  assert.equal(decideSkip({ status: 'pending', updated_at: iso(NOW - (PENDING_DAYS + 1) * D) }, NOW, { nowMs: NOW }).go, true);
  const unsure = { status: 'unsure', tries: 1, last_pv_at: iso(NOW - 2 * H) };
  assert.equal(decideSkip(unsure, NOW - 2 * H, { nowMs: NOW }).go, false);
  assert.equal(decideSkip(unsure, NOW - H, { nowMs: NOW }).go, true);
  assert.equal(decideSkip({ ...unsure, tries: 3 }, NOW, { nowMs: NOW }).go, false);
  assert.equal(decideSkip({ status: 'error', tries: 2 }, NOW, { nowMs: NOW }).go, true);
  assert.equal(decideSkip({ status: 'error', tries: 3 }, NOW, { nowMs: NOW }).go, false);
});

// one fixture for the selection rules: every reason a person is or is not looked at
const fixture = (now) => ({
  leads: [
    { email: 'Ready@Mail.test', kind: 'magnet', magnet: 'pricing', source: 'site', visitor_id: 'v-ready', created_at: iso(now - 3 * D) },
    { email: 'ready@mail.test', kind: 'newsletter', source: 'dm', visitor_id: 'v-ready2', created_at: iso(now - 2 * D) },
    { email: 'unsure@mail.test', kind: 'newsletter', visitor_id: 'v-unsure', created_at: iso(now - 2 * D) },
    { email: 'browsing@mail.test', kind: 'newsletter', visitor_id: 'v-browsing', created_at: iso(now - D) },
    { email: 'someone@example.com', kind: 'newsletter', visitor_id: 'v-test', created_at: iso(now - D) },
    { email: 'flagged@mail.test', kind: 'newsletter', visitor_id: 'v-flagged', is_test: true, created_at: iso(now - D) },
    { email: 'x@example-bot-signups.test', kind: 'newsletter', visitor_id: 'v-bot', created_at: iso(now - D) },
    { email: 'asked@mail.test', kind: 'newsletter', visitor_id: 'v-asked', created_at: iso(now - D) },
    { email: 'novisit@mail.test', kind: 'newsletter', visitor_id: 'v-none', created_at: iso(now - D) },
    { email: 'noid@mail.test', kind: 'newsletter', created_at: iso(now - D) },
  ],
  pageviews: [
    { visitor_id: 'v-ready', path: '/work-with-alex', created_at: iso(now - 3 * D) },
    { visitor_id: 'v-ready2', path: '/work-with-alex', created_at: iso(now - 2 * H), src: 'ig', kw: 'PRICING' },
    { visitor_id: 'v-ready2', path: '/about', created_at: iso(now - 2 * H + MIN), is_bot: true },
    { visitor_id: 'v-unsure', path: '/blog/spring-sale', created_at: iso(now - 3 * H) },
    { visitor_id: 'v-browsing', path: '/podcast', created_at: iso(now - 5 * MIN) },
    { visitor_id: 'v-test', path: '/podcast', created_at: iso(now - 3 * H) },
    { visitor_id: 'v-flagged', path: '/podcast', created_at: iso(now - 3 * H) },
    { visitor_id: 'v-bot', path: '/podcast', created_at: iso(now - 3 * H) },
    { visitor_id: 'v-asked', path: '/work-with-alex', created_at: iso(now - 3 * H) },
  ],
  inquiries: [{ email: 'ASKED@mail.test' }],
});

test('selectDue: quiet window, inquiries, test and excluded emails, no visits, handled people', () => {
  const personas = loadPersonas(EXAMPLE);
  const fx = fixture(NOW);
  const people = peopleFrom(fx.leads);
  assert.equal(people.find((p) => p.email === 'ready@mail.test').visitorIds.size, 2);
  assert.ok(!people.some((p) => p.email === 'noid@mail.test'));
  const ledger = { people: {} };
  const r = selectDue({ people, pageviews: fx.pageviews, inquiredEmails: fx.inquiries.map((q) => q.email), ledger, personas, nowMs: NOW });
  assert.deepEqual(r.due.map((p) => p.email), ['ready@mail.test', 'unsure@mail.test']);
  assert.equal(r.due[0].pvs.length, 2);   // the bot row is dropped
  assert.deepEqual(r.waiting, { quiet: 1, noVisits: 1, handled: 0, excluded: 4 });
  // a test run includes the test addresses, never the inquiries or the excluded domain
  const t = selectDue({ people, pageviews: fx.pageviews, inquiredEmails: ['asked@mail.test'], ledger, personas, includeTests: true, nowMs: NOW });
  assert.deepEqual(t.due.map((p) => p.email).sort(), ['flagged@mail.test', 'ready@mail.test', 'someone@example.com', 'unsure@mail.test']);
  // handled people stay out
  upsertLedger(ledger, { email_norm: 'ready@mail.test', status: 'enrolled', type_id: 'ready_to_talk' }, iso(NOW));
  const again = selectDue({ people, pageviews: fx.pageviews, ledger, personas, nowMs: NOW });
  assert.ok(!again.due.some((p) => p.email === 'ready@mail.test'));
  assert.equal(again.waiting.handled, 1);
});

test('personas file: validated, ids and env names checked, defaults filled', () => {
  const p = loadPersonas(EXAMPLE);
  assert.equal(p.approved, false);
  assert.equal(p.minConfidence, 0.6);
  assert.deepEqual(p.priority, ['ready_to_talk', 'pricing_worker', 'podcast_listener', 'reader', 'first_look']);
  assert.ok(p.types.every((t) => /^BEEHIIV_AUTOMATION_EXAMPLE_/.test(t.automationEnv)));
  assert.throws(() => loadPersonas({ types: [] }), /no types/);
  assert.throws(() => loadPersonas({ types: [{ id: 'Bad-Id' }] }), /lowercase/);
  assert.throws(() => loadPersonas({ types: [{ id: 'a' }, { id: 'a' }] }), /used twice/);
  assert.throws(() => loadPersonas({ types: [{ id: 'a', automation_env: 'aut_1234-abcd' }] }), /NAME of an env variable/);
  assert.equal(loadPersonas({ types: [{ id: 'a' }], min_confidence: 7 }).minConfidence, 0.6);
  assert.equal(loadPersonas({ types: [{ id: 'a' }], min_confidence: 0.8, priority: ['zzz', 'a'] }).priority.join(), 'a');
});

test('the example personas links are real tracked links to the example registry', () => {
  const brandYaml = fs.readFileSync(path.join(FUNNEL, '..', '..', 'projects', 'example', 'brand.yaml'), 'utf8');
  const ids = [...brandYaml.matchAll(/^\s+- id: ([a-z0-9-]+)/gm)].map((m) => m[1]);
  const reg = buildRegistry({ site: 'https://example.com', lead_magnets: ids.map((id) => ({ id, landing_url: `/${id}` })), funnel: { link_only: [{ id: 'consult', landing_url: '/work-with-alex' }] } });
  for (const t of EXAMPLE.types) {
    const id = linkMagnet(t.email.link, reg.magnets);
    assert.ok(reg.magnets.some((m) => m.id === id), `${t.id}: ${t.email.link} points at ${id}`);
    assert.ok(t.email.body.includes(t.email.link), `${t.id}: the body carries the link`);
  }
});

test('Claude\'s answer: unknown people and types, bad confidence and repeats are refused', () => {
  const raw = 'Sure! [{"key":"p1","type_id":"reader","confidence":0.912,"reason":"read three posts"},' +
    '{"key":"p1","type_id":"first_look","confidence":0.9},{"key":"p2","type_id":"nobody","confidence":0.5},' +
    '{"key":"p3","type_id":"reader","confidence":1.5},{"key":"p9","type_id":"reader","confidence":0.5}]';
  const { rows, problems } = validateClassifications(raw, ['reader', 'first_look'], ['p1', 'p2', 'p3', 'p4']);
  assert.deepEqual(rows, [{ key: 'p1', type_id: 'reader', confidence: 0.91, reason: 'read three posts' }]);
  const all = problems.join('\n');
  for (const re of [/p1 answered twice/, /p2: unknown type/, /p3: confidence/, /unknown person key "p9"/, /p4: no usable answer/]) assert.match(all, re);
  assert.deepEqual(validateClassifications('no json here', ['reader'], ['p1']).problems, ['no JSON array in the answer']);
});

test('evidence and prompt never carry an email address', () => {
  const fx = fixture(NOW);
  const ev = buildEvidence({ key: 'p1', leadSources: ['magnet'], magnets: ['pricing'] }, fx.pageviews.slice(0, 2));
  assert.equal(ev.page_views, 2);
  assert.equal(ev.distinct_days, 2);
  assert.deepEqual(ev.pages_in_order, ['/work-with-alex']);
  const prompt = buildPrompt(loadPersonas(EXAMPLE).types, [ev], ['reader'], 'Example Garden Co');
  assert.ok(!/@/.test(JSON.stringify(ev)));
  assert.ok(!/[a-z]+@mail\.test/.test(prompt));
  assert.match(prompt, /prefer the one that comes first in this order: reader/);
});

test('review card: the payload is exactly what send will do, the title masks the email', () => {
  const t = loadPersonas(EXAMPLE).types[0];
  const c = cardFor({ key: 'p1', email: 'ready@mail.test' }, { confidence: 0.9, reason: 'two looks' }, t);
  assert.match(c.id, /^v-p1-[0-9a-f]{12}$/);
  assert.equal(c.title, `r***@mail.test: ${t.name}`);
  assert.deepEqual(c.payload, { email: 'ready@mail.test', type_id: 'ready_to_talk', automation_env: 'BEEHIIV_AUTOMATION_EXAMPLE_READY_TO_TALK', subject: t.email.subject });
});

test('ledger counts: tests never count, per type this week and all time', () => {
  const l = { people: {} };
  upsertLedger(l, { email_norm: 'A@mail.test', status: 'enrolled', type_id: 'reader' }, iso(NOW - D));
  upsertLedger(l, { email_norm: 'b@mail.test', status: 'enrolled', type_id: 'reader' }, iso(NOW - 10 * D));
  upsertLedger(l, { email_norm: 'c@mail.test', status: 'enrolled', type_id: 'reader', is_test: true }, iso(NOW));
  upsertLedger(l, { email_norm: 'd@mail.test', status: 'unsure' }, iso(NOW));
  upsertLedger(l, { email_norm: 'e@mail.test', status: 'pending' }, iso(NOW));
  assert.ok(l.people['a@mail.test']);
  const created = l.people['a@mail.test'].created_at;
  upsertLedger(l, { email_norm: 'a@mail.test', reason: 'kept' }, iso(NOW));
  assert.equal(l.people['a@mail.test'].created_at, created);
  assert.equal(l.people['a@mail.test'].status, 'enrolled');
  const c = ledgerCounts(l, ['reader', 'first_look'], NOW);
  assert.deepEqual(c, { byType: { reader: { sentWeek: 1, sentAll: 2 }, first_look: { sentWeek: 0, sentAll: 0 } }, unsure: 1, pending: 1, notSent: 0 });
  const w = ledgerByType(l, ['reader'], NOW - 3 * D);
  assert.deepEqual(w, { byType: { reader: { since: 1, all: 2 } }, unsure: 1, errors: 0, pending: 1 });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-ledger-'));
  fs.writeFileSync(path.join(dir, 'broken.json'), '{ not json');
  assert.throws(() => readLedger(path.join(dir, 'broken.json')));   // never start over and email twice
  assert.deepEqual(readLedger(path.join(dir, 'missing.json')).people, {});
});

test('weekly type check: rules, path patterns, priority, inquired and other', () => {
  assert.equal(cleanPath('/tools/?a=1#x'), '/tools');
  assert.equal(pathMatches('/blog/*', '/blog'), true);
  assert.equal(pathMatches('/blog/*', '/blog/a/b'), true);
  assert.equal(pathMatches('/blog/*', '/blogger'), false);
  assert.equal(pathMatches('/about', '/about'), true);
  const types = loadPersonas(EXAMPLE).types;
  const priority = EXAMPLE.priority;
  const f = (rows) => visitorFacts(rows.map(([p, day, extra = {}]) => ({ path: p, created_at: `2026-12-0${day}T10:00:00Z`, ...extra })));
  assert.equal(ruleType(f([['/work-with-alex', 1], ['/work-with-alex', 2]]), types, { priority }), 'ready_to_talk');
  assert.equal(ruleType(f([['/work-with-alex', 1], ['/about/', 1]]), types, { priority }), 'ready_to_talk');
  assert.equal(ruleType(f([['/work-with-alex', 1]]), types, { priority, inquired: true }), 'inquired');
  assert.equal(ruleType(f([['/shop/cart', 1]]), types, { priority }), 'other');
  assert.equal(conditionHolds({ paths: ['/a'], min_views: 2 }, f([['/a', 1]])), false);
  assert.equal(conditionHolds({ paths: ['/a'], min_days: 2 }, f([['/a', 1], ['/a', 1]])), false);
  assert.equal(conditionHolds({ srcs: ['IG'] }, f([['/x', 1, { src: 'ig' }]])), true);
  assert.equal(conditionHolds({ kws: ['pricing'] }, f([['/x', 1, { kw: 'PRICING' }]])), true);
  assert.equal(conditionHolds({ magnets: ['pricing'] }, f([['/x', 1]]), ['pricing']), true);
  assert.equal(conditionHolds({ only_paths: ['/', '/podcast'] }, f([['/', 1], ['/podcast', 1]])), true);
  assert.equal(conditionHolds({ only_paths: ['/'] }, f([['/', 1], ['/blog/x', 1]])), false);
  assert.equal(conditionHolds({}, f([['/x', 1]])), false);   // a condition that names nothing never holds
});

// --- the whole plan and send run, as a nightly job would do it ------------------------------------------

function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-visitors-'));
  const personas = path.join(root, 'personas.json');
  fs.writeFileSync(personas, JSON.stringify({ ...EXAMPLE, approved: true }));
  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME,
    SOCIAL_MACHINE_ENV: path.join(root, 'no-env-file'),
    SOCIAL_MACHINE_CACHE_DIR: path.join(root, 'cache'),
    SOCIAL_MACHINE_STAMP_KEY_FILE: path.join(root, 'stamp.key'),
    FUNNEL_DB: 'local',
    VISITOR_PERSONAS: personas,
    VISITOR_LEDGER: path.join(root, 'ledger.json'),
    CLAUDE_BIN: path.join(root, 'no-claude'),   // the answers come from a file; Claude must never be called
  };
  return { root, env };
}
const run = (env, args) => spawnSync(process.execPath, [path.join(FUNNEL, 'visitor-followup.mjs'), ...args, '--client', 'example'], { env, encoding: 'utf8' });

test('plan: confident people go on a review page, unsure ones wait, nothing is sent', () => {
  const { root, env } = sandbox();
  const now = Date.now();
  fs.writeFileSync(path.join(root, 'from.json'), JSON.stringify(fixture(now)));
  // p1 = the newest visitor (ready), p2 = unsure
  fs.writeFileSync(path.join(root, 'answers.txt'), JSON.stringify([
    { key: 'p1', type_id: 'ready_to_talk', confidence: 0.9, reason: 'looked at the work page twice' },
    { key: 'p2', type_id: 'reader', confidence: 0.4, reason: 'one blog post' },
  ]));
  const dry = run(env, ['plan', '--dry-run', '--from', path.join(root, 'from.json'), '--answers', path.join(root, 'answers.txt')]);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /1 would go on a review page/);
  assert.ok(!fs.existsSync(env.VISITOR_LEDGER), 'a dry run writes nothing');

  const r = run(env, ['plan', '--from', path.join(root, 'from.json'), '--answers', path.join(root, 'answers.txt')]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /2 due/);
  assert.ok(!/ready@mail\.test|unsure@mail\.test/.test(r.stdout + r.stderr), 'logs mask every email');
  const ledger = JSON.parse(fs.readFileSync(env.VISITOR_LEDGER, 'utf8'));
  assert.equal(ledger.people['ready@mail.test'].status, 'pending');
  assert.equal(ledger.people['unsure@mail.test'].status, 'unsure');
  const dir = ledger.people['ready@mail.test'].review_dir;
  const payloads = JSON.parse(fs.readFileSync(path.join(dir, 'payloads.json'), 'utf8'));
  assert.deepEqual(Object.values(payloads).map((p) => p.email), ['ready@mail.test']);
  assert.ok(fs.existsSync(path.join(dir, 'index.html')));

  // the next night: both are handled (one waits for review, the other has no new visits)
  const again = run(env, ['plan', '--from', path.join(root, 'from.json'), '--answers', path.join(root, 'answers.txt')]);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /0 due/);

  // not approved yet: a real plan run refuses to start
  fs.writeFileSync(env.VISITOR_PERSONAS, JSON.stringify(EXAMPLE));
  assert.match(run(env, ['plan', '--from', path.join(root, 'from.json')]).stdout, /not approved yet/);
});

test('send: refuses without a stamped approval; a genuine submit reaches the send step', async () => {
  const { root, env } = sandbox();
  const now = Date.now();
  fs.writeFileSync(path.join(root, 'from.json'), JSON.stringify(fixture(now)));
  fs.writeFileSync(path.join(root, 'answers.txt'), JSON.stringify([{ key: 'p1', type_id: 'ready_to_talk', confidence: 0.95, reason: 'x' }, { key: 'p2', type_id: 'reader', confidence: 0.8, reason: 'y' }]));
  assert.equal(run(env, ['plan', '--from', path.join(root, 'from.json'), '--answers', path.join(root, 'answers.txt')]).status, 0);
  const ledger = JSON.parse(fs.readFileSync(env.VISITOR_LEDGER, 'utf8'));
  const dir = ledger.people['ready@mail.test'].review_dir;
  const [idReady, idReader] = Object.keys(JSON.parse(fs.readFileSync(path.join(dir, 'payloads.json'), 'utf8')));

  let s = run(env, ['send', '--review', dir, '--dry-run']);
  assert.equal(s.status, 1);
  assert.match(s.stderr, /nothing was submitted/);

  // typed by hand, with the review page's name in it but no signature
  fs.writeFileSync(path.join(dir, 'selections.json'), JSON.stringify({ approved: [{ id: idReady }], rejected: [idReader], _submitted: { via: 'review-server', at: 'now' } }));
  s = run(env, ['send', '--review', dir, '--dry-run']);
  assert.equal(s.status, 1);
  assert.match(s.stderr, /stamp|review page/);

  // a genuine submit, signed the way the review page signs it
  process.env.SOCIAL_MACHINE_STAMP_KEY_FILE = env.SOCIAL_MACHINE_STAMP_KEY_FILE;
  const { makeStamp } = await import('../../publish/approval.mjs');
  fs.writeFileSync(path.join(dir, 'selections.json'), JSON.stringify(makeStamp(dir, { approved: [{ id: idReady }], rejected: [idReader] })));
  s = run(env, ['send', '--review', dir, '--dry-run']);
  assert.equal(s.status, 0, s.stderr);
  assert.match(s.stdout, /would send v-p1-/);
  assert.match(s.stdout, /1 would be sent, 0 not sent, 0 refused, 1 rejected/);
  // a real send with no newsletter key stops before anything leaves the machine
  s = run(env, ['send', '--review', dir]);
  assert.equal(s.status, 2);
  assert.match(s.stderr, /nothing can be sent/);

  // the cards changed after the submit: nothing counts
  const data = JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8'));
  data.dateline += ' (edited)';
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify(data));
  s = run(env, ['send', '--review', dir, '--dry-run']);
  assert.equal(s.status, 1);
  assert.match(s.stderr, /data\.json changed/);
});

test('the run script only plans, and skips quietly when nothing is set up', () => {
  const { env } = sandbox();
  delete env.VISITOR_PERSONAS;
  const out = execFileSync('bash', [path.join(FUNNEL, 'visitor-followup-run.sh'), 'example'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.match(out, /not set up yet, skipped/);
});
