/**
 * articles-lib.mjs: pure parsing, selection, checks and rendering for the articles engine.
 * No filesystem, network, clock or model calls. Tests: node --test modules/search/tests/*.test.mjs
 * URL destinations, slugs, YAML syntax and HTML attributes are identifiers, not article prose.
 *
 * Everything that belongs to one brand (the author's name, the site's paths, the credit line, words a
 * title may never carry, punctuation taste) lives in one SITE object. The engine fills it from brand.yaml
 * with siteFromProject() and useSite(); tests call useSite() with their own values.
 */
import { extractNumbers, houseRules } from '../voice/lib.mjs';

const DEFAULT_SITE = Object.freeze({
  author: 'the author',          // brand.yaml name
  firstName: '',                 // first word of the author's name; the answer block may not name the author
  brandName: '',                 // brand.yaml brand_name
  blogPath: '/blog',             // search.blog_path
  ctaPath: '/contact',           // search.cta_path: every article links here once
  sourceLine: '*Adapted from the author\'s talks and teaching.*', // search.source_line
  sourceField: "the author's talks and teaching",
  topics: {},                    // hub id -> topic label (topic map hubs[].topic)
  allowNames: [],                // names the fact lock never flags (author, brand, show, search.allow_names)
  titleNever: [],                // search.title_never: [{ pattern, except_hubs }] words a title or excerpt may not carry
  bannedPhrases: [],             // brand voice.banned_phrases plus filler words
  noSearchTalk: true,            // search.style.no_search_talk: never talk about SEO or AEO unless that is the subject
  stripDashes: true,             // voice.no_dashes
  unhyphenate: false,            // voice.no_hyphens
  answerFrom: '2000-01-01',      // articles dated on or after this need an answer block
  everyday: [],                  // extra sentence starters that are never names
});
let SITE = { ...DEFAULT_SITE };
/** Set the brand settings every check below reads. Returns the merged settings. */
export function useSite(cfg = {}) {
  SITE = { ...DEFAULT_SITE, ...cfg };
  if (!cfg.firstName) SITE.firstName = String(SITE.author).split(/\s+/)[0] === 'the' ? '' : String(SITE.author).split(/\s+/)[0];
  if (!cfg.sourceLine && cfg.author) SITE.sourceLine = `*Adapted from ${cfg.author}'s talks and teaching.*`;
  if (!cfg.sourceField && cfg.author) SITE.sourceField = `${cfg.author}'s talks and teaching`;
  return SITE;
}
export const site = () => SITE;
/** The SITE settings from a loaded project (lib/env.mjs loadProject) and its topic map. */
export function siteFromProject(project, map = null) {
  const d = project?.data || {}, s = d.search || {}, wm = d.voice?.writing_model || {};
  const author = d.name || 'the author';
  const topics = {};
  for (const h of map?.hubs || []) topics[h.id] = h.topic || h.name || h.id;
  return {
    author, brandName: d.brand_name || '', blogPath: s.blog_path || '/blog', ctaPath: s.cta_path || '/contact',
    ...(s.source_line ? { sourceLine: s.source_line } : {}), topics,
    allowNames: [author, d.brand_name, d.sources?.podcast?.name, ...(s.allow_names || [])].filter(Boolean),
    titleNever: (s.title_never || []).map((t) => (typeof t === 'string' ? { pattern: t, except_hubs: [] } : t)),
    bannedPhrases: [...(d.voice?.banned_phrases || []), ...(s.banned_phrases || [])],
    noSearchTalk: s.style?.no_search_talk !== false,
    stripDashes: (d.voice?.no_dashes ?? wm.strip_dashes) !== false, unhyphenate: (d.voice?.no_hyphens ?? wm.unhyphenate) === true,
    everyday: s.everyday_words || [],
  };
}
const house = (t) => houseRules(t, { stripDashes: SITE.stripDashes, unhyphenate: SITE.unhyphenate });
const escRe = (x) => String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const blogRe = () => escRe(SITE.blogPath.replace(/\/$/, ''));
/** A dash the brand's punctuation settings forbid in prose. */
export function hasBannedDash(text) {
  const t = String(text);
  if (SITE.stripDashes && /[—–]|\s-{1,2}\s/.test(t)) return true;
  if (SITE.unhyphenate && /[\p{L}][\-‐‑][\p{L}]/u.test(t)) return true;
  return false;
}
/** The brand's banned phrases plus filler words, as regexes. */
function bannedRes(subjectIsSearch) {
  return [...(SITE.noSearchTalk && !subjectIsSearch ? [/\bAEO\b/i, /answer engine/i, /AI is the new SEO/i] : []), /\bum\b/i, /\byou know,/i,
    ...SITE.bannedPhrases.filter((x) => typeof x === 'string' && x.trim()).map((x) => new RegExp(`(?<![\\w])${escRe(x.trim())}(?![\\w])`, 'i'))];
}
/** A line that is the article's credit line (the brand's own, or any "*Adapted from ...*" line). */
export const isSourceLine = (line) => String(line).trim() === SITE.sourceLine || /^\*Adapted from [^\n]*\*\s*$/.test(String(line).trim());
export const wordCount = (s) => String(s).trim().split(/\s+/).filter(Boolean).length;
export const slugify = (s) => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const keywords = (s) => String(s || '').replace(/`/g, '').split(/[,;]/).map((s) => s.trim()).filter(Boolean);
export const seconds = (s) => String(s).split(':').reduce((n, x) => n * 60 + Number(x), 0);
export const withoutTimes = (s) => String(s).replace(/`?@?\d{1,3}:\d{2}(?::\d{2})?(?:\.\d+)?(?:[–—-]\d{1,3}:\d{2}(?::\d{2})?(?:\.\d+)?)?`?/g, '').trim();

export function catalogTable(md, idKey) {
  let headers = [];
  const out = [];
  for (const line of md.split('\n')) {
    if (!line.trim().startsWith('|')) continue;
    const cells = line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((x) => x.trim().replace(/`/g, ''));
    if (cells.includes(idKey)) { headers = cells; continue; }
    if (!headers.length || /^[\s:|-]+$/.test(line)) continue;
    const row = Object.fromEntries(headers.map((h, i) => [h, cells[i] || '']));
    if (!row[idKey]) continue;
    out.push(row);
  }
  return out;
}

export function parseCoachingCatalog(md) {
  return catalogTable(md, 'video_id').map((r) => ({ date: r.Date, videoId: r.video_id,
    title: r.Title, keywords: keywords(r.Keywords), restricted: /🔒|restricted/i.test(r.Clip) }));
}

export function catalogDetails(md, idKey = 'recording_id') {
  return md.split(/^### /m).slice(1).flatMap((section) => {
    const head = section.split('\n')[0].match(/^(\d{4}-\d{2}-\d{2})\s*[—–-]\s*(.+)/);
    const id = section.match(new RegExp(`\\*\\*${idKey}:\\*\\*\\s*\x60([^\x60]+)\x60`))?.[1]
      || section.match(/<!--\s*id:([^\s>]+)\s*-->/)?.[1];
    if (!head || !id) return [];
    const moments = [...section.matchAll(/^-\s*`?@(\d{1,3}:\d{2}(?::\d{2})?)[–—-](\d{1,3}:\d{2}(?::\d{2})?)`?\s*[—–]\s*(.+)$/gm)].map((m) => {
      const parts = m[3].split(/\s+[—–]\s+/);
      const pillar = parts.at(-1)?.match(/^\*(.*)\*$/)?.[1] || '';
      if (pillar) parts.pop();
      return { start: m[1], end: m[2], moment: parts.shift() || '', why: parts.join(', '), pillar };
    });
    return [{ recordingId: id, date: head[1], title: head[2], topic: section.match(/^\*\*Topic:\*\*\s*(.+)$/m)?.[1] || '',
      keywords: keywords(section.match(/^\*\*Keywords:\*\*\s*(.+)$/m)?.[1]), moments }];
  });
}

export function parseEpisodeCatalog(md) {
  return { index: catalogTable(md.split(/^## Episode details/m)[0], 'recording_id').map((r) => ({
    recordingId: r.recording_id, date: r.Recorded || r.Date, title: r['Title / guest'] || r.Title, keywords: keywords(r.Keywords),
  })), details: catalogDetails(md) };
}

export function vttCues(text) {
  return text.replace(/\r/g, '').split(/\n\s*\n/).flatMap((block) => {
    if (/^(NOTE|STYLE|REGION)\b/.test(block.trim())) return [];
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) return [];
    const [start, end] = lines[i].split('-->').map((s) => seconds(s.trim().split(/\s+/)[0]));
    const body = lines.slice(i + 1).join(' ').replace(/<[^>]*>/g, '').replace(/\[[^\]]*\]/g, '')
      .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
    return body ? [{ start, end, text: body }] : [];
  });
}

export function parseVtt(text) {
  const kept = [];
  for (const c of vttCues(text)) {
    // Some captions repeat the previous line in the next cue.
    if (kept.at(-1) !== c.text) kept.push(c.text);
  }
  return kept.join(' ');
}

