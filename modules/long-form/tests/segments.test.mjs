// The cut math: node --test modules/long-form/tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { tightenWindow, snapFrames, cutFromWindows, sourceToOut, rangeFromWords, assignCameras, chunkFrames, fillersInside, RULE } from '../lib/segments.mjs';

const W = (list) => list.map(([word, start, end]) => ({ word, start, end }));

test('a pause over 0.30 s is cut to lead 0.08 plus tail 0.12', () => {
  const words = W([['one', 1.0, 1.4], ['two', 1.4, 1.8], ['three', 3.0, 3.5], ['four', 3.5, 4.0]]);
  const segs = tightenWindow(0.9, 4.2, words);
  assert.equal(segs.length, 2);
  assert.equal(segs[0].b, +(1.8 + RULE.TAIL).toFixed(3));
  assert.equal(segs[1].a, +(3.0 - RULE.LEAD).toFixed(3));
  assert.equal(segs[1].b, +(4.0 + RULE.TAILEND).toFixed(3));
});

test('short gaps stay inside one segment', () => {
  const segs = tightenWindow(0, 3, W([['a', 0.1, 0.5], ['b', 0.7, 1.2], ['c', 1.4, 2.0]]));
  assert.equal(segs.length, 1);
});

test('an um the aligner found is cut, and the piece after it never merges back', () => {
  const words = W([['so', 0, 0.3], ['the', 0.3, 0.5], ['deal', 0.95, 1.3], ['closed', 1.3, 1.7]]);
  const segs = tightenWindow(0, 2, words, [{ start: 0.52, end: 0.9 }]);
  assert.equal(segs.length, 2);
  assert.ok(segs[0].b <= 0.52 + 1e-9);
  assert.ok(segs[1].a >= 0.9 - 1e-9);
  assert.equal(segs[1].filler, true);
});

test('"you know" and a doubled small word are cut as text', () => {
  const words = W([['it', 0, 0.2], ['was', 0.2, 0.4], ['you', 0.4, 0.55], ['know', 0.55, 0.7], ['the', 0.7, 0.8], ['the', 0.8, 0.9], ['best', 0.9, 1.3]]);
  const segs = tightenWindow(0, 1.5, words);
  const kept = segs.flatMap((s) => s.words.map((w) => w.word));
  assert.deepEqual(kept, ['it', 'was', 'the', 'best']);
});

test('frames snap: every piece a whole number of frames, the output clock adds up', () => {
  const s = snapFrames([{ file: 'a', src0: 1, src1: 2.017 }, { file: 'a', src0: 5, src1: 5.5 }]);
  assert.equal(s[0].frames, 31); assert.equal(s[1].frames, 15);
  assert.equal(s[1].out0, +(31 / 30).toFixed(4));
  assert.equal(s[1].out1, +(46 / 30).toFixed(4));
});

test('cutFromWindows: playback order, clip time words, a break after a jump', () => {
  const words = { a: W([['first', 10, 10.5], ['line', 10.5, 11], ['hook', 2, 2.4], ['here', 2.4, 2.9]]) };
  words.a.forEach((w, i) => { w.gi = i; });
  const c = cutFromWindows([{ file: 'a', src0: 2, src1: 2.9 }, { file: 'a', src0: 10, src1: 11 }], words);
  assert.deepEqual(c.words.map((w) => w.word), ['hook', 'here', 'first', 'line']);
  assert.equal(c.words[2].br, true);
  assert.ok(Math.abs(c.words[2].start - c.segments[1].out0 - (10 - c.segments[1].src0)) < 0.002);
  assert.equal(c.words[0].gi, 2);
  assert.ok(Math.abs(c.duration - c.segments.reduce((s, g) => s + g.frames, 0) / 30) < 1e-6);
});

test('sourceToOut: inside a piece, before a piece, after everything', () => {
  const segs = snapFrames([{ file: 'a', src0: 5, src1: 6 }, { file: 'a', src0: 9, src1: 10 }]);
  assert.equal(sourceToOut(segs, 'a', 5.5), 0.5);
  assert.equal(sourceToOut(segs, 'a', 7), segs[1].out0);
  assert.equal(sourceToOut(segs, 'a', 11), null);
  assert.equal(sourceToOut(segs, 'b', 5.5), null);
});

test('rangeFromWords refuses a range off the transcript', () => {
  const words = W([['a', 0, 1], ['b', 1, 2]]);
  assert.deepEqual(rangeFromWords(words, 0, 1), { src0: 0, src1: 2 });
  assert.throws(() => rangeFromWords(words, 1, 5));
});

test('assignCameras switches at real cuts, holds each angle 4 s', () => {
  const segs = snapFrames([{ file: 'A', src0: 0, src1: 5 }, { file: 'A', src0: 5.1, src1: 6 }, { file: 'A', src0: 20, src1: 22 }, { file: 'A', src0: 40, src1: 45 }, { file: 'A', src0: 60, src1: 66 }]);
  const cams = assignCameras(segs, ['A', 'B']);
  assert.deepEqual(cams.map((g) => g.cam), ['A', 'A', 'B', 'B', 'A']);
  assert.deepEqual(assignCameras(segs, ['A']).map((g) => g.cam), ['A', 'A', 'A', 'A', 'A']);
});

test('chunkFrames: a short last sliver joins the chunk before', () => {
  assert.deepEqual(chunkFrames(1000, 900), [[0, 1000]]);
  assert.deepEqual(chunkFrames(2000, 900), [[0, 900], [900, 2000]]);
  assert.deepEqual(chunkFrames(2400, 900), [[0, 900], [900, 1800], [1800, 2400]]);
  assert.deepEqual(chunkFrames(600, 900), [[0, 600]]);
  assert.deepEqual(chunkFrames(1800, 900), [[0, 900], [900, 1800]]);
});

test('fillersInside counts only ums left in kept pieces', () => {
  const segs = [{ file: 'a', src0: 0, src1: 2 }, { file: 'a', src0: 5, src1: 6 }];
  assert.equal(fillersInside(segs, 'a', [{ start: 1, end: 1.2 }, { start: 3, end: 3.3 }]).length, 1);
});
