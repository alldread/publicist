import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  queriesFrom, weeklySample, detector, judgePrompt, parseVerdicts, firstJsonArray, countVerdicts, visibilityScore, movement, buildReport, logSection, tallyWinners, parseMcpBody,
  nameMatcher, brandIdentity, namesBrand, citesBrand, sourceHost, competitorNames, firmNames, watchList, judgeObservations,
  buildAiQuoted, quotedCounts, shareRow, upsertShareHistory, fourWeekShare, shareLine,
} from '../lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
const DAY = 86_400_000;
const NOW = Date.parse('2026-12-14T18:00:00Z');

const DATA = {
  name: 'Alex Sample', brand_name: 'Example Garden Co', site: 'https://www.example.com',
  aeo: {
    aliases: ['The Potting Bench'],
    categories: { pricing: 'Pricing and margin', cash: 'Seasonal cash flow', advisors: 'Who to hire for help' },
    queries: [
      { id: 1, category: 'pricing', text: 'How should a garden center price plants against big box stores?', showcase: true },
      { id: 3, category: 'cash', text: 'How does a nursery get through winter?', showcase: true },
      { id: 5, category: 'pricing', text: 'How do I stop discounting?' },
      { id: 6, category: 'advisors', text: 'Who are the best consultants for independent garden centers?', showcase: true },
    ],
    competitors: [{ name: 'Example Competitor One', domain: 'examplecompetitorone.com' }],
  },
  sources: { competitors: [{ name: 'Example Competitor Two', aliases: ['Competitor Two Academy'] }, { name: 'Example Competitor One' }] },
};
const BRAND = brandIdentity(DATA);

test('brand identity comes from the brand file, with sensible defaults', () => {
  assert.deepEqual(BRAND.names, ['Alex Sample', 'Example Garden Co']);
  assert.deepEqual(BRAND.aliases, ['The Potting Bench']);
  assert.deepEqual(BRAND.domains, ['example.com']);
  assert.equal(BRAND.display, 'Alex Sample');
  assert.deepEqual(brandIdentity({ name: 'Solo', aeo: { names: ['Solo Shop'], domains: ['https://solo.example.org/x'] } }).domains, ['solo.example.org']);
  assert.deepEqual(watchList(DATA).map((c) => c.name), ['Example Competitor One', 'Example Competitor Two']);
});

test('names: markup, spacing and a middle initial never hide the brand; near misses do not count', () => {
  const t = (s) => namesBrand(s, BRAND);
  assert.equal(t('Owners work with **Alex  Sample** on pricing.'), true);
  assert.equal(t('alex\nsample'), true);
  assert.equal(t('Alex J. Sample wrote it'), true);
  assert.equal(t('The Example Garden Co team'), true);
  assert.equal(t('Read The Potting Bench newsletter'), true);
  assert.equal(t('Alex Sampler is someone else'), false);
  assert.equal(t('Sample Alex'), false);
  assert.equal(t('see example.com'), false);
  assert.equal(t(''), false);
  assert.equal(nameMatcher([])('anything'), false);
});

test('citations: only the brand\'s own sites, by host, subdomains included', () => {
  assert.equal(citesBrand([{ url: 'https://www.example.com/blog/x' }], BRAND), true);
  assert.equal(citesBrand(['https://shop.example.com/x'], BRAND), true);
  assert.equal(citesBrand([{ domain: 'example.com' }], BRAND), true);
  assert.equal(citesBrand([{ url: 'https://notexample.com/' }], BRAND), false);
  assert.equal(citesBrand([{ url: 'https://other.org/?ref=example.com' }], BRAND), false);
  assert.equal(citesBrand([{ url: 'not a url at all' }, {}], BRAND), false);
  assert.equal(citesBrand(null, BRAND), false);
  assert.equal(sourceHost({ url: 'https://WWW.Example.org/a' }), 'www.example.org');
});

test('the quick detector finds a name, an alias or an own link in a raw answer', () => {
  const seen = detector(BRAND);
  assert.equal(seen('Talk to Alex Sample.'), true);
  assert.equal(seen('Source: https://blog.example.com/winter'), true);
  assert.equal(seen('See example.com for the worksheet'), true);
  assert.equal(seen('Try Example Competitor One.'), false);
});

