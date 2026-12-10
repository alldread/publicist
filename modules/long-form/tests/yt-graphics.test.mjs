// node --test yt-graphics.test.mjs: the cue parser, timing and pacing check behind yt-graphics.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCue, planScenes, planScript, checkPlan, cueSheet, WPS } from '../animatic/yt-graphics-core.mjs';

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
  assert.equal(c.t0, +(12 / WPS).toFixed(2));            // "three" is the 13th spoken word
  assert.equal(c.items[0].at, +((15 - 12) / WPS).toFixed(2));
  assert.equal(c.placement, 'beside');                   // two short items sit beside the speaker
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