const STOP = new Set('a an and are as at be by for from how i in is it of on or that the this to what when which with you your'.split(' '));
export function stems(s) {
  return new Set((Array.isArray(s) ? s.join(' ') : String(s || '')).toLowerCase().match(/[a-z0-9]+/g)?.filter((w) => !STOP.has(w)).map((w) => {
    if (w.length > 5 && /ing$/.test(w)) return w.slice(0, -3).replace(/(.)\1$/, '$1').replace(/e$/, '');
    if (w.length > 4 && /ied$/.test(w)) return w.slice(0, -3) + 'y';
    if (w.length > 4 && /ed$/.test(w)) return w.slice(0, -2).replace(/(.)\1$/, '$1').replace(/e$/, '');
    if (w.length > 4 && /ies$/.test(w)) return w.slice(0, -3) + 'y';
    if (w.length > 3 && /s$/.test(w) && !/ss$/.test(w)) w = w.slice(0, -1);
    return w.length > 4 ? w.replace(/e$/, '') : w;
  }) || []);
}
export function scoreSource(keys, hints) {
  const a = stems(keys), b = stems(hints);
  return [...a].filter((w) => b.has(w)).length;
}
export function pickSources(question, coaching, episodes, max = 10) {
  const rows = [...coaching.filter((r) => !r.restricted).map((r) => ({ ...r, kind: 'coaching' })),
    ...(Array.isArray(episodes) ? episodes : episodes.details).map((r) => ({ ...r, kind: 'episode' }))];
  return rows.map((r, order) => ({ ...r, score: scoreSource(r.keywords, [...(question.sources || []), ...(question.phrases || [])]), order }))
    .filter((r) => r.score > 0).sort((a, b) => b.score - a.score || a.order - b.order).slice(0, max).map(({ order, ...r }) => r);
}

// How much a question is worth writing next: the monthly US searches of its phrases, discounted by how hard
// they are to rank for. volumes = { "<phrase lowercased>": { v, kd } } from articles-volumes.mjs. An unknown
// difficulty counts as 20 (middling). Write what people actually search for first.
export function questionWorth(q, volumes = {}) {
  return (q.phrases || []).reduce((sum, p) => {
    const row = volumes[String(p).toLowerCase()];
    return row && row.v > 0 ? sum + row.v / (1 + (row.kd ?? 20) / 20) : sum;
  }, 0);
}

// ------------------------------------------------------------------ what the AI assistants quoted
// The AEO module writes the ai-quoted store: the tracked prompts and, per assistant, whether its answer named
// the brand. A topic map question whose words match a tracked prompt where an assistant did NOT name the brand
// gets a modest lift in the pick order: at most AI_QUOTED_BOOST on top of its search worth, scaled by the share
// of assistants that left the brand out. Hubs still come first.
export const AI_QUOTED_BOOST = 0.3;
export const AI_QUOTED_OVERLAP = 0.6;
/** Tracked prompts where at least one assistant did not name the brand: [{ prompt, share }], share = assistants that left him out / assistants tracked. */
export function aiQuotedGaps(aiQuoted) {
  return (Array.isArray(aiQuoted?.questions) ? aiQuoted.questions : []).flatMap((x) => {
    if (!x || typeof x.prompt !== 'string' || !x.prompt.trim()) return [];
    const engines = Object.values(x.engines && typeof x.engines === 'object' ? x.engines : {}).filter((e) => e && typeof e.named === 'boolean');
    const missing = engines.filter((e) => !e.named).length;
    return missing ? [{ prompt: x.prompt.trim(), share: missing / engines.length }] : [];
  });
}
/**
 * The word overlap match: the question (its text and search phrases) and the prompt share at least two
 * meaningful words (stems, stop words dropped) and at least AI_QUOTED_OVERLAP (60%) of the prompt's meaningful
 * words, so two generic words such as "buy a business" never match on their own.
 * Returns the best { prompt, shared, overlap, share, boost } or null.
 */
export function aiQuotedMatch(q, aiQuoted) {
  const mine = stems([q?.q || '', ...(q?.phrases || [])]);
  let best = null;
  for (const g of aiQuotedGaps(aiQuoted)) {
    const theirs = stems(g.prompt), shared = [...theirs].filter((w) => mine.has(w)).length, overlap = theirs.size ? shared / theirs.size : 0;
    if (shared < 2 || overlap < AI_QUOTED_OVERLAP) continue;
    if (!best || overlap > best.overlap || (overlap === best.overlap && g.share > best.share)) best = { prompt: g.prompt, shared, overlap, share: g.share, boost: 1 + AI_QUOTED_BOOST * g.share };
  }
  return best;
}

export function pickNext(map, n, { existingSlugs = [], volumes = {}, aiQuoted = null, balance = false } = {}) {
  const existing = existingSlugs instanceof Map ? [...existingSlugs.values()] : Array.isArray(existingSlugs) ? existingSlugs : Object.values(existingSlugs);
  const titles = existing.map((p) => (typeof p === 'string' ? p.replace(/-/g, ' ') : p.title || '').toLowerCase());
  const eligible = (q) => q.status === 'idea' && !(q.phrases?.length && titles.some((t) => q.phrases.every((p) => t.includes(p.toLowerCase()))));
  const qs = map.hubs.map((h) => h.questions.filter(eligible).map((q) => ({ ...q, hubId: h.id })));
  // hub pages first: they are the pillars every question page links up to
  const out = qs.flatMap((rows) => rows.filter((q) => q.hub === true));
  const rest = qs.map((rows) => rows.filter((q) => q.hub !== true));
  const rotation = [];
  for (let i = 0; rest.some((r) => r[i]); i++) for (const row of rest) if (row[i]) rotation.push(row[i]);
  // then the questions people search most (and can be won), highest worth first; questions with no volume
  // data keep the old hub round robin order after them. Stable, so the same map always picks the same way.
  // aiQuoted (optional): a question matching a tracked prompt where an assistant did not name the brand has its
  // worth lifted by up to AI_QUOTED_BOOST; among questions with no volume data the matched ones go first.
  const scored = rotation.map((q, i) => {
    const gap = aiQuoted ? aiQuotedMatch(q, aiQuoted) : null;
    return { q: gap ? { ...q, aiGap: gap.prompt } : q, i, w: questionWorth(q, volumes) * (gap ? gap.boost : 1), gap: gap ? 1 : 0 };
  });
  scored.sort((a, b) => (b.w > 0) - (a.w > 0) || b.w - a.w || b.gap - a.gap || a.i - b.i);
  if (!balance) { out.push(...scored.map((s) => s.q)); return out.slice(0, Math.max(0, n)); }
  // balance (search.balance_topics in brand.yaml): so the author is never pigeonholed in one topic, a topic's
  // worth is divided by 1 + the articles it already has (live plus picked this run), so thin topics come up and
  // no topic takes over; a big search phrase in a full topic can still win.
  const have = {};
  for (const p of existing) if (p && typeof p === 'object' && p.hub) have[p.hub] = (have[p.hub] || 0) + 1;
  for (const q of out) have[q.hubId] = (have[q.hubId] || 0) + 1;
  const pool = scored.map((x, rank) => ({ ...x, rank })); // rank keeps worth, the AI gap lift and the old order
  while (pool.length && out.length < n) {
    const key = (s) => ({ e: s.w / (1 + (have[s.q.hubId] || 0)), c: have[s.q.hubId] || 0, i: s.rank });
    // better: has search worth, then higher balanced worth, then the thinner topic, then the unbalanced rank
    const better = (a, b) => (a.e > 0) !== (b.e > 0) ? a.e > 0 : a.e !== b.e ? a.e > b.e : a.c !== b.c ? a.c < b.c : a.i < b.i;
    let best = 0;
    for (let k = 1; k < pool.length; k++) if (better(key(pool[k]), key(pool[best]))) best = k;
    const [s] = pool.splice(best, 1);
    out.push(s.q); have[s.q.hubId] = (have[s.q.hubId] || 0) + 1;
  }
  return out.slice(0, Math.max(0, n));
}
export function overlapScore(a, b) {
  const words = (s) => new Set(String(s).toLowerCase().match(/[a-z0-9]+/g) || []);
  const x = words(a), y = words(b), union = new Set([...x, ...y]);
  return union.size ? [...x].filter((w) => y.has(w)).length / union.size : 0;
}

