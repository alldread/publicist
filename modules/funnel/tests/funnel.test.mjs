import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const FUNNEL = path.resolve(HERE, '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-sends-'));
process.env.PUBLICIST_STAMP_KEY_FILE = path.join(root, 'stamp.key');
process.env.PUBLICIST_ENV = path.join(root, 'no-env-file');
const { openReview, readApproval, requireApproved, markUsed, fingerprint, cardFor, makeStamp, stampKey } = await import('../../publish/approval.mjs');
const { buildRegistry, goUrl, utmUrl, trackedUrl, dmLinks, matchKeyword, attribute, duplicateClicks, countDelta, insertLedgerRows, LEDGER_HEADING, maskEmail, registryChannel, proposeRound, sendApproved } = await import('../lib.mjs');
const { countKeywordComments, parseAccountInsights, shortcodeFrom } = await import('../ig-metrics.mjs');
const { matchFlows, wantedTags, igUsernameFrom } = await import('../manychat.mjs');
const { subscribePayload } = await import('../newsletter.mjs');
const { isQuiet, isExcludedDomain, isTestEmail, decideSkip, loadPersonas, validateClassifications, peopleFrom, selectDue, cardFor: visitorCard, upsertLedger, ledgerCounts, readLedger, buildEvidence, buildPrompt, PENDING_DAYS } = await import('../visitor-followup.mjs');
const { pathMatches, visitorFacts, conditionHolds, ruleType, linkMagnet, ledgerByType, cleanPath } = await import('../visitors-refresh.mjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sm-approval-'));
const items = [
  { id: 'a1', title: 'First thing', format: 'Article', payload: { body: 'hello' } },
  { id: 'a2', title: 'Second thing', format: 'Email', payload: { body: 'world' } },
];
const submit = (dir, sel) => fs.writeFileSync(path.join(dir, 'selections.json'), JSON.stringify(sel));

test('openReview writes a send mode page the plugin gate accepts', () => {
  const dir = tmp();
  openReview(dir, { client: 'Example Garden Co', dateline: 'Review 2026-12-09', items });
  const d = JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8'));
  assert.equal(d.mode, 'send');
  assert.deepEqual(d.directions.map((x) => [x.id, x.hook, x.lane, x.format]), [['a1', 'First thing', 'core', 'Article'], ['a2', 'Second thing', 'core', 'Email']]);
  assert.ok(fs.existsSync(path.join(dir, 'index.html')));
  assert.throws(() => cardFor({ id: 'bad id', title: 'x' }), /letters, digits/);
  assert.throws(() => openReview(dir, { client: 'x', dateline: 'y', items: [items[0], items[0]] }), /used twice/);
});

test('nothing is approved until the stamped page is submitted', () => {
  const dir = tmp();
  openReview(dir, { client: 'Example Garden Co', dateline: 'R', items });
  assert.throws(() => requireApproved(dir, 'a1', items[0].payload), /nothing was submitted/);
  submit(dir, { approved: [{ id: 'a1' }], rejected: ['a2'] });
  assert.equal(readApproval(dir).approved.size, 0);
  assert.throws(() => requireApproved(dir, 'a1', items[0].payload), /no stamp/);
});

test('a stamped approval sends exactly what was shown, once', () => {
  const dir = tmp();
  openReview(dir, { client: 'Example Garden Co', dateline: 'R', items });
  submit(dir, { approved: [{ id: 'a1' }], rejected: ['a2'], _submitted: { via: 'review-server', at: 'now' } });
  assert.equal(readApproval(dir).stamped, false);
  submit(dir, makeStamp(dir, { approved: [{ id: 'a1', note: 'fine' }], rejected: ['a2'] }));
  const r = readApproval(dir);
  assert.deepEqual([...r.approved], ['a1']);
  assert.deepEqual([...r.rejected], ['a2']);
  assert.equal(r.notes.a1, 'fine');
  assert.ok(requireApproved(dir, 'a1', { body: 'hello' }));
  assert.throws(() => requireApproved(dir, 'a2', items[1].payload), /not approved/);
  assert.throws(() => requireApproved(dir, 'a1', { body: 'hello, changed' }), /changed after it was shown/);
  markUsed(dir, 'a1');
  assert.throws(() => requireApproved(dir, 'a1', { body: 'hello' }), /already went out/);
});

