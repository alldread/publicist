import fs from 'node:fs';
import { projectKey } from '../../lib/env.mjs';
import { openseoCall, parseMcpBody } from '../search/articles-lib.mjs';

const TIMEOUT_MS = 20_000;
const RESULT_PAGES = 20;
const ANSWER_BATCH = 6;

export const unreachable = (e) => /fetch failed|ECONNREFUSED|abort|timeout|ENOTFOUND/i.test(String(e && (e.cause?.code || e.message || e)));

export function openseoProject(project) {
  try { return projectKey(project, 'aeo.openseo.project_env') || projectKey(project, 'search.openseo.project_env') || ''; } catch { return ''; }
}

export async function mcpCall(name, args) {
  const sc = await openseoCall(name, args, { timeoutMs: TIMEOUT_MS });
  return (sc && sc.data) || sc;
}

export { parseMcpBody };

export async function readTrackerRun(projectId) {
  const obs = []; let runId = null, run = null, cursor = null;
  for (let page = 0; page < RESULT_PAGES; page++) {
    const d = await mcpCall('get_ai_visibility_results', { projectId, runId, branded: 'all', limit: 50, cursor });
    runId = runId || d.runId; run = d.run || run;
    obs.push(...(d.rows || []));
    cursor = d.nextCursor || null;
    if (!cursor) break;
  }
  if (!runId || !obs.length) throw new Error('the AI tracker has no run with answers yet');
  const answers = new Map(); let unread = 0;
  const todo = obs.filter((o) => o.status === 'completed' && o.answerStatus === 'answered');
  for (let i = 0; i < todo.length; i += ANSWER_BATCH) {
    await Promise.all(todo.slice(i, i + ANSWER_BATCH).map(async (o) => {
      try { answers.set(o.id, await mcpCall('get_ai_visibility_answer', { projectId, observationId: o.id })); }
      catch { unread++; }
    }));
  }
  return { runId, run, obs, answers, unread };
}

export async function openseoSection(project, { log = (m) => console.error(m) } = {}) {
  const P = openseoProject(project);
  if (!P) { log('[aeo] OpenSEO is not set up for this brand (search.openseo.project_env); the real app section is left out'); return null; }
  try {
    const data = project.data || {};
    const brand = brandIdentity(data);
    const ownName = nameMatcher([...brand.names, ...brand.aliases]);
    const ownHost = domainMatcher(brand.domains);
    const watch = watchList(data);
    const { runId, run, obs, answers } = await readTrackerRun(P);
    const judged = judgeObservations(obs, answers, brand);
    const ENG = [['chatgpt', 'ChatGPT'], ['gemini', 'Gemini'], ['google_ai_overview', 'Google AI Overview'], ['perplexity', 'Perplexity']];
    const perEngine = ENG.map(([engine, label]) => {
      const mine = judged.filter((j) => j.engine === engine);
      return { engine, label, asked: mine.length, answered: mine.filter((j) => j.answered).length, mentioned: mine.filter((j) => j.named).length, cited: mine.filter((j) => j.cited).length };
    }).filter((e) => e.asked);

    const named = new Map();
    for (const j of judged) if (j.answered && j.text) for (const n of competitorNames(j.text, { watch, exclude: ownName })) named.set(n, (named.get(n) || 0) + 1);

    let topCitedDomains = [], ownCited = [];
    try {
      const src = await mcpCall('get_ai_visibility_sources', { projectId: P, runId, branded: 'all', groupBy: 'domain', limit: 50 });
      const domains = new Map();
      for (const s of src.rows || []) {
        const d = bareDomain(s.domain || s.key); if (!d || d === 'google.com') continue;
        const cur = domains.get(d) || { domain: d, count: 0, own: s.ownership === 'own' || ownHost(d) };
        cur.count += Number(s.answerCount) || 0; domains.set(d, cur);
      }
      topCitedDomains = [...domains.values()].sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain)).slice(0, 10);
      ownCited = [...domains.values()].filter((d) => d.own && !topCitedDomains.includes(d));
    } catch (e) { log(`[aeo] OpenSEO sources skipped: ${String(e.message || e).slice(0, 160)}`); }

    let trend = { comparison: 'no_data', change: null };
    try {
      const t = await mcpCall('get_ai_visibility_trend', { projectId: P, days: 7 });
      trend = { comparison: t.comparison || 'no_data', change: t.mentions ? t.mentions.change ?? null : null, current: t.mentions ? t.mentions.current ?? null : null, previous: t.mentions ? t.mentions.previous ?? null : null };
    } catch { }

    const qs = ((data.aeo && data.aeo.queries) || []).filter((q) => q && q.text);
    const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    const qOf = new Map(qs.map((q) => [norm(q.text), q]));
    const byPrompt = new Map();
    for (const j of judged) {
      const key = j.promptId || j.prompt;
      if (!byPrompt.has(key)) {
        const q = qOf.get(norm(j.prompt)) || null;
        byPrompt.set(key, { q: q ? Number(q.id) : null, text: q && q.showcase === true ? q.text : null, topic: j.topic, answered: 0, named: [], quoted: [] });
      }
      const row = byPrompt.get(key);
      if (j.answered) row.answered++;
      if (j.named) row.named.push(j.engine);
      if (j.cited) row.quoted.push(j.engine);
    }
    const rows = [...byPrompt.values()].sort((a, b) => (a.text ? 0 : 1) - (b.text ? 0 : 1) || (a.q ?? 999) - (b.q ?? 999));
    const total = judged.filter((j) => j.answered).length;
    const mentions = judged.filter((j) => j.named).length;
    return {
      runId, runAt: (run && (run.completedAt || run.createdAt)) || null,
      status: run ? run.status : 'unknown', expected: run ? run.expected : obs.length, pending: run ? run.pending || 0 : 0,
      engines: perEngine.map((e) => e.engine), perEngine,
      answered: total, mentioned: mentions, cited: judged.filter((j) => j.cited).length,
      mentionRate: total ? Math.round((mentions / total) * 1000) / 1000 : 0,
      topCompetitorsNamed: [...named.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 8),
      topCitedDomains, ownCited, trend, rows,
    };
  } catch (e) {
    log(`[aeo] OpenSEO section skipped: ${unreachable(e) ? 'OpenSEO is not running' : String(e.message || e).slice(0, 200)}`);
    return null;
  }
}

