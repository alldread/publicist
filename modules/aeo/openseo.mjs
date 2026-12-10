/**
 * openseo.mjs: OPTIONAL. Read what the real ChatGPT and Gemini apps and Google AI Overviews said,
 * from an OpenSEO AI visibility tracker you set up yourself.
 *
 * Why: the race check (aeo-check.mjs run) asks the developer APIs. They are close to the apps
 * people use but not the same, they cannot see Google AI Overviews, and they keep no record of
 * which pages an answer quoted. OpenSEO asks the real apps on a schedule and keeps the sources.
 *
 * FREE READS ONLY. This file calls get_ai_visibility_results, get_ai_visibility_answer,
 * get_ai_visibility_sources and get_ai_visibility_trend. It never calls a tool that runs a check,
 * changes a schedule, saves a tracker or estimates a cost: those spend money or change your setup.
 * Set the tracker up (and its schedule) in OpenSEO itself.
 *
 * Settings:
 *   OPENSEO_MCP_URL     the OpenSEO MCP address (default http://localhost:3001/mcp, a self hosted copy)
 *   OPENSEO_MCP_TOKEN   only if your OpenSEO asks for a bearer token
 *   brand.yaml aeo.openseo.project_env   the NAME of the env variable holding the OpenSEO project id
 *
 * Nothing set up, or OpenSEO not running: every function returns null and says why once.
 */
import { getKey, projectKey } from '../../lib/env.mjs';
import { brandIdentity, judgeObservations, competitorNames, watchList, nameMatcher, bareDomain, domainMatcher } from './ai-share.mjs';

const TIMEOUT_MS = 20_000;
const RESULT_PAGES = 20;
const ANSWER_BATCH = 6;

export const unreachable = (e) => /fetch failed|ECONNREFUSED|abort|timeout|ENOTFOUND/i.test(String(e && (e.cause?.code || e.message || e)));

export function openseoProject(project) {
  try { return projectKey(project, 'aeo.openseo.project_env') || ''; } catch { return ''; }
}

export async function mcpCall(name, args) {
  const url = getKey('OPENSEO_MCP_URL', 'http://localhost:3001/mcp');
  const token = getKey('OPENSEO_MCP_TOKEN');
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method: 'tools/call', params: { name, arguments: args } }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`OpenSEO ${name} HTTP ${res.status}`);
  const body = parseMcpBody(text);
  if (!body) throw new Error(`OpenSEO ${name} answered something that is not JSON`);
  if (body.error) throw new Error(`OpenSEO ${name}: ${String(body.error.message || 'error').slice(0, 160)}`);
  const r = body.result || {};
  if (r.isError) throw new Error(`OpenSEO ${name}: ${String((r.content && r.content[0] && r.content[0].text) || 'tool error').slice(0, 160)}`);
  const sc = r.structuredContent || {};
  return sc.data || sc;
}

/** Plain JSON, or a server sent event stream whose data: lines carry the JSON (the last one that parses). */
export function parseMcpBody(text) {
  try { return JSON.parse(text); } catch { /* an event stream */ }
  const data = String(text).split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).filter(Boolean);
  for (const d of data.reverse()) { try { return JSON.parse(d); } catch { /* next */ } }
  return null;
}

/** Every observation of the newest run and every readable answer. Throws when there is nothing yet. */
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
      catch { unread++; } // judged from the tracker's own flags instead
    }));
  }
  return { runId, run, obs, answers, unread };
}

/**
 * The summary the search brief and the AEO report show: per app, how many answers named the brand
 * or quoted its sites, who got named instead, which sites get quoted, the week on week trend.
 * Question text is shown only for questions marked `showcase: true` in aeo.queries; the rest are
 * carried by their number. Returns null when OpenSEO is not set up or not running (never throws).
 */
export async function openseoSection(project, { log = (m) => console.error(m) } = {}) {
  const P = openseoProject(project);
  if (!P) { log('[aeo] OpenSEO is not set up for this brand (aeo.openseo.project_env); the real app section is left out'); return null; }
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
    } catch { /* the trend is optional */ }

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
