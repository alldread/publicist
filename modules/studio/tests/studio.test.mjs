// node --test reel-studio.test.mjs — the pure rules behind every render.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePlan, validatePlan, groupWords, endsSentence, hookParts, hookSaidEnd, parseFigure, formatFigure, layoutFor, slotFor, tipAt, renderableCues, behindSpans, headroom, clearBoxes, runTiming, coverOf, placeCard, lintPalette, chooseLineBreaks, camAt, camRel, roomRectAt, cameraUsable, faceLerp, headFollow, minWidthFor, textRectFor, hairTop } from '../src/plan-core.js';
import { COLORS, FONTS, FONT_FAMILIES, DEFAULT_COLORS, DEFAULT_FONTS, applyBrand, onBrand } from '../src/theme.js';

const words = [
  { word: ' The', start: 0.06, end: 0.12 }, { word: ' question', start: 0.18, end: 0.54 }, { word: ' is', start: 0.64, end: 0.72 },
  { word: ' can', start: 0.92, end: 1.02 }, { word: ' I', start: 1.12, end: 1.14 }, { word: ' really', start: 1.24, end: 1.46, br: true },
  { word: ' grow', start: 1.54, end: 1.66 }, { word: ' a', start: 2.5, end: 2.6 },
];

test('a caption group never bridges a cut or a long pause', () => {
  const g = groupWords(words, 3);
  assert.deepEqual(g.map((x) => x.words.length), [3, 2, 2, 1]);   // 3 words, then "can I", then "really buy" after the br, then "a" after the 0.84 s gap
  assert.equal(g[2].words[0].word.trim(), 'really');
  assert.equal(g[3].words[0].word.trim(), 'a');
});

test('a caption group ends with its sentence, never on the next sentence\'s first word (2026-12-08)', () => {
  const t = (s) => s.split(' ').map((w, i) => ({ word: ' ' + w, start: i * 0.3, end: i * 0.3 + 0.25 }));
  const g = groupWords(t('it was the first frost. And that was it. Inc. 500 is real? Yes, the U.S. market.'), 4);
  assert.deepEqual(g.map((x) => x.words.map((w) => w.word.trim()).join(' ')),
    ['it was the first', 'frost.', 'And that was it.', 'Inc. 500 is real?', 'Yes, the U.S. market.']);
  assert.equal(endsSentence(' frost."'), true);
  assert.equal(endsSentence(' Mr.'), false);
  assert.equal(endsSentence(' 500,'), false);
  assert.equal(endsSentence(' why?'), true);
});

test('the hook fades once he has said it: the end of the last matched word, or null when he did not say it', () => {
  const said = [{ word: ' The', start: 0.06, end: 0.12 }, { word: ' question', start: 0.18, end: 0.54 }, { word: ' is', start: 0.64, end: 0.72 }, { word: ' can', start: 0.92, end: 1.02 }, { word: ' I', start: 1.12, end: 1.14 }, { word: ' really', start: 1.24, end: 1.46 }, { word: ' grow', start: 1.54, end: 1.66 }, { word: ' a', start: 1.74, end: 1.76 }, { word: ' garden', start: 1.8, end: 2.18 }, { word: ' with', start: 2.38, end: 2.54 }, { word: ' no', start: 2.62, end: 2.7 }, { word: ' water', start: 2.8, end: 2.96 }, { word: ' all', start: 3.04, end: 3.12 }, { word: ' of', start: 3.16, end: 3.2 }, { word: ' August', start: 3.24, end: 3.46 }, { word: ' And', start: 3.48, end: 3.54 }];
  assert.equal(hookSaidEnd('Can I grow a garden with *no water all of August?*', said), 3.46);   // "really" is skipped, "August" ends the hook
  assert.equal(hookSaidEnd('$10 million to never work in this industry again? *Not enough.*', said), null);
  assert.equal(hookSaidEnd('', said), null);
});

test('the gold phrase is the starred part', () => {
  const p = hookParts('Can I grow a garden with *no water all of August?*');
  assert.equal(p.length, 2);
  assert.equal(p[0].gold, false);
  assert.equal(p[1].gold, true);
  assert.equal(p[1].words.join(' '), 'no water all of August?');
});

test('figures count up with their prefix and suffix kept', () => {
  const f = parseFigure('$300 million');
  assert.equal(formatFigure(f, 0), '$0 million');
  assert.equal(formatFigure(f, 300), '$300 million');
  const k = parseFigure('1,200 plants');
  assert.equal(formatFigure(k, 1200), '1,200 plants');
  const pct = parseFigure('12.5%');
  assert.equal(formatFigure(pct, 12.5), '12.5%');
  assert.equal(parseFigure('no number here'), null);
});

test('full frame layout matches the 2026-10-08 look (captions at 1294, hook ending at 1254)', () => {
  const p = normalizePlan({ slug: 's', base: 'b.mp4', duration: 10, look: 'fullframe', hook: { text: 'x' }, words: [] });
  const l = layoutFor(p);
  assert.equal(l.capTop, 1294);
  assert.equal(l.hookTop + l.hookH, 1254);
  assert.equal(l.hookMin, 76); assert.equal(l.hookMax, 136);
  const high = layoutFor(normalizePlan({ ...p, hook: { text: 'x', shift: 0 } }));
  assert.equal(high.capTop, 1130);   // shift 0 is honored (it used to be dropped as falsy)
});

test('coaching layout keeps the face zone and 58 px four word captions', () => {
  const p = normalizePlan({ slug: 's', base: 'b.mp4', duration: 10, look: 'coaching', hook: { text: 'x' }, words: [] });
  assert.equal(p.captions.size, 58); assert.equal(p.captions.perGroup, 4);
  const l = layoutFor(p);
  assert.equal(l.videoH, 1190); assert.equal(l.hookAlign, 'left');
});

test('validatePlan catches the things a render would silently get wrong', () => {
  const ok = normalizePlan({ slug: 's', base: 'b.mp4', duration: 10, look: 'fullframe', hook: { text: 'a *b*' }, words, cues: [{ kind: 'number', t0: 1, t1: 3, text: '$5' }] });
  assert.deepEqual(validatePlan(ok), []);
  const bad = normalizePlan({ slug: 's', base: 'b.mp4', duration: 10, look: 'fullframe', hook: { text: 'a *b' }, words, cues: [{ kind: 'web', t0: 1, t1: 30 }, { kind: 'tweet', t0: 0, t1: 1, anchor: 'track' }] });
  const errs = validatePlan(bad);
  assert.ok(errs.some((e) => /unclosed/.test(e)));
  assert.ok(errs.some((e) => /needs src/.test(e)));
  assert.ok(errs.some((e) => /ends after/.test(e)));
  assert.ok(errs.some((e) => /kind must/.test(e)));
  assert.ok(errs.some((e) => /needs a track/.test(e)));
  const img = normalizePlan({ slug: 's', base: 'b.mp4', duration: 10, look: 'fullframe', hook: { text: '' }, words: [], cues: [{ kind: 'image', t0: 1, t1: 3 }] });
  assert.ok(validatePlan(img).some((e) => /image needs src/.test(e)));
});

