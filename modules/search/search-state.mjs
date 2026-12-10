#!/usr/bin/env node
/**
 * search-state.mjs: is the brand's site gaining ground in search since the starting line
 * (brand.yaml search.start_line, the day the search work went live)? One file, three optional parts:
 *   gsc     Is Google showing the site more?  Search Console impressions, clicks, CTR and average
 *           position by month, plus the top 10 queries of the last 28 days (OpenSEO, free reads).
 *   ranks   Is it climbing?                   The OpenSEO rank tracker: each tracked phrase's position
 *           now and at its first check, its tag, and the counts in the top 3, 10 and 100.
 *   visits  Are searchers becoming leads?     The site's own analytics (PostHog, or two Supabase
 *           tables): visitors from search, how many reached the goal page within 30 days, how many
 *           applied and qualified, by month and by week, against the baseline.
 * A part that is not set up is written as { connected: false, reason } and the run carries on.
 *
 *   node search-state.mjs build --client <slug> [--dry-run] [--json]   read everything -> slice.json
 *   node search-state.mjs mark-failed --client <slug>                   stamp the slice failed
 *   node search-state.mjs run --client <slug> [--dry-run]               build, AI tracker read, brief
 *   node search-state.mjs brief --client <slug> [--dry-run]             the search brief (brief.md)
 *
 * DEFINITIONS
 * - Search engines: google.* , bing.com, duckduckgo.com, yahoo, kagi.com, ecosia.org, search.brave.com,
 *   baidu.com, yandex.*. AI tools (chatgpt.com, perplexity.ai, claude.ai, gemini.google.com, copilot)
 *   are NOT search here: they are counted apart as aiVisitors.
 * - A search visitor is a unique visitor id with a pageview whose referrer is a search engine. A
 *   pageview with no visitor id counts as its own visitor, and reached the goal only if it landed on it.
 * - Reached the goal page: viewed a path starting with search.state.goal_path (default the brand's
 *   search.cta_path) within 30 days after a search arrival.
 * - Leads from search: lead rows whose attribution.first.r or .last.r is a search host, or whose
 *   visitor arrived from search before. One person who started and then completed counts once.
 * - Baseline: the two full months before the starting line's month, as a per month pace.
 * - Verdicts: under 28 days after the starting line it is "Too early". Then the pace since the
 *   starting line against the baseline: 15% up is "Growing", 15% down is "Down", else "Flat".
 *
 * COUNTS ONLY. Nothing selects a name, an email, a company or a phone; the slice is scrubbed of "@".
 * NEVER SPENDS CREDITS: only free OpenSEO reads (Search Console, rank tracker, saved keywords).
 * Files under <cache>/<slug>/search/: slice.json, slice-test.json (dry runs), brief.md, history/.
 * Exit codes: 0 ok, 1 error.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { getKey, cacheDir, loadProject, projectGet, wantsHelp, PLUGIN_ROOT } from '../../lib/env.mjs';
import { jsonStore, hasSupabase, sbSelect } from '../../lib/store.mjs';
import { defaultZone } from '../../lib/clock.mjs';
import { openseoCall, openseoProject, openseoTracker } from './openseo.mjs';

const DAY = 86_400_000;
const MONTH_DAYS = 30.44;
const GOAL_WINDOW = 30 * DAY;
const TOO_EARLY_DAYS = 28;
const WEEKS = 12;
const FIRST_DELTA_DAYS = 7;
const GSC_LAG_DAYS = 3;
const MAX_APPS = 50;
const PATH_CHARS = 90;
const HISTORY_KEEP = 30;
const BRIEF_MAX_LINES = 59;
const BRIEF_RECENT_DAYS = 14;

const log = (...a) => console.log('[search-state]', ...a);
const warn = (...a) => console.error('[search-state]', ...a);
const nowIso = () => new Date().toISOString();

// --- the calendar of the brand's time zone ------------------------------------------

let ZONE = 'UTC';
let fmt = null;
/** Set the time zone every month, week and day boundary is counted in. */
export function useZone(tz = 'UTC') { ZONE = tz; fmt = null; }
function zoneParts(ms) {
  fmt = fmt || new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { ymd: `${p.year}-${p.month}-${p.day}`, y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
}
export const zoneYmd = (ms) => zoneParts(ms).ymd;
const offsetAt = (t) => { const p = zoneParts(t); return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(t / 1000) * 1000; };
/** The instant a calendar day starts in the brand's zone. */
export function zoneStart(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  const g = Date.UTC(y, m - 1, d);
  let t = g - offsetAt(g);
  t = g - offsetAt(t);
  return t;
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const addDaysYmd = (ymd, n) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const mondayOf = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); return addDaysYmd(ymd, -((dow + 6) % 7)); };
const monthAdd = (ym, n) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const monthLabel = (ym, withYear = false) => { const [y, m] = ym.split('-').map(Number); return MONTHS[m - 1] + (withYear ? ` ${y}` : ''); };
const dayLabel = (ymd) => { const [, m, d] = ymd.split('-').map(Number); return `${MONTHS[m - 1]} ${d}`; };
const ymdDiff = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
const daysInMonth = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };

/** The two full months before the starting line's month, and the window they cover. */
export function baselineWindow(startLine, dataStart = '0000-01-01') {
  const startMonth = startLine.slice(0, 7);
  const months = [monthAdd(startMonth, -2), monthAdd(startMonth, -1)];
  const fromYmd = `${months[0]}-01` < dataStart ? dataStart : `${months[0]}-01`;
  const toYmd = `${startMonth}-01`;
  const fromMs = zoneStart(fromYmd), toMs = zoneStart(toYmd);
  return { months, label: `${monthLabel(months[0])} and ${monthLabel(months[1])}`, from: fromYmd, to: addDaysYmd(toYmd, -1), fromMs, toMs, days: Math.round((toMs - fromMs) / DAY) };
}

// --- hosts ------------------------------------------------------------------------------