test('fingerprint ignores key order', () => {
  assert.equal(fingerprint({ a: 1, b: [1, { c: 2, d: 3 }] }), fingerprint({ b: [1, { d: 3, c: 2 }], a: 1 }));
  assert.notEqual(fingerprint({ a: 1 }), fingerprint({ a: 2 }));
});

const brand = {
  site: 'https://example.com/',
  lead_magnets: [
    { id: 'podcast', label: 'Newest episode', keyword: 'PODCAST', landing_url: 'https://example.com/podcast', keywords: ['pod cast'] },
    { id: 'pricing', label: 'Pricing worksheet', keyword: 'pricing', landing_url: '/pricing-worksheet', gated: true },
    { id: 'price', label: 'Price list', keyword: 'PRICE', landing_url: '/prices' },
    { id: 'quiz', label: 'Season quiz', keyword: 'QUIZ', dest: 'https://quiz.example.org/start' },
  ],
  funnel: { link_only: [{ id: 'consult', label: 'Work with Alex', landing_url: '/work-with-alex' }] },
};
const reg = buildRegistry(brand);

test('registry: site from brand.yaml, keywords upper case, relative pages made absolute', () => {
  assert.equal(reg.site, 'https://example.com');
  assert.equal(reg.mode, 'go');
  assert.deepEqual(reg.problems, []);
  const pricing = reg.magnets.find((m) => m.id === 'pricing');
  assert.equal(pricing.keyword, 'PRICING');
  assert.equal(pricing.landing, 'https://example.com/pricing-worksheet');
  assert.equal(pricing.flowName, 'SM PRICING');
  assert.equal(pricing.gated, true);
  assert.equal(reg.magnets.find((m) => m.id === 'consult').kind, 'link');
  assert.equal(reg.magnets.find((m) => m.id === 'consult').keyword, null);
  assert.ok(!('_kind' in pricing));
  assert.equal(buildRegistry({ ...brand, funnel: { link_origin: 'https://www.example.com' } }).site, 'https://www.example.com');
});

test('registry: refuses generic, duplicate, badly shaped keywords and entries with no page', () => {
  const r = buildRegistry({
    site: 'https://example.com',
    lead_magnets: [
      { id: 'a', keyword: 'EPISODE', landing_url: '/a' },
      { id: 'b', keyword: 'BLOOM', landing_url: '/b' },
      { id: 'c', keyword: 'bloom', landing_url: '/c' },
      { id: 'd', keyword: 'TWO WORDS', landing_url: '/d' },
      { id: 'e', keyword: 'NOPAGE' },
      { id: 'Bad Id', keyword: 'FINE', landing_url: '/x' },
      { id: 'b', keyword: 'OTHER', landing_url: '/b2' },
    ],
  });
  const all = r.problems.join('\n');
  assert.match(all, /"EPISODE" is an everyday word/);
  assert.match(all, /"BLOOM" is also used by b/);
  assert.match(all, /"TWO WORDS" should be one word/);
  assert.match(all, /e: needs a landing_url/);
  assert.match(all, /bad id "Bad Id"/);
  assert.match(all, /id "b" is used twice/);
});

test('goUrl: fixed order src, kw, post; keyword upper case; post capped', () => {
  assert.equal(goUrl('https://example.com/', 'pricing', { src: 'ig', kw: 'pricing', post: 'c-123' }),
    'https://example.com/go/pricing?src=ig&kw=PRICING&post=c-123');
  assert.equal(goUrl('https://example.com', 'quiz', { src: 'fb', out: true }), 'https://example.com/go/quiz/out?src=fb');
  assert.equal(new URL(goUrl('https://example.com', 'podcast', { src: 'yt', post: 'x'.repeat(300) })).searchParams.get('post').length, 120);
  assert.equal(goUrl('https://example.com', 'podcast', { src: 'blog', post: 'blog:spring sale' }), 'https://example.com/go/podcast?src=blog&post=blog%3Aspring+sale');
  assert.throws(() => goUrl('', 'podcast', { src: 'ig' }), /site origin/);
  assert.throws(() => goUrl('https://example.com', 'Bad Slug', { src: 'ig' }), /bad slug/);
  assert.throws(() => goUrl('https://example.com', 'podcast', { src: 'myspace' }), /src must be one of/);
});

