import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildBeats, titleBreaks, titleSize, clipIndex, readSecondsOf, LOOK_STAGE, clock, chapterLines, checkOverlays, buildOverlayPrompt, overlaysFor, slideHold, jumpCuts, planFraming, spaceFullScreen, paceReport, kitIcons, hookProblems, formatTranscript, parseAnswer, checkPlan, applySpell, buildPrompt, SHORT_MIN, tightenWindow, snapFrames, cutFromWindows, sourceToOut, rangeFromWords, assignCameras, chunkFrames, fillersInside, RULE, fft, xcorr, envelope, findOffset, pcm16 } from '../lib/edit.mjs';
import { planCore, baseSize, cropFor, faceInFrame, longFormSettings } from '../lib/core.mjs';
import { findPhrase, normWords, rangeSeg, placeVisuals, readNeed, visualWordCount, BUSY_PER_MIN, sentenceMap, fixEdges, rangePhrases, spokenIn, groundText, textFields, checkPicks, checkGraphics, finalize, problemsOf, toFile, boardEvents, buildPickPrompt, buildGraphicsPrompt, styleFor, LEN, GRAPHICS, decodePng, pngLooksLikeLogo } from '../lib/vert.mjs';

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

test('base sizes per look', () => {
  assert.deepEqual(baseSize('studio', 'long'), { w: 1920, h: 1080 });
  assert.deepEqual(baseSize('studio', 'short'), { w: 1620, h: 1920, srcW: 1620 });
  assert.deepEqual(baseSize('letterbox', 'short'), { w: 1080, h: 810 });
  assert.deepEqual(baseSize('fullframe', 'short'), { w: 1080, h: 1920 });
});

test('the stage short from a 16:9 camera matches the hand made trial crop (911 wide, face centred)', () => {
  const c = cropFor({ w: 1920, h: 1080 }, { w: 1620, h: 1920 }, { x: 1072, y: 400 });
  assert.equal(c.ch, 1080);
  assert.ok(Math.abs(c.cw - 911) <= 1, `cw ${c.cw}`);
  assert.equal(c.cx, Math.round(1072 - c.cw / 2));
  assert.match(c.vf, /^crop=\d+:1080:\d+:0,scale=1620:1920/);
});

test('a crop never leaves the picture', () => {
  const c = cropFor({ w: 1920, h: 1080 }, { w: 1080, h: 1920 }, { x: 1900, y: 400 });
  assert.equal(c.cx + c.cw, 1920);
  const d = cropFor({ w: 1920, h: 1080 }, { w: 1080, h: 1920 }, { x: 10, y: 400 });
  assert.equal(d.cx, 0);
});

test('same shape: just a scale', () => {
  const c = cropFor({ w: 3840, h: 2160 }, { w: 1920, h: 1080 }, null);
  assert.equal(c.vf, 'scale=1920:1080:flags=lanczos');
});

test('a vertical phone video in the 16:9 YouTube video is fitted over its own blur', () => {
  const c = cropFor({ w: 1080, h: 1920 }, { w: 1920, h: 1080 }, { x: 540, y: 700 });
  assert.equal(c.mode, 'fit');
  assert.match(c.vf, /gblur/);
});

test('a 4:3 letterbox crop from a tall source keeps the face 40 percent down', () => {
  const c = cropFor({ w: 1080, h: 1920 }, { w: 1080, h: 810 }, { x: 540, y: 600 });
  assert.equal(c.cw, 1080); assert.equal(c.ch, 810);
  assert.equal(c.cy, Math.round(600 - 810 * 0.4));
});

test('faceInFrame maps the face into the 1080 wide stage frame', () => {
  const out = { w: 1620, h: 1920 };
  const c = cropFor({ w: 1920, h: 1080 }, out, { x: 1072, y: 480 });
  const f = faceInFrame(c, out, { x: 1072, y: 480, w: 150, h: 190 }, 1080);
  assert.ok(Math.abs(f.x - 540) <= 2, `x ${f.x}`);
  assert.equal(f.box.length, 4);
  assert.ok(f.box[0] < f.x && f.box[0] + f.box[2] > f.x && f.box[1] < f.y, 'the head box holds the face');
  assert.ok(Math.abs(f.y - 853) <= 2, `y ${f.y}`);
});

const ovWords = Array.from({ length: 200 }, (_, gi) => ({ gi, word: gi % 10 === 9 ? `w${gi}.` : `w${gi}`, start: gi * 0.4, end: gi * 0.4 + 0.3 }));

test('a good draft passes; crowding, slides and bad marks do not', () => {
  const ok = checkOverlays({ items: [
    { kind: 'hook', at: 0, until: 39 },
    { kind: 'define', at: 80, term: 'Holdback', text: 'Part of your price kept back at closing.' },
    { kind: 'line', at: 140, text: 'A business worth selling is worth owning.', mark: 'worth owning.' },
  ] }, { words: ovWords, slides: [] });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.items.length, 3);
  const bad = checkOverlays({ items: [
    { kind: 'hook', at: 0, until: 39 },
    { kind: 'define', at: 45, term: 'Holdback', text: 'Too close to the hook.' },
    { kind: 'define', at: 100, term: 'On a slide', text: 'Sits on a slide.' },
    { kind: 'line', at: 130, text: 'A line.', mark: 'not in it' },
    { kind: 'define', at: 190, term: 'Late', text: 'In the last 20 s.' },
  ] }, { words: ovWords, slides: [{ gi: 101 }] });
  assert.equal(bad.items.length, 1);
  assert.equal(bad.errors.length, 4);
  assert.match(checkOverlays({ items: [] }, { words: ovWords, slides: [] }).errors.join(), /hook is missing/);
});

test('the prompt carries word numbers and the slides', () => {
  const p = buildOverlayPrompt({ words: ovWords, slides: [{ gi: 101, text: 'THE SELL WINDOW | Three questions' }], title: 'T' });
  assert.match(p, /0:w0 1:w1/);
  assert.match(p, /- word 101: THE SELL WINDOW/);
});

