import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'podradar-test-'));
Object.assign(process.env, {
  PUBLICIST_ENV: path.join(TMP, 'no.env'), PUBLICIST_CACHE_DIR: path.join(TMP, 'cache'),
  PUBLICIST_HOME: path.join(TMP, 'home'), PUBLICIST_NOTIFY_CMD: 'true', PUBLICIST_CLIENT: '',
  SM_TODAY: '2026-03-10', SM_ALLOW_NO_PROJECT: '1',
});
delete process.env.OPENAI_API_KEY; delete process.env.GROQ_API_KEY; delete process.env.SM_CLAUDE_FAKE;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCES = path.join(HERE, '..', 'podradar-sources.mjs');
const STATE = path.join(HERE, '..', 'podradar-state.mjs');
const src = await import(SOURCES);
const sm = await import(STATE);
const { sameTopic, DEFAULT_RULES, resetFake } = await import('../lib.mjs');

const day = (base, n) => new Date(Date.parse(`${base}T12:00:00Z`) - n * 86400_000).toISOString();

function feedXml(show, rows, today = '2026-03-10') {
  const entries = rows.map(([title, views, age], i) => `<entry>
  <id>yt:video:vid${String(i).padStart(8, '0')}</id>
  <yt:videoId>vid${String(i).padStart(8, '0')}</yt:videoId>
  <title>${title.replace(/&/g, '&amp;')}</title>
  <link rel="alternate" href="https://www.youtube.com/watch?v=vid${String(i).padStart(8, '0')}"/>
  <published>${day(today, age)}</published>
  <media:group><media:description>About ${title}</media:description>
  <media:community><media:starRating count="${Math.round(views / 50)}" average="5.00"/><media:statistics views="${views}"/></media:community></media:group>
</entry>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?><feed><title>${show}</title><author><name>${show}</name></author>
${entries}
<entry><yt:videoId>short000001</yt:videoId><title>A short</title><link rel="alternate" href="https://www.youtube.com/shorts/short000001"/><published>${day(today, 1)}</published><media:statistics views="900000"/></entry>
</feed>`;
}

const BANK_MD = `# Source bank

| Show | Ring | YouTube | Apple | Notes |
|---|---|---|---|---|
| The Potting Bench | 1 | UCaaaaaaaaaaaaaaaaaaaaaa | 1111 | weekly |
| Soil Talk Radio | 2 | none | 2222 | audio only |
| Greenhouse Hour |  | @greenhousehour | n/a | |

| Subreddit | Why |
|---|---|
| r/gardening | owners argue here |
| \`smallfarms\` | |

| Probe | Use | Words |
|---|---|---|
| p01 | outliers | raised bed |
| p02 | comments | garden center |
| p03 | sideways | ignored |
`;

function manifest() {
  return {
    episodes: [
      { recording_id: 'rec0000000001', date: '2026-01-05', title: 'Pricing seedlings for profit', duration_min: 48,
        tag: { topic: 'How a nursery prices seedlings', keywords: ['seedling pricing', 'margins', 'nursery'], moments: [{ start: '10:00', end: '12:30', title: 'The two dollar rule' }] } },
      { recording_id: 'rec0000000002', date: '2026-03-12', title: 'Should a garden shop open on Sundays', duration_min: 40,
        tag: { topic: 'Sunday opening hours', keywords: ['sunday hours', 'staff burnout', 'weekend sales', 'garden shop'] } },
    ],
  };
}

function aiFile(dir, question, verdict = 'pass') {
  const f = path.join(dir, `aitest-${verdict}-${Math.random().toString(36).slice(2, 8)}.json`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ question, verdict, beats: [] }));
  return f;
}

