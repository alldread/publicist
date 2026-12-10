// Plan validation: node --test modules/long-form/tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { longFormSettings } from '../lib/settings.mjs';
import { kitIcons, hookProblems, formatTranscript, parseAnswer, checkPlan, applySpell, buildPrompt, SHORT_MIN } from '../lib/plan-rules.mjs';

// a made up talk: 90 words, one every 0.4 s, sentences of 10 words, one file
const SENT = ['there', 'is', 'a', 'business', 'store', 'you', 'can', 'go', 'shopping', 'today.'];
const words = Array.from({ length: 90 }, (_, i) => ({ word: SENT[i % 10], start: +(i * 0.4).toFixed(2), end: +(i * 0.4 + 0.35).toFixed(2), file: 'cam.mp4' }));
const icons = kitIcons();
// the brand fixture: Example Garden Co never keeps a story about a lawsuit, and writes no dashes
const settings = longFormSettings({ name: 'Alex Sample', brand_name: 'Example Garden Co', long_form: { avoid_topics: ['lawsuit', 'court case'], no_dashes: true } });
const project = { shorts: 1, look: 'studio', settings };
const good = () => ({
  long: { keep: [{ from: 0, to: 89 }], chapters: [{ at: 0, title: 'The business store' }], title: 'There is a business store', description: 'You can go shopping for a business today.', cards: [{ kind: 'icon', at: 4, icon: 'store', label: 'Store' }] },
  shorts: [{ hook: 'There is a *business store*', beat: 'buying is shopping', landing: 'you can go shopping today', keep: [{ from: 0, to: 59 }], score: { c: 5, u: 4, e: 4, conf: 80 }, cards: [{ kind: 'title', from: 0, to: 4 }, { kind: 'icon', at: 14, icon: 'cart', label: 'Shop' }] }],
});

test('the kit icon list comes from icons.ts', () => {
  assert.ok(icons.length >= 30);
  for (const n of ['store', 'bank', 'key', 'receipt']) assert.ok(icons.includes(n), n);
  assert.ok(!icons.includes('ICONS'));
});

test('a good plan passes and does the cut math', () => {
  const r = checkPlan(good(), { words, project, icons });
  assert.deepEqual(r.errors, []);
  assert.ok(r.shorts[0].cut.duration >= SHORT_MIN && r.shorts[0].cut.duration <= 32, `duration ${r.shorts[0].cut.duration}`);
  assert.equal(r.long.chapters[0].t, 0);
});

test('a short that is too short, under the gates, with a made up icon, is refused', () => {
  const a = good();
  a.shorts[0].keep = [{ from: 0, to: 9 }];
  a.shorts[0].score = { c: 3, u: 4, e: 4, conf: 60 };
  a.shorts[0].cards.push({ kind: 'icon', at: 3, icon: 'rocketship', label: 'Go' });
  const r = checkPlan(a, { words, project, icons });
  const all = r.errors.join(' | ');
  assert.match(all, /after the tight cut/);
  assert.match(all, /score c is 3/);
  assert.match(all, /confidence 60/);
  assert.match(all, /rocketship/);
});

test('wrong number of shorts, a range off the end, a range across files', () => {
  const a = good();
  a.shorts.push({ ...a.shorts[0], keep: [{ from: 80, to: 120 }] });
  const w2 = words.map((w, i) => (i >= 50 ? { ...w, file: 'other.mp4' } : w));
  const r = checkPlan(a, { words: w2, project, icons });
  const all = r.errors.join(' | ');
  assert.match(all, /asked for 1, got 2/);
  assert.match(all, /outside the transcript/);
  assert.match(all, /crosses from one file into another/);
});

test('the long video never reorders, never keeps an avoided topic, has no dashes', () => {
  const a = good();
  a.long.keep = [{ from: 40, to: 60 }, { from: 10, to: 20 }];
  a.long.title = 'A well-known store';
  const w2 = words.map((w, i) => (i === 45 ? { ...w, word: 'lawsuit' } : w));
  const r = checkPlan(a, { words: w2, project, icons });
  const all = r.errors.join(' | ');
  assert.match(all, /no reordering/);
  assert.match(all, /never keeps \(lawsuit, court case\)/);
  assert.match(all, /no hyphens or dashes/);
});

test('hooks: the speaker\'s own words, stars closed, letterbox at most 6 words', () => {
  assert.deepEqual(hookProblems('There is a *business store*', 'there is a business store', 'studio'), []);
  assert.ok(hookProblems('There is a *business store', 'there is a business store', 'studio').some((e) => /unclosed/.test(e)));
  assert.ok(hookProblems('Unlock passive income secrets now', 'there is a business store', 'studio').some((e) => /own words/.test(e)));
  assert.ok(hookProblems('there is a business store you can go', 'there is a business store you can go', 'letterbox').some((e) => /allows 6/.test(e)));
});

test('the transcript carries word indexes the planner can quote', () => {
  const t = formatTranscript(words.slice(0, 20));
  assert.match(t, /## file: cam\.mp4/);
  assert.match(t, /\[0\] there/);
  assert.match(t, /\[6\] can/);
  assert.match(t, /\[\.\.9\]/);
});

test('parseAnswer reads JSON out of chatter', () => {
  assert.deepEqual(parseAnswer('Here you go:\n{"a": 1}\nThanks'), { a: 1 });
  assert.throws(() => parseAnswer('no json here'));
});

test('applySpell joins a split brand name into one caption word', () => {
  const cw = [{ word: 'go', start: 0, end: 0.2, gi: 10 }, { word: 'biz,', start: 0.2, end: 0.4, gi: 11 }, { word: 'buy,', start: 0.4, end: 0.6, gi: 12 }, { word: 'sell,', start: 0.6, end: 0.8, gi: 13 }, { word: 'now', start: 0.9, end: 1, gi: 14 }];
  const out = applySpell(cw, [{ from: 11, to: 13, text: 'ExampleMart' }]);
  assert.deepEqual(out.map((w) => w.word), ['go', 'ExampleMart,', 'now']);
  assert.equal(out[1].end, 0.8);
});

test('the prompt names the rules and, on a redo, the note', () => {
  const p = buildPrompt({ project: { shorts: 2, look: 'letterbox', settings }, words: words.slice(0, 10), marks: {}, icons, prevPlan: { long: {} }, notes: { short2: 'start on the store line' } });
  assert.match(p, /exactly 2 entries/);
  assert.match(p, /6 words or fewer/);
  assert.match(p, /lawsuit, court case/);
  assert.match(p, /Alex Sample/);
  assert.match(p, /short2: start on the store line/);
});