test('cues under the confidence floor stay out, never three at once', () => {
  const p = normalizePlan({ slug: 's', base: 'b', duration: 20, hook: { text: '' }, words: [], cues: [
    { id: 'a', kind: 'number', t0: 1, t1: 5, text: '1', confidence: 0.9 },
    { id: 'b', kind: 'number', t0: 2, t1: 6, text: '2', confidence: 0.95 },
    { id: 'c', kind: 'number', t0: 3, t1: 7, text: '3', confidence: 0.99 },
    { id: 'd', kind: 'number', t0: 8, t1: 9, text: '4', confidence: 0.5 },
  ] });
  assert.deepEqual(renderableCues(p).map((c) => c.id), ['a', 'b']);
});

test('a side slot flips when it would cover the face, and a card follows the last pointing frame', () => {
  const faceLeft = [60, 400, 300, 520];
  assert.equal(slotFor('left', 600, 440, faceLeft).slot, 'right');
  assert.equal(slotFor('left', 600, 440, null).slot, 'left');
  const faceWide = [120, 300, 700, 420];   // every slot touches a wide, high face: the card goes under it, above the captions
  const pushed = slotFor('left', 600, 440, faceWide);
  assert.ok(pushed.cy - 220 >= 300 + 420, `card top ${pushed.cy - 220} should clear the face bottom`);
  assert.ok(pushed.cy + 220 <= 1270, `card bottom ${pushed.cy + 220} should stay above the captions`);
  const faceLow = [120, 700, 700, 500];    // a wide face lower in the frame: the card fits above it
  const up = slotFor('left', 600, 440, faceLow);
  assert.ok(up.cy + 220 <= 700, `card bottom ${up.cy + 220} should clear the face top`);
  const track = { fps: 10, frames: Array.from({ length: 40 }, (_, i) => ({ t: i / 10, face: null, tip: i >= 10 && i < 20 ? [200 + i, 500] : null, pointing: i >= 10 && i < 20 })) };
  assert.equal(tipAt(track, 0.5, 0), null);
  assert.deepEqual(tipAt(track, 1.5, 0).tip, [215, 500]);
  assert.deepEqual(tipAt(track, 3.0, 0).tip, [219, 500]);   // parked on the last pointing position
  assert.equal(tipAt(track, 3.0, 2.5), null);                // a cue that starts after the hand dropped sees no tip
});

test('the palette lint: brand.colors.never rules hues out, nothing is banned by default', () => {
  const never = ['purple', 'violet', 'magenta', 'pink'];
  assert.deepEqual(lintPalette(COLORS, never), []);              // the neutral default theme carries none of them
  assert.deepEqual(lintPalette({ bad: '#8A2BE2' }, never).length, 1);
  assert.deepEqual(lintPalette({ pink: '#FF69B4' }, never).length, 1);
  assert.deepEqual(lintPalette({ pink: '#FF69B4' }), []);        // no never list: any colour is allowed
});

test('the brand themes every layer: applyBrand maps brand.colors and brand.fonts, onBrand refreshes', () => {
  const seen = [];
  const off = onBrand((C) => seen.push(C.GOLD));
  applyBrand({ colors: { accent: '#3366CC', ink: '#101820', light: '#FAFAF5' }, fonts: { hook: 'Lora', caption: 'Work Sans' } });
  assert.equal(COLORS.GOLD, '#3366CC'); assert.equal(COLORS.INK, '#101820'); assert.equal(COLORS.CREAM, '#FAFAF5');
  assert.equal(FONT_FAMILIES.hook, 'Lora'); assert.match(FONTS.caption, /Work Sans/);
  assert.equal(seen[seen.length - 1], '#3366CC');
  applyBrand(null);   // back to the neutral defaults
  assert.equal(COLORS.GOLD, DEFAULT_COLORS.GOLD); assert.equal(FONT_FAMILIES.hook, DEFAULT_FONTS.hook);
  if (typeof off === 'function') off();
});

test('a page or photo goes behind him only when there is a matte; logos stay in front', () => {
  const base = { slug: 's', base: 'b.mp4', duration: 20, hook: { text: '' }, words: [], cues: [
    { id: 'w', kind: 'web', t0: 2, t1: 7, src: 'p.png' }, { id: 'l', kind: 'logo', t0: 8, t1: 11, src: 'l.png' }, { id: 'i', kind: 'image', t0: 12, t1: 16, src: 'i.jpg' },
  ] };
  const noMatte = normalizePlan(base);
  assert.deepEqual(noMatte.cues.map((c) => c.placement), ['front', 'front', 'front']);
  assert.deepEqual(behindSpans(noMatte), []);
  const withMatte = normalizePlan({ ...base, matte: 'matte.webm' });
  assert.deepEqual(withMatte.cues.map((c) => c.placement), ['behind', 'front', 'behind']);
  assert.deepEqual(behindSpans(withMatte), [[2, 7], [12, 16]]);
  assert.deepEqual(validatePlan(withMatte), []);
  const forced = normalizePlan({ ...base, cues: [{ id: 'w', kind: 'web', t0: 2, t1: 7, src: 'p.png', placement: 'behind' }] });
  assert.ok(validatePlan(forced).some((e) => /needs a matte/.test(e)));
});

test('headroom above his head, and a card slides off a whiteboard', () => {
  assert.equal(headroom([300, 520, 400, 480], 'fullframe'), 266);   // the hair starts 144 px above the brow box; minus the 110 px status bar line
  assert.equal(headroom([300, 300, 400, 480], 'card'), 56);
  assert.equal(headroom(null, 'fullframe'), 0);
  const board = [600, 400, 480, 900];
  const c = clearBoxes(540, 300, 880, 270, [board]);        // a strip centered on him overlaps the board on the right
  assert.ok(c.cx + 440 <= board[0] - 20 + 1 || c.cy + 135 <= board[1] - 20 + 1, `card at ${c.cx},${c.cy} still touches the board`);
  const clear = clearBoxes(200, 300, 300, 200, [board]);
  assert.deepEqual([clear.cx, clear.cy], [200, 300]);         // nothing to avoid: unchanged
});

test('sfx is on by default and a plan can turn it off', () => {
  assert.equal(normalizePlan({ slug: 's', base: 'b', duration: 5, hook: { text: '' }, words: [] }).sfx, true);
  assert.equal(normalizePlan({ slug: 's', base: 'b', duration: 5, hook: { text: '' }, words: [], sfx: false }).sfx, false);
  assert.deepEqual(normalizePlan({ slug: 's', base: 'b', duration: 5, hook: { text: '' }, words: [] }).avoid, []);
});

