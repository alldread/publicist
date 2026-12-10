import fs from 'node:fs';
import path from 'node:path';
import { loadProject, projectGet, cacheDir, makeClock, defaultZone, readJson, writeJsonAtomic } from '../../lib/env.mjs';
import { openReview, readApproval, requireApproved, markUsed, serveHint } from '../publish/approval.mjs';

export const SOURCES = ['ig', 'fb', 'tt', 'yt', 'li', 'x', 'th', 'dm', 'bio', 'blog', 'email', 'podcast', 'tools', 'event', 'test'];

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const KEYWORD_RE = /^[A-Z0-9]{3,30}$/;

export function buildRegistry(data = {}, flows = {}) {
  const funnel = data.funnel || {};
  const site = String(funnel.link_origin || data.site || '').replace(/\/$/, '');
  const mode = funnel.links === 'direct' ? 'direct' : 'go';
  const prefix = String(funnel.manychat?.flow_prefix || 'SM').trim();
  const problems = [];
  const abs = (u) => {
    if (u == null || u === '') return null;
    const s = String(u);
    if (/^https?:\/\//i.test(s)) return s;
    if (s.startsWith('/')) return site ? `${site}${s}` : s;
    return null;
  };
  const entries = [
    ...(Array.isArray(data.lead_magnets) ? data.lead_magnets : []).map((m) => ({ ...m, _kind: 'magnet' })),
    ...(Array.isArray(funnel.link_only) ? funnel.link_only : []).map((m) => ({ ...m, _kind: 'link' })),
  ];
  const seen = new Set(), seenKw = new Map();
  const magnets = [];
  for (const e of entries) {
    const id = String(e.id || '').trim();
    if (!ID_RE.test(id)) { problems.push(`a ${e._kind === 'link' ? 'funnel.link_only' : 'lead_magnets'} entry has a bad id ${JSON.stringify(e.id)} (lowercase letters, digits and dashes)`); continue; }
    if (seen.has(id)) { problems.push(`id "${id}" is used twice`); continue; }
    seen.add(id);
    const keyword = e.keyword ? String(e.keyword).trim().toUpperCase() : null;
    if (keyword && !KEYWORD_RE.test(keyword)) problems.push(`${id}: keyword "${keyword}" should be one word of 3 to 30 letters or digits`);
    if (keyword && GENERIC_WORDS.has(keyword.toLowerCase())) problems.push(`${id}: keyword "${keyword}" is an everyday word and will fire on ordinary comments; pick a brand word`);
    if (keyword && seenKw.has(keyword)) problems.push(`${id}: keyword "${keyword}" is also used by ${seenKw.get(keyword)}`);
    if (keyword) seenKw.set(keyword, id);
    const extra = (Array.isArray(e.keywords) ? e.keywords : []).map((k) => String(k).trim().toLowerCase()).filter(Boolean);
    const landing = abs(e.landing_url ?? e.landing);
    const dest = abs(e.dest);
    if (!landing && !dest) problems.push(`${id}: needs a landing_url (a page on the site) or a dest (an outside page)`);
    const { _kind, ...rest } = e;
    magnets.push({
      ...rest,
      id,
      kind: _kind,
      keyword,
      keywords: keyword ? [...new Set([keyword.toLowerCase(), ...extra])] : extra,
      landing,
      dest,
      gated: e.gated === true,
      label: String(e.label || id),
      flowName: keyword ? String(e.manychat_flow || `${prefix} ${keyword}`) : null,
      flowNs: (flows && flows[id]) || null,
    });
  }
  return { site, mode, magnets, problems };
}

export const GENERIC_WORDS = new Set(['episode', 'tool', 'tools', 'score', 'gap', 'ready', 'call', 'link', 'send', 'yes', 'info', 'more', 'me', 'please', 'want', 'free', 'guide', 'dm', 'hi', 'hello', 'stop']);

export const isTemplateToken = (v) => /^\{\{[^{}]+\}\}$/.test(String(v || ''));

export function goUrl(site, slug, { src, kw, post, mc, out } = {}) {
  if (!site) throw new Error('goUrl needs the site origin (brand.yaml site)');
  if (!ID_RE.test(String(slug || ''))) throw new Error(`goUrl: bad slug ${JSON.stringify(slug)}`);
  if (!SOURCES.includes(src)) throw new Error(`goUrl: src must be one of ${SOURCES.join(' ')}`);
  const q = new URLSearchParams();
  q.set('src', src);
  if (kw) q.set('kw', String(kw).toUpperCase());
  if (post) q.set('post', String(post).slice(0, 120));
  let tail = '';
  if (mc) { if (isTemplateToken(mc)) tail = `&mc=${mc}`; else q.set('mc', String(mc)); }
  return `${String(site).replace(/\/$/, '')}/go/${slug}${out ? '/out' : ''}?${q.toString()}${tail}`;
}

export function utmUrl(base, id, { src, kw, post, mc } = {}) {
  if (!base) throw new Error(`utmUrl: "${id}" has no page to link to`);
  if (!SOURCES.includes(src)) throw new Error(`utmUrl: src must be one of ${SOURCES.join(' ')}`);
  const u = new URL(base);
  u.searchParams.set('utm_source', src);
  u.searchParams.set('utm_medium', src === 'email' ? 'email' : src === 'dm' ? 'dm' : 'social');
  u.searchParams.set('utm_campaign', id);
  if (post) u.searchParams.set('utm_content', String(post).slice(0, 120));
  if (kw) u.searchParams.set('utm_term', String(kw).toUpperCase());
  let s = u.toString();
  if (mc) s += isTemplateToken(mc) ? `&mc=${mc}` : `&mc=${encodeURIComponent(mc)}`;
  return s;
}

export function trackedUrl(registry, id, opts = {}) {
  const m = registry.magnets.find((x) => x.id === id);
  if (!m) throw new Error(`unknown link "${id}". Known: ${registry.magnets.map((x) => x.id).join(', ')}`);
  if (opts.out && !m.dest) throw new Error(`"${id}" has no outside page (dest), so it has no /out hop`);
  if (registry.mode === 'go') return goUrl(registry.site, id, opts);
  return utmUrl(opts.out || !m.landing ? m.dest : m.landing, id, opts);
}

export function dmLinks(registry) {
  return registry.magnets.filter((m) => m.keyword).map((m) => ({ id: m.id, keyword: m.keyword, flow: m.flowName, url: trackedUrl(registry, m.id, { src: 'dm', kw: m.keyword, mc: '{{user_id}}' }) }));
}

const fold = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function matchKeyword(text, magnets) {
  if (!text) return null;
  const words = fold(text).replace(/[^a-z0-9]+/g, ' ').trim();
  if (!words) return null;
  const padded = ` ${words} `;
  const compact = words.replace(/ /g, '');
  const list = [];
  for (const m of magnets || []) {
    if (!m || !m.keyword) continue;
    for (const k of (m.keywords && m.keywords.length ? m.keywords : [m.keyword])) list.push({ word: fold(k).replace(/[^a-z0-9 ]+/g, ' ').trim(), keyword: String(m.keyword).toUpperCase() });
  }
  list.sort((a, b) => b.word.length - a.word.length);
  for (const { word, keyword } of list) {
    if (!word) continue;
    if (padded.includes(` ${word} `)) return keyword;
    const squeezed = word.replace(/ /g, '');
    if (compact === squeezed) return keyword;
    if (words.split(' ').every((w) => w.length <= 3) && compact.includes(squeezed)) return keyword;
  }
  return null;
}

export function registryChannel(ch) {
  const c = String(ch || '').toLowerCase();
  if (['ig', 'ig-notify', 'instagram'].includes(c)) return 'instagram';
  if (['fb', 'facebook'].includes(c)) return 'facebook';
  if (['tt', 'tiktok'].includes(c)) return 'tiktok';
  if (['yt', 'youtube'].includes(c)) return 'youtube';
  if (['li', 'linkedin'].includes(c)) return 'linkedin';
  if (['th', 'threads'].includes(c)) return 'threads';
  if (['x', 'twitter'].includes(c)) return 'x';
  throw new Error(`unknown channel "${ch}"`);
}

export const ATTRIBUTION = Object.freeze({
  EXACT_COMMENT_HOURS: 72,
  INFER_POST_DAYS: 14,
  AMBIGUOUS_HOURS: 24,
  DUP_MINUTES: 10,
});

export function attribute({ t, keyword, username }, posts, comments, rules = ATTRIBUTION) {
  const kw = keyword ? String(keyword).toUpperCase() : null;
  const byMedia = new Map(posts.filter((p) => p.ig_media_id).map((p) => [p.ig_media_id, p]));
  if (username && kw) {
    const mine = comments
      .filter((c) => c.u === String(username).toLowerCase() && c.kw_matched === kw && c.t <= t && t - c.t <= rules.EXACT_COMMENT_HOURS * 3600000)
      .sort((a, b) => b.t - a.t);
    for (const c of mine) { const p = byMedia.get(c.ig_media_id); if (p) return { post: p.creative_id, post_attribution: 'exact' }; }
  }
  if (!kw) return { post: null, post_attribution: 'none' };
  const cands = posts.filter((p) => p.kw === kw && p.t <= t && t - p.t <= rules.INFER_POST_DAYS * 86400000).sort((a, b) => b.t - a.t);
  if (!cands.length) return { post: null, post_attribution: 'none' };
  if (cands.length > 1 && cands[0].t - cands[1].t < rules.AMBIGUOUS_HOURS * 3600000) return { post: null, post_attribution: 'none' };
  return { post: cands[0].creative_id, post_attribution: 'inferred' };
}

export function duplicateClicks(clicks, minutes = ATTRIBUTION.DUP_MINUTES) {
  const last = new Map(), dups = new Set();
  for (const c of [...clicks].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))) {
    if (!c.visitor_id) continue;
    const key = `${c.visitor_id}|${c.slug}`, t = Date.parse(c.created_at);
    const prev = last.get(key);
    if (prev !== undefined && t - prev <= minutes * 60000) dups.add(c.id);
    else last.set(key, t);
  }
  return dups;
}

