import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import * as lib from '../articles-lib.mjs';
import * as st from '../search-state.mjs';
import { useBrandRules, loadBoilerplate, cleanDescription, linkLines, learnBoilerplate } from '../yt-desc-clean.mjs';
import { buildMatcher, withLine, stripOurLine, ourLinePattern, useStopWords } from '../yt-desc-links.mjs';
import { useStyle, validateAnswer, compose, composeClean, socialLinesFrom, MARK } from '../yt-desc-answers.mjs';

lib.useSite({
  author: 'Alex Sample', firstName: 'Alex', brandName: 'Example Garden Co', blogPath: '/blog', ctaPath: '/contact',
  sourceLine: "*Adapted from Alex's talks and teaching.*", allowNames: ['Alex Sample', 'Example Garden Co'],
  titleNever: [{ pattern: 'cheapest', except_hubs: ['pricing-and-margin'] }], bannedPhrases: ['game changer'],
  noSearchTalk: true, stripDashes: true, unhyphenate: true, topics: { 'seasonal-cash-flow': 'Seasonal cash flow' },
});

const excerpt = 'I explain how a garden center plans its winter cash so the slow months never force a fire sale of good stock in January.';
const faq = Array.from({ length: 4 }, () => ({ q: 'When should we start saving?', a: 'Start in the busy spring months.' }));
const body = `Winter cash comes from spring planning.\n\n## Plan the slow months\n\n${'An owner sets aside part of every spring sale before the slow months arrive. '.repeat(80)}\n\n[Talk to me](/contact) and [the pricing piece](/blog/pricing-without-discounts).\n\n${lib.site().sourceLine}`;
const frontmatter = { title: 'Winter cash for a garden center', excerpt, faq, hub: 'seasonal-cash-flow', slug: 'winter-cash' };
const good = () => ({ frontmatter: structuredClone(frontmatter), body, existingPosts: [], hubSlugs: [] });

test('checkArticle passes a good article', () => {
  assert.deepEqual(lib.checkArticle(good()), { ok: true, problems: [] });
});
for (const [name, change, pattern] of [
  ['a hyphen when the brand unhyphenates', (x) => { x.body += '\nA cash-heavy spring.'; }, /Dash/],
  ['an em dash', (x) => { x.frontmatter.faq[0].a = 'Save early—then relax.'; }, /Dash/],
  ['search talk', (x) => { x.frontmatter.faq[0].q = 'What is AEO?'; }, /Banned/],
  ['a banned phrase of the brand', (x) => { x.frontmatter.faq[0].a = 'It is a game changer.'; }, /Banned/],
  ['a missing call to action link', (x) => { x.body = x.body.replace('(/contact)', '(/about)'); }, /call to action/],
  ['a title word the brand bans', (x) => { x.frontmatter.title = 'The cheapest winter plan'; }, /Title rule/],
  ['a missing source line', (x) => { x.body = x.body.replace(lib.site().sourceLine, ''); }, /source line/],
  ['a link to itself only', (x) => { x.body = x.body.replace('/blog/pricing-without-discounts', '/blog/winter-cash'); }, /another blog/],
]) test(`checkArticle catches ${name}`, () => {
  const x = good(); change(x);
  const r = lib.checkArticle(x);
  assert.equal(r.ok, false); assert.ok(r.problems.some((p) => pattern.test(p)), r.problems.join('; '));
});
test('a title word is allowed in the hub the brand exempts', () => {
  const x = good(); x.frontmatter.hub = 'pricing-and-margin'; x.frontmatter.title = 'The cheapest winter plan that still pays';
  assert.ok(!lib.checkArticle(x).problems.some((p) => /Title rule/.test(p)));
});