const ENGINES = [
  [/^(www\.)?google\.[a-z.]+$/, 'Google'],
  [/^([a-z]+\.)?bing\.com$/, 'Bing'],
  [/^(www\.|html\.|lite\.)?duckduckgo\.com$/, 'DuckDuckGo'],
  [/^([a-z]+\.)*search\.yahoo\.[a-z.]+$|^(www\.)?yahoo\.[a-z.]+$/, 'Yahoo'],
  [/^(www\.)?kagi\.com$/, 'Kagi'],
  [/^(www\.)?ecosia\.org$/, 'Ecosia'],
  [/^search\.brave\.com$/, 'Brave'],
  [/^([a-z]+\.)?baidu\.com$/, 'Baidu'],
  [/^([a-z]+\.)?yandex\.[a-z.]+$/, 'Yandex'],
];
const AI_HOSTS = /^((www|chat)\.)?(chatgpt\.com|openai\.com|perplexity\.ai|duck\.ai|claude\.ai|gemini\.google\.com|copilot\.microsoft\.com|you\.com|phind\.com|poe\.com)$/;

export function hostOf(v) {
  if (!v) return null;
  const s = String(v).trim().toLowerCase();
  try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(s) ? s : `https://${s}`).hostname || null; } catch { return null; }
}
/** 'Google' for www.google.com, google.co.uk; null for anything that is not a search engine. */
export function engineOf(v) {
  const h = hostOf(v);
  if (!h) return null;
  for (const [re, name] of ENGINES) if (re.test(h)) return name;
  return null;
}
export const isAiHost = (v) => { const h = hostOf(v); return !!h && AI_HOSTS.test(h); };
export function cleanPath(p) {
  let s = String(p || '/').split('?')[0].split('#')[0] || '/';
  if (s.length > 1) s = s.replace(/\/+$/, '');
  return s.replace(/@/g, '(at)').slice(0, PATH_CHARS) || '/';
}

// --- small numbers ------------------------------------------------------------------------

const ms = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? t : NaN; };
const round1 = (n) => Math.round(n * 10) / 10;
const pace = (total, days) => (days > 0 ? round1(total / days * MONTH_DAYS) : null);
/** Growing / Flat / Down from a pace after against a pace before, or Too early. */
export function verdictOf(after, before, daysAfter, { up = 'Growing', flat = 'Flat', down = 'Down' } = {}) {
  if (!(daysAfter >= TOO_EARLY_DAYS)) return 'Too early';
  if (before == null || after == null) return flat;
  if (before === 0) return after > 0 ? up : flat;
  const r = after / before;
  return r >= 1.15 ? up : r <= 0.85 ? down : flat;
}
export function scrubAt(v) {
  if (typeof v === 'string') return v.replace(/@/g, '(at)');
  if (Array.isArray(v)) return v.map(scrubAt);
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = scrubAt(x); return o; }
  return v;
}
export function serializeSlice(slice) {
  const text = JSON.stringify(scrubAt(slice), null, 2) + '\n';
  if (text.includes('@')) throw new Error('the slice still carries an @ after scrubbing');
  return text;
}

// --- visits (pure builder) ---------------------------------------------------------------

/**
 * buildVisits({ pageviews, leads, now, startLine, dataStart, goalPath, siteHost, excludeSources }).
 * pageviews: [{ created_at, path, referer, visitor_id }] (bots and tests already left out).
 * leads: [{ created_at, stage: 'started'|'completed', qualified, attribution: { first: { r }, last: { r } }, visitor_id, source }].
 */
