// modules/text-posts: the card checks, the calendar, the Buffer payloads and the safety rails. Offline and keyless.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkCards, buildPlan, guardPlan, payloadFor, planHash, settingsOf, channelOf, DEFAULTS } from '../push.mjs';
import { makeClock } from '../../../lib/clock.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUSH = path.join(HERE, '..', 'push.mjs');
const STAMP = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tp-stamp-')), 'review-stamp.key');
const env = { PATH: process.env.PATH, HOME: process.env.HOME, SOCIAL_MACHINE_ENV: path.join(os.tmpdir(), 'tp-no-such-env'), SOCIAL_MACHINE_STAMP_KEY_FILE: STAMP };
const run = (args) => spawnSync(process.execPath, [PUSH, ...args], { encoding: 'utf8', env });

const s = settingsOf({ data: { site: 'https://example.com', voice: { banned_phrases: ['game changer'] }, text_posts: { threads: { enabled: true } } } });
const long = 'Last spring I cut every flat by 18 percent for three weekends. '.repeat(20).trim();
const card = (id, kind, extra = {}) => ({ id, kind, caption: 'Our busiest May made the least money of the year, and the lot was full every weekend.', source: { label: 'Podcast episode 12' }, voice: 'transcript', ...extra });

test('checks: the rules each channel lives by', () => {
  assert.deepEqual(checkCards([card('a', 'li-text', { caption: long })], s), []);
  const p = (c) => checkCards([c], s).join('\n');
  assert.match(p(card('b', 'li-text')), /under 1000 loses reach/);
  assert.match(p(card('c', 'li-text', { caption: `Why do discounts fail?\n${long}` })), /opens on a question/);
  assert.match(p(card('d', 'x-text', { caption: 'x'.repeat(281) })), /281 characters/);
  assert.match(p(card('e', 'x-text', { caption: 'Margins fell — fast.' })), /long dash/);
  assert.match(p(card('f', 'x-text', { caption: 'Margins fell. #retail' })), /hashtag/);
  assert.match(p(card('g', 'x-text', { caption: 'Reply below if you want the sheet.' })), /bait/);
  assert.match(p(card('h', 'x-text', { caption: 'A real game changer.' })), /never says/);
  assert.match(p(card('i', 'x-text', { source: null })), /no source/);
  assert.match(p(card('j', 'x-text', { voice: 'guess' })), /voice must be/);
  assert.match(p(card('k', 'x-text', { caption: 'Read it: https://example.com/pricing' })), /not a tracked link/);
  assert.deepEqual(checkCards([card('k2', 'x-text', { caption: 'Read it: https://example.com/go/pricing?src=x&post=k2' })], s), []);
  assert.match(p(card('l', 'x-thread', { thread: ['only one'] })), /at least two parts/);
  assert.match(p(card('m', 'th-thread', { thread: ['one', 'y'.repeat(501)] })), /part 2 runs 501/);
  assert.match(p(card('n', 'x-quote')), /no quoteId/);
  assert.match(p(card('o', 'li-doc', { fullFile: 'deck.pdf', assets: ['1.png'] })), /1 pages/);
  assert.match(checkCards([card('q', 'th-text')], settingsOf(null)).join('\n'), /threads is switched off/);
  assert.equal(channelOf('th-image'), 'threads');
});

