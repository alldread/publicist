// The kit graphics and the camera: node --test modules/long-form/tests/yt-kit-map.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { toKit, planCamera, iconFor } from '../animatic/yt-kit-map.mjs';
import { STUDIO } from '../lib/studio.mjs';

// the studio's palette check and looks (modules/studio); that test skips when the studio is not installed
const studioFile = (f) => path.join(STUDIO, 'src', ...f.split('/'));
const HAS_STUDIO = fs.existsSync(studioFile('plan-core.js')) && fs.existsSync(studioFile('youtube/kit/looks.js'));
const { lintPalette } = HAS_STUDIO ? await import(pathToFileURL(studioFile('plan-core.js')).href) : {};
const { lookColors } = HAS_STUDIO ? await import(pathToFileURL(studioFile('youtube/kit/looks.js')).href) : {};

test('list items get an icon from what they say', () => {
  assert.equal(iconFor('Seller financing'), 'bank');
  assert.equal(iconFor('Staff 16.4 years'), 'people');
  assert.equal(iconFor('Something else'), 'check');
});

test('the thumbnail wall keeps its variant and local media and blocks camera punches', () => {
  const [wall] = toKit([{ id: 'G01', kind: 'wall', variant: 'avalanche', count: 349, placement: 'full', t0: 15, duration: 2.5 }]);
  assert.equal(wall.kind, 'wall');
  assert.equal(wall.placement, 'full');
  assert.equal(wall.duration, 2.5);
  assert.equal(wall.sfx, false);
  assert.deepEqual(wall.data, { variant: 'avalanche', count: 349, thumbDir: 'assets/wall-thumbs' });
  const heard = Array.from({ length: 50 }, (_, i) => ({ word: 'w', start: i, end: i + 0.5 }));
  const camera = planCamera([wall], heard, 50);
  assert.ok(camera.zoom.every((k) => k.t < 14.4 || k.t > 17.8));
  assert.deepEqual(camera.shift, []);
});

test('looks: glass only for the lower third, everything else alternates by chapter, swish only on the swoosh', () => {
  const cues = [
    { id: 'G01', kind: 'number', placement: 'beside', t0: 1, duration: 3, value: '$2M', label: 'price' },
    { id: 'G02', kind: 'keyline', placement: 'full', t0: 5, duration: 2, text: 'x' },
    { id: 'G03', kind: 'map', placement: 'full', t0: 8, duration: 2, active: 1, tiles: ['a', 'b'] },
    { id: 'G04', kind: 'keyline', placement: 'full', t0: 11, duration: 2, text: 'y' },
    { id: 'G05', kind: 'map', placement: 'full', t0: 14, duration: 2, active: 2, tiles: ['a', 'b'] },
    { id: 'G06', kind: 'lowerthird', placement: 'lower', t0: 17, duration: 4, name: 'R', line: 'l' },
    { id: 'G07', kind: 'proof', placement: 'full', t0: 22, duration: 4, src: 'p.png' },
  ];
  const k = toKit(cues);
  const look = Object.fromEntries(k.map((c) => [c.id, c.look]));
  assert.deepEqual(look, { G01: 'night', G02: 'night', G03: 'paper', G04: 'paper', G05: 'night', G06: 'glass', G07: 'night' });
  assert.deepEqual(k.filter((c) => c.sfx).map((c) => c.id), []);          // the screenshot file is missing, so it falls back to a photo card (no swish)
  assert.equal(k.find((c) => c.id === 'G07').kind, 'photo');
  assert.equal(k.find((c) => c.id === 'G03').data.title, 'a');
});

test('Layer N deal cards become one waterfall that builds a layer at a time', () => {
  const kit = { waterfall: { total: 100, steps: [{ label: 'a', value: 60 }, { label: 'b', value: 40 }] } };
  const k = toKit([{ id: 'G1', kind: 'deal', placement: 'beside', t0: 3, duration: 3, title: 'Layer 2, seller note', rows: [] }], { kit });
  assert.equal(k[0].kind, 'waterfall');
  assert.equal(k[0].placement, 'full');
  assert.equal(k[0].data.upto, 2);
});

test('the camera slides aside for a card and punches in only on the face', () => {
  const heard = [];
  for (let t = 0; t < 120; t += 0.5) heard.push({ word: 'w', start: t, end: t + (Math.round(t * 2) % 9 === 0 ? 0.1 : 0.45) });
  const kitCues = [{ id: 'a', placement: 'beside', t0: 20, duration: 4 }, { id: 'b', placement: 'full', t0: 50, duration: 30 }];
  const cam = planCamera(kitCues, heard, 120);
  assert.deepEqual(cam.shift.map((s) => s.v), [-420, 0]);
  for (let i = 0; i < cam.zoom.length; i += 2) {
    const a = cam.zoom[i].t, b = cam.zoom[i + 1].t;
    assert.ok(b - a >= 3.9 && b - a <= 7.6, `punch held ${b - a}`);
    assert.ok(!(a < 80 + 0.6 && b > 50 - 0.3), 'no punch under a full screen graphic');
    assert.ok(!(a < 24 + 0.6 && b > 20 - 0.3), 'no punch while a card is beside the speaker');
  }
  assert.ok(cam.zoom.length >= 2);
});

// the example brand rules out purple, violet and pink (brand.colors.never); the kit's own looks must pass that check
test('the kit looks carry none of the colours the example brand rules out', { skip: !HAS_STUDIO && 'the studio module is not installed' }, () => {
  const colors = Object.fromEntries(Object.entries(lookColors()).filter(([, v]) => String(v).startsWith('#')));
  assert.deepEqual(lintPalette(colors, ['purple', 'violet', 'pink']), []);
});

test('back to back beside cards keep the speaker aside the whole time', async () => {
  const { planCamera } = await import('../animatic/yt-kit-map.mjs');
  const cues = [{ t0: 541.5, duration: 3.6, placement: 'beside' }, { t0: 545.2, duration: 25.7, placement: 'beside' }];
  const { shift } = planCamera(cues, [], 900);
  assert.deepEqual(shift.map((k) => k.v), [shift[0].v, 0]);
  assert.ok(shift[0].v !== 0 && shift[0].t <= 541.5 && shift[1].t >= 570.8);
});