test('a run of three shows one card at a time 1.6 s apart, every card for the same time, only the last plays the out swish, and the three count as one thing', () => {
  const mk = (i) => ({ id: 'r' + i, kind: 'proof', proof: 'headline', t0: 1, t1: 5.8, src: 'p.png', w: 1000, h: 300, run: 'proof1', runIndex: i, runSize: 3 });
  assert.equal(runTiming(mk(0)).enter, 1); assert.equal(+runTiming(mk(1)).enter.toFixed(2), 2.6); assert.equal(+runTiming(mk(2)).enter.toFixed(2), 4.2);
  assert.equal(+runTiming(mk(0)).exit.toFixed(2), 2.6); assert.equal(runTiming(mk(2)).exit, 5.8);   // one at a time; the last gets the same 1.6 s
  assert.equal(runTiming({ ...mk(1), runEach: 1.4 }).enter, 2.4);                     // the brief's rules win
  assert.equal(runTiming(mk(0)).outSwish, false); assert.equal(runTiming(mk(2)).outSwish, true);
  assert.equal(runTiming({ id: 's', kind: 'proof', t0: 3, t1: 6 }).outSwish, true);
  const p = normalizePlan({ slug: 's', base: 'b', duration: 20, hook: { text: '' }, words: [], cues: [mk(0), mk(1), mk(2), { id: 'x', kind: 'proof', proof: 'youtube', t0: 2, t1: 7, src: 'y.png', w: 940, h: 260 }] });
  assert.deepEqual(renderableCues(p).map((c) => c.id), ['r0', 'r1', 'r2', 'x']);   // a run is one thing, so a fourth card still fits beside it
  assert.deepEqual(validatePlan(p), []);   // an older stored plan (no readS) keeps rendering
  // the same run made under the reading time rule: 1.6 s is under any card's read time, refused (2026-11-06)
  assert.ok(validatePlan(normalizePlan({ ...p, cues: p.cues.map((c) => ({ ...c, readS: 2 })) })).some((e) => /cue r0: on screen 1.6s, a viewer needs 2s/.test(e)));
  assert.ok(validatePlan(normalizePlan({ slug: 's', base: 'b', duration: 20, hook: { text: '' }, words: [], cues: [{ id: 'bad', kind: 'proof', t0: 1, t1: 3, src: 'p.png' }] })).some((e) => /needs w and h/.test(e)));
});

test('proof cards stay up for their reading time, keep the headline inside the frame and come in with the swish', () => {
  assert.equal(readSeconds('Why Deep Watering Could Save Your Lawn From Brown Patches', 'Gardening'), 3.25);   // 11 words
  assert.equal(readSeconds('Sold', ''), 2);   // never under 2 s
  assert.equal(readSeconds('word '.repeat(40), ''), 5);   // never over 5 s
  const place = { mode: 'room', x: 70, y: 600, w: 940, h: 260, tag: 'behind-head', head: 0, body: 0, block: 0, text: 0, front: false, anchorT: 1, off: null };
  // a run with its own read times: the second card enters when the first one's time is up
  const a = { id: 'a', kind: 'proof', proof: 'youtube', t0: 10, t1: 16.25, src: 'a.png', w: 940, h: 260, text: 'How to Plan the Perfect Drip Irrigation Layout in 2026', sub: 'Backyard Growing', run: 'yt', runIndex: 0, runSize: 2, runStarts: [0, 3.5], readS: 3.5, place };
  const b = { ...a, id: 'b', text: 'How to Lay Out a Raised Bed', sub: 'Example Growers', runIndex: 1, readS: 2.75 };
  assert.deepEqual([runTiming(a).enter, runTiming(a).exit, runTiming(b).enter, runTiming(b).exit], [10, 13.5, 13.5, 16.25]);
  const ok = normalizePlan({ slug: 's', base: 'b', duration: 20, hook: { text: '' }, words: [], matte: 'r.webm', cues: [a, b] });
  assert.deepEqual(validatePlan(ok), []);
  // half off the right edge: the headline would be cut off
  const off = normalizePlan({ slug: 's', base: 'b', duration: 20, hook: { text: '' }, words: [], matte: 'r.webm', cues: [{ ...a, run: null, runSize: 1, t1: 14, readS: 3.5, place: { ...place, x: 600 } }] });
  assert.ok(validatePlan(off).some((e) => /headline runs off the side of the frame/.test(e)));
  // the spot shorter than the card: its bottom would be cut off
  assert.ok(validatePlan(normalizePlan({ ...ok, cues: [{ ...a, run: null, runSize: 1, t1: 14, readS: 3.5, place: { ...place, h: 200 } }] })).some((e) => /bottom would be cut off/.test(e)));
  // no swish: refused
  assert.ok(validatePlan({ ...ok, sfx: false }).some((e) => /swish/.test(e)));
});

// a 54x96 grid (20 px cells): his head in cols 22-30 rows 15-22, his body in cols 18-36 from row 22 down
function roomGrid(opts = {}) {
  const GW = 54, GH = 96, head = new Uint8Array(GW * GH), body = new Uint8Array(GW * GH), block = new Uint8Array(GW * GH);
  for (let y = 15; y < 22; y++) for (let x = 22; x < 30; x++) head[y * GW + x] = 255;
  for (let y = 22; y < GH; y++) for (let x = 18; x < 36; x++) body[y * GW + x] = 255;
  if (opts.boardRight) for (let y = 25; y < 70; y++) for (let x = 40; x < 54; x++) block[y * GW + x] = 255;
  const n = opts.frames || 4;
  return { w: GW, h: GH, fps: 4, head: Array(n).fill(head), body: Array(n).fill(body), block: Array(n).fill(block) };
}
const FACE = [440, 300, 160, 140];   // the head cells above, on the canvas: x 440-600, y 300-440

