// Beats from kit cards, checked by the studio's own validatePlan: node --test modules/long-form/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBeats, titleBreaks, titleSize, clipIndex, readSecondsOf, LOOK_STAGE } from '../lib/beats.mjs';
import { planCore } from '../lib/studio.mjs';

// the studio's own plan checks (modules/studio); the tests that need them skip when the studio is not installed
const core = (await planCore()) || {};
const { normalizePlan, validatePlan, readSeconds } = core;
const NO_STUDIO = !validatePlan;
const TEXT = 'everybody here can buy a business tomorrow. go to ExampleMart and find one for sale get an SBA loan and you have got a business. there is a business store you can go to the business store and take one off the shelf and you own a business'.split(' ');
const clip = TEXT.map((word, i) => ({ word, start: +(i * 0.32).toFixed(3), end: +(i * 0.32 + 0.28).toFixed(3), gi: 100 + i, ...(i === 26 ? { br: true } : {}) }));
const dur = +(clip[clip.length - 1].end + 0.18).toFixed(3);
const check = (beats, look) => validatePlan(normalizePlan({ slug: 't', base: 'b.mp4', matte: 'm.webm', duration: dur, look: 'stage', hook: { text: '' }, words: clip, stage: { ...LOOK_STAGE[look], plate: 'p.png' }, beats: beats.map(({ card, ...b }) => b) }));
const cards = [
  { kind: 'type', at: 109, text: 'bizbuysell.com' },
  { kind: 'icon', at: 117, icon: 'bank', label: 'SBA loan' },
  { kind: 'title', from: 126, to: 130 },
  { kind: 'grid', at: 140, icons: ['store', 'truck', 'box', 'chart'], lit: 2 },
  { kind: 'icon', at: 146, icon: 'key', label: 'yours', gold: true },
];

for (const look of ['studio', 'paper', 'ink', 'split']) {
  test(`${look}: beats touch from 0 to the end and pass validatePlan`, { skip: NO_STUDIO && 'the studio module is not installed' }, () => {
    const { beats } = buildBeats(cards, clip, dur, { style: LOOK_STAGE[look].style });
    assert.equal(beats[0].t0, 0);
    assert.equal(beats[beats.length - 1].t1, dur);
    for (let i = 1; i < beats.length; i++) assert.ok(Math.abs(beats[i].t0 - beats[i - 1].t1) < 1e-6);
    assert.deepEqual(check(beats, look), []);
  });
}

test('the set look opens on the first line as a title on the set dropped back (the trial plan)', () => {
  const { beats } = buildBeats(cards, clip, dur, { style: 'set' });
  assert.equal(beats[0].layout, 'back');
  assert.equal(beats[0].items[0].kind, 'title');
  assert.equal(beats[0].items[0].from, 0);
});

test('a title stays up long enough to read; a card that cannot fit before the next is dropped', { skip: NO_STUDIO && 'the studio module is not installed' }, () => {
  const crowded = [{ kind: 'title', from: 100, to: 106 }, { kind: 'icon', at: 101, icon: 'store', label: 'x' }];
  const { beats, dropped } = buildBeats(crowded, clip, dur, { style: 'set', openTitle: false });
  const t = beats.find((b) => b.items[0]?.kind === 'title');
  assert.ok(t.t1 - t.t0 >= readSeconds(TEXT.slice(0, 7).join(' ')) - 0.05);
  assert.deepEqual(dropped, ['icon']);
});

test('nothing sits still more than 6 s', () => {
  const { beats } = buildBeats([], clip, dur, { style: 'set', openTitle: false });
  assert.ok(beats.every((b) => b.t1 - b.t0 <= 6));
  assert.deepEqual(check(beats, 'studio'), []);
});

test('a title never runs across a jump cut', () => {
  const { beats } = buildBeats([{ kind: 'title', from: 122, to: 128 }], clip, dur, { style: 'set', openTitle: false });
  const t = beats.find((b) => b.items[0]?.kind === 'title').items[0];
  assert.equal(t.to, 25);
});

test('a cold open: cards find their word in a reordered clip', () => {
  const re = [...clip.slice(20), ...clip.slice(0, 20)];
  let t = 0; const rc = re.map((w) => { const d = w.end - w.start; const o = { ...w, start: +t.toFixed(3), end: +(t + d).toFixed(3) }; t += 0.32; return o; });
  assert.equal(clipIndex(rc, 109), rc.findIndex((w) => w.gi === 109));
  assert.equal(clipIndex(rc, 125), rc.findIndex((w) => w.gi === 125));
  assert.ok(clipIndex(rc, 109) > 0, 'not the first word of the clip');
});

test('title line breaks and sizes', { skip: NO_STUDIO && 'the studio module is not installed' }, () => {
  assert.deepEqual(titleBreaks(0, 6), [2, 5]);
  assert.deepEqual(titleBreaks(4, 5), []);
  assert.equal(titleSize(2), 140); assert.equal(titleSize(7), 104);
  assert.equal(readSecondsOf(7), readSeconds('a b c d e f g'));
});