test('overlaysFor turns word numbers into seconds and gives the hook its words', () => {
  const [h, d] = overlaysFor([{ kind: 'hook', at: 0, until: 4 }, { kind: 'define', at: 10, hold: 2, term: 'x', text: 'y' }], ovWords, 80);
  assert.equal(h.t0, 0); assert.equal(h.t1, 1.6);
  assert.deepEqual(h.words.map((w) => w.w), ['w0', 'w1', 'w2', 'w3', 'w4']);
  assert.equal(d.t0, 4); assert.equal(d.t1, 6);
});

test('a map that only repeats a slide nearby is refused', () => {
  const slides = [{ gi: 60, text: 'THE SELL WINDOW | Three questions | Can a rival copy you within a year? | Is a funded rival running your model? | Is your growth bought?' }];
  const map = (rows) => ({ items: [{ kind: 'hook', at: 0, until: 39 }, { kind: 'map', at: 70, heading: 'The sell window', rows }] });
  const dup = checkOverlays(map([{ label: 'Q1', title: 'Can a rival copy you?' }, { label: 'Q2', title: 'Is your growth bought?' }]), { words: ovWords, slides });
  assert.match(dup.errors.join(), /repeats one of the speaker's slides/);
  const fresh = checkOverlays(map([{ label: 'TEST 1', title: 'The toll booth test' }, { label: 'TEST 2', title: 'The nest test' }]), { words: ovWords, slides });
  assert.deepEqual(fresh.errors, []);
  assert.match(checkOverlays(map([{ label: 'QUESTION 1', title: 'The toll booth test' }, { label: 'Q2', title: 'x' }]), { words: ovWords, slides: [] }).errors.join(), /map label/);
});

const paceWords = Array.from({ length: 340 }, (_, i) => {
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
  assert.equal(slideHold({ kind: 'line', need: 9, words: 6 }), 2.5);
});

test('jump cuts are found where the source skips', () => {
  const j = jumpCuts(paceWords);
  assert.equal(j.length, 16);
  assert.equal(j[0], paceWords[20].start);
});

test('plain stretches change framing every few seconds, never over a card', () => {
  const beats = [{ layout: 'center', t0: 0, t1: 50, items: [] }, { layout: 'out', t0: 50, t1: 55, items: [{ kind: 'slide' }] }, { layout: 'center', t0: 55, t1: duration, items: [] }];
  const { punches } = planFraming({ words: paceWords, beats, duration });
  assert.ok(punches.length >= 8, `${punches.length} punches`);
  for (const p of punches) {
    assert.ok(p.z >= 1.1 && p.z <= 1.5);
    assert.ok(!(p.t0 < 55 && p.t1 > 50), 'a punch over the slide');
    assert.ok(p.t0 >= 2.4, 'a punch inside the intro');
  }
  for (let i = 1; i < punches.length; i++) assert.ok(punches[i].t0 >= punches[i - 1].t1);
  const r = paceReport({ beats, punches, words: paceWords, duration, intro: true });
  assert.ok(r.longestStill <= 7.5, `still ${r.longestStill}`);
  assert.ok(r.eventsPerMin >= 8, `${r.eventsPerMin} a minute`);
});

test('two slides get 4 s of face between them', () => {
  const ev = [{ kind: 'slide', t: 10, need: 7 }, { kind: 'slide', t: 19, need: 5 }];
  spaceFullScreen(ev);
  assert.equal(ev[0].need, 5);
});

const SENT = ['there', 'is', 'a', 'business', 'store', 'you', 'can', 'go', 'shopping', 'today.'];
const planWords = Array.from({ length: 90 }, (_, i) => ({ word: SENT[i % 10], start: +(i * 0.4).toFixed(2), end: +(i * 0.4 + 0.35).toFixed(2), file: 'cam.mp4' }));
const icons = kitIcons();
const settings = longFormSettings({ name: 'Alex Sample', brand_name: 'Example Garden Co', long_form: { avoid_topics: ['lawsuit', 'court case'], no_dashes: true } });
const project = { shorts: 1, look: 'studio', settings };
const goodPlan = () => ({
  long: { keep: [{ from: 0, to: 89 }], chapters: [{ at: 0, title: 'The business store' }], title: 'There is a business store', description: 'You can go shopping for a business today.', cards: [{ kind: 'icon', at: 4, icon: 'store', label: 'Store' }] },
  shorts: [{ hook: 'There is a *business store*', beat: 'buying is shopping', landing: 'you can go shopping today', keep: [{ from: 0, to: 59 }], score: { c: 5, u: 4, e: 4, conf: 80 }, cards: [{ kind: 'title', from: 0, to: 4 }, { kind: 'icon', at: 14, icon: 'cart', label: 'Shop' }] }],
});

test('the kit icon list comes from icons.ts', () => {
  assert.ok(icons.length >= 30);
  for (const n of ['store', 'bank', 'key', 'receipt']) assert.ok(icons.includes(n), n);
  assert.ok(!icons.includes('ICONS'));
});

test('a good plan passes and does the cut math', () => {
  const r = checkPlan(goodPlan(), { words: planWords, project, icons });
  assert.deepEqual(r.errors, []);
  assert.ok(r.shorts[0].cut.duration >= SHORT_MIN && r.shorts[0].cut.duration <= 32, `duration ${r.shorts[0].cut.duration}`);
  assert.equal(r.long.chapters[0].t, 0);
});

test('a short that is too short, under the gates, with a made up icon, is refused', () => {
  const a = goodPlan();
  a.shorts[0].keep = [{ from: 0, to: 9 }];
  a.shorts[0].score = { c: 3, u: 4, e: 4, conf: 60 };
  a.shorts[0].cards.push({ kind: 'icon', at: 3, icon: 'rocketship', label: 'Go' });
  const r = checkPlan(a, { words: planWords, project, icons });
  const all = r.errors.join(' | ');
  assert.match(all, /after the tight cut/);
  assert.match(all, /score c is 3/);
  assert.match(all, /confidence 60/);
  assert.match(all, /rocketship/);
});

test('wrong number of shorts, a range off the end, a range across files', () => {
  const a = goodPlan();
  a.shorts.push({ ...a.shorts[0], keep: [{ from: 80, to: 120 }] });
  const w2 = planWords.map((w, i) => (i >= 50 ? { ...w, file: 'other.mp4' } : w));
  const r = checkPlan(a, { words: w2, project, icons });
  const all = r.errors.join(' | ');
  assert.match(all, /asked for 1, got 2/);
  assert.match(all, /outside the transcript/);
  assert.match(all, /crosses from one file into another/);
});

test('the long video never reorders, never keeps an avoided topic, has no dashes', () => {
  const a = goodPlan();
  a.long.keep = [{ from: 40, to: 60 }, { from: 10, to: 20 }];
  a.long.title = 'A well-known store';
  const w2 = planWords.map((w, i) => (i === 45 ? { ...w, word: 'lawsuit' } : w));
  const r = checkPlan(a, { words: w2, project, icons });
  const all = r.errors.join(' | ');
  assert.match(all, /no reordering/);
  assert.match(all, /never keeps \(lawsuit, court case\)/);
  assert.match(all, /no hyphens or dashes/);
});

test('hooks: the speaker\'s own words, stars closed, letterbox at most 6 words', () => {
  assert.deepEqual(hookProblems('There is a *business store*', 'there is a business store', 'studio'), []);
  assert.ok(hookProblems('There is a *business store', 'there is a business store', 'studio').some((e) => /unclosed/.test(e)));
  assert.ok(hookProblems('Unlock passive income secrets now', 'there is a business store', 'studio').some((e) => /own words/.test(e)));
  assert.ok(hookProblems('there is a business store you can go', 'there is a business store you can go', 'letterbox').some((e) => /allows 6/.test(e)));
});

test('the transcript carries word indexes the planner can quote', () => {
  const t = formatTranscript(planWords.slice(0, 20));
  assert.match(t, /## file: cam\.mp4/);
  assert.match(t, /\[0\] there/);
  assert.match(t, /\[6\] can/);
  assert.match(t, /\[\.\.9\]/);
});

test('parseAnswer reads JSON out of chatter', () => {
  assert.deepEqual(parseAnswer('Here you go:\n{"a": 1}\nThanks'), { a: 1 });
  assert.throws(() => parseAnswer('no json here'));
});

test('applySpell joins a split brand name into one caption word', () => {
  const cw = [{ word: 'go', start: 0, end: 0.2, gi: 10 }, { word: 'biz,', start: 0.2, end: 0.4, gi: 11 }, { word: 'buy,', start: 0.4, end: 0.6, gi: 12 }, { word: 'sell,', start: 0.6, end: 0.8, gi: 13 }, { word: 'now', start: 0.9, end: 1, gi: 14 }];
  const out = applySpell(cw, [{ from: 11, to: 13, text: 'ExampleMart' }]);
  assert.deepEqual(out.map((w) => w.word), ['go', 'ExampleMart,', 'now']);
  assert.equal(out[1].end, 0.8);
});

test('the prompt names the rules and, on a redo, the note', () => {
  const p = buildPrompt({ project: { shorts: 2, look: 'letterbox', settings }, words: planWords.slice(0, 10), marks: {}, icons, prevPlan: { long: {} }, notes: { short2: 'start on the store line' } });
  assert.match(p, /exactly 2 entries/);
  assert.match(p, /6 words or fewer/);
  assert.match(p, /lawsuit, court case/);
  assert.match(p, /Alex Sample/);
  assert.match(p, /short2: start on the store line/);
});

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODULE = path.dirname(HERE);
const fixture = {
 "text": "Most garden centers lose money in July and nobody tells them why. I spent twelve years running one, so I know the feeling. Here is what changed everything for us. We stopped discounting the plants people already wanted. Instead we raised the price on the best sellers by ten percent. Nobody complained, and our margin went up that same week. Then we took that money and paid our best staff more. They stayed through the slow season for the first time. That one change gave us steadier cash than any sale ever did. The big box stores cannot copy a team that knows every plant. So the next time you reach for a discount, raise a price instead. Try it on three plants this weekend and watch what happens.",
 "answer": {
  "long": {
   "keep": [
    {
     "from": 0,
     "to": 128,
     "why": "the whole talk"
    }
   ],
   "chapters": [
    {
     "at": 0,
     "title": "Why July hurts"
    }
   ],
   "title": "Raise a price instead of running a sale",
   "description": "Most garden centers lose money in July. Here is the one change that gave us steadier cash. Try it on three plants this weekend.",
   "cards": [
    {
     "kind": "icon",
     "at": 41,
     "icon": "tag",
     "label": "Raise prices"
    },
    {
     "kind": "icon",
     "at": 66,
     "icon": "people",
     "label": "Pay staff"
    }
   ]
  },
  "shorts": [
   {
    "hook": "We stopped *discounting*",
    "beat": "raise prices on best sellers instead of discounting",
    "landing": "Nobody complained, and our margin went up that same week.",
    "keep": [
     {
      "from": 30,
      "to": 92
     }
    ],
    "score": {
     "c": 5,
     "u": 4,
     "e": 4,
     "conf": 82
    },
    "cards": [
     {
      "kind": "title",
      "from": 30,
      "to": 33
     },
     {
      "kind": "icon",
      "at": 41,
      "icon": "tag",
      "label": "Ten percent"
     },
     {
      "kind": "icon",
      "at": 66,
      "icon": "people",
      "label": "Pay staff"
     }
    ]
   }
  ]
 }
};
let yamlOk = true;
try { await import('yaml'); } catch { yamlOk = false; }

function timed(text) {
  const out = [];
  let t = 0.5;
  for (const w of text.split(/\s+/).filter(Boolean)) {
    out.push({ word: w, start: +t.toFixed(2), end: +(t + 0.33).toFixed(2), file: 'talk.mp4' });
    t += /[.?!]$/.test(w) ? 1.1 : 0.4;
  }
  return out;
}

test('plan.mjs turns a transcript and a saved answer into the edit, the shorts and the beats', { skip: !yamlOk && 'the yaml package is not installed (npm install)' }, () => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-plan-'));
  try {
    const dir = path.join(cache, 'example', 'long-form', 'garden-test');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify({ id: 'garden-test', client: 'example', look: 'ink', shorts: 1, files: [] }));
    const words = timed(fixture.text);
    fs.writeFileSync(path.join(dir, 'words.json'), JSON.stringify(words));
    fs.writeFileSync(path.join(dir, 'marks.json'), '{}');
    const answer = path.join(cache, 'answer.txt');
    fs.writeFileSync(answer, `Here is the plan.\n${JSON.stringify(fixture.answer)}\n`);
    const r = spawnSync(process.execPath, [path.join(MODULE, 'plan.mjs'), 'garden-test', '--client', 'example'], {
      encoding: 'utf8', env: { ...process.env, PUBLICIST_CACHE_DIR: cache, LONG_FORM_PLANNER_REPLAY: answer, PUBLICIST_CLIENT: 'example' },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /PROGRESS 1\.000 Planned a \d+ s video and 1 short/);
    const long = JSON.parse(fs.readFileSync(path.join(dir, 'edit.long.json'), 'utf8'));
    const shorts = JSON.parse(fs.readFileSync(path.join(dir, 'edit.shorts.json'), 'utf8'));
    assert.equal(long.title, fixture.answer.long.title);
    assert.ok(long.duration > 30 && long.duration < words.at(-1).end, `long ${long.duration}`);
    assert.ok(long.segments.length >= 1 && long.segments.every((g) => g.file === 'talk.mp4' && g.frames > 0));
    assert.equal(long.chapters[0].t, 0);
    assert.equal(shorts.length, 1);
    assert.ok(shorts[0].duration >= 18 && shorts[0].duration <= 32, `short ${shorts[0].duration}`);
    for (const f of ['beats.long.json', 'beats.short.1.json', 'words.long.json', 'words.short.1.json', 'plan.state.json']) assert.ok(fs.existsSync(path.join(dir, f)), f);
    const prompt = fs.readFileSync(path.join(dir, 'plan.prompt.txt'), 'utf8');
    assert.match(prompt, /Alex Sample/);
    assert.match(prompt, /garden centers/);
    assert.match(prompt, /no hyphens/i);
    const again = spawnSync(process.execPath, [path.join(MODULE, 'plan.mjs'), 'garden-test', '--client', 'example'], { encoding: 'utf8', env: { ...process.env, PUBLICIST_CACHE_DIR: cache, LONG_FORM_PLANNER_REPLAY: '/nonexistent', PUBLICIST_CLIENT: 'example' } });
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /The edit is planned/);
  } finally { fs.rmSync(cache, { recursive: true, force: true }); }
});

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