test('cover is measured per channel: his face, the rest of him, the blocked boxes and the text region of a card', () => {
  const occ = roomGrid({ boardRight: true });
  assert.deepEqual(coverOf(occ, { x: 0, y: 0, w: 1080, h: 200 }, 0, 0.5), { head: 0, body: 0, block: 0, text: 0, any: 0, off: 0, textOff: 0 });   // the top band is empty
  assert.equal(coverOf(occ, { x: 0, y: 0, w: 1080, h: 200 }, 0, 0.5, { series: true }).series.length, 3);
  // a card the camera carries out of the frame: `off` is the share outside the bounds on the worst frame
  const pan = { fps: 15, frames: [], camera: { fps: 4, reliable: true, badSpans: [], frames: [[0, 0, 1, 1], [0, -150, 1, 1], [0, -300, 1, 1]] } };
  const carried = coverOf(occ, { x: 100, y: 110, w: 900, h: 300 }, 0, 0.5, { track: pan, anchorT: 0, bounds: { x: 0, y: 110, w: 1080, h: 1070 } });
  assert.ok(carried.off > 0.95, `off ${carried.off}`);
  assert.equal(coverOf(occ, { x: 100, y: 110, w: 900, h: 300 }, 0, 0.5, { bounds: { x: 0, y: 110, w: 1080, h: 1070 } }).off, 0);
  const onBody = coverOf(occ, { x: 360, y: 700, w: 360, h: 300 }, 0, 0.5);
  assert.equal(onBody.head, 0); assert.ok(onBody.body > 0.9, `body ${onBody.body}`);                                            // his chest, not his face
  const onHead = coverOf(occ, { x: 440, y: 300, w: 160, h: 140 }, 0, 0.5);
  assert.ok(onHead.head > 0.9); assert.equal(onHead.body, 0);
  // a YouTube card whose thumbnail (left 40%) is over him but whose title (right 60%) is clear: text 0, body about 0.4
  const yt = coverOf(occ, { x: 400, y: 700, w: 940, h: 260 }, 0, 0.5, { textRect: textRectFor({ proof: 'youtube' }) });
  assert.equal(yt.text, 0); assert.ok(yt.body > 0.3 && yt.body < 0.5, `body ${yt.body}`);
  assert.ok(coverOf(occ, { x: 820, y: 600, w: 240, h: 400 }, 0, 0.5).block > 0.9);                                              // on the whiteboard
  // the old single channel grid still counts as body
  assert.ok(coverOf({ w: 54, h: 96, fps: 4, frames: occ.body }, { x: 360, y: 700, w: 360, h: 300 }, 0, 0.5).body > 0.9);
  // a room pinned rect is measured where the camera puts it: the camera pans 400 px right between the samples, so a rect
  // left of him on the anchor frame slides onto him
  const track = { fps: 15, frames: [], camera: { fps: 4, reliable: true, badSpans: [], frames: [[0, 0, 1, 1], [0, 0, 1, 1], [400, 0, 1, 1], [400, 0, 1, 1]] } };
  const pinned = coverOf(occ, { x: 20, y: 700, w: 300, h: 300 }, 0, 0.75, { track, anchorT: 0 });
  assert.ok(pinned.body > 0.5, `pinned body ${pinned.body}`);
  assert.equal(coverOf(occ, { x: 20, y: 700, w: 300, h: 300 }, 0, 0.25, { track, anchorT: 0 }).body, 0);
});

test('the camera since the anchor frame: interpolated, relative, identity without data, unusable through a bad stretch', () => {
  const track = { fps: 15, frames: [], camera: { fps: 10, reliable: true, badSpans: [[2, 2.8]], frames: Array.from({ length: 31 }, (_, i) => [10 * i, 0, 1 + 0.01 * i, 1]) } };
  assert.deepEqual(camAt(track, 0.25).map((v) => +v.toFixed(3)), [25, 0, 1.025]);
  const r = camRel(track, 1.0, 0.5);   // frame 10 vs frame 5: s = 1.10/1.05, dx = 100 - s*50
  assert.ok(Math.abs(r.s - 1.1 / 1.05) < 1e-9); assert.ok(Math.abs(r.dx - (100 - r.s * 50)) < 1e-9); assert.equal(r.dy, 0);
  const rr = roomRectAt({ x: 100, y: 200, w: 300, h: 100 }, track, 1.0, 0.5);
  assert.ok(Math.abs(rr.x - (r.s * 100 + r.dx)) < 1e-9); assert.ok(Math.abs(rr.w - r.s * 300) < 1e-9);
  assert.equal(camAt({ fps: 15, frames: [] }, 1), null);
  assert.deepEqual(camRel({ fps: 15, frames: [] }, 1, 0), { dx: 0, dy: 0, s: 1 });
  assert.equal(cameraUsable(null, 0, 5), true);                                     // no camera data: a still camera
  assert.equal(cameraUsable(track, 0, 1.5), true);
  assert.equal(cameraUsable(track, 1.8, 4), false);                                 // the bad stretch is 0.8 s inside the window
  assert.equal(cameraUsable({ fps: 15, frames: [], camera: { fps: 30, reliable: false, frames: [[0, 0, 1, 0]] } }, 0, 1), false);
  assert.equal(camAt({ fps: 15, frames: [], camera: { fps: 30, reliable: false, frames: [[5, 5, 1, 0]] } }, 0), null);   // unreliable data is no data
});

test('the face is interpolated between tracker frames and the head follow ignores a nod but follows a walk', () => {
  const frames = Array.from({ length: 31 }, (_, i) => ({ t: i / 15, face: i === 5 ? null : [100 + (i < 15 ? 0 : (i - 15) * 20), 400, 200, 200], tip: null, pointing: false }));
  const track = { fps: 15, frames };
  assert.deepEqual(faceLerp(track, 1.0 + 1 / 30).map((v) => +v.toFixed(6)), [110, 400, 200, 200]);   // halfway between frame 15 (100) and 16 (120)
  assert.deepEqual(faceLerp(track, 5 / 15), [100, 400, 200, 200]);               // the missing frame is bridged
  const still = headFollow(track, 0.9, 0);
  assert.deepEqual(still.slice(0, 2).map(Math.round), [200, 500]);               // nothing moved yet
  const nod = { fps: 15, frames: frames.map((f, i) => ({ ...f, face: [100, 400 + (i % 2 ? 10 : 0), 200, 200] })) };
  assert.deepEqual(headFollow(nod, 1.5, 0).slice(0, 2).map(Math.round), [200, 500]);   // a 10 px nod is inside the dead zone
  const walked = headFollow(track, 2.5, 0);                                      // he walked 300 px right over a second
  assert.ok(walked[0] > 460 && walked[0] <= 500, `followed to ${walked[0]}`);     // followed, settling 20 px short at most
  // the speed cap: a detector jump of 600 px glides at 8 px a frame, never steps
  const jump = { fps: 15, frames: frames.map((f, i) => ({ ...f, face: [i >= 15 ? 700 : 100, 400, 200, 200] })) };
  const a = headFollow(jump, 1.0 + 1 / 30, 0)[0], b = headFollow(jump, 1.0 + 2 / 30, 0)[0];
  assert.ok(b - a <= 8.001 && b - a > 0, `step ${b - a}`);
  assert.equal(headFollow({ fps: 15, frames: [] }, 1, 0), null);
});