test('goUrl: a ManyChat template token stays literal, a real id is encoded', () => {
  const u = goUrl('https://example.com', 'pricing', { src: 'dm', kw: 'PRICING', mc: '{{user_id}}' });
  assert.equal(u, 'https://example.com/go/pricing?src=dm&kw=PRICING&mc={{user_id}}');
  assert.ok(!u.includes('%7B'));
  assert.equal(goUrl('https://example.com', 'pricing', { src: 'dm', mc: '12 34' }), 'https://example.com/go/pricing?src=dm&mc=12+34');
  assert.equal(utmUrl('https://example.com/p', 'p', { src: 'dm', mc: '{{user_id}}' }).endsWith('&mc={{user_id}}'), true);
});

test('dmLinks: one per keyword magnet, link only entries left out', () => {
  const links = dmLinks(reg);
  assert.deepEqual(links.map((l) => l.id), ['podcast', 'pricing', 'price', 'quiz']);
  assert.equal(links[1].url, 'https://example.com/go/pricing?src=dm&kw=PRICING&mc={{user_id}}');
  assert.equal(links[1].flow, 'SM PRICING');
});

test('direct mode: UTM links to the page itself, or the outside page when there is no landing', () => {
  const d = buildRegistry({ ...brand, funnel: { ...brand.funnel, links: 'direct' } });
  assert.equal(trackedUrl(d, 'pricing', { src: 'email', post: 'issue-4' }),
    'https://example.com/pricing-worksheet?utm_source=email&utm_medium=email&utm_campaign=pricing&utm_content=issue-4');
  assert.match(trackedUrl(d, 'quiz', { src: 'ig', kw: 'quiz' }), /^https:\/\/quiz\.example\.org\/start\?utm_source=ig&utm_medium=social&utm_campaign=quiz&utm_term=QUIZ$/);
  assert.throws(() => trackedUrl(d, 'nope', { src: 'ig' }), /unknown link "nope"/);
  assert.throws(() => trackedUrl(reg, 'pricing', { src: 'ig', out: true }), /no outside page/);
});

test('keyword matching: case, punctuation, hashtags, accents, whole words', () => {
  const m = reg.magnets;
  assert.equal(matchKeyword('pricing', m), 'PRICING');
  assert.equal(matchKeyword('PRICING!!!', m), 'PRICING');
  assert.equal(matchKeyword('Pricing please 🙏', m), 'PRICING');
  assert.equal(matchKeyword('#pricing', m), 'PRICING');
  assert.equal(matchKeyword('"Pricing."', m), 'PRICING');
  assert.equal(matchKeyword('prícing', m), 'PRICING');
  assert.equal(matchKeyword('podcasting is fun', m), null);
  assert.equal(matchKeyword('love this', m), null);
  assert.equal(matchKeyword('', m), null);
  assert.equal(matchKeyword(null, m), null);
});

test('keyword matching: longest keyword wins, spaced out letters and extra trigger words count', () => {
  const m = reg.magnets;
  assert.equal(matchKeyword('price', m), 'PRICE');
  assert.equal(matchKeyword('pricing price', m), 'PRICING');
  assert.equal(matchKeyword('p r i c i n g', m), 'PRICING');
  assert.equal(matchKeyword('P.R.I.C.I.N.G', m), 'PRICING');
  assert.equal(matchKeyword('pod cast', m), 'PODCAST');
  assert.equal(matchKeyword('I want the pod cast', m), 'PODCAST');
  assert.equal(matchKeyword('a nice pr icing tip', m), null);
});