function goodCard(dir, over = {}) {
  const topic = over.topic || 'Should a small garden shop stop discounting in spring?';
  const q = 'Should a small shop stop discounting when demand peaks?';
  const base = {
    id: over.id, topic, lane: 'now', heat: 4, basis: 'two-sources',
    whyNow: 'Two shows argued about spring discounts this week and a forum thread blew up over it.',
    whoIsTalking: [
      { who: 'The Potting Bench', kind: 'youtube', title: 'Stop the spring sale', url: 'https://www.youtube.com/watch?v=abcdefghijk', date: '2026-03-08', startAt: '12:05', views: 40000, multiple: 2.4, stance: 'A' },
      { who: 'Soil Talk Radio', kind: 'podcast', title: 'Discounts keep the lights on', url: 'https://example.com/soil/ep9', date: '2026-03-06', stance: 'B' },
    ],
    tension: { sideA: 'Discounting at peak demand trains buyers to wait.', sideB: 'Spring is when new buyers find you, so a deal earns a customer.', whatBothSkip: 'Neither side counts the cost of dead stock in June.' },
    hostAngle: { take: 'Price the plants that sell themselves at full price and discount the slow ones.', receipt: 'Alex priced seedlings this way in the January episode.', sources: [{ label: 'January episode', url: '' }] },
    receiptRef: { kind: 'episode', id: 'rec0000000001', at: '11:00' },
    questions: ['What do you never discount?', 'When did a sale cost you a regular?', 'Who taught you to price?'],
    coldOpen: 'The spring sale might be the most expensive habit in the shop.',
    connects: 'Builds on the January episode about pricing seedlings.',
    fit: { receipt: 'January episode at 11:00', against: 'The audience may already run spring sales and hear this as a scold from someone with bigger margins.', why: 'Alex has the numbers from the shop and a story about it.', score: 4 },
    keywords: ['spring discount', 'peak demand', 'dead stock', 'pricing'],
    evidence: { note: 'The lead episode is at 2.4 times its show median.', obs: [{ metric: 'views', value: 40000 }] },
    aeo: null,
    gates: { p1: 'episode receipt found', p2: q, p3: 'two linked sides', p4: 'owners of small shops', p5: { question: q, verdict: 'pass', answerFile: aiFile(dir, q) }, p6: 'not on the board or in the catalog' },
  };
  const out = { ...base, ...over };
  if (!out.id) delete out.id;
  return out;
}

const rejections = (n) => Array.from({ length: n }, (_, i) => ({ candidate: `candidate ${i}`, source: 'sweep', gate: 'P2', note: 'A headline with no question under it.' }));

const D = '2026-03-10';
const AI_DIR = path.join(TMP, 'ai');
const TOPICS = [
  'Should a garden shop stop discounting in spring?',
  'Is hiring family worth the drama for a nursery?',
  'Do loyalty cards actually bring regulars back?',
  'Should owners answer every online review personally?',
  'Is a delivery van worth buying before ten weekly orders?',
  'Can a workshop calendar replace paid advertising?',
  'Should seasonal staff get the same training as full timers?',
  'Is selling online worth it for tiny greenhouses?',
  'Do price tags with stories outsell plain labels?',
];
const cardN = (i, over = {}) => goodCard(AI_DIR, { topic: TOPICS[i], keywords: [`alpha${i} one`, `beta${i} two`, `gamma${i} three`, `delta${i} four`], ...over });
const emptyState = () => ({ topics: { topics: [] }, archive: { archived: [] }, killed: { killed: [] }, exported: { exports: [] } });
const extras = { catalog: manifest().episodes, coaching: [{ video_id: 'vimeo00012345', date: '2026-02-01', title: 'Call', duration_min: 30 }], frameworks: ['The Three Bed Rule'], newsletterUrl: 'https://example.com/newsletter' };
const ctxOf = (state = emptyState(), d = D, more = {}) => ({ ...sm.buildContext(null, state, d, extras), ...more });
const has = (list, re) => assert.ok((list || []).some((x) => re.test(x)), JSON.stringify(list, null, 1));
const problemsOf = (c, ctx = ctxOf()) => sm.validateCard(sm.normalizeCard(c, D, DEFAULT_RULES), ctx).problems;

test('parseBank reads shows, subreddits and probes from markdown tables', () => {
  const b = src.parseBank(BANK_MD);
  assert.equal(b.shows.length, 3);
  assert.deepEqual(b.shows[0], { show: 'The Potting Bench', ring: 1, youtube: 'UCaaaaaaaaaaaaaaaaaaaaaa', apple: '1111', notes: 'weekly' });
  assert.equal(b.shows[1].youtube, '');
  assert.equal(b.shows[2].ring, 2);
  assert.equal(b.shows[2].apple, '');
  assert.deepEqual(b.subs, ['gardening', 'smallfarms']);
  assert.deepEqual(b.probes.map((p) => p.id), ['p01', 'p02']);
});