test('a run is placed once: pinned to the room behind him when the limits pass, else above his head in front, never smaller than readable', () => {
  const occ = roomGrid({ boardRight: true });
  const ctx = { face: FACE, occ, t0: 0, t1: 0.75, look: 'fullframe', hasMatte: true, track: null };
  const room = placeCard({ w: 940, h: 260 }, ctx);
  assert.equal(room.mode, 'room'); assert.equal(room.front, false); assert.equal(room.w, 940);
  assert.ok(room.head <= 0.10 && room.body <= 0.25 && room.text <= 0.10 && room.block <= 0.10, JSON.stringify(room));
  assert.equal(placeCard({ w: 940, h: 260 }, { ...ctx, hasMatte: false }).front, true);                      // no cutout: the same spot, drawn in front
  // the readability floor: a Forbes crop (1280 wide, 56 px title) may not go under 915 px, so only 940 is tried
  assert.equal(minWidthFor({ proof: 'headline', w: 1280, fontPx: 56 }), 915);
  assert.equal(minWidthFor({ proof: 'headline', w: 681, fontPx: 50 }), 700);
  assert.equal(minWidthFor({ proof: 'youtube', w: 940, h: 260 }), 940);
  // the camera is unusable (so nothing is pinned to the room): the card goes over his head, full width, in front, STILL
  const GW = 54, GH = 96;
  const gridFor = (f) => { const hd = new Uint8Array(GW * GH), bd = new Uint8Array(GW * GH); for (let y = Math.floor(f[1] / 20); y < Math.ceil((f[1] + f[3]) / 20); y++) for (let x = Math.floor(f[0] / 20); x < Math.ceil((f[0] + f[2]) / 20); x++) hd[y * GW + x] = 255; for (let y = Math.ceil((f[1] + f[3]) / 20); y < GH; y++) for (let x = 12; x < 42; x++) bd[y * GW + x] = 255; return { w: GW, h: GH, fps: 4, head: [hd, hd, hd, hd], body: [bd, bd, bd, bd], block: [new Uint8Array(GW * GH)] }; };
  const shaky = { fps: 15, frames: [], camera: { fps: 30, reliable: false, frames: [[0, 0, 1, 0]] } };
  const head = placeCard({ w: 940, h: 260 }, { ...ctx, occ: gridFor([380, 700, 320, 400]), face: [380, 700, 320, 400], minW: 700, track: shaky });
  assert.equal(head.mode, 'head'); assert.equal(head.front, true); assert.equal(head.w, 940); assert.equal(head.tag, 'above');
  assert.ok(head.y + head.h <= hairTop([380, 700, 320, 400]) - 30 + 1, `sits above the hair (${head.y + head.h})`);
  assert.equal(head.off, null); assert.equal(head.clearUntil, 0.75);   // still, never following him; clear for the whole window
  // he walks into the spot half way through: the longest clear spot wins and clearUntil says when the card must be gone
  const GW2 = 54, GH2 = 96, clear = new Uint8Array(GW2 * GH2), late = new Uint8Array(GW2 * GH2).fill(255);
  const occWalk = { w: GW2, h: GH2, fps: 4, head: [clear, clear, clear, clear, clear, clear, clear, clear, clear, late, late, late, late], body: Array(13).fill(clear), block: Array(13).fill(clear) };
  const walk = placeCard({ w: 940, h: 260 }, { ...ctx, occ: occWalk, t0: 0, t1: 3, hasMatte: true, track: null });
  assert.equal(walk.mode, 'room'); assert.ok(walk.clearUntil >= 2.2 && walk.clearUntil <= 2.3, `clearUntil ${walk.clearUntil}`);
  const walkEarly = placeCard({ w: 940, h: 260 }, { ...ctx, occ: { ...occWalk, head: [clear, clear, clear, ...Array(10).fill(late)] }, t0: 0, t1: 3, hasMatte: true, track: null });
  assert.equal(walkEarly.tag, 'none');   // under 2 s clear: no card
  // a head at the very top: no room above, so the card goes under his chin (over his shirt), never into the face box
  const tight = placeCard({ w: 940, h: 260 }, { ...ctx, occ: gridFor([380, 160, 320, 400]), face: [380, 160, 320, 400], track: shaky });
  assert.equal(tight.tag, 'below'); assert.ok(tight.y >= 560 + 20); assert.ok(tight.y + tight.h <= 1600 - 420); assert.equal(tight.mode, 'head');
  // the camera is unusable over the window: never room
  assert.equal(placeCard({ w: 940, h: 260 }, { ...ctx, track: shaky }).mode, 'head');
});

test('a run shares one measured spot and the cutout is drawn only when a card really sits behind him', () => {
  const place = { mode: 'room', x: 20, y: 700, w: 940, h: 260, tag: 'shoulder-right', head: 0, body: 0.2, block: 0, text: 0, front: false, anchorT: 1, off: null };
  const mk = (i, extra = {}) => ({ id: 'r' + i, kind: 'proof', proof: 'headline', t0: 1, t1: 5.8, src: 'p.png', w: 1000, h: 300, run: 'proof1', runIndex: i, runSize: 3, ...extra });
  const p = normalizePlan({ slug: 's', base: 'b', duration: 20, hook: { text: '' }, words: [], matte: 'r.webm', cues: [mk(0, { place }), mk(1), mk(2)] });
  assert.ok(p.cues.every((c) => c.place === place && c.placement === 'behind'));
  assert.deepEqual(behindSpans(p), [[1, 5.8], [1, 5.8], [1, 5.8]]);
  const front = { ...place, mode: 'head', front: true };
  const p2 = normalizePlan({ slug: 's', base: 'b', duration: 20, hook: { text: '' }, words: [], cues: [mk(0, { place: front, placement: 'behind', run: null, runSize: 1 })] });
  assert.equal(p2.cues[0].placement, 'front'); assert.deepEqual(behindSpans(p2), []); assert.deepEqual(validatePlan(p2), []);   // a front place needs no matte
});

// ---- the bars look (2026-10-29): the 16:9 call centered between black bars, the hook in the top bar ----
import { readSeconds, shotsFromWords, fitWindow, fitWindows, shoulderTarget } from '../src/plan-core.js';
import { insetFor, cardBoundsFor, hookWordCount, HOOK_MAX_WORDS, CARD_INSET, candidateSpots } from '../src/plan-core.js';

test('bars layout: the video centered on black, the hook in the top bar, the captions under the video, nothing below 1600', () => {
  const p = normalizePlan({ slug: 's', base: 'b.mp4', duration: 10, look: 'bars', video: { w: 1080, h: 608 }, hook: { text: '$40K season. *Lost it in August.*' }, words: [] });
  assert.equal(p.captions.size, 48); assert.equal(p.captions.perGroup, 4);
  assert.equal(p.hook.pos, 'top'); assert.equal(p.hook.bg, 'none'); assert.equal(p.hook.holdS, 0); assert.equal(p.hook.fadeWhenSaid, false);
  const l = layoutFor(p);
  assert.equal(l.videoTop, 656); assert.equal(l.videoH, 608);
  assert.ok(l.hookTop >= 240, 'the hook never enters the status bar'); assert.equal(l.hookTop + l.hookH, 656 - 24);   // bottom aligned 24 px above the video (closer)
  assert.equal(l.hookAlign, 'center'); assert.equal(l.hookJustify, 'flex-end'); assert.equal(l.hookBg, 'none');
  assert.equal(l.capTop, 656 + 608 + 4); assert.ok(l.capTop + l.capH <= 1600, 'captions end above the Instagram chrome');
  assert.equal(l.capTransform, 'none'); assert.equal(l.capWeight, 700);   // regular case, less bold; the hook is the one in caps
  assert.equal(l.hookStyle.font, 'caption'); assert.equal(l.hookStyle.color, 'white'); assert.equal(l.hookStyle.goldItalic, false); assert.equal(l.hookStyle.shadow, false); assert.equal(l.hookStyle.transform, 'uppercase');
  assert.equal(l.featherY, null);
  // the 4:3 variant (1080x810) centers the same way
  const l43 = layoutFor(normalizePlan({ ...p, video: { w: 1080, h: 810 } }));
  assert.equal(l43.videoTop, 555); assert.equal(l43.capTop, 555 + 810 + 4); assert.ok(l43.capTop + l43.capH <= 1600); assert.equal(l43.hookTop + l43.hookH, 555 - 24);
  // the other looks keep uppercase 900 captions
  assert.equal(layoutFor(normalizePlan({ slug: 's', base: 'b', duration: 10, look: 'fullframe', hook: { text: 'x' }, words: [] })).capTransform, 'uppercase');
  assert.equal(layoutFor(normalizePlan({ slug: 's', base: 'b', duration: 10, look: 'card', card: { topic: 't' }, hook: { text: '' }, words: [] })).capWeight, 900);
  // the other looks keep the house hook
  assert.equal(layoutFor(normalizePlan({ slug: 's', base: 'b', duration: 10, look: 'fullframe', hook: { text: 'x' }, words: [] })).hookStyle.font, 'hook');
  assert.equal(layoutFor(normalizePlan({ slug: 's', base: 'b', duration: 10, look: 'coaching', hook: { text: 'x' }, words: [] })).hookStyle.goldItalic, true);
});

