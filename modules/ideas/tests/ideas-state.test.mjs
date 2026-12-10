// The ideas engine: the card gates, the AI test record, kills, the board rules, the script stamp
// and the page. Offline, keyless, no model: canned replies stand in for the plain model.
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
// Fixture transcripts and canned model replies, written to a temp folder so the repo carries no fixture files.
const FIXTURE_FILES = {
 "call-100200300.vtt": "WEBVTT\n\n00:25:30.000 --> 00:25:44.000\nSo how do you hire for the counter?\n\n00:25:44.000 --> 00:26:05.000\nWhat I ask every new hire on day one is which plant they would never sell to a beginner, and that one question tells me more than the whole interview.\n\n00:26:05.000 --> 00:26:30.000\nIf they say nothing, they have never watched a customer kill a plant and come back angry. That person is not ready for the counter yet.\n",
 "episode-a1b2c3d4.txt": "Jordan Host (11:50.200)\nWelcome back. Today we are talking about pricing in the slow months.\n\nAlex Sample (12:10.000)\nThe first spring we raised prices on the perennials by ten percent, I was sure we would lose half our regulars. We lost two customers and the margin went up eleven points. Nobody asked about the price, they asked whether the plants would come back next year.\n\nJordan Host (13:05.500)\nSo what did you learn from that?\n\nAlex Sample (13:20.000)\nThat the price was never the thing people were worried about. They were worried about wasting a season.\n",
 "fake-model-covered.json": "{\n  \"match\": [\n    {\n      \"when\": \"strict grader\",\n      \"reply\": \"{\\\"shape\\\": \\\"experiential\\\", \\\"shapeWhy\\\": \\\"A good answer depends on having run a counter through many seasons.\\\", \\\"summary\\\": \\\"The assistant said to raise prices slowly, explain the change to customers and watch the numbers for a month or two.\\\", \\\"points\\\": [\\\"raise slowly\\\", \\\"explain the change\\\", \\\"watch the numbers\\\"], \\\"beats\\\": [{\\\"n\\\": 1, \\\"verdict\\\": \\\"covered\\\", \\\"evidence\\\": \\\"Raise prices slowly, a few percent at a time.\\\", \\\"why\\\": \\\"No answer says the worry is about a wasted season.\\\", \\\"miss\\\": \\\"\\\"}, {\\\"n\\\": 2, \\\"verdict\\\": \\\"covered\\\", \\\"evidence\\\": \\\"Explain the change to customers so they understand.\\\", \\\"why\\\": \\\"It says to explain the change but not to sell the outcome.\\\", \\\"miss\\\": \\\"\\\"}, {\\\"n\\\": 3, \\\"verdict\\\": \\\"covered\\\", \\\"evidence\\\": \\\"Raise prices slowly, a few percent at a time.\\\", \\\"why\\\": \\\"Nothing about the counter question or new hires at all.\\\", \\\"miss\\\": \\\"\\\"}]}\"\n    }\n  ],\n  \"default\": \"Raising prices at a small garden center is a normal part of running the business. Start by looking at your costs for the season: plants, soil, labor and rent. Compare your prices with the stores near you, but do not try to match the big box stores. Raise prices slowly, a few percent at a time, and explain the change to customers so they understand. Watch your sales numbers for a month or two after the change. Offer a loyalty card for regulars so they feel looked after. Train your staff to talk about quality and care tips rather than discounts. Review your prices again at the end of the season and adjust where needed. Assuming you run a single location, this plan keeps the risk small.\"\n}",
 "fake-model-pass.json": "{\n  \"match\": [\n    { \"when\": \"strict grader\", \"reply\": \"{\\\"shape\\\": \\\"experiential\\\", \\\"shapeWhy\\\": \\\"A good answer depends on having run a counter through many seasons.\\\", \\\"summary\\\": \\\"The assistant said to raise prices slowly, explain the change to customers and watch the numbers for a month or two.\\\", \\\"points\\\": [\\\"raise slowly\\\", \\\"explain the change\\\", \\\"watch the numbers\\\"], \\\"beats\\\": [ { \\\"n\\\": 1, \\\"verdict\\\": \\\"missing\\\", \\\"evidence\\\": \\\"\\\", \\\"why\\\": \\\"No answer says the worry is about a wasted season.\\\", \\\"miss\\\": \\\"It did not say that buyers worry about a wasted season, not the price.\\\" }, { \\\"n\\\": 2, \\\"verdict\\\": \\\"partial\\\", \\\"evidence\\\": \\\"Explain the change to customers so they understand.\\\", \\\"why\\\": \\\"It says to explain the change but not to sell the outcome.\\\", \\\"miss\\\": \\\"It did not say to answer the real question, whether the plant comes back.\\\" }, { \\\"n\\\": 3, \\\"verdict\\\": \\\"missing\\\", \\\"evidence\\\": \\\"\\\", \\\"why\\\": \\\"Nothing about the counter question or new hires at all.\\\", \\\"miss\\\": \\\"It never said to ask a new hire which plant they would never sell.\\\" } ] }\" }\n  ],\n  \"default\": \"Raising prices at a small garden center is a normal part of running the business. Start by looking at your costs for the season: plants, soil, labor and rent. Compare your prices with the stores near you, but do not try to match the big box stores. Raise prices slowly, a few percent at a time, and explain the change to customers so they understand. Watch your sales numbers for a month or two after the change. Offer a loyalty card for regulars so they feel looked after. Train your staff to talk about quality and care tips rather than discounts. Review your prices again at the end of the season and adjust where needed. Assuming you run a single location, this plan keeps the risk small.\"\n}\n"
};
const FIX = fs.mkdtempSync(path.join(os.tmpdir(), 'ideas-fixtures-'));
for (const [name, body] of Object.entries(FIXTURE_FILES)) fs.writeFileSync(path.join(FIX, name), body);
const SCRIPT = path.join(MOD, 'ideas-state.mjs');
const YAML = (await import('yaml')).default;