test('attribution: exact by the same user within 72h, else the newest post, none when two are close', () => {
  const H = 3600000, t = Date.parse('2026-12-09T12:00:00Z');
  const posts = [
    { creative_id: 'c-old', kw: 'PRICING', ig_media_id: 'm1', t: t - 5 * 24 * H },
    { creative_id: 'c-new', kw: 'PRICING', ig_media_id: 'm2', t: t - 2 * 24 * H },
  ];
  const comments = [{ u: 'sam', ig_media_id: 'm1', kw_matched: 'PRICING', t: t - 10 * H }];
  assert.deepEqual(attribute({ t, keyword: 'pricing', username: 'Sam' }, posts, comments), { post: 'c-old', post_attribution: 'exact' });
  assert.deepEqual(attribute({ t, keyword: 'PRICING', username: 'kim' }, posts, comments), { post: 'c-new', post_attribution: 'inferred' });
  const old = [{ u: 'sam', ig_media_id: 'm1', kw_matched: 'PRICING', t: t - 80 * H }];
  assert.equal(attribute({ t, keyword: 'PRICING', username: 'sam' }, posts, old).post_attribution, 'inferred');
  const close = [...posts, { creative_id: 'c-twin', kw: 'PRICING', ig_media_id: 'm3', t: t - 2 * 24 * H + 3 * H }];
  assert.deepEqual(attribute({ t, keyword: 'PRICING', username: 'kim' }, close, []), { post: null, post_attribution: 'none' });
  assert.equal(attribute({ t, keyword: 'PRICING' }, [{ creative_id: 'x', kw: 'PRICING', t: t - 15 * 24 * H }], []).post_attribution, 'none');
  assert.equal(attribute({ t, keyword: null }, posts, comments).post_attribution, 'none');
});

test('duplicate taps: the same visitor and link inside 10 minutes count once', () => {
  const c = (id, vid, slug, min) => ({ id, visitor_id: vid, slug, created_at: new Date(Date.UTC(2026, 11, 9, 12, min)).toISOString() });
  const dups = duplicateClicks([c(1, 'v1', 'pricing', 0), c(2, 'v1', 'pricing', 5), c(3, 'v1', 'pricing', 20), c(4, 'v1', 'podcast', 1), c(5, 'v2', 'pricing', 2), c(6, null, 'pricing', 3)]);
  assert.deepEqual([...dups], [2]);
});

test('countDelta: rows created in (from, to], bots and duplicates left out, keyword comments per post', () => {
  const from = Date.parse('2026-12-01T00:00:00Z'), to = Date.parse('2026-12-08T00:00:00Z');
  const data = {
    clicks: [
      { slug: 'pricing', hop: 'land', created_at: '2026-12-02T00:00:00Z' },
      { slug: 'pricing', hop: 'land', created_at: '2026-12-02T00:00:00Z', is_bot: true },
      { slug: 'pricing', hop: 'land', created_at: '2026-12-02T00:00:00Z', is_dup: true },
      { slug: 'pricing', hop: 'out', created_at: '2026-12-02T00:00:00Z' },
      { slug: 'quiz', hop: 'out', created_at: '2026-12-02T00:00:00Z' },
      { slug: 'pricing', hop: 'land', created_at: '2026-12-01T00:00:00Z' },
    ],
    pageviews: [{ created_at: '2026-12-08T00:00:00Z' }],
    dms: [{ step: 'dm_sent', created_at: '2026-12-03T00:00:00Z' }, { step: 'link_sent', created_at: '2026-12-03T00:00:00Z' }],
    leads: [{ created_at: '2026-12-04T00:00:00Z' }],
    inquiries: [],
    posts: [{ channel: 'instagram', ig_media_id: 'm1' }],
    dailyRows: [
      { ig_media_id: 'm1', pulled_at: '2026-11-30T05:00:00Z', keyword_comments: 4 },
      { ig_media_id: 'm1', pulled_at: '2026-12-07T05:00:00Z', keyword_comments: 9 },
      { ig_media_id: 'other', pulled_at: '2026-12-07T05:00:00Z', keyword_comments: 50 },
    ],
  };
  assert.deepEqual(countDelta(data, from, to, reg), { optins: 1, inquiries: 0, dms: 1, kwComments: 5, humanClicks: 2, visits: 1 });
});

