import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cardProblems, judgeRun, validRejections, DEFAULTS } from '../radar-gates.mjs';
import { mergeRun, rotateEmbed, applyMomentum, derivedGates, embedFromUrl, LIMITS, renderRadarPage } from '../radar-state.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, '..', 'radar-state.mjs');
const cfg = { ...DEFAULTS, rules: { noDashes: true, noHyphensInCards: false, neverWords: ['always'], bannedPhrases: ['game changer'], topicPhrases: [] } };
const fit = (score, over = {}) => ({ mechanic: 'rate things zero to ten', against: 'A skeptic would say this format belongs to lifestyle creators and reads young.', score, why: 'The mechanic maps to rating a shop window; two business examples found this run.', ...over });
const card = (id, score, over = {}) => ({ id, name: over.name || id, type: over.type || 'format', status: 'rising', fit: fit(score, over.fit), takes: over.takes || [], examples: over.examples || [], lane: over.lane });
const rej = (n) => Array.from({ length: n }, (_, i) => ({ candidate: `thing ${i}`, source: '#tag', verdict: 'G2', note: 'It is a news peg, not a format.' }));
const has = (list, re) => assert.ok((list || []).some((x) => re.test(x)), JSON.stringify(list));
const empty = () => ({ trends: { trends: [] }, archive: { archived: [] }, killed: { killed: [] } });

test('gates: a clean card passes', () => assert.deepEqual(cardProblems(card('a', 3), cfg), []));
test('gates: card rules', () => {
  has(cardProblems(card('a', 3, { fit: { against: '' } }), cfg), /against/);
  has(cardProblems(card('a', 3, { fit: { mechanic: 'one two three four five six seven' } }), cfg), /7 words/);
  has(cardProblems(card('a', 3, { fit: { why: 'Its base is business creators so no lifestyle cap applies.' } }), cfg), /absence/);
  has(cardProblems(card('a', 3, { fit: { why: 'The owner requested this format.' } }), cfg), /requested/);
  has(cardProblems(card('a', 3, { fit: { why: 'Her authority sells it.' } }), cfg), /adjective/);
  has(cardProblems(card('a', 3, { takes: [{ caption: 'A well run shop — every time.' }] }), cfg), /dash/);
  has(cardProblems(card('a', 3, { takes: [{ hook: 'This always works' }] }), cfg), /always/);
  has(cardProblems(card('a', 3, { takes: [{ hook: 'A real game changer' }] }), cfg), /banned phrase/);
  has(cardProblems({ id: 'a', fit: 4 }, cfg), /object/);
  // hyphens inside words are fine unless the brand bans them
  assert.deepEqual(cardProblems(card('a', 3, { takes: [{ caption: 'A well-run shop.' }] }), cfg), []);
  has(cardProblems(card('a', 3, { takes: [{ caption: 'A well-run shop.' }] }), { ...cfg, rules: { ...cfg.rules, noHyphensInCards: true } }), /hyphen/);
});
test('gates: rejections need a real verdict and note; cap names come from the brand', () => {
  assert.equal(validRejections(rej(3), cfg).length, 3);
  assert.equal(validRejections([{ candidate: 'x', verdict: 'nope', note: 'a long enough note' }, { candidate: 'x', verdict: 'G1', note: 'no' }], cfg).length, 0);
  assert.equal(validRejections([{ candidate: 'x', verdict: 'cap:niche', note: 'a long enough note' }], cfg).length, 1);
  assert.equal(validRejections([{ candidate: 'x', verdict: 'cap:trades', note: 'a long enough note' }], { ...cfg, caps: ['trades'] }).length, 1);
});
test('gates: a thin rejection log blocks every new card', () => {
  const r = judgeRun({ newTrends: [card('a', 3)], notes: { rejected: rej(1) } }, [], cfg);
  assert.ok(r.blocked.has('a')); assert.equal(r.notes.length, 1);
});
test('gates: run and board quotas, and a demotion frees a slot', () => {
  const board = [card('b1', 5), card('b2', 5), card('b3', 3)];
  let r = judgeRun({ newTrends: [card('a', 5)], notes: { rejected: rej(3) } }, board, cfg);
  has(r.blocked.get('a'), /already holds 2 at 5/);
  r = judgeRun({ newTrends: [card('a', 4), card('b', 4)], notes: { rejected: rej(3) } }, [], cfg);
  assert.ok(!r.blocked.has('a')); has(r.blocked.get('b'), /one card above 3/);
  r = judgeRun({ newTrends: ['a', 'b', 'c', 'd'].map((x) => card(x, 3)), notes: { rejected: rej(3) } }, [], cfg);
  assert.deepEqual([...r.blocked.keys()], ['d']);
  r = judgeRun({ newTrends: [card('a', 5)], confirmed: [{ id: 'b1', fit: fit(4) }], notes: { rejected: rej(3) } }, board, cfg);
  assert.ok(!r.blocked.has('a'));
});
test('gates: a run with no new cards needs no rejections', () => {
  const r = judgeRun({ newTrends: [], confirmed: [{ id: 'x' }], notes: {} }, [], cfg);
  assert.equal(r.blocked.size, 0); assert.equal(r.notes.length, 0);
});