// ---- one sandbox for the whole file: a brand, two catalogs, a pinned date, canned model replies
const BOX = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-ideas-'));
const HOME = path.join(BOX, 'home');
const brandDir = path.join(HOME, 'projects', 'testbrand');
fs.mkdirSync(brandDir, { recursive: true });
const brand = YAML.parse(fs.readFileSync(path.join(ROOT, 'projects', 'example', 'brand.yaml'), 'utf8'));
brand.slug = 'testbrand';
brand.voice.never_words = ['always'];
brand.ideas = { core: { territory: 'money', max_per_week: 1, terms: ['price', 'prices', 'margin', 'discount'] } };
fs.writeFileSync(path.join(brandDir, 'brand.yaml'), YAML.stringify(brand));

const CAT = path.join(BOX, 'catalog');
fs.mkdirSync(path.join(CAT, 'podcast'), { recursive: true });
fs.mkdirSync(path.join(CAT, 'coaching'), { recursive: true });
fs.writeFileSync(path.join(CAT, 'podcast', 'manifest.json'), JSON.stringify({ episodes: [{
  recording_id: 'a1b2c3d4e5f6', date: '2024-03-12', title: 'Pricing in the slow months', guest: '', duration_min: 40,
  txt: path.join(FIX, 'episode-a1b2c3d4.txt'),
  tag: { topic: 'pricing', keywords: ['perennials', 'margin'], moments: [{ start: '12:00', end: '13:00', title: 'Raising perennial prices', why: 'Lost two customers, margin up eleven points', pillar: 'Pricing and margin' }, { start: '13:20', end: '14:30', title: 'What people really worry about', why: 'A wasted season, not the price', pillar: 'Pricing and margin' }] },
}] }));
fs.writeFileSync(path.join(CAT, 'coaching', 'manifest.json'), JSON.stringify({ episodes: [{
  video_id: '100200300', date: '2023-06-08', title: 'Members call', duration_min: 60, has_transcript: true,
  transcript: path.join(FIX, 'call-100200300.vtt'),
  tag: { topic: 'hiring', keywords: ['counter'], moments: [{ start: '25:30', end: '26:00', title: 'The day one question', why: 'One question beats the interview', pillar: 'Hiring and keeping staff' }, { start: '26:05', end: '26:30', title: 'Not ready for the counter', why: 'Never watched a plant die', pillar: 'Hiring and keeping staff' }] },
}] }));