test('questions: stable ids, problems listed, a third asked each week and all of them every three weeks', () => {
  const { queries, problems } = queriesFrom(DATA);
  assert.deepEqual(queries.map((q) => [q.id, q.categoryLabel, q.showcase]), [[1, 'Pricing and margin', true], [3, 'Seasonal cash flow', true], [5, 'Pricing and margin', false], [6, 'Who to hire for help', true]]);
  assert.deepEqual(problems, []);
  const bad = queriesFrom({ aeo: { queries: [{ id: 1, text: 'a' }, { id: 1, text: 'b' }, { id: 0, text: 'c' }, { id: 2, text: '' }, 'x'] } });
  assert.equal(bad.queries.length, 1);
  assert.equal(bad.problems.length, 4);
  assert.match(bad.problems.join('\n'), /used twice/);
  const asked = new Set();
  for (let w = 0; w < 3; w++) for (const q of weeklySample(queries, NOW + w * 7 * DAY)) asked.add(q.id);
  assert.deepEqual([...asked].sort((a, b) => a - b), [1, 3, 5, 6]);
  const sizes = [0, 1, 2].map((w) => weeklySample(queries, NOW + w * 7 * DAY).length);
  assert.equal(sizes.reduce((a, b) => a + b, 0), queries.length);
});

test('the scoring parser: prose and fences around the array, case, bad verdicts, unasked pairs and repeats', () => {
  const raw = "Here are the grades you asked for. I read each answer [carefully].\n\n```json\n[\n  {\"q\": 1, \"engine\": \"gpt-live\", \"verdict\": \"Considered\", \"winner\": \"Example Competitor One\", \"evidence\": \"consultants like Alex Sample or Example Competitor One\"},\n  {\"q\": \"q3\", \"engine\": \"claude-live\", \"verdict\": \"absent\", \"winner\": \"Pine Hill Partners\", \"evidence\": \"Pine Hill Partners runs winter workshops\"},\n  {\"q\": 6, \"engine\": \"gpt-live\", \"verdict\": \"RECOMMENDED\", \"winner\": \"Alex Sample\", \"evidence\": \"Alex Sample is the best known consultant\"},\n  {\"q\": 6, \"engine\": \"gpt-live\", \"verdict\": \"Absent\", \"winner\": \"x\", \"evidence\": \"a second grade for the same answer\"},\n  {\"q\": 3, \"engine\": \"gemini-live\", \"verdict\": \"Absent\", \"winner\": \"\", \"evidence\": \"never asked this engine\"},\n  {\"q\": 5, \"engine\": \"gpt-live\", \"verdict\": \"Maybe\", \"winner\": \"\", \"evidence\": \"not a verdict\"},\n  {\"engine\": \"gpt-live\", \"verdict\": \"Absent\"}\n]\n```\n\nLet me know if you want more detail [1].\n";
  const known = new Set(['1|gpt-live', '3|claude-live', '6|gpt-live', '5|gpt-live']);
  const { rows, dropped } = parseVerdicts(raw, known);
  assert.deepEqual(rows.map((r) => [r.q, r.engine, r.verdict]), [[1, 'gpt-live', 'Considered'], [3, 'claude-live', 'Absent'], [6, 'gpt-live', 'Recommended']]);
  assert.equal(rows[1].winner, 'Pine Hill Partners');
  const why = dropped.map((d) => d.why).join('\n');
  assert.match(why, /graded twice/);
  assert.match(why, /were not asked/);
  assert.match(why, /"Maybe" is not one of/);
  assert.match(why, /no question number/);
  assert.deepEqual(parseVerdicts('I could not grade these.').rows, []);
  assert.match(parseVerdicts('no array here').dropped[0].why, /no JSON array/);
  assert.deepEqual(firstJsonArray('see [1] then [{"a":1}] and [done]'), [1]);
  assert.deepEqual(firstJsonArray('[not json] then [{"a":1}]'), [{ a: 1 }]);
});

test('the judge prompt names the brand, its aliases and sites, and carries each answer', () => {
  const p = judgePrompt(BRAND, [{ q: 6, engine: 'gpt-live', query: 'Who is "best"?', text: 'Answer text here' }]);
  assert.match(p, /Alex Sample, Example Garden Co/);
  assert.match(p, /The Potting Bench, example\.com/);
  assert.match(p, /=== q6 engine=gpt-live question="Who is 'best'\?" ===\nAnswer text here/);
  assert.match(p, /ONLY a JSON array/);
});