export function buildVisits({ pageviews, leads = [], now = Date.now(), startLine, dataStart, goalPath = '/contact', siteHost = '', excludeSources = [] }) {
  const toMs = typeof now === 'number' ? now : ms(now);
  const goal = cleanPath(goalPath);
  const isGoal = (p) => cleanPath(p).startsWith(goal);
  const own = siteHost ? new RegExp(`(^|\\.)${siteHost.replace(/^www\./, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) : null;
  const isInternal = (v) => { const h = hostOf(v); return !!h && !!own && own.test(h); };
  const pv = pageviews.map((r, i) => ({ t: ms(r.created_at), path: cleanPath(r.path), ref: r.referer || null, vid: r.visitor_id || null, i }))
    .filter((r) => Number.isFinite(r.t) && r.t <= toMs).sort((a, b) => a.t - b.t);
  const goalTimes = new Map();
  for (const r of pv) if (r.vid && isGoal(r.path)) { if (!goalTimes.has(r.vid)) goalTimes.set(r.vid, []); goalTimes.get(r.vid).push(r.t); }
  const arrivals = [], firstSearch = new Map();
  for (const r of pv) {
    const engine = engineOf(r.ref);
    if (!engine) continue;
    const a = { key: r.vid || `anon:${r.i}`, vid: r.vid, t: r.t, engine, path: r.path };
    a.reached = r.vid ? (goalTimes.get(r.vid) || []).some((t) => t >= r.t && t <= r.t + GOAL_WINDOW) : isGoal(r.path);
    arrivals.push(a);
    if (r.vid && !firstSearch.has(r.vid)) firstSearch.set(r.vid, a);
  }
  const visitorRows = pv.filter((r) => r.vid || !isInternal(r.ref)).map((r) => ({ key: r.vid || `anon:${r.i}`, t: r.t }));
  const aiRows = pv.filter((r) => isAiHost(r.ref)).map((r) => ({ key: r.vid || `anon:${r.i}`, t: r.t }));

  const appsAll = leads.filter((q) => q && !excludeSources.includes(q.source) && Number.isFinite(ms(q.created_at)) && ms(q.created_at) <= toMs).map((q) => {
    const at = q.attribution && typeof q.attribution === 'object' ? q.attribution : {};
    const t = ms(q.created_at);
    const attEngine = engineOf(at.first && at.first.r) || engineOf(at.last && at.last.r);
    const fs0 = q.visitor_id ? firstSearch.get(q.visitor_id) : null;
    const via = fs0 && fs0.t <= t ? fs0 : null;
    return { t, stage: q.stage === 'started' ? 'started' : 'completed', qualified: q.qualified === true, qualRaw: q.qualified === true ? true : q.qualified === false ? false : null, vid: q.visitor_id || null, engine: attEngine || (via && via.engine) || null, landing: via ? via.path : (fs0 ? fs0.path : null) };
  }).filter((a) => a.engine);
  const completedVids = new Set(appsAll.filter((a) => a.stage === 'completed' && a.vid).map((a) => a.vid));
  const seenStarted = new Set();
  const apps = appsAll.filter((a) => {
    if (a.stage !== 'started' || !a.vid) return true;
    if (completedVids.has(a.vid) || seenStarted.has(a.vid)) return false;
    seenStarted.add(a.vid); return true;
  });

  const inRange = (t, a, b) => t >= a && t < b;
  function ladder(a, b) {
    const arr = arrivals.filter((x) => inRange(x.t, a, b));
    const ap = apps.filter((x) => inRange(x.t, a, b));
    return {
      visitors: new Set(visitorRows.filter((x) => inRange(x.t, a, b)).map((x) => x.key)).size,
      searchVisitors: new Set(arr.map((x) => x.key)).size,
      goal: new Set(arr.filter((x) => x.reached).map((x) => x.key)).size,
      started: ap.filter((x) => x.stage === 'started').length,
      applied: ap.filter((x) => x.stage === 'completed').length,
      qualified: ap.filter((x) => x.stage === 'completed' && x.qualified).length,
      aiVisitors: new Set(aiRows.filter((x) => inRange(x.t, a, b)).map((x) => x.key)).size,
    };
  }
  const paceOf = (L, days) => Object.fromEntries(Object.entries(L).map(([k, v]) => [k, pace(v, days)]));
  const todayYmd = zoneYmd(toMs);
  const months = [];
  for (let ym = dataStart.slice(0, 7); ym <= todayYmd.slice(0, 7); ym = monthAdd(ym, 1)) {
    const fromYmd = `${ym}-01` < dataStart ? dataStart : `${ym}-01`;
    const a = zoneStart(fromYmd), b = Math.min(zoneStart(`${monthAdd(ym, 1)}-01`), toMs);
    const days = Math.max(0, round1((b - a) / DAY));
    months.push({ month: ym, label: monthLabel(ym), year: Number(ym.slice(0, 4)), days, partial: days < daysInMonth(ym) - 0.05, ...ladder(a, b) });
  }
  const weeks = [], thisMonday = mondayOf(todayYmd);
  for (let i = WEEKS - 1; i >= 0; i--) {
    const w = addDaysYmd(thisMonday, -7 * i);
    const L = ladder(zoneStart(w), Math.min(zoneStart(addDaysYmd(w, 7)), toMs));
    weeks.push({ start: w, label: dayLabel(w), partial: i === 0, beforeData: addDaysYmd(w, 6) < dataStart, searchVisitors: L.searchVisitors, goal: L.goal, applied: L.applied, started: L.started, qualified: L.qualified });
  }
  const base = baselineWindow(startLine, dataStart);
  const beforeTotals = ladder(base.fromMs, base.toMs);
  const startMs = zoneStart(startLine);
  const daysAfter = Math.max(0, round1((toMs - startMs) / DAY));
  const afterTotals = toMs > startMs ? ladder(startMs, toMs) : ladder(startMs, startMs);
  const last30 = ladder(toMs - 30 * DAY, toMs + 1);
  const tally = (pick) => {
    const m = new Map();
    for (const a of arrivals) if (a.t >= toMs - 30 * DAY) { const k = pick(a); if (!m.has(k)) m.set(k, new Set()); m.get(k).add(a.key); }
    return [...m];
  };
  const topLanding = tally((a) => a.path).map(([p, s]) => ({ path: p, visitors: s.size })).sort((x, y) => y.visitors - x.visitors || (x.path < y.path ? -1 : 1)).slice(0, 5);
  const engines = tally((a) => a.engine).map(([engine, s]) => ({ engine, visitors: s.size })).sort((x, y) => y.visitors - x.visitors);
  const applications = apps.slice().sort((a, b) => b.t - a.t).slice(0, MAX_APPS).map((a) => ({
    date: zoneYmd(a.t), engine: a.engine, stage: a.stage, qualified: a.stage === 'completed' ? a.qualRaw : null, landing: a.landing, afterStart: a.t >= startMs }));
  const beforePace = paceOf(beforeTotals, base.days);
  const afterPace = daysAfter >= 1 ? paceOf(afterTotals, daysAfter) : null;
  return {
    connected: true, firstDay: dataStart, goalPath: goal, months, weeks,
    before: { label: base.label, from: base.from, to: base.to, days: base.days, totals: beforeTotals, perMonth: beforePace },
    after: { from: startLine, days: daysAfter, totals: afterTotals, perMonth: afterPace },
    last30: { ...last30, share: last30.visitors ? round1(last30.searchVisitors / last30.visitors * 100) : null },
    topLanding, engines, applications,
    verdict: verdictOf(afterPace && afterPace.searchVisitors, beforePace.searchVisitors, daysAfter),
    _arrivals: arrivals.map((a) => ({ t: a.t, key: a.key, reached: a.reached })),
    _apps: apps.map((a) => ({ t: a.t, stage: a.stage, qualified: a.qualified })),
  };
}

// --- Search Console and the rank tracker (pure parsers) -------------------------------------

function notConnectedReason(sc) {
  if (!sc) return 'not_connected';
  if (sc.notConnected) return 'search_console_not_linked';
  return String(sc.reason || (sc.connectionRequired ? 'connection_required' : 'not_connected')).slice(0, 60);
}
/** parseGsc({ byDate, byQuery, now, startLine }): byDate and byQuery are get_search_console_performance answers. */
export function parseGsc({ byDate, byQuery, now = Date.now(), startLine }) {
  if (!byDate || byDate.ok !== true) return { connected: false, reason: notConnectedReason(byDate) };
  const toMs = typeof now === 'number' ? now : ms(now);
  const days = (Array.isArray(byDate.rows) ? byDate.rows : []).map((r) => ({
    date: Array.isArray(r.keys) ? String(r.keys[0] || '') : '',
    clicks: Number(r.clicks) || 0, impressions: Number(r.impressions) || 0, position: Number.isFinite(Number(r.position)) ? Number(r.position) : null,
  })).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.date)).sort((a, b) => (a.date < b.date ? -1 : 1));
  const sum = (list) => {
    const clicks = list.reduce((s, d) => s + d.clicks, 0), impressions = list.reduce((s, d) => s + d.impressions, 0);
    const wImp = list.reduce((s, d) => s + (d.position != null ? d.impressions : 0), 0);
    const position = wImp > 0 ? round1(list.reduce((s, d) => s + (d.position != null ? d.position * d.impressions : 0), 0) / wImp) : null;
    return { clicks, impressions, ctr: impressions > 0 ? Math.round(clicks / impressions * 10000) / 10000 : null, position, days: list.length };
  };
  const lastDate = byDate.endDate && /^\d{4}-\d{2}-\d{2}$/.test(byDate.endDate) ? byDate.endDate : (days.length ? days[days.length - 1].date : zoneYmd(toMs - GSC_LAG_DAYS * DAY));
  const byMonth = new Map();
  for (const d of days) { const m = d.date.slice(0, 7); if (!byMonth.has(m)) byMonth.set(m, []); byMonth.get(m).push(d); }
  const months = [...byMonth].map(([m, list]) => {
    const covered = m === lastDate.slice(0, 7) ? Number(lastDate.slice(8, 10)) : daysInMonth(m);
    return { month: m, label: monthLabel(m), year: Number(m.slice(0, 4)), ...sum(list), partial: covered < daysInMonth(m), throughDay: covered };
  });
  const base = baselineWindow(startLine);
  const before = sum(days.filter((d) => d.date >= base.from && d.date <= base.to));
  const after = sum(days.filter((d) => d.date >= startLine && d.date <= lastDate));
  const daysAfter = lastDate >= startLine ? ymdDiff(startLine, lastDate) + 1 : 0;
  const beforeDays = Math.round((zoneStart(addDaysYmd(base.to, 1)) - zoneStart(base.from)) / DAY);
  const beforePace = { clicks: pace(before.clicks, beforeDays), impressions: pace(before.impressions, beforeDays), ctr: before.ctr, position: before.position };
  const afterPace = daysAfter >= 1 ? { clicks: pace(after.clicks, daysAfter), impressions: pace(after.impressions, daysAfter), ctr: after.ctr, position: after.position } : null;
  const queries = (byQuery && byQuery.ok === true && Array.isArray(byQuery.rows) ? byQuery.rows : []).map((r) => ({
    query: Array.isArray(r.keys) ? String(r.keys[0] || '').slice(0, 120) : '',
    clicks: Number(r.clicks) || 0, impressions: Number(r.impressions) || 0,
    ctr: Number.isFinite(Number(r.ctr)) ? Number(r.ctr) : null, position: Number.isFinite(Number(r.position)) ? round1(Number(r.position)) : null,
  })).filter((q) => q.query).sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions).slice(0, 10);
  return {
    connected: true, site: byDate.siteUrl || null, through: lastDate, months: months.slice(-16),
    before: { label: base.label, from: base.from, to: base.to, days: beforeDays, totals: before, perMonth: beforePace },
    after: { from: startLine, days: daysAfter, totals: after, perMonth: afterPace },
    topQueries: queries,
    queriesWindow: byQuery && byQuery.startDate && byQuery.endDate ? { from: byQuery.startDate, to: byQuery.endDate } : null,
    verdict: verdictOf(afterPace && afterPace.impressions, beforePace.impressions, daysAfter),
  };
}

/** parseRanks({ tracker, history, saved, tagOrder }): positions are 1 based; null means not in the top 100. */
export function parseRanks({ tracker, history, saved, tagOrder = [] }) {
  const tagOf = new Map();
  for (const r of (saved && Array.isArray(saved.rows) ? saved.rows : [])) {
    if (!r || !r.keyword) continue;
    const tags = Array.isArray(r.tags) ? r.tags.map(String) : [];
    tagOf.set(String(r.keyword).trim().toLowerCase(), tagOrder.find((t) => tags.includes(t)) || tags[0] || null);
  }
  const res = tracker && tracker.results ? tracker.results : null;
  const tracked = res && Number.isFinite(Number(res.totalCount)) ? Number(res.totalCount) : (res && Array.isArray(res.rows) ? res.rows.length : 0);
  const runs = history && Array.isArray(history.runs) ? history.runs.filter((r) => r && r.checkedAt) : [];
  const rows = history && Array.isArray(history.rows) ? history.rows : [];
  if (!tracked && !rows.length) return { connected: false, reason: 'no_phrases', tracked: 0 };
  if (!runs.length || !rows.length) return { connected: false, reason: 'not_checked_yet', tracked };
  const keywords = rows.filter((r) => r && r.keyword).map((r) => {
    const h = (Array.isArray(r.history) ? r.history : []).filter((x) => x && x.checked !== false);
    const pos = (x) => (x && x.position !== null && Number.isFinite(Number(x.position)) ? Number(x.position) : null);
    const now = h.length ? pos(h[0]) : null, first = h.length ? pos(h[h.length - 1]) : null;
    const change = now != null && first != null ? first - now : (now != null && first == null && h.length > 1 ? 'new' : now == null && first != null ? 'lost' : null);
    return { keyword: String(r.keyword).slice(0, 120), tag: tagOf.get(String(r.keyword).trim().toLowerCase()) || null, position: now, firstPosition: first, change, checks: h.length, pinned: !!r.pinned };
  });
  const countIn = (key, n) => keywords.filter((k) => k[key] != null && k[key] <= n).length;
  const counts = { tracked: keywords.length, top3: countIn('position', 3), top10: countIn('position', 10), top100: countIn('position', 100) };
  const firstCounts = { top3: countIn('firstPosition', 3), top10: countIn('firstPosition', 10), top100: countIn('firstPosition', 100) };
  const tagRank = (t) => { const i = tagOrder.indexOf(t); return i < 0 ? tagOrder.length : i; };
  keywords.sort((a, b) => tagRank(a.tag) - tagRank(b.tag) || (a.position ?? 999) - (b.position ?? 999) || (a.keyword < b.keyword ? -1 : 1));
  const net = keywords.reduce((s, k) => s + (typeof k.change === 'number' ? Math.sign(k.change) : k.change === 'new' ? 1 : k.change === 'lost' ? -1 : 0), 0);
  let verdict = 'Too early';
  if (runs.length >= 2) {
    const d10 = counts.top10 - firstCounts.top10, d100 = counts.top100 - firstCounts.top100;
    verdict = d10 > 0 || (d10 === 0 && (d100 > 0 || net > 0)) ? 'Climbing' : d10 < 0 || (d10 === 0 && (d100 < 0 || net < 0)) ? 'Slipping' : 'Flat';
  }
  return { connected: true, checks: runs.length, lastCheckedAt: runs[0].checkedAt, firstCheckAt: runs[runs.length - 1].checkedAt, device: history.device || null,
    counts, firstCounts, moved: keywords.filter((k) => typeof k.change === 'number' && k.change !== 0).length, keywords, verdict };
}

/** buildSlice({ visits, gsc, ranks, prev, now, site, startLine }): prev is the previous live slice. */
export function buildSlice({ visits, gsc, ranks, prev = null, now = Date.now(), site = '', startLine }) {
  const toMs = typeof now === 'number' ? now : ms(now);
  const notes = [];
  let fromMs = ms(prev && prev.delta && prev.delta.to);
  if (!Number.isFinite(fromMs)) fromMs = ms(prev && prev.runStatus && prev.runStatus.lastRun);
  if (!Number.isFinite(fromMs)) fromMs = toMs - FIRST_DELTA_DAYS * DAY;
  if (fromMs > toMs) fromMs = toMs;
  const inSpan = (t) => t > fromMs && t <= toMs;
  const arr = (visits && visits._arrivals) || [], apps = (visits && visits._apps) || [];
  const prevTop10 = prev && prev.ranks && prev.ranks.connected && prev.ranks.counts ? Number(prev.ranks.counts.top10) || 0 : null;
  const curTop10 = ranks && ranks.connected && ranks.counts ? ranks.counts.top10 : null;
  const delta = {
    from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString(),
    searchVisitors: new Set(arr.filter((a) => inSpan(a.t)).map((a) => a.key)).size,
    goal: new Set(arr.filter((a) => inSpan(a.t) && a.reached).map((a) => a.key)).size,
    applications: apps.filter((a) => inSpan(a.t) && a.stage === 'completed').length,
    started: apps.filter((a) => inSpan(a.t) && a.stage === 'started').length,
    qualified: apps.filter((a) => inSpan(a.t) && a.stage === 'completed' && a.qualified).length,
    top10: prevTop10 != null && curTop10 != null ? curTop10 - prevTop10 : 0,
  };
  const v = visits ? Object.fromEntries(Object.entries(visits).filter(([k]) => !k.startsWith('_'))) : { connected: false, reason: 'error' };
  if (!v.connected) notes.push('Site analytics are not set up, so the visits section waits.');
  if (!gsc.connected) notes.push('Search Console is not linked yet, so the Google section waits.');
  if (!ranks.connected) notes.push(ranks.reason === 'not_checked_yet' ? 'The rank tracker has phrases but has not checked them yet.' : 'The rank tracker has no phrases yet.');
  return { v: 1, site, startLine, runStatus: { lastRun: null, result: 'ok', lastFailure: (prev && prev.runStatus && prev.runStatus.lastFailure) || null }, delta, gsc, ranks, visits: v, notes };
}

// --- the brief (pure) -------------------------------------------------------------------

/** Top n topic map questions by questionWorth: phrase, monthly searches, difficulty, live URL or idea. */
export function briefPhrases({ map, volumes = {}, questionWorth, primaryPhrase, n = 10, siteUrl = '', blogPath = '/blog' }) {
  const rows = [];
  for (const h of (map && map.hubs) || []) for (const q of h.questions || []) {
    const worth = questionWorth(q, volumes);
    if (!(worth > 0)) continue;
    const phrase = primaryPhrase(q, volumes);
    const vol = volumes[String(phrase).toLowerCase()] || {};
    rows.push({ phrase, searches: Number(vol.v) || 0, kd: Number.isFinite(Number(vol.kd)) ? Number(vol.kd) : null, worth,
      live: q.status === 'live' && q.slug ? `${siteUrl}${blogPath}/${q.slug}` : null, status: q.status || 'idea', hub: h.id });
  }
  return rows.sort((a, b) => b.worth - a.worth || a.phrase.localeCompare(b.phrase)).slice(0, n);
}
/** Live topic map questions whose post date is within `days` days of now. */
export function briefRecent({ map, postDate, now = Date.now(), days = BRIEF_RECENT_DAYS, siteUrl = '', blogPath = '/blog' }) {
  const out = [];
  for (const h of (map && map.hubs) || []) for (const q of h.questions || []) {
    if (q.status !== 'live' || !q.slug) continue;
    const t = Date.parse(postDate(q.slug) || '');
    if (!Number.isFinite(t) || now - t > days * DAY || t > now + DAY) continue;
    out.push({ q: q.q, url: `${siteUrl}${blogPath}/${q.slug}`, date: zoneYmd(t) });
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.url.localeCompare(b.url)));
}
/** Pages Google shows at average position 4 to 20 with 20+ impressions: the ones a push can move. */
export function briefPages(byPage, { min = 4, max = 20, minImpressions = 20, n = 8 } = {}) {
  return (byPage && byPage.ok === true && Array.isArray(byPage.rows) ? byPage.rows : []).map((r) => ({
    page: Array.isArray(r.keys) ? String(r.keys[0] || '') : '', impressions: Number(r.impressions) || 0, clicks: Number(r.clicks) || 0, position: Number(r.position),
  })).filter((p) => p.page && Number.isFinite(p.position) && p.position >= min && p.position <= max && p.impressions >= minImpressions)
    .sort((a, b) => b.impressions - a.impressions || a.position - b.position).slice(0, n);
}
/**
 * renderBrief(parts): the markdown, under 60 lines. Every part is optional; a null part's section is left out.
 * parts: { name, siteUrl, rules: [string], phrases, recent, alwaysOn: [{label,url}], hubs: [{name,url}], ai, shareText, queries, pages, now }
 */
export function renderBrief({ name = 'the brand', siteUrl = '', rules = [], phrases = null, recent = null, alwaysOn = [], hubs = null, ai = null, shareText = '', queries = null, pages = null, now = Date.now() }) {
  const L = [];
  const host = siteUrl ? siteUrl.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') : '';
  const short = (u) => (host ? String(u).replace(new RegExp(`^https?://(www\\.)?${host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), '') : String(u)) || '/';
  L.push(`# Search brief (${zoneYmd(now)})`, '');
  L.push('How to use this: seed topics from the phrases we can win. When a post, clip or description is on a topic with a live article, a topic page or an always on link below, point there.');
  for (const r of rules) L.push(r);
  L.push('Written by the search job (`search-state.mjs brief`); other jobs only read it.', '');
  if (phrases && phrases.length) {
    L.push('## Phrases we can win');
    for (const p of phrases) L.push(`- ${p.phrase}: ${p.searches} searches a month, difficulty ${p.kd == null ? 'unknown' : p.kd}, ${p.live ? `live ${p.live}` : 'still an idea'}`);
    L.push('');
  }
  if (recent || hubs || alwaysOn.length) {
    L.push(`## Live in the last ${BRIEF_RECENT_DAYS} days`);
    const r = recent || [];
    for (const a of r.slice(0, 6)) L.push(`- ${a.date} ${a.q} ${a.url}`);
    if (r.length > 6) L.push(`- plus ${r.length - 6} more: ${r.slice(6).map((a) => a.url).join(' ')}`);
    if (!r.length) L.push('- No new article in this window.');
    for (const a of alwaysOn) L.push(`- Always on, ${a.label}: ${a.url}`);
    for (const h of hubs || []) L.push(`- Topic page, ${h.name}: ${h.url}`);
    L.push('');
  }
  const hasAi = !!(ai && Array.isArray(ai.perEngine) && ai.perEngine.length);
  if (hasAi || shareText) {
    const at = Date.parse((hasAi && ai.runAt) || '');
    L.push(`## Real AI answers (weekly check${Number.isFinite(at) ? `, ${zoneYmd(at)}` : ''})`);
    if (hasAi) L.push(`- ${name} named: ${ai.perEngine.map((e) => `${e.label} ${e.mentioned} of ${e.answered}`).join(', ')}`);
    if (shareText) L.push(shareText);
    if (hasAi && (ai.topCompetitorsNamed || []).length) L.push(`- Named instead: ${ai.topCompetitorsNamed.slice(0, 8).map((c) => `${c.name} (${c.count})`).join(', ')}`);
    if (hasAi && (ai.topCitedDomains || []).length) L.push(`- Most quoted sites: ${ai.topCitedDomains.slice(0, 8).map((d) => `${d.domain} (${d.count})`).join(', ')}`);
    L.push('');
  }
  if ((queries && queries.length) || (pages && pages.length)) {
    L.push('## Google (Search Console, last 28 days)');
    if (queries && queries.length) L.push(`- Top searches (clicks, average position): ${queries.slice(0, 10).map((q) => `${q.query} (${q.clicks}, ${q.position ?? 'n/a'})`).join('; ')}`);
    if (pages && pages.length) {
      L.push('- Pages sitting at position 4 to 20 with 20 or more impressions (closest to page one wins):');
      for (const p of pages) L.push(`  - ${short(p.page)}: position ${round1(p.position)}, ${p.impressions} impressions, ${p.clicks} clicks`);
    } else if (pages) L.push('- No page sits at position 4 to 20 with 20 or more impressions yet.');
    L.push('');
  }
  while (L.length && L[L.length - 1] === '') L.pop();
  return scrubAt(L.slice(0, BRIEF_MAX_LINES).join('\n')) + '\n';
}

// --- loaders (network; each optional) ------------------------------------------------------

let P, CFG, DRY = false, JSON_OUT = false;
const dirOf = () => path.join(cacheDir(P.slug), 'search');
const SLICE = () => path.join(dirOf(), DRY ? 'slice-test.json' : 'slice.json');
const LIVE_SLICE = () => path.join(dirOf(), 'slice.json');
const BRIEF = () => path.join(dirOf(), 'brief.md');
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
function writeAtomic(file, text) { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); }
const brandPath = (v) => { if (!v) return null; const s = String(v).replace(/^~(?=\/|$)/, process.env.HOME); return path.isAbsolute(s) ? s : path.join(P.dir, s); };
const unreachable = (e) => /fetch failed|ECONNREFUSED|abort|timeout|ENOTFOUND/i.test(String(e && (e.cause?.code || e.message || e)));