const ENV = {
  SOCIAL_MACHINE_ENV: path.join(BOX, 'no-such-env-file'),
  SOCIAL_MACHINE_HOME: HOME,
  SOCIAL_MACHINE_CACHE_DIR: path.join(BOX, 'cache'),
  SOCIAL_MACHINE_CLIENT: '',
  SM_CATALOG_DIR: CAT,
  SM_TODAY: '2026-12-07',
  SM_CLAUDE_FAKE: path.join(FIX, 'fake-model-pass.json'),
  SM_STORYBOARDS_DIR: path.join(BOX, 'storyboards'),
};
Object.assign(process.env, ENV);
test.after(() => fs.rmSync(BOX, { recursive: true, force: true }));
const I = await import(SCRIPT);
const { renderIdeasPage } = await import(path.join(MOD, 'ideas-page.mjs'));

let n = 0;
const freshState = () => path.join(BOX, `state-${++n}`);
const open = async (dir = freshState()) => { const E = await I.init(['--client', 'testbrand', '--dir', dir]); I.resetCatalogCache(); return E; };
const cli = (args, extra = {}) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, ...ENV, ...extra } });

const QUESTION = 'Should my garden center raise prices this spring?';
const BEATS = ['People worry about a wasted season, not the price', 'Answer whether the plant comes back next year', 'Ask a new hire which plant they would never sell'];

function goodIdea(testId, over = {}) {
  const section = (title, role, length) => ({ title, role, length, screen: 'Alex at the potting table with three price tags', why: 'This is where the viewer sees the fear up close', beats: ['The first spring we touched the perennials', 'What the regulars said at the counter'], landOn: 'The price was never the question', bridge: 'So what were they really asking' });
  return {
    id: 'the-price-was-never-the-worry', type: 'good-looking-mistake', format: 'table', territory: 'people',
    titles: [
      { level: 'A', title: 'I raised prices ten percent and lost two customers' },
      { level: 'B', title: 'My customers never cared about the price tag' },
      { level: 'C', title: 'Should a small garden center raise prices?', search: { query: 'should a garden center raise prices' } },
    ],
    promise: 'By the end you can raise a price without losing the regulars you care about.',
    storyLine: 'A ten percent rise cost two customers and added eleven points of margin.',
    wrongBelief: 'Customers leave the moment a price goes up, so you hold prices as long as you can.',
    viewerBefore: 'Afraid to touch prices in case the regulars walk out the door.',
    viewerAfter: 'Knows the real worry is a wasted season and answers that worry first.',
    learns: ['The worry is a wasted season', 'Answer the question under the question', 'One counter question tells you who is ready'],
    arc: 'Start with the fear, show the real numbers, then turn to what buyers actually asked.',
    aiTest: { testId, question: QUESTION },
    askInstead: ['What does a customer lose if this plant dies?', 'Which plant would you never sell a beginner?', 'What do buyers ask before they pay?'],
    skeleton: [section('The fear', 'hook', '1 min'), section('The numbers', 'setup', '1.5 min'), section('What they asked', 'turn', '2 min'), section('The counter test', 'proof', '2 min'), section('What to do this spring', 'close', '1 min')],
    stories: [
      { label: 'Podcast episode, March 2024: raising perennial prices', source: 'episode', ref: 'episode:a1b2c3d4@12:10', url: 'https://example.com/podcast/pricing', quote: 'We lost two customers and the margin went up eleven points.' },
      { label: 'Coaching call, June 2023: the day one question', source: 'coaching call', ref: 'coaching:100200300@25:44', url: '', quote: 'which plant they would never sell to a beginner, and that one question tells me more than the whole interview' },
    ],
    riffPrompts: ['The look on the first regular at the till', 'The plant you would never sell a beginner', 'The season a customer came back angry'],
    funFactor: { score: 4, why: 'A table full of perennials with price tags to flip, and a grin at the eleven points.' },
    score: { raw: { talk: 5, pull: 4, title: 4, onlyHost: 5, shoot: 4 }, against: 'Pricing advice is everywhere and a viewer may think this is one more pep talk about raising prices.' },
    namesOk: [],
    ...over,
  };
}
async function passingTest() {
  process.env.SM_CLAUDE_FAKE = path.join(FIX, 'fake-model-pass.json');
  return I.runAiTest({ question: QUESTION, beats: BEATS });
}
const errorsOf = (r) => r.report.rejected.map((x) => x.note).join(' | ');