export const VERDICTS = Object.freeze(['Recommended', 'Considered', 'Mentioned', 'Absent']);
export const RANK = Object.freeze({ Absent: 0, Mentioned: 1, Considered: 2, Recommended: 3 });
export const ENGINES = Object.freeze({
  'gpt-live': { label: 'ChatGPT with web search (OpenAI API)', key: 'OPENAI_API_KEY' },
  'gpt-memory': { label: 'ChatGPT from memory, no search (OpenAI API)', key: 'OPENAI_API_KEY' },
  'claude-live': { label: 'Claude with web search (Claude Code)', key: null },
  'pplx-live': { label: 'Perplexity (sonar-pro)', key: 'PPLX_API_KEY' },
  'gemini-live': { label: 'Gemini with Google Search', key: 'GEMINI_API_KEY' },
});

export function queriesFrom(data = {}) {
  const raw = (data.aeo && data.aeo.queries) || [];
  const cats = (data.aeo && data.aeo.categories) || {};
  const problems = [];
  const seen = new Set();
  const out = [];
  raw.forEach((q, i) => {
    const where = `aeo.queries[${i}]`;
    if (!q || typeof q !== 'object') { problems.push(`${where} is not a question`); return; }
    const id = Number(q.id);
    if (!Number.isInteger(id) || id < 1) { problems.push(`${where}: id must be a whole number above 0`); return; }
    if (seen.has(id)) { problems.push(`${where}: id ${id} is used twice`); return; }
    seen.add(id);
    const text = String(q.text || '').trim();
    if (!text) { problems.push(`${where}: text is empty`); return; }
    const category = String(q.category || 'general');
    out.push({ id, category, categoryLabel: String(cats[category] || category), text, keywords: q.keywords ? String(q.keywords) : '', showcase: q.showcase === true });
  });
  return { queries: out, problems };
}

export function weeklySample(queries, nowMs = Date.now()) {
  const week = Math.floor(Math.floor(nowMs / 86_400_000) / 7);
  const offset = week % 3;
  return queries.filter((_, i) => i % 3 === offset);
}

export function detector(brand) {
  const byName = nameMatcher([...(brand.names || []), ...(brand.aliases || [])]);
  const domains = (brand.domains || []).map((d) => String(d).toLowerCase());
  const byHost = domainMatcher(brand.domains || []);
  return (text) => {
    const t = String(text || '');
    if (byName(t)) return true;
    const low = t.toLowerCase();
    if (domains.some((d) => low.includes(d))) return true;
    for (const m of t.matchAll(/https?:\/\/([^/\s)\]]+)/gi)) if (byHost(m[1].toLowerCase())) return true;
    return false;
  };
}