async function init() {
  P = await loadProject();
  useZone(defaultZone(P));
  const startLine = String(projectGet(P, 'search.start_line', '') || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startLine)) throw new Error('Set search.start_line in brand.yaml (YYYY-MM-DD, the day the search work went live)');
  CFG = {
    startLine,
    dataStart: String(projectGet(P, 'search.state.data_start', '') || addDaysYmd(startLine, -90)),
    goalPath: projectGet(P, 'search.state.goal_path', projectGet(P, 'search.cta_path', '/contact')),
    tagOrder: projectGet(P, 'search.rank_tag_order', []) || [],
    excludeSources: projectGet(P, 'search.state.visits.exclude_sources', []) || [],
    site: String(P.data.site || '').replace(/\/$/, ''),
    project: openseoProject(P), tracker: openseoTracker(P),
  };
}

async function posthogQuery(sql) {
  const key = getKey('POSTHOG_PERSONAL_API_KEY'), id = getKey('POSTHOG_PROJECT_ID'), host = getKey('POSTHOG_HOST', 'https://us.posthog.com').replace(/\/$/, '');
  const res = await fetch(`${host}/api/projects/${encodeURIComponent(id)}/query/`, {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: { kind: 'HogQLQuery', query: sql } }), signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`PostHog HTTP ${res.status}`);
  return (await res.json()).results || [];
}
/** The site's pageviews and leads, from PostHog or two Supabase tables, or null when neither is set up. */
async function loadSiteRows() {
  const source = projectGet(P, 'search.state.visits.source', '');
  const since = CFG.dataStart;
  if (source === 'posthog' && getKey('POSTHOG_PERSONAL_API_KEY') && getKey('POSTHOG_PROJECT_ID')) {
    const pv = await posthogQuery(`select timestamp, properties.$pathname, properties.$referrer, distinct_id from events where event = '$pageview' and timestamp >= toDateTime('${since} 00:00:00') order by timestamp limit 200000`);
    const leadEvent = String(projectGet(P, 'search.state.visits.lead_event', '') || '').replace(/[^A-Za-z0-9_$ .-]/g, '');
    const leads = leadEvent ? await posthogQuery(`select timestamp, distinct_id, properties.stage, properties.qualified, properties.$initial_referrer from events where event = '${leadEvent}' and timestamp >= toDateTime('${since} 00:00:00') limit 5000`) : [];
    return {
      pageviews: pv.map(([t, p, r, d]) => ({ created_at: t, path: p, referer: r && r !== '$direct' ? r : null, visitor_id: d })),
      leads: leads.map(([t, d, stage, q, r]) => ({ created_at: t, visitor_id: d, stage: stage || 'completed', qualified: q === true || q === 'true', attribution: { first: { r } } })),
    };
  }
  const pvTable = projectGet(P, 'search.state.visits.pageviews_table', '');
  if (source === 'supabase' && pvTable && hasSupabase()) {
    const leadsTable = projectGet(P, 'search.state.visits.leads_table', '');
    const pvFilter = projectGet(P, 'search.state.visits.pageviews_filter', '');
    const [pageviews, leads] = await Promise.all([
      sbSelect(`${pvTable}?select=created_at,path,referer,visitor_id&created_at=gte.${since}${pvFilter ? `&${pvFilter}` : ''}&order=created_at.asc`),
      leadsTable ? sbSelect(`${leadsTable}?select=created_at,stage,qualified,attribution,visitor_id,source&order=created_at.asc`) : [],
    ]);
    return { pageviews, leads };
  }
  return null;
}