test('bankFrom reads the yaml form', () => {
  const b = src.bankFrom({ dir: TMP, data: { research: { podradar: { shows: [{ name: 'Soil Talk Radio', ring: 5, apple: 'id2222' }], subreddits: ['r/gardening', 'bad name!'], probes: [{ kind: 'outliers', words: 'raised bed' }, { kind: 'nope', words: 'x' }] } } } });
  assert.deepEqual(b.shows, [{ show: 'Soil Talk Radio', ring: 2, youtube: '', apple: '2222', notes: '' }]);
  assert.deepEqual(b.subs, ['gardening']);
  assert.deepEqual(b.probes, [{ id: 'p01', use: 'outliers', words: 'raised bed' }]);
});

test('parseFeed and measure: a breakout is measured against the show\'s own median', () => {
  const rows = [['Raised beds that pay', 30000, 3], ...Array.from({ length: 8 }, (_, i) => [`Older episode ${i}`, 9000 + i * 500, 10 + i * 4])];
  const f = src.parseFeed(feedXml('The Potting Bench', rows));
  assert.equal(f.title, 'The Potting Bench');
  assert.equal(f.entries.filter((e) => e.short).length, 1);
  const m = src.measure(f.entries.filter((e) => !e.short), 7);
  assert.equal(m.medianBasis, 'episodes 7 days or older');
  assert.equal(m.median, 10750);
  assert.equal(m.window.length, 1);
  assert.equal(m.window[0].breakout, true);
  assert.equal(m.window[0].multiple, 2.79);
  const tiny = src.measure(src.parseFeed(feedXml('Tiny', [['Hit', 900, 2], ['a', 30, 10], ['b', 40, 12], ['c', 35, 20], ['d', 33, 30]])).entries.filter((e) => !e.short), 7);
  assert.equal(tiny.window[0].breakout, false);
});

test('clusters: words two shows started using now, not ones they always use', () => {
  const recent = [
    { show: 'A', title: 'Why raised beds beat rows', views: 100 },
    { show: 'B', title: 'Raised beds for a small shop', views: 200 },
    { show: 'B', title: 'Compost every week', views: 50 },
    { show: 'A', title: 'Compost secrets', views: 60 },
  ];
  const older = [{ show: 'A', title: 'Compost basics' }, { show: 'B', title: 'Compost again' }, { show: 'C', title: 'Pruning roses' }];
  const c = src.clusters(recent, older);
  assert.equal(c[0].term, 'raised beds');
  assert.ok(!c.some((x) => x.term === 'compost'));
  assert.ok(!c.some((x) => x.term === 'raised' || x.term === 'beds'), 'a single word inside a kept bigram is dropped');
});

test('mutedShows: three kills from one show inside 90 days mute it for 30', () => {
  const k = (at, shows) => ({ id: at, at: `${at}T09:00:00Z`, shows });
  const m = src.mutedShows([k('2026-02-01', ['Soil Talk Radio']), k('2026-02-20', ['Soil Talk Radio']), k('2026-03-01', ['Soil Talk Radio', 'Other']), k('2025-10-01', ['Other'])], D);
  assert.equal(m.get('soil talk radio'), '2026-03-31');
  assert.ok(!m.has('other'));
});

test('argumentRows: comments against upvotes finds the argument', () => {
  const now = Date.parse(`${D}T12:00:00Z`);
  const p = (id, numComments, score, extra = {}) => ({ id, title: id, numComments, score, permalink: `https://www.reddit.com/r/x/${id}`, createdUtc: now / 1000 - 86400, ...extra });
  const r = src.argumentRows([p('fight', 200, 150), p('popular', 120, 2000), p('warm', 50, 60), p('pinned', 900, 10, { stickied: true })], 'x', { now });
  assert.deepEqual(r.hits.map((x) => x.title), ['fight']);
  assert.deepEqual(r.near.map((x) => x.title), ['warm']);
  assert.equal(r.rows.length, 3);
});

