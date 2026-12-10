#!/usr/bin/env node
/**
 * manychat.mjs: ManyChat for the brand's Instagram comment keyword flows.
 *
 * ManyChat's API cannot create flows, triggers or keywords: the flows are built in ManyChat's editor
 * (rules/manychat-flows.md is the recipe). This script checks the account, records each flow's id,
 * creates the tags and fields the flows use, and fills Instagram usernames onto DM and lead rows.
 *
 *   whoami                           page info (proves the key works)
 *   flows                            lists flows; records the id of each "<prefix> <KEYWORD>" flow in
 *                                    <brand folder>/funnel/flows.json
 *   tags | fields                    lists tags or custom fields
 *   setup                            creates the missing tags and fields (safe to run again)
 *   subscriber <id>                  one subscriber's info
 *   enrich [--limit n]               fills ig_username on DM and lead rows that lack it (read from ManyChat)
 *
 * Actions that reach a real person (ManyChat may send a message when a tag or field changes, and a
 * flow IS a message). Each needs the owner's OK on the review page first:
 *   send-flow <subscriber> <flow_ns> [--note "why"]   first run: writes a review card, sends nothing
 *   tag <subscriber> <tag>                              same
 *   set-field <subscriber> <field> <value>              same
 *   ... --review <dir>                                  after Submit: does what was approved, once
 *
 *   --dry-run   nothing written or sent anywhere; works with no key
 *   --json      raw API data for the read commands
 *   --client <slug>
 *
 * Key: the env name brand.yaml funnel.manychat.api_key_env gives (default MANYCHAT_API_KEY). The API
 * needs ManyChat Pro. Exit codes: 0 ok, 1 error, 2 key missing.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getKey, projectGet, wantsHelp } from '../../lib/env.mjs';
import { openDb, and, eq } from './db.mjs';
import { funnelContext, parseFlags, writeJsonAtomic, readJson, proposeRound, sendApproved, newReviewDir, log as mkLog, warn as mkWarn } from './common.mjs';

const log = mkLog('manychat'), warn = mkWarn('manychat');
const BASE = 'https://api.manychat.com/fb/';
const ENRICH_RPS = 8;       // ManyChat allows 10 requests a second; stay under it
const ENRICH_MAX = 300;     // per run

/** Tags and fields every flow relies on (setup creates the missing ones). Per magnet: kw_<id>, and optin_<id> when gated. */
export const BASE_TAGS = ['followed', 'qualified', 'soft_invite_sent'];
export const FIELDS = [
  { name: 'last_magnet', type: 'text', description: 'Last magnet id sent by DM' },
  { name: 'last_keyword', type: 'text', description: 'Last comment keyword that fired' },
  { name: 'magnet_count', type: 'number', description: 'How many magnets this person has asked for' },
  { name: 'site_email', type: 'text', description: 'Email given on the site' },
  { name: 'last_follow', type: 'text', description: 'Follow answer in the DM: yes or no' },
  { name: 'dm_unlock_url', type: 'text', description: 'Link the site hands back after an email typed in the DM' },
];

/** The tags setup wants for this registry. */
export function wantedTags(registry) {
  const out = [...BASE_TAGS];
  for (const m of registry.magnets) { if (!m.keyword) continue; out.push(`kw_${m.id}`); if (m.gated) out.push(`optin_${m.id}`); }
  return out;
}

/** Match "<prefix> <KEYWORD>" flow names to magnets: returns { found: {id: ns}, missing: [flow names] }. */
export function matchFlows(flows, registry) {
  const byName = new Map(flows.map((f) => [String(f.name || '').trim().toUpperCase(), f.ns ?? f.id]));
  const found = {}, missing = [];
  for (const m of registry.magnets) {
    if (!m.keyword) continue;
    const ns = byName.get(String(m.flowName).toUpperCase());
    if (ns) found[m.id] = ns; else missing.push(m.flowName);
  }
  return { found, missing };
}