export function judgePrompt(brand, items) {
  const who = [...(brand.names || [])].join(', ') || brand.display;
  const also = [...(brand.aliases || []), ...(brand.domains || [])];
  let p = `You are grading AI answer engine responses for whether a specific brand appears in them.
The brand: ${who}.${also.length ? ` These also count as the brand, even without the name: ${also.join(', ')}.` : ''}
Verdicts: "Recommended" = presented as THE answer or the top pick. "Considered" = named as one of several contenders. "Mentioned" = appears in passing, not positioned. "Absent" = does not appear.
For each answer also give: "winner" = who or what the answer DID center or recommend, under 10 words, naming actual firms, sites or books when present; "evidence" = a word for word quote under 15 words that supports the verdict (for Absent: a quote showing who was named instead, or "no specific names given").
Reply with ONLY a JSON array, no prose, no code fences: [{"q":<number>,"engine":"<engine>","verdict":"...","winner":"...","evidence":"..."}]

Answers to grade:
`;
  for (const it of items) p += `\n=== q${it.q} engine=${it.engine} question="${String(it.query).replace(/"/g, "'")}" ===\n${String(it.text || '').slice(0, 6000)}\n`;
  return p;
}

export function parseVerdicts(raw, known = null) {
  const arr = firstJsonArray(String(raw || ''));
  if (!arr) return { rows: [], dropped: [{ why: 'no JSON array in the reply' }] };
  const rows = [], dropped = [], seen = new Set();
  for (const r of arr) {
    if (!r || typeof r !== 'object') { dropped.push({ why: 'not an object' }); continue; }
    const q = Number(String(r.q ?? '').replace(/^q/i, ''));
    const engine = String(r.engine || '').trim();
    const v = String(r.verdict || '').trim().toLowerCase();
    const verdict = VERDICTS.find((x) => x.toLowerCase() === v);
    if (!Number.isInteger(q) || q < 1 || !engine) { dropped.push({ q: r.q, engine, why: 'no question number or engine' }); continue; }
    if (!verdict) { dropped.push({ q, engine, why: `"${r.verdict}" is not one of ${VERDICTS.join(', ')}` }); continue; }
    if (known && !known.has(`${q}|${engine}`)) { dropped.push({ q, engine, why: 'that question and engine were not asked' }); continue; }
    if (seen.has(`${q}|${engine}`)) { dropped.push({ q, engine, why: 'graded twice; the first grade is kept' }); continue; }
    seen.add(`${q}|${engine}`);
    rows.push({ q, engine, verdict, winner: String(r.winner || '').slice(0, 120), evidence: String(r.evidence || '').slice(0, 200) });
  }
  return { rows, dropped };
}

export function firstJsonArray(text) {
  const opens = [], closes = [];
  for (let i = 0; i < text.length; i++) { if (text[i] === '[') opens.push(i); else if (text[i] === ']') closes.push(i); }
  for (const s of opens.slice(0, 20)) {
    for (let k = closes.length - 1, tries = 0; k >= 0 && tries < 40; k--, tries++) {
      const e = closes[k];
      if (e <= s) break;
      try { const v = JSON.parse(text.slice(s, e + 1)); if (Array.isArray(v)) return v; } catch { }
    }
  }
  return null;
}

export function countVerdicts(rows) {
  const c = { Recommended: 0, Considered: 0, Mentioned: 0, Absent: 0 };
  for (const r of rows || []) if (c[r.verdict] != null) c[r.verdict]++;
  return c;
}

export function visibilityScore(rows) {
  const rs = (rows || []).filter((r) => RANK[r.verdict] != null);
  if (!rs.length) return null;
  return Math.round((rs.reduce((n, r) => n + RANK[r.verdict], 0) / (rs.length * 3)) * 100);
}

export function movement(prevRows = [], curRows = []) {
  const prevBy = new Map(prevRows.map((r) => [`${r.q}:${r.engine}`, r.verdict]));
  const gained = [], lost = [];
  for (const r of curRows) {
    const from = prevBy.get(`${r.q}:${r.engine}`);
    if (from == null || from === r.verdict) continue;
    (RANK[r.verdict] > RANK[from] ? gained : lost).push({ q: r.q, engine: r.engine, from, to: r.verdict });
  }
  return { gained, lost };
}

