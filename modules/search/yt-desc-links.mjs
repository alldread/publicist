#!/usr/bin/env node
/**
 * yt-desc-links.mjs: adds one link line near the top of a brand's YouTube descriptions, pointing at the
 * matching article on the brand's site (<site><blog_path>/<slug>) or, when there is no article, at the
 * hub's topic page (search.topic_path, for example /topics/{hub}) or hub article.
 *
 *   node modules/search/yt-desc-links.mjs --client <slug>            DEFAULT. Read only on YouTube. Matches every public
 *                                                                    long video and opens a review page of the changes.
 *   node modules/search/yt-desc-links.mjs --client <slug> --apply [--review <dir>] [--limit N] [--dry-run]
 *                                                                    Writes ONLY the changes approved on that page.
 *   node modules/search/yt-desc-links.mjs --client <slug> --undo     Opens a review page that puts back the old
 *                                                                    descriptions; --apply --review <that dir> writes them.
 * Options: --channel <key> · --include-shorts (Shorts are skipped: their links are not clickable) · --limit N
 *
 * Matching, strongest first (deterministic, no AI):
 *   1. topic map pairs: a question's media.youtube.id links its article when live, else its hub.
 *   2. article title match: the video title says most of what an article title says (IDF weighted overlap
 *      of stemmed words) AND shares a word with the article's excerpt.
 *   3. hub keyword: the video title carries one of a hub's `keywords` (topic map), and none of its `not` words.
 *
 * Quota: listing costs 1 unit per 50 videos, each update 50 (10,000 a day per Google Cloud project).
 * Files: <cache>/<brand>/yt-desc-links/{review/<date>/, applied.jsonl, undone.jsonl}
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cacheDir, loadProject, projectGet, wantsHelp } from '../../lib/env.mjs';
import { makeClock, defaultZone } from '../../lib/clock.mjs';
import { serveHint } from '../funnel/approval.mjs';
import { parsePostMarkdown } from './articles-lib.mjs';
import { channelsFor, ytFor, checkChannel, listUploads, getVideos, isShort, readJsonl, snippetFor, descOk, planChanges, applyApproved, latestDir, opt, parseLimit } from './youtube.mjs';

const LINE_ARTICLE = 'Read the full breakdown:';
const LINE_TOPIC = 'Go deeper on this topic:';
const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The line this script writes, on the brand's own domain (either wording), so a re run replaces instead of stacking. */
export const ourLinePattern = (site) => {
  const host = escRe(String(site || 'example.invalid').replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, ''));
  return new RegExp(`^(Read the full breakdown|Go deeper on this topic): https?:\\/\\/(www\\.)?${host}\\/\\S*\\s*$`);
};