/** Find an Instagram username anywhere in a subscriber/getInfo payload. */
export function igUsernameFrom(data) {
  if (!data || typeof data !== 'object') return null;
  for (const [k, v] of Object.entries(data)) {
    if (/^(ig_username|instagram_username)$/i.test(k) && typeof v === 'string' && v.trim()) return v.trim().replace(/^@/, '').toLowerCase();
  }
  for (const [k, v] of Object.entries(data)) {
    if (/ig_username|instagram_username/i.test(k) && typeof v === 'string' && v.trim()) return v.trim().replace(/^@/, '').toLowerCase();
  }
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// ManyChat types subscriber_id as a number in POST bodies; rows store it as text.
const subId = (id) => (/^\d+$/.test(String(id)) ? Number(id) : id);

function client(apiKey) {
  async function mc(method, endpoint, { query, body } = {}) {
    const url = new URL(endpoint, BASE);
    for (const [k, v] of Object.entries(query || {})) if (v != null) url.searchParams.set(k, String(v));
    const res = await fetch(url, { method, headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let j; try { j = JSON.parse(text); } catch { j = { status: 'error', message: text.slice(0, 300) }; }
    if (!res.ok || j.status === 'error') throw new Error(`manychat ${method} ${endpoint} ${res.status}: ${j.message || j.details?.messages?.join('; ') || text.slice(0, 300)}`);
    return j.data ?? j;
  }
  return { get: (e, q) => mc('GET', e, { query: q }), post: (e, b) => mc('POST', e, { body: b }) };
}

const USAGE = `usage: node manychat.mjs <command> [args] [--dry-run] [--json] --client <slug>
  whoami | flows | tags | fields | setup | subscriber <id> | enrich [--limit n]
  send-flow <subscriber> <flow_ns> | tag <subscriber> <tag> | set-field <subscriber> <field> <value>
     (these three reach a real person: the first run writes a review card; run again with --review <dir> after Submit)`;

async function main() {
  const { flags, pos } = parseFlags(process.argv.slice(2), ['json']);
  const cmd = pos[0];
  if (!cmd || flags.help) { console.log(USAGE); return cmd ? 0 : 1; }
  const DRY = !!flags['dry-run'];
  const ctx = await funnelContext();
  const keyName = projectGet(ctx.project, 'funnel.manychat.api_key_env', 'MANYCHAT_API_KEY');
  const apiKey = getKey(keyName);
  const api = () => { if (!apiKey) { console.error(`${keyName} is not set in the env file (ManyChat Pro, Settings, API).`); process.exit(2); } return client(apiKey); };
  const brand = ctx.project.data.brand_name || ctx.project.data.name || ctx.project.slug;

  // --- the three that reach a person ---
  if (['send-flow', 'tag', 'set-field'].includes(cmd)) {
    if (flags.review) {
      const out = await sendApproved(path.resolve(flags.review), async (p) => {
        const c = api();
        if (p.action === 'send-flow') await c.post('sending/sendFlow', { subscriber_id: subId(p.subscriber), flow_ns: p.flow });
        else if (p.action === 'tag') await c.post('subscriber/addTagByName', { subscriber_id: subId(p.subscriber), tag_name: p.tag });
        else await c.post('subscriber/setCustomFieldByName', { subscriber_id: subId(p.subscriber), field_name: p.field, field_value: p.value });
        return { ok: true };
      }, { dryRun: DRY, say: log });
      return out.failed.length ? 1 : 0;
    }
    const [, sub, a, ...rest] = pos;
    if (!sub || !a || (cmd === 'set-field' && !rest.length)) { console.error(USAGE); return 1; }
    const value = rest.join(' ');
    const payload = cmd === 'send-flow' ? { action: cmd, subscriber: sub, flow: a }
      : cmd === 'tag' ? { action: cmd, subscriber: sub, tag: a }
        : { action: cmd, subscriber: sub, field: a, value: /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : value };
    const what = cmd === 'send-flow' ? `Send flow ${a}` : cmd === 'tag' ? `Add tag ${a}` : `Set ${a} to ${JSON.stringify(payload.value)}`;
    if (DRY) { log(`[dry-run] would ask the owner: ${what} for subscriber ${sub}`); return 0; }
    const dir = newReviewDir(ctx.dir, ctx.clock, `manychat-${cmd}`);
    const r = proposeRound(dir, { client: brand, dateline: `ManyChat ${ctx.clock.ymd()}`, note: 'A ManyChat action that can message a real person. Approve it only if this person should get it.',
      items: [{ id: `mc-${cmd}-${String(sub).replace(/[^A-Za-z0-9]/g, '')}`, title: `${what} for subscriber ${sub}`, format: 'ManyChat', summary: flags.note ? String(flags.note) : (cmd === 'send-flow' ? 'Sends the whole flow as a DM. It only arrives inside the 24 hour window after the person last wrote.' : 'May start a ManyChat rule that sends a message.'), payload }] });
    log(`waiting for your OK. Open: ${r.serve}\nAfter Submit: node manychat.mjs ${cmd} --review "${dir}" --client ${ctx.project.slug}`);
    return 0;
  }

  if (cmd === 'whoami') {
    if (DRY && !apiKey) { log(`[dry-run] would call page/getInfo (${keyName} is not set)`); return 0; }
    const info = await api().get('page/getInfo');
    if (flags.json) { console.log(JSON.stringify(info, null, 2)); return 0; }
    console.log(`Page:  ${info.name ?? '?'}${info.username ? ` (@${info.username})` : ''}`);
    if ('is_pro' in info) console.log(`Pro:   ${info.is_pro ? 'yes' : 'NO (the API and External Request need Pro)'}`);
    return 0;
  }
  if (cmd === 'flows') {
    if (DRY && !apiKey) { log('[dry-run] would list flows and record the ids'); return 0; }
    const data = await api().get('page/getFlows');
    const flows = Array.isArray(data) ? data : (data.flows || []);
    if (flags.json) console.log(JSON.stringify(data, null, 2));
    else for (const f of flows) console.log(`${String(f.name || '').padEnd(28)} ${f.ns ?? f.id}`);
    const { found, missing } = matchFlows(flows, ctx.registry);
    if (missing.length) console.log(`No flow yet for: ${missing.join(', ')} (build them from rules/manychat-flows.md)`);
    const before = readJson(ctx.flowsFile, {}) || {};
    const next = { ...before, ...found };
    if (JSON.stringify(next) === JSON.stringify(before)) { console.log('flow ids already recorded.'); return 0; }
    if (DRY) { log(`[dry-run] would record ${Object.keys(found).length} flow id(s) in ${ctx.flowsFile}`); return 0; }
    writeJsonAtomic(ctx.flowsFile, next);
    console.log(`recorded ${Object.keys(found).length} flow id(s) in ${ctx.flowsFile}`);
    return 0;
  }
  if (cmd === 'tags' || cmd === 'fields') {
    if (DRY && !apiKey) { log(`[dry-run] would list ${cmd}`); return 0; }
    const data = await api().get(cmd === 'tags' ? 'page/getTags' : 'page/getCustomFields');
    const list = Array.isArray(data) ? data : (data[cmd] || []);
    if (flags.json) console.log(JSON.stringify(list, null, 2));
    else for (const t of list) console.log(`${String(t.id).padEnd(12)} ${t.name}${t.type ? `  ${t.type}` : ''}`);
    return 0;
  }
  if (cmd === 'setup') {
    const want = wantedTags(ctx.registry);
    if (DRY && !apiKey) { log(`[dry-run] would make sure these tags exist: ${want.join(', ')}; and these fields: ${FIELDS.map((f) => f.name).join(', ')}`); return 0; }
    const c = api();
    const have = new Set(((d) => (Array.isArray(d) ? d : d.tags || []))(await c.get('page/getTags')).map((t) => String(t.name).toLowerCase()));
    const haveF = new Set(((d) => (Array.isArray(d) ? d : d.fields || []))(await c.get('page/getCustomFields')).map((f) => String(f.name).toLowerCase()));
    let made = 0, failed = 0;
    for (const name of want) {
      if (have.has(name.toLowerCase())) continue;
      if (DRY) { log(`[dry-run] would create tag ${name}`); made++; continue; }
      try { await c.post('page/createTag', { name }); log(`created tag ${name}`); made++; } catch (e) { failed++; warn(`tag ${name}: ${e.message}`); }
      await sleep(150);
    }
    for (const f of FIELDS) {
      if (haveF.has(f.name.toLowerCase())) continue;
      if (DRY) { log(`[dry-run] would create field ${f.name}`); made++; continue; }
      try { await c.post('page/createCustomField', { caption: f.name, type: f.type, description: f.description }); log(`created field ${f.name}`); made++; } catch (e) { failed++; warn(`field ${f.name}: ${e.message}`); }
      await sleep(150);
    }
    log(`setup: ${made} ${DRY ? 'to create' : 'created'}, ${failed} failed`);
    return failed ? 1 : 0;
  }
  if (cmd === 'subscriber') {
    if (!pos[1]) { console.error(USAGE); return 1; }
    const d = await api().get('subscriber/getInfo', { subscriber_id: pos[1] });
    if (flags.json) { console.log(JSON.stringify(d, null, 2)); return 0; }
    console.log(`id: ${d.id ?? pos[1]}\nig_username: ${igUsernameFrom(d) ?? '(none)'}\ntags: ${(d.tags || []).map((t) => t.name).join(', ')}`);
    return 0;
  }
  if (cmd === 'enrich') {
    const limit = Math.max(1, Math.min(ENRICH_MAX, Number(flags.limit) || ENRICH_MAX));
    const db = openDb(ctx.project.slug);
    const pending = new Map();
    for (const t of ['dms', 'leads']) {
      const rows = await db.select(t, { query: 'mc_user_id=not.is.null&ig_username=is.null', where: (r) => r.mc_user_id && !r.ig_username });
      for (const r of rows) { if (!pending.has(r.mc_user_id)) pending.set(r.mc_user_id, new Set()); pending.get(r.mc_user_id).add(t); }
    }
    const ids = [...pending.keys()].slice(0, limit);
    if (!ids.length) { log('enrich: nothing to fill'); return 0; }
    if (DRY && !apiKey) { log(`[dry-run] would look up ${ids.length} ManyChat user(s)`); return 0; }
    const c = api();
    let filled = 0;
    for (const id of ids) {
      const started = Date.now();
      try {
        const ig = igUsernameFrom(await c.get('subscriber/getInfo', { subscriber_id: id }));
        if (ig) for (const t of pending.get(id)) {
          if (DRY) log(`[dry-run] would set ${t}.ig_username for one ManyChat user`);
          else await db.patch(t, and(eq('mc_user_id', id), { filter: 'ig_username=is.null', where: (r) => !r.ig_username }), { ig_username: ig });
        }
        if (ig) filled++;
      } catch (e) { warn(`${id}: ${e.message}`); }
      const wait = Math.ceil(1000 / ENRICH_RPS) - (Date.now() - started);
      if (wait > 0) await sleep(wait);
    }
    log(`enrich: ${filled} of ${ids.length} filled${DRY ? ' (dry run, nothing written)' : ''}`);
    return 0;
  }
  console.error(`unknown command "${cmd}"\n${USAGE}`);
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (wantsHelp()) { console.log(USAGE); process.exit(0); }
  main().then((c) => process.exit(c)).catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
}