async function loadGsc(now) {
  if (!CFG.project) return { connected: false, reason: 'openseo_not_set_up' };
  try {
    const call = (args) => openseoCall('get_search_console_performance', { projectId: CFG.project, ...args });
    const byDate = await call({ dimensions: ['date'], dateRange: 'last_16_months', rowLimit: 1000 });
    if (!byDate || byDate.ok !== true) return parseGsc({ byDate, now, startLine: CFG.startLine });
    let page = byDate, guard = 0;
    while (page && page.hasMore && Number.isFinite(Number(page.nextStartRow)) && guard++ < 3) {
      page = await call({ dimensions: ['date'], dateRange: 'last_16_months', rowLimit: 1000, startRow: Number(page.nextStartRow) });
      if (page && Array.isArray(page.rows)) byDate.rows = [...(byDate.rows || []), ...page.rows];
    }
    const byQuery = await call({ dimensions: ['query'], dateRange: 'last_28_days', rowLimit: 10 });
    return parseGsc({ byDate, byQuery, now, startLine: CFG.startLine });
  } catch (e) { return { connected: false, reason: unreachable(e) ? 'openseo_not_running' : 'error', detail: String(e.message || e).slice(0, 160) }; }
}
async function loadRanks() {
  if (!CFG.project || !CFG.tracker) return { connected: false, reason: 'openseo_not_set_up', tracked: 0 };
  try {
    const ids = { projectId: CFG.project, trackerId: CFG.tracker };
    const tracker = await openseoCall('get_rank_tracker', { ...ids, limit: 500 });
    if (!(tracker && tracker.results && Number(tracker.results.totalCount))) return parseRanks({ tracker, history: null, saved: null, tagOrder: CFG.tagOrder });
    const history = await openseoCall('get_rank_history', { ...ids, runs: 26, limit: 500 });
    const saved = await openseoCall('list_saved_keywords', { projectId: CFG.project, limit: 250 });
    return parseRanks({ tracker, history, saved, tagOrder: CFG.tagOrder });
  } catch (e) { return { connected: false, reason: unreachable(e) ? 'openseo_not_running' : 'error', detail: String(e.message || e).slice(0, 160) }; }
}

