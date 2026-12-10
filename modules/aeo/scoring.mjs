/**
 * scoring.mjs: the pure parts of the AEO race check. No network, no files, no clock of its own.
 *
 *   queriesFrom(data)          the brand's target questions from brand.yaml (aeo.queries), checked
 *   weeklySample(queries, ms)  a third of them, the same third all week, all of them every three weeks
 *   detector(brand)            a quick "does the brand appear at all" test for a raw answer
 *   judgePrompt(brand, items)  the grading prompt for the judge model
 *   parseVerdicts(raw, known)  the judge's reply, parsed and checked (the AEO scoring parser)
 *   countVerdicts, movement, buildReport, logSection
 *
 * The four verdicts, best first:
 *   Recommended  the brand is THE answer or the top pick
 *   Considered   named as one of several contenders
 *   Mentioned    appears in passing, not positioned
 *   Absent       not in the answer at all
 */
import { nameMatcher, domainMatcher } from './ai-share.mjs';

export const VERDICTS = Object.freeze(['Recommended', 'Considered', 'Mentioned', 'Absent']);
export const RANK = Object.freeze({ Absent: 0, Mentioned: 1, Considered: 2, Recommended: 3 });
export const ENGINES = Object.freeze({
  'gpt-live': { label: 'ChatGPT with web search (OpenAI API)', key: 'OPENAI_API_KEY' },
  'gpt-memory': { label: 'ChatGPT from memory, no search (OpenAI API)', key: 'OPENAI_API_KEY' },
  'claude-live': { label: 'Claude with web search (Claude Code)', key: null },
  'pplx-live': { label: 'Perplexity (sonar-pro)', key: 'PPLX_API_KEY' },
  'gemini-live': { label: 'Gemini with Google Search', key: 'GEMINI_API_KEY' },
});

/**
 * The target questions. Each entry in aeo.queries is
 *   { id, category, text, keywords?, showcase? }
 * id is a STABLE number: never renumber a question you keep, or the trend breaks. A new question
 * gets a new id; a retired one is removed. category is a key of aeo.categories (or any word).
 */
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

/** A third of the questions, picked by week number, so every question is asked once every three weeks. */
export function weeklySample(queries, nowMs = Date.now()) {
  const week = Math.floor(Math.floor(nowMs / 86_400_000) / 7);
  const offset = week % 3;
  return queries.filter((_, i) => i % 3 === offset);
}

/** A fast pre-check for a raw answer: does any name, alias or own domain appear? The judge decides the verdict. */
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

/** The grading instructions. The judge sees only the answers and these words, never the brand's own notes. */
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

/**
 * Parse the judge's reply. Finds the JSON array even with prose or code fences around it,
 * normalizes the verdict's case, and keeps only rows that are (a) one of the four verdicts and
 * (b) a question and engine pair that was actually asked (`known`, a Set of "q|engine").
 * Returns { rows, dropped } where dropped says why each bad row was left out.
 */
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

/**
 * The first JSON array in a text, even with prose, code fences or a stray bracket around it:
 * tries each "[" from the left against each "]" from the right until one parses.
 */
export function firstJsonArray(text) {
  const opens = [], closes = [];
  for (let i = 0; i < text.length; i++) { if (text[i] === '[') opens.push(i); else if (text[i] === ']') closes.push(i); }
  for (const s of opens.slice(0, 20)) {
    for (let k = closes.length - 1, tries = 0; k >= 0 && tries < 40; k--, tries++) {
      const e = closes[k];
      if (e <= s) break;
      try { const v = JSON.parse(text.slice(s, e + 1)); if (Array.isArray(v)) return v; } catch { /* next */ }
    }
  }
  return null;
}

export function countVerdicts(rows) {
  const c = { Recommended: 0, Considered: 0, Mentioned: 0, Absent: 0 };
  for (const r of rows || []) if (c[r.verdict] != null) c[r.verdict]++;
  return c;
}

/** A single number for a set of answers: 0 (absent everywhere) to 100 (recommended everywhere). */
export function visibilityScore(rows) {
  const rs = (rows || []).filter((r) => RANK[r.verdict] != null);
  if (!rs.length) return null;
  return Math.round((rs.reduce((n, r) => n + RANK[r.verdict], 0) / (rs.length * 3)) * 100);
}

/** Which answers moved up or down between two runs, on question and engine pairs present in both. */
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

/**
 * The report for one run. `runs` is [{ date, label, rows }] oldest first; the last one is the run
 * reported on. Showcase questions get their newest verdicts even when this week's sample skipped them.
 */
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

/** Who the engines picked instead, most often first (from the judge's "winner" notes on answers the brand did not win). */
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

/** One dated section of the race log (Markdown table plus a summary line). */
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