// ---- small pure pieces ------------------------------------------------------------------------
test('weekOf: a Sunday writes for the next Monday, any other day for its own week', () => {
  assert.equal(I.weekOf('2026-12-06'), '2026-12-07');
  assert.equal(I.weekOf('2026-12-07'), '2026-12-07');
  assert.equal(I.weekOf('2026-12-10'), '2026-12-07');
});

test('refs, moments and transcripts: refOf, parseRef, readCues, quoteMatch', async () => {
  await open();
  const rec = { kind: 'episode', id: 'a1b2c3d4', transcript: path.join(FIX, 'episode-a1b2c3d4.txt'), durationMin: 40, tag: { moments: [{ start: '12:00', end: '14:00', title: 't' }] } };
  assert.equal(I.refOf(rec, 725), 'episode:a1b2c3d4@12:05');
  assert.deepEqual(I.parseRef('coaching:100200300@25:44'), { kind: 'coaching', id: '100200300', at: 1544 });
  assert.equal(I.parseRef('reddit:abc'), null);
  const cues = I.readCues(rec);
  assert.equal(cues.length, 4);
  assert.equal(cues[1].who, 'Alex Sample');
  assert.equal(cues[1].t, 730);
  assert.match(cues[3].text, /wasting a season/, 'the last block runs to the end of the file');
  const vtt = I.readCues({ transcript: path.join(FIX, 'call-100200300.vtt') });
  assert.equal(vtt[1].t, 1544);
  // the quote on a card is cleaned for camera, so filler may be cut, the words may not change
  assert.equal(I.quoteMatch('We lost two customers and, um, the margin went up eleven points.', rec).ok, true);
  assert.equal(I.quoteMatch('We doubled every price and nobody noticed at all.', rec).ok, false);
  assert.equal(I.quoteMatch('too short', rec).ok, false);
  // a moment time far past the end of a recording is not trusted
  const m = I.momentsOf({ durationMin: 10, tag: { moments: [{ start: '5:00', end: '159:00' }] } });
  assert.equal(m[0].end, 300 + 180);
});

test('the name screen flags a stray capitalized name and leaves the brand and plain words alone', async () => {
  const E = await open();
  assert.deepEqual(I.nameHits('A member said Margaret runs the counter.', { free: E.cfg.namesFree }), ['Margaret']);
  assert.deepEqual(I.nameHits('Alex Sample tells this one on the podcast.', { free: E.cfg.namesFree }), []);
  assert.deepEqual(I.nameHits('Will it grow back in May?', { free: E.cfg.namesFree }), []);
});

// ---- the AI test ------------------------------------------------------------------------------
test('aitest: the stricter of two graders counts, the record is saved, coverage decides', async () => {
  await open();
  const rec = await passingTest();
  assert.equal(rec.verdict, 'pass');
  assert.equal(rec.coverage, 0.5);
  assert.equal(rec.samples, 2);
  assert.equal(rec.model, 'fake');
  assert.equal(rec.misses.length, 3);
  process.env.SM_CLAUDE_FAKE = path.join(FIX, 'fake-model-covered.json');
  const bad = await I.runAiTest({ question: 'How do I price perennials?', beats: BEATS });
  assert.equal(bad.verdict, 'reject');
  assert.equal(bad.coverage, 3);
  await assert.rejects(I.runAiTest({ question: QUESTION, beats: ['only one'] }), /exactly three beats/);
  process.env.SM_CLAUDE_FAKE = path.join(FIX, 'fake-model-pass.json');
});