// --- commands --------------------------------------------------------------------------------

function saveSlice(slice) {
  slice.updatedAt = nowIso();
  const text = serializeSlice(slice);
  writeAtomic(SLICE(), text);
  if (DRY) return;
  try {
    const hist = path.join(dirOf(), 'history');
    writeAtomic(path.join(hist, `${zoneYmd(Date.now())}.json`), text);
    for (const f of fs.readdirSync(hist).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort().reverse().slice(HISTORY_KEEP)) fs.unlinkSync(path.join(hist, f));
  } catch (e) { warn(`history snapshot skipped: ${e.message}`); }
}

async function cmdBuild() {
  const prev = readJson(LIVE_SLICE(), null), toMs = Date.now();
  let visits;
  try {
    const rows = await loadSiteRows();
    visits = rows ? buildVisits({ ...rows, now: toMs, startLine: CFG.startLine, dataStart: CFG.dataStart, goalPath: CFG.goalPath, siteHost: hostOf(CFG.site) || '', excludeSources: CFG.excludeSources })
      : { connected: false, reason: 'analytics_not_set_up' };
  } catch (e) { warn(`site numbers failed: ${e.message}`); visits = { connected: false, reason: 'error', detail: String(e.message).slice(0, 160) }; }
  const [gsc, ranks] = await Promise.all([loadGsc(toMs), loadRanks()]);
  const slice = buildSlice({ visits, gsc, ranks, prev, now: toMs, site: CFG.site, startLine: CFG.startLine });
  if (JSON_OUT) { process.stdout.write(serializeSlice(slice)); return slice; }
  saveSlice(slice);
  log(`${DRY ? '[dry run] ' : ''}built -> ${SLICE()}`);
  const V = slice.visits;
  log(`  visits: ${V.connected ? `${V.verdict}; since ${CFG.startLine}: ${V.after.totals.searchVisitors} search visitors, ${V.after.totals.goal} reached ${V.goalPath}, ${V.after.totals.applied} applied` : `not set up (${V.reason})`}`);
  log(`  gsc: ${gsc.connected ? `${gsc.verdict}, ${gsc.months.length} months through ${gsc.through}` : `not connected (${gsc.reason})`}; ranks: ${ranks.connected ? `${ranks.verdict}, ${ranks.counts.top10} in the top 10` : `not connected (${ranks.reason})`}`);
  return slice;
}

