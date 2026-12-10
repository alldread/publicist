#!/usr/bin/env node
/**
 * newsletter.mjs: the newsletter side of the funnel (Beehiiv).
 *
 * People get on the list when THEY give an email (on the site or in a DM). This script never adds
 * anyone on its own. What it does:
 *
 *   check                              proves the key and the publication id work (read only)
 *   automations                        lists the publication's automations and whether each is live (read only)
 *   retry                              leads whose subscribe failed (status error or pending): writes a
 *                                      review page, one card per lead. Nothing is sent.
 *   retry --review <dir>               subscribes the leads approved on that page (each once, exactly as shown)
 *   mcp list | schema <tool> | call <tool> '<json>'
 *                                      Beehiiv's official MCP server from a shell (OAuth in the browser the
 *                                      first time). `call` runs READ tools only (get_, list_, search_); anything
 *                                      that changes the list or sends mail is done in Claude with the owner.
 *
 *   --dry-run   prints what would happen, sends nothing, works with no keys
 *   --client <slug>
 *
 * Keys: the env names brand.yaml newsletter.api_key_env and newsletter.publication_id_env give
 * (default BEEHIIV_API_KEY and BEEHIIV_PUBLICATION_ID). Never printed.
 */
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getKey, projectGet, wantsHelp } from '../../lib/env.mjs';
import { maskEmail, num } from './lib.mjs';
import { openDb, eq } from './db.mjs';
import { funnelContext, parseFlags, proposeRound, sendApproved, newReviewDir, log as mkLog, warn as mkWarn } from './common.mjs';

const log = mkLog('newsletter'), warn = mkWarn('newsletter');
const API = 'https://api.beehiiv.com/v2';
const TIMEOUT_MS = 10000;
export const MAX_TRIES = 5;

/** The key and publication id, by the names the brand gives. */
export function beehiivKeys(project) {
  const keyName = projectGet(project, 'newsletter.api_key_env', 'BEEHIIV_API_KEY');
  const pubName = projectGet(project, 'newsletter.publication_id_env', 'BEEHIIV_PUBLICATION_ID');
  return { apiKey: getKey(keyName), pubId: getKey(pubName), keyName, pubName };
}

