/**
 * ai-share.mjs: the pure maths behind "is the brand in the real AI answers".
 * No network, no clock of its own, no file writes. aeo-check.mjs (`tracker`) fetches the answers
 * and writes the two files; the search module and the AEO report read them.
 *
 * WORDS
 * - named   = the answer TEXT names the brand (a mention): one of aeo.names or aeo.aliases.
 * - cited   = one of the brand's own sites (aeo.domains, any subdomain) is among the answer's sources.
 *   The two are counted apart, always: an answer can quote the brand's site without naming it.
 * - answers = answers actually collected. A failed collection, or a Google page with no AI
 *   Overview, is not an answer, so it is not a miss either.
 *
 * FILES (jsonStore names, under <cache>/<brand>/state/)
 * - ai-quoted.json        { generatedAt, questions: [{ prompt, topic, engines: { <engine>: { named, cited } },
 *                           namedInstead: [..], citedDomains: [..], citedUrls: [..] }] }
 *                         an engine key is present only when that app gave an answer.
 * - ai-share-history.json { runs: [{ runId, runAt, status, engines: { <engine>: { answers, named, cited } } }] }
 *                         one row per tracker run, oldest first.
 */
import fs from 'node:fs';

export const AI_QUOTED_STORE = 'ai-quoted';
export const AI_SHARE_STORE = 'ai-share-history';
export const SHARE_ENGINES = [['chatgpt', 'ChatGPT'], ['gemini', 'Gemini'], ['google_ai_overview', 'Google AI Overview'], ['perplexity', 'Perplexity']];
export const SHARE_DAYS = 28;
const DAY = 86_400_000;
const HISTORY_KEEP = 104; // two years of weekly runs

const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A matcher for a list of names. Spacing, line breaks and markdown marks never hide a name,
 * and a two word personal name also matches with a middle initial ("Alex J. Sample").
 * Whole words only, so "Sampler" does not match "Sample".
 */
export function nameMatcher(names = []) {
  const parts = [...new Set((names || []).map((n) => String(n || '').trim()).filter(Boolean))].map((n) => {
    const words = n.split(/\s+/).map(escRe);
    if (words.length === 2) return `${words[0]}\\s+(?:[a-z]\\.?\\s+)?${words[1]}`;
    return words.join('\\s+');
  });
  if (!parts.length) return () => false;
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${parts.join('|')})(?![\\p{L}\\p{N}])`, 'iu');
  return (text) => re.test(String(text || '').replace(/[*_`~]+/g, '').replace(/[ \s]+/g, ' '));
}

