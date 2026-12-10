import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { faceProblem, calmProblem, wordsFit, nextKeepStyle, REACH, thumbSettings, cssUrl, ttfFrom, DEFAULT_FONTS, paidAt, problemsOf, assignFaces, emotionsOnOffer } from '../lib.mjs';
import { pythonBin } from '../../../lib/env.mjs';

const THUMB_PY = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'thumbs.py');
const face = { box: [1200, 330, 200, 240], jaw: 0.05, gap: 0.01, yaw: 3, away: 0.1 };

test('the cutout must keep the hair: its top sits a tenth of a face above the hairline', () => {
  assert.equal(faceProblem(face, { hair_top: 290, reach: 1.5, hand: 0 }), null);
  assert.equal(faceProblem(face, { hair_top: 320, reach: 1.5, hand: 0 }), 'the cutout lost the hair');
});

test('an arm held out is refused; a hand up only on the calm research looks', () => {
  assert.equal(faceProblem(face, { hair_top: 290, reach: REACH + 0.1, hand: 0 }), 'an arm is held out');
  assert.equal(faceProblem(face, { hair_top: 290, reach: 1, hand: 0.2 }), null);
  assert.equal(faceProblem(face, { hair_top: 290, reach: 1, hand: 0.2 }, { calm: true }), 'a hand is up');
});

test('the research looks want the speaker calm: not mid word, not turned away', () => {
  assert.equal(calmProblem(face), null);
  assert.equal(calmProblem({ ...face, jaw: 0.3 }), 'mid word');
  assert.equal(calmProblem({ ...face, yaw: 25 }), 'looking away');
  assert.equal(faceProblem({ ...face, gap: 0.08 }, { hair_top: 290, reach: 1, hand: 0 }, { calm: true }), 'mid word');
});

test('the scene words fit the left column: 3 lines at most, about 12 letters a line', () => {
  assert.ok(wordsFit([[['SAID', 'white'], ['NO', 'white'], ['TO', 'white']], [['$6', 'gold'], ['BILLION', 'gold']]]));
  assert.ok(!wordsFit([[['UNBELIEVABLY', 'white'], ['HUGE', 'gold']]]));
  assert.ok(!wordsFit([[['A', 'white']], [['B', 'white']], [['C', 'white']], [['D', 'gold']]]));
});

test('brand settings: the accent comes from the brand, the rest has defaults, the kept look rotates over the brand list', () => {
  const s = thumbSettings({ name: 'Alex Sample', voice: { house_rules: ['No hyphens or dashes used as punctuation.'] }, brand: { colors: { accent: '#E0A526' } } });
  assert.equal(s.colors.accent, '#E0A526');
  assert.equal(s.colors.bar, '#C8683C');
  assert.equal(s.introSeconds, 45);
  assert.equal(s.launchMinutes, 60);
  assert.equal(s.noDashes, true);
  assert.deepEqual(s.fonts, DEFAULT_FONTS);
  const t = thumbSettings({ thumbnails: { keep_styles: ['list', 'board'], bar_color: '1F4E79', fonts: { display: 'Bebas Neue' } } });
  assert.equal(t.colors.bar, '#1F4E79');
  assert.equal(t.fonts.display, 'Bebas Neue');
  assert.equal(nextKeepStyle(['list'], t.keepStyles), 'board');
});

test('fonts: the css2 address and the TTF link in its answer', () => {
  assert.equal(cssUrl('Permanent Marker'), 'https://fonts.googleapis.com/css2?family=Permanent+Marker&display=swap');
  assert.equal(cssUrl('Figtree', 800), 'https://fonts.googleapis.com/css2?family=Figtree:wght@800&display=swap');
  assert.equal(ttfFrom("src: url(https://fonts.gstatic.com/s/anton/v25/abc.ttf) format('truetype');"), 'https://fonts.gstatic.com/s/anton/v25/abc.ttf');
  assert.equal(ttfFrom("src: url(https://fonts.gstatic.com/s/anton/v25/abc.woff2) format('woff2');"), null);
});

const PY = pythonBin();
const FONT_DIR = process.env.THUMB_FONT_DIR || '';
const fontFiles = FONT_DIR && { display: path.join(FONT_DIR, 'Anton-400.ttf'), marker: path.join(FONT_DIR, 'PermanentMarker-400.ttf'), sans: path.join(FONT_DIR, 'Figtree-700.ttf'), sans_bold: path.join(FONT_DIR, 'Figtree-800.ttf') };
const canRender = fs.existsSync(PY) && fontFiles && Object.values(fontFiles).every((f) => fs.existsSync(f))
  && spawnSync(PY, ['-c', 'import PIL, numpy, scipy'], { encoding: 'utf8' }).status === 0;