test('bars: a hook over 6 words is refused, the base size is required', () => {
  const mk = (hook, video = { w: 1080, h: 608 }) => validatePlan(normalizePlan({ slug: 's', base: 'b.mp4', duration: 10, look: 'bars', video, hook: { text: hook }, words: [] }));
  assert.deepEqual(mk('$40K season. *Lost it in August.*'), []);
  assert.equal(hookWordCount('$40K season. *Lost it in August.*'), 6);
  assert.equal(HOOK_MAX_WORDS.bars, 6);
  const long = mk('He watered every lawn at night for fifteen years. *Lost them by August.*');
  assert.equal(long.length, 1); assert.match(long[0], /13 words/);
  assert.match(mk('*short*', null)[0], /video/);
  // the other looks have no word limit
  assert.deepEqual(validatePlan(normalizePlan({ slug: 's', base: 'b.mp4', duration: 10, look: 'fullframe', hook: { text: 'one two three four five six seven eight nine' }, words: [] })), []);
});

test('insetFor and cardBoundsFor: the show card as before, the bars video rect, cards only inside it', () => {
  assert.equal(insetFor('fullframe'), null); assert.equal(insetFor('coaching'), null);
  const bl = insetFor('card'); assert.equal(bl.x, CARD_INSET.x); assert.equal(bl.h, 1764); assert.ok(Math.abs(bl.s - 0.91875) < 1e-6);
  const bars = insetFor(normalizePlan({ slug: 's', base: 'b', duration: 1, look: 'bars', video: { w: 1080, h: 608 }, hook: { text: '' }, words: [] }));
  assert.deepEqual([bars.x, bars.y, bars.w, bars.h, bars.s], [0, 656, 1080, 608, 1]);
  assert.deepEqual(cardBoundsFor('fullframe'), { x: 0, y: 110, w: 1080, h: 1600 - 420 - 110 });
  assert.deepEqual(cardBoundsFor('card'), { x: 0, y: 100, w: 1080, h: 1600 - 420 - 100 });
  const b = cardBoundsFor({ look: 'bars', video: { w: 1080, h: 608 } });
  assert.equal(b.y, 664); assert.equal(b.y + b.h, 656 + 608 - 8);
  for (const sp of candidateSpots({ w: 940, h: 260 }, [400, 800, 300, 240], 'bars', [700], b)) { assert.ok(sp.y >= b.y && sp.y + sp.h <= b.y + b.h, `${sp.tag} stays inside the video`); }
  assert.equal(headroom([400, 800, 300, 240], { look: 'bars', video: { w: 1080, h: 608 } }), hairTop([400, 800, 300, 240]) - 664);
});


test('a card sits inside one shot beside his head (the EPIC stage clip, 2026-11-06)', () => {
  // jump cuts at 4.21, 8.55 and 15.86 (the words that start a new piece of footage carry br)
  const words = [{ start: 0.1 }, { start: 4.21, br: true }, { start: 8.55, br: true }, { start: 12.83, br: true }, { start: 15.86, br: true }, { start: 30 }];
  const shots = shotsFromWords(words, 32.65);
  assert.deepEqual(shots, [[0, 4.21], [4.21, 8.55], [8.55, 12.83], [12.83, 15.86], [15.86, 32.65]]);
  // a 3.25 s card wanted at 2.0 fits the first shot by starting a little earlier
  assert.deepEqual(fitWindow(2.0, 3.25, shots), [0.96, 4.21]);
  // a 3.75 s card wanted at 13.0: its own shot is 3.03 s long, so the next long enough shot, 2.86 s later
  assert.deepEqual(fitWindow(13.0, 3.75, shots), [15.86, 19.61]);
  // never before the last card ended, never across a cut
  for (const [a, b] of fitWindows(13.0, 3.75, shots, 5, 16.5)) { assert.ok(a >= 16.5); assert.ok(shots.some(([s0, s1]) => a >= s0 - 1e-6 && b <= s1 + 1e-6)); }
  assert.equal(fitWindow(5, 10, [[0, 4], [4, 8]]), null);   // no shot long enough
  // the spot beside his head: left of the face box, or right of it, at head height
  const face = [460, 670, 156, 136];
  const L = shoulderTarget(face, 400, 260, 'left'), R = shoulderTarget(face, 400, 260, 'right');
  assert.ok(L.cx + 200 < face[0] + face[2] * 0.5 && L.cx + 200 > face[0]);   // its inner edge just behind his head
  assert.ok(R.cx - 200 > face[0] + face[2] * 0.5 && R.cx - 200 < face[0] + face[2]);
  assert.equal(L.cy, 670 - 20 + 130);
});

// ---- the stage look (2026-11-18): presets, cuts versus nudges, reading time ----
import { STAGE_PRESETS, isCut, stageAt } from '../src/plan-core.js';
const stageWords = 'there is a garden store you can go'.split(' ').map((w, i) => ({ word: w, start: i * 0.3, end: i * 0.3 + 0.25 }));
const stagePlan = (beats, stage = { preset: 'studio' }) => normalizePlan({ slug: 's', base: 'b.mp4', duration: 6, look: 'stage', hook: { text: '' }, words: stageWords, stage, beats });

test('the three saved stage looks resolve to their set, card family and background', () => {
  for (const [name, want] of Object.entries({ studio: 'set', loft: 'ink', gallery: 'split' })) {
    const p = stagePlan([{ layout: 'center', t0: 0, t1: 6, items: [] }], { preset: name });
    assert.equal(p.stage.style, 'set'); assert.equal(p.stage.cards, want); assert.equal(p.stage.set, STAGE_PRESETS[name].set);
  }
  // a plan's own setting wins over the preset
  assert.equal(stagePlan([{ layout: 'center', t0: 0, t1: 6, items: [] }], { preset: 'loft', cards: 'set' }).stage.cards, 'set');
  assert.ok(validatePlan(stagePlan([{ layout: 'center', t0: 0, t1: 6, items: [] }], { preset: 'nope' })).some((e) => /stage.preset/.test(e)));
});