function room(sr, secs, seed = 7) {
  let s = seed; const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  const x = new Float32Array(sr * secs);
  let t = 0;
  while (t < x.length) {
    const on = Math.floor(sr * (0.15 + Math.abs(rnd()) * 0.5)), off = Math.floor(sr * (0.05 + Math.abs(rnd()) * 0.4));
    const amp = 0.2 + Math.abs(rnd()) * 0.6;
    for (let i = t; i < Math.min(x.length, t + on); i++) x[i] = amp * rnd();
    t += on + off;
  }
  return x;
}

test('fft round trip', () => {
  const re = Float64Array.from([1, 2, 3, 4, 0, -1, 5, 2]), im = new Float64Array(8);
  const keep = Float64Array.from(re);
  fft(re, im); fft(re, im, true);
  for (let i = 0; i < 8; i++) assert.ok(Math.abs(re[i] - keep[i]) < 1e-9);
});

test('xcorr finds a plain shift', () => {
  const a = Float64Array.from([0, 0, 0, 1, 2, 1, 0, 0]), b = Float64Array.from([1, 2, 1]);
  const { c, zero } = xcorr(a, b);
  let best = -Infinity, at = 0;
  for (let k = -zero; k < a.length; k++) if (c[k + zero] > best) { best = c[k + zero]; at = k; }
  assert.equal(at, 3);
});

