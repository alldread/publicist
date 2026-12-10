#!/usr/bin/env node
/**
 * ig-metrics.mjs: the brand's Instagram numbers for the funnel (read only on Instagram, safe to rerun).
 *
 * Uses the Instagram API with Facebook Login (graph.facebook.com): the Instagram business account
 * connected to the brand's Facebook Page, and a token from a Meta app with instagram_basic,
 * instagram_manage_comments, instagram_manage_insights, pages_show_list and pages_read_engagement.
 * docs/funnel.md walks through making one.
 *
 *   refresh              checks the token; tells the owner a week before it stops working
 *   pull [--days 14]     posts of the last 35 days, numbers for the young ones -> the daily table
 *   comments [--days 14] comments on young posts -> keyword counts per post (the account's own
 *                        comments and the test users never count)
 *   account [--days 7]   account numbers per day and the follower count
 *   match                pins each registered post to its Instagram post (through Buffer)
 *   match --set <creative_id> <shortcode or link>
 *   attribution [--days 35] [--recompute]   pins DMs, taps and leads to the post that caused them
 *   prune                drops stored comments older than 90 days
 *   all                  refresh pull comments account match attribution prune
 *
 *   --dry-run   reads happen, nothing is written or sent; with no token it says what it would do
 *   --client <slug>
 *
 * Keys (names from brand.yaml publish.instagram): token_env and user_id_env (the Instagram
 * business account id). Never printed.
 * Exit codes: 0 ok, 1 error, 2 setup missing, 3 partial (no token yet, or one of several steps failed).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getKey, projectGet, bufferCmd, wantsHelp } from '../../lib/env.mjs';
import { jsonStore } from '../../lib/store.mjs';
import { notify } from '../../lib/notify.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { matchKeyword, attribute, duplicateClicks, ms } from './lib.mjs';
import { openDb, eq, and, inValues } from './db.mjs';
import { funnelContext, parseFlags, testUsers, log as mkLog, warn as mkWarn } from './common.mjs';

const execFileP = promisify(execFile);
const log = mkLog('ig-metrics'), warn = mkWarn('ig-metrics');

export const GRAPH = 'https://graph.facebook.com/v25.0';
const MEDIA_FIELDS = 'id,caption,media_type,media_product_type,permalink,shortcode,timestamp,like_count,comments_count';
const FEED_METRICS = ['views', 'reach', 'likes', 'comments', 'saved', 'shares', 'total_interactions', 'profile_visits', 'follows'];
// Reels do not take profile_visits or follows; they add watch time and the skip rate (the share of views
// skipped in the first 3 seconds, Instagram's own read of how well the hook held).
const REELS_METRICS = ['views', 'reach', 'likes', 'comments', 'saved', 'shares', 'total_interactions', 'ig_reels_avg_watch_time', 'reels_skip_rate'];
const OPTIONAL_METRICS = ['ig_reels_avg_watch_time', 'reels_skip_rate', 'profile_visits', 'follows'];
const ACCOUNT_METRICS = ['reach', 'profile_views', 'profile_links_taps', 'follows_and_unfollows'];
const INSIGHTS_PERMISSION = 'instagram_manage_insights';

const MEDIA_LOOKBACK_DAYS = 35;
const YOUNG_DAYS = 14;
const COMMENT_RETENTION_DAYS = 90;
const ALERT_DAYS_LEFT = 7;
const GAP_MS = 100;

/** Account numbers from one day of insights. Pure (tested). */
export function parseAccountInsights(data) {
  const out = { reach: null, profile_views: null, profile_links_taps: null, follows: null, unfollows: null };
  for (const row of data || []) {
    const total = row.total_value?.value ?? row.values?.[0]?.value ?? null;
    if (row.name === 'follows_and_unfollows') {
      let f = null, u = null;
      for (const r of row.total_value?.breakdowns?.[0]?.results || []) {
        const k = String((r.dimension_values || [])[0] || '').toUpperCase();
        if (k === 'FOLLOWER') f = (f || 0) + (r.value || 0);
        else if (k === 'NON_FOLLOWER') u = (u || 0) + (r.value || 0);
      }
      out.follows = f ?? total; out.unfollows = u;
    } else if (row.name in out) out[row.name] = total;
  }
  return out;
}