test('merge: new cards land, killed names never come back, resting cards wait', () => {
  const s = empty();
  s.killed.killed.push({ id: 'old-kill', name: 'Rate my shelf', reason: 'not-funny' });
  s.archive.archived.push({ ...card('resting', 3), firstSeen: '2026-01-01', cooldownUntil: '2026-03-20' });
  const run = { newTrends: [card('a', 3), card('rate-shelf-2', 3, { name: 'Rate my shelf' }), card('resting', 3)], notes: { rejected: rej(3) } };
  const r = mergeRun(s, run, '2026-03-10', { gates: cfg });
  assert.deepEqual(r.trends.trends.map((t) => t.id), ['a']);
  assert.equal(r.counts.blocked, 2);
  assert.equal(r.trends.trends[0].firstSeen, '2026-03-10');
});
test('merge: a resurgence keeps its first sighting and leaves the archive', () => {
  const s = empty();
  s.archive.archived.push({ ...card('back', 3), firstSeen: '2026-01-01', status: 'fading', archivedAt: '2026-02-01', archivedWhy: 'unconfirmed 11d' });
  const r = mergeRun(s, { newTrends: [card('back', 3)], notes: { rejected: rej(3) } }, '2026-03-10', { gates: cfg });
  const t = r.trends.trends[0];
  assert.equal(t.firstSeen, '2026-01-01'); assert.equal(t.resurged, '2026-03-10'); assert.equal(t.status, 'rising');
  assert.equal(t.archivedAt, undefined); assert.equal(r.archive.archived.length, 0);
});
test('merge: aging per lane, durable tenure rests, kills leave first', () => {
  const s = empty();
  s.trends.trends.push({ ...card('m-fade', 3), lane: 'momentum', firstSeen: '2026-03-01', lastConfirmed: '2026-03-04' });
  s.trends.trends.push({ ...card('m-gone', 3), lane: 'momentum', firstSeen: '2026-02-01', lastConfirmed: '2026-02-25' });
  s.trends.trends.push({ ...card('d-keep', 3), lane: 'durable', firstSeen: '2026-03-01', lastConfirmed: '2026-03-01' });
  s.trends.trends.push({ ...card('d-old', 3), lane: 'durable', firstSeen: '2026-01-01', lastConfirmed: '2026-03-09' });
  s.trends.trends.push({ ...card('k', 3), lane: 'momentum', firstSeen: '2026-03-09', lastConfirmed: '2026-03-09' });
  s.killed.killed.push({ id: 'k', reason: 'seen-it' });
  const r = mergeRun(s, { newTrends: [] }, '2026-03-10', { gates: cfg });
  const by = Object.fromEntries(r.trends.trends.map((t) => [t.id, t]));
  assert.equal(by['m-fade'].status, 'fading');
  assert.ok(!by['m-gone'] && !by.k && !by['d-old']);
  assert.equal(by['d-keep'].status, 'rising');
  assert.equal(r.archive.archived.find((t) => t.id === 'd-old').cooldownUntil, '2026-03-24');
  assert.equal(r.counts.killed, 1); assert.equal(r.counts.rested, 1);
});
test('merge: the board cap evicts momentum cards only, untouched and low fit first', () => {
  const s = empty();
  const L = { ...LIMITS, board_cap: 3 };
  s.trends.trends.push({ ...card('d', 1), lane: 'durable', firstSeen: '2026-03-09', lastConfirmed: '2026-03-09' });
  s.trends.trends.push({ ...card('low-old', 2), lane: 'momentum', firstSeen: '2026-03-08', lastConfirmed: '2026-03-08' });
  s.trends.trends.push({ ...card('high-old', 5), lane: 'momentum', firstSeen: '2026-03-08', lastConfirmed: '2026-03-08' });
  const r = mergeRun(s, { newTrends: [card('new', 2)], notes: { rejected: rej(3) } }, '2026-03-10', { limits: L, gates: cfg });
  assert.deepEqual(r.trends.trends.map((t) => t.id).sort(), ['d', 'high-old', 'new']);
});
test('merge: a re-audit through confirmed[] lands unless it breaks a rule', () => {
  const s = empty();
  s.trends.trends.push({ ...card('a', 4), firstSeen: '2026-03-09', lastConfirmed: '2026-03-09' });
  let r = mergeRun(s, { confirmed: [{ id: 'a', fit: fit(3) }] }, '2026-03-10', { gates: cfg });
  assert.equal(r.trends.trends[0].fit.score, 3); assert.equal(r.trends.trends[0].sightings, 2);
  r = mergeRun(s, { confirmed: [{ id: 'a', fit: fit(2, { against: 'short' }) }] }, '2026-03-10', { gates: cfg });
  assert.equal(r.trends.trends[0].fit.score, 4);
});
test('momentum: direction comes from the series, not the guess', () => {
  const c = {};
  applyMomentum(c, { heat: 3, obs: [{ metric: 'views', value: 100 }] }, '2026-03-01');
  applyMomentum(c, { direction: 'down', obs: [{ metric: 'views', value: 130 }] }, '2026-03-02');
  assert.equal(c.momentum.direction, 'up'); assert.equal(c.momentum.series.length, 2);
});
test('embeds: rotate to the newest proven example and never repeat the last few', () => {
  assert.deepEqual(embedFromUrl('https://www.tiktok.com/@x/video/123'), { platform: 'tiktok', id: '123' });
  const c = { id: 'a', firstSeen: '2026-03-01', examples: [
    { url: 'https://www.tiktok.com/@x/video/1', views: 500000, addedAt: '2026-03-01' },
    { url: 'https://www.tiktok.com/@y/video/2', views: 200000, addedAt: '2026-03-03' },
    { url: 'https://www.tiktok.com/@z/video/3', views: 5000, addedAt: '2026-03-04' } ] };
  rotateEmbed(c, null, '2026-03-04');
  assert.equal(c.embed.id, '1');
  rotateEmbed(c, null, '2026-03-05');
  assert.equal(c.embed.id, '1');
  rotateEmbed(c, null, '2026-03-08');
  assert.equal(c.embed.id, '2');
  assert.deepEqual(c.embedHistory, ['2', '1']);
});
test('kills: three of one reason become a gate', () => {
  const g = derivedGates([{ reason: 'too-hard' }, { reason: 'too-hard' }, { reason: 'too-hard', type: 'audio' }, { reason: 'seen-it', type: 'audio' }, { type: 'audio' }]);
  assert.equal(g.derived.banEditDifficulty, true);
  assert.equal(g.derived.formatFatigue, false);
  assert.deepEqual(g.derived.bannedTypes, ['audio']);
});
test('page: escapes text and shows takes with copy buttons', () => {
  const html = renderRadarPage(null, { trends: [{ ...card('a', 4), name: 'Rate <my> shelf', takes: [{ title: 'Shelf', hook: 'Rating my own shelf', beats: ['one', 'two'], caption: 'Cap' }], embed: { url: 'https://www.tiktok.com/@x/video/1', creator: 'x' } }] }, { lastRun: '2026-03-10' });
  assert.match(html, /Rate &lt;my&gt; shelf/);
  assert.match(html, /Copy this take/);
  assert.match(html, /Watch the example/);
});