export function buildReport({ runs, queries, engines = [] }) {
  if (!runs || !runs.length) return null;
  const cur = runs[runs.length - 1];
  const prev = runs.length > 1 ? runs[runs.length - 2] : null;
  const byId = new Map(queries.map((q) => [q.id, q]));
  const races = [];
  for (const q of queries.filter((x) => x.showcase)) {
    for (let i = runs.length - 1; i >= 0; i--) {
      const rows = runs[i].rows.filter((r) => r.q === q.id);
      if (!rows.length) continue;
      const verdicts = {};
      for (const r of rows) verdicts[r.engine] = r.verdict;
      const best = rows.slice().sort((a, b) => RANK[b.verdict] - RANK[a.verdict]).find((r) => r.winner);
      races.push({ q: q.id, query: q.text, verdicts, winner: best ? best.winner : '', asOf: runs[i].date });
      break;
    }
  }
  const cats = [...new Set(queries.map((q) => q.categoryLabel))];
  const engineList = engines.length ? engines : [...new Set(cur.rows.map((r) => r.engine))];
  const mv = prev ? movement(prev.rows, cur.rows) : { gained: [], lost: [] };
  return {
    date: cur.date, label: cur.label || '',
    counts: countVerdicts(cur.rows), score: visibilityScore(cur.rows), answers: cur.rows.length,
    races,
    byCategory: Object.fromEntries(cats.map((c) => [c, countVerdicts(cur.rows.filter((r) => (byId.get(r.q) || {}).categoryLabel === c))])),
    byEngine: Object.fromEntries(engineList.map((e) => [e, countVerdicts(cur.rows.filter((r) => r.engine === e))])),
    movement: { vsDate: prev ? prev.date : null, ...mv },
    winners: tallyWinners(cur.rows),
    history: runs.slice(-12).reverse().map((r) => ({ date: r.date, counts: countVerdicts(r.rows), score: visibilityScore(r.rows) })),
  };
}

export function tallyWinners(rows) {
  const m = new Map();
  for (const r of rows || []) {
    if (r.verdict === 'Recommended') continue;
    const w = String(r.winner || '').trim();
    if (!w || /^no specific/i.test(w) || /^none$/i.test(w)) continue;
    m.set(w, (m.get(w) || 0) + 1);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10).map(([name, count]) => ({ name, count }));
}

const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function logSection({ date, label = '', rows, queries }) {
  const byId = new Map(queries.map((q) => [q.id, q]));
  let md = `\n## ${date}${label ? ` (${label})` : ''}\n\n| # | Category | Question | Engine | Verdict | Who won instead | Evidence |\n|---|---|---|---|---|---|---|\n`;
  for (const r of [...rows].sort((a, b) => a.q - b.q || a.engine.localeCompare(b.engine))) {
    const q = byId.get(r.q) || { categoryLabel: '?', text: '?' };
    md += `| ${r.q} | ${cell(q.categoryLabel)} | ${cell(q.text)} | ${r.engine} | ${r.verdict} | ${cell(r.winner)} | ${cell(r.evidence)} |\n`;
  }
  const c = countVerdicts(rows);
  md += `\n**Summary:** ${VERDICTS.map((v) => `${v}: ${c[v]}`).join(' · ')} (of ${rows.length} answers; score ${visibilityScore(rows) ?? 'n/a'} of 100)\n`;
  return md;
}

export const LOG_HEADER = (name) => `# AI answers race log: ${name}

Each run asks the brand's target questions to the answer engines and grades every answer.
Verdicts, best first: **Recommended** (the answer or the top pick), **Considered** (one of several contenders), **Mentioned** (in passing), **Absent**.
The score is 0 (absent everywhere) to 100 (recommended everywhere).
`;

export const AI_QUOTED_STORE = 'ai-quoted';
export const AI_SHARE_STORE = 'ai-share-history';
export const SHARE_ENGINES = [['chatgpt', 'ChatGPT'], ['gemini', 'Gemini'], ['google_ai_overview', 'Google AI Overview'], ['perplexity', 'Perplexity']];
export const SHARE_DAYS = 28;
const DAY = 86_400_000;
const HISTORY_KEEP = 104;

const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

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