async function cmdMarkFailed() {
  const slice = readJson(LIVE_SLICE(), null) || { v: 1, notes: [] };
  slice.runStatus = { ...(slice.runStatus || {}), result: 'failed', lastFailure: nowIso() };
  if (DRY) { log('[dry run] would stamp the slice failed'); return; }
  saveSlice(slice);
}

/** Run the AEO module's free tracker read, best effort (it writes the AI quoted files the brief reads). */
function aeoTracker() {
  const script = path.join(PLUGIN_ROOT, 'modules', 'aeo', 'aeo-check.mjs');
  if (!fs.existsSync(script)) { warn('AEO tracker read skipped (modules/aeo is not installed)'); return; }
  const r = spawnSync(process.execPath, [script, 'tracker', '--client', P.slug, ...(DRY ? ['--dry-run'] : [])], { encoding: 'utf8', timeout: 10 * 60000 });
  if (r.status !== 0) warn(`AEO tracker read skipped: ${String(r.stderr || r.stdout || r.error?.message || '').split('\n').filter(Boolean).slice(-1)[0] || `exit ${r.status}`}`);
}

async function cmdRun() {
  let slice;
  try { slice = await cmdBuild(); } catch (e) { warn(`build failed: ${e.message}`); process.exitCode = 1; return; }
  if (!DRY) { slice.runStatus = { ...(slice.runStatus || {}), lastRun: nowIso(), result: 'ok' }; saveSlice(slice); }
  aeoTracker();
  try { await cmdBrief(); } catch (e) { warn(`brief skipped: ${e.message}`); }
  log('run: ok');
}

