import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  cardProblems, judgeRun, validRejections, DEFAULTS, mergeRun, rotateEmbed, applyMomentum, derivedGates, embedFromUrl, LIMITS,
  renderRadarPage,
} from '../radar-state.mjs';
import {
  houseProblems, cleanExternal, sameTopic, topicWords, kebab, properNouns, jaccard, walkStrings, askClaude, parseModelJson, resetFake,
  renderPage, card as pageCard, pill, esc, acquireLock, positionals, arg,
} from '../lib.mjs';
import { groupRender, soundGroups, mapVideo, parseTeaser, apifyPlan, idDate } from '../radar-sources.mjs';
import { promptFor, isDue, PRESETS } from '../run-headless.mjs';
import { missingSections, boardsMarkdown, REQUIRED } from '../research-brief.mjs';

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
  const env = { ...process.env, SM_TODAY: '2026-03-10', SM_ALLOW_NO_PROJECT: '1', PUBLICIST_CLIENT: '', PUBLICIST_NOTIFY_CMD: 'true' };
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

const rules = { noDashes: true, noHyphensInCards: false, neverWords: ['always'], bannedPhrases: ['game changer'], topicPhrases: [] };

test('text: house rules are brand settings', () => {
  const p = houseProblems([['hook', 'This is a game changer — always.'], ['caption', 'A well-run shop.']], rules);
  assert.ok(p.some((x) => /dash/.test(x)));
  assert.ok(p.some((x) => /game changer/.test(x)));
  assert.ok(p.some((x) => /always/.test(x)));
  assert.ok(!p.some((x) => x.startsWith('caption')));
  assert.deepEqual(houseProblems([['hook', 'Always — yes']], { ...rules, noDashes: false, neverWords: [] }), []);
  assert.equal(cleanExternal('Grow — Show 2-3', rules), 'Grow, Show 2 to 3');
});
test('text: same topic, kebab ids, proper nouns, overlap', () => {
  assert.ok(sameTopic('Should garden centers raise prices in spring', 'raising garden center prices this spring'));
  assert.ok(!sameTopic('hiring seasonal staff', 'pricing houseplants'));
  assert.ok(sameTopic('the cash flow gap in winter', 'winter cash and flow gap'));
  assert.ok(topicWords('Cash flow in winter').has('cash_flow'));
  assert.equal(kebab('Should you raise prices in the slow season?'), 'raise-prices-slow-season');
  assert.deepEqual(properNouns('Is Big Box Mart killing small shops? Pricing matters.'), ['Big', 'Box', 'Mart']);
  assert.deepEqual(properNouns('Private label is the answer.'), []);
  assert.ok(jaccard('a b c d', 'a b c e') > 0.5);
  assert.deepEqual(walkStrings({ a: 'x', b: [{ c: 'y' }], meta: { d: 'z' } }, new Set(['meta'])), [['a', 'x'], ['b[0].c', 'y']]);
});
test('model: fake replies in tests, JSON pulled out of prose', async () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sm-fake-')), 'fake.json');
  fs.writeFileSync(f, JSON.stringify({ replies: ['one', 'two'] }));
  process.env.SM_CLAUDE_FAKE = f; resetFake();
  assert.equal(await askClaude({ prompt: 'x' }), 'one');
  assert.equal(await askClaude({ prompt: 'x' }), 'two');
  assert.equal(await askClaude({ prompt: 'x' }), 'two');
  delete process.env.SM_CLAUDE_FAKE;
  assert.deepEqual(parseModelJson('Sure! ```json\n{"a": [1, "}"]}\n``` done'), { a: [1, '}'] });
  assert.throws(() => parseModelJson('no json here'), /no JSON/);
});
test('page: escapes everything and follows light and dark', () => {
  const html = renderPage({ title: 'A <b>', sections: [{ id: 's', title: 'S', html: pageCard({ title: '<x>', pills: [pill('new', 'new')] }), wide: true }] });
  assert.match(html, /<title>A &lt;b&gt;<\/title>/);
  assert.match(html, /&lt;x&gt;/);
  assert.match(html, /color-scheme" content="light dark"/);
  assert.match(html, /data-wide/);
  assert.equal(esc(`"'&`), '&quot;&#39;&amp;');
});
test('state: flags, positionals, a lock that one holder gets', () => {
  const argv = ['commit', 'run.json', '--client', 'x', '--why', 'old', '--force'];
  assert.deepEqual(positionals(argv), ['commit', 'run.json']);
  assert.equal(arg(argv, 'why'), 'old');
  assert.equal(arg(['--client=abc'], 'client'), 'abc');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-lock-'));
  const r1 = acquireLock(dir); assert.ok(r1);
  assert.equal(acquireLock(dir), null);
  r1(); assert.ok(acquireLock(dir));
});
test('sources: sound grouping, teaser parsing, the paid plan is shown before anything is spent', () => {
  const items = [
    { id: '1', author: 'a', plays: 10, musicId: '7400000000000000000', musicTitle: 'song', date: '2026-03-08' },
    { id: '2', author: 'b', plays: 50, musicId: '7400000000000000000', musicTitle: 'song', date: '2026-03-01' },
    { id: '3', author: 'c', plays: 99, musicId: '7411111111111111111', musicTitle: 'solo', date: '2026-03-08' },
  ];
  const g = groupRender(items, '2026-03-05');
  assert.equal(g.length, 1); assert.equal(g[0].creators, 2); assert.equal(g[0].recent, 1); assert.equal(g[0].top.id, '2');
  const vids = [{ playCount: 9, authorMeta: { name: 'x' }, id: '11', musicMeta: { musicName: 'S', musicId: 'm1' } }, { playCount: 3, authorMeta: { name: 'y' }, id: '12', musicMeta: { musicName: 'S', musicId: 'm1' } }].map(mapVideo);
  assert.equal(vids[0].url, 'https://www.tiktok.com/@x/video/11');
  assert.equal(soundGroups(vids)[0].creators, 2);
  const t = parseTeaser('1\n#spring\nHome & Garden\n12K\nPosts\n3.4M\nViews', 'Some Creator\n1.2M followers\nVideo views\n9M');
  assert.equal(t.hashtags[0].tag, '#spring'); assert.equal(t.videoCreators[0].views, '9M');
  assert.deepEqual(apifyPlan('hashtag', '#spring', ['--limit', '10']).input, { hashtags: ['spring'], resultsPerPage: 10 });
  assert.equal(typeof idDate('7400000000000000000'), 'string');
});
test('sources: --dry-run spends nothing and needs no key', () => {
  const r = spawnSync(process.execPath, [path.join(HERE, '..', 'radar-sources.mjs'), 'apify', 'hashtag', 'spring', '--dry-run'], { encoding: 'utf8', env: { ...process.env, APIFY_TOKEN: '' } });
  const out = JSON.parse(r.stdout);
  assert.equal(out.dryRun, true); assert.equal(out.wouldRun.actor, 'clockworks~tiktok-scraper');
  const r2 = spawnSync(process.execPath, [path.join(HERE, '..', 'radar-sources.mjs'), 'apify', 'hashtag', 'spring'], { encoding: 'utf8', env: { ...process.env, APIFY_TOKEN: '', PUBLICIST_ENV: '/nonexistent' } });
  assert.match(JSON.parse(r2.stdout).error, /APIFY_TOKEN/);
  assert.equal(r2.status, 0);
});
test('headless: due check, the prompt names the brand, every preset names its tools', () => {
  assert.equal(isDue(0, 20), true);
  assert.equal(isDue(1000, 20, 1000 + 19 * 3600), false);
  assert.equal(isDue(1000, 20, 1000 + 21 * 3600), true);
  assert.equal(isDue(1000, 0, 1001), true);
  const p = promptFor('radar', 'example', 'Arguments: `$ARGUMENTS` and `${CLAUDE_PLUGIN_ROOT}/x`');
  assert.match(p, /example unattended/);
  assert.doesNotMatch(p, /\$\{CLAUDE_PLUGIN_ROOT\}/);
  for (const [name, preset] of Object.entries(PRESETS)) assert.ok(preset.tools.includes('Read'), name);
  assert.ok(!PRESETS.ideas.tools.some((t) => t.startsWith('mcp__')), 'ideas spends nothing');
});
test('headless: --dry-run prints the exact call with the model named', () => {
  const r = spawnSync(process.execPath, [path.join(HERE, '..', 'run-headless.mjs'), 'radar', '--client', 'example', '--dry-run', '--force'], { encoding: 'utf8', env: { ...process.env, PUBLICIST_MODEL: '', PUBLICIST_ENV: '/nonexistent' } });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.wouldRun.slice(1, 4), ['--print', '--model', 'opus']);
  assert.match(out.stdin, /commands\/radar\.md$/);
});
test('brief: the sections the weekly run reads, and the boards digest', () => {
  const full = `Mix: 3 reach to 1 core\n${REQUIRED.filter((s) => s !== 'Mix').map((s) => `## ${s}\nnone this week`).join('\n')}`;
  assert.deepEqual(missingSections(full), []);
  assert.deepEqual(missingSections('## Trends\n## Outliers'), REQUIRED.filter((s) => !['Trends', 'Outliers'].includes(s)));
  const md = boardsMarkdown({ radar: [{ name: 'Rate my shelf', status: 'rising', fit: { score: 3 }, takes: [{ hook: 'Rating my own shelf' }] }, { name: 'old', status: 'fading' }], podradar: [], ideas: [{ titles: [{ title: 'The price you never raised' }] }] });
  assert.match(md, /Rate my shelf \(rising, this week, fit 3\): Rating my own shelf/);
  assert.doesNotMatch(md, /old/);
  assert.match(md, /No topics on the podcast radar/);
  assert.match(md, /The price you never raised/);
});

