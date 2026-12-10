// The short form module: spoken numbers, the show card config, the callout helpers and the command lines.
// Offline and keyless: no model, no browser, no ffmpeg run. The env file is pointed at nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MOD = path.resolve(HERE, '..');
const ROOT = path.resolve(MOD, '..', '..');
process.env.SOCIAL_MACHINE_ENV = path.join(os.tmpdir(), 'social-machine-test-no-env');
process.env.SOCIAL_MACHINE_HOME = path.join(os.tmpdir(), 'social-machine-test-no-home');

const { speakable, intWords } = await import('../spoken-numbers.mjs');
const { brandConfig, cardBlock, gfFamily } = await import('../podcast-brand.mjs');
const core = await import('../cues-core.mjs');
const { loadProject } = await import('../../../lib/env.mjs');

// ---- spoken numbers ----
test('whole numbers in words, no hyphens', () => {
  assert.equal(intWords(0), 'zero');
  assert.equal(intWords(28), 'twenty eight');
  assert.equal(intWords(604000), 'six hundred four thousand');
  assert.equal(intWords(2000000), 'two million');
});

test('money the way a person says it', () => {
  assert.equal(speakable('$200'), 'two hundred dollars');
  assert.equal(speakable('a $2M listing'), 'a two million dollar listing');
  assert.equal(speakable('$2.5M'), 'two point five million dollars');
  assert.equal(speakable('$4K a month'), 'four thousand dollars a month');
  assert.equal(speakable('$1'), 'one dollar');
  assert.equal(speakable('$1M+'), 'more than one million dollars');
  assert.equal(speakable('$9.99'), 'nine dollars and ninety nine cents');
});

test('multiples, percents and counts; years stay', () => {
  assert.equal(speakable('a 3.3x multiple'), 'a three point three times multiple');
  assert.equal(speakable('18% of sales'), 'eighteen percent of sales');
  assert.equal(speakable('1,000+ deals'), 'more than one thousand deals');
  assert.equal(speakable('In 2017 we sold it.'), 'In 2017 we sold it.');
});

// ---- the show card config comes from brand.yaml ----
test('podcast-brand reads the example brand', async () => {
  const pj = await loadProject('example');
  const cfg = brandConfig(pj);
  assert.equal(cfg.label, 'The Sample Garden Show');        // sources.podcast.name (no show_card block)
  assert.equal(cfg.handle, '@alexsample.example');          // handles.instagram
  assert.equal(cfg.accent, '#E0A526');                      // brand.colors.accent
  assert.equal(cfg.topicFont, 'Fraunces');
  assert.equal(cfg.bodyFont, 'Inter');
  assert.equal(cfg.host, 'Alex Sample');
  assert.equal(cfg.logo, null);
});

test('show_card overrides and flags win, logo resolves against the project folder', () => {
  const pj = { dir: '/tmp/proj', data: { show_card: { label: 'Card Label', handle: '@card', logo: 'art/logo.png' }, handles: { instagram: '@ig' }, brand: { colors: { accent: '#112233' } } } };
  const cfg = brandConfig(pj);
  assert.equal(cfg.label, 'Card Label');
  assert.equal(cfg.handle, '@card');
  assert.equal(cfg.logo, path.join('/tmp/proj', 'art/logo.png'));
  const over = brandConfig(pj, { label: 'Flag', accent: 'abcdef' });
  assert.equal(over.label, 'Flag');
  assert.equal(over.accent, '#abcdef');
  const none = brandConfig(null);
  assert.equal(none.label, 'Podcast');
  assert.equal(none.handle, '');
  const card = cardBlock(cfg, 'Your first hire', 4);
  assert.deepEqual(card, { topic: 'Your first hire', label: 'Card Label', handle: '@card', lifeS: 4, logo: null });   // a missing logo file is left out
  assert.equal(gfFamily('DM Serif Display'), 'DM+Serif+Display');
});

// ---- callout helpers ----
test('credible outlets: default, brand list, suffixes', () => {
  assert.deepEqual(core.credibleList(null), core.CREDIBLE_DEFAULT);
  const list = core.credibleList({ data: { clips: { credible_sources: ['https://www.Reuters.com/', '.gov'] } } });
  assert.deepEqual(list, ['reuters.com', '.gov']);
  assert.equal(core.isCredible('https://www.reuters.com/a/b', list), true);
  assert.equal(core.isCredible('https://graphics.reuters.com/x', list), true);
  assert.equal(core.isCredible('https://www.census.gov/data', list), true);
  assert.equal(core.isCredible('https://notreuters.com/x', list), false);
  assert.equal(core.isCredible('not a url', list), false);
});