test('keyword matching: primary phrase, close variants, placement', () => {
  const q = { phrases: ['how to price plants', 'plant pricing strategy', 'garden center pricing'] };
  assert.equal(lib.primaryPhrase(q, { 'how to price plants': { v: 90 }, 'garden center pricing': { v: 1300 } }), 'garden center pricing');
  assert.equal(lib.primaryPhrase(q, {}), 'how to price plants');
  assert.equal(lib.primaryPhrase({ phrases: [] }, {}), '');
  assert.ok(lib.hasPhrase('GARDEN CENTER PRICING for spring', 'garden center pricing'));
  assert.ok(lib.hasPhrase('garden-center-pricing-guide', 'garden center pricing'));
  assert.ok(lib.hasPhrase('seasonal discounts explained', 'seasonal discount'));
  assert.equal(lib.hasPhrase('pricing for a garden center', 'garden center pricing'), false);
  const x = good(); x.primaryPhrase = 'winter cash';
  assert.deepEqual(lib.checkArticle(x).problems, ['Primary phrase "winter cash" missing from every H2 heading']);
  x.body = x.body.replace('## Plan the slow months', '## Plan winter cash early');
  assert.deepEqual(lib.checkArticle(x), { ok: true, problems: [] });
});

test('fact lock catches changed numbers, new counts and new names', () => {
  assert.deepEqual(lib.factLockReport('A deposit of $5,000.', 'A deposit of $6,000.'), { ok: false, missing: ['number $6,000'] });
  assert.equal(lib.factLockReport('A margin of 40.', 'A margin of 40%.').ok, false);
  assert.ok(lib.factLockReport('Alex Sample teaches.', 'Jordan Smith teaches.').missing.includes('name Jordan Smith'));
  assert.equal(lib.factLockReport('Alex Sample said $5,000 and 40%.', 'Alex Sample said $5,000 and 40% at Example Garden Co.').ok, true);
});

const hubPost = `---\ntitle: "Pricing without discounts"\nslug: pricing-without-discounts\n---\n\n## Why price holds\n\nYou set your winter cash aside before the rush. Customers notice.\n\n* Winter cash list item stays.\n\nAlready [linked words](/blog/other) about winter cash.\n\n*Adapted from Alex's talks and teaching.*\n`;
test('link building: an inbound link wraps an existing mention once and nothing else changes', () => {
  const r = lib.addInboundLink(hubPost, { slug: 'winter-cash', phrases: ['winter cash'] });
  assert.ok(r, 'a link was placed');
  assert.equal(r.markdown, hubPost.replace('You set your winter cash aside', 'You set your [winter cash](/blog/winter-cash) aside'));
  assert.equal(lib.isLinkOnlyEdit(hubPost, r.markdown, ['winter-cash']), true);
  assert.equal(lib.isLinkOnlyEdit(hubPost, r.markdown.replace('Customers', 'Buyers'), ['winter-cash']), false);
  assert.equal(lib.isLinkOnlyEdit(hubPost, hubPost, ['winter-cash']), false);
  assert.equal(lib.addInboundLink(r.markdown, { slug: 'winter-cash', phrases: ['winter cash'] }), null);
  assert.equal(lib.addInboundLink(hubPost, { slug: 'winter-cash', phrases: ['seed catalogs'] }), null);
});

test('parseReview reads strict JSON and refuses every other shape', () => {
  assert.deepEqual(lib.parseReview('{"verdict":"approve","reasons":[],"fixes":[]}'), { verdict: 'approve', reasons: [], fixes: [] });
  assert.deepEqual(lib.parseReview('```json\n{"verdict":"fix","reasons":["e: method name"],"fixes":[{"old":"the plan","new":"my Winter Ladder"}]}\n```'),
    { verdict: 'fix', reasons: ['e: method name'], fixes: [{ old: 'the plan', new: 'my Winter Ladder' }] });
  assert.equal(lib.parseReview('{"verdict":"reject","reasons":["d: invented story"],"fixes":[{"old":"a","new":""}]}').fixes.length, 0);
  for (const [bad, pattern] of [
    ['Looks fine', /not JSON/], ['[]', /not a JSON object/], ['{"verdict":"ship","reasons":[],"fixes":[]}', /verdict/],
    ['{"verdict":"approve","reasons":[],"fixes":[{"old":"a","new":"b"}]}', /approval cannot carry fixes/],
    ['{"verdict":"fix","reasons":["x"],"fixes":[]}', /at least one fix/], ['{"verdict":"reject","reasons":[],"fixes":[]}', /needs reasons/],
  ]) assert.throws(() => lib.parseReview(bad), pattern, bad);
});