const BLOCKED_HTML = "<!doctype html><html><body class=theme-beta><div><h1>You've been blocked by network security.</h1><p>To continue, log in to your Reddit account or use your developer token</p><p>If you think you've been blocked by mistake, file a ticket below and we'll look into it.</p></div></body></html>\n";
const NEW_ATOM = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<feed xmlns=\"http://www.w3.org/2005/Atom\" xmlns:media=\"http://search.yahoo.com/mrss/\">\n<category term=\"gardening\" label=\"r/gardening\"/>\n<updated>2026-11-18T08:00:00+00:00</updated>\n<id>/r/gardening/new/.rss</id>\n<title>newest submissions : gardening</title>\n<entry><author><name>/u/tomato_tess</name><uri>https://www.reddit.com/user/tomato_tess</uri></author><category term=\"gardening\" label=\"r/gardening\"/><content type=\"html\">&lt;!-- SC_OFF --&gt;&lt;div class=&quot;md&quot;&gt;&lt;p&gt;I water four times a week &amp;amp; my tomatoes still split.&lt;/p&gt; &lt;p&gt;What should I change?&lt;/p&gt; &lt;/div&gt;&lt;!-- SC_ON --&gt; &amp;#32; submitted by &amp;#32; &lt;a href=&quot;https://www.reddit.com/user/tomato_tess&quot;&gt; /u/tomato_tess &lt;/a&gt; &lt;br/&gt; &lt;span&gt;&lt;a href=&quot;https://www.reddit.com/r/gardening/comments/1yyy001/tomatoes_split/&quot;&gt;[link]&lt;/a&gt;&lt;/span&gt; &amp;#32; &lt;span&gt;&lt;a href=&quot;https://www.reddit.com/r/gardening/comments/1yyy001/tomatoes_split/&quot;&gt;[comments]&lt;/a&gt;&lt;/span&gt;</content><id>t3_1yyy001</id><link href=\"https://www.reddit.com/r/gardening/comments/1yyy001/tomatoes_split/\" /><updated>2026-11-17T20:00:00+00:00</updated><published>2026-11-17T20:00:00+00:00</published><title>Tomatoes split &amp; cracking a lot. What should I change?</title></entry>\n<entry><author><name>/u/mulch_pat</name><uri>https://www.reddit.com/user/mulch_pat</uri></author><category term=\"gardening\" label=\"r/gardening\"/><content type=\"html\">&lt;div class=&quot;md&quot;&gt;&lt;p&gt;Which mulch for clay soil?&lt;/p&gt;&lt;/div&gt; &amp;#32; submitted by &amp;#32; &lt;a href=&quot;https://www.reddit.com/user/mulch_pat&quot;&gt; /u/mulch_pat &lt;/a&gt;</content><id>t3_1yyy002</id><link href=\"https://www.reddit.com/r/gardening/comments/1yyy002/which_mulch/\" /><updated>2026-11-17T18:30:00+00:00</updated><published>2026-11-17T18:30:00+00:00</published><title>Which mulch?</title></entry>\n</feed>\n";
const NEW_JSON = "{\"kind\":\"Listing\",\"data\":{\"after\":\"t3_1zzz003\",\"dist\":3,\"children\":[\n{\"kind\":\"t3\",\"data\":{\"id\":\"1zzz001\",\"subreddit\":\"smallbusiness\",\"title\":\"Got an offer to buy my lawn care business. Is 2.5x SDE fair?\",\"selftext\":\"A competitor offered 2.5x SDE for my lawn care company. I have 4 crews & about $900k in revenue.\\n\\nShould I counter, or is this normal?\",\"author\":\"mowing_mike\",\"created_utc\":1795000000.0,\"num_comments\":7,\"score\":12,\"permalink\":\"/r/smallbusiness/comments/1zzz001/got_an_offer_to_buy_my_lawn_care_business/\",\"url\":\"https://www.reddit.com/r/smallbusiness/comments/1zzz001/got_an_offer_to_buy_my_lawn_care_business/\",\"stickied\":false,\"over_18\":false,\"locked\":false,\"archived\":false,\"removed_by_category\":null}},\n{\"kind\":\"t3\",\"data\":{\"id\":\"1zzz002\",\"subreddit\":\"smallbusiness\",\"title\":\"Weekly wins thread\",\"selftext\":\"Post your wins.\",\"author\":\"AutoModerator\",\"created_utc\":1794990000.0,\"num_comments\":40,\"score\":3,\"permalink\":\"/r/smallbusiness/comments/1zzz002/weekly_wins_thread/\",\"url\":\"https://www.reddit.com/r/smallbusiness/comments/1zzz002/weekly_wins_thread/\",\"stickied\":true,\"over_18\":false,\"locked\":false,\"archived\":false,\"removed_by_category\":null}},\n{\"kind\":\"t3\",\"data\":{\"id\":\"1zzz003\",\"subreddit\":\"smallbusiness\",\"title\":\"Selling my route\",\"selftext\":\"some text the mods took down\",\"author\":\"gone_owner\",\"created_utc\":1794980000.0,\"num_comments\":2,\"score\":1,\"permalink\":\"/r/smallbusiness/comments/1zzz003/selling_my_route/\",\"url\":\"https://www.reddit.com/r/smallbusiness/comments/1zzz003/selling_my_route/\",\"stickied\":false,\"over_18\":false,\"locked\":true,\"archived\":false,\"removed_by_category\":\"moderator\"}},\n{\"kind\":\"t5\",\"data\":{\"id\":\"notapost\"}}\n]}}\n";
const THREAD_ATOM = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<feed xmlns=\"http://www.w3.org/2005/Atom\">\n<id>/r/gardening/comments/1yyy001/tomatoes_split/.rss</id>\n<title>Tomatoes split : gardening</title>\n<entry><author><name>/u/tomato_tess</name></author><category term=\"gardening\" label=\"r/gardening\"/><content type=\"html\">&lt;div class=&quot;md&quot;&gt;&lt;p&gt;I water four times a week.&lt;/p&gt;&lt;/div&gt; &amp;#32; submitted by &amp;#32; &lt;a href=&quot;x&quot;&gt; /u/tomato_tess &lt;/a&gt;</content><id>t3_1yyy001</id><link href=\"https://www.reddit.com/r/gardening/comments/1yyy001/tomatoes_split/\" /><updated>2026-11-17T20:00:00+00:00</updated><published>2026-11-17T20:00:00+00:00</published><title>Tomatoes split &amp; cracking a lot. What should I change?</title></entry>\n<entry><author><name>/u/grower_kim</name></author><category term=\"gardening\" label=\"r/gardening\"/><content type=\"html\">&lt;div class=&quot;md&quot;&gt;&lt;p&gt;Water deeply twice a week instead.&lt;/p&gt;&lt;/div&gt;</content><id>t1_od00001</id><link href=\"https://www.reddit.com/r/gardening/comments/1yyy001/tomatoes_split/od00001/\" /><updated>2026-11-17T21:00:00+00:00</updated><title>/u/grower_kim on Tomatoes split</title></entry>\n<entry><author><name>/u/tomato_tess</name></author><category term=\"gardening\" label=\"r/gardening\"/><content type=\"html\">&lt;div class=&quot;md&quot;&gt;&lt;p&gt;How deep is deep?&lt;/p&gt;&lt;/div&gt;</content><id>t1_od00002</id><link href=\"https://www.reddit.com/r/gardening/comments/1yyy001/tomatoes_split/od00002/\" /><updated>2026-11-17T22:00:00+00:00</updated><title>/u/tomato_tess on Tomatoes split</title></entry>\n</feed>\n";
const THREAD_JSON = "[{\"kind\":\"Listing\",\"data\":{\"children\":[{\"kind\":\"t3\",\"data\":{\"id\":\"1zzz001\",\"subreddit\":\"smallbusiness\",\"title\":\"Got an offer to buy my lawn care business. Is 2.5x SDE fair?\",\"selftext\":\"A competitor offered 2.5x SDE for my lawn care company.\",\"author\":\"mowing_mike\",\"created_utc\":1795000000.0,\"num_comments\":4,\"score\":12,\"permalink\":\"/r/smallbusiness/comments/1zzz001/got_an_offer_to_buy_my_lawn_care_business/\",\"stickied\":false,\"over_18\":false,\"locked\":false,\"archived\":false}}]}},\n{\"kind\":\"Listing\",\"data\":{\"children\":[\n{\"kind\":\"t1\",\"data\":{\"id\":\"oc00001\",\"author\":\"broker_bob\",\"body\":\"2.5x is on the low end if the crews run without you.\",\"score\":9,\"created_utc\":1795003600.0,\"permalink\":\"/r/smallbusiness/comments/1zzz001/got_an_offer/oc00001/\",\"locked\":false,\"replies\":{\"kind\":\"Listing\",\"data\":{\"children\":[\n  {\"kind\":\"t1\",\"data\":{\"id\":\"oc00002\",\"author\":\"mowing_mike\",\"body\":\"They do not run without me yet. Does that change the number?\",\"score\":2,\"created_utc\":1795007200.0,\"permalink\":\"/r/smallbusiness/comments/1zzz001/got_an_offer/oc00002/\",\"locked\":false,\"replies\":\"\"}},\n  {\"kind\":\"more\",\"data\":{\"count\":3,\"children\":[\"oc00009\"]}}\n]}}}},\n{\"kind\":\"t1\",\"data\":{\"id\":\"oc00003\",\"author\":\"[deleted]\",\"body\":\"[deleted]\",\"score\":1,\"created_utc\":1795010000.0,\"permalink\":\"/r/smallbusiness/comments/1zzz001/got_an_offer/oc00003/\",\"locked\":false,\"replies\":\"\"}},\n{\"kind\":\"more\",\"data\":{\"count\":1,\"children\":[\"oc00010\"]}}\n]}}]\n";