test('cli: commit, kill and page through a temp folder with no brand', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-radar-'));
  const env = { ...process.env, SM_TODAY: '2026-03-10', SM_ALLOW_NO_PROJECT: '1', SOCIAL_MACHINE_CLIENT: '', SOCIAL_MACHINE_NOTIFY_CMD: 'true' };
  const runFile = path.join(dir, 'run.json');
  fs.writeFileSync(runFile, JSON.stringify({ result: 'ok', newTrends: [card('shelf', 3)], notes: { rejected: rej(3) } }));
  const run = (...a) => spawnSync(process.execPath, [SCRIPT, ...a, '--dir', dir], { env, encoding: 'utf8' });
  let r = run('check', runFile); assert.equal(r.status, 0, r.stdout + r.stderr);
  r = run('commit', runFile); assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'trends.json'), 'utf8')).trends.length, 1);
  assert.ok(fs.existsSync(path.join(dir, 'radar.html')));
  r = run('kill', 'shelf', '--reason', 'seen-it'); assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'trends.json'), 'utf8')).trends.length, 0);
  r = run('commit', runFile);
  assert.match(r.stderr, /was killed/);
  r = run('preflight'); assert.equal(r.status, 0);
  assert.equal(JSON.parse(r.stdout).feedback.killedCount, 1);
  r = run('kill', 'x', '--reason', 'meh'); assert.equal(r.status, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