test('every look renders a 1280x720 JPEG from a drawn stand in figure', { skip: canRender ? false : 'needs PUBLICIST_PYTHON with pillow, numpy and scipy, and THUMB_FONT_DIR with the fonts' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-thumb-test-'));
  try {
    const draw = `
from PIL import Image, ImageDraw
W, H = 1920, 1080
rgb = Image.new('RGB', (W, H), (90, 110, 100)); a = Image.new('L', (W, H), 0)
for im, fill in ((rgb, (200, 160, 130)), (a, 255)):
    d = ImageDraw.Draw(im)
    d.ellipse((1190, 290, 1410, 590), fill=fill)
    d.rounded_rectangle((1040, 560, 1560, 1080), 120, fill=fill)
rgb.save('${dir}/rgb.png'); a.save('${dir}/a.png')
bg = Image.new('RGB', (1344, 768), (20, 32, 26)); bg.save('${dir}/bg.png')`;
    assert.equal(spawnSync(PY, ['-c', draw], { encoding: 'utf8' }).status, 0);
    const env = { ...process.env, THUMB_FONTS: JSON.stringify(fontFiles), THUMB_COLORS: JSON.stringify({ accent: '#E0A526', bar: '#C8683C' }) };
    const box = [1200, 330, 200, 240];
    const specs = [
      ['click', { bg: `${dir}/bg.png`, rgb: `${dir}/rgb.png`, alpha: `${dir}/a.png`, lines: [[['SAID', 'white'], ['NO', 'white'], ['TO', 'white']], [['$6', 'gold'], ['BILLION', 'gold']]], glow: 'gold', logo: null, face: box }],
      ['board', { style: 'board', rgb: `${dir}/rgb.png`, alpha: `${dir}/a.png`, words: 'price higher', left_title: 'Three asks', left: ['Who buys?', 'What sells?', 'When?'], right_title: 'What we saw', right: [['Margin up', 'green'], ['Discounts', 'red'], ['Staff stay', 'ink']], face: box }],
      ['board', { style: 'proof', rgb: `${dir}/rgb.png`, alpha: `${dir}/a.png`, words: 'do the math', card_title: 'One plant', steps: [['$4', 'COST'], ['$12', 'PRICE'], ['66%', 'MARGIN']], face: box }],
      ['board', { style: 'list', rgb: `${dir}/rgb.png`, alpha: `${dir}/a.png`, words: 'four jobs', first: 'Set the prices', count: 4, caption: ['THE OWNER HAS', '4 JOBS'], face: box }],
    ];
    for (const [i, [toolName, spec]] of specs.entries()) {
      fs.writeFileSync(path.join(dir, `spec-${i}.json`), JSON.stringify(spec));
      const out = path.join(dir, `thumb-${i}.jpg`);
      const r = spawnSync(PY, [THUMB_PY, toolName, path.join(dir, `spec-${i}.json`), out], { encoding: 'utf8', env });
      assert.equal(r.status, 0, `${toolName} ${spec.style || 'scene'}: ${r.stderr}`);
      const info = JSON.parse(r.stdout.trim().split('\n').pop());
      assert.ok(Number.isFinite(info.hair_top), 'the tool reports the cutout top');
      const size = spawnSync(PY, ['-c', `from PIL import Image; print(*Image.open('${out}').size)`], { encoding: 'utf8' }).stdout.trim();
      assert.equal(size, '1280 720');
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const words = 'Groupon turned down $6 billion from Google. Ten years later it was worth less.'.split(' ').map((w, i) => ({ word: w, start: i * 0.4 }));
words.push({ word: 'Later', start: 50 }, { word: 'in', start: 50.3 }, { word: 'the', start: 50.6 }, { word: 'video', start: 51 });
const ok = { lines: [[['SAID', 'white'], ['NO', 'white'], ['TO', 'white']], [['$6', 'gold'], ['BILLION', 'gold']]], emotion: 'doubt', scene: 'A briefcase full of cash on a dark boardroom table under one spotlight.', glow: 'gold', logo: 'groupon', payoff: 'Groupon turned down $6 billion from Google', why: 'x' };
const ctx = { title: 'Sell or hold your business? Three questions decide it', words, emotions: ['doubt', 'grin'], logos: ['groupon'] };
const three = (o) => [{ ...ok, ...o }, { ...ok, scene: 'A bank vault door cracked open with gold light spilling out of it.' }, { ...ok, scene: 'Hundred dollar bills burning in a tall orange fire at night.' }];

test('the payoff must be said, word for word, in the intro', () => {
  assert.equal(paidAt('turned down $6 billion from Google', words), 0.4);
  assert.equal(paidAt('later in the video', words), null);
  assert.equal(paidAt('turned down seven billion', words), null);
  assert.deepEqual(problemsOf(three({}), ctx), []);
  assert.match(problemsOf(three({ payoff: 'he never says this at all' }), ctx).join('|'), /not something the speaker says/);
});

test('ideas: word count, gold, people in the scene, repeating the title, unknown face or logo', () => {
  const p = (o) => problemsOf(three(o), ctx).join('|');
  assert.match(p({ lines: [[['ONE', 'white']]] }), /2 to 5/);
  assert.match(p({ lines: [[['SELL', 'white'], ['NOW', 'white']]] }), /in gold/);
  assert.match(p({ scene: 'A man in a suit holding a briefcase full of cash at night.' }), /no people/);
  assert.match(p({ lines: [[['SELL', 'white'], ['BUSINESS', 'gold']], [['THREE', 'white'], ['QUESTIONS', 'white']]] }), /repeats the title/);
  assert.match(p({ emotion: 'shock' }), /emotion must be/);
  assert.match(p({ logo: 'enron' }), /not on file/);
  assert.match(p({ lines: [[['WELL-KNOWN', 'gold'], ['NO', 'white']]] }), /hyphens/);
});

test('faces: one per idea, never the same moment twice, weak emotions are not offered', () => {
  const picks = { doubt: [{ t: 131, score: 0.5 }, { t: 446, score: 0.4 }], grin: [{ t: 130, score: 0.8 }, { t: 517, score: 0.7 }], shock: [{ t: 471, score: 0.0 }] };
  assert.deepEqual(assignFaces([{ emotion: 'doubt' }, { emotion: 'grin' }, { emotion: 'doubt' }], picks).map((f) => f.t), [131, 517, 446]);
  assert.deepEqual(emotionsOnOffer(picks), ['doubt', 'grin']);
});

test('the look a video keeps rotates and never repeats the last one', async () => {
  const { nextKeepStyle, KEEP_STYLES } = await import('../lib.mjs');
  assert.equal(nextKeepStyle([]), 'board');
  assert.equal(nextKeepStyle(['board']), 'list');
  assert.equal(nextKeepStyle(['list', 'board']), 'proof');
  const seen = [];
  for (let i = 0; i < 9; i++) { const s = nextKeepStyle(seen); assert.notEqual(s, seen[0]); seen.unshift(s); }
  assert.deepEqual(new Set(seen.slice(0, 3)), new Set(KEEP_STYLES));
});

test('the planner prompts carry the brand: speaker, what wins, no dash rule only when the brand has it', async () => {
  const { buildPrompt, buildLessonPrompt } = await import('../lib.mjs');
  const { thumbSettings } = await import('../lib.mjs');
  const st = thumbSettings({ name: 'Alex Sample', voice: { house_rules: ['No hyphens or dashes used as punctuation.'] }, thumbnails: { what_wins: 'a big number wins here' } });
  const p = buildPrompt({ ...ctx, description: 'x', chapters: [] }, st);
  assert.match(p, /by Alex Sample/);
  assert.match(p, /a big number wins here/);
  assert.match(p, /no hyphens or dashes/);
  const loose = buildLessonPrompt({ ...ctx, description: 'x', chapters: [], transcript: 'x' }, thumbSettings({ long_form: { no_dashes: false } }));
  assert.doesNotMatch(loose, /no hyphens or dashes/);
  assert.match(problemsOf(three({ lines: [[['WELL-KNOWN', 'gold'], ['NO', 'white']]] }), { ...ctx, noDashes: false }).join('|') || 'none', /none/);
});

test('the count, the styles and the house rules are brand settings', async () => {
  const { thumbSlots, keepThumb, slotProblems } = await import('../lib.mjs');
  const house = thumbSettings({});
  assert.deepEqual(house.slots, ['scene', 'scene', 'scene', 'board', 'proof', 'list']);
  assert.equal(house.ideas, 3);
  assert.equal(keepThumb(house.slots, 'proof'), 5);
  assert.deepEqual(thumbSlots(['card', 'board'], 3), ['card', 'board', 'card']);
  const mine = thumbSettings({ thumbnails: { count: 3, styles: ['card', 'card', 'board'], keep_styles: ['board', 'list'], payoff_check: false, launch_swap: false } });
  assert.equal(mine.ideas, 2);
  assert.deepEqual(mine.keepStyles, ['board']);
  assert.equal(mine.payoffCheck, false);
  assert.equal(mine.launchSwap, false);
  assert.ok(slotProblems(mine).some((e) => /"card"/.test(e)));
  const ctx = { title: 'T', words: [], emotions: ['grin'], logos: [], count: 2, payoffCheck: false };
  const idea = { lines: [[['STOP', 'white'], ['NOW', 'gold']]], emotion: 'grin', scene: 'a quiet greenhouse at dawn with rows of empty clay pots', glow: 'gold', logo: null, payoff: 'not said' };
  assert.deepEqual(problemsOf([idea, { ...idea, scene: 'a bright market stall with crates of tomatoes under a striped awning' }], ctx), []);
  assert.ok(problemsOf([idea], ctx)[0].includes('exactly 2'));
});

test('a template style: sentence case, the payoff marked, the slots filled', async () => {
  const { thumbHtml, wordsHtml } = await import('../template.mjs');
  assert.equal(wordsHtml([[['STOP', 'white'], ['PRICING', 'white']], [['BY', 'white'], ['FEEL', 'gold']]], 'sentence'), '<span class="ln">Stop pricing</span><span class="ln">by <span class="pay">feel</span></span>');
  const html = thumbHtml({ lines: [[['A', 'gold']]], template: '<i>{{words}}</i>{{person}}', css: '.thumb{background:var(--paper)}', colors: { accent: '#1F5CFF' }, radius: 20 });
  assert.match(html, /<i><div class="words">/);
  assert.match(html, /--accent:#1F5CFF/);
  assert.match(html, /--radius:20px/);
});