test('ledger: adds the Performance section when missing and keeps everything else byte for byte', () => {
  const before = '# Ledger\n\n## Posted\n\n- one\n';
  const once = insertLedgerRows(before, ['| 2026-12-01 | c-1 | ig | 1 / 2 / 3 / 4 / 5 | fine |']);
  assert.ok(once.startsWith('# Ledger\n\n## Posted\n\n- one\n'));
  assert.ok(once.includes(LEDGER_HEADING));
  const twice = insertLedgerRows(once + '\n## Later\n\nkeep me\n', ['| 2026-12-02 | c-2 | ig | - | - |']);
  const rows = twice.split('\n').filter((l) => /^\| 2026/.test(l));
  assert.deepEqual(rows.map((r) => r.split('|')[2].trim()), ['c-1', 'c-2']);
  assert.ok(twice.endsWith('## Later\n\nkeep me\n'));
});

test('keyword comments: own handle and test users never count', () => {
  const comments = [
    { id: 1, username: 'Sam', text: 'PRICING please' },
    { id: 2, username: 'examplegarden', text: 'Comment PRICING below!' },
    { id: 3, username: 'tester', text: 'pricing' },
    { id: 4, username: 'kim', text: 'pod cast' },
    { id: 5, username: 'lee', text: 'great post' },
  ];
  const r = countKeywordComments(comments, reg.magnets, new Set(['examplegarden', 'tester']));
  assert.deepEqual(r.byKw, { PRICING: 1, PODCAST: 1 });
  assert.equal(r.total, 2);
  assert.equal(r.rows[1].kw_matched, null);
  assert.equal(r.rows[0].username, 'sam');
});

test('Instagram account insights and shortcodes parse', () => {
  const day = parseAccountInsights([
    { name: 'reach', total_value: { value: 900 } },
    { name: 'profile_links_taps', values: [{ value: 7 }] },
    { name: 'follows_and_unfollows', total_value: { value: 12, breakdowns: [{ results: [{ dimension_values: ['FOLLOWER'], value: 10 }, { dimension_values: ['NON_FOLLOWER'], value: 2 }] }] } },
  ]);
  assert.deepEqual(day, { reach: 900, profile_views: null, profile_links_taps: 7, follows: 10, unfollows: 2 });
  assert.equal(shortcodeFrom('https://www.instagram.com/reel/AbC_12-x/?igsh=1'), 'AbC_12-x');
  assert.equal(shortcodeFrom('nope!'), null);
  assert.equal(registryChannel('ig'), 'instagram');
  assert.throws(() => registryChannel('myspace'));
});

test('ManyChat: flows matched by "<prefix> <KEYWORD>", the tags setup wants, usernames found', () => {
  const { found, missing } = matchFlows([{ name: 'sm pricing', ns: 'ns1' }, { name: 'SM PODCAST', id: 'ns2' }, { name: 'Other', ns: 'x' }], reg);
  assert.deepEqual(found, { pricing: 'ns1', podcast: 'ns2' });
  assert.deepEqual(missing, ['SM PRICE', 'SM QUIZ']);
  assert.deepEqual(wantedTags(reg), ['followed', 'qualified', 'soft_invite_sent', 'kw_podcast', 'kw_pricing', 'optin_pricing', 'kw_price', 'kw_quiz']);
  assert.equal(igUsernameFrom({ name: 'x', ig_username: '@Sam' }), 'sam');
  assert.equal(igUsernameFrom({ name: 'x' }), null);
});

