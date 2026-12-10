import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { sceneSketch } from '../animatic/yt-animatic.mjs';
import { parseCue, planScenes, planScript, checkPlan, cueSheet, WPS, toKit, planCamera, iconFor } from '../animatic/lib.mjs';
import { STUDIO } from '../lib/core.mjs';

test('scene poses cycle in order at breaths, stop at room cuts, and restart on return', () => {
  const heard = Array.from({ length: 30 }, (_, i) => ({ word: 'w', start: i, end: i + 0.6 }));
  const scenes = { 1: { bg: 'room.png', poses: ['a.png', 'b.png'], pose: { x: 0.3, height: 0.92 } }, 2: { bg: 'ipad.png', poses: [] }, 3: { same: '1' }, 4: { same: '3' } };
  const base = sceneSketch([{ n: 1, t0: 0 }, { n: 2, t0: 13 }, { n: 4, t0: 17 }], scenes, heard, 31.5, '/video');
  assert.deepEqual(base.bgs, [{ src: '/video/room.png', t0: 0, t1: 13 }, { src: '/video/ipad.png', t0: 13, t1: 17 }, { src: '/video/room.png', t0: 17, t1: 31.5 }]);
  assert.deepEqual(base.poses.slice(0, 4).map((p) => [p.src, p.t0, p.t1]), [['/video/a.png', 0, 4], ['/video/b.png', 4, 8], ['/video/a.png', 8, 12], ['/video/b.png', 12, 13]]);
  assert.equal(base.poses[4].src, '/video/a.png');
  assert.equal(base.poses[4].t0, 17);
  assert.equal(base.poses.at(-1).t1, 31.5);
  assert.ok(base.poses.every((p) => p.t1 <= 13 || p.t0 >= 17));
  assert.ok(base.poses.every((p) => p.x === 0.3 && p.height === 0.92 && p.flip === false));
  assert.equal('bg' in base, false);
});

test('continuous speech still changes drawing after seven seconds, and silent scenes get a drawing', () => {
  const scenes = { 1: { bg: 'r.png', poses: ['a.png', 'b.png'] } };
  const heard = Array.from({ length: 30 }, (_, i) => ({ word: 'w', start: i * 0.5, end: (i + 1) * 0.5 }));
  const base = sceneSketch([{ n: 1, t0: 0 }], scenes, heard, 16.5, '/video');
  assert.deepEqual(base.poses.map((p) => [p.t0, p.t1]), [[0, 7], [7, 14], [14, 16.5]]);
  assert.equal(sceneSketch([{ n: 1, t0: 1 }], scenes, [], 4, '/video').poses[0].t0, 0);
});

test('bad scene references fail with useful errors', () => {
  const build = (scenes) => sceneSketch([{ n: 1, t0: 0 }], scenes, [], 1, '/video');
  assert.throws(() => build({ 1: { same: '2' }, 2: { same: '1' } }), /same cycle/);
  assert.throws(() => build({ 1: { same: '2' } }), /missing scene 2/);
  assert.throws(() => build({ 1: { bg: 'r.png' } }), /needs bg and poses/);
});

const script = (body) => `# T\n\n## HOOK / INTRO (read as written)\n${body}\n## SKELETON (riff this)\n- not spoken [EDITOR: G99 · keyline · ignored]\n`;

test('a cue splits into id, tool, placement, anchor and payload', () => {
  const c = parseCue('G07 · list beside · on "three ways" · Ways | Cash | Equity');
  assert.deepEqual(c, { id: 'G07', tool: 'list', placement: 'beside', anchor: 'three ways', parts: ['Ways', 'Cash', 'Equity'] });
  assert.throws(() => parseCue('G1 · slideshow · x'), /unknown tool/);
  assert.throws(() => parseCue('X1 · keyline · x'), /bad cue id/);
});

test('scene visits use spoken word indices in the same read window, including repeat visits', () => {
  const md = `[EDITOR: SCENE 99]\n${script(`[EDITOR: SCENE 1 · room]
**the speaker:** one two.
> not spoken
[SPEAKER: not spoken]
[EDITOR: G01 · keyline · not spoken]
## SECTION 1: A heading
[EDITOR: SCENE 2 · iPad]
three *four*.
[EDITOR: SCENE 1 · return]`)}\n[EDITOR: SCENE 98]`;
  assert.deepEqual(planScenes(md), [{ n: 1, at: 0 }, { n: 2, at: 2 }, { n: 1, at: 4 }]);
  assert.deepEqual(planScript(md).words, ['one', 'two', 'three', 'four']);
  assert.equal('scenes' in planScript(md), false);
  for (const stop of ['DESCRIPTION', 'Editor Notes']) assert.deepEqual(planScenes(`## HOOK\n[EDITOR: SCENE 3]\n## ${stop}\n[EDITOR: SCENE 4]`), [{ n: 3, at: 0 }]);
});