const headers = (apiKey) => ({ Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' });

/** The subscribe request for one lead. Pure, so the tests can see exactly what would be sent. */
export function subscribePayload({ lead, magnet, site }) {
  const src = lead.source || 'site';
  const landing = magnet.landing || site || null;
  const payload = {
    email: lead.email,
    reactivate_existing: true,
    send_welcome_email: magnet.id === 'newsletter',
    utm_source: src,
    utm_medium: 'magnet',
    utm_campaign: magnet.id,
    ...(landing ? { referring_site: landing } : {}),
    // a confirm email first where the law asks for it (the site marks those leads double_opt)
    double_opt_override: lead.double_opt ? 'on' : 'not_set',
  };
  const ids = magnet.newsletter_automation_env ? getKey(magnet.newsletter_automation_env, '').split(',').map((s) => s.trim()).filter(Boolean) : [];
  if (ids.length) payload.automation_ids = ids;
  return payload;
}

/** Subscribe (or re subscribe) one person, then tag them magnet_<id>. */
export async function subscribe({ apiKey, pubId, payload, tag }) {
  const base = `${API}/publications/${encodeURIComponent(pubId)}/subscriptions`;
  try {
    const res = await fetch(base, { method: 'POST', headers: headers(apiKey), body: JSON.stringify(payload), signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return { ok: false, status: 'error', why: `HTTP ${res.status}` };
    const json = await res.json().catch(() => null);
    const id = json?.data?.id ?? null;
    const created = json?.data?.created;
    const status = typeof created === 'number' && Math.floor(Date.now() / 1000) - created > 120 ? 'exists' : 'subscribed';
    if (id && tag) {
      await fetch(`${base}/${encodeURIComponent(id)}/tags`, { method: 'POST', headers: headers(apiKey), body: JSON.stringify({ tags: [tag] }), signal: AbortSignal.timeout(TIMEOUT_MS) })
        .catch((e) => warn(`tag ${tag} failed: ${e.message}`));
    }
    return { ok: true, id, status };
  } catch (e) {
    return { ok: false, status: 'error', why: e.name === 'TimeoutError' ? 'timeout' : e.message };
  }
}

/** Enroll an existing subscriber in an automation (its trigger must be "Add by API"), then tag them. */
export async function enroll({ apiKey, pubId, email, automationId, tag }) {
  const pub = `${API}/publications/${encodeURIComponent(pubId)}`;
  try {
    const res = await fetch(`${pub}/automations/${encodeURIComponent(automationId)}/journeys`, {
      method: 'POST', headers: headers(apiKey), body: JSON.stringify({ email, double_opt_override: 'not_set' }), signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return { ok: false, why: res.status === 404 ? 'not a subscriber yet (or the automation has no live Add by API trigger)' : `HTTP ${res.status} ${body.slice(0, 120)}` };
    }
    const json = await res.json().catch(() => null);
    const sub = json?.data?.subscription_id;
    if (sub && tag) {
      await fetch(`${pub}/subscriptions/${encodeURIComponent(sub)}/tags`, { method: 'POST', headers: headers(apiKey), body: JSON.stringify({ tags: [tag] }), signal: AbortSignal.timeout(TIMEOUT_MS) })
        .catch((e) => warn(`tag ${tag} failed: ${e.message}`));
    }
    return { ok: true, journey: json?.data?.id || null };
  } catch (e) {
    return { ok: false, why: e.name === 'TimeoutError' ? 'timed out' : e.message };
  }
}

/** Which of these automations are live. Going live is a click in the Beehiiv editor; a draft holds its people. null = could not ask. */
export async function liveAutomations({ apiKey, pubId }, ids) {
  const live = new Set();
  for (const id of ids) {
    try {
      const res = await fetch(`${API}/publications/${encodeURIComponent(pubId)}/automations/${encodeURIComponent(id)}`, { headers: headers(apiKey), signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) return null;
      const json = await res.json();
      if (json?.data?.status === 'live') live.add(id);
    } catch { return null; }
  }
  return live;
}

/** Only tools that read. Everything else on the MCP server can change the list or send mail. */
export const isReadTool = (name) => /^(get|list|search|read|describe)_/i.test(String(name || ''));

async function mcpSession(fn) {
  const child = spawn('npx', ['-y', 'mcp-remote@latest', 'https://mcp.beehiiv.com/mcp'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const rl = readline.createInterface({ input: child.stdout });
  const pending = new Map(); let id = 0;
  const send = (method, params) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i, method, params }) + '\n'); });
  rl.on('line', (line) => { let m; try { m = JSON.parse(line); } catch { return; } if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } });
  const timer = setTimeout(() => { console.error('timeout (was the Beehiiv sign in page approved in the browser?)'); child.kill(); process.exit(2); }, 900000);
  try {
    await send('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'social-machine-funnel', version: '1.0' } });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    await fn(send);
  } finally { clearTimeout(timer); child.kill(); }
}

// --- command line ---------------------------------------------------------------------------------

const USAGE = `usage: node newsletter.mjs check | automations | retry [--review <dir>] | mcp list|schema <tool>|call <tool> '<json>'  [--dry-run] --client <slug>`;

async function main() {
  const { flags, pos } = parseFlags(process.argv.slice(2));
  const cmd = pos[0];
  if (!cmd || flags.help) { console.log(USAGE); return 0; }
  const DRY = !!flags['dry-run'];

  if (cmd === 'mcp') {
    const [, sub, tool, argsJson] = pos;
    if (sub === 'call' && !isReadTool(tool)) { console.error(`"${tool}" is not a read tool. Changes to the list, automations and sends are made in Claude with the owner watching, not from this script.`); return 1; }
    if (DRY) { log(`[dry-run] would start Beehiiv's MCP server and run ${sub}${tool ? ` ${tool}` : ''}`); return 0; }
    await mcpSession(async (send) => {
      if (sub === 'list') { const r = await send('tools/list', {}); for (const t of r.tools) console.log(`${t.name}${isReadTool(t.name) ? '' : '  (changes things)'}: ${(t.description || '').slice(0, 100)}`); }
      else if (sub === 'schema') { const r = await send('tools/list', {}); for (const t of r.tools) if (String(tool).split(',').includes(t.name)) console.log(JSON.stringify({ name: t.name, description: t.description, inputSchema: t.inputSchema }, null, 1)); }
      else if (sub === 'call') { const r = await send('tools/call', { name: tool, arguments: JSON.parse(argsJson || '{}') }); console.log(JSON.stringify(r, null, 1).slice(0, 40000)); }
      else console.error(USAGE);
    });
    return 0;
  }

  const ctx = await funnelContext();
  const keys = beehiivKeys(ctx.project);
  const need = () => { if (!keys.apiKey || !keys.pubId) { console.error(`${keys.keyName} / ${keys.pubName} are not set in the env file. The newsletter steps are off until they are.`); return false; } return true; };

  if (cmd === 'check') {
    if (DRY) { log(`[dry-run] would read publication info (${keys.apiKey ? 'key set' : 'key NOT set'})`); return 0; }
    if (!need()) return 2;
    const res = await fetch(`${API}/publications/${encodeURIComponent(keys.pubId)}`, { headers: headers(keys.apiKey), signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) { console.error(`Beehiiv answered HTTP ${res.status}`); return 1; }
    const j = await res.json();
    console.log(`publication: ${j?.data?.name || '?'} (works)`);
    return 0;
  }
  if (cmd === 'automations') {
    if (DRY) { log('[dry-run] would list automations'); return 0; }
    if (!need()) return 2;
    const res = await fetch(`${API}/publications/${encodeURIComponent(keys.pubId)}/automations?limit=100`, { headers: headers(keys.apiKey), signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) { console.error(`Beehiiv answered HTTP ${res.status}`); return 1; }
    for (const a of (await res.json())?.data || []) console.log(`${String(a.status || '?').padEnd(9)} ${a.id}  ${a.name || ''}`);
    return 0;
  }
  if (cmd === 'retry') {
    const db = openDb(ctx.project.slug);
    const byId = new Map(ctx.registry.magnets.map((m) => [m.id, m]));
    if (flags.review) {
      if (!DRY && !need()) return 2;
      const out = await sendApproved(path.resolve(flags.review), async (p) => {
        const r = await subscribe({ ...keys, payload: p.request, tag: `magnet_${p.magnet}` });
        const tries = (num(p.tries) || 0) + 1;
        const status = r.ok ? r.status : tries >= MAX_TRIES ? 'gave_up' : 'error';
        await db.patch('leads', eq('id', p.leadId), { newsletter_status: status, newsletter_tries: tries, ...(r.id ? { newsletter_id: r.id } : {}) });
        return r;
      }, { dryRun: DRY, say: log });
      log(`retry: ${out.sent.length} ${DRY ? 'would be ' : ''}subscribed, ${out.failed.length} failed, ${out.refused.length} refused, ${out.rejected.length} rejected on the page`);
      return out.failed.length ? 1 : 0;
    }
    const rows = (await db.select('leads', { query: `newsletter_status=in.(error,pending)&newsletter_tries=lt.${MAX_TRIES}&is_test=eq.false`, where: (l) => ['error', 'pending'].includes(l.newsletter_status) && (num(l.newsletter_tries) || 0) < MAX_TRIES && !l.is_test }));
    if (!rows.length) { log('retry: nobody waiting'); return 0; }
    const items = [];
    for (const lead of rows) {
      const magnet = byId.get(lead.magnet);
      if (!magnet) { warn(`lead ${lead.id}: unknown magnet "${lead.magnet}", left alone`); continue; }
      const request = subscribePayload({ lead, magnet, site: ctx.registry.site });
      items.push({
        id: `lead-${String(lead.id).replace(/[^A-Za-z0-9_-]/g, '')}`,
        title: `Add ${maskEmail(lead.email)} to the newsletter`,
        format: `Newsletter subscribe, try ${(num(lead.newsletter_tries) || 0) + 1}`,
        summary: `They asked for "${magnet.label}" on ${String(lead.created_at || '').slice(0, 10)} but the subscribe failed${lead.newsletter_status === 'pending' ? ' to finish' : ''}. Approve to try again${request.automation_ids ? ' (this also starts its follow up emails)' : ''}.`,
        payload: { leadId: lead.id, magnet: magnet.id, tries: lead.newsletter_tries || 0, request },
      });
    }
    if (!items.length) return 0;
    if (DRY) { for (const i of items) log(`[dry-run] would ask about: ${i.title}`); return 0; }
    const dir = newReviewDir(ctx.dir, ctx.clock, 'newsletter-retry');
    const r = proposeRound(dir, { client: ctx.project.data.brand_name || ctx.project.data.name || ctx.project.slug, dateline: `Newsletter retries ${ctx.clock.ymd()}`, note: 'These people gave their email but the newsletter did not take it. Approve the ones to try again, then Submit.', items });
    log(`retry: ${r.count} to review. Open the page: ${r.serve}\nAfter Submit: node newsletter.mjs retry --review "${dir}" --client ${ctx.project.slug}`);
    return 0;
  }
  console.error(USAGE);
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (wantsHelp()) { console.log(USAGE); process.exit(0); }
  main().then((c) => process.exit(c)).catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
}