test('newsletter: the subscribe request is exactly what the lead and magnet say', () => {
  const pricing = reg.magnets.find((m) => m.id === 'pricing');
  const p = subscribePayload({ lead: { email: 'reader@mail.test', source: 'dm', double_opt: true }, magnet: pricing, site: reg.site });
  assert.deepEqual(p, { email: 'reader@mail.test', reactivate_existing: true, send_welcome_email: false, utm_source: 'dm', utm_medium: 'magnet', utm_campaign: 'pricing', referring_site: 'https://example.com/pricing-worksheet', double_opt_override: 'on' });
  assert.equal(subscribePayload({ lead: { email: 'a@mail.test' }, magnet: { id: 'newsletter' }, site: '' }).send_welcome_email, true);
  assert.equal(maskEmail('Reader@Mail.test'), 'r***@mail.test');
});

stampKey({ create: true });

const sendItems = [
  { id: 'm1', title: 'Add tag kw_pricing', format: 'ManyChat', payload: { action: 'tag', subscriber: '1', tag: 'kw_pricing' } },
  { id: 'm2', title: 'Send flow', format: 'ManyChat', payload: { action: 'send-flow', subscriber: '2', flow: 'ns' } },
  { id: 'm3', title: 'Set a field', format: 'ManyChat', payload: { action: 'set-field', subscriber: '3', field: 'f', value: 1 } },
];
const round = () => { const dir = fs.mkdtempSync(path.join(root, 'round-')); proposeRound(dir, { client: 'Example Garden Co', dateline: 'Test', items: sendItems }); return dir; };
const stamp = (dir, picks) => fs.writeFileSync(path.join(dir, 'selections.json'), JSON.stringify(makeStamp(dir, picks)));
const recorder = () => { const calls = []; const fn = async (p, id) => { calls.push(id); return id === 'm3' ? { ok: false, why: 'the API said no' } : { ok: true }; }; return { calls, fn }; };
const quiet = () => {};

test('nothing goes out before the page is submitted, or when the submit was typed by hand', async () => {
  const dir = round();
  const r = recorder();
  await assert.rejects(sendApproved(dir, r.fn, { say: quiet }), /nothing was submitted/);
  fs.writeFileSync(path.join(dir, 'selections.json'), JSON.stringify({ approved: [{ id: 'm1' }] }));
  await assert.rejects(sendApproved(dir, r.fn, { say: quiet }), /carries no stamp/);
  fs.writeFileSync(path.join(dir, 'selections.json'), JSON.stringify({ approved: [{ id: 'm1' }], _submitted: { via: 'review-server', at: 'now', sig: 'f'.repeat(64) } }));
  await assert.rejects(sendApproved(dir, r.fn, { say: quiet }), /does not match/);
  stamp(dir, { approved: [{ id: 'm1' }] });
  const sel = JSON.parse(fs.readFileSync(path.join(dir, 'selections.json'), 'utf8'));
  sel.approved.push({ id: 'm2' });
  fs.writeFileSync(path.join(dir, 'selections.json'), JSON.stringify(sel));
  await assert.rejects(sendApproved(dir, r.fn, { say: quiet }), /does not match/);
  assert.deepEqual(r.calls, []);
});

test('only approved, unchanged items go, each once; a failed one can be tried again', async () => {
  const dir = round();
  stamp(dir, { approved: [{ id: 'm1' }, { id: 'm3' }], rejected: ['m2'] });
  const dry = recorder();
  const d = await sendApproved(dir, dry.fn, { dryRun: true, say: quiet });
  assert.deepEqual(d.sent, ['m1', 'm3']);
  assert.deepEqual(dry.calls, [], 'a dry run calls nothing');

  const r = recorder();
  const out = await sendApproved(dir, r.fn, { say: quiet });
  assert.deepEqual(r.calls, ['m1', 'm3']);
  assert.deepEqual(out.sent, ['m1']);
  assert.deepEqual(out.failed.map((f) => f.id), ['m3']);
  assert.deepEqual(out.rejected, ['m2']);

  const again = recorder();
  const out2 = await sendApproved(dir, again.fn, { say: quiet });
  assert.deepEqual(again.calls, ['m3'], 'm1 already went out; m3 failed so it may be tried again');
  assert.match(out2.refused[0].why, /already went out/);

  const payloads = JSON.parse(fs.readFileSync(path.join(dir, 'payloads.json'), 'utf8'));
  payloads.m3.value = 2;
  fs.writeFileSync(path.join(dir, 'payloads.json'), JSON.stringify(payloads));
  const changed = recorder();
  const out3 = await sendApproved(dir, changed.fn, { say: quiet });
  assert.deepEqual(changed.calls, []);
  assert.ok(out3.refused.some((x) => x.id === 'm3' && /changed after it was shown/.test(x.why)));
});