process.env.REDDIT_PUBLIC_MIN_GAP_MS = '1';
process.env.REDDIT_PUBLIC_MAX_WAIT_MS = '30';
const P = await import('../reddit-read.mjs');
const realFetch = globalThis.fetch;
test.after(() => { globalThis.fetch = realFetch; });

const reply = (status, body, headers = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
function stubFetch(script) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {}, body: init.body ?? null });
    const next = script.shift();
    if (!next) throw new Error(`unexpected call to ${url}`);
    if (next instanceof Error) throw next;
    return next;
  };
  return calls;
}

test('listing json: posts come out in a plain feed item shape', () => {
  const { items, after } = P.parseListingJson(JSON.parse(NEW_JSON));
  assert.equal(items.length, 3);
  assert.equal(after, 't3_1zzz003');
  const p = items[0];
  assert.deepEqual(
    { id: p.id, subreddit: p.subreddit, author: p.author, createdUtc: p.createdUtc, numComments: p.numComments, score: p.score, stickied: p.stickied, over18: p.over18 },
    { id: '1zzz001', subreddit: 'smallbusiness', author: 'mowing_mike', createdUtc: 1795000000, numComments: 7, score: 12, stickied: false, over18: false });
  assert.equal(p.permalink, 'https://www.reddit.com/r/smallbusiness/comments/1zzz001/got_an_offer_to_buy_my_lawn_care_business/');
  assert.match(p.selftext, /4 crews & about \$900k/);
  assert.equal(items[1].stickied, true);
  assert.equal(items[2].selftext, '[removed]');
  assert.equal(items[2].locked, true);
});