const reviewBrief = 'Winter cash for a garden center. An owner needs a plan.\n\nTranscript stretches:\n\nI built my Winter Ladder so owners set cash aside every week of spring.\n\n## Rules\n\nNever invent anything new.\n';
const reviewPost = () => lib.buildPostMarkdown({ question: { id: 'demo', slug: 'winter-cash' }, hub: { id: 'seasonal-cash-flow', name: 'Seasonal cash flow' }, title: frontmatter.title, excerpt, faq,
  body: `Winter cash comes from spring planning. The "ladder" decides it.\n\n## Plan the slow months\n\n${'An owner sets aside part of every spring sale before the slow months arrive. '.repeat(3)}\n\n[Talk to me](/contact) and [the pricing piece](/blog/pricing-without-discounts).`, date: '2026-01-20' });
test('review fix applier: small cuts and verbatim brief sentences pass; new words, links and dashes are refused', () => {
  const md = reviewPost();
  const cut = lib.applyReviewFixes({ markdown: md, brief: reviewBrief, fixes: [{ old: ' The "ladder" decides it.', new: '' }] });
  assert.equal(cut.ok, true, cut.reason); assert.ok(!cut.markdown.includes('ladder'));
  const swap = lib.applyReviewFixes({ markdown: md, brief: reviewBrief, fixes: [{ old: 'The "ladder" decides it.', new: 'I built my Winter Ladder so owners set cash aside every week of spring.' }] });
  assert.equal(swap.ok, true, swap.reason);
  const refuse = (fixes, pattern) => { const r = lib.applyReviewFixes({ markdown: md, brief: reviewBrief, fixes }); assert.equal(r.ok, false, JSON.stringify(fixes)); assert.match(r.reason, pattern); };
  refuse([], /No fixes/);
  refuse([{ old: 'The "ladder" decides it.', new: 'The flywheel decides it.' }], /neither the article nor the brief: flywheel/);
  refuse([{ old: 'The "ladder" decides it.', new: 'The [ladder](/blog/pricing-without-discounts) decides it.' }], /adds "\["/);
  refuse([{ old: 'The "ladder" decides it.', new: 'The ladder decides it — spring.' }], /adds "—"/);
  refuse([{ old: 'nothing like this', new: '' }], /not in the article/);
});

test('sitemap guard lists every URL that disappeared', () => {
  const before = lib.sitemapLocs('<urlset><url><loc>https://example.com/a/</loc></url><url><loc>https://example.com/b</loc></url></urlset>');
  const after = lib.sitemapLocs('<urlset><url><loc>https://example.com/a</loc></url><url><loc>https://example.com/c</loc></url></urlset>');
  assert.deepEqual(lib.sitemapRemoved(before, after), ['https://example.com/b']);
});

st.useZone('America/Chicago');
const START = '2026-03-01';
const NOW = Date.parse('2026-04-15T18:00:00Z');

test('the zone calendar: day starts and dates in the brand\'s time zone', () => {
  assert.equal(new Date(st.zoneStart('2026-03-01')).toISOString(), '2026-03-01T06:00:00.000Z');
  assert.equal(new Date(st.zoneStart('2026-03-09')).toISOString(), '2026-03-09T05:00:00.000Z', 'after the clocks change');
  assert.equal(st.zoneYmd(Date.parse('2026-03-02T05:30:00Z')), '2026-03-01');
  const b = st.baselineWindow(START, '2026-01-10');
  assert.deepEqual([b.from, b.to, b.label], ['2026-01-10', '2026-02-28', 'Jan and Feb']);
});

test('engines and AI tools are told apart', () => {
  assert.equal(st.engineOf('https://www.google.co.uk/'), 'Google');
  assert.equal(st.engineOf('duckduckgo.com'), 'DuckDuckGo');
  assert.equal(st.engineOf('https://chatgpt.com/'), null);
  assert.equal(st.isAiHost('https://chatgpt.com/'), true);
  assert.equal(st.cleanPath('/contact/?a=b#x'), '/contact');
});

