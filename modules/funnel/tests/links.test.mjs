// Links, keywords, attribution and counting: the pure parts of the funnel. Offline, no keys.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRegistry, goUrl, utmUrl, trackedUrl, dmLinks, matchKeyword, attribute, duplicateClicks,
  countDelta, insertLedgerRows, LEDGER_HEADING, maskEmail, registryChannel,
} from '../lib.mjs';
import { countKeywordComments, parseAccountInsights, shortcodeFrom } from '../ig-metrics.mjs';
import { matchFlows, wantedTags, igUsernameFrom } from '../manychat.mjs';
import { subscribePayload } from '../newsletter.mjs';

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