test('a grader stub is thrown away: judgeOk wants real reasons', () => {
  assert.equal(I.judgeOk({ summary: 'test', shapeWhy: 'x', beats: [] }, ['a', 'b', 'c']), false);
  assert.equal(I.judgeOk(I.parseJudge('noise {"summary": "x"} more'), ['a']), false);
});

// ---- the card gates ---------------------------------------------------------------------------
test('a clean card passes every gate, and a private story loses its link', async () => {
  await open();
  const rec = await passingTest();
  const idea = goodIdea(rec.testId);
  idea.stories[1].url = 'https://example.com/private-call';
  const r = await I.applyRun({ ideas: [idea] }, { dry: true });
  assert.deepEqual(r.report.rejected, [], errorsOf(r));
  assert.equal(r.report.accepted[0].total, 31);
  assert.ok(r.report.warnings.some((w) => /url dropped/.test(w)));
  const stored = r.board.ideas[0];
  assert.equal(stored.stories[1].url, '');
  assert.equal(stored.runtime, '8 min');
  assert.equal(stored.skeleton[2].at, '2:30');
  assert.equal(stored.titles[2].search.query, 'should a garden center raise prices');
});

test('each important rule fails a card with a plain reason', async () => {
  await open();
  const rec = await passingTest();
  const cases = [
    [(c) => { c.promise = 'By the end you can raise a price — and keep the regulars you care about.'; }, /promise: has a dash/],
    [(c) => { c.storyLine = 'Customers always leave when a price goes up, or so everyone thinks.'; }, /says "always"/],
    [(c) => { c.arc = 'Start with the fear, then it is a game changer for the whole spring season.'; }, /banned phrase "game changer"/],
    [(c) => { c.stories[0].quote = 'We doubled every price in the store and nobody noticed at all.'; }, /quote was not found in the transcript/],
    [(c) => { c.stories[1].label = 'Coaching call: the day one question'; }, /with the year/],
    [(c) => { c.stories = [c.stories[0]]; }, /1 real stories linked, want 2/],
    [(c) => { c.skeleton[2].role = 'proof'; }, /no turn/],
    [(c) => { c.skeleton = c.skeleton.slice(0, 4); }, /want 5 to 8/],
    [(c) => { c.score.raw.pull = 2; c.score.raw.title = 2; }, /under 28/],
    [(c) => { c.score.raw.onlyHost = 3; }, /Only the host 3 is under the floor of 4/],
    [(c) => { c.score.against = 'Too common.'; }, /score\.against is missing or too thin/],
    [(c) => { c.funFactor.score = 2; }, /fun factor 2 is under the floor of 3/],
    [(c) => { c.titles[0].title = 'My pricing tier list for the spring season'; }, /off limits frame: meme format/],
    [(c) => { c.titles[1].title = 'How to price perennials in a small shop'; }, /generic how to/],
    [(c) => { c.viewerAfter = 'Knows what Margaret learned at the counter about a wasted season.'; }, /names to look at.*Margaret/],
    [(c) => { c.askInstead = ['Which plant?', 'Why?', 'Not a question']; }, /not a question/],
    [(c) => { c.type = 'listicle'; }, /type "listicle"/],
    [(c) => { c.aiTest.testId = 'abcdefabcdef'; }, /has no record/],
  ];
  for (const [mutate, want] of cases) {
    const idea = goodIdea(rec.testId);
    mutate(idea);
    const r = await I.applyRun({ ideas: [idea] }, { dry: true });
    assert.match(errorsOf(r), want, `expected ${want} for ${mutate}`);
  }
  // names the writer looked at and listed are fine
  const ok = goodIdea(rec.testId, { namesOk: ['Margaret'] });
  ok.viewerAfter = 'Knows what Margaret learned at the counter about a wasted season.';
  assert.deepEqual((await I.applyRun({ ideas: [ok] }, { dry: true })).report.rejected, []);
});