test('look names: bl is the card look', () => {
  assert.equal(core.normalizeLook('bl'), 'card');
  assert.equal(core.normalizeLook('bars'), 'bars');
  assert.equal(core.normalizeLook(undefined), 'fullframe');
});

test('the reference prompt names the client and stays picture first', async () => {
  const pj = await loadProject('example');
  const who = core.speakerLine(pj);
  assert.match(who, /^Alex Sample \(Alex Sample helps independent garden centers/);
  assert.equal(core.speakerLine(null), 'the speaker');
  const words = [{ word: 'Hello' }, { word: 'Pepsi ' }];
  const p = core.extractPrompt(words, { max: 4, speaker: who });
  assert.match(p, /at most 4 references/);
  assert.match(p, /0:Hello 1:Pepsi$/m);
  assert.ok(p.includes(who));
  assert.ok(!p.includes('"number"'));
  assert.ok(core.extractPrompt(words, { textCards: true }).includes('"number"'));
  assert.deepEqual(core.jsonOf('sure: [{"a":1}] done'), [{ a: 1 }]);
});

test('a proof pack becomes cue runs timed by reading time', () => {
  const pack = { assets: [
    { id: 'p1', kind: 'headline', title: 'One', outlet: 'Out', at: 1, run: 'r', runIndex: 0, runSize: 2, src: '/x/1.png' },
    { id: 'p2', kind: 'headline', title: 'Two', outlet: 'Out', at: 1, run: 'r', runIndex: 1, runSize: 2, src: '/x/2.png', w: 400, h: 300 },
    { id: 'p3', kind: 'logo', title: 'Solo', at: 9, src: '/x/3.png' },
  ] };
  const cues = core.packCuesFrom(pack, 20, () => 2);
  assert.equal(cues.length, 3);
  const [a, b, c] = cues;
  assert.equal(a.run, 'r'); assert.equal(b.runIndex, 1); assert.deepEqual(a.runStarts, [0, 2]);
  assert.equal(a.t0, 1); assert.equal(a.t1, 5);             // two cards of 2 s from 1 s
  assert.equal(b.w, 400); assert.equal(a.w, 940);
  assert.equal(c.run, null); assert.equal(c.t0, 9); assert.equal(c.t1, 11);
  // a run that would overrun the clip starts earlier
  const late = core.packCuesFrom({ assets: [{ id: 'q', kind: 'headline', title: 'T', at: 19 }] }, 20, () => 3);
  assert.equal(late[0].t0, 16.7);
});

test('a base track maps into the card inset', () => {
  const track = { fps: 15, frames: [{ t: 0, face: [100, 200, 50, 60], tip: [10, 20], board: null }], spans: [{ t0: 0, t1: 1, tip: [10, 20] }], camera: { frames: [[2, 4, 1, true]] } };
  const inset = { x: 44, y: 78, w: 992, h: 1764 };
  const t = core.mapTrackToInset(track, inset, 0.5, 'card');
  assert.equal(t.canvas, 'card-inset');
  assert.deepEqual(t.frames[0].face, [94, 178, 25, 30]);
  assert.deepEqual(t.frames[0].tip, [49, 88]);
  assert.deepEqual(t.spans[0].tip, [49, 88]);
  assert.deepEqual(t.camera.frames[0], [1, 2, 1, true]);   // s*d + I*(1 - sc) with sc = 1
});

test('pack paths are found next to pack.json', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-pack-'));
  fs.writeFileSync(path.join(dir, 'p1.png'), 'x');
  assert.equal(core.fixPackPath('elsewhere/p1.png', dir), path.join(dir, 'p1.png'));
  assert.equal(core.fixPackPath('missing.png', dir), 'missing.png');
  assert.equal(core.fixPackPath(null, dir), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- command lines answer --help with no keys ----
for (const script of ['clip-run.mjs', 'context-cues.mjs', 'proof-pack.mjs', 'podcast-compose.mjs', 'podcast-brand.mjs', 'who-talks.mjs', 'matte-webm.mjs', 'page-shot.mjs', 'web-search.mjs', 'caption-video.mjs', 'logo-fetch.mjs']) {
  test(`${script} --help exits 0 without keys`, () => {
    const r = spawnSync(process.execPath, [path.join(MOD, script), '--help'], { encoding: 'utf8', cwd: ROOT, env: { ...process.env } });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /usage/i);
  });
}