test('visits: search visitors, reaching the goal page within 30 days, leads counted once', () => {
  const pageviews = [
    { created_at: '2026-03-05T15:00:00Z', path: '/blog/winter-cash', referer: 'https://www.google.com/', visitor_id: 'v1' },
    { created_at: '2026-03-20T15:00:00Z', path: '/contact', referer: 'https://example.com/blog/x', visitor_id: 'v1' },
    { created_at: '2026-03-06T15:00:00Z', path: '/contact', referer: 'https://www.bing.com/', visitor_id: null },
    { created_at: '2026-03-07T15:00:00Z', path: '/', referer: 'https://chatgpt.com/', visitor_id: 'v3' },
    { created_at: '2026-02-10T15:00:00Z', path: '/', referer: 'https://www.google.com/', visitor_id: 'v4' },
  ];
  const leads = [
    { created_at: '2026-03-21T15:00:00Z', stage: 'started', visitor_id: 'v1' },
    { created_at: '2026-03-22T15:00:00Z', stage: 'completed', qualified: true, visitor_id: 'v1' },
    { created_at: '2026-03-23T15:00:00Z', stage: 'completed', visitor_id: 'v9', source: 'speaking', attribution: { first: { r: 'https://www.google.com/' } } },
  ];
  const v = st.buildVisits({ pageviews, leads, now: NOW, startLine: START, dataStart: '2026-01-01', goalPath: '/contact', siteHost: 'example.com', excludeSources: ['speaking'] });
  assert.equal(v.after.totals.searchVisitors, 2);
  assert.equal(v.after.totals.goal, 2, 'v1 reached /contact 15 days later; the bing arrival landed on it');
  assert.equal(v.after.totals.applied, 1);
  assert.equal(v.after.totals.started, 0, 'a person who started then completed counts once, as completed');
  assert.equal(v.after.totals.qualified, 1);
  assert.equal(v.after.totals.aiVisitors, 1);
  assert.equal(v.before.totals.searchVisitors, 1);
  assert.equal(v.verdict, 'Growing');
  const slice = st.buildSlice({ visits: v, gsc: { connected: false, reason: 'x' }, ranks: { connected: false, reason: 'no_phrases' }, now: NOW, site: 'https://example.com', startLine: START });
  assert.ok(!('_arrivals' in slice.visits));
  assert.equal(slice.notes.length, 2);
  assert.doesNotThrow(() => st.serializeSlice({ ...slice, x: 'name@example.com' }));
  assert.ok(!st.serializeSlice({ x: 'name@example.com' }).includes('@'));
});

test('Search Console: months, before and after pace, top queries; not linked is a calm part', () => {
  const rows = [];
  for (let d = 1; d <= 28; d++) rows.push({ keys: [`2026-02-${String(d).padStart(2, '0')}`], clicks: 1, impressions: 10, position: 20 });
  for (let d = 1; d <= 31; d++) rows.push({ keys: [`2026-03-${String(d).padStart(2, '0')}`], clicks: 3, impressions: 30, position: 12 });
  const g = st.parseGsc({ byDate: { ok: true, rows, endDate: '2026-03-31' }, byQuery: { ok: true, rows: [{ keys: ['winter cash'], clicks: 9, impressions: 90, position: 7.26 }] }, now: NOW, startLine: START });
  assert.equal(g.connected, true);
  assert.equal(g.after.totals.clicks, 93);
  assert.equal(g.topQueries[0].position, 7.3);
  assert.equal(g.verdict, 'Growing');
  assert.equal(st.parseGsc({ byDate: { notConnected: true }, startLine: START }).reason, 'search_console_not_linked');
});

test('rank tracker: counts, movement, the brand\'s tag order and the verdict', () => {
  const r = st.parseRanks({
    tracker: { results: { totalCount: 2 } }, tagOrder: ['pricing', 'staff'],
    history: { runs: [{ checkedAt: '2026-04-01' }, { checkedAt: '2026-03-01' }], rows: [
      { keyword: 'hire seasonal staff', history: [{ position: 30 }, { position: 40 }] },
      { keyword: 'garden center pricing', history: [{ position: 8 }, { position: 14 }] },
    ] },
    saved: { rows: [{ keyword: 'garden center pricing', tags: ['pricing'] }, { keyword: 'hire seasonal staff', tags: ['staff'] }] },
  });
  assert.equal(r.verdict, 'Climbing');
  assert.equal(r.keywords[0].keyword, 'garden center pricing');
  assert.equal(r.keywords[0].change, 6);
  assert.deepEqual(r.counts, { tracked: 2, top3: 0, top10: 1, top100: 2 });
  assert.equal(st.parseRanks({ tracker: null, history: null, saved: null }).reason, 'no_phrases');
});