// ---------- text normalizing ----------
const BASE_STOP = `a an the and or but if so of to in on at by for from with into over under about as is are was were be been being
do does did done doing have has had having it its it's this that these those there here then than too very just
i me my we our us you your yours he him his she her they them their what why how when where who whom which whose
can could should would will wont won't shall may might must not no yes all any some more most much many every each
one two three five ten new get gets got getting make makes made making way ways thing things really actually
business businesses company companies podcast episode ep video shorts short
best top secret secrets tip tips truth real need needs want wants know knows use using used vs versus
money million millions billion dollar dollars today now right before after`.split(/\s+/);
let STOP = new Set(BASE_STOP);
/** Add the brand's own words (the author's and brand's names, the show) to the stop list: every title says them. */
export function useStopWords(extra = []) {
  STOP = new Set([...BASE_STOP, ...extra.flatMap((x) => String(x || '').toLowerCase().match(/[a-z0-9]+/g) || [])]);
}
// Words that mean the same thing for matching purposes.
const LEMMA = {
  acquisition: 'acquire', acquisitions: 'acquire', acquiring: 'acquire', acquired: 'acquire', acquires: 'acquire',
  sell: 'sell', selling: 'sell', sold: 'sell', sale: 'sell', seller: 'sell', sellers: 'sell', sells: 'sell',
  buy: 'buy', buying: 'buy', bought: 'buy', buyer: 'buy', buyers: 'buy', buys: 'buy',
  value: 'value', values: 'value', valuation: 'value', valuations: 'value', valuable: 'value', worth: 'value', valued: 'value',
  price: 'price', prices: 'price', pricing: 'price', priced: 'price',
  hire: 'hire', hiring: 'hire', hired: 'hire', hires: 'hire',
  consult: 'consult', consulting: 'consult', consultant: 'consult', consultants: 'consult',
  advisor: 'advise', advisors: 'advise', adviser: 'advise', advisers: 'advise', advice: 'advise', advisory: 'advise',
  delegate: 'delegate', delegating: 'delegate', delegation: 'delegate', delegated: 'delegate',
  negotiate: 'negotiate', negotiating: 'negotiate', negotiation: 'negotiate', negotiations: 'negotiate',
  finance: 'finance', financing: 'finance', financed: 'finance',
  scale: 'scale', scaling: 'scale', scaled: 'scale',
  founder: 'founder', founders: 'founder', owner: 'owner', owners: 'owner',
  margins: 'margin', employees: 'employee', customers: 'customer', deals: 'deal',
};
export function normalize(s) {
  return String(s || '').toLowerCase().replace(/[’‘`]/g, "'").replace(/#\w+/g, ' ').replace(/\bm\s*&\s*a\b/g, ' mna ').replace(/&/g, ' and ')
    .replace(/\ba\.i\.?/g, ' ai ').replace(/'s\b/g, '').replace(/[^a-z0-9$ ]+/g, ' ').replace(/\s+/g, ' ').trim();
}
function stem(w) {
  if (LEMMA[w]) return LEMMA[w];
  if (w.length > 6 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}
export function tokens(s) {
  return [...new Set(normalize(s).split(' ').filter((w) => w && !STOP.has(w) && !/^\$?\d+[a-z]?$/.test(w)).map(stem).filter((w) => !STOP.has(w)))];
}
/** A hub's keyword list (plain words or phrases from the topic map) as patterns on normalize(title). */
export const keywordRegexes = (words = []) => words.filter(Boolean).map((w) => new RegExp(`\\b${normalize(w).split(' ').map(escRe).join('\\s+')}\\w*\\b`));

/**
 * The matcher. articles: [{ slug, title, excerpt, url }], topicMap: the brand's map,
 * hubUrl(hub) -> the hub's page url or null, videos: every video (for the word weights).
 */
export function buildMatcher(articles, topicMap, videos, { hubUrl = () => null } = {}) {
  const liveSlugs = new Set(articles.map((a) => a.slug));
  const hubs = topicMap.hubs || [];
  const pairs = new Map();
  for (const h of hubs) for (const q of h.questions || []) {
    const vid = q.media?.youtube?.id;
    if (!vid) continue;
    const cand = { live: Boolean(q.slug && liveSlugs.has(q.slug)), hub: h, hubQ: Boolean(q.hub), q: q.id, slug: q.slug };
    const rank = (c) => (c.live ? 2 : 0) + (c.hubQ ? 1 : 0), prev = pairs.get(vid);
    if (!prev || rank(cand) > rank(prev)) pairs.set(vid, cand);
  }
  const docs = [...videos.map((v) => tokens(v.snippet.title)), ...articles.map((a) => tokens(a.title))];
  const df = new Map();
  for (const d of docs) for (const t of d) df.set(t, (df.get(t) || 0) + 1);
  const idf = (t) => Math.log((docs.length + 1) / ((df.get(t) || 0) + 1)) + 1;
  const mass = (ts) => ts.reduce((s, t) => s + idf(t), 0);
  const artTok = articles.map((a) => { const t = tokens(a.title); return { a, t, e: tokens(a.excerpt).filter((x) => !t.includes(x)), n: normalize(a.title) }; });
  const keys = hubs.map((h) => ({ h, yes: keywordRegexes(h.keywords), no: keywordRegexes(h.not) }));
  const hubTarget = (h) => {
    const hubQ = (h.questions || []).find((q) => q.hub && q.slug && liveSlugs.has(q.slug));
    const viaPage = hubUrl(h);
    if (viaPage) return { url: viaPage, target: h.name };
    if (hubQ) return { url: articles.find((a) => a.slug === hubQ.slug).url, target: hubQ.slug };
    return null;
  };
  return function match(v) {
    const title = v.snippet.title, p = pairs.get(v.id);
    if (p) {
      if (p.live) return { kind: 'article', tier: 'topic-map', url: articles.find((a) => a.slug === p.slug).url, target: p.slug, why: `topic map question ${p.q}` };
      const t = hubTarget(p.hub);
      if (t) return { kind: 'topic', tier: 'topic-map', ...t, why: `topic map question ${p.q} (article not live yet)` };
    }
    const vt = tokens(title), vn = normalize(title);
    let best = null;
    for (const { a, t, e, n } of artTok) {
      if (n && n === vn) { best = { a, score: 1, shared: t, exact: true }; break; }
      const shared = t.filter((x) => vt.includes(x));
      if (shared.length < 2) continue;
      const s = mass(shared), cover = s / mass(t), focus = s / mass(vt);
      if (focus < 0.35 || (shared.length === 2 ? shared.length < t.length : cover < 0.6)) continue;
      if (!e.some((x) => vt.includes(x))) continue;
      const score = cover * 0.6 + focus * 0.4;
      if (!best || score > best.score) best = { a, score, shared, cover, focus };
    }
    if (best) return { kind: 'article', tier: 'title-match', url: best.a.url, target: best.a.slug, why: best.exact ? 'same title' : `shares ${best.shared.join(', ')} (covers ${Math.round(best.cover * 100)}% of the article title)`, score: Number(best.score.toFixed(3)) };
    const hits = keys.map((k, i) => ({ ...k, i, n: k.yes.filter((re) => re.test(vn)).length })).filter((k) => k.n > 0 && !k.no.some((re) => re.test(vn)));
    for (const k of hits.sort((x, y) => y.n - x.n || x.i - y.i)) {
      const t = hubTarget(k.h);
      if (t) return { kind: 'topic', tier: 'keyword', ...t, why: `${k.n} keyword hit${k.n > 1 ? 's' : ''} for ${k.h.id}` };
    }
    return null;
  };
}

// ---------- description editing ----------
export function stripOurLine(desc, ourLine) {
  const lines = String(desc).replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!ourLine.test(lines[i])) continue;
    if (lines[i + 1] === '' && i > 0 && lines[i - 1] === '') lines.splice(i, 2);
    else if (i === lines.length - 1 && i > 0 && lines[i - 1] === '') lines.splice(i - 1, 2);
    else lines.splice(i, 1);
    i--;
  }
  return lines.join('\n');
}
/** The description with our one line after its opening paragraph (or its first line, when that paragraph runs long). */
export function withLine(desc, m, ourLine) {
  const line = `${m.kind === 'article' ? LINE_ARTICLE : LINE_TOPIC} ${m.url}`;
  const base = stripOurLine(desc || '', ourLine);
  if (!base.trim()) return line;
  const lines = base.split('\n');
  const first = lines.findIndex((l) => l.trim() !== '');
  const blank = lines.findIndex((l, i) => i > first && l.trim() === '');
  if (blank === -1 || blank - first > 3) {
    const rest = lines.slice(first + 1);
    return [...lines.slice(0, first + 1), '', line, ...(rest.some((l) => l.trim()) ? ['', ...rest] : [])].join('\n');
  }
  const after = lines.slice(blank + 1);
  return [...lines.slice(0, blank), '', line, ...(after.some((l) => l.trim()) ? ['', ...after] : [])].join('\n');
}

/** The brand's live articles from search.content_dir, with their public URLs. */
export function readArticles(contentDir, site, blogPath = '/blog') {
  if (!contentDir || !fs.existsSync(contentDir)) return [];
  const base = `${String(site || '').replace(/\/$/, '')}${blogPath.replace(/\/$/, '')}`;
  return fs.readdirSync(contentDir).filter((f) => f.endsWith('.md')).flatMap((f) => {
    try {
      const { frontmatter: fm } = parsePostMarkdown(fs.readFileSync(path.join(contentDir, f), 'utf8'));
      const slug = fm.slug || f.replace(/\.md$/, '');
      return [{ slug, title: fm.title || slug, excerpt: fm.excerpt || '', hub: fm.hub, url: `${base}/${slug}` }];
    } catch { return []; }
  });
}

// ---------- CLI ----------
async function main(argv) {
  const project = await loadProject();
  const OUT = path.join(cacheDir(project.slug), 'yt-desc-links');
  const APPLIED = path.join(OUT, 'applied.jsonl'), UNDONE = path.join(OUT, 'undone.jsonl');
  const site = project.data.site, ourLine = ourLinePattern(site);
  const channels = channelsFor(project), only = opt(argv, 'channel', null), dry = argv.includes('--dry-run');
  if (!Object.keys(channels).length) throw new Error('no YouTube channels in brand.yaml (search.youtube.channels)');
  if (only && !channels[only]) throw new Error(`--channel must be one of ${Object.keys(channels).join(', ')}`);
  const clock = makeClock(defaultZone(project));
  const reviewRoot = path.join(OUT, 'review');
  const keys = Object.keys(channels).filter((k) => !only || k === only);
  const client = project.data.brand_name || project.data.name;

  if (argv.includes('--apply')) {
    const dir = opt(argv, 'review', null) ? path.resolve(opt(argv, 'review')) : latestDir(reviewRoot);
    if (!dir) throw new Error('no review yet: run without --apply first');
    const yts = {};
    for (const k of keys) { yts[k] = await ytFor(channels[k]); await checkChannel(yts[k], channels[k]); }
    const res = await applyApproved({
      dir, journal: APPLIED, undone: UNDONE, dry, limit: parseLimit(opt(argv, 'limit', 'all')), log: console.log,
      getLive: async (r) => (yts[r.channel] ? (await getVideos(yts[r.channel], [r.id])).get(r.id) || null : null),
      write: (r, live, text) => yts[r.channel].videos.update({ part: 'snippet', requestBody: { id: r.id, snippet: snippetFor(live, text) } }),
    });
    console.log(`${dry ? 'would write' : 'written'}: ${res.written.length}, refused: ${res.refused.length}. Undo record: ${APPLIED}`);
    if (res.refused.length) process.exitCode = 1;
    return;
  }

  const rows = [];
  if (argv.includes('--undo')) {
    const undone = new Set(readJsonl(UNDONE).map((u) => `${u.id}|${u.appliedAt}`)), first = new Map();
    for (const a of readJsonl(APPLIED)) if (!undone.has(`${a.id}|${a.at}`) && !first.has(a.id)) first.set(a.id, a);
    for (const k of keys) {
      const batch = [...first.values()].filter((a) => a.channel === k);
      if (!batch.length) continue;
      const yt = await ytFor(channels[k]); await checkChannel(yt, channels[k]);
      const live = await getVideos(yt, batch.map((a) => a.id));
      for (const a of batch) {
        const v = live.get(a.id), cur = v?.snippet.description || '';
        if (!v || !cur.split('\n').some((l) => ourLine.test(l))) continue;
        const back = cur === a.newDescription ? a.oldDescription : stripOurLine(cur, ourLine);
        rows.push({ channel: k, channelName: channels[k].name, id: a.id, title: v.snippet.title, kind: 'undo', oldDescription: cur, newDescription: back, why: cur === a.newDescription ? 'puts back the exact old description' : 'edited since: takes only our link line out' });
      }
    }
  } else {
    const blogPath = projectGet(project, 'search.blog_path', '/blog');
    useStopWords([project.data.name, project.data.brand_name, projectGet(project, 'sources.podcast.name')]);
    const contentDir = projectGet(project, 'search.content_dir') ? path.resolve(project.dir, projectGet(project, 'search.content_dir')) : null;
    const articles = readArticles(contentDir, site, blogPath);
    const mapFile = path.resolve(project.dir, projectGet(project, 'search.topic_map', 'search/topic-map.json'));
    const topicMap = fs.existsSync(mapFile) ? JSON.parse(fs.readFileSync(mapFile, 'utf8')) : { hubs: [] };
    const topicPath = projectGet(project, 'search.topic_path');
    const hubUrl = (h) => (topicPath ? `${String(site).replace(/\/$/, '')}${topicPath.replace('{hub}', h.id)}` : null);
    const all = [];
    for (const k of keys) {
      const yt = await ytFor(channels[k]); await checkChannel(yt, channels[k]);
      const uploads = await listUploads(yt, channels[k].id);
      const vids = await getVideos(yt, uploads.filter((u) => u.privacy === 'public').map((u) => u.id));
      for (const v of vids.values()) if (v.status?.privacyStatus === 'public') all.push({ k, v });
      console.log(`${channels[k].name}: ${uploads.length} uploads, ${vids.size} public`);
    }
    const match = buildMatcher(articles, topicMap, all.map((x) => x.v), { hubUrl });
    const cleaned = new Set(readJsonl(path.join(cacheDir(project.slug), 'yt-desc-answers', 'applied.jsonl')).map((r) => r.id));
    for (const { k, v } of all.sort((a, b) => String(b.v.snippet.publishedAt).localeCompare(String(a.v.snippet.publishedAt)))) {
      if (isShort(v) && !argv.includes('--include-shorts')) continue;
      const old = v.snippet.description || '';
      if (cleaned.has(v.id) || old.startsWith('The short answer: ')) continue; // the cleaner lays out its own videos
      const m = match(v);
      if (!m) continue;
      const next = withLine(old, m, ourLine);
      if (next === old || !descOk(next)) continue;
      rows.push({ channel: k, channelName: channels[k].name, id: v.id, title: v.snippet.title, kind: 'link', oldDescription: old, newDescription: next, why: `${m.kind === 'article' ? 'Links the article' : 'Links the topic'} ${m.target} (${m.tier}: ${m.why})`, summary: m.url });
    }
  }
  const limit = parseLimit(opt(argv, 'limit', 'all'));
  const chosen = rows.slice(0, limit);
  if (!chosen.length) { console.log('nothing to change'); return; }
  if (dry) { for (const r of chosen) console.log(`would propose ${r.id}  ${r.title}: ${r.why}`); console.log(`${chosen.length} change(s); --dry-run wrote nothing`); return; }
  const dir = path.join(reviewRoot, `${clock.ymd()}-${Date.now().toString(36)}`);
  planChanges(dir, { client, dateline: `YouTube links ${clock.ymd()}`, note: `${chosen.length} description change(s). Open each, check the before and after, approve only what may go live. Nothing is written to YouTube until you approve it and the apply step runs.`, rows: chosen });
  console.log(`${chosen.length} change(s) ready for review in ${dir}\nOpen it: ${serveHint(dir)}\nThen: node modules/search/yt-desc-links.mjs --client ${project.slug} --apply --review "${dir}"`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv)) { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(2, 20).map((l) => l.replace(/^ \* ?/, '')).join('\n')); process.exit(0); }
  main(argv).catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
}