export const ms = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? t : NaN; };
export const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function isLinkTap(c, registry) {
  if (c.hop !== 'out') return true;
  const m = registry.magnets.find((x) => x.id === c.slug);
  return !!m && !m.landing;
}

export function kwCommentsBetween({ posts, dailyRows }, fromMs, toMs) {
  const mine = new Set(posts.filter((p) => p.channel === 'instagram' && p.ig_media_id).map((p) => p.ig_media_id));
  const seen = new Map();
  for (const r of dailyRows) {
    if (!mine.has(r.ig_media_id)) continue;
    const t = ms(r.pulled_at);
    if (!Number.isFinite(t) || t > toMs) continue;
    const s = seen.get(r.ig_media_id) || { baseAt: -Infinity, base: 0, lastAt: -Infinity, last: 0 };
    const v = num(r.keyword_comments) || 0;
    if (t <= fromMs && t >= s.baseAt) { s.baseAt = t; s.base = v; }
    if (t >= s.lastAt) { s.lastAt = t; s.last = v; }
    seen.set(r.ig_media_id, s);
  }
  let n = 0;
  for (const s of seen.values()) n += Math.max(0, s.last - s.base);
  return n;
}

export function countDelta(data, fromMs, toMs, registry) {
  const { clicks = [], pageviews = [], dms = [], leads = [], inquiries = [] } = data;
  const inSpan = (iso) => { const t = ms(iso); return Number.isFinite(t) && t > fromMs && t <= toMs; };
  const human = clicks.filter((c) => isLinkTap(c, registry) && !c.is_bot && !c.is_dup);
  return {
    optins: leads.filter((l) => inSpan(l.created_at)).length,
    inquiries: inquiries.filter((q) => inSpan(q.created_at)).length,
    dms: dms.filter((d) => d.step === 'dm_sent' && inSpan(d.created_at)).length,
    kwComments: kwCommentsBetween(data, fromMs, toMs),
    humanClicks: human.filter((c) => inSpan(c.created_at)).length,
    visits: pageviews.filter((v) => inSpan(v.created_at)).length,
  };
}