async function cmdBrief() {
  const parts = { now: Date.now(), name: P.data.name || P.data.brand_name, siteUrl: CFG.site };
  const lib = await import('./articles-lib.mjs');
  const map = readJson(brandPath(projectGet(P, 'search.topic_map', 'search/topic-map.json')), null);
  lib.useSite(lib.siteFromProject(P, map));
  const s = lib.site(), blogPath = s.blogPath.replace(/\/$/, '');
  parts.rules = [
    ...(s.noSearchTalk ? ['Never say SEO or AEO in public copy unless the piece is about search.'] : []),
    ...(s.titleNever || []).map((t) => `Never write "${t.pattern || t}".`),
  ];
  const missing = [];
  const attempt = async (label, fn) => { try { await fn(); } catch (e) { missing.push(label); warn(`brief: ${label} left out (${String(e.message || e).slice(0, 140)})`); } };
  await attempt('phrases we can win', async () => {
    if (!map) throw new Error('no topic map');
    const { loadVolumes, volumesPath } = await import('./articles-volumes.mjs');
    parts.phrases = briefPhrases({ map, volumes: loadVolumes(volumesPath(P.slug)), questionWorth: lib.questionWorth, primaryPhrase: lib.primaryPhrase, siteUrl: CFG.site, blogPath });
    if (!parts.phrases.length) throw new Error('no phrase has search volume data yet');
  });
  await attempt('live articles', async () => {
    if (!map) throw new Error('no topic map');
    const contentDir = brandPath(projectGet(P, 'search.content_dir'));
    const postDate = (slug) => {
      try {
        const md = fs.readFileSync(path.join(contentDir, `${slug}.md`), 'utf8');
        const fm = md.match(/^---\n([\s\S]*?)\n---/), m = fm && fm[1].match(/^date:\s*['"]?([^'"\n]+)['"]?\s*$/m);
        return m ? m[1].trim() : '';
      } catch { return ''; }
    };
    parts.recent = briefRecent({ map, postDate, now: parts.now, siteUrl: CFG.site, blogPath });
    const topicPath = projectGet(P, 'search.topic_path', null);
    if (topicPath) parts.hubs = (map.hubs || []).map((h) => ({ name: h.name, url: CFG.site + String(topicPath).replace('{hub}', h.id) }));
  });
  parts.alwaysOn = (projectGet(P, 'search.brief_links', []) || []).filter((x) => x && x.url).map((x) => ({ label: x.label || x.url, url: x.url }));
  await attempt('real AI answers', async () => {
    const { openseoSection } = await import('../aeo/openseo.mjs');
    parts.ai = await openseoSection(P, { log: warn });
    try {
      const share = await import('../aeo/ai-share.mjs');
      parts.shareText = share.shareLine(share.fourWeekShare(share.readShareHistory(jsonStore(share.AI_SHARE_STORE, { slug: P.slug }).file), { now: parts.now }), { name: parts.name });
    } catch { /* no share history yet */ }
    if (!parts.ai && !parts.shareText) throw new Error('no finished AI check yet');
  });
  await attempt('Google', async () => {
    if (!CFG.project) throw new Error('OpenSEO is not set up');
    const byQuery = await openseoCall('get_search_console_performance', { projectId: CFG.project, dimensions: ['query'], dateRange: 'last_28_days', rowLimit: 10 });
    if (!byQuery || byQuery.ok !== true) throw new Error(`Search Console ${notConnectedReason(byQuery)}`);
    parts.queries = parseGsc({ byDate: { ok: true, rows: [] }, byQuery, now: parts.now, startLine: CFG.startLine }).topQueries;
    parts.pages = briefPages(await openseoCall('get_search_console_performance', { projectId: CFG.project, dimensions: ['page'], dateRange: 'last_28_days', rowLimit: 250 }));
  });
  const text = renderBrief(parts);
  const lines = text.trimEnd().split('\n').length;
  if (DRY) { process.stdout.write(text); log(`[dry run] brief: ${lines} lines, nothing written`); return; }
  writeAtomic(BRIEF(), text);
  log(`brief -> ${BRIEF()} (${lines} lines${missing.length ? `; left out: ${missing.join(', ')}` : ''})`);
}

const USAGE = `usage: search-state.mjs <build|run|brief|mark-failed> --client <slug> [--dry-run] [--json]
  build        site analytics + Search Console + the rank tracker -> <cache>/<slug>/search/slice.json
  run          build, then the AEO tracker read (free, if modules/aeo is there), then the brief
  brief        the search brief other jobs read -> <cache>/<slug>/search/brief.md
  mark-failed  stamp the slice failed
--dry-run writes slice-test.json instead and prints the brief. Never spends OpenSEO credits.`;

export async function main(argv = process.argv.slice(2)) {
  if (wantsHelp(argv) || !argv.length) { console.log(USAGE); return; }
  DRY = argv.includes('--dry-run'); JSON_OUT = argv.includes('--json');
  const cmd = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--client');
  const commands = { build: cmdBuild, run: cmdRun, brief: cmdBrief, 'mark-failed': cmdMarkFailed };
  if (!commands[cmd]) { console.error(`Unknown command "${cmd}"\n${USAGE}`); process.exitCode = 1; return; }
  await init();
  await commands[cmd]();
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main().catch((e) => { warn(e.message); process.exitCode = 1; });