test('a card resting on a failing or fake AI test is refused', async () => {
  await open();
  process.env.SM_CLAUDE_FAKE = path.join(FIX, 'fake-model-covered.json');
  const bad = await I.runAiTest({ question: QUESTION, beats: BEATS.map((b) => `${b} again`) });
  process.env.SM_CLAUDE_FAKE = path.join(FIX, 'fake-model-pass.json');
  let r = await I.applyRun({ ideas: [goodIdea(bad.testId)] }, { dry: true });
  assert.match(errorsOf(r), /AI test on record says reject/);
  // a fixture record never carries a card when the canned model is not in use
  const good = await passingTest();
  delete process.env.SM_CLAUDE_FAKE;
  r = await I.applyRun({ ideas: [goodIdea(good.testId)] }, { dry: true });
  process.env.SM_CLAUDE_FAKE = path.join(FIX, 'fake-model-pass.json');
  assert.match(errorsOf(r), /test fixture, not a real test/);
});

test('the core cap: one idea a week reads as the core subject, the second is turned down', async () => {
  await open();
  const rec = await passingTest();
  const a = goodIdea(rec.testId, { territory: 'money' });
  const b = goodIdea(rec.testId, { id: 'a-second-money-idea', type: 'judgment', territory: 'money', titles: [
    { level: 'A', title: 'The discount that cost me a whole season' },
    { level: 'B', title: 'Why the cheapest plant on the bench loses money' },
    { level: 'C', title: 'Do discounts help a garden center?', search: null },
  ] });
  b.stories = [
    { label: 'Podcast episode, March 2024: what people really worry about', source: 'episode', ref: 'episode:a1b2c3d4@13:20', url: '', quote: 'the price was never the thing people were worried about' },
    { label: 'Coaching call, June 2023: not ready for the counter', source: 'coaching call', ref: 'coaching:100200300@26:05', url: '', quote: 'they have never watched a customer kill a plant and come back angry' },
  ];
  const r = await I.applyRun({ ideas: [a, b] }, { dry: true });
  assert.deepEqual(r.report.accepted.map((x) => x.id), ['the-price-was-never-the-worry']);
  assert.deepEqual(r.report.rejected.map((x) => x.gate), ['core-cap'], errorsOf(r));
  // the same two cards with one story shared: the better score keeps it
  b.stories[0] = { ...a.stories[0] };
  b.territory = 'people';
  b.titles[0].title = 'The plant I would never sell a beginner';
  b.titles[1].title = 'One counter question beats the whole interview';
  b.titles[2].title = 'What should I ask a new garden center hire?';
  const r2 = await I.applyRun({ ideas: [a, b] }, { dry: true });
  assert.deepEqual(r2.report.rejected.map((x) => x.gate), ['story-reuse'], errorsOf(r2));
});

// ---- kills and the gates they raise -----------------------------------------------------------
test('three kills for one reason raise that gate', async () => {
  const E = await open();
  const k = (id, reason) => ({ id, reason, at: '2026-12-01T00:00:00Z' });
  E.S.write('killed.json', { killed: [k('a1', 'not-fun'), k('a2', 'not-fun'), k('a3', 'not-fun'), k('b1', 'too-basic'), k('b2', 'too-basic'), k('b3', 'too-basic'), k('c1', 'off-brand')] });
  const g = I.derivedGates(I.loadKills(), I.DEFAULT_LIMITS);
  assert.equal(g.funMin, 4);
  assert.equal(g.coverLimit, 1.5);
  assert.equal(g.onlyHostMin, 4, 'one off brand kill is taste, not a rule');
  assert.equal(g.notes.length, 2);
  const rec = await passingTest();
  const idea = goodIdea(rec.testId, { funFactor: { score: 3, why: 'A table full of perennials with price tags to flip.' } });
  const r = await I.applyRun({ ideas: [idea] }, { dry: true });
  assert.match(errorsOf(r), /fun factor 3 is under the floor of 4/);
});

