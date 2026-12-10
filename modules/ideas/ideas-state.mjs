#!/usr/bin/env node
/**
 * ideas-state.mjs: the state engine for the weekly long form ideas (/ideas).
 *
 * The judgment (which story, which question, how it scores, how the card reads) lives in the
 * command. This script owns everything a rule can decide: the AI test, the gates, the board, the
 * kill list, the page and the export for the weekly run. Method: rules/youtube-lane.md.
 *
 * State lives in the brand folder (paths.ideas, default <brand>/research/ideas/), written only here:
 *   ideas.json     the board { updatedAt, week, mode, searchSlots, runStatus, ideas: [...] }
 *   archive.json   every idea that left the board, with why (dedup memory)
 *   killed.json    thumbs down: permanent, by id and by title
 *   rejected.json  the last 200 rejections, shown to the next run
 *   aitest/<id>.json  one record per AI test
 *   ideas.html     the page (rendered after every change)
 *
 * Commands (all take --client <slug>; --dir <folder> points at another state folder):
 *   preflight                         the run briefing JSON: today, the week, the mode, the board,
 *                                     open type slots, kills and the gates they raised, the dedup
 *                                     index, recent rejections and the raw material on this machine
 *   mine [--q re] [--source coaching|episode] [--since D] [--until D] [--limit N] [--sample N]
 *        [--titles] [--fresh] [--wide] [--json]
 *                                     tagged catalog moments, each with the ref a card needs
 *   story <ref> [--pad 45] [--minutes N]
 *                                     the transcript passage behind a ref
 *   aitest --question "<q>" [--beats "a|b|c"] [--samples 1|2] [--strict] [--json]
 *                                     THE AI TEST: ask a plain model cold, twice, and have two
 *                                     strict graders compare the answers with the three beats
 *   check <run.json>                  dry run of every commit gate; writes nothing
 *   commit <run.json> [--replace]     merge a run into the board, apply the rules, render the page
 *   refresh                           kills, aging and promotions with no new ideas
 *   export-bank [--with-meta]         this week's ideas for the weekly content run
 *   storyboard <id>                   a card as a storyboard block to paste into a note
 *   kill <id> --reason <r> [--note n] thumbs down (reasons: not-fun, off-brand, done-it,
 *                                     too-basic, too-hard, just-no)
 *   unkill <id>...                    undo a thumbs down
 *   script <id> --status writing|ready|failed|clear [--doc-url U] [--file F] [--note "why"]
 *                                     the on demand script stamp (the script writer calls this)
 *   mark-failed                       stamp the last run as failed (the board is untouched)
 *   reset --yes                       blank the board (archive and kill list untouched)
 *
 * Tests: SM_IDEAS_DIR (state folder), SM_CATALOG_DIR (folder holding podcast/ and coaching/
 * manifests), SM_TODAY (pin the date), SM_CLAUDE_FAKE (canned model replies). The live run sets none.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { cacheDir, projectGet, wantsHelp } from '../../lib/env.mjs';
import { openState, arg, has as hasFlag, readJson, writeJsonAtomic, todayYmd } from '../research/lib/state.mjs';
import { houseRules, houseProblems, walkStrings as walkPairs } from '../research/lib/text.mjs';
import { askClaude } from '../research/lib/claude.mjs';

// ---- the defaults (every one can be changed in brand.yaml under ideas:) ----------------------
export const DEFAULT_TYPES = [
  { id: 'unasked', words: 'The question you did not know to ask' },
  { id: 'judgment', words: 'The judgment call' },
  { id: 'inside-view', words: 'What only shows up from the inside' },
  { id: 'good-looking-mistake', words: 'The mistake that looks like a good idea' },
];
export const DEFAULT_FORMATS = ['whiteboard', 'table', 'two chairs', 'overhead', 'walk', 'wide'];
export const ROLES = ['hook', 'setup', 'turn', 'proof', 'payoff', 'close'];
export const DEFAULT_TERRITORIES = ['craft', 'operating', 'people', 'money', 'selling', 'life'];
export const KILL_REASONS = ['not-fun', 'off-brand', 'done-it', 'too-basic', 'too-hard', 'just-no'];
const SOURCE_KIND = { 'coaching call': 'coaching', episode: 'episode', framework: 'framework' };
const REAL_SOURCES = ['coaching call', 'episode'];   // a framework is not a story
const DEFAULT_FRAME_BANS = [
  // the meme formats belong to the trend radar, not to a teaching video
  { id: 'meme format', pattern: '\\b(tier list|red flags?|green flags?|pov)\\b' },
];
const DEFAULT_HOWTO_VERBS = ['buy', 'sell', 'value', 'start', 'grow', 'fund', 'finance', 'price', 'hire', 'market'];
export const DEFAULT_LIMITS = {
  week_slots: 4,            // one idea per type
  older_cap: 8,             // older ideas kept under this week's
  max_age_days: 56,         // an idea archives after 8 weeks
  story_rest_days: 56,      // no story reused inside 8 weeks
  ship_total: 28,           // of 35
  only_host_min: 4,
  fun_min: 3,
  stories_min: 2,
  cover_limit: 2,           // the plain answer covers this much of three beats = not an idea
  cover_limit_strict: 1.5,
  aitest_max_age_days: 14,
  stale_export_days: 8,
};
const REJECTED_KEEP = 200;
export const PROTOCOL = 1;   // bump when the AI test prompts or flags change: old records stop counting
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DAY = 86400000;

// ---- the environment (set by init) -----------------------------------------------------------
let E = null;
export async function init(argv = []) {
  const S = await openState('ideas', { argv });
  const project = S.project;
  const slug = S.slug;
  const catalogBase = process.env.SM_CATALOG_DIR || (slug ? cacheDir(slug) : null);
  const podS = await openState('podradar', { argv: argv.filter((a, i) => a !== '--dir' && argv[i - 1] !== '--dir'), project });
  E = {
    S, project, slug, argv,
    cfg: configFrom(project),
    rules: houseRules(project),
    podcastManifest: catalogBase ? path.join(catalogBase, 'podcast', 'manifest.json') : null,
    coachingManifest: catalogBase ? path.join(catalogBase, 'coaching', 'manifest.json') : null,
    podradarTopics: path.join(podS.dir, 'topics.json'),
    aitestDir: S.file('aitest'),
  };
  E.storyboardsDir = project ? safePath(() => project.path('storyboards')) : null;
  return E;
}
const safePath = (fn) => { try { return fn(); } catch { return null; } };

export function configFrom(project) {
  const g = (k, d) => projectGet(project, `ideas.${k}`, d);
  const types = (Array.isArray(g('types')) && g('types').length ? g('types') : DEFAULT_TYPES)
    .map((t) => (typeof t === 'string' ? { id: t, words: t } : { id: String(t.id), words: String(t.words || t.id) }));
  const limits = { ...DEFAULT_LIMITS, ...(g('limits') || {}) };
  limits.week_slots = Math.min(limits.week_slots, types.length);
  const bans = Array.isArray(g('frame_bans')) ? g('frame_bans') : DEFAULT_FRAME_BANS;
  const core = g('core') || {};
  const coaching = projectGet(project, 'sources.coaching');
  const privateKinds = new Set((g('private_sources') || []).map(String));
  if (coaching && coaching.private !== false) privateKinds.add('coaching');
  if (!project) privateKinds.add('coaching');
  // the brand's own names never count as a stray name on a card
  const own = [projectGet(project, 'name'), projectGet(project, 'brand_name'), projectGet(project, 'sources.podcast.name'),
    projectGet(project, 'sources.podcast.host'), projectGet(project, 'sources.newsletter.name'), ...(g('names_ok') || [])]
    .filter(Boolean).flatMap((s) => String(s).toLowerCase().split(/[^a-z0-9']+/)).filter(Boolean);
  const modeRaw = String(g('mode', 'beside 2')).trim().toLowerCase();
  const m = modeRaw.match(/^(beside|replace)\s*(\d+)?$/);
  return {
    types, typeIds: types.map((t) => t.id), typeWords: Object.fromEntries(types.map((t) => [t.id, t.words])),
    formats: (g('formats') || DEFAULT_FORMATS).map(String),
    territories: (g('territories') || DEFAULT_TERRITORIES).map(String),
    frameBans: bans.map((b) => ({ id: String(b.id || b.pattern), re: new RegExp(b.pattern, 'i') })),
    howtoRe: new RegExp(`^\\s*how (to|do (i|you)|can (i|you)) (${(g('howto_verbs') || DEFAULT_HOWTO_VERBS).join('|')})\\b`, 'i'),
    core: { territory: core.territory ? String(core.territory) : null, max: Number(core.max_per_week ?? 1), terms: (core.terms || []).map((t) => String(t).toLowerCase()) },
    frameworks: (g('frameworks') || []).map(String),
    searchTargets: (g('search_targets') || []).map(String),
    privateKinds,
    namesFree: new Set(own),
    mode: m ? { mode: m[1], searchSlots: m[1] === 'replace' ? 0 : Number(m[2] ?? 2), from: 'brand.yaml ideas.mode' } : { mode: 'beside', searchSlots: 2, from: 'default' },
    limits,
    host: projectGet(project, 'name', 'the host'),
    mostAskedFile: project && g('most_asked_file') ? path.resolve(project.dir, String(g('most_asked_file'))) : null,
    ownWordsDir: project && g('own_words_dir') ? path.resolve(project.dir, String(g('own_words_dir'))) : null,
  };
}

// ---- clock -------------------------------------------------------------------------------------
const today = () => todayYmd(E?.project);
const nowIso = () => (process.env.SM_TODAY ? `${process.env.SM_TODAY}T12:00:00.000Z` : new Date().toISOString());
const asUtc = (d) => Date.parse(`${String(d).slice(0, 10)}T00:00:00Z`);
export const daysBetween = (a, b) => Math.round((asUtc(b) - asUtc(a)) / DAY);
export const addDays = (d, n) => new Date(asUtc(d) + n * DAY).toISOString().slice(0, 10);
/** The week an idea is written FOR is a Monday. A Sunday run writes for the next morning's week. */
export function weekOf(d) {
  const dow = new Date(asUtc(d)).getUTCDay();
  if (dow === 0) return addDays(d, 1);
  return addDays(d, -(dow - 1));
}

const log = (m) => console.log(`[ideas] ${m}`);
const warn = (m) => console.error(`[ideas] ${m}`);

function loadMaster() {
  const board = E.S.read('ideas.json', { updatedAt: null, week: null, mode: null, runStatus: {}, ideas: [] });
  const archive = E.S.read('archive.json', { archived: [] });
  if (!Array.isArray(board.ideas)) board.ideas = [];
  if (!Array.isArray(archive.archived)) archive.archived = [];
  return { board, archive };
}