test('stage: only a small nudge glides; side to side and anything bigger is a hard cut', () => {
  assert.equal(isCut('center', 'left'), false); assert.equal(isCut('right', 'center'), false); assert.equal(isCut('center', 'back'), false);
  assert.equal(isCut('left', 'right'), true); assert.equal(isCut('center', 'out'), true); assert.equal(isCut('center', 'punch'), true);
  const p = stagePlan([{ layout: 'center', t0: 0, t1: 3, items: [] }, { layout: 'left', t0: 3, t1: 6, items: [{ kind: 'icon', icon: 'tag', at: 0 }] }]);
  assert.ok(stageAt(p, 3.05).x > -120 && stageAt(p, 3.05).x < 0);   // mid glide
  assert.ok(Math.abs(stageAt(p, 4).x + 120) < 1);                   // settled at the nudge
});

test('stage: a title is refused when it is not on screen long enough to read', () => {
  const short = stagePlan([{ layout: 'back', t0: 0, t1: 1.2, items: [{ kind: 'title', from: 0, to: 4, at: 0 }] }, { layout: 'center', t0: 1.2, t1: 6, items: [] }]);
  assert.ok(validatePlan(short).some((e) => /a viewer needs/.test(e)));
  const ok = stagePlan([{ layout: 'back', t0: 0, t1: 2.5, items: [{ kind: 'title', from: 0, to: 4, at: 0 }] }, { layout: 'center', t0: 2.5, t1: 6, items: [] }]);
  assert.deepEqual(validatePlan(ok), []);
});

// ---- long form : the Long composition's pure rules ----
import { normalizeLong, validateLongPlan, planPunches, punchAt, isCut16, stageAt16, stageGeom16, faceOnScreen, busySpans, longKind, stageSounds, LONG_LOOKS, LONG_SETS, NUDGE_MAX } from '../src/plan-core.js';
// a long transcript: a word every 0.4 s with a breath (0.5 s gap) every 10 words, over 3 minutes
const longWords = [];
{ let t = 0.2; for (let i = 0; i < 400; i++) { longWords.push({ word: `w${i}`, start: +t.toFixed(2), end: +(t + 0.3).toFixed(2) }); t += i % 10 === 9 ? 0.8 : 0.4; } }
const LDUR = 180;
const lwords = 'everybody here can plant a garden tomorrow go to the site'.split(' ').map((w, i) => ({ word: w, start: 0.2 + i * 0.35, end: 0.5 + i * 0.35 }));
const longPlan = (beats, extra = {}) => normalizeLong({ slug: 'l', base: 'base.mp4', matte: 'matte.webm', duration: 16, look: 'studio', words: lwords, stage: { plate: 'plate.png' }, beats, ...extra });

test('long: planPunches follows the YouTube rules (a breath, 30 s apart, not in the first 12 s or last 10 s, 1.3 / 1.45 / push)', () => {
  const p = planPunches(longWords, LDUR);
  assert.ok(p.length >= 3);
  assert.ok(p.every((x) => x.t0 >= 12 && x.t0 <= LDUR - 10));
  for (let i = 1; i < p.length; i++) assert.ok(p[i].t0 - p[i - 1].t1 >= 30);
  for (const x of p) {
    const i = longWords.findIndex((w) => Math.abs(w.start - x.t0) < 1e-6);
    assert.ok(i > 0 && longWords[i].start - longWords[i - 1].end >= 0.25, 'starts at a breath');
    assert.ok(x.t1 - x.t0 >= 4 - 1e-6 && x.t1 - x.t0 <= 7.3, 'held 4 to 7 s (plus the 0.1 s tail)');
  }
  assert.deepEqual(p.slice(0, 3).map((x) => [x.z, x.push]), [[1.3, false], [1.45, false], [1.18, true]]);
  // never while a card is up, never at all in a 16 s piece
  const busy = [[p[0].t0 - 1, p[0].t1 + 1]];
  assert.ok(!planPunches(longWords, LDUR, busy).some((x) => x.t0 === p[0].t0));
  assert.deepEqual(planPunches(lwords, 16), []);
});

test('long: punchAt is a hard cut to the zoom, or an eased push', () => {
  const ps = [{ t0: 10, t1: 14, z: 1.3, push: false }, { t0: 50, t1: 56, z: 1.18, push: true }];
  assert.equal(punchAt(ps, 9.99), 1); assert.equal(punchAt(ps, 10), 1.3); assert.equal(punchAt(ps, 14), 1);
  assert.equal(punchAt(ps, 50), 1); assert.ok(Math.abs(punchAt(ps, 53) - 1.09) < 1e-9); assert.ok(punchAt(ps, 55.9) > 1.17);
});

test('long: only a small nudge glides; the back, the split, the punch and the full screen are hard cuts', () => {
  assert.equal(isCut16('center', 'left'), false); assert.equal(isCut16('right', 'center'), false);
  for (const [a, b] of [['left', 'right'], ['center', 'back'], ['center', 'punch'], ['center', 'out'], ['center', 'split'], ['back', 'center']]) assert.equal(isCut16(a, b), true, `${a} to ${b}`);
  const p = longPlan([{ layout: 'center', t0: 0, t1: 3 }, { layout: 'left', t0: 3, t1: 6, items: [{ kind: 'icon', icon: 'tag' }] }, { layout: 'back', t0: 6, t1: 16, items: [{ kind: 'title', from: 0, to: 2 }] }]);
  assert.ok(stageAt16(p, 3.05).x < 0 && stageAt16(p, 3.05).x > -220);   // mid glide
  assert.ok(Math.abs(stageAt16(p, 5).x + 220) < 1);                     // settled at the nudge
  assert.equal(stageAt16(p, 6.0).x, 420);                               // the back is a cut, no glide
  assert.equal(stageAt16(p, 6.0).bgS, 0.8);
});

test('long: every look normalizes to its kind and card family; set looks band the vertical paintings', () => {
  assert.equal(LONG_LOOKS.length, 9);
  const kinds = Object.fromEntries(LONG_LOOKS.map((l) => [l, longKind(l)]));
  assert.deepEqual(kinds, { studio: 'set', loft: 'set', gallery: 'set', paper: 'room', ink: 'room', split: 'split', fullframe: 'plain', letterbox: 'plain', card: 'plain' });
  const st = normalizeLong({ slug: 'v', base: 'b.mp4', duration: 4, look: 'studio', words: [], beats: [] });
  assert.equal(st.stage.set, LONG_SETS.studio.set); assert.equal(st.stage.cards, 'set');
  assert.equal(normalizeLong({ slug: 'x', look: 'loft', words: [] }).stage.cards, 'ink');
  const bl = normalizeLong({ slug: 'b', look: 'card', words: [], duration: 3 });
  assert.equal(bl.card.logo, null);   // the show card's logo comes from brand.yaml (show_card.logo) through render.mjs
  assert.equal(bl.captions.none, true);   // no captions on long form
  // idempotent: a second pass (the composition's metadata) changes nothing
  const once = longPlan([{ layout: 'center', t0: 0, t1: 16 }]);
  assert.deepEqual(normalizeLong(once), once);
});