test('the brief leaves out every part it has no data for and stays under 60 lines', () => {
  const minimal = st.renderBrief({ name: 'Alex Sample', siteUrl: 'https://example.com', now: NOW });
  assert.ok(!minimal.includes('## '));
  const full = st.renderBrief({
    name: 'Alex Sample', siteUrl: 'https://example.com', now: NOW, rules: ['Never say SEO or AEO in public copy unless the piece is about search.'],
    phrases: [{ phrase: 'garden center pricing', searches: 1300, kd: 12, live: 'https://example.com/blog/garden-center-pricing' }],
    recent: [], alwaysOn: [{ label: 'the pricing worksheet', url: 'https://example.com/pricing-worksheet' }],
    ai: { runAt: '2026-04-13T10:00:00Z', perEngine: [{ label: 'ChatGPT', mentioned: 2, answered: 10 }], topCompetitorsNamed: [{ name: 'Big Box Garden', count: 4 }], topCitedDomains: [] },
    queries: [{ query: 'winter cash', clicks: 9, position: 7.3 }], pages: [{ page: 'https://example.com/blog/winter-cash', impressions: 80, clicks: 2, position: 9.4 }],
  });
  assert.match(full, /## Phrases we can win\n- garden center pricing: 1300 searches a month, difficulty 12, live https:\/\/example.com\/blog\/garden-center-pricing/);
  assert.match(full, /- Always on, the pricing worksheet: https:\/\/example.com\/pricing-worksheet/);
  assert.match(full, /- Alex Sample named: ChatGPT 2 of 10/);
  assert.match(full, /  - \/blog\/winter-cash: position 9.4, 80 impressions, 2 clicks/);
  assert.ok(full.trimEnd().split('\n').length < 60);
  const pages = st.briefPages({ ok: true, rows: [{ keys: ['/a'], impressions: 50, clicks: 1, position: 3 }, { keys: ['/b'], impressions: 50, clicks: 1, position: 6 }, { keys: ['/c'], impressions: 5, clicks: 0, position: 6 }] });
  assert.deepEqual(pages.map((p) => p.page), ['/b']);
});

const template = loadBoilerplate(fileURLToPath(new URL('../examples/yt-boilerplate.example.json', import.meta.url)));
useBrandRules({
  siteDomain: 'https://example.com', template,
  linkLines: ['Free pricing worksheet: https://example.com/pricing-worksheet?src=yt&v={videoId}'],
  socialHeader: 'Follow Alex', socialLines: ['Instagram: https://www.instagram.com/alexsample.example'],
});
useStyle({ author: 'Alex Sample', noDashes: true, noHyphens: true });

test('description cleaning removes the brand footer rules and keeps the video\'s own words', () => {
  const desc = 'How we price spring plants.\n\n00:00 Intro\n02:10 Margin\n\nAlex Sample runs Example Garden Co since 2001.\nSubscribe to The Sample Garden Show!\nhttps://linktr.ee/alexsample\nFollow Alex\nInstagram: https://www.instagram.com/alexsample.example';
  const r = cleanDescription(desc, {});
  assert.match(r.own, /^How we price spring plants\.\n\n00:00 Intro\n02:10 Margin/);
  assert.ok(!/runs Example Garden Co|Subscribe|linktr/.test(r.own));
  assert.deepEqual([...new Set(r.removed.map((x) => x.family))].sort(), ['oldbio', 'social', 'subscribe']);
});

test('link lines carry the video id, then the social block', () => {
  assert.deepEqual(linkLines('abc123'), ['Free pricing worksheet: https://example.com/pricing-worksheet?src=yt&v=abc123', '', 'Follow Alex', 'Instagram: https://www.instagram.com/alexsample.example']);
  assert.deepEqual(socialLinesFrom({ instagram: '@alexsample.example', tiktok: '@alexsample.example' }).length, 2);
});

test('composeClean is stable: running it on its own output gives the same text', () => {
  const once = composeClean('Our own words.\n\nSubscribe to The Sample Garden Show!', { videoId: 'v1', answer: 'Price for margin first. Discounts come last.' });
  assert.ok(once.description.startsWith(`${MARK}Price for margin first.`));
  const twice = composeClean(once.description, { videoId: 'v1' });
  assert.equal(twice.description, once.description);
});

test('learning boilerplate needs enough videos and keeps the video\'s own lines', () => {
  const descs = Array.from({ length: 25 }, (_, i) => `Episode ${i} is about plants number ${i}.\n\nGet the seed list at the shop counter.`);
  const learned = learnBoilerplate(descs);
  assert.equal(Object.keys(learned.lines).length, 1, JSON.stringify(learned.lines));
  assert.match(Object.keys(learned.lines)[0], /seed list at the shop counter/i);
  assert.equal(Object.values(learned.lines)[0], 25);
  assert.deepEqual(learnBoilerplate(descs.slice(0, 2)).lines, {}, 'two videos are not enough to call a line boilerplate');
});

const articles = [
  { slug: 'garden-center-pricing', title: 'Garden center pricing without discount wars', excerpt: 'How to hold margin when the big stores cut prices.', url: 'https://example.com/blog/garden-center-pricing' },
  { slug: 'winter-cash', title: 'Winter cash for a garden center', excerpt: 'Set money aside in spring so January never hurts.', url: 'https://example.com/blog/winter-cash' },
];
const map = { hubs: [
  { id: 'hiring-and-keeping-staff', name: 'Hiring and keeping staff', keywords: ['seasonal staff', 'hiring'], not: ['hiring a lawyer'],
    questions: [{ id: 'q1', hub: true, slug: 'keep-seasonal-staff' }] },
  { id: 'pricing-and-margin', name: 'Pricing and margin', keywords: ['pricing', 'margin'], questions: [{ id: 'q2', slug: 'garden-center-pricing', media: { youtube: { id: 'vidMap' } } }] },
] };
const video = (id, title) => ({ id, snippet: { title } });

test('link matcher: topic map first, then a clear title match, then hub keywords, else nothing', () => {
  useStopWords(['alex', 'sample', 'garden show']);
  const videos = [video('vidMap', 'Anything at all'), video('v2', 'Garden center pricing: no more discount wars when big stores cut prices'), video('v3', 'Hiring seasonal staff that stay'), video('v4', 'Our favourite tomato')];
  const match = buildMatcher(articles, map, videos, { hubUrl: (h) => `https://example.com/topics/${h.id}` });
  assert.equal(match(videos[0]).tier, 'topic-map');
  assert.equal(match(videos[0]).url, 'https://example.com/blog/garden-center-pricing');
  const t = match(videos[1]); assert.equal(t.tier, 'title-match'); assert.equal(t.target, 'garden-center-pricing');
  const k = match(videos[2]); assert.equal(k.tier, 'keyword'); assert.equal(k.url, 'https://example.com/topics/hiring-and-keeping-staff');
  assert.equal(match(videos[3]), null);
  assert.equal(match(video('v5', 'Hiring a lawyer for your lease')), null, 'a "not" keyword blocks the hub');
});

test('link line goes after the opening paragraph and replaces, never stacks', () => {
  const ours = ourLinePattern('https://www.example.com');
  const m = { kind: 'article', url: 'https://example.com/blog/winter-cash' };
  const once = withLine('First paragraph.\n\nSecond paragraph.', m, ours);
  assert.equal(once, 'First paragraph.\n\nRead the full breakdown: https://example.com/blog/winter-cash\n\nSecond paragraph.');
  assert.equal(withLine(once, { kind: 'topic', url: 'https://example.com/topics/x' }, ours), 'First paragraph.\n\nGo deeper on this topic: https://example.com/topics/x\n\nSecond paragraph.');
  assert.equal(stripOurLine(once, ours), 'First paragraph.\n\nSecond paragraph.');
});

test('short answer checks: first person, grounded in the transcript, no invented numbers, no dashes', () => {
  const transcript = 'I always price for margin first. Discounts come last for me, and I keep forty percent on every plant.';
  assert.deepEqual(validateAnswer('I price for margin first. Discounts come last for me.', transcript), []);
  assert.ok(validateAnswer('Alex Sample explains margin. He says discounts come last.', transcript).some((e) => /from outside/.test(e)));
  assert.ok(validateAnswer('I price for margin first. I keep 55 percent on every plant.', transcript).some((e) => /numbers the transcript never says/.test(e)));
  assert.ok(validateAnswer('I price for margin first—always. Discounts come last for me.', transcript).length > 0);
  assert.equal(compose(`${MARK}Old.\n\nText`, 'New answer here. Second one.', []).note, 'already-done');
});