test('readComments: plugs never count as a side', () => {
  const r = src.readComments([
    { id: '1', author: 'a', like_count: 50, text: 'I disagree, this is bad advice for small shops' },
    { id: '2', author: 'b', like_count: 10, text: 'Great episode' },
    { id: '3', author: 'c', like_count: 90, text: 'This guide by Jane Example changed my life, whatsapp me' },
    { id: '4', author: 'd', parent: '1', text: 'agreed' }, { id: '5', author: 'e', parent: '1', text: 'same' },
  ]);
  assert.equal(r.signals.real, 2);
  assert.equal(r.signals.plugs, 1);
  assert.equal(r.signals.disagree, 1);
  assert.equal(r.signals.threads, 1);
});

test('captions helpers: description stamps and merged segments', () => {
  assert.deepEqual(src.descriptionStamps('Intro\n0:00 Welcome\n12:05 - The spring sale fight\n1:02:03 Wrap up').map((s) => s.t), [0, 725, 3723]);
  assert.deepEqual(src.mergeSegs([{ t: 0, text: 'a' }, { t: 4, text: 'b' }, { t: 11, text: 'c' }]), [{ t: 0, text: 'a b' }, { t: 11, text: 'c' }]);
});

test('aitest: two cold calls, the grader decides (faked model)', async () => {
  const fake = path.join(TMP, 'fake.json');
  const grade = (a, b, c) => JSON.stringify({ points: [{ n: 1, covered: a }, { n: 2, covered: b }, { n: 3, covered: c }] });
  fs.writeFileSync(fake, JSON.stringify({ match: [{ when: 'strict grader', reply: `Sure: ${grade(true, false, false)}` }], default: 'A plain answer about pricing.' }));
  process.env.SM_CLAUDE_FAKE = fake; resetFake();
  try {
    const pass = await src.runAiTest('Should a shop discount in spring?', ['beat one', 'beat two', 'beat three']);
    assert.equal(pass.verdict, 'pass');
    assert.equal(pass.covered, 1);
    fs.writeFileSync(fake, JSON.stringify({ match: [{ when: 'strict grader', reply: grade(true, true, false) }], default: 'An answer.' }));
    assert.equal((await src.runAiTest('q?', ['a', 'b', 'c'])).verdict, 'fail');
    assert.equal(src.aiVerdict(['a', 'b'], [{ n: 1, covered: true }]).verdict, 'fail', 'with two beats one covered fails');
    const out = path.join(TMP, 'ai', 'cli.json');
    const r = spawnSync(process.execPath, [SOURCES, 'aitest', 'Should a shop discount in spring?', '--beats', 'a|b|c', '--out', out, '--dir', path.join(TMP, 'board-ai')], { env: process.env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).verdict, 'fail');
  } finally { delete process.env.SM_CLAUDE_FAKE; }
});

test('whisper is optional: no key, no service', () => assert.equal(src.whisperService(), null));