test('wall cues parse variants and counts, default to burst and stay full screen for 2.5 s', () => {
  assert.deepEqual(parseCue('G01 · wall · on "pay for itself" · burst | 349'), {
    id: 'G01', tool: 'wall', placement: null, anchor: 'pay for itself', parts: ['burst', '349'],
  });
  for (const variant of ['burst', 'mosaic', 'avalanche']) {
    const p = planScript(script(`[EDITOR: G01 · wall · on "pay for itself" · ${variant} | 349]\nIt will pay for itself.`));
    assert.deepEqual(p.errors, []);
    assert.equal(p.cues[0].w0, 2);
    assert.equal(p.cues[0].variant, variant);
    assert.equal(p.cues[0].count, 349);
    assert.equal(p.cues[0].duration, 2.5);
    assert.equal(p.cues[0].placement, 'full');
  }
  const p = planScript(script('It will pay for itself.\n[EDITOR: G01 · wall · on "pay for itself"]\nOkay.'));
  assert.deepEqual(p.errors, []);
  assert.equal(p.cues[0].w0, 2);
  assert.equal(p.cues[0].variant, 'burst');
  assert.equal(p.cues[0].count, 349);
  for (const cue of ['wall beside · burst | 3', 'wall · bad | 3', 'wall · burst | -1', 'wall · burst | 2.5']) {
    assert.ok(planScript(script(`[EDITOR: G01 · ${cue}]\nwords`)).errors.length);
  }
});

test('the anchor times the cue to its words, and items time to their own words', () => {
  const md = script(['one two three four five six seven eight nine ten.',
    '[EDITOR: G01 · list · on "three ways" · Ways | Cash ~"cash" | Equity ~"equity"]',
    'There are three ways. Take cash or take equity.'].join('\n'));
  const p = planScript(md);
  assert.deepEqual(p.errors, []);
  const c = p.cues[0];
  assert.equal(c.t0, +(12 / WPS).toFixed(2));
  assert.equal(c.items[0].at, +((15 - 12) / WPS).toFixed(2));
  assert.equal(c.placement, 'beside');
  assert.ok(c.duration > c.items[1].at);
});

test('a missing anchor is an error, and nothing after the skeleton heading is a cue', () => {
  const p = planScript(script('[EDITOR: G01 · keyline · on "not here" · A *line*]\nHello there.'));
  assert.equal(p.cues.length, 1);
  assert.match(p.errors[0], /anchor "not here" not found/);
});

test('full screen tools refuse a beside placement; deal rows need values', () => {
  const p = planScript(script('[EDITOR: G01 · math beside · a | b]\n[EDITOR: G02 · deal · Deal | Price]\nwords here.'));
  assert.ok(p.errors.some((e) => /full screen tool/.test(e)));
  assert.ok(p.errors.some((e) => /Label=Value/.test(e)));
});

test('the map keeps its tiles from the first map cue', () => {
  const p = planScript(script('[EDITOR: G01 · map · 1 | A | B | C]\nfirst.\n[EDITOR: G02 · map · 2]\nsecond.'));
  assert.deepEqual(p.cues[1].tiles, ['A', 'B', 'C']);
  assert.equal(p.cues[1].active, 2);
  assert.equal(p.cues[0].duration, 3.2);
  assert.equal(p.cues[1].duration, 2.6);
});

test('the pacing check flags back to back full screens and a thin first minute', () => {
  const md = script('[EDITOR: G01 · keyline · One]\nshort.\n[EDITOR: G02 · keyline · Two]\nshort.');
  const { problems, stats } = checkPlan(planScript(md), md);
  assert.ok(problems.some((x) => /under 4 s of the speaker/.test(x)));
  assert.ok(problems.some((x) => /first minute has 2/.test(x)));
  assert.equal(stats.cues, 2);
});

test('the cue sheet names a file per cue, mp4 for full screen and mov for see through', () => {
  const md = script('[EDITOR: G01 · keyline · One]\nhello.\n[EDITOR: G02 · number · $5M | the price]\nfive million.');
  const sheet = cueSheet(planScript(md), 'T');
  assert.match(sheet, /`G01-keyline\.mp4`/);
  assert.match(sheet, /`G02-number\.mov`/);
});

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
  assert.deepEqual(k.filter((c) => c.sfx).map((c) => c.id), []);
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

test('the kit looks carry none of the colours the example brand rules out', { skip: !HAS_STUDIO && 'the studio module is not installed' }, () => {
  const colors = Object.fromEntries(Object.entries(lookColors()).filter(([, v]) => String(v).startsWith('#')));
  assert.deepEqual(lintPalette(colors, ['purple', 'violet', 'pink']), []);
});

test('back to back beside cards keep the speaker aside the whole time', async () => {
  const { planCamera } = await import('../animatic/lib.mjs');
  const cues = [{ t0: 541.5, duration: 3.6, placement: 'beside' }, { t0: 545.2, duration: 25.7, placement: 'beside' }];
  const { shift } = planCamera(cues, [], 900);
  assert.deepEqual(shift.map((k) => k.v), [shift[0].v, 0]);
  assert.ok(shift[0].v !== 0 && shift[0].t <= 541.5 && shift[1].t >= 570.8);
});