/** Keyword counts for one post's comments. The brand's own comments and test users never count. Pure (tested). */
export function countKeywordComments(comments, magnets, excluded) {
  const byKw = {};
  const rows = comments.map((c) => {
    const u = c.username ? String(c.username).toLowerCase() : null;
    const own = !!u && excluded.has(u);
    const hit = own ? null : matchKeyword(c.text, magnets);
    if (hit) byKw[hit] = (byKw[hit] || 0) + 1;
    return { ig_comment_id: String(c.id), username: u, text: c.text ?? null, ig_timestamp: c.timestamp ?? null, kw_matched: hit };
  });
  return { rows, byKw, total: Object.values(byKw).reduce((a, b) => a + b, 0) };
}

export const shortcodeFrom = (s) => {
  if (!s) return null;
  const m = /(?:instagram\.com\/(?:p|reel|reels|tv)\/)([A-Za-z0-9_-]+)/.exec(s);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{5,}$/.test(s) ? s : null;
};
export const normCaption = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);

const redact = (s) => String(s).replace(/(access|input)_token=[^&\s]+/g, '$1_token=...');
const sleep = (t) => new Promise((r) => setTimeout(r, t));

async function main() {
  const { flags, pos } = parseFlags(process.argv.slice(2), ['recompute']);
  if (flags.help || !pos.length) { console.log(fileUsage()); return pos.length ? 0 : 1; }
  const DRY = !!flags['dry-run'];
  const ctx = await funnelContext();
  const { project, registry, clock } = ctx;
  const db = openDb(project.slug);
  const tokenName = projectGet(project, 'publish.instagram.token_env', projectGet(project, 'funnel.instagram.token_env', 'IG_ACCESS_TOKEN'));
  const userName = projectGet(project, 'publish.instagram.user_id_env', projectGet(project, 'funnel.instagram.user_id_env', 'IG_USER_ID'));
  const token = getKey(tokenName), igId = getKey(userName);
  const ownHandle = String(projectGet(project, 'handles.instagram', '') || '').replace(/^@/, '').toLowerCase();
  const excluded = new Set([ownHandle, ...testUsers(project)].filter(Boolean));
  const keywordMagnets = registry.magnets.filter((m) => m.keyword);
  const tokenState = jsonStore('funnel-ig-token', { slug: project.slug });
  const mediaCache = jsonStore('funnel-ig-media', { slug: project.slug });
  let missingPermission = false;
  const today = clock.ymd();
  const ageDays = (iso) => Math.round((clock.midnightMs(today) - clock.midnightMs(clock.parts(Date.parse(iso)).ymd)) / 86400000);

  async function graph(p, params = {}) {
    const url = p.startsWith('http') ? new URL(p) : new URL(`${GRAPH}${p}`);
    for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, String(v));
    if (!url.searchParams.has('access_token')) url.searchParams.set('access_token', token);
    const res = await fetch(url);
    const text = await res.text();
    let j; try { j = JSON.parse(text); } catch { j = { raw: text }; }
    await sleep(GAP_MS);
    if (!res.ok || j.error) { const e = j.error || {}; const err = new Error(`graph ${res.status}${e.code ? ` (#${e.code})` : ''}: ${redact(e.message || text.slice(0, 200))}`); err.code = e.code; err.graphMessage = e.message || ''; throw err; }
    return j;
  }
  const isPermissionError = (e) => e?.code === 10 || /does not have permission/i.test(e?.graphMessage || '');

  async function mediaList({ refresh = false } = {}) {
    const c = mediaCache.read(null);
    if (!refresh && c && Date.now() - Date.parse(c.pulledAt) < 6 * 3600000) return c.media;
    const since = Date.now() - MEDIA_LOOKBACK_DAYS * 86400000;
    let url = `/${igId}/media`, params = { fields: MEDIA_FIELDS, limit: 50 };
    const out = [];
    for (let page = 0; page < 20 && url; page++) {
      const j = await graph(url, params);
      const items = j.data || [];
      out.push(...items);
      if (!items.length || Date.parse(items[items.length - 1].timestamp) < since) break;
      url = j.paging?.next || null; params = {};
    }
    const media = out.filter((m) => Date.parse(m.timestamp) >= since);
    if (!DRY) mediaCache.write({ pulledAt: new Date().toISOString(), media });
    return media;
  }

  async function alertOwner(why) {
    const st = tokenState.read({});
    if (Date.now() - (Date.parse(st.lastAlertAt || 0) || 0) < 20 * 3600000) return;
    if (DRY) { log(`[dry-run] would tell the owner: Instagram token ${why}`); return; }
    await notify({ title: 'Instagram token', body: `${why}. Make a new one (docs/funnel.md, "The Instagram token") and paste it as ${tokenName} in the env file.`, kind: 'failed' });
    tokenState.write({ ...st, lastAlertAt: new Date().toISOString() });
  }

  const steps = {
    async refresh() {
      let d = null;
      try { d = (await graph('/debug_token', { input_token: token })).data || null; }
      catch (e) { if (e.code === 190) { await alertOwner('is not valid any more, the numbers stopped'); throw e; } warn(`debug_token failed: ${e.message}`); return; }
      if (d && d.is_valid === false) { await alertOwner('is not valid any more, the numbers stopped'); throw new Error('Meta says the token is not valid'); }
      const ends = [d?.expires_at, d?.data_access_expires_at].filter((x) => x).map((x) => x * 1000);
      const soonest = ends.length ? Math.min(...ends) : null;
      const left = soonest ? (soonest - Date.now()) / 86400000 : Infinity;
      if (!(d?.scopes || []).includes(INSIGHTS_PERMISSION)) { missingPermission = true; warn(`the token lacks ${INSIGHTS_PERMISSION}: post and account numbers are skipped until a new token has it`); }
      if (left <= 0) { await alertOwner('has expired, the numbers stopped'); throw new Error('the token expired'); }
      if (left < ALERT_DAYS_LEFT) await alertOwner(`stops working in ${Math.floor(left)} days`);
      log(`token works${Number.isFinite(left) ? `, ${Math.floor(left)} days left` : ', no end date'}`);
    },
    async pull() {
      const maxAge = Number(flags.days) || YOUNG_DAYS;
      const media = await mediaList({ refresh: true });
      const young = media.filter((m) => ageDays(m.timestamp) <= maxAge);
      log(`${media.length} posts in ${MEDIA_LOOKBACK_DAYS} days, ${young.length} young enough for numbers`);
      const rows = [];
      for (const m of young) {
        let values = {}, error = null;
        if (!missingPermission) {
          let metrics = m.media_product_type === 'REELS' ? [...REELS_METRICS] : [...FEED_METRICS];
          for (let attempt = 0; attempt < 2; attempt++) {
            try { const j = await graph(`/${m.id}/insights`, { metric: metrics.join(',') }); for (const r of j.data || []) values[r.name] = r.values?.[0]?.value ?? r.total_value?.value ?? null; error = null; break; }
            catch (e) {
              error = e.message;
              if (isPermissionError(e)) { missingPermission = true; break; }
              // Meta renames or drops metrics now and then: drop the ones it names (or the optional ones) and retry once
              let bad = metrics.filter((n) => new RegExp(`(^|[^a-z_])${n}([^a-z_]|$)`, 'i').test(e.graphMessage || ''));
              if (!bad.length) bad = metrics.filter((n) => OPTIONAL_METRICS.includes(n));
              if (attempt === 1 || !bad.length) break;
              metrics = metrics.filter((n) => !bad.includes(n));
            }
          }
        }
        if (error) warn(`${m.shortcode || m.id}: numbers not read (${error})`);
        rows.push({ ig_media_id: m.id, pulled_on: today, pulled_at: new Date().toISOString(), age_days: ageDays(m.timestamp),
          views: values.views ?? null, reach: values.reach ?? null, likes: values.likes ?? m.like_count ?? null, comments: values.comments ?? m.comments_count ?? null,
          saved: values.saved ?? null, shares: values.shares ?? null, total_interactions: values.total_interactions ?? null, profile_visits: values.profile_visits ?? null,
          follows: values.follows ?? null, avg_watch_time_ms: values.ig_reels_avg_watch_time ?? null, reels_skip_rate: values.reels_skip_rate ?? null });
      }
      if (DRY) { for (const r of rows) log(`[dry-run] ${r.ig_media_id} day ${r.age_days}: views ${r.views} reach ${r.reach} likes ${r.likes}`); return; }
      log(`stored ${await db.upsert('daily', rows, ['ig_media_id', 'pulled_on'])} daily rows for ${today}`);
      const pinned = inValues('ig_media_id', rows.map((r) => r.ig_media_id));
      const regs = rows.length ? await db.select('posts', { query: pinned.filter, where: pinned.where }) : [];
      for (const p of regs) { const r = rows.find((x) => x.ig_media_id === p.ig_media_id); if (r) await db.patch('posts', and(eq('creative_id', p.creative_id), eq('channel', p.channel)), { latest: r, updated_at: new Date().toISOString() }); }
    },
    async comments() {
      const maxAge = Number(flags.days) || YOUNG_DAYS;
      const media = (await mediaList()).filter((m) => ageDays(m.timestamp) <= maxAge);
      let total = 0, kw = 0, failed = 0;
      for (const m of media) {
        let list = [];
        try { let url = `/${m.id}/comments`, params = { fields: 'id,text,username,timestamp', limit: 100 }; for (let p = 0; p < 30 && url; p++) { const j = await graph(url, params); list.push(...(j.data || [])); url = j.paging?.next || null; params = {}; } }
        catch (e) { failed++; warn(`${m.shortcode || m.id}: comments not read (${e.message})`); continue; }
        const c = countKeywordComments(list, keywordMagnets, excluded);
        total += c.rows.length; kw += c.total;
        if (DRY) { log(`[dry-run] ${m.shortcode || m.id}: ${c.rows.length} comments, ${c.total} keyword ${JSON.stringify(c.byKw)}`); continue; }
        await db.upsert('comments', c.rows.map((r) => ({ ...r, ig_media_id: m.id, pulled_at: new Date().toISOString() })), ['ig_comment_id']);
        await db.upsert('daily', [{ ig_media_id: m.id, pulled_on: today, age_days: ageDays(m.timestamp), keyword_comments: c.total, keyword_comments_by_kw: c.byKw }], ['ig_media_id', 'pulled_on']);
        await db.patch('posts', eq('ig_media_id', m.id), { keyword_comments: { total: c.total, by_kw: c.byKw, comments: c.rows.length, pulled_on: today }, updated_at: new Date().toISOString() });
      }
      log(`comments: ${media.length} posts, ${total} comments, ${kw} keyword comments${failed ? `, ${failed} failed` : ''}`);
      if (failed && failed === media.length) throw new Error('no comments could be read');
    },
    async account() {
      const days = Math.max(1, Math.min(30, Number(flags.days) || 7));
      let followers = null;
      try { followers = (await graph(`/${igId}`, { fields: 'followers_count' })).followers_count ?? null; } catch (e) { warn(`followers: ${e.message}`); }
      let ok = 0;
      for (let i = days - 1; i >= 0 && !missingPermission; i--) {
        const day = clock.ymdShift(today, -i);
        const since = Math.floor(clock.midnightMs(day) / 1000), until = Math.floor(clock.midnightMs(clock.ymdShift(day, 1)) / 1000) - 1;
        const base = { metric: ACCOUNT_METRICS.join(','), period: 'day', metric_type: 'total_value', since, until };
        let data = null;
        try { data = (await graph(`/${igId}/insights`, { ...base, breakdown: 'follow_type' })).data; }
        catch (e1) {
          if (isPermissionError(e1)) { missingPermission = true; break; }
          try { data = (await graph(`/${igId}/insights`, base)).data; } catch (e2) { if (isPermissionError(e2)) { missingPermission = true; break; } warn(`${day}: ${e2.message}`); continue; }
        }
        const row = { day, ...parseAccountInsights(data), ...(i === 0 ? { followers } : {}) };
        if (DRY) log(`[dry-run] ${day}: ${JSON.stringify(row)}`); else await db.upsert('account', [row], ['day']);
        ok++;
      }
      if (missingPermission && followers !== null && !DRY) await db.upsert('account', [{ day: today, followers }], ['day']);
      log(`account: ${ok} day(s)${followers !== null ? `, followers ${followers}` : ''}`);
    },
    async match() {
      const media = await mediaList();
      const bySc = new Map(media.map((m) => [m.shortcode, m]));
      const setMatch = async (creativeId, m, method) => {
        const body = { ig_media_id: m.id, permalink: m.permalink || null, posted_at: m.timestamp || null, media_product_type: m.media_product_type || null, match_method: method, updated_at: new Date().toISOString() };
        if (DRY) { log(`[dry-run] would pin ${creativeId} to ${m.shortcode} (${method})`); return; }
        await db.patch('posts', and(eq('creative_id', creativeId), eq('channel', 'instagram')), body);
        log(`pinned ${creativeId} to ${m.shortcode} (${method})`);
      };
      if (flags.set) {
        const sc = shortcodeFrom(pos[1]); const m = bySc.get(sc);
        if (!m) throw new Error(`match --set: ${pos[1]} is not among the last ${MEDIA_LOOKBACK_DAYS} days of posts`);
        return setMatch(flags.set, m, 'manual');
      }
      const todo = (await db.select('posts', { query: 'channel=eq.instagram&ig_media_id=is.null', where: (p) => p.channel === 'instagram' && !p.ig_media_id })).filter((p) => p.match_method !== 'manual');
      if (!todo.length) { log('match: every Instagram post is pinned'); return; }
      const buf = bufferCmd();
      for (const r of todo) {
        let bp = {};
        if (r.buffer_post_id && getKey('BUFFER_API_KEY')) {
          try { const { stdout } = await execFileP(buf.cmd, [...buf.pre, 'posts', 'get', '--id', r.buffer_post_id, '--output', 'json', '--quiet'], { env: { ...process.env, BUFFER_API_KEY: getKey('BUFFER_API_KEY') }, maxBuffer: 1 << 24 }); const j = JSON.parse(stdout); bp = j.post || j.data || j; }
          catch (e) { if (!/not found/i.test(String(e.stderr || e.message))) warn(`${r.creative_id}: Buffer read failed`); }
        }
        const sc = shortcodeFrom(bp.externalLink);
        if (sc && bySc.get(sc)) { await setMatch(r.creative_id, bySc.get(sc), 'buffer_link'); continue; }
        // a post Instagram made from a reminder has no link in Buffer: match on the caption and the time
        const head = normCaption(r.caption || bp.text);
        const anchor = Date.parse(r.scheduled_at || bp.sentAt || bp.dueAt || '');
        const cands = media.filter((m) => head && normCaption(m.caption) === head && (!Number.isFinite(anchor) || Math.abs(Date.parse(m.timestamp) - anchor) <= 12 * 3600000));
        if (cands.length === 1) await setMatch(r.creative_id, cands[0], 'caption_time');
        else log(`${r.creative_id}: ${cands.length ? 'more than one' : 'no'} post matches; tried again next run`);
      }
    },
    async attribution() {
      const days = Number(flags.days) || 35;
      const since = Date.now() - days * 86400000;
      const sinceIso = new Date(since).toISOString();
      const posts = (await db.select('posts', { query: 'channel=eq.instagram', where: (p) => p.channel === 'instagram' }))
        .map((p) => ({ ...p, kw: p.keyword ? String(p.keyword).toUpperCase() : null, t: ms(p.posted_at || p.scheduled_at) })).filter((p) => Number.isFinite(p.t));
      const comments = (await db.select('comments', { query: 'kw_matched=not.is.null', where: (c) => c.kw_matched }))
        .map((c) => ({ ...c, u: String(c.username || '').toLowerCase(), t: ms(c.ig_timestamp) })).filter((c) => c.u && Number.isFinite(c.t));
      const recent = (r) => ms(r.created_at) >= since;
      const clicks = (await db.select('clicks', { query: `created_at=gte.${sinceIso}`, where: recent })).filter((c) => !c.is_bot);
      const dms = await db.select('dms', { query: `created_at=gte.${sinceIso}`, where: recent });
      const userByMc = new Map(dms.filter((d) => d.mc_user_id && d.ig_username).map((d) => [d.mc_user_id, String(d.ig_username).toLowerCase()]));
      const kwOf = (slug) => registry.magnets.find((m) => m.id === slug)?.keyword || null;
      const patches = [];
      const dups = duplicateClicks(clicks);
      for (const c of clicks) {
        const body = {};
        if (dups.has(c.id) !== !!c.is_dup) body.is_dup = dups.has(c.id);
        if (flags.recompute || !c.post_attribution) {
          if (c.post) body.post_attribution = 'exact';
          else { const r = attribute({ t: ms(c.created_at), keyword: c.kw || kwOf(c.slug), username: userByMc.get(c.mc_user_id) }, posts, comments); body.post_attribution = r.post_attribution; if (r.post) body.post = r.post; }
        }
        if (Object.keys(body).length) patches.push(['clicks', c.id, body]);
      }
      for (const d of dms) {
        if (!flags.recompute && d.post_attribution) continue;
        if (d.post) { patches.push(['dms', d.id, { post_attribution: 'exact' }]); continue; }
        const r = attribute({ t: ms(d.created_at), keyword: d.keyword || kwOf(d.magnet), username: d.ig_username || userByMc.get(d.mc_user_id) }, posts, comments);
        patches.push(['dms', d.id, { post_attribution: r.post_attribution, ...(r.post ? { post: r.post } : {}) }]);
      }
      if (!patches.length) { log('attribution: nothing to update'); return; }
      if (DRY) { log(`[dry-run] would update ${patches.length} rows`); return; }
      let n = 0;
      for (const [t, id, body] of patches) n += await db.patch(t, eq('id', id), body);
      log(`attribution: updated ${n} rows`);
    },
    async prune() {
      const cut = new Date(Date.now() - COMMENT_RETENTION_DAYS * 86400000).toISOString();
      if (DRY) { log(`[dry-run] would drop comments stored before ${cut.slice(0, 10)}`); return; }
      log(`pruned ${await db.remove('comments', { filter: `ig_timestamp=lt.${cut}`, where: (c) => ms(c.ig_timestamp) < Date.parse(cut) })} old comments`);
    },
  };

  const ALL = ['refresh', 'pull', 'comments', 'account', 'match', 'attribution', 'prune'];
  const NEEDS_TOKEN = new Set(['refresh', 'pull', 'comments', 'account', 'match']);
  let list = pos.flatMap((c) => (c === 'all' ? ALL : [c]));
  if (flags.set && !list.includes('match')) list = ['match'];
  for (const c of list) if (!steps[c]) { console.error(`unknown command "${c}"\n${fileUsage()}`); return 1; }
  let ok = 0, failed = 0, skipped = 0;
  for (const c of list) {
    if (NEEDS_TOKEN.has(c) && (!token || !igId)) {
      if (!skipped) console.error(`${tokenName} / ${userName} are not set in the env file, so the Instagram steps are skipped${DRY ? ' (dry run: nothing would be read)' : ''}. docs/funnel.md says how to get them.`);
      skipped++; continue;
    }
    try { await steps[c](); ok++; } catch (e) { failed++; warn(`${c} failed: ${e.message}`); }
  }
  if (failed) return ok || skipped ? 3 : 1;
  return skipped || missingPermission ? 3 : 0;
}

function fileUsage() {
  return 'usage: node ig-metrics.mjs refresh|pull|comments|account|match [--set <creative_id> <shortcode>]|attribution|prune|all [--days n] [--recompute] [--dry-run] --client <slug>';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (wantsHelp()) { console.log(fileUsage()); process.exit(0); }
  main().then((c) => process.exit(c)).catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
}