export function liveList(posts, startMs, toMs) {
  const byId = new Map();
  for (const p of posts) {
    const t = ms(p.posted_at);
    if (!Number.isFinite(t) || t < startMs || t > toMs + 60000) continue;
    if (!p.ig_media_id && !p.permalink) continue;
    const cur = byId.get(p.creative_id);
    if (cur && (cur.channel === 'instagram' || (p.channel !== 'instagram' && ms(cur.posted_at) <= t))) continue;
    byId.set(p.creative_id, p);
  }
  return [...byId.values()]
    .sort((a, b) => ms(b.posted_at) - ms(a.posted_at) || String(a.creative_id).localeCompare(String(b.creative_id)))
    .map((p) => ({ id: p.creative_id, postedAt: p.posted_at, permalink: p.permalink || null }));
}

const percentile = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))] : null);

export function takeawayFor({ reach, keyword, kwComments, dms, clicks, optins, reachDist }) {
  const parts = [];
  if (num(reach) !== null && reachDist.length >= 2) {
    if (reach >= percentile(reachDist, 0.75)) parts.push('top quartile reach of the last 30 days');
    else if (reach < percentile(reachDist, 0.5)) parts.push('below median reach');
    else parts.push('mid pack reach for the last 30 days');
  } else if (num(reach) !== null) parts.push('first post with a 7 day snapshot');
  else parts.push('no reach number from Instagram');
  if (keyword) parts.push(`${keyword} comments ${kwComments}, DMs ${dms}, clicks ${clicks}, opt ins ${optins}`);
  return parts.join('; ');
}

export const LEDGER_HEADING = '## Performance (7 day check back)';
const LEDGER_HEADER = '| Posted | Post | Channels | Reach / likes / comments / saves / views | Takeaway |';