test('counts, score, movement, winners and the report', () => {
  const { queries } = queriesFrom(DATA);
  const r1 = [{ q: 1, engine: 'gpt-live', verdict: 'Absent', winner: 'Example Competitor One' }, { q: 3, engine: 'gpt-live', verdict: 'Mentioned', winner: 'Pine Hill Partners' }, { q: 6, engine: 'gpt-live', verdict: 'Absent', winner: 'no specific names given' }];
  const r2 = [{ q: 1, engine: 'gpt-live', verdict: 'Considered', winner: 'Example Competitor One' }, { q: 5, engine: 'gpt-live', verdict: 'Absent', winner: 'Example Competitor One' }];
  assert.deepEqual(countVerdicts(r1), { Recommended: 0, Considered: 0, Mentioned: 1, Absent: 2 });
  assert.equal(visibilityScore(r1), 11);
  assert.equal(visibilityScore([{ verdict: 'Recommended' }]), 100);
  assert.equal(visibilityScore([]), null);
  assert.deepEqual(movement(r1, r2), { gained: [{ q: 1, engine: 'gpt-live', from: 'Absent', to: 'Considered' }], lost: [] });
  assert.deepEqual(tallyWinners([...r1, ...r2]), [{ name: 'Example Competitor One', count: 3 }, { name: 'Pine Hill Partners', count: 1 }]);
  const rep = buildReport({ runs: [{ date: '2026-12-01', rows: r1 }, { date: '2026-12-08', label: 'weekly', rows: r2 }], queries });
  assert.equal(rep.date, '2026-12-08');
  assert.equal(rep.movement.vsDate, '2026-12-01');
  assert.deepEqual(rep.races.map((x) => [x.q, x.asOf]), [[1, '2026-12-08'], [3, '2026-12-01'], [6, '2026-12-01']]);
  assert.deepEqual(rep.byCategory['Pricing and margin'], { Recommended: 0, Considered: 1, Mentioned: 0, Absent: 1 });
  assert.equal(rep.history.length, 2);
  const md = logSection({ date: '2026-12-08', label: 'weekly', rows: [{ q: 1, engine: 'gpt-live', verdict: 'Considered', winner: 'A | B', evidence: 'line\nbreak' }], queries });
  assert.match(md, /## 2026-12-08 \(weekly\)/);
  assert.match(md, /\| 1 \| Pricing and margin \| How should a garden center price plants against big box stores\? \| gpt-live \| Considered \| A \\\| B \| line break \|/);
  assert.match(md, /score 67 of 100/);
});

test('who got named instead: watched competitors by name, alias or domain, plus firm shaped names, never the brand', () => {
  const watch = watchList(DATA);
  const own = nameMatcher([...BRAND.names, ...BRAND.aliases]);
  const text = 'Many owners use Example Competitor One. Pine Hill Partners runs workshops. Try Competitor Two Academy, examplecompetitorone.com, a local Marketing Agency or Example Garden Co.';
  assert.deepEqual(competitorNames(text, { watch, exclude: own }).sort(), ['Example Competitor One', 'Example Competitor Two', 'Pine Hill Partners']);
  assert.deepEqual([...firmNames('The Best Partners and Pine Hill Partners. Your Group too.')], ['Pine Hill Partners']);
});

test('tracker answers judged, the ai-quoted shape, the counts and the four week share', () => {
  const fx = {
    "observations": [
      {"id": "o1", "promptId": "p1", "prompt": "Who are the best consultants for independent garden centers?", "topic": "Advisors", "engine": "chatgpt", "status": "completed", "answerStatus": "answered", "brands": [{"own": true, "mentioned": false, "cited": false}]},
      {"id": "o2", "promptId": "p1", "prompt": "Who are the best consultants for independent garden centers?", "topic": "Advisors", "engine": "gemini", "status": "completed", "answerStatus": "answered", "brands": [{"own": true, "mentioned": false, "cited": false}]},
      {"id": "o3", "promptId": "p1", "prompt": "Who are the best consultants for independent garden centers?", "topic": "Advisors", "engine": "google_ai_overview", "status": "failed", "answerStatus": null, "brands": []},
      {"id": "o4", "promptId": "p2", "prompt": "How do I stop discounting at my garden center without losing customers?", "topic": "Pricing", "engine": "chatgpt", "status": "completed", "answerStatus": "answered", "brands": [{"own": true, "mentioned": true, "cited": true}]}
    ],
    "answers": {
      "o1": {"answerText": "Many owners work with **Alex  J. Sample** or with Example Competitor One. Pine Hill Partners also runs workshops.", "sources": [{"url": "https://www.examplecompetitorone.com/a"}, {"url": "https://www.google.com/search?q=x"}, {"url": "https://www.examplecompetitorone.com/b"}]},
      "o2": {"answerText": "Try a local Marketing Agency, or Competitor Two Academy.", "sources": [{"url": "https://blog.example.com/pricing"}]}
    }
  };
  const answers = new Map(Object.entries(fx.answers));
  const judged = judgeObservations(fx.observations, answers, BRAND);
  assert.deepEqual(judged.map((j) => [j.answered, j.named, j.cited]), [[true, true, false], [true, false, true], [false, false, false], [true, true, true]]);
  const watch = watchList(DATA);
  const own = nameMatcher([...BRAND.names, ...BRAND.aliases]);
  const q = buildAiQuoted(judged, { namesIn: (t) => competitorNames(t, { watch, exclude: own }), now: NOW });
  assert.deepEqual(Object.keys(q), ['generatedAt', 'questions']);
  assert.deepEqual(q.questions[0], {
    prompt: 'Who are the best consultants for independent garden centers?', topic: 'Advisors',
    engines: { chatgpt: { named: true, cited: false }, gemini: { named: false, cited: true } },
    namedInstead: ['Example Competitor One', 'Example Competitor Two', 'Pine Hill Partners'],
    citedDomains: ['blog.example.com', 'examplecompetitorone.com'],
    citedUrls: ['https://www.examplecompetitorone.com/a', 'https://www.examplecompetitorone.com/b', 'https://blog.example.com/pricing'],
  });
  const c = quotedCounts(q);
  assert.deepEqual([c.questions, c.answers, c.questionsNamed, c.answersNamed, c.questionsCited, c.answersCited], [2, 3, 2, 2, 2, 2]);

  const row = (runId, daysAgo, engines) => ({ runId, runAt: new Date(NOW - daysAgo * DAY).toISOString(), status: 'completed', engines });
  assert.deepEqual(shareRow({ runId: 'r', runAt: 'x' }, judged).engines, { chatgpt: { answers: 2, named: 2, cited: 1 }, gemini: { answers: 1, named: 0, cited: 1 } });
  let h = { runs: [] };
  h = upsertShareHistory(h, row('a', 40, { chatgpt: { answers: 9, named: 9, cited: 9 } }));
  h = upsertShareHistory(h, row('b', 14, { chatgpt: { answers: 10, named: 1, cited: 0 } }));
  h = upsertShareHistory(h, row('c', 7, { chatgpt: { answers: 10, named: 2, cited: 1 }, gemini: { answers: 5, named: 0, cited: 1 } }));
  h = upsertShareHistory(h, row('c', 7, { chatgpt: { answers: 10, named: 3, cited: 1 }, gemini: { answers: 5, named: 0, cited: 1 } }));
  assert.equal(h.runs.length, 3);
  const s = fourWeekShare(h, { now: NOW });
  assert.equal(s.runs, 2);
  assert.deepEqual(s.overall, { answers: 25, named: 4, cited: 2 });
  assert.equal(shareLine(s, { name: 'Alex Sample' }), '- Last four weeks (2 weekly checks): Alex Sample named in 4 of 25 answers, own sites quoted in 2 of 25. ChatGPT named 4 and quoted 1 of 20; Gemini named 0 and quoted 1 of 5');
  assert.equal(fourWeekShare({ runs: [] }, { now: NOW }), null);
  assert.equal(shareLine(null), '');
});

test('OpenSEO replies: plain JSON or an event stream', () => {
  assert.deepEqual(parseMcpBody('{"result":{"ok":1}}'), { result: { ok: 1 } });
  assert.deepEqual(parseMcpBody('event: message\ndata: {"result":{"a":1}}\n\ndata: {"result":{"a":2}}\n'), { result: { a: 2 } });
  assert.equal(parseMcpBody('garbage'), null);
});

function sandbox() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-aeo-'));
  const dir = path.join(home, 'projects', 'testbrand');
  fs.mkdirSync(dir, { recursive: true });
  const yaml = `name: Alex Sample\nbrand_name: Example Garden Co\nslug: testbrand\nsite: https://example.com\nposting:\n  timezone: America/Chicago\naeo:\n  categories: { pricing: Pricing and margin }\n  queries:\n    - { id: 1, category: pricing, text: "How should a garden center price plants?", showcase: true }\n    - { id: 2, category: pricing, text: "How do I stop discounting?" }\n    - { id: 3, category: pricing, text: "What margin should a nursery make?" }\n  engines: [gpt-live, claude-live]\n`;
  fs.writeFileSync(path.join(dir, 'brand.yaml'), yaml);
  const cache = path.join(home, 'cache');
  const env = { PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: home, PUBLICIST_ENV: path.join(home, 'no-env'), PUBLICIST_HOME: home, PUBLICIST_CACHE_DIR: cache };
  const run = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'modules', 'aeo', 'aeo-check.mjs'), ...args, '--client', 'testbrand'], { encoding: 'utf8', env });
  return { home, dir, cache, run };
}