/** The host of a source ({ url, domain } or a plain string), lower case, or ''. */
export function sourceHost(src) {
  const raw = typeof src === 'string' ? src : (src && (src.url || src.domain)) || '';
  const s = String(raw).trim();
  if (!s) return '';
  try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`).hostname.toLowerCase().replace(/\.$/, ''); }
  catch { return ''; }
}
export const bareDomain = (host) => String(host || '').toLowerCase().replace(/^www\./, '');

/** A test for "this host is one of these domains or a subdomain of one". */
export function domainMatcher(domains = []) {
  const list = [...new Set((domains || []).map((d) => bareDomain(sourceHost(d))).filter(Boolean))];
  if (!list.length) return () => false;
  const re = new RegExp(`(^|\\.)(?:${list.map(escRe).join('|')})$`, 'i');
  return (host) => re.test(String(host || ''));
}

/**
 * The brand as the judge sees it, from the brand file:
 *   names   aeo.names, else [name, brand_name]
 *   aliases aeo.aliases (shows, books, products that count as the brand)
 *   domains aeo.domains, else the host of `site`
 */
export function brandIdentity(data = {}) {
  const aeo = data.aeo || {};
  const names = (aeo.names && aeo.names.length ? aeo.names : [data.name, data.brand_name]).filter(Boolean).map(String);
  const aliases = (aeo.aliases || []).filter(Boolean).map(String);
  const site = data.site ? bareDomain(sourceHost(data.site)) : '';
  const domains = (aeo.domains && aeo.domains.length ? aeo.domains : [site]).filter(Boolean).map((d) => bareDomain(sourceHost(d)));
  return { display: String(data.name || data.brand_name || names[0] || 'the brand'), names, aliases, domains };
}

/** Does this answer text name the brand (a name or an alias)? */
export function namesBrand(text, brand) {
  return nameMatcher([...(brand.names || []), ...(brand.aliases || [])])(text);
}

/** Is one of the brand's own sites among the sources? */
export function citesBrand(sources, brand) {
  const own = domainMatcher(brand.domains || []);
  return (Array.isArray(sources) ? sources : []).some((s) => own(sourceHost(s)));
}

/* ---- who got named instead ------------------------------------------------------------- */

const FIRM_WORDS = 'Partners|Advisors|Advisers|Advisory|Capital|Group|International|Equity|Ventures|Associates|Securities|Institute|Consultants|Consulting|Holdings|Company|Co\\.|Agency|Studio|Labs';
const FIRM_RE = new RegExp(`\\b((?:[A-Z][A-Za-z&'.]*[ ]+){1,3}(?:${FIRM_WORDS}))\\b`, 'g');
const FIRM_TAIL = new RegExp(`\\s+(?:${FIRM_WORDS})$`);
// a candidate with a generic word in it ("Private Equity", "Marketing Agency", "Your Group") is
// dropped: a few real firms get lost, no noise gets in
const FIRM_GENERIC = new Set(('the a an your our my their private public small local regional national global top best leading trusted ' +
  'independent boutique professional qualified experienced certified specialized strategic financial marketing digital creative ' +
  'consulting management business value growth sales tax legal wealth investment market lower middle upper family owner other ' +
  'some many most large key this that these those and or of for in to with find hire use work why how what when if consider choose ' +
  'look step firm firms company companies agency agencies group groups partner partners').split(' '));

/** Firm shaped names in a text: capitalized words ending in a firm word ("Pine Hill Partners"). */
export function firmNames(text) {
  const out = new Set();
  // a sentence end never joins two names ("...Competitor One. Pine Hill Partners" is one firm, not "One. Pine Hill Partners")
  const lines = String(text || '').replace(/([a-z0-9)])([.!?;:])\s+/g, '$1$2\n');
  for (const m of lines.matchAll(FIRM_RE)) {
    const name = m[1].replace(/^the\s+/i, '').trim();
    const head = name.replace(FIRM_TAIL, '').split(/\s+/).filter(Boolean);
    if (!head.length || head.some((w) => FIRM_GENERIC.has(w.toLowerCase().replace(/[.']+$/, '')))) continue;
    out.add(name);
  }
  return out;
}

/**
 * Every other name one answer shows: the watched competitors (by name or by their domain in the
 * text), plus any firm shaped name. The brand itself is never counted.
 *   watch   [{ name, domain?, aliases? }]   usually aeo.competitors plus sources.competitors
 *   exclude a function that is true for the brand's own names
 */
export function competitorNames(text, { watch = [], exclude = () => false } = {}) {
  const t = String(text || ''), out = new Set();
  for (const c of watch || []) {
    if (!c || !c.name) continue;
    const hit = nameMatcher([c.name, ...(c.aliases || [])])(t) || (c.domain && t.toLowerCase().includes(bareDomain(c.domain)));
    if (hit) out.add(String(c.name));
  }
  const watched = nameMatcher((watch || []).flatMap((c) => (c && c.name ? [c.name, ...(c.aliases || [])] : [])));
  for (const name of firmNames(t)) if (!watched(name) && !exclude(name)) out.add(name);
  return [...out];
}

/** The competitor watch list from a brand file: aeo.competitors first, then sources.competitors. */
export function watchList(data = {}) {
  const seen = new Set(), out = [];
  for (const c of [...((data.aeo && data.aeo.competitors) || []), ...((data.sources && data.sources.competitors) || [])]) {
    if (!c || !c.name || seen.has(String(c.name).toLowerCase())) continue;
    seen.add(String(c.name).toLowerCase());
    out.push({ name: String(c.name), ...(c.domain ? { domain: String(c.domain) } : {}), ...(c.aliases ? { aliases: c.aliases.map(String) } : {}) });
  }
  return out;
}

/* ---- the tracker's answers, judged ----------------------------------------------------- */

/**
 * One judged row per observation. `answers` maps an observation id to the tracker's answer
 * ({ answerText, answerMarkdown, sources }). An answer that could not be read falls back to the
 * tracker's own flags for the own brand, so one unreadable answer never drops out of the count.
 */
export function judgeObservations(observations, answers = new Map(), brand = { names: [], aliases: [], domains: [] }) {
  return (Array.isArray(observations) ? observations : []).map((o) => {
    const answered = o.status === 'completed' && o.answerStatus === 'answered';
    const a = answers.get(o.id) || null;
    const own = (o.brands || []).find((b) => b && b.own) || {};
    const text = a ? `${a.answerText || a.answerMarkdown || ''}` : '';
    const sources = a && Array.isArray(a.sources) ? a.sources : [];
    return {
      id: o.id, promptId: o.promptId || null, prompt: String(o.prompt || ''), topic: String(o.topic || ''), engine: String(o.engine || ''),
      answered, text, sources,
      named: answered && (a ? namesBrand(text, brand) : !!own.mentioned),
      cited: answered && (a ? citesBrand(sources, brand) : !!own.cited),
    };
  });
}

/** The ai-quoted.json object. `namesIn(text)` answers the other names an answer shows (may be omitted). */
export function buildAiQuoted(judged, { namesIn = () => [], now = Date.now() } = {}) {
  const byPrompt = new Map();
  for (const j of judged || []) {
    const key = j.promptId || j.prompt;
    if (!byPrompt.has(key)) byPrompt.set(key, { prompt: j.prompt, topic: j.topic, engines: {}, names: new Map(), domains: new Map(), urls: [] });
    const q = byPrompt.get(key);
    if (!j.answered) continue;
    q.engines[j.engine] = { named: !!j.named, cited: !!j.cited };
    for (const n of new Set(namesIn(j.text) || [])) q.names.set(n, (q.names.get(n) || 0) + 1);
    const seen = new Set();
    for (const s of j.sources) {
      const d = bareDomain(sourceHost(s));
      if (!d || d === 'google.com') continue; // Google's AI Overview linking to its own search pages says nothing
      if (!seen.has(d)) { seen.add(d); q.domains.set(d, (q.domains.get(d) || 0) + 1); }
      const url = typeof s === 'string' ? s : s.url;
      if (url && !q.urls.includes(url)) q.urls.push(url);
    }
  }
  const ranked = (m) => [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
  return {
    generatedAt: new Date(now).toISOString(),
    questions: [...byPrompt.values()].map((q) => ({
      prompt: q.prompt, topic: q.topic, engines: q.engines,
      namedInstead: ranked(q.names), citedDomains: ranked(q.domains), citedUrls: q.urls,
    })),
  };
}

/** The headline counts of an ai-quoted object (for the log line and the report). */
export function quotedCounts(quoted) {
  const qs = (quoted && quoted.questions) || [];
  const tally = (pick) => { const m = new Map(); for (const q of qs) for (const k of pick(q)) m.set(k, (m.get(k) || 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); };
  const any = (q, f) => Object.values(q.engines || {}).some((e) => e[f]);
  return {
    questions: qs.length,
    answers: qs.reduce((n, q) => n + Object.keys(q.engines || {}).length, 0),
    questionsNamed: qs.filter((q) => any(q, 'named')).length,
    questionsCited: qs.filter((q) => any(q, 'cited')).length,
    answersNamed: qs.reduce((n, q) => n + Object.values(q.engines || {}).filter((e) => e.named).length, 0),
    answersCited: qs.reduce((n, q) => n + Object.values(q.engines || {}).filter((e) => e.cited).length, 0),
    topDomains: tally((q) => q.citedDomains || []).slice(0, 10),   // [domain, questions that quote it]
    topNames: tally((q) => q.namedInstead || []).slice(0, 10),     // [name, questions that show it]
  };
}

/** One history row for a tracker run: per engine, answers collected, answers naming the brand, answers citing its sites. */
export function shareRow({ runId, runAt = null, status = null }, judged) {
  const engines = {};
  for (const j of judged || []) {
    if (!j.answered || !j.engine) continue;
    const e = (engines[j.engine] ||= { answers: 0, named: 0, cited: 0 });
    e.answers++; if (j.named) e.named++; if (j.cited) e.cited++;
  }
  return { runId, runAt, status, engines };
}

/** Put a run's row into the history (same runId replaces), oldest first, newest HISTORY_KEEP kept. */
export function upsertShareHistory(history, row) {
  const runs = (history && Array.isArray(history.runs) ? history.runs : []).filter((r) => r && r.runId && r.runId !== row.runId);
  runs.push(row);
  runs.sort((a, b) => (Date.parse(a.runAt || '') || 0) - (Date.parse(b.runAt || '') || 0));
  return { runs: runs.slice(-HISTORY_KEEP) };
}

/**
 * "Named in X of Y answers over the last four weeks", per engine and overall. Uses the runs whose
 * runAt falls in the last `days` days; with one or two runs it reports what it has and `runs`
 * says how many it covers. Mentions (named) and citations (cited) are summed apart.
 * Returns null when no run falls in the window.
 */
export function fourWeekShare(history, { now = Date.now(), days = SHARE_DAYS } = {}) {
  const runs = (history && Array.isArray(history.runs) ? history.runs : []).filter((r) => {
    const t = Date.parse((r && r.runAt) || '');
    return Number.isFinite(t) && t <= now + DAY && now - t <= days * DAY;
  }).sort((a, b) => Date.parse(a.runAt) - Date.parse(b.runAt));
  if (!runs.length) return null;
  const sum = new Map();
  for (const r of runs) for (const [engine, c] of Object.entries(r.engines || {})) {
    const s = sum.get(engine) || { answers: 0, named: 0, cited: 0 };
    s.answers += Number(c.answers) || 0; s.named += Number(c.named) || 0; s.cited += Number(c.cited) || 0;
    sum.set(engine, s);
  }
  const order = SHARE_ENGINES.map(([e]) => e);
  const rank = (e) => (order.indexOf(e) < 0 ? order.length : order.indexOf(e));
  const engines = [...sum.entries()].filter(([, s]) => s.answers > 0)
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]))
    .map(([engine, s]) => ({ engine, label: (SHARE_ENGINES.find(([e]) => e === engine) || [])[1] || engine, ...s }));
  const overall = engines.reduce((o, e) => ({ answers: o.answers + e.answers, named: o.named + e.named, cited: o.cited + e.cited }), { answers: 0, named: 0, cited: 0 });
  return { days, runs: runs.length, from: runs[0].runAt, to: runs[runs.length - 1].runAt, engines, overall };
}

/** One brief line for the share, or '' when there is none. `name` is the brand's display name. */
export function shareLine(share, { name = 'the brand' } = {}) {
  if (!share || !share.overall || !share.overall.answers) return '';
  const o = share.overall;
  const cover = share.runs === 1 ? '1 weekly check so far' : `${share.runs} weekly checks`;
  const per = share.engines.map((e) => `${e.label} named ${e.named} and quoted ${e.cited} of ${e.answers}`).join('; ');
  return `- Last four weeks (${cover}): ${name} named in ${o.named} of ${o.answers} answers, own sites quoted in ${o.cited} of ${o.answers}. ${per}`;
}

export function readShareHistory(file) {
  try { const h = JSON.parse(fs.readFileSync(file, 'utf8')); return h && Array.isArray(h.runs) ? h : { runs: [] }; }
  catch { return { runs: [] }; }
}