const env = {
  PATH: process.env.PATH, HOME: process.env.HOME,
  PUBLICIST_ENV: path.join(root, 'no-env-file'),
  PUBLICIST_CACHE_DIR: path.join(root, 'cache'),
  PUBLICIST_STAMP_KEY_FILE: path.join(root, 'stamp.key'),
  FUNNEL_DB: 'local',
};
const node = (script, args) => spawnSync(process.execPath, [path.join(FUNNEL, script), ...args, '--client', 'example'], { env, encoding: 'utf8' });
const reviewDirIn = (out) => (out.match(/--review "([^"]+)"/) || [])[1];

test('manychat: a tag or flow for a person is a review card first, and never runs unapproved', () => {
  let r = node('manychat.mjs', ['tag', '12345', 'kw_pricing', '--dry-run']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\[dry-run\] would ask the owner: Add tag kw_pricing/);

  r = node('manychat.mjs', ['send-flow', '12345', 'content2026_1']);
  assert.equal(r.status, 0, r.stderr);
  const dir = reviewDirIn(r.stdout);
  assert.ok(dir && fs.existsSync(path.join(dir, 'payloads.json')));
  r = node('manychat.mjs', ['send-flow', '--review', dir]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /nothing was submitted/);

  fs.writeFileSync(path.join(dir, 'selections.json'), JSON.stringify(makeStamp(dir, { approved: [{ id: 'mc-send-flow-12345' }] })));
  r = node('manychat.mjs', ['send-flow', '--review', dir, '--dry-run']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /would send mc-send-flow-12345/);
  r = node('manychat.mjs', ['send-flow', '--review', dir]);
  assert.equal(r.status, 2, 'approved, but with no key it stops before calling ManyChat');
  assert.match(r.stderr, /MANYCHAT_API_KEY is not set/);
});

test('newsletter retry: failed subscribes become review cards; no retry runs unapproved', () => {
  const rows = path.join(root, 'leads.json');
  fs.writeFileSync(rows, JSON.stringify([
    { id: 'l1', email: 'reader@mail.test', email_norm: 'reader@mail.test', magnet: 'pricing', newsletter_status: 'error', newsletter_tries: 1, created_at: '2026-12-08T10:00:00Z' },
    { id: 'l2', email: 'done@mail.test', email_norm: 'done@mail.test', magnet: 'pricing', newsletter_status: 'subscribed', newsletter_tries: 1 },
    { id: 'l3', email: 'tired@mail.test', email_norm: 'tired@mail.test', magnet: 'pricing', newsletter_status: 'error', newsletter_tries: 5 },
  ]));
  let r = node('db.mjs', ['import', 'leads', rows]);
  assert.equal(r.status, 0, r.stderr);
  r = node('newsletter.mjs', ['retry']);
  assert.equal(r.status, 0, r.stderr);
  const dir = reviewDirIn(r.stdout);
  const payloads = JSON.parse(fs.readFileSync(path.join(dir, 'payloads.json'), 'utf8'));
  assert.deepEqual(Object.keys(payloads), ['lead-l1']);
  assert.equal(payloads['lead-l1'].request.email, 'reader@mail.test');
  assert.ok(!r.stdout.includes('reader@mail.test'), 'the log masks the email');
  r = node('newsletter.mjs', ['retry', '--review', dir, '--dry-run']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /nothing was submitted/);
  r = node('newsletter.mjs', ['retry', '--review', dir]);
  assert.equal(r.status, 2, 'no key: refuses before anything');
});