test('listing json: something that is not a listing is refused, not read as zero posts', () => {
  assert.throws(() => P.parseListingJson({ message: 'Forbidden', error: 403 }), /not a listing/);
  assert.throws(() => P.parseListingJson(null), /not a listing/);
});

test('thread json: post, nested replies, and "load more" rows left out', () => {
  const t = P.parseThreadJson(JSON.parse(THREAD_JSON));
  assert.equal(t.post.title, 'Got an offer to buy my lawn care business. Is 2.5x SDE fair?');
  assert.equal(t.post.numComments, 4);
  assert.equal(t.comments.length, 2);
  const [top, gone] = t.comments;
  assert.deepEqual({ id: top.id, likeCount: top.likeCount, who: top.from.username, canReply: top.canReply }, { id: 'oc00001', likeCount: 9, who: 'broker_bob', canReply: true });
  assert.equal(top.createdTime, new Date(1795003600 * 1000).toISOString());
  assert.equal(top.replies.length, 1);
  assert.equal(top.replies[0].from.username, 'mowing_mike');
  assert.deepEqual(top.replies[0].replies, []);
  assert.equal(gone.message, '[deleted]');
});

test('atom feed: titles and bodies are decoded, the "submitted by" footer is cut, counts are unknown', () => {
  const { items } = P.parseAtomFeed(NEW_ATOM);
  assert.equal(items.length, 2);
  const p = items[0];
  assert.equal(p.id, '1yyy001');
  assert.equal(p.title, 'Tomatoes split & cracking a lot. What should I change?');
  assert.equal(p.author, 'tomato_tess');
  assert.equal(p.subreddit, 'gardening');
  assert.equal(p.createdUtc, Date.parse('2026-11-17T20:00:00+00:00') / 1000);
  assert.equal(p.permalink, 'https://www.reddit.com/r/gardening/comments/1yyy001/tomatoes_split/');
  assert.equal(p.selftext, "I water four times a week & my tomatoes still split.\n\nWhat should I change?");
  assert.doesNotMatch(p.selftext, /submitted by|\[link\]|<|&amp;/);
  assert.equal(p.numComments, null);
  assert.equal(items[1].selftext, 'Which mulch for clay soil?');
});