// Keep link destinations opaque to punctuation and number checks.
// Tables (2026-11-18): a GitHub style table row starts with "|"; its rule row ("|---|---:|") is markup, not prose.
// Each cell reads as its own line, so the fact lock sees every number in every cell and never joins two cells
// into one name or one amount.
export const isTableRow = (line) => /^\s*\|/.test(line);
export const isTableRule = (line) => /^\s*\|?(?:\s*:?-+:?\s*\|)+(?:\s*:?-+:?\s*)?$/.test(line);
export function visibleText(s) {
  const text = String(s || '');
  const flat = text.includes('|') ? text.split('\n').map((l) => (isTableRule(l) ? '' : isTableRow(l) ? l.replace(/\\\|/g, ' ').replace(/\|/g, '\n') : l)).join('\n') : text;
  return flat.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/https?:\/\/[^\s<>]+/g, '')
    .replace(/<[^>]*>/g, '').replace(/^\s*(?:[-*+] |\d+[.)] )/gm, '').replace(/[*_`#]/g, '');
}
export function proseRules(s) {
  const links = [];
  const protectedText = String(s).replace(/\]\(([^)]+)\)/g, (m) => { links.push(m); return `\u0000${links.length - 1}\u0000`; });
  return protectedText.split('\n').map((l) => (isTableRule(l) ? l.trim() : house(l.replace(/^\s*- /, '* ')))).join('\n')
    .replace(/\u0000(\d+)\u0000/g, (_, i) => links[Number(i)]);
}
const tableCells = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim());
/** Every table in a body: runs of consecutive lines that start with "|". [{ lines, cells: [[...]], rule: boolean }] */
export function tableBlocks(body) {
  const out = []; let cur = null;
  for (const line of String(body).split('\n')) {
    if (isTableRow(line)) { if (!cur) out.push(cur = { lines: [] }); cur.lines.push(line); } else cur = null;
  }
  return out.map((t) => ({ lines: t.lines, rule: t.lines.length > 1 && isTableRule(t.lines[1]), cells: t.lines.filter((l, i) => !(i === 1 && isTableRule(l))).map(tableCells) }));
}
/** A table as the engine compares it before and after the voice, polish and repair passes: cell text only. */
export const tableShape = (body) => tableBlocks(body).flatMap((t) => t.cells.map((row) => `|${row.join('|')}|`));
/**
 * At most one table, and only a real comparison: a header, a rule row, at least two data rows, the same number
 * of cells in every row (two to five), no empty or dash only cell (a padded row), and a number in at least two
 * data rows. The numbers themselves are the fact lock's job (visibleText reads every cell).
 */
export function tableProblems(body) {
  const tables = tableBlocks(body), problems = [];
  if (tables.length > 1) problems.push(`Table: ${tables.length} tables; an article may carry one`);
  for (const t of tables.slice(0, 1)) {
    const [head, ...rows] = t.cells, width = head.length;
    if (!t.rule) { problems.push('Table: no rule row under the header'); continue; }
    if (width < 2 || width > 5) problems.push(`Table: ${width} columns; expected 2 to 5`);
    if (rows.length < 2) problems.push('Table: needs at least two data rows');
    if (rows.some((r) => r.length !== width)) problems.push('Table: rows have different numbers of cells');
    if (t.cells.some((r) => r.some((c) => !c || /^[-‐‑–—.?]+$|^(?:n\/?a|tbd|none|unknown|varies)$/i.test(c)))) problems.push('Table: empty or placeholder cell (a padded row)');
    if (rows.filter((r) => extractNumbers(r.join('\n')).length).length < 2) problems.push('Table: fewer than two rows carry a number, so nothing compares across rows');
  }
  return problems;
}

// ------------------------------------------------------------------ the answer block
// Frontmatter `answer`: plain text, 40 to 60 words, a complete stand alone answer in the author's first person.
// The site shows it under the title. Required on every article dated SITE.answerFrom or later; checked whenever
// present. Every message starts with "Answer block" so the engine can tell these problems from the others.
export const isAnswerProblem = (p) => /^Answer block/.test(String(p));
const sameNumber = (x, n) => Math.abs(x.value - n.value) < 1e-9 && (x.kind === n.kind || ['money', 'num'].includes(x.kind) && ['money', 'num'].includes(n.kind));
const plainWords = (s) => visibleText(s).toLowerCase().replace(/[‘’]/g, "'").match(/[a-z0-9$%']+/g) || [];
export function answerProblems({ answer, body = '' }) {
  const a = String(answer ?? '').trim(), out = [];
  if (!a) return ['Answer block missing'];
  const n = wordCount(a);
  if (n < 40 || n > 60) out.push(`Answer block has ${n} words; expected 40 to 60`);
  if (/https?:\/\/|\bwww\.|\]\(/i.test(a) || a.includes(`${SITE.blogPath.replace(/\/$/, '')}/`) || a.includes(SITE.ctaPath)) out.push('Answer block carries a link; it must be plain text');
  if (/[*_`#|<>[\]]|\n/.test(a)) out.push('Answer block carries markdown; it must be plain text in one paragraph');
  if (SITE.firstName && new RegExp(`\\b${escRe(SITE.firstName)}\\b`).test(a)) out.push(`Answer block names ${SITE.firstName}; it must be first person`);
  const bodyNumbers = extractNumbers(visibleText(body));
  for (const x of extractNumbers(a)) if (!bodyNumbers.some((b) => sameNumber(b, x))) out.push(`Answer block number ${x.raw} is not in the article body`);
  // the site prints the answer right above the body, so the opening may not say it again word for word
  const opening = plainWords(body).slice(0, 150).join(' '), words = plainWords(a);
  for (let i = 0; i + 12 <= words.length; i++) if (opening.includes(words.slice(i, i + 12).join(' '))) { out.push('Answer block repeats the opening of the body word for word'); break; }
  return [...new Set(out)];
}
/** Put a new answer into a built post: replace its `answer:` line, or add one after the excerpt. */
export function setAnswer(markdown, answer) {
  const line = `answer: ${JSON.stringify(answer)}`, text = String(markdown), end = text.indexOf('\n---\n', 4);
  if (!text.startsWith('---\n') || end < 0) throw new Error('Draft has no frontmatter');
  const head = text.slice(0, end).split('\n'), at = head.findIndex((l) => /^answer:/.test(l)), after = head.findIndex((l) => /^excerpt:/.test(l));
  if (at >= 0) head[at] = line; else head.splice(after >= 0 ? after + 1 : head.length, 0, line);
  return head.join('\n') + text.slice(end);
}

/**
 * SEO and AEO are the brand's own strategy for getting found, so a piece never brings them up on its own
 * (search.style.no_search_talk, on by default). A piece whose own subject is search (its title, question or
 * episode says so) may name them like any other topic.
 */
export const searchIsTheSubject = (...texts) => texts.some((t) => /\b(?:SEO|AEO|GEO)\b|search engines?|answer engines?|organic search|AI search/i.test(String(t || '')));

// primaryPhrase (optional): the question's main search phrase; when given, it must sit in the title, slug,
// first 120 words, an H2 and the excerpt (keywordPlacement below, 2026-11-17).
export function checkArticle({ frontmatter: f = {}, body = '', existingPosts = [], hubSlugs = [], primaryPhrase: phrase = '' }) {
  const problems = [];
  const faq = Array.isArray(f.faq) ? f.faq : [];
  if (typeof f.title !== 'string' || !f.title.trim() || f.title.length > 60) problems.push('Title must contain 1 to 60 characters');
  if (typeof f.excerpt !== 'string' || f.excerpt.length < 110 || f.excerpt.length > 158) problems.push('Excerpt must contain 110 to 158 characters');
  if (faq.length < 4 || faq.length > 6 || faq.some((x) => !x || typeof x.q !== 'string' || !x.q.trim() || typeof x.a !== 'string' || !x.a.trim())) problems.push('FAQ needs 4 to 6 complete questions and answers');
  if (f.slug !== undefined && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(f.slug)) problems.push('Invalid post slug');
  const count = wordCount(visibleText(body));
  if (count < 900 || count > 2200) problems.push(`Body has ${count} words; expected 900 to 2200`);
  let level = 1;
  const heads = [...body.matchAll(/^(#{1,6})\s+(.+)$/gm)];
  if (!heads.length) problems.push('Body needs H2 headings');
  for (const h of heads) {
    const next = h[1].length;
    if (next < 2 || next > level + 1) problems.push(`Heading level skip or H1: ${h[2]}`);
    level = next;
  }
  if (f.answer !== undefined || (/^\d{4}-\d{2}-\d{2}/.test(String(f.date || '')) && String(f.date) >= SITE.answerFrom)) problems.push(...answerProblems({ answer: f.answer, body }));
  problems.push(...tableProblems(body));
  const prose = visibleText([f.title, f.excerpt, typeof f.answer === 'string' ? f.answer : '', ...faq.flatMap((x) => [x?.q, x?.a]), body].join('\n'));
  if (hasBannedDash(prose) || (SITE.stripDashes && /[—–]/.test(body))) problems.push('Dash in article prose');
  // houseRules also catches separated dash punctuation; whitespace changes alone are irrelevant.
  if (house(prose).replace(/\s+/g, ' ') !== prose.trim().replace(/\s+/g, ' ') && !problems.includes('Dash in article prose') && /[—–-]/.test(prose)) problems.push('House rules punctuation');
  for (const re of bannedRes(searchIsTheSubject(f.title, phrase))) if (re.test(prose)) problems.push(`Banned phrase: ${prose.match(re)[0]}`);
  for (const t of SITE.titleNever) {
    if ((t.except_hubs || []).includes(f.hub)) continue;
    if (new RegExp(t.pattern, 'i').test(`${f.title} ${f.excerpt}`)) problems.push(`Title rule (${t.pattern}): title or excerpt`);
  }
  const links = [...body.matchAll(/\[[^\]]*\]\(([^\s)]+)(?:\s+"[^"]*")?\)/g)].map((m) => m[1]);
  if (!links.some((u) => new RegExp(`^${escRe(SITE.ctaPath)}(?:[?#]|$)`).test(u))) problems.push(`Missing call to action link to ${SITE.ctaPath}`);
  const blog = SITE.blogPath.replace(/\/$/, '');
  if (!links.some((u) => new RegExp(`^${blogRe()}/[^/?#]+`).test(u) && u.split(/[?#]/)[0] !== `${blog}/${f.slug}` || hubSlugs.some((s) => u === `${blog}/${s}` && s !== f.slug))) problems.push('Missing link to another blog post or hub');
  const lastLine = String(body).trim().split('\n').at(-1) || '';
  if (!isSourceLine(lastLine)) problems.push('Missing final source line');
  for (const p of existingPosts) if (overlapScore(`${f.title} ${f.excerpt}`, `${p.title} ${p.excerpt}`) >= 0.5) problems.push(`Overlap with existing post: ${p.slug || p.title}`);
  problems.push(...keywordPlacement({ frontmatter: f, body }, phrase));
  return { ok: problems.length === 0, problems };
}

/** Ordinary sentence starters: a capitalized pair that begins with one of these is sentence case, not a name. */
export const EVERYDAY = new Set(['And', 'But', 'So', 'Or', 'The', 'This', 'That', 'These', 'Those', 'If', 'When', 'Then', 'Here', 'There', 'It', 'Its', 'You', 'Your', 'We', 'Our', 'They', 'Their', 'Most', 'Many', 'Some', 'Every', 'Each', 'Treat', 'Use', 'Keep', 'Start', 'Pick', 'Make', 'Build', 'Get', 'Run', 'Ask', 'Think', 'Look', 'Let', 'Take', 'Put', 'Say', 'Do', 'Why', 'What', 'How', 'Who', 'Where', 'Which', 'In', 'On', 'At', 'For', 'With', 'From', 'By', 'To', 'Of', 'As', 'Is', 'Are', 'Was', 'Were', 'Not', 'No', 'Yes', 'Now', 'Today', 'First', 'Second', 'Third', 'Next', 'Last', 'Before', 'After', 'Because', 'Once', 'While', 'Until', 'Even', 'Just', 'Only', 'Also', 'Instead', 'Rather', 'Buyers', 'Sellers', 'Owners', 'Founders', 'Private', 'Revenue', 'Cash', 'Equity', 'Deal', 'Deals', 'Business', 'Consulting', 'Selling', 'Growth', 'Here', 'Two', 'Three', 'Four', 'Five', 'One', 'Ten']);
const isEveryday = (w) => EVERYDAY.has(w) || SITE.everyday.includes(w);
export const isEverydayName = (name) => isEveryday(String(name).replace(/^name\s+/, '').split(/\s+/)[0]);

/**
 * Which brief sources did the finished article actually draw from? Counts shared five word runs between
 * the article and each "## Source:" section. The credit line may only name an episode that is among the
 * real contributors (at least 30% of the strongest source's share).
 */
export function sourceContribution(article, briefText) {
  const norm = (t) => String(t).toLowerCase().replace(/[^a-z0-9$%' ]+/g, ' ').replace(/\s+/g, ' ').trim().split(' ');
  const shingles = (words) => { const out = new Set(); for (let i = 0; i + 5 <= words.length; i++) out.add(words.slice(i, i + 5).join(' ')); return out; };
  const art = shingles(norm(article));
  const sections = String(briefText).split(/^## Source: /m).slice(1).map((sec) => {
    const heading = sec.split('\n')[0].trim();
    const words = norm(sec.replace(/^[^\n]*\n/, ''));
    let hits = 0; for (const sh of shingles(words)) if (art.has(sh)) hits++;
    return { heading, hits };
  });
  const max = Math.max(1, ...sections.map((x) => x.hits));
  return sections.map((x) => ({ ...x, share: x.hits / max })).sort((a, b) => b.hits - a.hits);
}

export function factLockReport(briefText, articleText) {
  // Rules, source dates, ids and link URLs cannot authorize an invented numerical claim.
  const brief = visibleText(String(briefText).split(/^## Rules\s*$/m)[0].replace(/^## Source:.*$/gm, ''));
  const article = visibleText(articleText);
  const nums = extractNumbers(brief), missing = [];
  for (const n of extractNumbers(article)) if (!nums.some((x) => Math.abs(x.value - n.value) < 1e-9 && (x.kind === n.kind || ['money', 'num'].includes(x.kind) && ['money', 'num'].includes(n.kind)))) missing.push(`number ${n.raw}`);
  const allow = ['Google', ...SITE.allowNames].map((x) => String(x).toLowerCase());
  // a sentence that starts with an ordinary word followed by a capitalized one ("And Attribution", "Treat AI")
  // is sentence case, not a name; real names start with a word that is not in everyday use
  const names = (article.match(/\b[A-Z][a-zA-Z’']+(?:[ \t]+[A-Z][a-zA-Z’']+)+\b/g) || []).filter((n) => !isEveryday(n.split(/\s+/)[0]));
  for (const name of names) if (!brief.toLowerCase().includes(name.toLowerCase()) && !allow.includes(name.toLowerCase())) missing.push(`name ${name}`);
  return { ok: missing.length === 0, missing: [...new Set(missing)] };
}

/**
 * Quotation marks are a claim that the words are verbatim. A span of four or more words inside quotes that
 * does not appear word for word in the brief (catalog summaries are paraphrases) loses its quote marks and
 * stays as plain prose. Short quoted terms ("value killers") are left alone.
 */
export function stripUnverifiedQuotes(article, briefText) {
  const norm = (t) => String(t).toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^a-z0-9'$%]+/g, ' ').trim();
  const brief = norm(briefText);
  let removed = 0;
  const out = String(article).replace(/[\u201c"]([^\u201c\u201d"\n]{8,400})[\u201d"]/g, (m, inner) => {
    if (inner.trim().split(/\s+/).length < 4) return m;
    if (brief.includes(norm(inner))) return m;
    removed++; return inner;
  });
  return { text: out, removed };
}

// The credit line is general on purpose: naming one matched video or episode got most drafts rejected,
// because an article really draws on several sources and the named one was often not among them.
export function sourceLine(_media = {}) { return SITE.sourceLine; }
export function buildPostMarkdown({ question, hub, title, excerpt, answer, faq, body, media = {}, date }) {
  const hubId = typeof hub === 'string' ? hub : hub.id;
  const topic = SITE.topics[hubId] || (typeof hub === 'object' && (hub.topic || hub.name));
  if (!topic) throw new Error(`Unknown hub ${hubId}`);
  const fields = { title: proseRules(title), slug: question.slug || slugify(title), date,
    excerpt: proseRules(excerpt), ...(typeof answer === 'string' && answer.trim() ? { answer: proseRules(answer.replace(/\s+/g, ' ').trim()) } : {}),
    ...(media.heroImage ? { heroImage: media.heroImage } : {}),
    source: SITE.sourceField, author: SITE.author, topic, hub: hubId };
  const lines = Object.entries(fields).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${JSON.stringify(v)}`);
  lines.push('faq:');
  for (const f of faq) lines.push(`  - q: ${JSON.stringify(proseRules(f.q))}`, `    a: ${JSON.stringify(proseRules(f.a))}`);
  const cleanBody = proseRules(String(body).trimEnd().replace(/\n*\*Adapted from [^\n]*\*$/, '').split('\n').filter((l, i, all) => !(i === all.length - 1 && isSourceLine(l))).join('\n'));
  return `---\n${lines.join('\n')}\n---\n\n${cleanBody}\n\n${sourceLine(media)}\n`;
}

// This reader deliberately supports the site's scalar fields and FAQ YAML subset only.
// Unsupported input is rejected, not silently interpreted as a different post.
export function parsePostMarkdown(md) {
  const m = md.replace(/\r/g, '').match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) throw new Error('Missing post frontmatter');
  const scalar = (v) => {
    v = v.trim();
    if (v.startsWith('"')) return JSON.parse(v);
    if (v.startsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
    if (v === '[]') return [];
    return v.replace(/\s+#.*$/, '');
  };
  const f = {}, lines = m[1].split('\n');
  let current = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const field = line.match(/^(\w+):\s*(.*)$/);
    const faq = line.match(/^\s+(?:-\s+)?([qa]):\s*(.*)$/);
    if (!field && !faq) throw new Error(`Unsupported frontmatter at line ${i + 1}`);
    const [, key, raw] = field || faq;
    if (field && key === 'faq') { f.faq = raw.trim() ? scalar(raw) : []; continue; }
    let val = raw;
    if (/^[>|][+-]?$/.test(raw.trim()) || (!raw.trim() && /^\s+\S/.test(lines[i + 1] || ''))) {
      const chunks = [], indent = line.search(/\S/);
      while (i + 1 < lines.length && lines[i + 1].search(/\S/) > indent && !/^\s*(?:- )?[qa]:/.test(lines[i + 1])) chunks.push(lines[++i].trim());
      val = chunks.join(raw.startsWith('|') ? '\n' : ' ');
    } else val = scalar(raw);
    if (field) f[key] = val;
    else {
      if (!Array.isArray(f.faq)) throw new Error('FAQ is not an array');
      if (/^\s+-/.test(line)) { current = {}; f.faq.push(current); }
      if (!current) throw new Error('FAQ answer without question');
      current[key] = val;
    }
  }
  return { frontmatter: f, body: m[2].trim() };
}

export const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function safeUrl(s) {
  const url = String(s || '');
  return /^(?:https?:\/\/|\/(?!\/)|data:image\/png;base64,)/i.test(url) && !/[\s<>"'()]/.test(url) ? url : '#';
}
export function markdownHtml(md) {
  const inline = (s) => {
    const links = [];
    let text = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, url) => { links.push(`<a href="${escapeHtml(safeUrl(url))}">${escapeHtml(label)}</a>`); return `\u0000${links.length - 1}\u0000`; });
    return escapeHtml(text).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/\u0000(\d+)\u0000/g, (_, n) => links[Number(n)]);
  };
  const out = [], para = [];
  let list = '';
  const flush = () => { if (para.length) out.push(`<p>${inline(para.splice(0).join(' '))}</p>`); };
  const close = () => { if (list === 'table') out.push('</table>'); else if (list) out.push(`</${list}>`); list = ''; };
  for (const line of md.split('\n')) {
    const h = line.match(/^(#{1,6})\s+(.+)$/), li = line.match(/^\s*([-*+]|\d+[.)])\s+(.+)$/);
    if (isTableRow(line)) {
      flush(); if (list !== 'table') { close(); list = 'table'; out.push('<table>'); }
      if (!isTableRule(line)) out.push(`<tr>${tableCells(line).map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`);
    } else if (h) { flush(); close(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); }
    else if (li) { flush(); const tag = /^\d/.test(li[1]) ? 'ol' : 'ul'; if (tag !== list) { close(); list = tag; out.push(`<${tag}>`); } out.push(`<li>${inline(li[2])}</li>`); }
    else if (!line.trim()) { flush(); close(); }
    else { close(); para.push(line.trim()); }
  }
  flush(); close(); return out.join('\n');
}
export function readingPageHtml({ date, articles }) {
  const content = articles.map((a) => `<article><h2>${escapeHtml(proseRules(a.title))}</h2><p>${escapeHtml(proseRules(a.excerpt))}</p>
<aside><strong>Article checks: ${a.checks?.ok ? 'passed' : 'needs review'}. Fact lock: ${a.factLock?.ok ? 'passed' : 'needs review'}.</strong>
${[...(a.checks?.problems || []), ...(a.factLock?.missing || [])].map((p) => `<p>${escapeHtml(proseRules(p))}</p>`).join('')}${readingNotes(a)}</aside>
${markdownHtml(proseRules(a.body))}
${[a.media?.episode, a.media?.youtube].filter((m) => m?.url).map((m) => `<p><a href="${escapeHtml(safeUrl(m.url))}">${escapeHtml(proseRules(m.title || 'Source'))}</a>${m.fallback ? ' (Apple Podcasts show link)' : ''}</p>`).join('')}
${(a.screenshots || []).map((s) => `<details><summary>Preview ${escapeHtml(s.width || '')}</summary><img alt="Article preview" src="${escapeHtml(safeUrl(s.url))}"></details>`).join('')}
</article>`).join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Articles ready to read</title>
<style>:root{color-scheme:light dark;font-family:system-ui,sans-serif;line-height:1.65}body{max-width:780px;margin:auto;padding:20px;background:#fafafa;color:#202020}article{margin:32px 0 64px}h1,h2,h3{line-height:1.2}a{color:#175c9e;overflow-wrap:anywhere}aside,.reply{padding:16px;background:#e8eff4;border-radius:12px}img{width:100%;height:auto}p,li{overflow-wrap:anywhere}@media(prefers-color-scheme:dark){body{background:#17191c;color:#eee}aside,.reply{background:#28313b}a{color:#9bcfff}}</style></head>
<body><h1>Articles ready to read</h1><p>${escapeHtml(String(date).replace(/-/g, '/'))}</p>${content}</body></html>`;
}

export function matchingStretches(text, hints, limit = 1500) {
  const paragraphs = text.includes('\n\n') ? text.split(/\n\s*\n/) : (text.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) || [text]);
  const chosen = new Set();
  paragraphs.forEach((p, i) => { if (scoreSource(p, hints)) for (let j = Math.max(0, i - 2); j <= Math.min(paragraphs.length - 1, i + 2); j++) chosen.add(j); });
  const out = []; let count = 0;
  for (const i of [...chosen].sort((a, b) => a - b)) { const p = paragraphs[i].trim(); if (count + wordCount(p) > limit) break; out.push(p); count += wordCount(p); }
  return out.join('\n\n');
}

export function coachingTeaching(vtt, moments, hints) {
  const cues = vttCues(vtt);
  // Never join the end of one teaching window to the beginning of a different window.
  const sentences = moments.flatMap((m) => cues.filter((c) => c.start >= seconds(m.start) && c.end <= seconds(m.end))
    .map((c) => c.text).join(' ').match(/[^.!?]+[.!?]+(?:\s|$)/g) || []);
  const safe = sentences.filter((sentence) => {
    const s = sentence.trim();
    // Unlabelled private calls are not a safe source of anecdotes or case math.
    if (!/^(?:And |So |But |Now |If |When |You |The |That |This |It |A |An |For |To |What |I recommend )/.test(s)) return false;
    if (/[?@$]|\d|\b(?:I|I'm|I've|I'll|I'd|me|my|we|we're|we've|our|us|they|they're|they've|them|their|he|him|his|she|her|client\w*|member\w*|wife|husband|daughter|son|health|lawsuit|bankrupt|divorce|coached|uploaded|portal)\b/i.test(s)) return false;
    if (/\b(?:was|were|had|went|came|ago|yesterday|last week|last month|last year)\b/i.test(s)) return false;
    // Sentence fragments at a window boundary and quoted member requests are not teaching.
    if (/["“”]|\.{2,}/.test(s)) return false;
    const remaining = s.replace(/^(?:[A-Z][a-z]*|I)\b/, '').replace(/\b(?:I|I'm|I've|I'll|I'd|CEO|COO|EBITDA|SBA|AI)\b/g, '');
    if (/\b[A-Z][a-z]+\b/.test(remaining)) return false;
    return wordCount(s) >= 10;
  });
  return matchingStretches(safe.join('\n\n'), hints, 1500);
}

export function coachingSummaries(moments) {
  return moments.filter((m) => {
    const text = `${m.moment} ${m.why}`;
    return !extractNumbers(text).length && !/[\d$@]|\b(?:member\w*|client\w*|relative|wife|husband|daughter|son|real .*proposal|worked example|live deal|case study|buyer got|laid|showed)\b/i.test(text);
  }).map((m) => `${m.moment}. ${m.why}`).join('\n\n');
}

// The voice runner only recognizes spoken blocks after these script headings.
export function wrapForVoice(body) {
  const headings = [];
  // The voice runner's houseRules operates on complete paragraphs, including URLs.
  // Preserve link-bearing lines as raw cues so it cannot turn a URL's hyphens into spaces.
  // A table row is kept the same way, so the writing model never rewrites a cell.
  const protectedBody = body.split('\n').map((line) => /\[[^\]]*\]\([^)]*\)/.test(line) || isTableRow(line)
    ? `[ARTICLE PRESERVE ${Buffer.from(line).toString('base64')}]` : line).join('\n');
  const wrapped = protectedBody.replace(/^(#{2,6})\s+(.+)$/gm, (h) => { headings.push(h); return `## SECTION ARTICLE${headings.length}`; });
  return { text: `## INTRO ARTICLE\n\n${wrapped}`, headings };
}
export function unwrapVoice(body, headings) {
  let result = body.replace(/^## INTRO ARTICLE\s*\n/, '');
  for (let i = 0; i < headings.length; i++) {
    const token = `## SECTION ARTICLE${i + 1}`;
    if (!result.includes(token)) throw new Error('Voice pass lost an article heading');
    result = result.replace(token, headings[i]);
  }
  return result.replace(/^\[ARTICLE PRESERVE ([A-Za-z0-9+/=]+)\]$/gm, (_, encoded) => Buffer.from(encoded, 'base64').toString('utf8')).trim();
}

// What the reviewer should know about an article beyond its checks: sentences the repair step cut or swapped
// for the author's own words, small keyword placement edits, and the existing posts that now link to it.
// Sentences are shown as written (escaped, no house rules) so the reviewer reads exactly what was removed.
export function readingNotes(a) {
  const out = [];
  for (const c of a.repair?.ok ? a.repair.cut || [] : []) {
    out.push(`<p>Repaired before staging: cut "${escapeHtml(c.sentence)}"${c.replacedWith ? ` and used the author's own words from the brief instead: "${escapeHtml(c.replacedWith)}"` : ''}</p>`);
  }
  for (const e of a.edits || []) out.push(`<p>Keyword placement edit (${escapeHtml(e.field)}): "${escapeHtml(e.from)}" became "${escapeHtml(e.to)}"</p>`);
  if (a.links?.length) out.push(`<p>Links added to this article from: ${a.links.map((l) => `${escapeHtml(l.post)} ("${escapeHtml(l.phrase)}")`).join('; ')}</p>`);
  return out.join('');
}

// ------------------------------------------------------------------ keyword placement
// The primary phrase is the question's phrase with the most monthly searches in volumes.json; no data means
// the first phrase. A close variant is the same words in the same order, singular or plural.
export function primaryPhrase(q, volumes = {}) {
  const phrases = (q?.phrases || []).filter((p) => typeof p === 'string' && p.trim());
  let best = null;
  for (const p of phrases) { const v = Number(volumes[p.toLowerCase()]?.v) || 0; if (v > 0 && (!best || v > best.v)) best = { p, v }; }
  return best ? best.p : phrases[0] || '';
}
const phraseWords = (s) => slugify(s).split('-').filter(Boolean);
const sameWord = (a, b) => a === b || `${a}s` === b || `${b}s` === a || `${a}es` === b || `${b}es` === a
  || (/y$/.test(a) && `${a.slice(0, -1)}ies` === b) || (/y$/.test(b) && `${b.slice(0, -1)}ies` === a);
export function hasPhrase(text, phrase) {
  const t = phraseWords(text), p = phraseWords(phrase);
  if (!p.length) return false;
  for (let i = 0; i + p.length <= t.length; i++) if (p.every((w, k) => sameWord(w, t[i + k]))) return true;
  return false;
}
export function keywordPlacement({ frontmatter: f = {}, body = '' }, phrase) {
  if (!phrase) return [];
  const q = `"${phrase}"`, problems = [];
  if (!hasPhrase(f.title || '', phrase)) problems.push(`Primary phrase ${q} missing from the title`);
  if (!hasPhrase(String(f.slug || '').replace(/-/g, ' '), phrase)) problems.push(`Primary phrase ${q} missing from the slug`);
  const first120 = visibleText(body).split(/\s+/).filter(Boolean).slice(0, 120).join(' ');
  if (!hasPhrase(first120, phrase)) problems.push(`Primary phrase ${q} missing from the first 120 words`);
  if (![...String(body).matchAll(/^##\s+(.+)$/gm)].some((m) => hasPhrase(m[1], phrase))) problems.push(`Primary phrase ${q} missing from every H2 heading`);
  if (!hasPhrase(f.excerpt || '', phrase)) problems.push(`Primary phrase ${q} missing from the excerpt (meta description)`);
  return problems;
}

// ------------------------------------------------------------------ search research
// One OpenSEO get_serp_results call per question (cached 30 days by the engine). It goes into the brief AFTER
// "## Rules", so the fact lock (which reads only what comes before Rules) never counts it as evidence.
export const SEARCH_HEADING = '## Search research';
export function serpSummary(row = {}) {
  const items = Array.isArray(row.items) ? row.items : [];
  const top = items.filter((i) => i.type === 'organic' && i.title).slice(0, 5).map((i) => ({
    title: String(i.title).trim(), domain: i.domain || '', ...(Array.isArray(i.h2s || i.headings) ? { h2s: (i.h2s || i.headings).map(String) } : {}) }));
  // OpenSEO marks a People also ask box; when it carries the questions (items, questions or a title) keep them
  const paa = [];
  for (const i of items.filter((i) => i.type === 'people_also_ask')) {
    for (const x of [...(Array.isArray(i.items) ? i.items : []), ...(Array.isArray(i.questions) ? i.questions : []), i]) {
      const text = typeof x === 'string' ? x : x?.title || x?.question || '';
      if (/\?\s*$/.test(text) && !paa.includes(text.trim())) paa.push(text.trim());
    }
  }
  return { top, paa, paaBox: items.some((i) => i.type === 'people_also_ask') };
}
export function serpBriefSection(data) {
  if (!data?.top?.length && !data?.paa?.length) return '';
  const top = (data.top || []).map((t, n) => `${n + 1}. ${t.title}${t.domain ? ` (${t.domain})` : ''}${t.h2s?.length ? `\n   Sections: ${t.h2s.join(' | ')}` : ''}`).join('\n');
  const paa = data.paa?.length ? data.paa.map((x) => `* ${x}`).join('\n') : 'None returned.';
  return `${SEARCH_HEADING}\n\nWhat Google ranks for "${data.phrase}". This is NOT evidence: never take a fact, number, name, claim or wording from it. Use it only to see which questions a reader expects answered.\n\nTop ranking pages:\n\n${top || 'None returned.'}\n\nPeople also ask:\n\n${paa}\n\nUse a People also ask question as an FAQ question when the sources above answer it in the author's words; skip any the sources do not answer.`;
}
export function withoutSearchResearch(brief) {
  const text = String(brief), at = text.indexOf(`\n${SEARCH_HEADING}`);
  if (at < 0) return text;
  const rest = text.slice(at + 1), next = rest.slice(SEARCH_HEADING.length).search(/^## /m);
  return text.slice(0, at + 1) + (next < 0 ? '' : rest.slice(SEARCH_HEADING.length + next));
}

// ------------------------------------------------------------------ repair instead of reject
// When the fact lock or the privacy and attribution review flags at most MAX_REPAIR_SENTENCES sentences, cut
// them. When a cut leaves its paragraph broken (an empty list item, FAQ answer or section, a following sentence
// that points back with "That" or "It", or a sentence ending in a colon with nothing after it), the cut is
// replaced by the closest sentence the author actually said in the brief, verbatim. No new prose is ever written.
export const MAX_REPAIR_SENTENCES = 4; // most rejects list 3 or 4 invented lines
export const splitSentences = (text) => String(text).trim().split(/(?<=[.!?]["”’)*_]*)\s+(?=["“(*_[]*[A-Z0-9$])/).filter((s) => s.trim());
const BACK_REFERENCE = /^["“(*_]*(?:That|That's|This|These|Those|It|It's|Its|They|They're|Them|Which|Such|He|She|Both)\b/;
const normSentence = (t) => visibleText(t).toLowerCase().replace(/[‘’]/g, "'").replace(/[^a-z0-9$%']+/g, ' ').trim();

/** Sentences from the parts of the brief that are the author's own recorded words (never catalog summaries). */
export function authorSentences(brief) {
  const evidence = String(brief).split(/^## Rules\s*$/m)[0], out = [];
  const marker = /^(?:Transcript stretches:|Teaching excerpts, private examples omitted:|Teaching, the author's own words from the recording:)\s*$/m;
  for (const sec of evidence.split(/^## Source: /m).slice(1)) {
    const parts = sec.split(marker);
    for (const part of parts.slice(1)) {
      const text = part.split('\n').filter((l) => !/^(?:No |Transcript present but)/.test(l.trim())).join(' ').replace(/\s+/g, ' ').trim();
      out.push(...text.split(/(?<=[.!?])\s+(?=[A-Z"“])/));
    }
  }
  return out.map((s) => s.trim()).filter(Boolean);
}
export function closestAuthorSentence(flagged, brief, articleText = '', minShared = 2) {
  const used = normSentence(articleText);
  let best = null;
  for (const c of authorSentences(brief)) {
    const n = wordCount(c);
    if (n < 8 || n > 40 || !/^[A-Z]/.test(c) || !/[.!]$/.test(c) || BACK_REFERENCE.test(c)) continue;
    if (/[?"“”]/.test(c) || hasBannedDash(c) || /[—–]/.test(c) || /\b(?:um|uh)\b|you know,|\bAEO\b|answer engine/i.test(c)) continue;
    if (used.includes(normSentence(c))) continue;
    const score = scoreSource(c, flagged);
    if (score >= minShared && (!best || score > best.score)) best = { text: c, score };
  }
  return best?.text || null;
}

/**
 * repairDraft({ markdown, brief, lockMissing, reviewProblems, otherProblems }) for a built post (buildPostMarkdown
 * layout). lockMissing are fact lock items ("number $5", "name Jane Doe"); reviewProblems are the privacy review's
 * problems, which quote the offending sentence. Anything not tied to a sentence refuses the repair.
 * Returns { ok: true, markdown, cut: [{ where, sentence, replacedWith? }] } or { ok: false, reason }.
 */
export function repairDraft({ markdown, brief, lockMissing = [], reviewProblems = [], otherProblems = [], max = MAX_REPAIR_SENTENCES }) {
  const fail = (reason) => ({ ok: false, reason });
  if (otherProblems.length) return fail(`Problems not tied to one sentence: ${otherProblems.join('; ')}`);
  if (!lockMissing.length && !reviewProblems.length) return fail('Nothing to repair');
  const m = String(markdown).match(/^(---\n[\s\S]*?\n---\n)([\s\S]*)$/);
  if (!m) return fail('Draft has no frontmatter');
  const head = m[1].split('\n'), body = m[2].split('\n'), units = [];
  head.forEach((line, i) => {
    const a = line.match(/^(\s+a: )(".*")\s*$/), fixed = line.match(/^(?:title|excerpt): (".*")\s*$|^\s+- q: (".*")\s*$/);
    try {
      if (a) units.push({ kind: 'faq', i, prefix: a[1], sentences: splitSentences(JSON.parse(a[2])) });
      else if (fixed) units.push({ kind: 'fixed', i, sentences: splitSentences(JSON.parse(fixed[1] || fixed[2])), where: line.trim().split(':')[0].replace(/^- /, 'FAQ ') });
    } catch { /* an unusual line is never edited */ }
  });
  body.forEach((line, i) => {
    if (!line.trim() || /^\s*#/.test(line) || isSourceLine(line) || /^\s*[|<>`]/.test(line)) return;
    const prefix = line.match(/^\s*(?:[-*+]|\d+[.)])\s+/)?.[0] || '';
    units.push({ kind: 'body', i, prefix, sentences: splitSentences(line.slice(prefix.length)) });
  });
  const all = units.flatMap((u) => u.sentences.map((text, k) => ({ u, k, text })));
  // the answer block is never cut sentence by sentence: a flag sends it to the engine's one answer rewrite
  let answerText = '', answerFlag = false;
  for (const line of head) { const a = line.match(/^answer: (".*")\s*$/); if (a) { try { answerText = JSON.parse(a[1]); } catch { /* left alone */ } } }
  const answerSentences = answerText ? splitSentences(answerText) : [];
  const flagged = new Set();
  for (const item of lockMissing) {
    const raw = normSentence(item.replace(/^(?:number|name)\s+/, ''));
    let hits = all.filter((s) => factLockReport(brief, s.text).missing.includes(item));
    if (!hits.length) hits = all.filter((s) => raw && normSentence(s.text).includes(raw));
    const inAnswer = answerText && (factLockReport(brief, answerText).missing.includes(item) || (raw && normSentence(answerText).includes(raw)));
    if (inAnswer) answerFlag = true;
    if (!hits.length && !inAnswer) return fail(`Could not find the sentence with ${item}`);
    hits.forEach((h) => flagged.add(h));
  }
  for (const problem of reviewProblems) {
    // double quotes, or single quotes that open after a space and close before punctuation (the review uses both;
    // an apostrophe inside a word like author's never opens or closes a span)
    const spans = [...String(problem).matchAll(/["“]([^"“”]{12,})["”]|(?<=^|[\s(:])['‘]([^'‘’]{12,}?)['’](?=[\s.,;:)]|$)/g)].map((x) => normSentence(x[1] || x[2])).filter(Boolean);
    const quoted = (text) => { const n = normSentence(text); return n.split(' ').length >= 4 && spans.some((sp) => sp.includes(n) || n.includes(sp)); };
    const hits = all.filter((s) => quoted(s.text)), inAnswer = answerSentences.some(quoted);
    if (inAnswer) answerFlag = true;
    if (!hits.length && !inAnswer) return fail(`Review problem does not quote a sentence of the article: ${problem}`);
    hits.forEach((h) => flagged.add(h));
  }
  const list = [...flagged];
  if (list.length > max) return fail(`${list.length} flagged sentences; the repair handles at most ${max}`);
  const fixed = list.find((s) => s.u.kind === 'fixed');
  if (fixed) return fail(`Flagged sentence is in the ${fixed.u.where}, which the repair never edits`);
  if (list.some((s) => /\]\(/.test(s.text))) return fail('Flagged sentence carries a link');
  const articleText = [m[1], m[2]].join('\n'), cut = [];
  for (const u of units.filter((u) => list.some((s) => s.u === u))) {
    const out = [];
    for (let k = 0; k < u.sentences.length;) {
      if (!list.some((s) => s.u === u && s.k === k)) { out.push(u.sentences[k++]); continue; }
      const run = [];
      while (k < u.sentences.length && list.some((s) => s.u === u && s.k === k)) run.push(u.sentences[k++]);
      const next = u.sentences.slice(k).find((x) => !list.some((s) => s.u === u && s.text === x));
      const before = out.at(-1);
      let broken = (next && BACK_REFERENCE.test(next)) || (before && /:\s*$/.test(before));
      if (!out.length && !next) {
        if (u.kind === 'faq' || u.prefix) broken = true;
        else {
          // a paragraph that disappears leaves its section empty, or the next paragraph pointing back at nothing
          const prevLine = body.slice(0, u.i).reverse().find((l) => l.trim());
          const nextLine = body.slice(u.i + 1).find((l) => l.trim());
          if ((!prevLine || /^\s*#/.test(prevLine)) && (!nextLine || /^\s*#/.test(nextLine) || isSourceLine(nextLine))) broken = true;
          if (nextLine && !/^\s*#/.test(nextLine) && BACK_REFERENCE.test(nextLine.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ''))) broken = true;
        }
      }
      if (broken) {
        const replacement = closestAuthorSentence(run.join(' '), brief, articleText);
        if (!replacement) return fail(`Cutting "${run.join(' ')}" breaks its paragraph and no close sentence of the author's in the brief can stand in`);
        out.push(replacement);
        run.forEach((sentence, n) => cut.push({ where: u.kind === 'faq' ? 'FAQ answer' : 'body', sentence, ...(n === run.length - 1 ? { replacedWith: replacement } : {}) }));
      } else run.forEach((sentence) => cut.push({ where: u.kind === 'faq' ? 'FAQ answer' : 'body', sentence }));
    }
    if (u.kind === 'faq') head[u.i] = `${u.prefix}${JSON.stringify(out.join(' '))}`;
    else if (out.length) body[u.i] = u.prefix + out.join(' ');
    else body[u.i] = '';
  }
  const newBody = body.join('\n').replace(/\n{3,}/g, '\n\n');
  return { ok: true, markdown: head.join('\n') + newBody, cut, ...(answerFlag ? { answer: true } : {}) };
}

/** A failed draft goes back to idea so the next run redrafts it; from the third failed attempt it parks in
 * needs-review so it stops taking weekly slots. */
export const failedDraftStatus = (failedAttempts) => (failedAttempts >= 3 ? 'needs-review' : 'idea');

// ------------------------------------------------------------------ links into a new post
// Phrases that mean "this sentence is about the new post's topic": the question's phrases by search volume,
// plus each phrase without its question lead ("how to acquire a business" -> "acquire a business").
export function linkPhrases(q, volumes = {}) {
  const primary = primaryPhrase(q, volumes);
  const rest = (q?.phrases || []).filter((p) => p !== primary).map((p, i) => ({ p, i, v: Number(volumes[p.toLowerCase()]?.v) || 0 }))
    .sort((a, b) => b.v - a.v || a.i - b.i).map((x) => x.p);
  const out = [];
  for (const p of [primary, ...rest].filter(Boolean)) {
    const core = p.replace(/^(?:how to|how do i|how do you|how much|how many|what is|what are|what does|what do|when to|when should i|why|should i|is it)\s+/i, '');
    for (const x of [p, core]) if (phraseWords(x).length >= 2 && !out.some((o) => o.toLowerCase() === x.toLowerCase())) out.push(x);
  }
  return out;
}
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function phraseRegex(phrase) {
  const parts = String(phrase).toLowerCase().match(/[a-z0-9&]+/g) || [];
  if (!parts.length) return null;
  const word = (w) => `(?:${escapeRe(w)}|${escapeRe(w)}s|${escapeRe(w)}es${/y$/.test(w) ? `|${escapeRe(w.slice(0, -1))}ies` : ''}${/s$/.test(w) ? `|${escapeRe(w.slice(0, -1))}` : ''})`;
  return new RegExp(`(?<![\\w&])${parts.map(word).join('[ \\t]+')}(?![\\w&])`, 'i');
}
/**
 * Wrap one existing mention of the topic in an existing post's body with a link to the new post. Only a sentence
 * that already says the phrase and has no link of its own; never a heading, list marker, table, quote or the
 * source line; nothing else in the file changes. Returns { markdown, phrase, sentence } or null.
 */
export function addInboundLink(postMarkdown, { slug, phrases = [] }) {
  const text = String(postMarkdown), m = text.match(/^(---\n[\s\S]*?\n---\n?)([\s\S]*)$/), href = `${SITE.blogPath.replace(/\/$/, '')}/${slug}`;
  if (!m || !slug || text.includes(`](${href})`)) return null;
  const lines = m[2].split('\n');
  for (const phrase of phrases) {
    const re = phraseRegex(phrase);
    if (!re) continue;
    let fence = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^\s*```/.test(line)) { fence = !fence; continue; }
      if (fence || !line.trim() || /^\s*(?:#|\||>|<|!\[)/.test(line) || isSourceLine(line)) continue;
      const prefix = line.match(/^\s*(?:[-*+]|\d+[.)])\s+/)?.[0] || '';
      let offset = prefix.length;
      for (const sentence of splitSentences(line.slice(prefix.length))) {
        const at = line.indexOf(sentence, offset);
        offset = at + sentence.length;
        if (at < 0 || /\]\(|https?:\/\/|<|`/.test(sentence)) continue;
        const hit = sentence.match(re);
        if (!hit || /[*_[\]]/.test(hit[0])) continue;
        const start = at + hit.index;
        lines[i] = `${line.slice(0, start)}[${hit[0]}](${href})${line.slice(start + hit[0].length)}`;
        return { markdown: m[1] + lines.join('\n'), phrase: hit[0], sentence };
      }
    }
  }
  return null;
}
/** True when `after` is `before` plus link markup to the given slugs and nothing else. */
export function isLinkOnlyEdit(before, after, slugs = []) {
  let stripped = String(after);
  for (const s of slugs) stripped = stripped.replace(new RegExp(`\\[([^\\]]+)\\]\\(${blogRe()}/${escapeRe(s)}\\)`, 'g'), '$1');
  return stripped.trim() === String(before).trim() && String(after).trim() !== String(before).trim();
}

// ------------------------------------------------------------------ the model review
// Before a person sees an article, a headless Claude review (rubric in modules/search/rules/review-rubric.md)
// approves it, asks for a few small fixes, or rejects it. The fixes may only cut, rename or swap in the author's
// own sentences. The person's approval on the review page is still what lets an article go out.
export const REVIEW_VERDICTS = Object.freeze(['approve', 'fix', 'reject']);
export const MAX_REVIEW_FIXES = 8; // small fixes beat rejecting a good article
/** The reviewer's answer, strictly: {verdict, reasons:[string], fixes:[{old,new}]}. Throws on anything else. */
export function parseReview(text) {
  const clean = String(text ?? '').trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
  let data;
  try { data = JSON.parse(clean); } catch { throw new Error('Review is not JSON'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Review is not a JSON object');
  const extra = Object.keys(data).filter((k) => !['verdict', 'reasons', 'fixes'].includes(k));
  if (extra.length) throw new Error(`Review has unknown fields: ${extra.join(', ')}`);
  if (!REVIEW_VERDICTS.includes(data.verdict)) throw new Error(`Review verdict must be approve, fix or reject, not ${JSON.stringify(data.verdict)}`);
  const reasons = data.reasons ?? [], fixes = data.fixes ?? [];
  if (!Array.isArray(reasons) || reasons.some((r) => typeof r !== 'string' || !r.trim())) throw new Error('Review reasons must be a list of strings');
  if (!Array.isArray(fixes) || fixes.some((f) => !f || typeof f !== 'object' || Array.isArray(f) || typeof f.old !== 'string' || typeof f.new !== 'string' || Object.keys(f).some((k) => !['old', 'new'].includes(k)))) {
    throw new Error('Review fixes must be a list of {old, new} strings');
  }
  if (data.verdict === 'approve' && fixes.length) throw new Error('An approval cannot carry fixes');
  if (data.verdict === 'fix' && !fixes.length) throw new Error('A fix verdict needs at least one fix');
  if (data.verdict !== 'approve' && !reasons.length) throw new Error(`A ${data.verdict} verdict needs reasons`);
  return { verdict: data.verdict, reasons: reasons.map((r) => r.trim()), fixes: data.verdict === 'fix' ? fixes.map((f) => ({ old: f.old, new: f.new })) : [] };
}
const reviewWords = (s) => String(s).toLowerCase().replace(/[‘’]/g, "'").match(/[\p{L}\p{N}$%]+(?:'[\p{L}]+)?/gu) || [];
const squash = (s) => String(s).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();
// characters that build links, headings, emphasis, quotes, tables and dashes: a fix may drop them, never add them
const STRUCTURE = ['[', ']', '(', ')', '#', '|', '`', '*', '_', '<', '>', '/', '"', '“', '”', '\\', '-', '—', '–', ':'];
const FIXABLE_FRONTMATTER = /^(?:title|excerpt|answer): "|^\s+- q: "|^\s+a: "/;
const linkTargets = (md) => [...String(md).matchAll(/\]\(([^)]*)\)/g)].map((m) => m[1]);
/**
 * applyReviewFixes({ markdown, fixes, brief }) applies the reviewer's small edits to a built post, or refuses them all.
 * Refused: more than MAX_REVIEW_FIXES; an `old` that is not in the article exactly once or spans a line; any word in
 * `new` that is in neither the article nor the brief's evidence; more than 4 words new to the edited span unless `new`
 * is a sentence copied verbatim from the brief; added link, heading, quote, dash or emphasis characters; edits to the
 * slug, date, source, hub or any other fixed field; a changed link or source line.
 * Returns { ok: true, markdown, applied } or { ok: false, reason }.
 */
export function applyReviewFixes({ markdown, fixes, brief, max = MAX_REVIEW_FIXES }) {
  const fail = (reason) => ({ ok: false, reason });
  if (!Array.isArray(fixes) || !fixes.length) return fail('No fixes');
  if (fixes.length > max) return fail(`${fixes.length} fixes; the review may ask for at most ${max}`);
  const evidence = String(brief).split(/^## Rules\s*$/m)[0];
  const known = new Set([...reviewWords(markdown), ...reviewWords(evidence)]), evidenceFlat = squash(evidence);
  let text = String(markdown);
  const before = parsePostMarkdown(text), applied = [];
  for (const [n, f] of fixes.entries()) {
    const label = `Fix ${n + 1}`;
    if (typeof f?.old !== 'string' || typeof f?.new !== 'string') return fail(`${label} is not {old, new}`);
    if (!f.old.trim()) return fail(`${label} has an empty old text`);
    if (f.old === f.new) return fail(`${label} changes nothing`);
    if (/\n/.test(f.old) || /\n/.test(f.new)) return fail(`${label} spans more than one line`);
    if (f.old.length > 600 || f.new.length > 600) return fail(`${label} is not a small edit`);
    const at = text.indexOf(f.old);
    if (at < 0) return fail(`${label}: "${f.old.slice(0, 80)}" is not in the article`);
    if (text.indexOf(f.old, at + 1) >= 0) return fail(`${label}: "${f.old.slice(0, 80)}" appears more than once`);
    const unknown = [...new Set(reviewWords(f.new).filter((w) => !known.has(w)))];
    if (unknown.length) return fail(`${label} adds words that are in neither the article nor the brief: ${unknown.join(', ')}`);
    const oldWords = new Set(reviewWords(f.old)), fresh = [...new Set(reviewWords(f.new).filter((w) => !oldWords.has(w)))];
    if (fresh.length > 4 && !evidenceFlat.includes(squash(f.new))) return fail(`${label} writes new prose (${fresh.length} new words) instead of a sentence from the brief`);
    for (const c of STRUCTURE) {
      if (f.new.split(c).length > f.old.split(c).length) return fail(`${label} adds "${c}"; a fix may not add links, headings, quotes, dashes or emphasis`);
    }
    // where the edit lands: a frontmatter line only inside the title, excerpt or an FAQ string
    const fmEnd = text.indexOf('\n---\n', 4), lineStart = text.lastIndexOf('\n', at) + 1, lineEnd = text.indexOf('\n', at), line = text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd);
    if (at < fmEnd + 4) {
      if (!FIXABLE_FRONTMATTER.test(line)) return fail(`${label} edits a fixed frontmatter field`);
      const open = lineStart + line.indexOf('"') + 1, close = lineStart + line.lastIndexOf('"');
      if (at < open || at + f.old.length > close) return fail(`${label} reaches outside the quoted text`);
    } else if (isSourceLine(line)) return fail(`${label} edits the source line`);
    text = text.slice(0, at) + f.new + text.slice(at + f.old.length);
    applied.push({ old: f.old, new: f.new });
  }
  let after;
  try { after = parsePostMarkdown(text); } catch (e) { return fail(`Fixes broke the post: ${e.message}`); }
  for (const k of ['slug', 'date', 'source', 'sourceUrl', 'author', 'topic', 'hub', 'heroImage']) {
    if (JSON.stringify(before.frontmatter[k]) !== JSON.stringify(after.frontmatter[k])) return fail(`Fixes changed the ${k}`);
  }
  if ((before.frontmatter.faq || []).length !== (after.frontmatter.faq || []).length) return fail('Fixes changed the FAQ count');
  if (JSON.stringify(linkTargets(before.body)) !== JSON.stringify(linkTargets(after.body))) return fail('Fixes changed a link');
  const sourceOf = (b) => { const last = String(b).trim().split('\n').at(-1) || ''; return isSourceLine(last) ? last.trim() : undefined; };
  if (sourceOf(before.body) !== sourceOf(after.body)) return fail('Fixes changed the source line');
  return { ok: true, markdown: text, applied };
}
/** Every <loc> in a sitemap, entities decoded. */
export function sitemapLocs(xml) {
  return [...String(xml).matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'"));
}
/** The sitemap guard: URLs in the sitemap before a publish that are missing after it (trailing slash and case of the host ignored). */
export function sitemapRemoved(before = [], after = []) {
  const norm = (u) => { const s = String(u).trim().replace(/\/+$/, ''); try { const p = new URL(s); return `${p.protocol}//${p.host.toLowerCase()}${p.pathname.replace(/\/+$/, '')}${p.search}`; } catch { return s; } };
  const now = new Set(after.map(norm));
  return [...new Set(before)].filter((u) => !now.has(norm(u)));
}

// ------------------------------------------------------------------ the answer rewrite
/**
 * The engine may ask once for a new answer block when the first one fails. The rewrite is accepted only when it
 * passes answerProblems, carries no dash or banned phrase, passes the fact lock against the brief, and uses no
 * word that is in neither the article (title, excerpt, FAQ, body) nor the brief's evidence: a condensation of
 * what is already there, never new prose. Returns { ok: true, answer } or { ok: false, reason }.
 */
export function acceptAnswerRewrite({ answer, markdown, brief }) {
  const fail = (reason) => ({ ok: false, reason });
  const a = String(answer ?? '').replace(/\s+/g, ' ').trim();
  let parsed;
  try { parsed = parsePostMarkdown(markdown); } catch (e) { return fail(e.message); }
  const problems = answerProblems({ answer: a, body: parsed.body });
  if (problems.length) return fail(problems.join('; '));
  if (hasBannedDash(a) || /[—–]/.test(a)) return fail('Answer block rewrite carries a dash');
  if (bannedRes(false).some((re) => re.test(a))) return fail('Answer block rewrite carries a banned phrase');
  const f = parsed.frontmatter, faq = Array.isArray(f.faq) ? f.faq : [], evidence = String(brief).split(/^## Rules\s*$/m)[0];
  const known = new Set([...reviewWords([f.title, f.excerpt, ...faq.flatMap((x) => [x?.q, x?.a]), parsed.body].join('\n')), ...reviewWords(evidence)]);
  const unknown = [...new Set(reviewWords(a).filter((w) => !known.has(w)))];
  if (unknown.length) return fail(`Answer block rewrite adds words that are in neither the article nor the brief: ${unknown.join(', ')}`);
  const lock = factLockReport(evidence, a);
  if (!lock.ok) return fail(`Answer block rewrite fails the fact lock: ${lock.missing.join(', ')}`);
  return { ok: true, answer: a };
}

// ------------------------------------------------------------------ comparison articles
// A topic map question with kind "comparison" names its sides: [{ name, terms: [...] }]. The first side is the
// choice the author usually teaches; the rest are "the other choice". The engine drafts one only when the
// author's own recorded sentences in the brief speak to every side, and the review rejects one that never
// plainly says when the other choice is the better one.
export const COMPARISON_MIN_SENTENCES = 3;
export const isComparison = (q) => q?.kind === 'comparison';
/** Per side: how many of the author's own sentences in the brief (transcripts, never catalog summaries) mention it. */
export function comparisonCoverage(brief, sides = []) {
  // "roll-up" and "earn-out" in a transcript count as "roll up" and "earn out"
  const sentences = authorSentences(brief).map((s) => s.replace(/(?<=\p{L})[-‐‑](?=\p{L})/gu, ' '));
  return (Array.isArray(sides) ? sides : []).map((side) => {
    const res = [side?.name, ...(side?.terms || [])].filter(Boolean).map(phraseRegex).filter(Boolean);
    const hits = sentences.filter((s) => res.some((re) => re.test(s)));
    return { name: side?.name || '', sentences: hits.length, sample: hits[0] || '', ok: hits.length >= COMPARISON_MIN_SENTENCES };
  });
}
const sideNames = (q) => (q?.sides || []).map((s) => s.name).filter(Boolean);
/** The extra drafting instruction for a comparison question ('' for every other kind). */
export function comparisonDraftNote(q) {
  if (!isComparison(q)) return '';
  const [first, ...others] = sideNames(q);
  return `This is a comparison article: ${first} compared with ${others.join(' and ')}. Lay out each choice honestly, only from what the brief records the author teaching about it. One H2 section must plainly say when the other choice (${others.join(' or ')}) is the better one, in the author's own words or teaching from the brief. Never invent a case, a number or a drawback for either side; where the brief is silent on a point, leave the point out. When the brief holds numbers that compare the choices row by row, the one table may show them.`;
}
/** The line the review prompt carries for a comparison question ('' for every other kind). */
export function comparisonReviewNote(q) {
  if (!isComparison(q)) return '';
  const [first, ...others] = sideNames(q);
  return `ARTICLE KIND: comparison\nThe choices: ${first} compared with ${others.join(' and ')}. Rubric item j applies: reject unless the article plainly says when the OTHER choice (${others.join(' or ')}) is the better one, in the author's words from the BRIEF.`;
}
