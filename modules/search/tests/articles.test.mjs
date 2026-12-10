// Articles engine pure parts: keyword matching, the fact lock, inbound links, the review parser and
// fix applier, and the article checks. Offline, keyless, no model.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from '../articles-lib.mjs';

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