test('long: validation passes a good plan and refuses a card over his face, a big nudge, a short read and a missing cutout', () => {
  const good = longPlan([{ layout: 'center', t0: 0, t1: 3 }, { layout: 'left', t0: 3, t1: 6, items: [{ kind: 'icon', icon: 'tag', label: 'for sale' }] }, { layout: 'back', t0: 6, t1: 16, items: [{ kind: 'title', from: 0, to: 2, breaks: [1] }] }]);
  assert.deepEqual(validateLongPlan(good), []);
  // a face that sits where the left card goes
  const faceRight = longPlan(good.beats, { stage: { plate: 'p.png', face: [1150, 200, 240, 300] } });
  assert.ok(validateLongPlan(faceRight).some((e) => /over his face/.test(e)));
  assert.ok(validateLongPlan(longPlan(good.beats, { stage: { plate: 'p.png', nudge: 400 } })).some((e) => /a nudge is small/.test(e)));
  const short = longPlan([{ layout: 'back', t0: 0, t1: 1.0, items: [{ kind: 'title', from: 0, to: 6 }] }, { layout: 'center', t0: 1, t1: 16 }]);
  assert.ok(validateLongPlan(short).some((e) => /a viewer needs/.test(e)));
  assert.ok(validateLongPlan(longPlan(good.beats, { matte: null })).some((e) => /needs his cutout/.test(e)));
  // a set keeps him in frame; a punch in carries no card; a line too long for its card
  assert.ok(validateLongPlan(longPlan([{ layout: 'out', t0: 0, t1: 16, items: [{ kind: 'icon', icon: 'key' }] }])).some((e) => /uses center/.test(e)));
  assert.ok(validateLongPlan(longPlan([{ layout: 'punch', t0: 0, t1: 16, items: [{ kind: 'icon', icon: 'key' }] }])).some((e) => /face only/.test(e)));
  const long = longPlan([{ layout: 'left', t0: 0, t1: 16, items: [{ kind: 'title', from: 0, to: 10, size: 90 }] }]);
  assert.ok(validateLongPlan(long).some((e) => /runs about/.test(e)));
  // an explicit punch over a card is refused
  assert.ok(validateLongPlan(longPlan(good.beats, { punches: [{ t0: 3.5, t1: 5, z: 1.3 }] })).some((e) => /overlaps a card/.test(e)));
});

test('long: card areas stay clear of his face in every layout of every kind at the default framing', () => {
  for (const look of LONG_LOOKS) {
    const p = normalizeLong({ slug: 'g', look, words: [], duration: 4, beats: [] });
    for (const lay of ['center', 'left', 'right', 'back', 'split']) {
      const pose = { x: { left: longKind(look) === 'plain' ? 0 : -220, right: longKind(look) === 'plain' ? 0 : 220, back: 420, split: 320 }[lay] || 0, y: lay === 'back' ? 80 : 0, s: lay === 'back' ? 0.92 : 1 };
      const f = faceOnScreen(p, pose), g = stageGeom16(lay, p);
      assert.ok(g.x >= 0 && g.x + g.w <= 1920 && g.w >= 360, `${look} ${lay} fits`);
      assert.ok(g.x > f.x + f.w || g.x + g.w < f.x, `${look} ${lay} clear of the face`);
    }
  }
  assert.ok(NUDGE_MAX <= 260);
});

test('long: sounds come from the stage list, a cut louder than a nudge', () => {
  const p = longPlan([{ layout: 'center', t0: 0, t1: 3 }, { layout: 'left', t0: 3, t1: 6, items: [{ kind: 'icon', icon: 'tag' }] }, { layout: 'back', t0: 6, t1: 16, items: [{ kind: 'title', from: 0, to: 2 }] }]);
  const s = stageSounds(p);
  assert.ok(s.length >= 4);
  const glide = s.find((x) => x.t === 3), cut = s.find((x) => x.t === 6);
  assert.ok(glide && cut && cut.vol > glide.vol);
  assert.deepEqual(busySpans(p.beats), [[3, 6], [6, 16]]);
});

test('the stage presets: studio, loft and gallery are set looks whose painted file is a drop in', () => {
  for (const [name, cards] of [['studio', 'set'], ['loft', 'ink'], ['gallery', 'split']]) {
    const p = stagePlan([{ layout: 'center', t0: 0, t1: 6, items: [] }], { preset: name });
    assert.equal(p.stage.style, 'set'); assert.equal(p.stage.cards, cards); assert.equal(p.stage.set, `kit/stage/${name}.jpg`);
  }
  assert.ok(stageSounds(stagePlan([{ layout: 'center', t0: 0, t1: 3, items: [] }, { layout: 'left', t0: 3, t1: 6, items: [{ kind: 'icon', icon: 'key', at: 0 }] }], { preset: 'loft' })).length >= 2);
  assert.ok(validatePlan(stagePlan([{ layout: 'center', t0: 0, t1: 6, items: [] }], { preset: 'nope' })).some((e) => /stage.preset/.test(e)));
});

test('hook line breaks: the gold phrase stays whole, no short orphan, lines even', () => {
  const W = (s) => s.split(' ').map((t) => ({ w: t.length * 30, gold: false, t }));
  // "4 exits: 40 years of income" with the aha gold, a frame that fits about 14 characters a line
  const words = [['4', 0], ['exits:', 0], ['40', 1], ['years', 1], ['of', 1], ['income', 1]].map(([t, g]) => ({ w: t.length * 30, gold: !!g }));
  const texts = ['4', 'exits:', '40', 'years', 'of', 'income'];
  const sizes = chooseLineBreaks(words, 12, 520, { texts });   // the gold phrase is 486 px: it fits on one line
  assert.deepEqual(sizes, [2, 4]);                       // "4 exits:" / "40 years of income", never "... years" / "of income"
  // a plain hook never leaves one short word alone on the last line
  const plain = W('If I had no money at all');
  const s2 = chooseLineBreaks(plain, 12, 420, { texts: plain.map((x) => x.t) });
  const last = s2[s2.length - 1];
  assert.ok(last >= 2);
  // a word wider than the frame: no layout
  assert.equal(chooseLineBreaks([{ w: 900, gold: false }], 12, 500), null);
});

test('the 16:9 kit looks follow the brand accent and carry no fixed client colour', async () => {
  const { LOOKS, lookColors } = await import('../src/youtube/kit/looks.js');
  assert.deepEqual(Object.keys(LOOKS).sort(), ['glass', 'night', 'paper']);
  applyBrand({ colors: { accent: '#2E8B57' } });
  assert.equal(LOOKS.night.gold, '#2E8B57');
  applyBrand(null);
  assert.equal(LOOKS.night.gold, DEFAULT_COLORS.GOLD);
  assert.ok(Object.keys(lookColors()).length > 5);
});

test('render.mjs answers --help with no keys, no client and no network', async () => {
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync(process.execPath, [new URL('../render.mjs', import.meta.url).pathname, '--help'], { encoding: 'utf8' });
  assert.match(out, /--composition Reel\|Long\|LongVert/);
  assert.match(out, /--props/);
});
