import test from 'node:test';
import assert from 'node:assert/strict';
import { paidAt, problemsOf, assignFaces, emotionsOnOffer } from '../lib/thumb-rules.mjs';

const words = 'Groupon turned down $6 billion from Google. Ten years later it was worth less.'.split(' ').map((w, i) => ({ word: w, start: i * 0.4 }));
words.push({ word: 'Later', start: 50 }, { word: 'in', start: 50.3 }, { word: 'the', start: 50.6 }, { word: 'video', start: 51 });
const ok = { lines: [[['SAID', 'white'], ['NO', 'white'], ['TO', 'white']], [['$6', 'gold'], ['BILLION', 'gold']]], emotion: 'doubt', scene: 'A briefcase full of cash on a dark boardroom table under one spotlight.', glow: 'gold', logo: 'groupon', payoff: 'Groupon turned down $6 billion from Google', why: 'x' };
const ctx = { title: 'Sell or hold your business? Three questions decide it', words, emotions: ['doubt', 'grin'], logos: ['groupon'] };
const three = (o) => [{ ...ok, ...o }, { ...ok, scene: 'A bank vault door cracked open with gold light spilling out of it.' }, { ...ok, scene: 'Hundred dollar bills burning in a tall orange fire at night.' }];

test('the payoff must be said, word for word, in the intro', () => {
  assert.equal(paidAt('turned down $6 billion from Google', words), 0.4);
  assert.equal(paidAt('later in the video', words), null);          // said, but after the intro
  assert.equal(paidAt('turned down seven billion', words), null);
  assert.deepEqual(problemsOf(three({}), ctx), []);
  assert.match(problemsOf(three({ payoff: 'he never says this at all' }), ctx).join('|'), /not something the speaker says/);
});

test('ideas: word count, gold, people in the scene, repeating the title, unknown face or logo', () => {
  const p = (o) => problemsOf(three(o), ctx).join('|');
  assert.match(p({ lines: [[['ONE', 'white']]] }), /2 to 5/);
  assert.match(p({ lines: [[['SELL', 'white'], ['NOW', 'white']]] }), /in gold/);
  assert.match(p({ scene: 'A man in a suit holding a briefcase full of cash at night.' }), /no people/);
  assert.match(p({ lines: [[['SELL', 'white'], ['BUSINESS', 'gold']], [['THREE', 'white'], ['QUESTIONS', 'white']]] }), /repeats the title/);
  assert.match(p({ emotion: 'shock' }), /emotion must be/);
  assert.match(p({ logo: 'enron' }), /not on file/);
  assert.match(p({ lines: [[['WELL-KNOWN', 'gold'], ['NO', 'white']]] }), /hyphens/);
});

test('faces: one per idea, never the same moment twice, weak emotions are not offered', () => {
  const picks = { doubt: [{ t: 131, score: 0.5 }, { t: 446, score: 0.4 }], grin: [{ t: 130, score: 0.8 }, { t: 517, score: 0.7 }], shock: [{ t: 471, score: 0.0 }] };
  assert.deepEqual(assignFaces([{ emotion: 'doubt' }, { emotion: 'grin' }, { emotion: 'doubt' }], picks).map((f) => f.t), [131, 517, 446]);
  assert.deepEqual(emotionsOnOffer(picks), ['doubt', 'grin']);
});

test('the look a video keeps rotates and never repeats the last one', async () => {
  const { nextKeepStyle, KEEP_STYLES } = await import('../lib/thumb-rules.mjs');
  assert.equal(nextKeepStyle([]), 'board');
  assert.equal(nextKeepStyle(['board']), 'list');
  assert.equal(nextKeepStyle(['list', 'board']), 'proof');
  const seen = [];
  for (let i = 0; i < 9; i++) { const s = nextKeepStyle(seen); assert.notEqual(s, seen[0]); seen.unshift(s); }
  assert.deepEqual(new Set(seen.slice(0, 3)), new Set(KEEP_STYLES));
});

test('the planner prompts carry the brand: speaker, what wins, no dash rule only when the brand has it', async () => {
  const { buildPrompt, buildLessonPrompt } = await import('../lib/thumb-rules.mjs');
  const { thumbSettings } = await import('../lib/settings.mjs');
  const st = thumbSettings({ name: 'Alex Sample', voice: { house_rules: ['No hyphens or dashes used as punctuation.'] }, thumbnails: { what_wins: 'a big number wins here' } });
  const p = buildPrompt({ ...ctx, description: 'x', chapters: [] }, st);
  assert.match(p, /by Alex Sample/);
  assert.match(p, /a big number wins here/);
  assert.match(p, /no hyphens or dashes/);
  const loose = buildLessonPrompt({ ...ctx, description: 'x', chapters: [], transcript: 'x' }, thumbSettings({ long_form: { no_dashes: false } }));
  assert.doesNotMatch(loose, /no hyphens or dashes/);
  assert.match(problemsOf(three({ lines: [[['WELL-KNOWN', 'gold'], ['NO', 'white']]] }), { ...ctx, noDashes: false }).join('|') || 'none', /none/);
});
