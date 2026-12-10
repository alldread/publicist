// YouTube descriptions: cleaning the repeated footer, the brand's link lines, the site link matcher,
// and the short answer checks. Offline, keyless, no googleapis.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { useBrandRules, loadBoilerplate, cleanDescription, linkLines, learnBoilerplate } from '../yt-desc-clean.mjs';
import { buildMatcher, withLine, stripOurLine, ourLinePattern, useStopWords } from '../yt-desc-links.mjs';
import { useStyle, validateAnswer, compose, composeClean, socialLinesFrom, MARK } from '../yt-desc-answers.mjs';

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