test('envelope is per block and only rises', () => {
  const e = envelope(Float32Array.from([0, 0, 1, 1, 0, 0, 1, 1]), 8, 4);
  assert.deepEqual([...e], [0, 1, 0, 1]);
});

test('second camera that started 3.25 s late, different level, own noise', () => {
  const sr = 4000, a = room(sr, 60);
  const lag = 3.25, b = new Float32Array(sr * 50);
  let s = 3; const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  for (let i = 0; i < b.length; i++) b[i] = 0.5 * a[i + Math.round(lag * sr)] + 0.05 * rnd();
  const r = findOffset(a, b, sr, { maxLag: 30 });
  assert.ok(Math.abs(r.offset - lag) < 0.002, `offset ${r.offset}`);
  assert.equal(r.synced, true);
});

test('camera that started first gives a negative offset', () => {
  const sr = 4000, a = room(sr, 40, 11), lag = 1.5;
  const b = new Float32Array(sr * 45);
  for (let i = 0; i < a.length; i++) b[i + Math.round(lag * sr)] = 0.8 * a[i];
  const r = findOffset(a, b, sr, { maxLag: 10 });
  assert.ok(Math.abs(r.offset + lag) < 0.002, `offset ${r.offset}`);
});

test('two unrelated takes are not synced', () => {
  const sr = 4000;
  const r = findOffset(room(sr, 40, 1), room(sr, 40, 99), sr, { maxLag: 10 });
  assert.equal(r.synced, false, `confidence ${r.confidence}`);
});