export function sourceHost(src) {
  const raw = typeof src === 'string' ? src : (src && (src.url || src.domain)) || '';
  const s = String(raw).trim();
  if (!s) return '';
  try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`).hostname.toLowerCase().replace(/\.$/, ''); }
  catch { return ''; }
}
export const bareDomain = (host) => String(host || '').toLowerCase().replace(/^www\./, '');

export function domainMatcher(domains = []) {
  const list = [...new Set((domains || []).map((d) => bareDomain(sourceHost(d))).filter(Boolean))];
  if (!list.length) return () => false;
  const re = new RegExp(`(^|\\.)(?:${list.map(escRe).join('|')})$`, 'i');
  return (host) => re.test(String(host || ''));
}

export function brandIdentity(data = {}) {
  const aeo = data.aeo || {};
  const names = (aeo.names && aeo.names.length ? aeo.names : [data.name, data.brand_name]).filter(Boolean).map(String);
  const aliases = (aeo.aliases || []).filter(Boolean).map(String);
  const site = data.site ? bareDomain(sourceHost(data.site)) : '';
  const domains = (aeo.domains && aeo.domains.length ? aeo.domains : [site]).filter(Boolean).map((d) => bareDomain(sourceHost(d)));
  return { display: String(data.name || data.brand_name || names[0] || 'the brand'), names, aliases, domains };
}

export function namesBrand(text, brand) {
  return nameMatcher([...(brand.names || []), ...(brand.aliases || [])])(text);
}

export function citesBrand(sources, brand) {
  const own = domainMatcher(brand.domains || []);
  return (Array.isArray(sources) ? sources : []).some((s) => own(sourceHost(s)));
}

const FIRM_WORDS = 'Partners|Advisors|Advisers|Advisory|Capital|Group|International|Equity|Ventures|Associates|Securities|Institute|Consultants|Consulting|Holdings|Company|Co\\.|Agency|Studio|Labs';
const FIRM_RE = new RegExp(`\\b((?:[A-Z][A-Za-z&'.]*[ ]+){1,3}(?:${FIRM_WORDS}))\\b`, 'g');
const FIRM_TAIL = new RegExp(`\\s+(?:${FIRM_WORDS})$`);
const FIRM_GENERIC = new Set(('the a an your our my their private public small local regional national global top best leading trusted ' +
  'independent boutique professional qualified experienced certified specialized strategic financial marketing digital creative ' +
  'consulting management business value growth sales tax legal wealth investment market lower middle upper family owner other ' +
  'some many most large key this that these those and or of for in to with find hire use work why how what when if consider choose ' +
  'look step firm firms company companies agency agencies group groups partner partners').split(' '));

export function firmNames(text) {
  const out = new Set();
  const lines = String(text || '').replace(/([a-z0-9)])([.!?;:])\s+/g, '$1$2\n');
  for (const m of lines.matchAll(FIRM_RE)) {
    const name = m[1].replace(/^the\s+/i, '').trim();
    const head = name.replace(FIRM_TAIL, '').split(/\s+/).filter(Boolean);
    if (!head.length || head.some((w) => FIRM_GENERIC.has(w.toLowerCase().replace(/[.']+$/, '')))) continue;
    out.add(name);
  }
  return out;
}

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

export function watchList(data = {}) {
  const seen = new Set(), out = [];
  for (const c of [...((data.aeo && data.aeo.competitors) || []), ...((data.sources && data.sources.competitors) || [])]) {
    if (!c || !c.name || seen.has(String(c.name).toLowerCase())) continue;
    seen.add(String(c.name).toLowerCase());
    out.push({ name: String(c.name), ...(c.domain ? { domain: String(c.domain) } : {}), ...(c.aliases ? { aliases: c.aliases.map(String) } : {}) });
  }
  return out;
}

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
      if (!d || d === 'google.com') continue;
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
    topDomains: tally((q) => q.citedDomains || []).slice(0, 10),
    topNames: tally((q) => q.namedInstead || []).slice(0, 10),
  };
}

export function shareRow({ runId, runAt = null, status = null }, judged) {
  const engines = {};
  for (const j of judged || []) {
    if (!j.answered || !j.engine) continue;
    const e = (engines[j.engine] ||= { answers: 0, named: 0, cited: 0 });
    e.answers++; if (j.named) e.named++; if (j.cited) e.cited++;
  }
  return { runId, runAt, status, engines };
}

export function upsertShareHistory(history, row) {
  const runs = (history && Array.isArray(history.runs) ? history.runs : []).filter((r) => r && r.runId && r.runId !== row.runId);
  runs.push(row);
  runs.sort((a, b) => (Date.parse(a.runAt || '') || 0) - (Date.parse(b.runAt || '') || 0));
  return { runs: runs.slice(-HISTORY_KEEP) };
}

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