test('atom feed: Reddit\'s "Not Found" feed and a web page are both refused', () => {
  const notFound = '<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"><id>https://rss.reddit.com/</id><title>Not Found</title></feed>';
  assert.deepEqual(P.parseAtomFeed(notFound).items, []);
  assert.throws(() => P.parseAtomFeed(BLOCKED_HTML), /not an Atom feed/);
});

test('public: a plain GET, a generic User-Agent, no login, no cookie', async () => {
  P.resetPublic();
  const calls = stubFetch([reply(200, NEW_JSON, { 'content-type': 'application/json' })]);
  const out = await P.publicFeed({ subreddit: 'r/smallbusiness', limit: 50 });
  assert.equal(out.source, 'reddit-json');
  assert.equal(out.items.length, 3);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://www.reddit.com/r/smallbusiness/new.json?limit=50&raw_json=1');
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].body, null);
  assert.deepEqual(Object.keys(calls[0].headers).map((h) => h.toLowerCase()).sort(), ['accept', 'user-agent']);
  assert.equal(calls[0].headers['User-Agent'], P.PUBLIC_UA);
  assert.doesNotMatch(P.PUBLIC_UA, /@|\/u\//i);
});

test('public: a 429 waits as long as Reddit asks, then the read goes through', async () => {
  P.resetPublic();
  assert.equal(P.publicWaitSeconds(reply(429, '', { 'retry-after': '7' })), 7);
  assert.equal(P.publicWaitSeconds(reply(429, '', { 'retry-after': '0', 'x-ratelimit-reset': '42' })), 42);
  assert.equal(P.publicWaitSeconds(reply(429, '')), 0);
  const calls = stubFetch([reply(429, '', { 'x-ratelimit-remaining': '0.0', 'x-ratelimit-reset': '42' }), reply(200, THREAD_JSON)]);
  const t = await P.publicThread('https://www.reddit.com/r/smallbusiness/comments/1zzz001/got_an_offer/', { limit: 50 });
  assert.equal(t.source, 'reddit-json');
  assert.equal(t.post.id, '1zzz001');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://www.reddit.com/r/smallbusiness/comments/1zzz001.json?limit=50&raw_json=1');
  assert.equal(P.stats.rateLimited, 1);
});