export function insertLedgerRows(text, rows) {
  const lines = String(text || '').split('\n');
  let h = lines.findIndex((l) => l.trim() === LEDGER_HEADING);
  if (h < 0) {
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    lines.push('', LEDGER_HEADING, '', LEDGER_HEADER, '|---|---|---|---|---|', '');
    h = lines.findIndex((l) => l.trim() === LEDGER_HEADING);
  }
  let end = lines.length;
  for (let i = h + 1; i < lines.length; i++) if (/^## /.test(lines[i])) { end = i; break; }
  const header = lines.findIndex((l, i) => i > h && i < end && /^\|\s*Posted\s*\|/.test(l));
  if (header < 0 || !/^\|\s*-/.test(lines[header + 1] || '')) throw new Error('the Performance table header is missing under the ledger heading');
  let tableEnd = header + 2;
  while (tableEnd < end && lines[tableEnd].startsWith('|')) tableEnd++;
  return [...lines.slice(0, tableEnd), ...rows, ...lines.slice(tableEnd)].join('\n');
}

export const normEmail = (e) => String(e || '').trim().toLowerCase();
export function maskEmail(e) {
  const s = normEmail(e);
  const at = s.indexOf('@');
  return at > 0 ? `${s[0]}***${s.slice(at)}` : '***';
}


export { readJson, writeJsonAtomic };

export function parseFlags(argv, switches = []) {
  const flags = {}, pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h') { flags.help = true; continue; }
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const [k, inline] = a.slice(2).split('=');
    if (inline !== undefined) flags[k] = inline;
    else if (switches.includes(k) || k === 'help' || k === 'dry-run') flags[k] = true;
    else { flags[k] = argv[i + 1]; i++; }
  }
  return { flags, pos };
}

export async function funnelContext() {
  const project = await loadProject();
  const flowsFile = path.join(project.dir, 'funnel', 'flows.json');
  const registry = buildRegistry(project.data, readJson(flowsFile, {}) || {});
  const clock = makeClock(defaultZone(project));
  const dir = path.join(cacheDir(project.slug), 'funnel');
  return { project, registry, clock, dir, flowsFile, funnel: projectGet(project, 'funnel', {}) || {} };
}

export function testUsers(project) {
  return (projectGet(project, 'funnel.test_users', []) || []).map((s) => String(s).trim().replace(/^@/, '').toLowerCase()).filter(Boolean);
}

export const log = (tag) => (...a) => console.log(`[${tag}]`, ...a);
export const warn = (tag) => (...a) => console.error(`[${tag}]`, ...a);

export function proposeRound(dir, { client, dateline, note, items }) {
  openReview(dir, { client, dateline, note, items });
  fs.writeFileSync(path.join(dir, 'payloads.json'), JSON.stringify(Object.fromEntries(items.map((i) => [i.id, i.payload])), null, 2));
  return { dir, count: items.length, serve: serveHint(dir) };
}

export async function sendApproved(dir, send, { dryRun = false, say = console.log } = {}) {
  const payloads = readJson(path.join(dir, 'payloads.json'), null);
  if (!payloads) throw new Error(`no payloads.json in ${dir}: this folder was not made by a funnel script`);
  const r = readApproval(dir);
  if (!r.submitted) throw new Error(`nothing was submitted on the review page in ${dir} yet. Open it (${serveHint(dir)}), decide, press Submit, then run this again`);
  if (!r.stamped) throw new Error(r.why);
  const out = { sent: [], refused: [], failed: [], rejected: [...r.rejected] };
  for (const [id, payload] of Object.entries(payloads)) {
    if (!r.approved.has(id)) continue;
    try { requireApproved(dir, id, payload); }
    catch (e) { out.refused.push({ id, why: e.message }); say(`refused ${id}: ${e.message}`); continue; }
    if (dryRun) { say(`[dry-run] would send ${id}`); out.sent.push(id); continue; }
    let res;
    try { res = await send(payload, id); } catch (e) { res = { ok: false, why: e.message }; }
    if (res && res.ok) { markUsed(dir, id); out.sent.push(id); say(`sent ${id}`); }
    else { out.failed.push({ id, why: (res && res.why) || 'failed' }); say(`not sent ${id}: ${(res && res.why) || 'failed'}`); }
  }
  return out;
}

export function newReviewDir(baseDir, clock, what) {
  const root = path.join(baseDir, 'reviews');
  fs.mkdirSync(root, { recursive: true });
  const stem = `${clock.ymd()}-${what}`;
  let n = 1;
  while (fs.existsSync(path.join(root, `${stem}-${n}`))) n++;
  return path.join(root, `${stem}-${n}`);
}