// ---- text helpers ------------------------------------------------------------------------------
// keys whose values are data, not words a person reads on the card
const DATA_KEYS = new Set(['id', 'type', 'lane', 'level', 'url', 'ref', 'firstSeen', 'week', 'updatedAt', 'lastRun',
  'lastFailure', 'result', 'mode', 'testId', 'territory', 'archivedAt', 'testedAt', 'script', 'format', 'role', 'quoteAt', 'source']);
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9$%]+/g, ' ').trim();
const STOPW = new Set('a an and are as at be but by for from had has have he her his i if in into is it its me my no not of on or our so than that the their them then there they this to too up was we were what when which who why will with you your'.split(' '));
const contentWords = (s) => norm(s).split(' ').filter((w) => w && !STOPW.has(w));
export function jaccard(a, b) {
  const A = new Set(contentWords(a)); const B = new Set(contentWords(b));
  if (!A.size || !B.size) return 0;
  let inter = 0; for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}
export function coreHits(text, terms) {
  const t = ` ${norm(text)} `;
  return [...new Set(terms.filter((w) => t.includes(` ${norm(w)} `)))];
}

// ---- names -------------------------------------------------------------------------------------
// No private names on a card. Two screens:
//   1. anywhere, a capitalized first name from the system name list
//   2. in body text, any capitalized word in the middle of a sentence
// Every hit has to be listed in the card's namesOk by whoever wrote it, which forces a look at each
// one: a public company, a place, a holiday. A private member or client is never on that list.
const NAMES_FREE = new Set(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'january', 'february',
  'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december', 'ai', 'i']);
// words that are names AND plain words; in a title they are almost always the plain word
const NAME_WORDS = new Set(['will', 'mark', 'grant', 'bill', 'sue', 'frank', 'rich', 'pat', 'may', 'june', 'april', 'art', 'bob',
  'don', 'gene', 'guy', 'hope', 'jack', 'pearl', 'ray', 'rob', 'rose', 'sky', 'dean', 'page', 'earl', 'penny', 'cash', 'dale',
  'miles', 'chase', 'norm', 'case', 'faith', 'joy', 'grace', 'ward', 'wade', 'stu', 'les', 'herb', 'victor', 'max', 'ace', 'bud',
  'van', 'del', 'king', 'price', 'young', 'long', 'love', 'pierce']);
// the macOS name list carries plain words as "names" (The, No, Real, Win...): they are dropped here
// and still caught by screen 2 when one shows up capitalized in the middle of a sentence
const NOT_NAMES = new Set(['the', 'no', 'old', 'part', 'real', 'think', 'those', 'trying', 'space', 'shadow', 'plastic', 'rodent',
  'sanity', 'tolerant', 'stagger', 'shatter', 'panacea', 'pilot', 'root', 'rogue', 'spy', 'vice', 'win', 'list', 'judge', 'lord',
  'major', 'sir', 'son', 'per', 'po', 'ping', 'tuna', 'barrio', 'sergeant']);
