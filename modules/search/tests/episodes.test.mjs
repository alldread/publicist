// Episode articles and show notes links: host names and spellings from brand settings, speaker
// attribution, lead magnet matching, batch order, and the show notes link decision. Offline, keyless.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as ep from '../episode-articles-lib.mjs';
import { useSite } from '../articles-lib.mjs';
import { pickHub, decide, withBlock } from '../shownotes-links.mjs';

useSite({ author: 'Alex Sample', stripDashes: true, unhyphenate: true });
ep.useHosts({ main: 'Alex Sample', hosts: ['Alex Sample', 'Jordan Rivera'], spellings: { 'Alex Sampel': 'Alex Sample', 'Jordan Riviera': 'Jordan Rivera' } });

test('host names: misspellings and first names resolve to the brand\'s hosts, guests stay themselves', () => {
  assert.equal(ep.mainHost(), 'Alex Sample');
  assert.equal(ep.hostSlug('Alex Sampel'), 'alex-sample');
  assert.equal(ep.hostSlug('Jordan Riviera'), 'jordan-rivera');
  assert.equal(ep.hostSlug('Jordan Rivers'), 'jordan-rivera', 'a last name one or two letters off is the same host');
  assert.equal(ep.hostSlug('Morgan Lee'), null);
  assert.equal(ep.canonSpeaker('Alex Sampel'), 'Alex Sample');
  assert.equal(ep.canonSpeaker('Speaker 2'), 'Unknown speaker');
  assert.equal(ep.canonSpeaker('Morgan Lee'), 'Morgan Lee');
  assert.equal(ep.fixHostSpelling('Thanks, Alex Sampel and Jordan Riviera.'), 'Thanks, Alex Sample and Jordan Rivera.');
});

const transcript = `Alex Sampel (0:01)
Welcome back. Today we talk about winter cash for garden centers.

Morgan Lee (0:12)
My only ask is notice. We kept forty percent of every spring sale in a separate account for the winter.

Alex Sample (1:02)
Yeah.

Alex Sample (1:05)
I put money aside every week from March, because January always comes.
`;
const turns = ep.tidyTurns(ep.parseRiversideTxt(transcript));

test('transcript parsing labels speakers, fixes host spellings and drops backchannel', () => {
  assert.deepEqual(turns.map((t) => t.speaker), ['Alex Sample', 'Morgan Lee', 'Alex Sample']);
  assert.ok(turns[2].text.startsWith('I put money aside'));
  const shares = ep.speakerShares(turns);
  assert.ok(Math.abs(Object.values(shares).reduce((a, b) => a + b, 0) - 1) < 1e-9);
});

test('attribution: a guest\'s words written as the host\'s own are caught; credited ones pass', () => {
  const bad = 'We kept forty percent of every spring sale in a separate account for the winter. I put money aside every week.';
  assert.equal(ep.attributionReport(bad, turns).ok, false);
  const good = 'Morgan Lee said they kept forty percent of every spring sale in a separate account for the winter. I put money aside every week from March.';
  assert.equal(ep.attributionReport(good, turns).ok, true, ep.attributionReport(good, turns).problems.join('; '));
  assert.equal(ep.borrowedFirstPerson('My only ask is notice.', turns).ok, false);
  assert.equal(ep.borrowedFirstPerson('I put money aside every week from March.', turns).ok, true);
});

test('meta lines and dashes are flagged', () => {
  assert.ok(ep.metaLineProblems('As I said on the show, cash matters.').length > 0);
  const r = ep.episodeChecks({ body: 'A long-term plan.', kind: 'recap' });
  assert.ok(r.problems.includes('Dash in article prose'));
});

test('lead magnet: the one whose words fit the episode, never a catch all', () => {
  const magnets = [
    { id: 'podcast', label: 'Newest podcast episode', landing_url: 'https://example.com/podcast', fits: 'Any clip cut from the podcast.' },
    { id: 'pricing', label: 'The seasonal pricing worksheet', landing_url: 'https://example.com/pricing-worksheet', fits: 'Posts about pricing, margin or discounting.' },
  ];
  assert.equal(ep.pickMagnet('How we stopped discounting and fixed our margin and pricing', magnets).id, 'pricing');
  assert.equal(ep.pickMagnet('A story about tomatoes and the podcast', magnets), null);
});

test('batch order: labelled transcripts first, then any transcript, newest first; done ones and reruns never', () => {
  const eps = [
    { id: 'a', slug: 'a', published_at: '2026-01-01', guests: [] },
    { id: 'b', slug: 'b', published_at: '2026-02-01', guests: [] },
    { id: 'c', slug: 'c', published_at: '2026-03-01', guests: [] },
    { id: 'd', slug: 'd', published_at: '2026-04-01', rerun_of: 'a' },
  ];
  const order = ep.priorityOrder(eps, { hasLabelled: (e) => e.id === 'a', hasTranscript: (e) => e.id !== 'c', done: (e) => e.id === 'b' }).map((e) => e.id);
  assert.deepEqual(order, ['a', 'c']);
});

const cfg = {
  siteUrl: 'https://example.com', homeLabel: 'More from Alex Sample', limit: 4000,
  topicUrl: (id) => `https://example.com/topics/${id}`,
  hubs: [
    { id: 'pricing-and-margin', label: 'pricing and margin', keywords: ['pricing', 'margin', 'discount'], topics: ['pricing'] },
    { id: 'seasonal-cash-flow', label: 'seasonal cash flow', keywords: ['winter cash', 'cash flow'], topics: [] },
  ],
};

test('show notes hub match must be clear: a title keyword, or a topic tag plus a summary keyword', () => {
  assert.equal(pickHub({ title: 'Pricing your spring plants', summary: '' }, cfg.hubs).hub.id, 'pricing-and-margin');
  assert.equal(pickHub({ title: 'A mindset episode', summary: 'We mention margin once.' }, cfg.hubs).hub, null);
  assert.equal(pickHub({ title: 'A mindset episode', summary: 'Margin and discount talk.', topics: ['pricing'] }, cfg.hubs).hub.id, 'pricing-and-margin');
});

test('show notes get the site and topic lines once, in the notes\' own format', () => {
  const html = decide({ title: 'Pricing your spring plants', shownotes: '<p>We talk pricing.</p>' }, cfg);
  assert.equal(html.action, 'add');
  assert.equal(html.newShownotes, '<p>We talk pricing.</p>\n<p>More from Alex Sample: <a href="https://example.com">https://example.com</a><br>\nMore on pricing and margin: <a href="https://example.com/topics/pricing-and-margin">https://example.com/topics/pricing-and-margin</a></p>');
  assert.equal(decide({ title: 'Pricing your spring plants', shownotes: html.newShownotes }, cfg).action, 'skip', 'a second run adds nothing');
  assert.equal(withBlock('Plain notes.', [{ label: 'More', url: 'https://example.com' }]), 'Plain notes.\n\nMore: https://example.com');
  assert.equal(decide({ title: 'Pricing', shownotes: 'x'.repeat(3990) }, cfg).action, 'add_long');
});