test('sweep, arguments and probe run end to end on a brand (fetch stubbed)', async () => {
  const proj = path.join(TMP, 'home', 'projects', 'testgarden');
  fs.mkdirSync(proj, { recursive: true });
  fs.writeFileSync(path.join(proj, 'brand.yaml'), [
    'name: Alex Sample', 'brand_name: Example Garden Co', 'research:', '  podradar:', '    apple_genres: { home_garden: 1505 }',
    '    shows:', '      - { name: The Potting Bench, ring: 1, youtube: UCaaaaaaaaaaaaaaaaaaaaaa, apple: "1111" }', '      - { name: Soil Talk Radio, ring: 2, apple: "2222" }',
    '    probes:', '      - { kind: outliers, words: raised bed }', '      - { kind: comments, words: garden center }', '',
  ].join('\n'));
  const feed = feedXml('The Potting Bench', [['Raised beds that pay', 30000, 3], ...Array.from({ length: 6 }, (_, i) => [`Older ${i}`, 10000, 10 + i * 3])]);
  const seen = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url); seen.push(u);
    const ok = (text) => ({ ok: true, status: 200, text: async () => text });
    if (u.includes('playlist_id=UULF')) return ok(feed);
    if (u.includes('marketingtools')) return ok(JSON.stringify({ feed: { results: [{ id: '1111', name: 'The Potting Bench', artistName: 'x', genres: [] }] } }));
    if (u.includes('toppodcasts')) return ok(JSON.stringify({ feed: { entry: [] } }));
    if (u.includes('lookup?id=2222')) return ok(JSON.stringify({ results: [{ wrapperType: 'track', kind: 'podcast', collectionName: 'Soil Talk Radio' }, { wrapperType: 'podcastEpisode', trackName: 'Spring sale debate', releaseDate: '2026-03-08T10:00:00Z', trackViewUrl: 'https://example.com/soil/9' }] }));
    return { ok: false, status: 404, text: async () => '' };
  };
  const log = console.log; console.log = () => {};
  try {
    const dir = ['--client', 'testgarden', '--dir', path.join(TMP, 'board-sweep')];
    assert.equal(await src.main(['sweep', ...dir]), 0);
    const out = JSON.parse(fs.readFileSync(path.join(TMP, 'cache', 'testgarden', 'podradar', 'sweep-latest.json'), 'utf8'));
    assert.equal(out.counts.read, 2);
    assert.equal(out.breakouts[0].title, 'Raised beds that pay');
    assert.equal(out.apple.watchlistOnCharts[0].show, 'The Potting Bench');
    assert.ok(out.recent.some((e) => e.title === 'Spring sale debate'));
    assert.ok(seen.every((u) => /^https:\/\/(www\.youtube\.com|rss\.marketingtools\.apple\.com|itunes\.apple\.com)\//.test(u)), seen.join('\n'));
    assert.equal(await src.main(['arguments', ...dir]), 0, 'no subreddits set is a skip, not a failure');
    assert.equal(await src.main(['probe', ...dir]), 0);
    const rot = JSON.parse(fs.readFileSync(path.join(TMP, 'cache', 'testgarden', 'podradar', 'probe-rotation.json'), 'utf8'));
    assert.equal(rot.outliers.lastUsed.p01, D);
  } finally { globalThis.fetch = real; console.log = log; }
});

test('validateCard: a clean card passes', () => assert.deepEqual(problemsOf(cardN(0)), []));