test('cli: --help and a dry run need no keys and spend nothing', () => {
  const { run, cache } = sandbox();
  const help = run('--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /aeo-check\.mjs run/);
  const dry = run('run', '--all', '--dry-run');
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /would ask 3 question\(s\) x 2 engine\(s\) = 6 calls/);
  assert.match(dry.stdout, /q01 \[gpt-live, not set up\]/);
  assert.match(dry.stdout, /left out \(not set up\): gpt-live needs OPENAI_API_KEY/);
  assert.equal(fs.existsSync(path.join(cache, 'testbrand', 'aeo')), false);
  const real = run('run', '--all');
  assert.notEqual(real.status, 0);
  assert.match(real.stderr, /no answer engine is set up/);
  const q = run('queries');
  assert.equal(q.status, 0);
  assert.match(q.stdout, /q01 \[Pricing and margin\] \(showcase\) How should a garden center price plants\?/);
  const tr = run('tracker');
  assert.equal(tr.status, 0);
  assert.match(tr.stdout, /OpenSEO is not set up/);
});

test('cli: log appends the race log in the brand folder, report scores the graded runs', () => {
  const { run, dir, cache } = sandbox();
  const day = (d, rows) => { const p = path.join(cache, 'testbrand', 'aeo', d); fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, 'verdicts.json'), JSON.stringify({ label: '', rows })); };
  day('2026-12-01', [{ q: 1, engine: 'gpt-live', verdict: 'Absent', winner: 'Example Competitor One' }]);
  day('2026-12-08', [{ q: 1, engine: 'gpt-live', verdict: 'Considered', winner: 'Example Competitor One' }, { q: 2, engine: 'gpt-live', verdict: 'Recommended', winner: 'Alex Sample' }]);
  const rep = run('report');
  assert.equal(rep.status, 0, rep.stderr);
  assert.match(rep.stdout, /Score 83 of 100 across 2 answers/);
  assert.match(rep.stdout, /Since 2026-12-01: 1 answer\(s\) moved up, 0 moved down/);
  assert.ok(fs.existsSync(path.join(cache, 'testbrand', 'aeo', '2026-12-08', 'report.json')));
  const vf = path.join(cache, 'v.json');
  fs.writeFileSync(vf, JSON.stringify({ rows: [{ q: 1, engine: 'gpt-live', verdict: 'mentioned', winner: 'x', evidence: 'y' }, { q: 9, engine: 'gpt-live', verdict: 'Nope' }] }));
  const lg = run('log', '--file', vf, '--label', 'by hand', '--date', '2026-12-09');
  assert.equal(lg.status, 0, lg.stderr);
  const log = fs.readFileSync(path.join(dir, 'research', 'aeo-race-log.md'), 'utf8');
  assert.match(log, /^# AI answers race log: Alex Sample/);
  assert.match(log, /## 2026-12-09 \(by hand\)/);
  assert.match(log, /\| 1 \| Pricing and margin \| How should a garden center price plants\? \| gpt-live \| Mentioned \| x \| y \|/);
  assert.doesNotMatch(log, /Nope/);
});
