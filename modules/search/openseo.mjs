import { getKey, projectKey } from '../../lib/env.mjs';

export const FREE_TOOLS = Object.freeze(['list_saved_keywords', 'get_search_console_performance', 'get_rank_tracker',
  'get_rank_history', 'submit_indexnow_urls', 'estimate_rank_tracker_cost', 'whoami', 'list_projects',
  'get_ai_visibility_results', 'get_ai_visibility_answer', 'get_ai_visibility_sources', 'get_ai_visibility_trend']);
export const PAID_TOOLS = Object.freeze(['get_serp_results', 'run_rank_tracker']);

export const mcpUrl = () => getKey('OPENSEO_MCP_URL', 'http://localhost:3001/mcp');

export function openseoProject(project) {
  try { return projectKey(project, 'search.openseo.project_env'); } catch { return ''; }
}
export function openseoTracker(project) {
  try { return projectKey(project, 'search.openseo.tracker_env'); } catch { return ''; }
}

export function parseMcpBody(text) {
  try { return JSON.parse(text); } catch { }
  for (const d of String(text).split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).reverse()) {
    try { return JSON.parse(d); } catch { }
  }
  return null;
}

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
