// The second layer's rules and timing: node --test test/overlay-rules.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkOverlays, buildOverlayPrompt } from '../lib/overlay-rules.mjs';
import { overlaysFor } from '../lib/overlays.mjs';

// a 200 word talk, one word every 0.4 s, a stop every 10 words
const words = Array.from({ length: 200 }, (_, gi) => ({ gi, word: gi % 10 === 9 ? `w${gi}.` : `w${gi}`, start: gi * 0.4, end: gi * 0.4 + 0.3 }));

test('a good draft passes; crowding, slides and bad marks do not', () => {
  const ok = checkOverlays({ items: [
    { kind: 'hook', at: 0, until: 39 },
    { kind: 'define', at: 80, term: 'Holdback', text: 'Part of your price kept back at closing.' },
    { kind: 'line', at: 140, text: 'A business worth selling is worth owning.', mark: 'worth owning.' },
  ] }, { words, slides: [] });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.items.length, 3);
  const bad = checkOverlays({ items: [
    { kind: 'hook', at: 0, until: 39 },
    { kind: 'define', at: 45, term: 'Holdback', text: 'Too close to the hook.' },
    { kind: 'define', at: 100, term: 'On a slide', text: 'Sits on a slide.' },
    { kind: 'line', at: 130, text: 'A line.', mark: 'not in it' },
    { kind: 'define', at: 190, term: 'Late', text: 'In the last 20 s.' },
  ] }, { words, slides: [{ gi: 101 }] });
  assert.equal(bad.items.length, 1);
  assert.equal(bad.errors.length, 4);
  assert.match(checkOverlays({ items: [] }, { words, slides: [] }).errors.join(), /hook is missing/);
});

test('the prompt carries word numbers and the slides', () => {
  const p = buildOverlayPrompt({ words, slides: [{ gi: 101, text: 'THE SELL WINDOW | Three questions' }], title: 'T' });
  assert.match(p, /0:w0 1:w1/);
  assert.match(p, /- word 101: THE SELL WINDOW/);
});

test('overlaysFor turns word numbers into seconds and gives the hook its words', () => {
  const [h, d] = overlaysFor([{ kind: 'hook', at: 0, until: 4 }, { kind: 'define', at: 10, hold: 2, term: 'x', text: 'y' }], words, 80);
  assert.equal(h.t0, 0); assert.equal(h.t1, 1.6);
  assert.deepEqual(h.words.map((w) => w.w), ['w0', 'w1', 'w2', 'w3', 'w4']);
  assert.equal(d.t0, 4); assert.equal(d.t1, 6);
});

test('a map that only repeats a slide nearby is refused', () => {
  const slides = [{ gi: 60, text: 'THE SELL WINDOW | Three questions | Can a rival copy you within a year? | Is a funded rival running your model? | Is your growth bought?' }];
  const map = (rows) => ({ items: [{ kind: 'hook', at: 0, until: 39 }, { kind: 'map', at: 70, heading: 'The sell window', rows }] });
  const dup = checkOverlays(map([{ label: 'Q1', title: 'Can a rival copy you?' }, { label: 'Q2', title: 'Is your growth bought?' }]), { words, slides });
  assert.match(dup.errors.join(), /repeats one of the speaker's slides/);
  const fresh = checkOverlays(map([{ label: 'TEST 1', title: 'The toll booth test' }, { label: 'TEST 2', title: 'The nest test' }]), { words, slides });
  assert.deepEqual(fresh.errors, []);
  assert.match(checkOverlays(map([{ label: 'QUESTION 1', title: 'The toll booth test' }, { label: 'Q2', title: 'x' }]), { words, slides: [] }).errors.join(), /map label/);
});
