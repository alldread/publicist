/**
 * openseo.mjs: one small client for a self hosted OpenSEO (or any server that speaks the same MCP
 * tools over JSON-RPC). OpenSEO is OPTIONAL: every caller treats
 * "not set up" and "not running" as "no data" and carries on.
 *
 * What it adds: Google results for a phrase, saved keywords with monthly volumes, a rank tracker,
 * Search Console numbers, IndexNow pings and (for the AEO module) AI answer tracking.
 * Cost: reads of OpenSEO's own database are free. get_serp_results (about 5 credits per phrase) and
 * run_rank_tracker (a few thousand credits per run for ~80 phrases) spend DataForSEO credits that
 * you buy. Paid tools must be asked for with { paid: true }; tests never call any of this.
 *
 * Settings (all optional):
 *   OPENSEO_MCP_URL                   the server's MCP address (default http://localhost:3001/mcp)
 *   OPENSEO_MCP_TOKEN                 a bearer token, only if your server asks for one
 *   search.openseo.project_env        brand.yaml: NAME of the env variable holding the OpenSEO project id
 *   search.openseo.tracker_env        brand.yaml: NAME of the env variable holding the rank tracker id
 */
import { getKey, projectKey } from '../../lib/env.mjs';

export const FREE_TOOLS = Object.freeze(['list_saved_keywords', 'get_search_console_performance', 'get_rank_tracker',
  'get_rank_history', 'submit_indexnow_urls', 'estimate_rank_tracker_cost', 'whoami', 'list_projects',
  'get_ai_visibility_results', 'get_ai_visibility_answer', 'get_ai_visibility_sources', 'get_ai_visibility_trend']);
export const PAID_TOOLS = Object.freeze(['get_serp_results', 'run_rank_tracker']);

export const mcpUrl = () => getKey('OPENSEO_MCP_URL', 'http://localhost:3001/mcp');

/** The OpenSEO project id for a brand ('' when the brand has not set one). */
export function openseoProject(project) {
  try { return projectKey(project, 'search.openseo.project_env'); } catch { return ''; }
}
export function openseoTracker(project) {
  try { return projectKey(project, 'search.openseo.tracker_env'); } catch { return ''; }
}

/** Parse an MCP answer: plain JSON, or server sent events with data: lines (the last parseable one wins). */
export function parseMcpBody(text) {
  try { return JSON.parse(text); } catch { /* maybe SSE */ }
  for (const d of String(text).split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).reverse()) {
    try { return JSON.parse(d); } catch { /* next */ }
  }
  return null;
}

/**
 * Call one tool. Returns the tool's structured content (or the JSON in its text content).
 * Throws when the tool is paid and { paid: true } was not passed, or when the server answers with an error.
 */
export async function openseoCall(name, args = {}, { paid = false, timeoutMs = 120000, url = mcpUrl() } = {}) {
  if (PAID_TOOLS.includes(name) && !paid) throw new Error(`${name} spends OpenSEO credits; the caller must ask for it with { paid: true }`);
  if (!PAID_TOOLS.includes(name) && !FREE_TOOLS.includes(name)) throw new Error(`${name} is not on this module's list of OpenSEO tools`);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      ...(getKey('OPENSEO_MCP_TOKEN') ? { Authorization: `Bearer ${getKey('OPENSEO_MCP_TOKEN')}` } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method: 'tools/call', params: { name, arguments: args } }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const raw = await res.text();
  if (/gsc_oauth_not_configured/.test(raw)) return { notConnected: true };
  const body = parseMcpBody(raw), r = (body && body.result) || {};
  if (!body || body.error || r.isError) throw new Error(`${name}: ${JSON.stringify((body && body.error) || r.content || `HTTP ${res.status}`).slice(0, 300)}`);
  if (r.structuredContent) return r.structuredContent;
  const text = (r.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  try { return JSON.parse(text); } catch { return { text }; }
}