// ---- the command line: commit, page, script stamp, export, kill -------------------------------
test('commit, the page, the script stamp, export and kill, through the command line', async () => {
  const dir = freshState();
  const base = ['--client', 'testbrand', '--dir', dir];
  let res = cli(['aitest', '--question', QUESTION, '--beats', BEATS.join('|'), ...base]);
  assert.equal(res.status, 0, res.stderr);
  const rec = JSON.parse(res.stdout);
  const runFile = path.join(BOX, 'run.json');
  fs.writeFileSync(runFile, JSON.stringify({ result: 'ok', candidates: 3, ideas: [goodIdea(rec.testId)], rejected: [{ candidate: 'weak-one: a pep talk', type: 'judgment', gate: 'aitest', note: 'covered 2 of 3' }] }));

  res = cli(['check', runFile, ...base]);
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.equal(JSON.parse(res.stdout).ok, true);
  assert.equal(fs.existsSync(path.join(dir, 'ideas.json')), false, 'check writes nothing');

  res = cli(['commit', runFile, ...base]);
  assert.equal(res.status, 0, res.stderr);
  const board = JSON.parse(fs.readFileSync(path.join(dir, 'ideas.json'), 'utf8'));
  assert.equal(board.ideas.length, 1);
  assert.equal(board.week, '2026-12-07');
  assert.equal(board.runStatus.new, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'rejected.json'), 'utf8')).rejected.length, 1);
  const html = fs.readFileSync(path.join(dir, 'ideas.html'), 'utf8');
  assert.match(html, /I raised prices ten percent and lost two customers/);
  assert.doesNotMatch(html, /coaching:100200300|episode:a1b2c3d4|private-call/, 'no ref and no private link on the page');

  // the same id again is a dedup, the same type this week needs --replace
  res = cli(['commit', runFile, ...base]);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /dedup/);

  // the script stamp
  res = cli(['script', 'the-price-was-never-the-worry', '--status', 'writing', ...base]);
  assert.equal(res.status, 0, res.stderr);
  res = cli(['script', 'the-price-was-never-the-worry', '--status', 'ready', ...base]);
  assert.notEqual(res.status, 0, 'ready needs a link or a file');
  const scriptFile = path.join(BOX, 'script.md');
  fs.writeFileSync(scriptFile, '# script');
  res = cli(['script', 'the-price-was-never-the-worry', '--status', 'ready', '--file', scriptFile, ...base]);
  assert.equal(res.status, 0, res.stderr);
  let idea = JSON.parse(fs.readFileSync(path.join(dir, 'ideas.json'), 'utf8')).ideas[0];
  assert.equal(idea.script.status, 'ready');
  assert.equal(idea.script.file, scriptFile);
  assert.match(fs.readFileSync(path.join(dir, 'ideas.html'), 'utf8'), /Open the script/);
  res = cli(['script', 'the-price-was-never-the-worry', '--status', 'failed', '--note', 'the model — timed out', ...base]);
  idea = JSON.parse(fs.readFileSync(path.join(dir, 'ideas.json'), 'utf8')).ideas[0];
  assert.equal(idea.script.note, 'the model timed out', 'no dash reaches the page');

  // export for the weekly run
  res = cli(['export-bank', '--with-meta', ...base]);
  const bank = JSON.parse(res.stdout);
  assert.equal(bank.ideas[0].ideaId, 'the-price-was-never-the-worry');
  assert.equal(bank.ideas[0].angle, 'The mistake that looks like a good idea');
  assert.equal(bank.mode, 'beside');
  res = cli(['export-bank', ...base], { SM_TODAY: '2026-12-20' });
  assert.deepEqual(JSON.parse(res.stdout), [], 'a stale run exports nothing');
  assert.match(res.stderr, /exporting nothing/);

  // storyboard block
  res = cli(['storyboard', 'the-price-was-never-the-worry', ...base]);
  assert.match(res.stdout, /\*\*Idea:\*\* the-price-was-never-the-worry/);

  // a thumbs down is permanent: by id and by title
  res = cli(['kill', 'the-price-was-never-the-worry', '--reason', 'nope', ...base]);
  assert.notEqual(res.status, 0);
  res = cli(['kill', 'the-price-was-never-the-worry', '--reason', 'done-it', '--note', 'told it last month', ...base]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'ideas.json'), 'utf8')).ideas.length, 0);
  const again = goodIdea(rec.testId, { id: 'a-new-id-same-title' });
  fs.writeFileSync(runFile, JSON.stringify({ ideas: [again] }));
  res = cli(['check', runFile, ...base]);
  assert.match(res.stdout, /thumbed down|resting|Done it/);
  res = cli(['unkill', 'the-price-was-never-the-worry', ...base]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'killed.json'), 'utf8')).killed.length, 0);
});