test('pcm16 decodes little endian', () => {
  const b = Buffer.alloc(4); b.writeInt16LE(16384, 0); b.writeInt16LE(-32768, 2);
  assert.deepEqual([...pcm16(b)], [0.5, -1]);
});

const REAL = process.env.LONG_FORM_SYNC_SAMPLE || '';
test('real footage: a late started copy lines up', { skip: !REAL || !fs.existsSync(REAL) }, () => {
  const pcm = (ss, t) => pcm16(execFileSync('ffmpeg', ['-v', 'error', '-ss', String(ss), '-t', String(t), '-i', REAL, '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { maxBuffer: 1 << 26 }));
  const a = pcm(0, 31), b = pcm(4.2, 25);
  const r = findOffset(a, b, 8000, { maxLag: 20 });
  assert.ok(Math.abs(r.offset - 4.2) < 0.01, `offset ${r.offset}`);
  assert.equal(r.synced, true);
});

function talk(text, pace = 0.4) {
  const lw = text.split(/\s+/).filter(Boolean).map((word, gi) => ({ gi, word, start: +(gi * pace).toFixed(3), end: +(gi * pace + pace * 0.75).toFixed(3) }));
  const words = lw.map((w) => ({ ...w, word: w.word.replace(/[.,?!]+$/, '') }));
  return { lw, words, duration: lw.length * pace };
}
const filler = (n, tag) => Array.from({ length: n }, (_, s) => Array.from({ length: 10 }, (_, k) => `${tag}${s}x${k}${k === 9 ? '.' : ''}`).join(' ')).join(' ');
const STORY = 'Look at Acme. In 2017 it looked like a classic sell. Initech was coming for them. The founders sold to Globex for $3.35 billion. Two years later the IPO valued it near $8.8 billion. Why? 66% of sales came from repeat orders. Two years later the prize was worth two and a half times what it paid.';
const goodPick = (over = {}) => ({ name: 'acme', pieces: [{ start: 0, end: 99 }], hook: 'A0x0 a0x1', landing_line: 'x', why: 'y', scores: { hook: 5, completeness: 5, understandability: 5, editing: 5 }, confidence: 90, ...over });

test('the reading time and busy rules are the ones vert.mjs cuts with', () => {
  assert.equal(readNeed(1), 2.6);
  assert.equal(readNeed(10), 4);
  assert.equal(BUSY_PER_MIN, 13);
  assert.equal(visualWordCount({ kind: 'stamp', text: 'We passed', sub: "Don't sell." }), 4);
  const { words } = talk(filler(12, 'a'));
  const seg = rangeSeg(words, 0, 99, true, 48).seg;
  const short = placeVisuals(words, [seg], [{ at: 'a0x0 a0x1', end: 'a0x4 a0x5', kind: 'stamp', text: 'One two' }]);
  assert.equal(short.short.length, 1);
  assert.match(short.short[0], /needs 2\.6 s/);
  const fine = placeVisuals(words, [seg], [{ at: 'a0x0 a0x1', hold: 3, kind: 'stamp', text: 'One two' }]);
  assert.deepEqual(fine.short, []);
  assert.equal(fine.visuals[0].t0, 0);
});

test('sentence edges: a start or end a few words off is moved, a lead in word may be skipped, mid sentence is refused', () => {
  const { lw } = talk(`One two three four. So here is the next line now. And a third one ends here. ${Array.from({ length: 24 }, (_, k) => `tail${k}`).join(' ')}.`);
  const map = sentenceMap(lw);
  assert.deepEqual(fixEdges(lw, map, 4, 10), { start: 4, end: 10, moved: [], unverified: false });
  assert.equal(fixEdges(lw, map, 5, 10).start, 5);
  const fx = fixEdges(lw, map, 6, 8);
  assert.equal(fx.start, 4); assert.equal(fx.end, 10); assert.equal(fx.moved.length, 2);
  assert.match(fixEdges(lw, map, 11, 28).error, /not the end of a sentence/);
  assert.match(fixEdges(lw, map, 28, 40).error, /not the start of a sentence/);
});

test('where the transcript has no full stops an edge cannot be proven: it is flagged, and a dangling word is still refused', () => {
  const { lw } = talk(`First line ends here. ${Array.from({ length: 50 }, (_, k) => (k === 20 ? 'the' : `run${k}`)).join(' ')} done.`);
  const map = sentenceMap(lw);
  assert.equal(map.blind[10], true); assert.equal(map.blind[1], false);
  assert.equal(fixEdges(lw, map, 4, 15).unverified, true);
  assert.match(fixEdges(lw, map, 4, 24).error, /not the end/);
  assert.match(fixEdges(lw, map, 25, 54).error, /not the start/);
  const so = talk(`First line ends here. ${Array.from({ length: 50 }, (_, k) => (k === 20 ? 'So' : `run${k}`)).join(' ')} done.`);
  assert.equal(fixEdges(so.lw, sentenceMap(so.lw), 25, 54).unverified, true);
});

test('range words are made longer until vert.mjs finds exactly that range', () => {
  const { words } = talk('So here is the thing today. Other words go between them now. So here is the thing tomorrow. And that is the end of it. More words follow after that. And that is the end of it.');
  const W = normWords(words);
  const ph = rangePhrases(words, 12, 24);
  assert.equal(findPhrase(W, ph.first, 0), 12);
  assert.ok(ph.first.split(' ').length > 3);
  const j = findPhrase(W, ph.last, 12) + ph.last.split(' ').length - 1;
  assert.equal(j, 24);
  const late = rangePhrases(words, 25, 36);
  assert.equal(findPhrase(W, late.last, 25) + late.last.split(' ').length - 1, 36);
  assert.equal(late.last.split(' ').length, 3);
});

test('picks: length, overlap, the gates and sentence edges are enforced by code', () => {
  const t = talk(filler(40, 'a'));
  const ctx = { words: t.words, lw: t.lw, duration: t.duration, count: 6 };
  const ok = checkPicks({ clips: [goodPick()] }, ctx);
  assert.deepEqual(ok.errors, []);
  assert.ok(ok.clips[0].seconds >= 40 && ok.clips[0].seconds <= 40.3);
  assert.equal(ok.clips[0].edges, 'checked');
  assert.match(ok.clips[0].ranges[0], />>/);
  const [a, b] = ok.clips[0].ranges[0].split(' >> ');
  const W = normWords(t.words);
  assert.equal(findPhrase(W, a, 0), 0);
  assert.equal(findPhrase(W, b, 0) + b.split(' ').length - 1, 99);

  assert.match(checkPicks({ clips: [goodPick({ pieces: [{ start: 0, end: 49 }] })] }, ctx).errors[0], /runs 20\.\d s; a clip is 35 to 60 s/);
  assert.match(checkPicks({ clips: [goodPick({ pieces: [{ start: 0, end: 199 }] })] }, ctx).errors[0], /runs 80\.\d s/);
  assert.match(checkPicks({ clips: [goodPick({ confidence: 70 })] }, ctx).errors[0], /confidence 70 is under the gate of 75/);
  assert.match(checkPicks({ clips: [goodPick({ scores: { hook: 5, completeness: 3, understandability: 5, editing: 5 } })] }, ctx).errors[0], /completeness 3 is under the gate/);
  assert.match(checkPicks({ clips: [goodPick({ scores: { hook: 3, completeness: 5, understandability: 5, editing: 5 } })] }, ctx).errors[0], /hook 3 is under the gate of 4/);
  assert.match(checkPicks({ clips: [goodPick({ hook: 'We made $60 million' })] }, ctx).errors[0], /the number 60/);

  const three = checkPicks({ clips: [goodPick({ name: 'low', confidence: 80 }), goodPick({ name: 'high', pieces: [{ start: 50, end: 149 }], hook: 'A5x0', confidence: 95 }), goodPick({ name: 'free', pieces: [{ start: 200, end: 299 }], hook: 'A20x0' })] }, ctx);
  assert.deepEqual(three.clips.map((c) => c.name), ['high', 'free']);
  assert.match(three.errors.join(), /low: overlaps high/);

  const moved = checkPicks({ clips: [goodPick({ pieces: [{ start: 3, end: 98 }] })] }, ctx);
  assert.deepEqual(moved.clips[0].pieces, [[0, 99]]);
  assert.equal(moved.clips[0].notes.length, 2);
  const two = checkPicks({ clips: [goodPick({ pieces: [{ start: 0, end: 39 }, { start: 200, end: 259 }] })] }, ctx);
  assert.equal(two.clips[0].ranges.length, 2); assert.ok(Math.abs(two.clips[0].seconds - 40) < 0.5);
  assert.match(checkPicks({ clips: [goodPick({ pieces: [{ start: 200, end: 259 }, { start: 0, end: 39 }] })] }, ctx).errors[0], /video's order/);
  assert.equal(LEN.min, 35); assert.equal(LEN.max, 60);
});

test('a graphic may only show what the speaker says: numbers, names and units are checked against the words', () => {
  const { lw } = talk(STORY);
  const said = spokenIn(lw);
  const check = (g) => groundText(textFields(g), said);
  assert.deepEqual(check({ kind: 'number', value: '66%', label: 'of sales came from repeat orders' }), []);
  assert.deepEqual(check({ kind: 'number', value: '2.5x', label: 'what it paid' }), []);
  assert.deepEqual(check({ kind: 'bars', bars: [{ label: 'bought it for', value: 3.35, show: '$3.35B' }, { label: 'IPO, two years later', value: 8.8, show: '$8.8B' }] }), []);
  assert.deepEqual(check({ kind: 'stamp', text: 'Coming for them', sub: 'A classic sell' }), []);
  assert.match(check({ kind: 'number', value: '70%', label: 'of sales' })[0], /the number 70 .* not something the speaker says/);
  assert.match(check({ kind: 'number', value: '$3.35M', label: 'sold to Globex' })[0], /never says "million"/);
  assert.match(check({ kind: 'line', text: 'It beat Hooli on repeat sales.' })[0], /the name "Hooli"/);
  assert.match(check({ kind: 'line', text: 'Subscriptions quietly compound forever.' })[0], /these words are not the speaker's/);
  assert.match(check({ kind: 'stamp', text: 'Sold', sub: 'Acme - Globex' })[0], /dash/);
});

function clipFixture() {
  const t = talk(`${filler(2, 'a')} We sold Acme for 66 million dollars that year. ${filler(8, 'b')}`);
  const clip = { name: 'auto-x', pieces: [[0, 99]], segs: [rangeSeg(t.words, 0, 99, true, t.duration).seg], seconds: 40, hook: 'h' };
  return { ...t, clip };
}
const stamps = (ats) => ats.map((at, k) => ({ kind: 'stamp', at, hold: 3, text: `B${k}x0` }));

test('graphics: reading time is enforced with vert.mjs maths, then the graphic that cannot be read is dropped', () => {
  const { words, lw, clip } = clipFixture();
  const ans = { graphics: [
    { kind: 'number', at: 23, end: 30, value: '66', label: 'million dollars', logo: 'acme' },
    { kind: 'line', at: 30, end: 34, text: 'B0x0 b0x1 b0x2 b0x3 b0x4 b0x5 b0x6 b0x7 b0x8' },
    ...[40, 50, 60, 70, 80].map((at, k) => ({ kind: 'stamp', at, hold: 3, text: `B${k + 2}x0` })),
  ] };
  const res = checkGraphics(ans, { clip, words, lw, logos: new Set(['acme']) });
  assert.deepEqual(res.items[0].errors, []);
  assert.match(res.items[1].errors.join(), /is up 1\.[0-9] s and needs 3\.7 s to read \(9 words\)/);
  assert.match(problemsOf(res)[0], /^graphic 2 \(line /);
  const fin = finalize(res, { clip, words, logos: new Set(['acme']) });
  assert.equal(fin.ok, true);
  assert.equal(fin.count, 6);
  assert.match(fin.dropped[0], /^line /);
  assert.deepEqual(fin.logos, ['acme']);
  const placed = placeVisuals(words, clip.segs, fin.file);
  assert.deepEqual(placed.short, []);
  assert.ok(placed.perMin <= BUSY_PER_MIN);
  assert.equal(typeof fin.file[0].at, 'string');
  assert.equal(fin.file[0].logo, 'acme');
});

test('graphics: a number or a logo the speaker never says is refused, a missing logo comes off, and the board limits hold', () => {
  const { words, lw, clip } = clipFixture();
  const bad = checkGraphics({ graphics: [
    { kind: 'number', at: 23, hold: 3, value: '80', label: 'million dollars' },
    { kind: 'stamp', at: 40, hold: 3, text: 'B2x0', logo: 'initech' },
    { kind: 'stamp', at: 50, hold: 3, text: 'A very long stamp of words' },
    { kind: 'line', at: 60, hold: 4, text: 'B4x0 b4x1', mark: 'not in it' },
    { kind: 'bars', at: 70, hold: 4, bars: [{ label: 'B5x0', value: 1, show: '66' }, { label: 'B5x1', value: 1, show: '66' }, { label: 'B5x2', value: 9, show: '66' }] },
    { kind: 'stamp', at: 65, hold: 3, text: 'B4x5' },
    { kind: 'blob', at: 90 },
  ] }, { clip, words, lw, logos: new Set(['acme']) });
  assert.match(bad.items[0].errors.join(), /the number 80/);
  assert.match(bad.items[1].errors.join(), /logo "initech": the speaker does not name that company/);
  assert.match(bad.items[2].errors.join(), /up to 3 words/);
  assert.match(bad.items[3].errors.join(), /mark "not in it" is not an exact part/);
  assert.match(bad.items[4].errors.join(), /not to scale/);
  assert.match(bad.items[5].errors.join(), /must be later than the graphic before it/);
  assert.match(bad.items[6].errors.join(), /kind must be one of/);
  assert.match(bad.soft.join(), /names acme in this clip but no graphic carries its logo/);
  assert.equal(finalize(bad, { clip, words, logos: new Set(['acme']) }).ok, false);

  const noLogo = checkGraphics({ graphics: [{ kind: 'number', at: 23, hold: 3, value: '66', label: 'million dollars', logo: 'acme' }, ...stamps([40, 50, 60, 70])], companies: { acme: 'Acme Corporation' } }, { clip, words, lw, logos: new Set() });
  assert.deepEqual(noLogo.needLogos, ['acme']);
  const stripped = finalize(noLogo, { clip, words, logos: new Set() });
  assert.equal(stripped.ok, true); assert.equal(stripped.file[0].logo, undefined);
  assert.match(stripped.notes.join(), /no logo on file for "acme"/);

  assert.equal(finalize(checkGraphics({ graphics: stamps([30, 40, 50, 60]) }, { clip, words, lw }), { clip, words }).ok, false);
  const many = finalize(checkGraphics({ graphics: stamps([10, 30, 40, 50, 60, 70, 80, 90]).map((g, k) => ({ ...g, text: k ? `B${k - 1}x0` : 'A1x0' })) }, { clip, words, lw }), { clip, words });
  assert.equal(many.ok, true); assert.equal(many.count, GRAPHICS.max);
});

test('graphics: one at a time, and each is written with words vert.mjs finds at the right place', () => {
  const t = talk(`Two years later we sold. ${filler(2, 'a')} Two years later we bought. ${filler(8, 'b')}`);
  const clip = { name: 'auto-y', pieces: [[0, 99]], segs: [rangeSeg(t.words, 0, 99, true, t.duration).seg], seconds: 40, hook: 'h' };
  const res = checkGraphics({ graphics: [
    { kind: 'stamp', at: 25, hold: 30, text: 'We bought' },
    ...stamps([40, 50, 60, 70, 80]),
  ] }, { clip, words: t.words, lw: t.lw });
  assert.deepEqual(problemsOf(res), []);
  assert.equal(res.items[0].end, 40);
  assert.equal(res.items[0].hold, undefined);
  assert.ok(res.items[0].t1 <= res.items[1].t0);
  const file = toFile(res.items, t.words, clip.segs);
  assert.equal(file[0].at.toLowerCase(), 'two years later we bought');
  assert.equal(file[1].at.split(' ').length, 2);
  const placed = placeVisuals(t.words, clip.segs, file);
  assert.equal(placed.visuals[0].t0, +(t.words[25].start - 0.08).toFixed(3));
  assert.equal(placed.visuals[0].t1, +(t.words[40].start - 0.1).toFixed(3));
});

test('the long video\'s own slides count on the board: a sliver between two graphics is called out', () => {
  const { words, lw, clip } = clipFixture();
  const plan = { beats: [{ t0: 16, t1: 21, items: [{ kind: 'slide', src: 's.jpg' }] }, { t0: 100, t1: 104, items: [{ kind: 'slide', src: 'out.jpg' }] }], overlays: [{ kind: 'line', t0: 30, t1: 33, text: 'A key line' }, { kind: 'hook', t0: 0, t1: 9 }] };
  const events = boardEvents(plan, clip.segs);
  assert.deepEqual(events.map((e) => e.what), ['slide', 'key line card: A key line']);
  assert.equal(events[0].dense, false);
  const res = checkGraphics({ graphics: [{ kind: 'stamp', at: 30, end: 50, text: 'B0x1' }, ...stamps([60, 70, 80, 90])] }, { clip, words, lw, events });
  assert.equal(res.items[0].end, 53);
  assert.ok(res.items[0].t1 >= 21);
  assert.doesNotMatch(res.soft.join(), /slide shows for only/);
  assert.match(res.soft.join(), /key line card shows for only 1\.\d s/);
  const lead = checkGraphics({ graphics: [{ kind: 'stamp', at: 41, hold: 6, text: 'B1x1' }, ...stamps([60, 70, 80, 90])] }, { clip, words, lw, events: [{ t0: 16.2, t1: 21, what: 'slide' }] });
  assert.equal(lead.items[0].at, 40);
  assert.doesNotMatch(lead.soft.join(), /shows for only/);
  assert.doesNotMatch(res.soft.join(), /nothing is on the board/);
  const sparse = checkGraphics({ graphics: stamps([5, 12, 20, 28, 90]) }, { clip, words, lw });
  assert.match(sparse.soft.join(), /nothing is on the board for 2\d s \(from 1\d s into the clip\)/);
});

test('the prompts carry word numbers, the rules and the logos on file; styles rotate', () => {
  const t = talk(filler(12, 'a'));
  const p = buildPickPrompt({ lw: t.lw, title: 'T', count: 6 });
  assert.match(p, /\[0\.0s\] 0:a0x0 1:a0x1/);
  assert.match(p, /35 to 60 seconds/);
  const g = buildGraphicsPrompt({ clip: { pieces: [[0, 99]], seconds: 40, hook: 'H' }, lw: t.lw, logos: ['acme'], title: 'T', events: [{ t0: 4, t1: 8, what: 'slide' }] });
  assert.match(g, /Logos already on file: acme/);
  assert.match(g, /5 to 7 graphics/);
  assert.match(g, /- slide, from word 10 to word 20/);
  assert.doesNotMatch(p + g, /—|–/);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((k) => styleFor(k)), ['stack', 'letterbox', 'room', 'push', 'cutout', 'stack']);
  assert.equal(styleFor(3, 'room'), 'room');
});

function png(w, h, fn) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(fn(x, y), y * (w * 4 + 1) + 1 + x * 4);
  const chunk = (kind, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(kind, 4, 'latin1'); data.copy(b, 8); b.writeUInt32BE(zlib.crc32 ? zlib.crc32(b.subarray(4, 8 + data.length)) : 0, 8 + data.length); return b; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('a logo file is opened and looked at before it is used: an error page, an empty or a flat picture is refused', () => {
  const mark = png(200, 80, (x, y) => (x > 40 && x < 160 && y > 20 && y < 60 ? [220, 30, 40, 255] : [0, 0, 0, 0]));
  assert.deepEqual(decodePng(mark).data.subarray((30 * 200 + 100) * 4, (30 * 200 + 100) * 4 + 4), Buffer.from([220, 30, 40, 255]));
  assert.equal(pngLooksLikeLogo(mark).ok, true);
  assert.match(pngLooksLikeLogo(Buffer.from('<!doctype html><html><body>404 Not Found: the file does not exist</body></html>')).why, /not a PNG/);
  assert.match(pngLooksLikeLogo(png(200, 80, () => [0, 0, 0, 0])).why, /empty/);
  assert.match(pngLooksLikeLogo(png(200, 80, () => [255, 255, 255, 255])).why, /flat block/);
  assert.match(pngLooksLikeLogo(png(40, 10, () => [9, 9, 9, 255])).why, /too small/);
});

test('the first frame carries the hook, and a slide with small type never plays bare', () => {
  const { words, lw, clip } = clipFixture();
  assert.equal(checkGraphics({ graphics: stamps([5, 40, 50, 60, 70]).map((g, k) => (k ? g : { ...g, text: 'A0x5' })) }, { clip, words, lw }).items[0].at, 0);
  assert.equal(checkGraphics({ graphics: stamps([15, 40, 50, 60, 70]).map((g, k) => (k ? g : { ...g, text: 'A1x5' })) }, { clip, words, lw }).items[0].at, 15);
  const plan = { beats: [{ t0: 16, t1: 24, items: [{ kind: 'slide', src: '/x/slides/g-07.jpg' }] }, { t0: 30, t1: 33, items: [{ kind: 'slide', src: '/x/slides/g-08.jpg' }] }] };
  const texts = [{ slide: 7, text: Array.from({ length: 20 }, (_, k) => `word${k}`).join(' | ') }, { slide: 8, text: 'Same decision. | Opposite outcomes.' }];
  const events = boardEvents(plan, clip.segs, texts);
  assert.deepEqual(events.map((e) => e.dense), [true, false]);
  assert.match(buildGraphicsPrompt({ clip, lw, events, title: 'T' }), /, from word 40 to word 60 {2}\(SMALL TYPE: cover it\)/);
  const ans = { graphics: [{ kind: 'stamp', at: 30, hold: 3.5, text: 'B0x1' }, ...stamps([62, 70, 80, 90])] };
  const res = checkGraphics(ans, { clip, words, lw, events });
  assert.match(res.soft.join(), /slide with small type shows for 8\.0 s from 16 s into the clip/);
  const fin = finalize(res, { clip, words, events });
  assert.equal(fin.ok, true);
  assert.equal(typeof fin.file[0].end, 'string');
  const placed = placeVisuals(words, clip.segs, fin.file);
  assert.ok(placed.visuals[0].t1 >= 24 && placed.visuals[0].t1 <= placed.visuals[1].t0);
  assert.doesNotMatch(fin.notes.join(), /small type/);
  assert.match(checkGraphics({ graphics: [{ kind: 'list', at: 30, hold: 8, items: ['B0x1', 'B0x2', 'B0x3', 'B0x4', 'B0x5'] }] }, { clip, words, lw }).items[0].errors.join(), /2 to 4 items/);
});