let FIRST_NAMES = null;
function firstNames() {
  if (FIRST_NAMES) return FIRST_NAMES;
  FIRST_NAMES = new Set();
  try {
    for (const n of fs.readFileSync('/usr/share/dict/propernames', 'utf8').split('\n')) {
      const low = n.trim().toLowerCase();
      if (low && !NOT_NAMES.has(low)) FIRST_NAMES.add(low);
    }
  } catch { /* no name list on this machine: screen 2 still runs */ }
  for (const n of 'andrew andy ashley brandon brittany caleb chad chris cody dakota dylan emily ethan greg hannah jason jen jenna jessica josh justin kayla kyle lauren logan megan nate nathan nicole omar rachel sam samantha sean shane stacy taylor travis tyler zach'.split(' ')) FIRST_NAMES.add(n);
  return FIRST_NAMES;
}
export function nameHits(text, { title = false, free = new Set() } = {}) {
  const out = new Set();
  const names = firstNames();
  for (const s of String(text).split(/(?<=[.?!:])\s+|\n+/)) {
    const tokens = s.match(/[A-Za-z][A-Za-z']*/g) || [];
    tokens.forEach((tok, i) => {
      if (!/^[A-Z][a-z]/.test(tok)) return;
      const low = tok.toLowerCase().replace(/'s$/, '');
      if (NAMES_FREE.has(low) || free.has(low)) return;
      if (names.has(low) && !(title && NAME_WORDS.has(low)) && !(i === 0 && NAME_WORDS.has(low))) { out.add(tok.replace(/'s$/, '')); return; }
      if (!title && i > 0) out.add(tok.replace(/'s$/, ''));
    });
  }
  return [...out];
}

// ---- raw material ------------------------------------------------------------------------------
export const toSec = (t) => {
  const p = String(t || '').split(':').map(Number);
  if (p.some((n) => !Number.isFinite(n))) return null;
  return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + (p[1] || 0);
};
export const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

let _calls = null; let _eps = null;
function loadCalls() {
  if (_calls) return _calls;
  const m = E.coachingManifest ? readJson(E.coachingManifest, null) : null;
  return (_calls = (m?.episodes || []).map((e) => ({
    kind: 'coaching', source: 'coaching call', id: String(e.video_id), date: e.date, title: e.title,
    durationMin: e.duration_min, transcript: e.transcript, tag: e.tag || null,
  })));
}
function loadEpisodes() {
  if (_eps) return _eps;
  const m = E.podcastManifest ? readJson(E.podcastManifest, null) : null;
  return (_eps = (m?.episodes || []).map((e) => ({
    kind: 'episode', source: 'episode', id: String(e.recording_id).slice(0, 8), fullId: String(e.recording_id), date: e.date,
    title: e.title, guest: e.guest || '', durationMin: e.duration_min, transcript: e.txt, tag: e.tag || null,
  })));
}
export function resetCatalogCache() { _calls = null; _eps = null; }

/** A recording's tagged moments, in seconds. A time past the end of the recording is clamped, never trusted. */
export function momentsOf(rec) {
  const raw = rec.tag?.moments || [];
  const limit = (rec.durationMin || 0) * 60 + 60;
  return raw.map((m) => {
    let start = toSec(m.start); let end = toSec(m.end);
    if (start === null) start = 0;
    if (end === null || end <= start || (limit > 60 && end > limit + 600)) end = start + 180;
    return { start, end, title: m.title, why: m.why, pillar: m.pillar };
  });
}
export const refOf = (rec, startSec) => `${rec.kind}:${rec.id}@${mmss(startSec)}`;
// moments overlap, so a time can sit inside two: the one that STARTS nearest the time is meant
export function momentAt(rec, at) {
  const inside = momentsOf(rec).filter((m) => at >= m.start - 45 && at <= m.end + 45);
  inside.sort((a, b) => Math.abs(a.start - at) - Math.abs(b.start - at));
  return inside[0] || null;
}
export function parseRef(ref) {
  const m = String(ref || '').match(/^(coaching|episode|framework):([^@]+?)(?:@(\d{1,3}:\d{2}(?::\d{2})?))?$/);
  if (!m) return null;
  return { kind: m[1], id: m[2], at: m[3] ? toSec(m[3]) : null };
}
function findRecord(kind, id) {
  if (kind === 'coaching') return loadCalls().find((c) => c.id === id) || null;
  if (kind === 'episode') return loadEpisodes().find((e) => e.id === id || e.fullId === id || e.fullId.startsWith(id)) || null;
  return null;
}
/** the story a ref points at: the tagged moment holding the time, else a three minute bucket */
export function storyKey(ref) {
  const p = parseRef(ref);
  if (!p) return null;
  if (p.kind === 'framework') return `framework:${p.id}`;
  const rec = findRecord(p.kind, p.id);
  const at = p.at ?? 0;
  if (rec) {
    const hit = momentAt(rec, at);
    if (hit) return `${p.kind}:${rec.id}@${mmss(hit.start)}`;
    return `${p.kind}:${rec.id}#${Math.floor(at / 180)}`;
  }
  return `${p.kind}:${p.id}#${Math.floor(at / 180)}`;
}

/** Transcript cues: a .vtt or .srt file, or a speaker labeled text export ("Name (12:16.422)" then the words). */
export function readCues(rec) {
  if (!rec?.transcript || !fs.existsSync(rec.transcript)) return [];
  const text = fs.readFileSync(rec.transcript, 'utf8').replace(/\r/g, '');
  const cues = [];
  if (/\.(vtt|srt)$/i.test(rec.transcript)) {
    const re = /(\d{2}):(\d{2}):(\d{2})[.,]\d{3} --> [^\n]*\n([\s\S]*?)(?=\n\n|\n*$)/g;
    let m;
    while ((m = re.exec(text))) cues.push({ t: +m[1] * 3600 + +m[2] * 60 + +m[3], who: '', text: m[4].replace(/\n/g, ' ').trim() });
  } else {
    // the end of a block is the next speaker line or the end of the file (a bare $ under the m
    // flag would match every line end and cut each block to its first line)
    const re = /^(.+?) \((\d+):(\d+)(?:\.\d+)?\)\n([\s\S]*?)(?=\n\n.+? \(\d+:\d+(?:\.\d+)?\)\n|\s*(?![\s\S]))/gm;
    let m;
    while ((m = re.exec(text))) cues.push({ t: +m[2] * 60 + +m[3], who: m[1].trim(), text: m[4].replace(/⁓/g, '').replace(/\s+/g, ' ').trim() });
  }
  return cues;
}

// A quote on a card has to be something the host said. The card's version is cleaned for camera,
// so the match is loose on purpose: three word runs of the quote that also sit in the transcript,
// near each other. 0.6 and up passes.
const FILLER = new Set(['um', 'uh', 'like', 'you', 'know', 'kind', 'sort', 'of', 'basically', 'i', 'mean', 'right', 'so', 'and', 'well', 'just']);
const quoteWords = (s) => norm(String(s).replace(/['’]/g, '')).split(' ').filter((w) => w && !FILLER.has(w));
export function quoteMatch(quote, rec) {
  const q = quoteWords(quote);
  if (q.length < 4) return { ok: false, score: 0, why: 'the quote is too short to check (under four real words)' };
  const cues = readCues(rec);
  if (!cues.length) return { ok: false, score: 0, why: 'no transcript on disk for this recording' };
  const words = []; const times = [];
  for (const c of cues) for (const w of quoteWords(c.text)) { words.push(w); times.push(c.t); }
  const grams = new Map();
  for (let i = 0; i + 2 < words.length; i++) {
    const g = `${words[i]} ${words[i + 1]} ${words[i + 2]}`;
    if (!grams.has(g)) grams.set(g, []);
    grams.get(g).push(i);
  }
  const want = [];
  for (let i = 0; i + 2 < q.length; i++) want.push(`${q[i]} ${q[i + 1]} ${q[i + 2]}`);
  const span = Math.max(120, q.length * 6);
  let best = 0; let bestAt = null;
  const starts = new Set();
  for (const g of want) for (const i of grams.get(g) || []) starts.add(i);
  for (const s of starts) {
    let n = 0;
    for (const g of want) if ((grams.get(g) || []).some((i) => i >= s - 5 && i <= s + span)) n++;
    if (n > best) { best = n; bestAt = times[s]; }
  }
  const score = want.length ? best / want.length : 0;
  return { ok: score >= 0.6, score: Number(score.toFixed(2)), at: bestAt === null ? null : mmss(bestAt) };
}

// ---- the kill list -----------------------------------------------------------------------------
export function loadKills() {
  const store = E.S.read('killed.json', { updatedAt: null, killed: [] });
  const killed = Array.isArray(store.killed) ? store.killed : [];
  return { killed, ids: new Set(killed.map((k) => k.id)), names: new Set(killed.map((k) => norm(k.name)).filter(Boolean)) };
}
/** Three kills for one reason stop being taste and become a rule. */
export function derivedGates(kills, limits = DEFAULT_LIMITS) {
  const tally = kills.killed.reduce((a, k) => { const r = k.reason || 'unknown'; a[r] = (a[r] || 0) + 1; return a; }, {});
  const funMin = (tally['not-fun'] || 0) >= 3 ? Math.max(4, limits.fun_min) : limits.fun_min;
  const onlyHostMin = (tally['off-brand'] || 0) >= 3 ? 5 : limits.only_host_min;
  const strictAiTest = (tally['too-basic'] || 0) >= 3;
  const shootMin = (tally['too-hard'] || 0) >= 3 ? 4 : 1;
  return {
    reasonTally: tally, funMin, onlyHostMin, shootMin, strictAiTest,
    coverLimit: strictAiTest ? limits.cover_limit_strict : limits.cover_limit,
    notes: [
      funMin > limits.fun_min ? 'three "Not fun" kills: the fun factor must be 4 or more' : null,
      onlyHostMin > limits.only_host_min ? 'three "Off brand" kills: Only the host must be 5' : null,
      strictAiTest ? `three "AI could answer it" kills: the AI test fails at ${limits.cover_limit_strict} of 3 beats` : null,
      shootMin > 1 ? 'three "Too hard to shoot" kills: Shoot must be 4 or more' : null,
    ].filter(Boolean),
  };
}

// ---- promoted ideas ----------------------------------------------------------------------------
// An idea leaves the board when it becomes a storyboard: a line "**Idea:** <id>" in any Markdown
// note in the brand's storyboards folder (paths.storyboards) is the tell. No code needed to promote.
function promotedIds() {
  const out = new Map();
  const dir = process.env.SM_STORYBOARDS_DIR || E.storyboardsDir;
  if (!dir) return out;
  try {
    const files = fs.statSync(dir).isDirectory() ? fs.readdirSync(dir).filter((f) => /\.md$/i.test(f)).map((f) => path.join(dir, f)) : [dir];
    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      for (const m of text.matchAll(/^\*\*Idea:\*\*\s*`?([a-z0-9-]+)`?\s*$/gm)) out.set(m[1], `storyboard note ${path.basename(f)}`);
    }
  } catch { /* no storyboard notes: nothing promoted */ }
  return out;
}

// ---- stories in use ----------------------------------------------------------------------------
function storiesInUse(board, archive, kills, d) {
  const inUse = new Map(); const burned = new Map();
  const doneIt = new Set(kills.killed.filter((k) => k.reason === 'done-it').map((k) => k.id));
  const rest = E.cfg.limits.story_rest_days;
  for (const idea of [...board.ideas, ...archive.archived]) {
    for (const s of idea.stories || []) {
      const key = s.ref ? storyKey(s.ref) : null;
      if (!key || key.startsWith('framework:')) continue;
      if (doneIt.has(idea.id)) { burned.set(key, { by: idea.id, label: s.label }); continue; }
      const age = daysBetween(idea.firstSeen, d);
      if (age >= 0 && age < rest) {
        const cur = inUse.get(key);
        if (!cur || cur.since < idea.firstSeen) inUse.set(key, { by: idea.id, since: idea.firstSeen, freeOn: addDays(idea.firstSeen, rest), label: s.label });
      }
    }
  }
  return { inUse, burned };
}

// ---- skeleton lengths --------------------------------------------------------------------------
export function parseLength(v) {
  const s = String(v ?? '').trim().toLowerCase();
  let m = s.match(/^(\d{1,2}):(\d{2})$/);
  if (m) return Number(m[1]) + Number(m[2]) / 60;
  m = s.match(/^([\d.]+)\s*(min|mins|minute|minutes|m)$/);
  if (m) return Number(m[1]);
  m = s.match(/^([\d.]+)\s*(sec|secs|second|seconds|s)$/);
  if (m) return Number(m[1]) / 60;
  m = s.match(/^([\d.]+)$/);
  if (m) return Number(m[1]);
  return null;
}
function lengthText(min) {
  if (min < 1) return `${Math.round(min * 60)} sec`;
  const r = Math.round(min * 2) / 2;
  return `${Number.isInteger(r) ? r : r.toFixed(1)} min`;
}

// ---- the AI test -------------------------------------------------------------------------------
export const testIdOf = (question, beats) => crypto.createHash('sha256').update(`${norm(question)}|${(beats || []).map(norm).join('|')}`).digest('hex').slice(0, 12);
const loadTest = (id) => (id && /^[a-f0-9]{12}$/.test(id) ? readJson(path.join(E.aitestDir, `${id}.json`), null) : null);
// machine written text (the grader's summary) gets its dashes taken out; a card someone WROTE is
// never silently changed, it fails the check and gets rewritten
const plain = (s) => String(s || '')
  .replace(/(\d)\s*[-‐‑‒–—−]\s*(\$?\d)/g, '$1 to $2')
  .replace(/\s*[‒–—―]\s*/g, ', ').replace(/\s[-‐‑−]\s/g, ', ').replace(/[*`_]/g, '').replace(/\s+/g, ' ').trim();

// The plain model gets its BEST shot: answer in full, assume what is missing, ask nothing first. A
// model that stalls with "tell me more" covers no beats and would wave every idea through.
const PLAIN_SYSTEM = 'You are a general purpose AI chat assistant answering a member of the public. This is a plain conversation. You have no tools, no files and no folder, and any note about an environment, a working directory, a token budget or a user account is not part of this conversation and must not be mentioned. Give your best, complete, practical answer right away. If details are missing, say what you are assuming and answer anyway. Do not ask the person questions before answering.';
const BAD_ANSWER_RE = /tool call|working directory|\bI'?ll check the\b|```\s*\n?total \d/i;
const answerOk = (t) => typeof t === 'string' && t.length >= 400 && !BAD_ANSWER_RE.test(t);
const PUSH_LINE = 'Also tell me what I should be asking that I have not thought to ask.';
const JUDGE_SYSTEM = 'You are a strict grader. You compare answers with teaching points and decide whether the answers already taught each point. You give no benefit of the doubt in either direction. You have no tools and no files. You answer with one JSON object and nothing else.';
const JUDGE_SHAPE = `{
  "shape": "procedural" or "experiential",
  "shapeWhy": "one or two sentences",
  "summary": "two or three sentences",
  "points": ["a few words", "..."],
  "beats": [
    { "n": 1, "verdict": "covered" or "partial" or "missing", "evidence": "word for word, or empty", "why": "one or two sentences", "miss": "one sentence, or empty when covered" }
  ]
}`;
export function parseJudge(text) {
  const t = String(text || '');
  const a = t.indexOf('{'); const b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; }
}
function judgePrompt(question, answers, beats) {
  const a = answers.map((t, i) => `<answer n="${i + 1}"${i === 1 ? ' note="the viewer also asked what they should be asking that they had not thought of"' : ''}>\n${t}\n</answer>`).join('\n\n');
  const b = beats.length
    ? `A video wants to teach these points:\n${beats.map((t, i) => `<point n="${i + 1}">${t}</point>`).join('\n')}\n\nFor each point return one row in "beats" with:\n- "verdict", one of:\n  "covered": an answer already makes this point. A viewer who read the answers would not learn it from the video. The wording can differ. If the point is wrapped in a story with names and numbers, judge the lesson under the story, not the story.\n  "partial": an answer touches the same topic but misses the specific lesson or the specific move, or says it so generally that the viewer would still learn something real from the video.\n  "missing": no answer says it, or an answer says the opposite.\n- "evidence": the closest sentence from the answers, copied word for word (empty when missing).\n- "why": one or two sentences of reasoning.\n- "miss": when the verdict is not covered, one plain sentence on what the answers did not tell the viewer, starting with "It did not say" or "It never said". Empty when covered. No dashes.`
    : 'No teaching points were given. Return an empty "beats" list.';
  return `A viewer asked a plain AI assistant this question:\n<question>${question}</question>\n\nThe assistant answered. Here is what it said.\n${a}\n\n${b}\n\nAlso decide the shape of the question:\n- "procedural": a well read generalist can answer it fully with known steps, formulas, checklists or definitions, and the assistant did.\n- "experiential": a good answer depends on having lived through many real cases, and the assistant could only offer general possibilities.\nPut the reason in "shapeWhy".\n\nAlso write:\n- "summary": two or three plain sentences on what the assistant told the viewer. Short words. No dashes.\n- "points": the main points of the answers, at most eight, a few words each. No dashes.\n\nEvery field must hold your real finished judgment. Never return a placeholder or a test value.\n\nAnswer with ONE JSON object and nothing else, no words before or after it, no code fence. This shape:\n${JUDGE_SHAPE}`;
}
/** a grader's reply that is a stub ("test", "x") is thrown away and asked again */
export function judgeOk(j, beats) {
  if (!j || typeof j !== 'object') return false;
  if (String(j.summary || '').length < 60 || String(j.shapeWhy || '').length < 20) return false;
  if (!Array.isArray(j.beats) || j.beats.length !== beats.length) return false;
  return j.beats.every((r, i) => r && r.n === i + 1 && ['covered', 'partial', 'missing'].includes(r.verdict)
    && String(r.why || '').length >= 20
    && (r.verdict === 'missing' || String(r.evidence || '').length >= 12)
    && (r.verdict === 'covered' || String(r.miss || '').length >= 20));
}
const RANK = { missing: 0, partial: 1, covered: 2 };
async function withRetry(fn) { try { return await fn(); } catch (e) { warn(`${e.message}, one retry`); return fn(); } }

export async function runAiTest({ question, beats = [], samples = 2, strict = false, model }) {
  if (beats.length && beats.length !== 3) throw new Error(`the AI test needs exactly three beats separated by | (got ${beats.length})`);
  const gates = derivedGates(loadKills(), E.cfg.limits);
  const limit = strict ? E.cfg.limits.cover_limit_strict : gates.coverLimit;
  const fake = !!process.env.SM_CLAUDE_FAKE;
  const plainModel = model || 'sonnet';
  const ask = async (p) => {
    let t = await withRetry(() => askClaude({ prompt: p, system: PLAIN_SYSTEM, model: plainModel, cold: true }));
    if (!answerOk(t)) { warn('the plain model gave a thin or agent shaped answer, asking once more'); t = await askClaude({ prompt: p, system: PLAIN_SYSTEM, model: plainModel, cold: true }); }
    if (!answerOk(t)) throw new Error('the plain model did not give a real answer twice in a row, so there is nothing to test against');
    return t;
  };
  const prompts = [question, `${question}\n\n${PUSH_LINE}`].slice(0, Math.min(2, Math.max(1, samples)));
  const answers = [];
  for (const p of prompts) answers.push(await ask(p));   // in order, so canned test replies line up
  const grade = async () => {
    for (let i = 0; i < 3; i++) {
      const data = parseJudge(await withRetry(() => askClaude({ prompt: judgePrompt(question, answers, beats), system: JUDGE_SYSTEM, model: plainModel, cold: true })));
      if (judgeOk(data, beats)) return data;
      warn('the grader returned a stub instead of a judgment, asking again');
    }
    throw new Error('the grader returned a stub three times in a row');
  };
  // TWO graders read the same answers and the STRICTER verdict on each beat counts
  const a = await grade(); const b = await grade();
  const judged = {
    ...a,
    shape: [a.shape, b.shape].includes('procedural') ? 'procedural' : 'experiential',
    shapeWhy: a.shape === 'procedural' || b.shape !== 'procedural' ? a.shapeWhy : b.shapeWhy,
    beats: beats.map((_, i) => (RANK[b.beats[i].verdict] > RANK[a.beats[i].verdict] ? b.beats[i] : a.beats[i])),
    graders: [a.beats.map((r) => r.verdict), b.beats.map((r) => r.verdict)],
  };
  const inAnswers = (quote) => {
    const q = norm(quote).split(' ').filter(Boolean);
    if (q.length < 4) return false;
    const hay = ` ${norm(answers.join(' '))} `;
    let hit = 0; let n = 0;
    for (let i = 0; i + 3 < q.length; i++) { n++; if (hay.includes(` ${q.slice(i, i + 4).join(' ')} `)) hit++; }
    return n > 0 && hit / n >= 0.5;
  };
  const rows = beats.map((bt, i) => {
    const r = (judged.beats || [])[i] || {};
    const verdict = ['covered', 'partial', 'missing'].includes(r.verdict) ? r.verdict : 'covered';
    return { n: i + 1, beat: bt, verdict, evidence: String(r.evidence || ''), evidenceFound: verdict === 'missing' ? null : inAnswers(r.evidence || ''), why: plain(r.why || ''), miss: verdict === 'covered' ? '' : plain(r.miss || `It did not say: ${bt}`) };
  });
  const covered = rows.filter((r) => r.verdict === 'covered').length;
  const coverage = rows.reduce((acc, r) => acc + (r.verdict === 'covered' ? 1 : r.verdict === 'partial' ? 0.5 : 0), 0);
  let verdict; let reason;
  if (beats.length) {
    verdict = coverage >= limit ? 'reject' : 'pass';
    reason = verdict === 'reject' ? `the plain answer already covers ${coverage} of the 3 beats (the limit is ${limit})` : `the plain answer covers ${coverage} of the 3 beats, under the limit of ${limit}`;
  } else if (judged.shape === 'procedural') {
    verdict = 'reject'; reason = 'a standard how to: the plain answer is the whole video';
  } else {
    verdict = 'needs-beats'; reason = 'the question can carry an idea, but nothing passes without three beats to test';
  }
  const record = {
    testId: testIdOf(question, beats), protocol: PROTOCOL, testedAt: nowIso(), model: fake ? 'fake' : plainModel, samples: answers.length,
    question, beats, verdict, reason, covered, coverage, limit, shape: judged.shape || null, shapeWhy: plain(judged.shapeWhy || ''),
    aiAnswer: plain(judged.summary || ''), points: (judged.points || []).map(plain), rows,
    misses: rows.filter((r) => r.verdict !== 'covered').map((r) => r.miss), graders: judged.graders || null, answers,
  };
  if (beats.length && judged.shape === 'procedural' && verdict === 'pass') {
    record.warning = 'the question itself is a standard how to. Fine for an unasked idea (the naive question is the point), a problem for any other type: make sure the how to is not the video.';
  }
  writeJsonAtomic(path.join(E.aitestDir, `${record.testId}.json`), record);
  return record;
}

// ---- validate one card -------------------------------------------------------------------------
/** Returns the card as it will be stored plus every reason it cannot ship. Writes nothing. */
export function validateIdea(input, ctx) {
  const { cfg } = E; const L = cfg.limits;
  const errors = []; const warnings = [];
  const bad = (m) => errors.push(m);
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const c = JSON.parse(JSON.stringify(input || {}));
  const d = ctx.today;

  if (!ID_RE.test(str(c.id)) || c.id.length < 3 || c.id.length > 60) bad(`id "${c.id}" must be lowercase words joined by single dashes, 3 to 60 characters`);
  if (!cfg.typeIds.includes(c.type)) bad(`type "${c.type}" must be one of ${cfg.typeIds.join(', ')}`);
  if (c.lane && c.lane !== 'teach') bad('lane must be "teach" (search shaped ideas come from the weekly run, not from here)');
  c.lane = 'teach';
  if (!cfg.formats.includes(c.format)) bad(`format "${c.format}" must be one of ${cfg.formats.join(', ')}`);
  if (!cfg.territories.includes(c.territory)) bad(`territory "${c.territory}" must be one of ${cfg.territories.join(', ')}`);

  // titles: A and B are for people, C is the search shaped one and may carry a search target
  const titles = Array.isArray(c.titles) ? c.titles : [];
  if (titles.length !== 3 || titles.map((t) => t?.level).join('') !== 'ABC') bad('titles must be exactly three, levels A, B, C in that order');
  for (const t of titles) {
    if (!str(t?.title)) { bad(`title ${t?.level} is empty`); continue; }
    if (t.title.length > 100) bad(`title ${t.level} is ${t.title.length} characters (YouTube stops at 100)`);
    if (t.level !== 'C' && t.search) bad(`title ${t.level} carries a search target; only title C does`);
    if (t.level !== 'C' && cfg.howtoRe.test(t.title)) bad(`title ${t.level} is a generic how to ("${t.title}")`);
  }
  const tc = titles.find((t) => t?.level === 'C');
  if (tc && tc.search) {
    const q = str(tc.search.query || tc.search);
    if (!q) bad('title C search target needs a query (or set it to null)');
    else {
      tc.search = { query: q };
      if (cfg.searchTargets.length && !cfg.searchTargets.some((x) => norm(x) === norm(q))) warnings.push(`title C target "${q}" is not in ideas.search_targets`);
    }
  } else if (tc) tc.search = null;

  // the story layer comes first: never fact bullets alone
  for (const k of ['promise', 'storyLine', 'wrongBelief', 'viewerBefore', 'viewerAfter', 'arc']) {
    if (str(c[k]).length < 30) bad(`${k} is missing or too thin (under 30 characters)`);
  }
  if (!Array.isArray(c.learns) || c.learns.length < 3 || c.learns.length > 5 || c.learns.some((x) => !str(x))) bad('learns must be 3 to 5 lines (what the viewer learns)');

  // the AI test, on record
  const t = c.aiTest || {};
  const rec = loadTest(t.testId);
  if (!rec) bad(`aiTest.testId "${t.testId || ''}" has no record (run aitest first)`);
  else {
    if (rec.protocol !== PROTOCOL) bad(`the AI test on record was run under another protocol (${rec.protocol ?? 0}, now ${PROTOCOL}): run aitest again`);
    if (rec.model === 'fake' && !process.env.SM_CLAUDE_FAKE) bad('the AI test on record is a test fixture, not a real test');
    if (rec.model !== 'fake' && rec.samples !== 2) bad('the AI test on record asked the plain model once; a card needs both asks (run aitest without --samples 1)');
    if (rec.verdict !== 'pass') bad(`the AI test on record says ${rec.verdict}: ${rec.reason}`);
    if (!Array.isArray(rec.beats) || rec.beats.length !== 3) bad('the AI test on record was run without three beats');
    if (norm(rec.question) !== norm(t.question || rec.question)) bad('aiTest.question is not the question that was tested');
    if (daysBetween(String(rec.testedAt).slice(0, 10), d) > L.aitest_max_age_days) bad(`the AI test on record is older than ${L.aitest_max_age_days} days`);
    if (rec.coverage >= ctx.gates.coverLimit) bad(`the plain answer covers ${rec.coverage} of 3 beats and the limit is now ${ctx.gates.coverLimit}`);
    t.question = str(t.question) || rec.question;
    t.aiAnswer = str(t.aiAnswer) || rec.aiAnswer;
    if (!Array.isArray(t.misses) || !t.misses.length) t.misses = rec.misses;
    t.beats = rec.beats; t.coverage = rec.coverage; t.testedAt = rec.testedAt;
    if (rec.warning && c.type !== cfg.typeIds[0]) warnings.push(rec.warning);
  }
  if (!str(t.question)) bad('aiTest.question is empty');
  if (str(t.aiAnswer).length < 40) bad('aiTest.aiAnswer is missing or too thin');
  if (!Array.isArray(t.misses) || t.misses.length < 2 || t.misses.some((x) => !str(x))) bad('aiTest.misses needs at least two lines (what the plain answer did not say)');
  c.aiTest = t;

  if (!Array.isArray(c.askInstead) || c.askInstead.length < 3 || c.askInstead.length > 5) bad('askInstead must be 3 to 5 questions');
  else for (const q of c.askInstead) if (!/\?\s*$/.test(str(q))) bad(`askInstead line is not a question: "${q}"`);

  // the skeleton
  const sk = Array.isArray(c.skeleton) ? c.skeleton : [];
  if (sk.length < 5 || sk.length > 8) bad(`skeleton has ${sk.length} sections, want 5 to 8`);
  let clock = 0;
  c.skeleton = sk.map((s, i) => {
    const o = { title: str(s?.title), length: '', role: str(s?.role), screen: str(s?.screen), why: str(s?.why), beats: Array.isArray(s?.beats) ? s.beats.map(str).filter(Boolean) : [], landOn: str(s?.landOn), bridge: str(s?.bridge), at: '' };
    const n = `skeleton[${i + 1}]`;
    if (!o.title) bad(`${n} has no title`);
    if (!ROLES.includes(o.role)) bad(`${n} role "${o.role}" must be one of ${ROLES.join(', ')}`);
    const min = parseLength(s?.length);
    if (min === null || min <= 0 || min > 6) bad(`${n} length "${s?.length}" is not a time (write "1 min", "1.5 min" or "45 sec")`);
    else { o.length = lengthText(min); o.at = mmss(Math.round(clock * 60)); clock += min; }
    if (!o.screen) bad(`${n} has no screen line (what the camera sees)`);
    if (!o.why) bad(`${n} has no why line (why this section is in the video)`);
    if (o.beats.length < 2 || o.beats.length > 5) bad(`${n} has ${o.beats.length} beats, want 2 to 5`);
    if (!o.landOn) bad(`${n} has no land on line`);
    if (!o.bridge && i < sk.length - 1) bad(`${n} has no bridge into the next section`);
    return o;
  });
  if (sk.length) {
    if (c.skeleton[0].role !== 'hook') bad('the first section must be the hook');
    if (c.skeleton[c.skeleton.length - 1].role !== 'close') bad('the last section must be the close');
    if (!c.skeleton.some((s) => s.role === 'turn')) bad('the skeleton has no turn');
  }
  c.runtime = `${Math.round(clock)} min`;
  if (clock && (clock < 6 || clock > 15)) bad(`the skeleton runs ${clock.toFixed(1)} minutes, want 6 to 15`);

  // stories: real ones, each traceable, each not resting
  const stories = Array.isArray(c.stories) ? c.stories : [];
  const keys = [];
  c.stories = stories.map((s, i) => {
    const o = { label: str(s?.label), source: str(s?.source), url: str(s?.url), quote: str(s?.quote), ref: str(s?.ref) };
    const n = `stories[${i + 1}]`;
    if (!o.label) bad(`${n} has no label`);
    const want = SOURCE_KIND[o.source];
    if (!want) { bad(`${n} source "${o.source}" must be one of ${Object.keys(SOURCE_KIND).join(', ')}`); return o; }
    const p = parseRef(o.ref);
    if (!p || p.kind !== want) { bad(`${n} ref "${o.ref}" must look like ${want}:<id>${want === 'framework' ? '' : '@mm:ss'}`); return o; }
    if (want === 'framework' && cfg.frameworks.length && !cfg.frameworks.includes(p.id)) bad(`${n} framework "${p.id}" is not in ideas.frameworks`);
    if (REAL_SOURCES.includes(o.source)) {
      if (!/\b(19|20)\d{2}\b/.test(o.label)) bad(`${n} label must say where it is from, with the year ("Coaching call, March 2022: ...")`);
      if (o.quote.length < 20 || o.quote.length > 320) bad(`${n} quote must be 20 to 320 characters of what the host said`);
      const recd = findRecord(p.kind, p.id);
      if (!recd) bad(`${n} ref points at a recording that is not in the catalog`);
      else if (o.quote) {
        const qm = quoteMatch(o.quote, recd);
        if (!qm.ok) bad(`${n} quote was not found in the transcript (match ${qm.score}${qm.why ? `, ${qm.why}` : ''})`);
        else o.quoteAt = qm.at;
      }
      // a private source never carries a link: the page may be shared, the recording may open for anyone with the link
      if (cfg.privateKinds.has(p.kind) && o.url) { warnings.push(`${n} url dropped: a ${o.source} is private and never linked on the page`); o.url = ''; }
    }
    const key = storyKey(o.ref);
    if (key && !key.startsWith('framework:')) {
      if (keys.includes(key)) bad(`${n} is the same story as another one on this card`);
      keys.push(key);
      const used = ctx.inUse.get(key);
      if (used && used.by !== c.id) bad(`${n} story is resting: "${used.by}" used it on ${used.since}, free again ${used.freeOn}`);
      const burn = ctx.burned.get(key);
      if (burn) bad(`${n} story was on "${burn.by}", killed as Done it`);
      for (const [k, u] of ctx.inUse) if (k !== key && u.by !== c.id && jaccard(u.label, o.label) >= 0.6) bad(`${n} reads like the story "${u.label}" that "${u.by}" used on ${u.since}`);
    }
    return o;
  });
  const real = c.stories.filter((s) => REAL_SOURCES.includes(s.source));
  if (real.length < L.stories_min) bad(`${real.length} real stories linked, want ${L.stories_min} or more (a framework is not a story)`);
  c._storyKeys = keys;

  if (!Array.isArray(c.riffPrompts) || c.riffPrompts.length < 3 || c.riffPrompts.length > 6 || c.riffPrompts.some((x) => !str(x))) bad('riffPrompts must be 3 to 6 lines');

  // the numbers. `against` is written BEFORE the numbers and has to be a real argument.
  const f = c.funFactor || {};
  if (!Number.isInteger(f.score) || f.score < 1 || f.score > 5) bad('funFactor.score must be 1 to 5');
  else if (f.score < ctx.gates.funMin) bad(`fun factor ${f.score} is under the floor of ${ctx.gates.funMin}`);
  if (str(f.why).length < 20) bad('funFactor.why is missing or too thin');
  const sc = c.score || {};
  if (str(sc.against).length < 60) bad('score.against is missing or too thin: write the best argument against the idea, 60 characters or more');
  const raw = sc.raw;
  if (!raw) bad('score needs raw: {talk, pull, title, onlyHost, shoot}, each 1 to 5');
  else {
    for (const k of ['talk', 'pull', 'title', 'onlyHost', 'shoot']) if (!Number.isInteger(raw[k]) || raw[k] < 1 || raw[k] > 5) bad(`score.raw.${k} must be 1 to 5`);
    const total = raw.talk * 2 + raw.pull * 2 + raw.title + raw.onlyHost + raw.shoot;
    if (Number.isFinite(total)) {
      if (sc.total !== undefined && sc.total !== total) bad(`score.total says ${sc.total}, the grid adds up to ${total}`);
      c.score = { talk: raw.talk * 2, pull: raw.pull * 2, title: raw.title, onlyHost: raw.onlyHost, shoot: raw.shoot, total, against: str(sc.against) };
      if (str(sc.why)) c.score.why = str(sc.why);
      if (total < L.ship_total) bad(`score ${total} of 35 is under ${L.ship_total}`);
      if (raw.onlyHost < ctx.gates.onlyHostMin) bad(`Only the host ${raw.onlyHost} is under the floor of ${ctx.gates.onlyHostMin}`);
      if (raw.shoot < ctx.gates.shootMin) bad(`Shoot ${raw.shoot} is under the floor of ${ctx.gates.shootMin}`);
    }
  }

  // off limits frames: checked on the FRAME (titles, promise, belief, story line, before and after),
  // never on the beats: a banned frame may be one beat inside a broader story, never the video
  const frame = [...titles.map((x) => x?.title || ''), c.promise, c.storyLine, c.wrongBelief, c.viewerBefore, c.viewerAfter].join(' . ');
  for (const b of cfg.frameBans) if (b.re.test(frame)) bad(`off limits frame: ${b.id}`);
  const hits = cfg.core.territory ? coreHits([...titles.map((x) => x?.title || ''), c.promise, c.storyLine].join(' . '), cfg.core.terms) : [];
  c._core = !!cfg.core.territory && (c.territory === cfg.core.territory || hits.length >= 2);
  if (cfg.core.territory && c.territory !== cfg.core.territory && hits.length >= 2) warnings.push(`reads as ${cfg.core.territory} (${hits.join(', ')}): counted as the week's ${cfg.core.territory} idea`);

  // words a person reads: the brand's house rules, plus no markdown marks and no stray names
  const okNames = new Set((Array.isArray(c.namesOk) ? c.namesOk : []).map((n) => String(n).toLowerCase()));
  const { namesOk: _n, _storyKeys: _k, _core: _d, ...visible } = c;
  const pairs = walkPairs(visible, DATA_KEYS);
  for (const p of houseProblems(pairs, E.rules)) bad(p);
  const flagged = new Set();
  for (const [where, s] of pairs) {
    if (/[*`]|(^|\s)_|_(\s|$)/.test(s)) bad(`${where} carries markdown marks`);
    const isTitle = /^titles\[\d+\]\.title$|^skeleton\[\d+\]\.title$/.test(where);
    for (const n of nameHits(s, { title: isTitle, free: cfg.namesFree })) if (!okNames.has(n.toLowerCase())) flagged.add(`${n} (${where})`);
  }
  if (flagged.size) bad(`names to look at, then list in namesOk or take out: ${[...flagged].join(', ')}`);

  return { card: c, errors, warnings };
}

// ---- what the page gets ------------------------------------------------------------------------
/** everything a person reads, nothing that points into a private recording */
export function publicCard(card, cfg = E.cfg) {
  const { namesOk, _storyKeys, _core, archivedAt, archivedWhy, ...c } = card;
  const out = JSON.parse(JSON.stringify(c));
  if (out.aiTest) out.aiTest = { question: out.aiTest.question, aiAnswer: out.aiTest.aiAnswer, misses: out.aiTest.misses };
  out.stories = (out.stories || []).map((s) => {
    const kind = SOURCE_KIND[s.source];
    return { label: s.label, source: s.source, url: cfg.privateKinds.has(kind) ? '' : (s.url || ''), quote: s.quote };
  });
  return out;
}
/** the last line of defence before the page: no ref and no private link may reach it */
export function assertPageClean(ideas) {
  const flat = JSON.stringify(ideas);
  const problems = [];
  if (/"ref"\s*:/.test(flat)) problems.push('a story ref is in the page data');
  if (/"namesOk"\s*:/.test(flat)) problems.push('namesOk is in the page data');
  if (problems.length) throw new Error(`the page data is not clean, nothing was written: ${problems.join('; ')}`);
}

async function renderPage(board) {
  if (hasFlag(E.argv, 'no-page')) return null;
  const { renderIdeasPage } = await import('./ideas-page.mjs');
  const ideas = board.ideas.map((t) => publicCard(t));
  assertPageClean(ideas);
  const out = arg(E.argv, 'out') || E.S.file('ideas.html');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, renderIdeasPage({ ...board, ideas }, E.project, { typeWords: E.cfg.typeWords }));
  return out;
}

function logRejected(entries) {
  if (!entries.length) return;
  const store = E.S.read('rejected.json', { updatedAt: null, rejected: [] });
  store.rejected = [...entries, ...(store.rejected || [])].slice(0, REJECTED_KEEP);
  store.updatedAt = nowIso();
  E.S.write('rejected.json', store);
}
function archiveCard(board, archive, card, why, d) {
  board.ideas = board.ideas.filter((t) => t.id !== card.id);
  archive.archived = [{ ...card, archivedAt: d, archivedWhy: why }, ...archive.archived.filter((t) => t.id !== card.id)];
}

// ---- the on demand script stamp ----------------------------------------------------------------
// An idea becomes a full script only when someone picks it. The script writer calls `script`;
// nothing else sets the stamp. It rides on the idea through every refresh and commit.
const SCRIPT_STATES = ['writing', 'ready', 'failed'];
export function hasScript(t) { return !!(t && t.script && (t.script.status === 'writing' || t.script.status === 'ready')); }
const scriptNote = (s) => String(s || '').replace(/[-‐‑‒–—―−]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
export function setScript(board, id, { status, docUrl = '', file = '', note = '', at = nowIso() }) {
  const idea = board.ideas.find((t) => t.id === id);
  if (!idea) throw new Error(`no idea "${id}" on the board`);
  if (status === 'clear') { delete idea.script; return idea; }
  if (!SCRIPT_STATES.includes(status)) throw new Error(`--status must be one of ${SCRIPT_STATES.join(', ')}, clear`);
  const url = String(docUrl || '').trim();
  const f = String(file || '').trim();
  if (status === 'ready') {
    if (url && !/^https:\/\/\S+$/.test(url)) throw new Error('--doc-url must be an https link');
    if (!url && !f) throw new Error('ready needs --doc-url (the shared document) or --file (the script on this computer)');
    if (f && !fs.existsSync(f)) throw new Error(`--file ${f} does not exist`);
  }
  idea.script = { status, at, docUrl: status === 'ready' ? url : '', file: status === 'ready' ? (f ? path.resolve(f) : '') : '', note: status === 'failed' ? scriptNote(note) : '' };
  return idea;
}

// ---- the board rules (shared by commit, refresh and check) -------------------------------------
export async function applyRun(run, { dry = false, isRun = true, replace = false } = {}) {
  const { board, archive } = loadMaster();
  const { cfg } = E; const L = cfg.limits;
  const d = today();
  const week = weekOf(d);
  const mode = cfg.mode;
  const kills = loadKills();
  const gates = derivedGates(kills, L);
  const counts = { new: 0, kept: 0, archived: 0, killed: 0, promoted: 0, aged: 0, capped: 0, replaced: 0, rejected: 0, blocked: 0 };
  const report = { accepted: [], rejected: [], warnings: [], archived: [] };
  const rejectedLog = [];
  const leave = (card, why, bucket) => { archiveCard(board, archive, card, why, d); counts.archived++; counts[bucket]++; report.archived.push({ id: card.id, why }); };

  // 1. thumbs down first
  for (const t of [...board.ideas]) {
    if (!kills.ids.has(t.id)) continue;
    const k = kills.killed.find((x) => x.id === t.id);
    leave(t, `killed: ${k?.reason || 'thumbs down'}`, 'killed');
    if (k) k.appliedAt = d;
  }
  if (counts.killed && !dry) E.S.write('killed.json', { updatedAt: nowIso(), killed: kills.killed });

  // 2. it became a storyboard
  for (const [id, how] of promotedIds()) {
    const t = board.ideas.find((x) => x.id === id);
    if (t) leave(t, `became a storyboard (${how})`, 'promoted');
  }

  // 3. the whole life of an idea
  for (const t of [...board.ideas]) if (daysBetween(t.firstSeen, d) >= L.max_age_days) leave(t, `aged out after ${Math.floor(daysBetween(t.firstSeen, d) / 7)} weeks`, 'aged');

  // 4. the new ideas, best score first so the better card wins every clash
  const { inUse, burned } = storiesInUse(board, archive, kills, d);
  const ctx = { today: d, week, gates, inUse, burned };
  const incoming = (run.ideas || []).map((raw) => validateIdea(raw, ctx));
  incoming.sort((a, b) => (b.card.score?.total || 0) - (a.card.score?.total || 0));
  const reject = (v, gate, note) => {
    counts.rejected++;
    report.rejected.push({ id: v.card.id, gate, note });
    rejectedLog.push({ at: nowIso(), week, candidate: `${v.card.id}: ${v.card.titles?.[0]?.title || ''}`.trim(), type: v.card.type || '', gate: `commit:${gate}`, note });
  };
  const titlesOf = (t) => (t.titles || []).map((x) => x.title).filter(Boolean);
  const known = [...board.ideas, ...archive.archived];
  const takenKeys = new Set();
  let cores = board.ideas.filter((t) => t.week === week && t._core).length;
  for (const v of incoming) {
    const c = v.card;
    for (const w of v.warnings) report.warnings.push(`${c.id}: ${w}`);
    if (v.errors.length) { reject(v, 'card', v.errors.join(' | ')); continue; }
    // the permanent ban: by id and by title, so the same idea under a new id fails too
    if (kills.ids.has(c.id) || titlesOf(c).some((t) => kills.names.has(norm(t)))) { counts.blocked++; reject(v, 'killed', 'this idea was thumbed down, it never comes back'); continue; }
    if (board.ideas.some((t) => t.id === c.id)) { reject(v, 'dedup', 'this id is already on the board'); continue; }
    const buried = archive.archived.find((t) => t.id === c.id);
    if (buried) { reject(v, 'dedup', `this id already ran (archived ${buried.archivedAt}: ${buried.archivedWhy}). A new take needs a new id`); continue; }
    const twin = known.find((t) => titlesOf(t).some((a) => titlesOf(c).some((b) => jaccard(a, b) >= 0.7)));
    if (twin) { reject(v, 'dedup', `a title reads like "${twin.id}"`); continue; }
    const clash = c._storyKeys.find((k) => takenKeys.has(k));
    if (clash) { reject(v, 'story-reuse', 'it shares a story with a better scoring idea in this run'); continue; }
    if (c._core && cores >= cfg.core.max) { reject(v, 'core-cap', `this week already has its ${cfg.core.max} ${cfg.core.territory} idea`); continue; }
    const holder = board.ideas.find((t) => t.week === week && t.type === c.type);
    if (holder) {
      if (!replace) { reject(v, 'type-slot', `this week already has a ${c.type} idea ("${holder.id}"). Kill it, or commit with --replace`); continue; }
      leave(holder, `replaced by ${c.id}`, 'replaced');
      if (holder._core) cores--;
    }
    if (board.ideas.filter((t) => t.week === week).length >= L.week_slots) { reject(v, 'week-full', `this week already has ${L.week_slots} ideas`); continue; }
    const { namesOk, _storyKeys, ...stored } = c;
    stored.firstSeen = d; stored.week = week;
    board.ideas.push(stored);
    c._storyKeys.forEach((k) => takenKeys.add(k));
    if (c._core) cores++;
    counts.new++;
    report.accepted.push({ id: c.id, type: c.type, total: c.score.total, title: c.titles[0].title });
  }

  // 5. this week's on top, then the best older ones. The rest leave on the cap. An idea with a
  // script on it never leaves on the cap (someone chose it), but it still counts toward the cap.
  const mine = board.ideas.filter((t) => t.week === week);
  const older = board.ideas.filter((t) => t.week !== week);
  const rank = (a, b) => (b.score?.total || 0) - (a.score?.total || 0) || (b.funFactor?.score || 0) - (a.funFactor?.score || 0) || String(b.firstSeen).localeCompare(String(a.firstSeen));
  const scripted = older.filter(hasScript);
  const keep = [...scripted, ...older.filter((t) => !hasScript(t)).sort(rank).slice(0, Math.max(0, L.older_cap - scripted.length))];
  for (const t of older) if (!keep.includes(t)) leave(t, `board cap (${L.older_cap} older ideas)`, 'capped');
  mine.sort((a, b) => rank(a, b) || cfg.typeIds.indexOf(a.type) - cfg.typeIds.indexOf(b.type));
  keep.sort((a, b) => String(b.firstSeen).localeCompare(String(a.firstSeen)) || rank(a, b));
  board.ideas = [...mine, ...keep];
  counts.kept = keep.length;

  for (const r of run.rejected || []) {
    if (!r || !r.candidate) continue;
    counts.rejected++;
    rejectedLog.push({ at: nowIso(), week, candidate: String(r.candidate), type: r.type || '', gate: r.gate || 'unknown', note: r.note || '', testId: r.testId || null });
  }

  board.updatedAt = nowIso();
  if (isRun || !board.week) board.week = week;
  board.mode = mode.mode; board.searchSlots = mode.searchSlots;
  const missingTypes = cfg.typeIds.filter((t) => !board.ideas.some((x) => x.week === board.week && x.type === t));
  return { board, archive, counts, report, rejectedLog, week, mode, gates, missingTypes, d };
}

// ---- commands ----------------------------------------------------------------------------------
const flag = (n) => arg(E.argv, n, null);
const has = (n) => hasFlag(E.argv, n);
const pos = (i) => { const p = E.argv.filter((a, j) => !a.startsWith('--') && !(j > 0 && /^--(client|dir|out|q|source|since|until|limit|sample|seed|pad|minutes|question|beats|samples|status|doc-url|file|note|reason|model)$/.test(E.argv[j - 1]))); return p[i]; };

function readRunFile() {
  const file = pos(1);
  if (!file || !fs.existsSync(file)) { console.error(`${pos(0)} needs an existing <run.json>`); process.exit(1); }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

async function cmdCheck() {
  const r = await applyRun(readRunFile(), { dry: true, replace: has('replace') });
  let clean = 'ok';
  try { assertPageClean(r.board.ideas.map((t) => publicCard(t))); } catch (e) { clean = e.message; }
  console.log(JSON.stringify({
    wouldAccept: r.report.accepted, wouldReject: r.report.rejected, warnings: r.report.warnings,
    wouldArchive: r.report.archived, missingTypes: r.missingTypes, page: clean,
    ok: !r.report.rejected.length && clean === 'ok',
  }, null, 2));
  if (r.report.rejected.length || clean !== 'ok') process.exitCode = 2;
}

async function cmdCommit() {
  const run = readRunFile();
  const r = await applyRun(run, { replace: has('replace') });
  r.board.runStatus = {
    lastRun: r.board.updatedAt, result: run.result === 'failed' ? 'failed' : 'ok', lastFailure: null,
    new: r.counts.new, kept: r.counts.kept, archived: r.counts.archived, rejected: r.counts.rejected,
    killed: r.counts.killed, missingTypes: r.missingTypes, candidates: run.candidates ?? null,
  };
  E.S.write('ideas.json', r.board);
  E.S.write('archive.json', r.archive);
  if (!fs.existsSync(E.S.file('killed.json'))) E.S.write('killed.json', { updatedAt: nowIso(), killed: [] });
  logRejected(r.rejectedLog);
  for (const x of r.report.rejected) warn(`REJECTED "${x.id}" at ${x.gate}: ${x.note}`);
  for (const w of r.report.warnings) warn(`note: ${w}`);
  const page = await renderPage(r.board);
  log(`committed week ${r.week} (${r.mode.mode}): +${r.counts.new} new, ${r.counts.kept} kept, ${r.counts.archived} archived (${r.counts.killed} killed, ${r.counts.promoted} storyboards, ${r.counts.aged} aged, ${r.counts.capped} cap, ${r.counts.replaced} replaced), ${r.counts.rejected} rejected, board ${r.board.ideas.length}/${E.cfg.limits.week_slots + E.cfg.limits.older_cap}${r.missingTypes.length ? `, no ${r.missingTypes.join(', ')} idea this week` : ''}`);
  if (page) log(`page: ${page}`);
  if (r.report.rejected.length) process.exitCode = 2;   // the board is saved, but a card did not make it
}

async function cmdRefresh() {
  const prev = loadMaster().board.runStatus || {};
  const r = await applyRun({ ideas: [], rejected: [] }, { isRun: false });
  // lastRun is NOT touched: a refresh is housekeeping, and export-bank reads lastRun
  r.board.runStatus = { ...prev, kept: r.counts.kept, archived: r.counts.archived, killed: r.counts.killed };
  E.S.write('ideas.json', r.board);
  E.S.write('archive.json', r.archive);
  const page = await renderPage(r.board);
  log(`refreshed: ${r.counts.archived} archived (${r.counts.killed} killed, ${r.counts.promoted} storyboards, ${r.counts.aged} aged), board ${r.board.ideas.length}${page ? `, page ${page}` : ''}`);
}

async function cmdMarkFailed() {
  const { board } = loadMaster();
  board.runStatus = { ...(board.runStatus || {}), result: 'failed', lastFailure: nowIso() };
  E.S.write('ideas.json', board);
  await renderPage(board);
  log('marked the last run as failed (the ideas are untouched)');
}

async function cmdReset() {
  if (!has('yes')) { console.error('reset blanks the board. Say so: ideas-state.mjs reset --yes'); process.exit(1); }
  const board = { updatedAt: nowIso(), week: weekOf(today()), mode: E.cfg.mode.mode, searchSlots: E.cfg.mode.searchSlots, runStatus: {}, ideas: [] };
  E.S.write('ideas.json', board);
  await renderPage(board);
  log('reset: the board is empty (archive and kill list untouched)');
}

async function cmdScript() {
  const id = pos(1);
  if (!id || !ID_RE.test(id)) { console.error('script needs an idea id: ideas-state.mjs script <id> --status writing|ready|failed|clear [--doc-url U] [--file F] [--note "why"]'); process.exit(1); }
  const { board } = loadMaster();
  const idea = setScript(board, id, { status: flag('status'), docUrl: flag('doc-url'), file: flag('file'), note: flag('note') });
  board.updatedAt = nowIso();
  E.S.write('ideas.json', board);
  await renderPage(board);
  log(`script on "${id}": ${idea.script ? idea.script.status : 'cleared'}${idea.script?.docUrl ? ` ${idea.script.docUrl}` : ''}${idea.script?.file ? ` ${idea.script.file}` : ''}${idea.script?.note ? ` (${idea.script.note})` : ''}`);
}

async function cmdKill() {
  const id = pos(1);
  const reason = flag('reason');
  if (!id || !ID_RE.test(id)) { console.error('kill needs an idea id: ideas-state.mjs kill <id> --reason <reason> [--note "why"]'); process.exit(1); }
  if (!KILL_REASONS.includes(reason)) { console.error(`--reason must be one of ${KILL_REASONS.join(', ')}`); process.exit(1); }
  const store = E.S.read('killed.json', { updatedAt: null, killed: [] });
  store.killed = (store.killed || []).filter((k) => k.id !== id);
  const { board, archive } = loadMaster();
  const t = [...board.ideas, ...archive.archived].find((x) => x.id === id);
  store.killed.push({ id, name: t?.titles?.[0]?.title || '', type: t?.type || '', reason, note: scriptNote(flag('note')), at: nowIso(), appliedAt: null });
  store.updatedAt = nowIso();
  E.S.write('killed.json', store);
  log(`killed "${id}" (${reason}). It leaves the board on the next refresh or commit and never comes back. Undo: ideas-state.mjs unkill ${id}`);
  if (!has('no-refresh')) await cmdRefresh();
}

function cmdUnkill() {
  const ids = E.argv.slice(1).filter((a, j) => !a.startsWith('--') && !/^--(client|dir)$/.test(E.argv[j]));
  if (!ids.length) { console.error('unkill needs at least one idea id'); process.exit(1); }
  const store = E.S.read('killed.json', { updatedAt: null, killed: [] });
  const before = (store.killed || []).length;
  store.killed = (store.killed || []).filter((k) => !ids.includes(k.id));
  E.S.write('killed.json', { updatedAt: nowIso(), killed: store.killed });
  log(`removed ${before - store.killed.length} from the kill list. An archived idea stays archived: write it again under a new id to bring it back`);
}

/** this week's ideas for the weekly content run (title, description, angle, search, ideaId, lane, type) */
export function exportBank({ withMeta = false } = {}) {
  const { board } = loadMaster();
  const meta = (ideas, note) => ({ mode: board.mode || E.cfg.mode.mode, searchSlots: board.searchSlots ?? E.cfg.mode.searchSlots, week: board.week || null, lastRun: board.runStatus?.lastRun || null, note, ideas });
  const out = (ideas, note) => (withMeta ? meta(ideas, note || null) : ideas);
  const last = board.runStatus?.lastRun;
  if (!last) return { result: out([], 'no ideas run on this machine yet: the weekly run gets no ideas'), note: 'no ideas run yet' };
  const ageDays = (Date.parse(nowIso()) - Date.parse(last)) / DAY;
  if (!(ageDays <= E.cfg.limits.stale_export_days)) {
    const note = `the last good ideas run is ${ageDays.toFixed(1)} days old (over ${E.cfg.limits.stale_export_days}): exporting nothing rather than old ideas`;
    return { result: out([], note), note };
  }
  const ideas = board.ideas.filter((t) => t.week === board.week).map((t) => ({
    title: t.titles?.find((x) => x.level === 'A')?.title || '',
    description: t.promise || '',
    angle: E.cfg.typeWords[t.type] || t.type,
    search: t.titles?.find((x) => x.level === 'C')?.search || null,
    ideaId: t.id, lane: 'teach', type: t.type,
  }));
  return { result: out(ideas, null), note: ideas.length ? null : 'the board is fresh but holds no ideas for its week' };
}

function cmdStoryboard() {
  const id = pos(1);
  const { board, archive } = loadMaster();
  const t = [...board.ideas, ...archive.archived].find((x) => x.id === id);
  if (!t) { console.error(`no idea "${id}" on the board or in the archive`); process.exit(1); }
  const L = [];
  L.push(`## N. ${t.titles[0].title.replace(/[.?!]+$/, '')}`, '', `**Idea:** ${t.id}`, '');
  L.push(`**Promise:** ${t.promise}`, '', `**Story in one line:** ${t.storyLine}`, '');
  L.push(`**Wrong belief:** ${t.wrongBelief}`, '', `**Viewer before:** ${t.viewerBefore}`, '', `**Viewer after:** ${t.viewerAfter}`, '');
  L.push('**What the viewer learns:**', ...t.learns.map((x) => `- ${x}`), '', `**Arc:** ${t.arc}`, '');
  L.push('**Titles (publish A, swap to B if needed, C for search after week one)**', ...t.titles.map((x) => `- ${x.level} "${x.title}"`), '');
  L.push('**Thumbnails:** (fill in)', '');
  L.push(`**Storyboard (about ${t.runtime}, ${t.format})**`, '');
  t.skeleton.forEach((s, i) => {
    L.push(`### ${i + 1}. ${s.title} (${s.length}) · role: ${s.role} · on screen: ${s.screen}`, `**Why:** ${s.why}`, ...s.beats.map((b) => `- ${b}`), `**Land on:** ${s.landOn}`);
    if (s.bridge) L.push(`**Bridge:** ${s.bridge}`);
    L.push('');
  });
  L.push('**Close:** (fill in)', '', '**Sources:**', ...(t.stories || []).map((s) => `- ${s.label}${s.ref ? ` (\`${s.ref}\`)` : ''}: "${s.quote}"`));
  console.log(L.join('\n'));
}

function cmdMine() {
  const { board, archive } = loadMaster();
  const { inUse, burned } = storiesInUse(board, archive, loadKills(), today());
  const src = flag('source');
  const recs = [...(!src || src === 'coaching' ? loadCalls() : []), ...(!src || src === 'episode' ? loadEpisodes() : [])];
  let re = null;
  if (flag('q')) { try { re = new RegExp(flag('q'), 'i'); } catch (e) { console.error(`--q is not a valid pattern: ${e.message}`); process.exit(1); } }
  const since = flag('since'); const until = flag('until');
  let rows = [];
  for (const rec of recs) {
    if (since && rec.date < since) continue;
    if (until && rec.date > until) continue;
    for (const m of momentsOf(rec)) {
      const hay = has('wide') ? `${m.title} ${m.why} ${(rec.tag?.keywords || []).join(' ')} ${rec.tag?.topic || ''}` : `${m.title} ${m.why}`;
      if (re && !re.test(hay)) continue;
      const ref = refOf(rec, m.start);
      const key = storyKey(ref);
      const rest = inUse.get(key); const burn = burned.get(key);
      if (has('fresh') && (rest || burn)) continue;
      rows.push({ ref, date: rec.date, source: rec.source, pillar: m.pillar || '', title: m.title, why: m.why, end: mmss(m.end),
        resting: rest ? `used by ${rest.by}, free ${rest.freeOn}` : burn ? `burned (${burn.by}, Done it)` : '' });
    }
  }
  rows.sort((a, b) => (a.date < b.date ? 1 : -1));
  const total = rows.length;
  if (flag('sample')) {
    // a seeded shuffle: the same week always draws the same sample, every week a new one
    let seed = [...`${flag('seed') || weekOf(today())}`].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
    rows = rows.map((r) => [rnd(), r]).sort((a, b) => a[0] - b[0]).map((x) => x[1]).slice(0, Number(flag('sample')));
  } else rows = rows.slice(0, Number(flag('limit') || 40));
  if (has('json')) { console.log(JSON.stringify({ total, shown: rows.length, moments: rows }, null, 2)); return; }
  if (!recs.length) console.log('No catalog on this machine yet. Build one with scripts/catalog-episodes.mjs or scripts/catalog-coaching.mjs, then tag it.');
  console.log(`${rows.length} of ${total} moments. On a recorded call the member asks and the host answers: quote only the host, never a member, never a name.`);
  for (const r of rows) {
    console.log(`${r.ref}  ${r.date}  [${r.pillar}]  ${r.title}${r.resting ? `  (RESTING: ${r.resting})` : ''}`);
    if (!has('titles')) console.log(`    ${r.why}`);
  }
}

function cmdStory() {
  const p = parseRef(pos(1));
  if (!p || !['coaching', 'episode'].includes(p.kind)) { console.error('story needs a ref like coaching:123456789@25:44 or episode:a1b2c3d4@23:13'); process.exit(1); }
  const rec = findRecord(p.kind, p.id);
  if (!rec) { console.error(`no ${p.kind} "${p.id}" in the catalog`); process.exit(1); }
  const at = p.at ?? 0;
  const m = momentAt(rec, at);
  const pad = Number(flag('pad') || 45);
  const from = Math.max(0, (m ? Math.min(m.start, at) : at) - pad);
  const to = (flag('minutes') ? at + Number(flag('minutes')) * 60 : (m ? m.end : at + 180)) + pad;
  const cues = readCues(rec).filter((c) => c.t >= from && c.t <= to);
  console.log(`${rec.source}, ${rec.date}, "${rec.title}"${rec.guest ? ` with ${rec.guest}` : ''}, ${mmss(from)} to ${mmss(to)}${m ? `, moment "${m.title}"` : ''}`);
  if (E.cfg.privateKinds.has(rec.kind)) console.log('PRIVATE RECORDING. Quote only the host. Never a member\'s words, never a name, never a detail that points at one company.');
  if (!cues.length) { console.log('(no transcript lines in that window)'); return; }
  let line = ''; let last = -999;
  for (const c of cues) {
    if (c.who) { console.log(`[${mmss(c.t)}] ${c.who}: ${c.text}`); continue; }
    if (c.t - last >= 60) { if (line) console.log(line.trim()); line = `[${mmss(c.t)}] `; last = c.t; }
    line += `${c.text} `;
  }
  if (line) console.log(line.trim());
}

async function cmdAitest() {
  const question = flag('question');
  if (!question) { console.error('aitest needs --question "<the viewer\'s question>"'); process.exit(1); }
  const beats = (flag('beats') || '').split('|').map((s) => s.trim()).filter(Boolean);
  const record = await runAiTest({ question, beats, samples: Number(flag('samples') || 2), strict: has('strict'), model: flag('model') });
  if (has('json')) { console.log(JSON.stringify(record, null, 2)); return; }
  const { answers: _a, ...short } = record;
  console.log(JSON.stringify(short, null, 2));
}

function cmdPreflight() {
  const { board, archive } = loadMaster();
  const { cfg } = E; const L = cfg.limits;
  const d = today();
  const week = weekOf(d);
  const kills = loadKills();
  const gates = derivedGates(kills, L);
  const { inUse, burned } = storiesInUse(board, archive, kills, d);
  const row = (t) => ({
    id: t.id, type: t.type, territory: t.territory, week: t.week, firstSeen: t.firstSeen, ageDays: daysBetween(t.firstSeen, d),
    leavesIn: `${Math.max(0, L.max_age_days - daysBetween(t.firstSeen, d))} days`, total: t.score?.total ?? null, fun: t.funFactor?.score ?? null,
    titleA: t.titles?.[0]?.title || '', killed: kills.ids.has(t.id), script: t.script?.status || null,
  });
  const thisWeek = board.ideas.filter((t) => t.week === week).map(row);
  const older = board.ideas.filter((t) => t.week !== week).map(row);
  const calls = loadCalls(); const eps = loadEpisodes();
  const withM = (list) => list.filter((r) => (r.tag?.moments || []).length);
  const count = (list) => withM(list).reduce((a, r) => a + r.tag.moments.length, 0);
  const newest = (list) => list.map((r) => r.date).filter(Boolean).sort().pop() || null;
  let mostAsked = [];
  if (cfg.mostAskedFile) {
    try { mostAsked = [...fs.readFileSync(cfg.mostAskedFile, 'utf8').matchAll(/^\d+\.\s+(.+?\?)\s*(.*)$/gm)].map((m) => ({ question: m[1], note: m[2].trim() })); } catch {}
  }
  let timing = { present: false, topics: [] };
  const pr = readJson(E.podradarTopics, null);
  const list = pr?.topics || [];
  if (list.length) timing = { present: true, note: 'TIMING ONLY: a hot topic can decide which idea goes first, never what the idea is', topics: list.map((t) => ({ topic: t.topic, status: t.status, heat: t.heat, whyNow: t.whyNow })) };
  const rejected = (E.S.read('rejected.json', { rejected: [] }).rejected || []).filter((r) => daysBetween(String(r.at).slice(0, 10), d) <= 56);
  console.log(JSON.stringify({
    today: d, week, stateDir: E.S.dir, mode: cfg.mode.mode, searchSlots: cfg.mode.searchSlots, modeFrom: cfg.mode.from,
    lastRun: board.runStatus?.lastRun || null, lastResult: board.runStatus?.result || null,
    types: cfg.types, formats: cfg.formats, territories: cfg.territories, frameBans: cfg.frameBans.map((b) => b.id),
    coreCap: cfg.core.territory ? { territory: cfg.core.territory, maxPerWeek: cfg.core.max } : null,
    board: { thisWeek, older, olderCap: L.older_cap },
    slotsOpen: cfg.typeIds.filter((t) => !thisWeek.some((x) => x.type === t)).slice(0, Math.max(0, L.week_slots - thisWeek.length)),
    promoted: [...promotedIds()].map(([id, how]) => ({ id, how })),
    gates: {
      shipTotal: L.ship_total, onlyHostMin: gates.onlyHostMin, funMin: gates.funMin, shootMin: gates.shootMin, storiesMin: L.stories_min,
      storyRestDays: L.story_rest_days, coverLimit: gates.coverLimit, raisedBy: gates.notes,
    },
    feedback: {
      killedCount: kills.killed.length,
      onBoardNow: board.ideas.filter((t) => kills.ids.has(t.id)).map((t) => t.id),
      reasonTally: gates.reasonTally,
      recent: [...kills.killed].sort((a, b) => String(b.at || '').localeCompare(String(a.at || ''))).slice(0, 12)
        .map((k) => ({ id: k.id, name: k.name, type: k.type, reason: k.reason, note: k.note, at: k.at })),
    },
    dedup: {
      ids: [...board.ideas, ...archive.archived].map((t) => t.id),
      killedIds: [...kills.ids],
      titles: [...board.ideas, ...archive.archived].flatMap((t) => (t.titles || []).map((x) => x.title)),
      questionsTested: [...board.ideas, ...archive.archived].map((t) => t.aiTest?.question).filter(Boolean),
      storiesResting: [...inUse].map(([key, v]) => ({ key, ...v })),
      storiesBurned: [...burned].map(([key, v]) => ({ key, ...v })),
    },
    recentRejected: rejected.slice(0, 40).map((r) => ({ week: r.week, candidate: r.candidate, type: r.type, gate: r.gate, note: r.note })),
    sources: {
      coaching: { file: E.coachingManifest, present: !!E.coachingManifest && fs.existsSync(E.coachingManifest), private: cfg.privateKinds.has('coaching'), calls: calls.length, tagged: withM(calls).length, moments: count(calls), newest: newest(calls) },
      episodes: { file: E.podcastManifest, present: !!E.podcastManifest && fs.existsSync(E.podcastManifest), episodes: eps.length, tagged: withM(eps).length, moments: count(eps), newest: newest(eps) },
      ownWords: { dir: cfg.ownWordsDir, present: !!cfg.ownWordsDir && fs.existsSync(cfg.ownWordsDir) },
      mostAsked: { file: cfg.mostAskedFile, present: mostAsked.length > 0, questions: mostAsked },
      frameworks: cfg.frameworks,
      timing,
    },
  }, null, 2));
}

const USAGE = `usage: ideas-state.mjs <command> --client <slug> [--dir <state folder>]
  preflight | mine [--q re] [--source coaching|episode] [--fresh] [--sample N] [--titles] [--json]
  story <ref> [--pad 45] [--minutes N]
  aitest --question "<q>" [--beats "a|b|c"] [--samples 1|2] [--strict] [--json]
  check <run.json> | commit <run.json> [--replace] | refresh | mark-failed | reset --yes
  export-bank [--with-meta] | storyboard <id>
  kill <id> --reason ${KILL_REASONS.join('|')} [--note "why"] | unkill <id>...
  script <id> --status writing|ready|failed|clear [--doc-url U] [--file F] [--note "why"]
Every command that changes the board renders the page (ideas.html in the state folder; --out moves it, --no-page skips it).`;

export async function main(argv) {
  if (wantsHelp(argv) || !argv[0]) { console.log(USAGE); return wantsHelp(argv) ? 0 : 1; }
  await init(argv);
  const cmd = argv[0];
  const table = {
    preflight: cmdPreflight, mine: cmdMine, story: cmdStory, aitest: cmdAitest, check: cmdCheck, commit: cmdCommit,
    refresh: cmdRefresh, storyboard: cmdStoryboard, 'mark-failed': cmdMarkFailed, unkill: cmdUnkill, script: cmdScript,
    reset: cmdReset, kill: cmdKill,
    'export-bank': () => { const r = exportBank({ withMeta: has('with-meta') }); if (r.note) warn(r.note); console.log(JSON.stringify(r.result, null, 2)); },
  };
  if (!table[cmd]) { console.error(USAGE); return 1; }
  await table[cmd]();
  return process.exitCode || 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = await main(process.argv.slice(2)); } catch (e) { console.error(`error: ${e.message}`); process.exit(1); }
}