test('validateCard: each gate fails on its own', () => {
  has(problemsOf(cardN(0, { topic: 'Spring discounts at garden shops' })), /^topic: must be a question/);
  has(problemsOf(cardN(0, { receiptRef: { kind: 'episode', id: 'rec9999999999', at: '1:00' } })), /^P1: receiptRef: no episode/);
  has(problemsOf(cardN(0, { receiptRef: { kind: 'episode', id: 'rec0000000001', at: '59:00' } })), /past the end/);
  has(problemsOf(cardN(0, { receiptRef: { kind: 'framework', id: 'Unknown thing' } })), /not one of the brand's frameworks/);
  assert.deepEqual(problemsOf(cardN(0, { receiptRef: { kind: 'framework', id: 'the three bed rule' } })), []);
  assert.deepEqual(problemsOf(cardN(0, { receiptRef: { kind: 'coaching', id: 'vimeo000', at: '5:00' } })), []);
  has(problemsOf(cardN(0, { receiptRef: { kind: 'newsletter', url: 'https://elsewhere.example/issue' } })), /issue link on https:\/\/example.com/);
  assert.deepEqual(problemsOf(cardN(0, { receiptRef: { kind: 'newsletter', url: 'https://example.com/newsletter/42' } })), []);
  const oneSide = cardN(0); oneSide.whoIsTalking[1].stance = 'A';
  has(problemsOf(oneSide), /^P3: no source carries stance "B"/);
  const oneVoice = cardN(0); oneVoice.whoIsTalking[1].date = '2026-01-01';
  has(problemsOf(oneVoice), /two independent sources/);
  has(problemsOf(cardN(0, { basis: 'breakout-plus-argument' })), /argument \{ where, url, count \}/);
  const noStart = cardN(0); delete noStart.whoIsTalking[0].startAt;
  has(problemsOf(noStart), /startAt/);
  const q = 'Should a shop discount?';
  has(problemsOf(cardN(0, { gates: { ...cardN(0).gates, p5: { question: q, verdict: 'pass', answerFile: aiFile(AI_DIR, q, 'fail') } } })), /^P5: the AI test verdict on file is "fail"/);
  has(problemsOf(cardN(0, { gates: { ...cardN(0).gates, p5: { question: q, verdict: 'pass', answerFile: path.join(TMP, 'nope.json') } } })), /cannot read/);
  has(problemsOf(cardN(0, { gates: { ...cardN(0).gates, p2: 'Should Example Mart stop discounting?' } })), /^gates.p2: still names Example/);
  has(problemsOf(cardN(0, { fit: { ...cardN(0).fit, against: 'Too short.' } })), /^fit.against/);
  has(problemsOf(cardN(0, { fit: { ...cardN(0).fit, score: 2 } })), /under 3 does not earn a slot/);
  has(problemsOf(cardN(0, { keywords: ['one'] })), /^keywords/);
  has(problemsOf(cardN(0, { questions: ['Only one?'] })), /^questions/);
  has(problemsOf(cardN(0, { coldOpen: 'The spring sale — a habit.' })), /^coldOpen: has a dash/);
  const ctx = ctxOf(); ctx.rules = { ...DEFAULT_RULES, neverWords: ['always'] };
  has(problemsOf(cardN(0, { coldOpen: 'You always lose on the spring sale.' }), ctx), /coldOpen: says "always"/);
  assert.deepEqual(problemsOf(cardN(0, { whyNow: 'You always see this in March.' }), ctx), [], 'never words apply only to spoken lines');
});

test('kills: three just-news kills ban proper nouns, three from one show mute it', () => {
  const state = emptyState();
  state.killed.killed = [1, 2, 3].map((i) => ({ id: `k${i}`, reason: 'just-news', topic: `Old headline number ${i} about tariffs?`, at: `2026-03-0${i}T10:00:00Z`, shows: ['The Potting Bench'] }));
  const ctx = ctxOf(state);
  assert.equal(ctx.killRules.banProperNouns, true);
  has(problemsOf(cardN(0, { topic: 'Should a shop copy what Example Mart did in spring?' }), ctx), /names Example, Mart/);
  has(problemsOf(cardN(0), ctx), /The Potting Bench is muted until 2026-04-02/);
});

test('dedup: kills, the board, the archive, prep cards and recorded episodes block a card', () => {
  const twin = 'Should garden shops stop spring discounting?';
  assert.ok(sameTopic(TOPICS[0], twin));
  const state = emptyState();
  state.killed.killed = [{ id: 'old', topic: TOPICS[0], reason: 'boring', at: '2026-03-01T00:00:00Z' }];
  assert.match(sm.dedupBlock(sm.normalizeCard(cardN(0, { topic: twin }), D, DEFAULT_RULES), ctxOf(state)), /killed/);
  const s2 = emptyState(); s2.topics.topics = [{ id: 'live', topic: TOPICS[0] }];
  assert.match(sm.dedupBlock(sm.normalizeCard(cardN(0, { topic: twin }), D, DEFAULT_RULES), ctxOf(s2)), /already on the board as "live"/);
  const s3 = emptyState(); s3.archive.archived = [{ id: 'gone', topic: TOPICS[0], archivedWhy: 'recorded' }];
  assert.match(sm.dedupBlock(sm.normalizeCard(cardN(0, { topic: twin }), D, DEFAULT_RULES), ctxOf(s3)), /left the board as "recorded"/);
  const s4 = emptyState(); s4.exported.exports = [{ week: '2026-03-02', topic: TOPICS[0], radarId: 'x' }];
  assert.match(sm.dedupBlock(sm.normalizeCard(cardN(0, { topic: twin }), D, DEFAULT_RULES), ctxOf(s4)), /prep card the week of 2026-03-02/);
  const covered = cardN(1, { keywords: ['seedling pricing', 'margins', 'nursery', 'labels'] });
  assert.match(sm.dedupBlock(sm.normalizeCard(covered, D, DEFAULT_RULES), ctxOf()), /covered on the show 2026-01-05/);
  assert.equal(sm.dedupBlock(sm.normalizeCard(cardN(2), D, DEFAULT_RULES), ctxOf()), null);
});

test('mergeRun: a run must turn things away before it adds anything', () => {
  const r = sm.mergeRun({ newTopics: [cardN(0)], rejected: rejections(2) }, ctxOf());
  assert.equal(r.topics.topics.length, 0);
  assert.equal(r.result, 'partial');
  has(r.log.blocked.map((b) => b.why), /rejection log has 2 of 3/);
});

test('mergeRun: seed allowance, lane caps and the fit 5 cap', () => {
  const cards = TOPICS.slice(0, 8).map((t, i) => cardN(i, { fit: { ...cardN(i).fit, score: i < 3 ? 5 : 3 } }));
  const r = sm.mergeRun({ newTopics: cards, rejected: rejections(3) }, ctxOf());
  assert.equal(r.seed, true);
  assert.equal(r.log.added.length, 7, JSON.stringify(r.log, null, 1));
  assert.equal(r.topics.topics.length, 7);
  assert.equal(r.log.archived[0].why, 'now lane is capped at 7');
  assert.equal(r.log.fitClamped.length, 1);
  assert.equal(r.topics.topics.filter((t) => t.fit.score === 5).length, 2);
  assert.ok(r.topics.topics.every((t) => t.status === 'new'));
  const state = { topics: r.topics, archive: r.archive, killed: r.killed, exported: { exports: [] } };
  const four = [8, 0, 1, 2].map((i) => cardN(i, { lane: 'standing', topic: [TOPICS[8], 'Is a seed library good for a shop?', 'Should a nursery sell tools?', 'Do workshops for kids pay off?'][[8, 0, 1, 2].indexOf(i)] }));
  const r2 = sm.mergeRun({ newTopics: four, rejected: rejections(3) }, ctxOf(state, '2026-03-11'));
  assert.equal(r2.seed, false);
  assert.equal(r2.log.added.length + r2.log.held.length, 4, JSON.stringify(r2.log, null, 1));
  assert.equal(r2.log.held.length, 1, 'a normal run adds at most three');
  assert.equal(r2.topics.topics.filter((t) => t.lane === 'standing').length, 3);
});

test('statusOf: heating on a new source, cooling when idle', () => {
  const L = sm.DEFAULT_LIMITS;
  const base = { lane: 'now', firstSeen: '2026-03-01', lastConfirmed: D, whoIsTalking: [{ addedAt: '2026-03-01' }], evidence: { metric: 'views', points: [{ date: '2026-03-01', metric: 'views', value: 100 }, { date: D, metric: 'views', value: 130 }] } };
  assert.equal(sm.statusOf({ ...base, firstSeen: '2026-03-08' }, D, L), 'new');
  assert.equal(sm.statusOf(base, D, L), 'heating');
  assert.equal(sm.statusOf({ ...base, evidence: { metric: 'views', points: [{ date: '2026-03-01', metric: 'views', value: 100 }, { date: D, metric: 'views', value: 105 }] } }, D, L), 'steady');
  assert.equal(sm.statusOf({ ...base, lastConfirmed: '2026-03-02' }, D, L), 'cooling');
  assert.equal(sm.statusOf({ ...base, lane: 'standing', lastConfirmed: '2026-03-02' }, D, L), 'steady');
});

const BOARD = path.join(TMP, 'board');
const cli = (args, today = D) => spawnSync(process.execPath, [STATE, ...args, '--dir', BOARD], { env: { ...process.env, SM_TODAY: today }, encoding: 'utf8' });
const runFile = (name, run) => { const f = path.join(TMP, `${name}.json`); fs.writeFileSync(f, JSON.stringify(run)); return f; };
const board = () => JSON.parse(fs.readFileSync(path.join(BOARD, 'topics.json'), 'utf8')).topics;

test('CLI: check, commit, age, record, kill, export and render', () => {
  fs.mkdirSync(path.join(TMP, 'cache', 'podcast'), { recursive: true });
  fs.writeFileSync(path.join(TMP, 'cache', 'podcast', 'manifest.json'), JSON.stringify(manifest()));
  const sunday = cardN(3, { topic: 'Should a garden shop open on Sunday afternoons?', keywords: ['sunday hours', 'staff burnout', 'weekend sales', 'garden shop'] });
  const day1 = runFile('day1', { newTopics: [cardN(0), cardN(1), sunday], rejected: rejections(3) });

  assert.equal(cli(['check', day1]).status, 0);
  assert.equal(cli(['check', runFile('bad', { newTopics: [cardN(0, { topic: 'no question' })], rejected: [] })]).status, 2);
  const c1 = cli(['commit', day1]);
  assert.equal(c1.status, 0, c1.stderr);
  assert.equal(board().length, 3);
  const page = fs.readFileSync(path.join(BOARD, 'podradar.html'), 'utf8');
  assert.match(page, /Talk about these now/);
  assert.match(page, /watch\?v=abcdefghijk&amp;t=725s/);

  const pf = JSON.parse(cli(['preflight']).stdout);
  assert.equal(pf.board.total, 3);
  assert.equal(pf.board.maxNewThisRun, 5, 'a seed day keeps its allowance');

  const id0 = board().find((t) => t.topic === TOPICS[0]).id;
  assert.equal(cli(['commit', runFile('day3', { confirmed: [{ id: id0, evidence: { note: 'More views.', obs: [{ metric: 'views', value: 60000 }] } }] })], '2026-03-13').status, 0);
  assert.equal(board().length, 2);
  const archived = JSON.parse(fs.readFileSync(path.join(BOARD, 'archive.json'), 'utf8')).archived;
  assert.equal(archived.find((a) => /sunday/.test(a.id)).archivedWhy, 'recorded');
  assert.equal(board().find((t) => t.id === id0).status, 'new', 'under four days old is new, whatever moved');

  const ex = JSON.parse(cli(['export-week', '--n', '1'], '2026-03-13').stdout);
  assert.equal(ex[0].radarId, id0);
  assert.ok(ex[0].links[0].url.endsWith('&t=725s'));
  assert.equal(JSON.parse(fs.readFileSync(path.join(BOARD, 'exported.json'), 'utf8')).exports[0].radarId, id0);

  const id1 = board().find((t) => t.topic === TOPICS[1]).id;
  const k = cli(['kill', id1, '--reason', 'boring', '--note', 'flat'], '2026-03-13');
  assert.equal(k.status, 0, k.stderr);
  assert.equal(board().length, 1);
  const killed = JSON.parse(fs.readFileSync(path.join(BOARD, 'killed.json'), 'utf8')).killed;
  assert.deepEqual(killed[0].shows, ['The Potting Bench', 'Soil Talk Radio']);
  assert.equal(cli(['kill', id1, '--reason', 'meh']).status, 1);
  const again = runFile('again', { newTopics: [cardN(1, { topic: 'Is hiring your family worth the drama at a nursery?' })], rejected: rejections(3) });
  const chk = JSON.parse(cli(['check', again], '2026-03-13').stdout);
  has(chk.newTopics[0].problems, /^P6: killed/);
  assert.equal(cli(['unkill', id1], '2026-03-13').status, 0);
  const back = JSON.parse(cli(['check', again], '2026-03-13').stdout).newTopics[0];
  assert.equal(back.id, id1);
  assert.deepEqual(back.problems, []);

  assert.equal(cli(['commit', runFile('quiet', {})], '2026-03-20').status, 0);
  assert.equal(board()[0].status, 'cooling');
  assert.equal(cli(['commit', runFile('quiet2', {})], '2026-03-27').status, 0);
  assert.equal(board().length, 0);

  assert.equal(cli(['mark-failed']).status, 0);
  assert.match(fs.readFileSync(path.join(BOARD, 'podradar.html'), 'utf8'), /The last run failed/);
  assert.equal(cli(['reset']).status, 1, 'reset needs --yes');
  assert.equal(cli(['reset', '--yes']).status, 0);
});

test('the page escapes card text', () => {
  const html = sm.renderPodradarPage(null, { topics: [{ ...sm.normalizeCard(cardN(0, { topic: '<script>alert(1)</script>?' }), D, DEFAULT_RULES), status: 'new', firstSeen: D, lastConfirmed: D }] });
  assert.ok(!html.includes('<script>alert'));
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;\?/);
  assert.match(html, /data-copy="The spring sale might be/);
});

test('same: explains a match', () => {
  const r = cli(['same', TOPICS[0], 'Should garden shops stop spring discounting?']);
  assert.equal(JSON.parse(r.stdout).same, true);
});

test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