test('every nightly script runs in --dry-run with no keys and no database', () => {
  for (const [script, args, codes] of [
    ['ig-metrics.mjs', ['all', '--dry-run'], [0, 3]],
    ['funnel-state.mjs', ['run', '--dry-run'], [0]],
    ['links.mjs', ['--list'], [0]],
    ['manychat.mjs', ['whoami', '--dry-run'], [0]],
    ['newsletter.mjs', ['check', '--dry-run'], [0]],
  ]) {
    const r = node(script, args);
    assert.ok(codes.includes(r.status), `${script} ${args.join(' ')} exited ${r.status}: ${r.stderr}`);
  }
});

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
  assert.equal(r.due[0].pvs.length, 2);
  assert.deepEqual(r.waiting, { quiet: 1, noVisits: 1, handled: 0, excluded: 4 });
  const t = selectDue({ people, pageviews: fx.pageviews, inquiredEmails: ['asked@mail.test'], ledger, personas, includeTests: true, nowMs: NOW });
  assert.deepEqual(t.due.map((p) => p.email).sort(), ['flagged@mail.test', 'ready@mail.test', 'someone@example.com', 'unsure@mail.test']);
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
  const c = visitorCard({ key: 'p1', email: 'ready@mail.test' }, { confidence: 0.9, reason: 'two looks' }, t);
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
  assert.throws(() => readLedger(path.join(dir, 'broken.json')));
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
  assert.equal(conditionHolds({}, f([['/x', 1]])), false);
});

function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-visitors-'));
  const personas = path.join(root, 'personas.json');
  fs.writeFileSync(personas, JSON.stringify({ ...EXAMPLE, approved: true }));
  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME,
    PUBLICIST_ENV: path.join(root, 'no-env-file'),
    PUBLICIST_CACHE_DIR: path.join(root, 'cache'),
    PUBLICIST_STAMP_KEY_FILE: path.join(root, 'stamp.key'),
    FUNNEL_DB: 'local',
    VISITOR_PERSONAS: personas,
    VISITOR_LEDGER: path.join(root, 'ledger.json'),
    CLAUDE_BIN: path.join(root, 'no-claude'),
  };
  return { root, env };
}
const run = (env, args) => spawnSync(process.execPath, [path.join(FUNNEL, 'visitor-followup.mjs'), ...args, '--client', 'example'], { env, encoding: 'utf8' });

test('plan: confident people go on a review page, unsure ones wait, nothing is sent', () => {
  const { root, env } = sandbox();
  const now = Date.now();
  fs.writeFileSync(path.join(root, 'from.json'), JSON.stringify(fixture(now)));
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

  const again = run(env, ['plan', '--from', path.join(root, 'from.json'), '--answers', path.join(root, 'answers.txt')]);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /0 due/);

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

  fs.writeFileSync(path.join(dir, 'selections.json'), JSON.stringify({ approved: [{ id: idReady }], rejected: [idReader], _submitted: { via: 'review-server', at: 'now' } }));
  s = run(env, ['send', '--review', dir, '--dry-run']);
  assert.equal(s.status, 1);
  assert.match(s.stderr, /stamp|review page/);

  process.env.PUBLICIST_STAMP_KEY_FILE = env.PUBLICIST_STAMP_KEY_FILE;
  fs.writeFileSync(path.join(dir, 'selections.json'), JSON.stringify(makeStamp(dir, { approved: [{ id: idReady }], rejected: [idReader] })));
  s = run(env, ['send', '--review', dir, '--dry-run']);
  assert.equal(s.status, 0, s.stderr);
  assert.match(s.stdout, /would send v-p1-/);
  assert.match(s.stdout, /1 would be sent, 0 not sent, 0 refused, 1 rejected/);
  s = run(env, ['send', '--review', dir]);
  assert.equal(s.status, 2);
  assert.match(s.stderr, /nothing can be sent/);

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