test('the board: aging, the older cap, and an idea with a script never leaves on the cap', async () => {
  const E = await open();
  const old = (i, total, firstSeen, extra = {}) => ({ id: `older-idea-${i}`, type: 'judgment', week: I.weekOf(firstSeen), firstSeen, titles: [{ level: 'A', title: `Older idea number ${i}` }], score: { total }, funFactor: { score: 3 }, stories: [], ...extra });
  const ideas = [];
  for (let i = 1; i <= 9; i++) ideas.push(old(i, 28 + (i % 5), '2026-11-02'));
  ideas.push(old(10, 28, '2026-11-02', { script: { status: 'writing', at: '2026-12-01T00:00:00Z' } }));   // lowest score, but chosen
  ideas.push(old(11, 35, '2026-10-01'));                                                                // 67 days: too old
  E.S.write('ideas.json', { week: '2026-11-30', runStatus: { lastRun: '2026-11-30T12:00:00Z' }, ideas });
  const r = await I.applyRun({ ideas: [] }, { isRun: false });
  const ids = r.board.ideas.map((t) => t.id);
  assert.equal(ids.length, 8);
  assert.ok(ids.includes('older-idea-10'), 'the scripted idea stays');
  assert.ok(!ids.includes('older-idea-11'), 'the old one aged out');
  assert.equal(r.counts.aged, 1);
  assert.equal(r.counts.capped, 2);
  assert.ok(r.archive.archived.some((t) => t.id === 'older-idea-11' && /aged out/.test(t.archivedWhy)));
  assert.equal(I.hasScript(ideas[9]), true);
  assert.equal(I.hasScript({ script: { status: 'failed' } }), false);
});

test('a storyboard note with the idea line promotes the idea off the board', async () => {
  const E = await open();
  fs.mkdirSync(ENV.SM_STORYBOARDS_DIR, { recursive: true });
  fs.writeFileSync(path.join(ENV.SM_STORYBOARDS_DIR, 'Long form storyboards.md'), '## 3. A video\n\n**Idea:** promoted-one\n');
  E.S.write('ideas.json', { week: '2026-12-07', ideas: [{ id: 'promoted-one', type: 'judgment', week: '2026-12-07', firstSeen: '2026-12-07', titles: [], score: { total: 30 } }] });
  const r = await I.applyRun({ ideas: [] }, { isRun: false });
  assert.equal(r.board.ideas.length, 0);
  assert.equal(r.counts.promoted, 1);
  fs.rmSync(ENV.SM_STORYBOARDS_DIR, { recursive: true, force: true });
});

// ---- the page -----------------------------------------------------------------------------------
test('the page: public cards only, escaped text, one card per idea, brand colors', async () => {
  const E = await open();
  const rec = await passingTest();
  const r = await I.applyRun({ ideas: [goodIdea(rec.testId)] }, { dry: true });
  const idea = r.board.ideas[0];
  idea.promise = 'Raise a price <script>alert(1)</script> without losing regulars.';
  const pub = I.publicCard(idea);
  assert.equal(pub.stories[1].url, '');
  assert.equal(pub.stories[0].ref, undefined);
  assert.equal(pub.aiTest.beats, undefined, 'the beats and coverage stay off the page');
  assert.throws(() => I.assertPageClean([idea]), /ref/);
  const html = renderIdeasPage({ ...r.board, ideas: [pub] }, E.project, { typeWords: E.cfg.typeWords });
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /This week/);
  assert.match(html, /#14201A/i, 'the brand ink color');
  assert.equal((html.match(/<article class="card"/g) || []).length, 1);
  const empty = renderIdeasPage({ ideas: [], runStatus: {} }, E.project, {});
  assert.match(empty, /No ideas this week yet/);
});

test('help works with no brand and no keys', () => {
  const res = spawnSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8', env: { PATH: process.env.PATH, SOCIAL_MACHINE_ENV: path.join(BOX, 'none') } });
  assert.equal(res.status, 0);
  assert.match(res.stdout, /usage: ideas-state\.mjs/);
});
