import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { houseProblems, cleanExternal, sameTopic, topicWords, kebab, properNouns, jaccard, walkStrings } from '../lib/text.mjs';
import { askClaude, parseModelJson, resetFake } from '../lib/claude.mjs';
import { renderPage, card, pill, esc } from '../lib/page.mjs';
import { acquireLock, positionals, arg } from '../lib/state.mjs';
import { groupRender, soundGroups, mapVideo, parseTeaser, apifyPlan, idDate } from '../radar-sources.mjs';
import { promptFor, isDue, PRESETS } from '../run-headless.mjs';
import { missingSections, boardsMarkdown, REQUIRED } from '../research-brief.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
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
  const html = renderPage({ title: 'A <b>', sections: [{ id: 's', title: 'S', html: card({ title: '<x>', pills: [pill('new', 'new')] }), wide: true }] });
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
  const r2 = spawnSync(process.execPath, [path.join(HERE, '..', 'radar-sources.mjs'), 'apify', 'hashtag', 'spring'], { encoding: 'utf8', env: { ...process.env, APIFY_TOKEN: '', SOCIAL_MACHINE_ENV: '/nonexistent' } });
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
  const r = spawnSync(process.execPath, [path.join(HERE, '..', 'run-headless.mjs'), 'radar', '--client', 'example', '--dry-run', '--force'], { encoding: 'utf8', env: { ...process.env, SOCIAL_MACHINE_MODEL: '', SOCIAL_MACHINE_ENV: '/nonexistent' } });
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