test('public: a 429 that never lifts gives up after two retries', async () => {
  P.resetPublic();
  const calls = stubFetch([reply(429, ''), reply(429, ''), reply(429, '')]);
  await assert.rejects(P.publicRules('gardening'), (e) => e.status === 429 && /HTTP 429/.test(e.message));
  assert.equal(calls.length, 3);
});

test('public: when the JSON is refused the RSS feed gets one try', async () => {
  P.resetPublic();
  const calls = stubFetch([reply(403, BLOCKED_HTML), reply(200, NEW_ATOM, { 'content-type': 'application/atom+xml' })]);
  const out = await P.publicFeed({ subreddit: 'gardening', limit: 50 });
  assert.equal(out.source, 'reddit-rss');
  assert.equal(out.items.length, 2);
  assert.equal(calls[1].url, 'https://www.reddit.com/r/gardening/new/.rss?limit=50');
  assert.equal(P.stats.blocked, false);
});

test('public: a 403 is never retried, and after two in a row Reddit is not asked again this run', async () => {
  P.resetPublic();
  const calls = stubFetch([reply(403, BLOCKED_HTML), reply(404, '<feed xmlns="http://www.w3.org/2005/Atom"><title>Not Found</title></feed>'), reply(403, BLOCKED_HTML)]);
  await assert.rejects(P.publicFeed({ subreddit: 'gardening' }), (e) => /blocked by network security/.test(e.message) && /the RSS feed: HTTP 404/.test(e.message));
  assert.equal(calls.length, 2);
  await assert.rejects(P.publicFeed({ subreddit: 'houseplants' }), /blocked by network security|not asked again/);
  assert.equal(calls.length, 3);
  assert.equal(P.stats.blocked, true);
  await assert.rejects(P.publicFeed({ subreddit: 'smallbusiness' }), (e) => e.blocked && /not asked again this run/.test(e.message));
  await assert.rejects(P.publicThread('https://www.reddit.com/r/x/comments/abc123/'), (e) => e.blocked === true);
  assert.equal(calls.length, 3);
});

