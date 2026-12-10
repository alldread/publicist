// The thumbnail layout rules (pure), the brand settings, the font lookup, and (when the python and the fonts are there)
// a real render of every look from a drawn stand in figure. Offline: the render test only uses fonts already in
// THUMB_FONT_DIR and skips when they are not (node modules/thumbnails/lib/fonts.mjs fetches them at install).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { faceProblem, calmProblem, wordsFit, nextKeepStyle, REACH } from '../lib/thumb-rules.mjs';
import { thumbSettings } from '../lib/settings.mjs';
import { cssUrl, ttfFrom, DEFAULT_FONTS } from '../lib/fonts.mjs';
import { pythonBin } from '../../../lib/env.mjs';

const TOOLS = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'tools');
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

// ---- a real render (skipped without the python packages or the cached fonts) ----
const PY = pythonBin();
const FONT_DIR = process.env.THUMB_FONT_DIR || '';
const fontFiles = FONT_DIR && { display: path.join(FONT_DIR, 'Anton-400.ttf'), marker: path.join(FONT_DIR, 'PermanentMarker-400.ttf'), sans: path.join(FONT_DIR, 'Figtree-700.ttf'), sans_bold: path.join(FONT_DIR, 'Figtree-800.ttf') };
const canRender = fs.existsSync(PY) && fontFiles && Object.values(fontFiles).every((f) => fs.existsSync(f))
  && spawnSync(PY, ['-c', 'import PIL, numpy, scipy'], { encoding: 'utf8' }).status === 0;

test('every look renders a 1280x720 JPEG from a drawn stand in figure', { skip: canRender ? false : 'needs SOCIAL_MACHINE_PYTHON with pillow, numpy and scipy, and THUMB_FONT_DIR with the fonts' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-thumb-test-'));
  try {
    // the stand in: a head and shoulders shape on the right of a 1920x1080 frame, its alpha, and a background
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
      ['thumb_click.py', { bg: `${dir}/bg.png`, rgb: `${dir}/rgb.png`, alpha: `${dir}/a.png`, lines: [[['SAID', 'white'], ['NO', 'white'], ['TO', 'white']], [['$6', 'gold'], ['BILLION', 'gold']]], glow: 'gold', logo: null, face: box }],
      ['thumb_board.py', { style: 'board', rgb: `${dir}/rgb.png`, alpha: `${dir}/a.png`, words: 'price higher', left_title: 'Three asks', left: ['Who buys?', 'What sells?', 'When?'], right_title: 'What we saw', right: [['Margin up', 'green'], ['Discounts', 'red'], ['Staff stay', 'ink']], face: box }],
      ['thumb_board.py', { style: 'proof', rgb: `${dir}/rgb.png`, alpha: `${dir}/a.png`, words: 'do the math', card_title: 'One plant', steps: [['$4', 'COST'], ['$12', 'PRICE'], ['66%', 'MARGIN']], face: box }],
      ['thumb_board.py', { style: 'list', rgb: `${dir}/rgb.png`, alpha: `${dir}/a.png`, words: 'four jobs', first: 'Set the prices', count: 4, caption: ['THE OWNER HAS', '4 JOBS'], face: box }],
    ];
    for (const [i, [toolName, spec]] of specs.entries()) {
      fs.writeFileSync(path.join(dir, `spec-${i}.json`), JSON.stringify(spec));
      const out = path.join(dir, `thumb-${i}.jpg`);
      const r = spawnSync(PY, [path.join(TOOLS, toolName), path.join(dir, `spec-${i}.json`), out], { encoding: 'utf8', env });
      assert.equal(r.status, 0, `${toolName} ${spec.style || 'scene'}: ${r.stderr}`);
      const info = JSON.parse(r.stdout.trim().split('\n').pop());
      assert.ok(Number.isFinite(info.hair_top), 'the tool reports the cutout top');
      const size = spawnSync(PY, ['-c', `from PIL import Image; print(*Image.open('${out}').size)`], { encoding: 'utf8' }).stdout.trim();
      assert.equal(size, '1280 720');
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
