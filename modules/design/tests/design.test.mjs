import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseLines, payoffInside, linesWithPayoff, wordsHash, judgeColdRead, coldReadPrompt, unitKeys, graphicDescribe, designOf, DEFAULTS, merge, bannedHue, contrast } from '../lib.mjs';
import { validate, buildPage, graphicMinMs, loadBatch } from '../build.mjs';
import { hasVerb, lintWords, lintPage, lintContrast, lintColdRead, tokenSet } from '../lint.mjs';
import { captionText, altText } from '../bundle.mjs';
import { frameTimes, safeBoxes } from '../frames.mjs';
import { gridGuides } from '../phone.mjs';
import { ART } from '../examples/art.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const d = designOf(null);
const example = JSON.parse(readFileSync(join(HERE, '../examples/concepts.json'), 'utf8')).pieces;
const still = (text, extra = {}) => ({ id: 's-one', format: 'portrait', aha: 'An aha.', units: [{ text, ...extra }] });

test('words: the markup, the payoff and the cold read fingerprint', () => {
  assert.deepEqual(parseLines('# 46% / Margin fell. / ~ Quietly. / - one || Then this.').map((l) => [l.kind, l.half]), [['big', 0], ['head', 0], ['second', 0], ['item', 0], ['head', 1]]);
  assert.ok(payoffInside('fell by a quarter.', 'Profit / fell by a quarter.'));
  assert.ok(!payoffInside('fell by half', 'Profit / fell by a quarter.'));
  const ls = linesWithPayoff('Your May discount / filled the lot.', 'filled the lot.');
  assert.equal(ls[1].html, '<span class="pay">filled the lot.</span>');
  assert.deepEqual(unitKeys({ format: 'reel', units: [{}, {}] }), ['s1', 's2']);
  assert.notEqual(wordsHash(example), wordsHash([still('Other words here.')]));
  assert.match(graphicDescribe({ kind: 'count', label: 'Margin', from: '46%', to: '31%' })[0], /from 46% to 31%/);
  assert.match(coldReadPrompt(example), /## r-busiest-may \(silent video, 4 scenes/);
});

test('cold read: a reader whose aha lands on the payoff, unconfused, passes', () => {
  const p = [still('Price every plant / for the season.', { payoff: 'for the season.' })];
  const ok = judgeColdRead(p, [{ id: 's-one', aha: 'price for the season', confusing: [] }]);
  assert.equal(ok.pieces[0].pass, true);
  assert.equal(judgeColdRead(p, [{ id: 's-one', aha: 'every plant', confusing: [] }]).pieces[0].pass, false);
  assert.equal(judgeColdRead(p, [{ id: 's-one', aha: 'for the season', confusing: ['what season?'] }]).pieces[0].pass, false);
  const dir = mkdtempSync(join(tmpdir(), 'sm-cr-'));
  writeFileSync(join(dir, 'cold-read.json'), JSON.stringify(ok));
  assert.deepEqual(lintColdRead(p, dir).errors, []);
  const edited = [still('Price every plant / for the year.', { payoff: 'for the year.' })];
  assert.match(lintColdRead(edited, dir).errors[0], /changed after the read/);
});

test('brand: defaults, overrides, banned hue families and contrast', () => {
  assert.deepEqual(d.design.looks, DEFAULTS.design.looks);
  const mine = designOf({ data: { brand: { colors: { accent: '#E0A526', never: ['purple'] } }, design: { looks: ['quiet'], watermark: false }, watermark: '@x' } });
  assert.equal(mine.colors.accent, '#E0A526');
  assert.equal(mine.colors.ink, DEFAULTS.colors.ink);
  assert.deepEqual(mine.design.looks, ['quiet']);
  assert.equal(mine.watermark, '');
  assert.equal(merge({ a: { b: 1, c: 2 } }, { a: { c: 3 } }).a.b, 1);
  assert.equal(bannedHue('#7B3FE4', ['purple']), 'purple');
  assert.equal(bannedHue('#808080', ['purple']), null);
  assert.ok(contrast('#000000', '#FFFFFF') > 20);
  assert.match(lintContrast(designOf({ data: { brand: { colors: { light: '#333333', ink: '#222222' } } } })).errors[0], /text on the dark ground/);
});

test('build: validate refuses what cannot be built, the page carries the kit and the canvases', () => {
  const bad = validate([{ id: 'Bad Id', format: 'poster', units: [] }, { id: 'k', format: 'carousel', units: [{ text: 'One.' }] }], d);
  assert.ok(bad.some((e) => /id must be/.test(e)) && bad.some((e) => /format must be/.test(e)) && bad.some((e) => /at least two slides/.test(e)));
  assert.ok(validate([still('A line.', { payoff: 'not here' })], d).some((e) => /payoff/.test(e)));
  assert.deepEqual(validate(example, d), []);
  const html = buildPage([still('Price every plant / for the season.', { payoff: 'for the season.', band: { label: 'Plants', figure: '12' } })], { d, batchDir: HERE, brandDir: HERE, embedFonts: false });
  assert.match(html, /class="canvas look-poster g-dark em-bar f-portrait"/);
  assert.match(html, /<script data-kit>/);
  assert.match(html, /window\.SM_READY/);
  assert.ok(graphicMinMs({ kind: 'bar' }) >= 2000 && graphicMinMs({ kind: 'rows', rows: [1, 2, 3] }) > graphicMinMs({ kind: 'rows', rows: [1] }));
  assert.ok(ART['seedling.svg'].startsWith('<svg') && ART['tag.svg'].includes('</svg>'));
});

test('lint, the words: ceilings, openers, verbs, lone words, dashes and the visual', () => {
  assert.ok(hasVerb('Profit fell by a quarter.') && hasVerb('I took 18% off every flat.') && !hasVerb('The season of plenty.'));
  assert.deepEqual(lintWords(example, d).errors, []);
  const errs = (p) => lintWords([p], d).errors.join('\n');
  assert.match(errs(still('This is the line.', { picture: { src: 'x' } })), /opens with “This”/);
  assert.match(errs(still('The season of plenty.', { picture: { src: 'x' } })), /has no verb/);
  assert.match(errs(still('One two three four five six seven / eight nine ten eleven twelve / thirteen fourteen fifteen sixteen.', { picture: { src: 'x' } })), /16 words/);
  assert.match(errs(still('Prices rose in May for us.', { payoff: 'rose in May for', picture: { src: 'x' } })), /lone word “us\.”/);
  assert.match(errs(still('Prices rose — fast.', { picture: { src: 'x' } })), /long dash/);
  assert.match(errs(still('Prices rose in May.')), /no visual/);
  assert.deepEqual(lintWords([still('Prices rose in May.')], designOf({ data: { design: { visual_required: 'off' } } })).errors, []);
});

test('lint, the page: tokens only, no gradient, brand fonts, sized pictures, no loops or bounce', () => {
  const page = (css, body = '') => `<style data-looks>${css}</style>${body}`;
  assert.deepEqual(lintPage(page(`.a{color:${d.colors.accent}}`), d).errors, []);
  assert.ok(tokenSet(d).has(d.colors.ink.toLowerCase()));
  const e = (css, body) => lintPage(page(css, body), d).errors.join('\n');
  assert.match(e('.a{color:#123456}'), /not a brand token/);
  assert.match(e('.a{background:linear-gradient(red,blue)}'), /gradient/);
  assert.match(e('.a{font-family:"Comic Sans MS"}'), /not one of the brand's fonts/);
  assert.match(e('', '<img src="a.png" alt="x">'), /without width and height/);
  assert.match(e('', '<img src="a.png" width="1" height="1" loading="lazy">'), /lazy/);
  assert.match(e('', '<video src="a.webm" loop muted></video>'), /backgrounds play once/);
  assert.match(e('.a{animation:spin 1s infinite}'), /endless/);
  assert.match(e('.a{transition:transform .3s cubic-bezier(.3,1.6,.6,1)}'), /bouncy/);
  assert.match(e('.a{mix-blend-mode:multiply}'), /blend mode/);
  assert.match(e('', '<script>setInterval(()=>{},10)</script>'), /setInterval/);
  assert.deepEqual(lintPage(page('', '<script data-kit>requestAnimationFrame(()=>{})</script>'), d).errors, []);
});

test('bundle, frames and phone: captions, alt text, the safe zone and the grid crop', () => {
  const p = { ...still('Price every plant / for the season.', { picture: { src: 'x', alt: 'Three pots' } }), caption: 'Tell me.', keyword: 'season', hashtags: ['gardens', '#plants'] };
  assert.equal(captionText(p), 'Tell me.\n\nComment SEASON and I will send it to you.\n\n#gardens #plants\n');
  assert.equal(altText(p), 'Price every plant for the season. Picture: Three pots.\n');
  assert.deepEqual(frameTimes(5, { every: 2 }), [0, 0.5, 2, 4, 4.9]);
  assert.match(safeBoxes(270), /drawbox=x=0:y=0:w=iw:h=67/);
  assert.equal(gridGuides(1080, 1080, 390), null);
  assert.match(gridGuides(1080, 1350, 390), /drawbox=x=12/);
});

test('the example batch loads from its folder', () => {
  assert.equal(loadBatch(join(HERE, '../examples')).length, 3);
});

test('caption lint (merged): per channel captions, the Facebook keyword line, hyphens as a brand setting', async () => {
  const { lintCaption, lintBatch } = await import('../../../scripts/caption-lint.mjs');
  assert.deepEqual(lintCaption('A well-known trick.', { shape: 'line' }), []);
  assert.match(lintCaption('A well-known trick.', { shape: 'line', letterHyphen: false })[0], /hyphen between letters/);
  assert.match(lintCaption('Comment PRICING and I will send it.', { channel: 'fb' })[0], /Facebook gets the real link/);
  const out = lintBatch([{ id: 'p1', captionShape: 'line', captions: { ig: 'Know your cost.', fb: 'Know your cost. Comment PRICING for the sheet.' } }]);
  assert.deepEqual(out.map((o) => [o.id, o.channel]), [['p1', 'facebook']]);
  assert.match(lintBatch([{ id: 'p2', captionShape: 'line', caption: 'Fine.', hashtags: ['a', 'b', 'c', 'd'] }])[0].problem, /4 hashtags/);
});

test('a brand look: the brand folder CSS is used when a piece says look "brand"', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sm-look-'));
  writeFileSync(join(dir, 'look.css'), '.look-brand .hook{font-weight:600;color:var(--accent)}');
  const mine = designOf({ dir, data: { design: { custom_look: 'look.css' } } });
  assert.deepEqual(validate([{ ...still('Prices rose in May.', { picture: { src: 'x' } }), look: 'brand' }], mine).filter((e) => /look/.test(e)), []);
  const html = buildPage([{ ...still('Prices rose in May.'), look: 'brand' }], { d: mine, batchDir: dir, brandDir: dir, embedFonts: false });
  assert.match(html, /\.look-brand \.hook\{font-weight:600/);
  assert.match(html, /class="canvas look-brand g-dark em-bar/);
  assert.deepEqual(lintPage(html.replace(/<style data-(fonts|chrome)>[\s\S]*?<\/style>/g, ''), mine).errors, []);
});

test('a brand look folder: a starter, overrides, the type tokens, templates and every module reading it', async () => {
  const { lookOf, lookProblems, studioStyle, stagePresets, typeTokens, frameBase, starterNames } = await import('../look.mjs');
  assert.ok(starterNames().includes('house') && starterNames().includes('bright'));
  const house = lookOf(null);
  assert.deepEqual(house.posts.looks, ['poster', 'sheet', 'quiet']);
  assert.deepEqual(studioStyle(house, 'fullframe'), {});
  const dir = mkdtempSync(join(tmpdir(), 'sm-brandlook-'));
  const { mkdirSync } = await import('node:fs');
  mkdirSync(join(dir, 'look'));
  writeFileSync(join(dir, 'look', 'look.yaml'), 'starter: bright\nradius: 12\n');
  const project = { dir, data: { brand: { colors: { ink: '#14161A', paper: '#FFFFFF', light: '#FFFFFF', accent: '#1F5CFF', accent_soft: '#DCE6FF', card: '#F2F4F7' }, fonts: { hook: 'Manrope', caption: 'Manrope', body: 'Inter' } } } };
  const look = lookOf(project);
  assert.deepEqual(lookProblems(look), []);
  assert.equal(look.radius, 12);
  assert.deepEqual(look.posts.looks, ['brand']);
  assert.match(typeTokens(look), /--type-hook:84px.*--type-weight:600.*--radius:12px/);
  assert.deepEqual(studioStyle(look, 'fullframe', 'clean'), { capFont: 'Manrope', capWeight: 700, capCase: 'none', hookFont: 'Manrope', hookWeight: 700, hookCase: 'none', hookBg: 'box-paper', hookPos: 'top', hookGoldItalic: false });
  assert.equal(studioStyle(look, 'bars').hookBg, undefined);
  assert.equal(frameBase(look, 'clean'), 'fullframe');
  assert.deepEqual(stagePresets(look).daylight, { style: 'set', cards: 'paper', drawn: { wall: '#FFFFFF', floor: '#F2F4F7', light: '#DCE6FF' } });
  const d2 = designOf(project);
  assert.equal(d2.design.emphasis, 'color');
  const pieces = [{ id: 's-note', format: 'portrait', look: 'brand', units: [{ text: 'A 20% sale / looks like a small cut.', payoff: 'a small cut.', template: 'note' }] }];
  assert.deepEqual(validate(pieces, d2), []);
  assert.ok(validate([{ ...pieces[0], units: [{ ...pieces[0].units[0], template: 'nope' }] }], d2).some((e) => /template "nope"/.test(e)));
  const html = buildPage(pieces, { d: d2, batchDir: dir, brandDir: dir, embedFonts: false });
  assert.match(html, /class="canvas look-brand g-light em-color f-portrait tpl-note"/);
  assert.match(html, /<div class="note">/);
  assert.match(html, /\.look-brand \.note\{/);
  assert.deepEqual(lintPage(html.replace(/<style data-(fonts|chrome)>[\s\S]*?<\/style>/g, ''), d2).errors, []);
  writeFileSync(join(dir, 'look', 'look.yaml'), 'starter: bright\nframes: { fullframe: { base: bars } }\nstages: { odd: { kind: set } }\nthumbnails: { styles: { scene: { css: x.css } } }\n');
  const bad = lookProblems(lookOf(project));
  assert.ok(bad.some((e) => /frames.fullframe/.test(e)) && bad.some((e) => /stages.odd needs set/.test(e)) && bad.some((e) => /thumbnails.styles.scene/.test(e)));
});