test('the calendar: LinkedIn one a day Monday to Thursday, X up to three a day, nothing before notBefore', () => {
  const clock = makeClock('America/Chicago');
  const now = clock.clockMs('2030-01-06', 9, 0);                                   // a Sunday
  const cards = [card('li1', 'li-text', { caption: long }), card('li2', 'li-text', { caption: long }),
    ...['x1', 'x2', 'x3', 'x4'].map((id) => card(id, 'x-text')), card('th1', 'th-text'),
    card('xl', 'x-link', { caption: 'The new video is out: how one May discount cost a garden center a quarter of its profit. https://youtu.be/abc', notBefore: '2030-01-08T15:00:00-06:00' })];
  const sel = { approved: cards.map((c) => ({ id: c.id })) };
  const { plan, held } = buildPlan(cards, sel, s, { now, clock, taken: {} });
  assert.deepEqual(held, []);
  const li = plan.filter((p) => p.channel === 'linkedin');
  assert.deepEqual(li.map((p) => p.when), ['2030-01-07T12:30:00-06:00', '2030-01-08T12:30:00-06:00']);
  const x = plan.filter((p) => p.channel === 'twitter' && p.kind === 'x-text');
  assert.deepEqual(x.map((p) => p.when), ['2030-01-07T07:00:00-06:00', '2030-01-07T10:00:00-06:00', '2030-01-07T13:00:00-06:00', '2030-01-08T07:00:00-06:00']);
  assert.equal(plan.find((p) => p.id === 'xl').when, '2030-01-08T15:10:00-06:00');   // ten minutes behind what it links to
  assert.equal(plan.find((p) => p.id === 'th1').when, '2030-01-07T09:00:00-06:00');
  guardPlan(plan, s, { exists: () => true });
  assert.equal(planHash(plan), planHash(JSON.parse(JSON.stringify(plan))));
  // a slot already taken in Buffer is skipped
  const busy = buildPlan(cards, sel, s, { now, clock, taken: { linkedin: ['2030-01-07T12:30:00-06:00'] } }).plan.filter((p) => p.channel === 'linkedin');
  assert.equal(busy[0].when, '2030-01-08T12:30:00-06:00');
  assert.throws(() => guardPlan([...plan, plan[0]], s, { exists: () => true }), /booked twice/);
});

test('payloads: a deck, a quote and a thread in the shapes Buffer takes', () => {
  const base = { when: '2030-01-07T12:30:00-06:00', text: 'Hello.', files: [], thread: null };
  const doc = payloadFor({ ...base, kind: 'li-doc', channel: 'linkedin', docTitle: 'The May math' }, { channelId: 'c1', urls: ['https://h/deck.pdf'], thumbUrl: 'https://h/p1.png' });
  assert.deepEqual(doc.assets, [{ document: { url: 'https://h/deck.pdf', title: 'The May math', thumbnailUrl: 'https://h/p1.png' } }]);
  assert.equal(doc.saveToDraft, false);
  const q = payloadFor({ ...base, kind: 'x-quote', channel: 'twitter', quoteId: '1234567890' }, { channelId: 'c2' });
  assert.deepEqual(q.metadata, { twitter: { retweet: { id: '1234567890', comment: 'Hello.' } } });
  const th = payloadFor({ ...base, kind: 'th-thread', channel: 'threads', text: 'one', thread: ['one', 'two'] }, { channelId: 'c3', mode: 'draft' });
  assert.equal(th.text, 'one');
  assert.deepEqual(th.metadata.threads.thread, [{ text: 'one' }, { text: 'two' }]);
  assert.equal(th.saveToDraft, true);
  assert.equal(DEFAULTS.linkedin.per_day, 1);
});

test('the command line: dry works with no keys, real refuses without the review stamp', () => {
  const gate = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-gate-'));
  fs.writeFileSync(path.join(gate, 'data.json'), JSON.stringify({ mode: 'creative', client: 'Example', dateline: 'Week 1', creatives: [card('li1', 'li-text', { caption: long }), card('x1', 'x-text')] }));
  let r = run(['check', gate, '--client', 'example']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  r = run(['dry', gate, '--client', 'example']);
  assert.notEqual(r.status, 0); assert.match(r.stderr, /no selections\.json/);
  fs.writeFileSync(path.join(gate, 'selections.json'), JSON.stringify({ approved: [{ id: 'li1' }, { id: 'x1' }] }));
  r = run(['dry', gate, '--client', 'example']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /dry run: 2 ok, 0 failed/);
  const dry = JSON.parse(fs.readFileSync(path.join(gate, 'text-results-dry.json'), 'utf8'));
  assert.ok(dry.results.every((x) => x.local && x.payload.mode === 'customScheduled'));
  r = run(['real', gate, '--client', 'example']);
  assert.notEqual(r.status, 0); assert.match(r.stderr, /not submitted from the review page|no stamp/);
  assert.ok(!fs.existsSync(path.join(gate, 'text-results-real.json')));
});
