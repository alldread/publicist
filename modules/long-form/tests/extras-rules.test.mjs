// The extras step's pure parts: node --test modules/long-form/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { clock, chapterLines } from '../lib/extras-rules.mjs';

test('clock', () => {
  assert.equal(clock(0), '0:00'); assert.equal(clock(75.9), '1:15'); assert.equal(clock(3725), '1:02:05');
});

test('chapters: first at 0:00, at least 10 s apart, three or none', () => {
  assert.deepEqual(chapterLines([{ t: 0.4, title: 'Intro' }, { t: 30, title: 'The store' }, { t: 35, title: 'Too close' }, { t: 90, title: 'Own it' }], 200), ['0:00 Intro', '0:30 The store', '1:30 Own it']);
  assert.deepEqual(chapterLines([{ t: 0, title: 'Only one' }], 20), []);
});

test('chapters: a last chapter inside the final 10 s is left out', () => {
  assert.deepEqual(chapterLines([{ t: 0, title: 'A' }, { t: 40, title: 'B' }, { t: 80, title: 'C' }, { t: 95, title: 'Too late' }], 100), ['0:00 A', '0:40 B', '1:20 C']);
});