test('public: a redirect to the login page is a refusal, it is not followed', async () => {
  P.resetPublic();
  stubFetch([reply(302, '', { location: 'https://old.reddit.com/login/?dest=x' })]);
  await assert.rejects(P.publicRules('gardening'), (e) => e.status === 302 && /login page/.test(e.message));
  assert.equal(P.stats.refused, 1);
});

test('public: a run has a polite ceiling on calls, and a switch that turns the source off', async () => {
  P.resetPublic();
  process.env.REDDIT_PUBLIC_MAX_CALLS = '1';
  const calls = stubFetch([reply(200, { rules: [{ short_name: 'Be kind', description: 'No insults.' }] })]);
  assert.deepEqual((await P.publicRules('gardening')).rules, [{ short_name: 'Be kind', description: 'No insults.' }]);
  await assert.rejects(P.publicRules('houseplants'), (e) => e.capped && /polite limit/.test(e.message));
  assert.equal(calls.length, 1);
  delete process.env.REDDIT_PUBLIC_MAX_CALLS;
  process.env.REDDIT_PUBLIC_OFF = '1';
  await assert.rejects(P.publicRules('houseplants'), /turned off/);
  delete process.env.REDDIT_PUBLIC_OFF;
});

test('public: names are checked before anything is asked', async () => {
  P.resetPublic();
  const calls = stubFetch([]);
  await assert.rejects(P.publicFeed({ subreddit: 'a/../../api/submit' }), /not a subreddit name/);
  await assert.rejects(P.publicThread('https://example.com/whatever'), /not a reddit thread URL/);
  assert.equal(calls.length, 0);
});

test('this file can only read: no POST, no key, no token, no other host', () => {
  const src = fs.readFileSync(path.join(HERE, '..', 'reddit-read.mjs'), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /method:\s*['"](POST|PUT|PATCH|DELETE)/i);
  assert.doesNotMatch(code, /Authorization|Bearer|requireKey|getKey|cookie|\.env\b(?!\.REDDIT_PUBLIC)/i);
    assert.deepEqual([...new Set([...code.matchAll(/https?:\/\/[\w.-]+/g)].map((m) => m[0]))], ['https://www.reddit.com']);
});
test('atom thread: the post first, the comments flat', () => {
  const t = P.parseAtomThread(THREAD_ATOM);
  assert.equal(t.post.id, '1yyy001');
  assert.equal(t.post.author, 'tomato_tess');
  assert.equal(t.post.numComments, 2);
  assert.deepEqual(t.comments.map((c) => [c.id, c.from.username, c.message]), [['od00001', 'grower_kim', 'Water deeply twice a week instead.'], ['od00002', 'tomato_tess', 'How deep is deep?']]);
});
