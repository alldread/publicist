// The YouTube formula (lib/pace.mjs): node --test modules/long-form/tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { slideHold, jumpCuts, planFraming, spaceFullScreen, paceReport } from '../lib/pace.mjs';

// two minutes of talk, a word every 0.35 s, a sentence end every 12 words, a jump cut every 20 words
const words = Array.from({ length: 340 }, (_, i) => {
  const start = +(i * 0.35).toFixed(3);
  const src = +(start + Math.floor(i / 20) * 0.8).toFixed(3);
  return { word: i % 12 === 11 ? 'end.' : 'word', start, end: +(start + 0.3).toFixed(3), src, file: 'a.mp4', gi: i };
});
const duration = 119;

test('slide holds follow the kind', () => {
  assert.equal(slideHold({ kind: 'number', need: 9 }), 4);
  assert.equal(slideHold({ kind: 'list', need: 11 }), 7);
  assert.equal(slideHold({ kind: 'list', need: 2 }), 3.5);
  assert.equal(slideHold({ kind: 'card', need: 11 }), 3.5);
  assert.equal(slideHold({ kind: 'math', need: 11 }), 8);
  assert.equal(slideHold({ kind: 'line', need: 9, words: 6 }), 2.5);   // a short line reads in 2.5 s
});

test('jump cuts are found where the source skips', () => {
  const j = jumpCuts(words);
  assert.equal(j.length, 16);
  assert.equal(j[0], words[20].start);
});

test('plain stretches change framing every few seconds, never over a card', () => {
  const beats = [{ layout: 'center', t0: 0, t1: 50, items: [] }, { layout: 'out', t0: 50, t1: 55, items: [{ kind: 'slide' }] }, { layout: 'center', t0: 55, t1: duration, items: [] }];
  const { punches } = planFraming({ words, beats, duration });
  assert.ok(punches.length >= 8, `${punches.length} punches`);
  for (const p of punches) {
    assert.ok(p.z >= 1.1 && p.z <= 1.5);
    assert.ok(!(p.t0 < 55 && p.t1 > 50), 'a punch over the slide');
    assert.ok(p.t0 >= 2.4, 'a punch inside the intro');
  }
  for (let i = 1; i < punches.length; i++) assert.ok(punches[i].t0 >= punches[i - 1].t1);
  const r = paceReport({ beats, punches, words, duration, intro: true });
  assert.ok(r.longestStill <= 7.5, `still ${r.longestStill}`);
  assert.ok(r.eventsPerMin >= 8, `${r.eventsPerMin} a minute`);
});

test('two slides get 4 s of face between them', () => {
  const ev = [{ kind: 'slide', t: 10, need: 7 }, { kind: 'slide', t: 19, need: 5 }];
  spaceFullScreen(ev);
  assert.equal(ev[0].need, 5);
});
