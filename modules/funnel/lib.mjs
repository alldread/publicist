/**
 * lib.mjs: the pure parts of the funnel module. No network, no keys, no files. Every script in
 * modules/funnel imports from here, and the tests prove these functions offline.
 *
 * The funnel, in one line: a post asks people to comment a keyword, ManyChat answers in a DM with a
 * tracked link, the link lands on the brand's site, the visitor may give an email (a lead), and the
 * newsletter follows up. These helpers build the links, match the keywords, pin each DM and click to
 * the post that caused it, and count the funnel.
 *
 *   import { buildRegistry, goUrl, trackedUrl, matchKeyword, attribute, ... } from './lib.mjs';
 */

// --- the link registry ----------------------------------------------------------------------------

/** Where a link was handed out. Anything else is refused, so the counts stay comparable. */
export const SOURCES = ['ig', 'fb', 'tt', 'yt', 'li', 'x', 'th', 'dm', 'bio', 'blog', 'email', 'podcast', 'tools', 'event', 'test'];

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const KEYWORD_RE = /^[A-Z0-9]{3,30}$/;

/**
 * The registry: every lead magnet (keyword or not) plus every link only entry, from brand.yaml.
 *   data       the parsed brand.yaml
 *   flows      { <magnet id>: <ManyChat flow ns> } as written by `manychat.mjs flows` (optional)
 * Returns { site, mode, magnets: [...], problems: [...] }. A magnet keeps every field the brand gave
 * it, plus normalized ones: id, keyword (UPPERCASE or null), keywords (every trigger word), landing
 * (a full URL or null), dest (an outside URL or null), gated, flowName, flowNs.
 */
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

/** Words that must never be a comment keyword: ManyChat matches "contains", so these fire on everything. */
export const GENERIC_WORDS = new Set(['episode', 'tool', 'tools', 'score', 'gap', 'ready', 'call', 'link', 'send', 'yes', 'info', 'more', 'me', 'please', 'want', 'free', 'guide', 'dm', 'hi', 'hello', 'stop']);

/** ManyChat template tokens ({{user_id}}) must stay literal in a URL button. */
export const isTemplateToken = (v) => /^\{\{[^{}]+\}\}$/.test(String(v || ''));

/**
 * A tracked /go link: <site>/go/<slug>[/out]?src=..&kw=..&post=..&mc=..
 * The brand's site must answer /go/<slug> (log the click, set the cookies, redirect). Order is fixed
 * (src, kw, post, mc) so the same link is always the same string. A ManyChat token stays literal.
 */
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

/**
 * A plain link with UTM tags, for a site that has no /go route: the landing page (or the outside
 * page) with utm_source = src, utm_medium = the channel kind, utm_campaign = the magnet id,
 * utm_content = the post. A ManyChat token stays literal.
 */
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

/** The link to hand out for one registry entry, in the brand's link mode (go or direct). */
export function trackedUrl(registry, id, opts = {}) {
  const m = registry.magnets.find((x) => x.id === id);
  if (!m) throw new Error(`unknown link "${id}". Known: ${registry.magnets.map((x) => x.id).join(', ')}`);
  if (opts.out && !m.dest) throw new Error(`"${id}" has no outside page (dest), so it has no /out hop`);
  if (registry.mode === 'go') return goUrl(registry.site, id, opts);
  return utmUrl(opts.out || !m.landing ? m.dest : m.landing, id, opts);
}

/** The DM link for every keyword magnet (what each ManyChat flow's link button carries). */
export function dmLinks(registry) {
  return registry.magnets.filter((m) => m.keyword).map((m) => ({ id: m.id, keyword: m.keyword, flow: m.flowName, url: trackedUrl(registry, m.id, { src: 'dm', kw: m.keyword, mc: '{{user_id}}' }) }));
}

// --- keyword matching -------------------------------------------------------------------------------

const fold = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Which keyword a comment asks for, or null. ManyChat fires on "contains", so this follows it
 * closely, with three safety rules:
 *   - a keyword counts as a whole word ("podcast!" and "#podcast" count, "podcasting" does not);
 *   - a keyword typed with spaces or dots between its letters counts ("p o d c a s t", "pod cast");
 *   - when two keywords could match, the longest one wins (PRICING beats PRICE).
 * `magnets` is the registry list (or any list of { keyword, keywords }).
 */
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
    // spelled out with gaps: only when the whole comment is that word (or that word plus a few short bits)
    if (compact === squeezed) return keyword;
    if (words.split(' ').every((w) => w.length <= 3) && compact.includes(squeezed)) return keyword;
  }
  return null;
}

// --- post channels ----------------------------------------------------------------------------------

/** The channel name the post registry uses. A short name would never be matched to its numbers. */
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

// --- attribution: which post caused a DM, a click or a lead ------------------------------------------

export const ATTRIBUTION = Object.freeze({
  EXACT_COMMENT_HOURS: 72,   // a keyword comment by the same person this long before the event pins it exactly
  INFER_POST_DAYS: 14,       // otherwise the newest post with that keyword inside this window
  AMBIGUOUS_HOURS: 24,       // two candidate posts this close together: say none rather than guess
  DUP_MINUTES: 10,           // the same visitor tapping the same link inside this window is a duplicate
});

/**
 * exact | inferred | none for one event (a DM, a click, a lead).
 *   event     { t: ms, keyword, username }
 *   posts     [{ creative_id, kw (UPPERCASE), ig_media_id, t: ms }]  the registered Instagram posts
 *   comments  [{ u: username lowercase, ig_media_id, kw_matched, t: ms }] audience keyword comments
 */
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

/** Mark repeat taps: the same visitor on the same link inside DUP_MINUTES. Returns a Set of duplicate ids. */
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

// --- counting the funnel ---------------------------------------------------------------------------

export const ms = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? t : NaN; };
export const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** True for the tap on a /go link itself (not the hop from a landing page on to an outside tool). */
export function isLinkTap(c, registry) {
  if (c.hop !== 'out') return true;
  const m = registry.magnets.find((x) => x.id === c.slug);
  return !!m && !m.landing;
}

/**
 * Keyword comments are a running total per post, stored once a day. New in (from, to] is, per post,
 * the total at the last pull up to `to` minus the total at the last pull up to `from` (0 before the
 * first pull), floored at 0 per post so a deleted comment never cancels another post's new one.
 */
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

/**
 * What is new in (from, to]: rows CREATED in the window. Strict at from, inclusive at to, so two
 * windows that share a boundary never count a row twice and never drop one.
 */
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

/** The posts that really went out in the last `days` days: registry rows matched to a published post, newest first. */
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

/** One plain line about a post at day 7: where its reach sits against the last 30 days, and its funnel numbers. */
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

/**
 * Add rows to the brand ledger's Performance table. Creates the section at the end when it is
 * missing; everything outside the table stays byte for byte.
 */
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

// --- emails in logs -------------------------------------------------------------------------------

export const normEmail = (e) => String(e || '').trim().toLowerCase();
/** "someone@mail.com" -> "s***@mail.com" so a log never carries a whole address. */
export function maskEmail(e) {
  const s = normEmail(e);
  const at = s.indexOf('@');
  return at > 0 ? `${s[0]}***${s.slice(at)}` : '***';
}
