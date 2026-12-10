#!/usr/bin/env node
/**
 * tiktok-metrics.mjs: the brand's own TikTok numbers for the clip loop. READ ONLY.
 *
 * How it reads: a Chromium profile that stays signed into the brand's TikTok Studio (you sign in once with
 * `login`). It opens the Content list and each due video's Analytics page and LISTENS to the responses the page
 * itself asks for. It never posts, edits, follows or clicks anything, and never sends a request of its own.
 *
 *   tiktok-metrics.mjs login  --client <slug>          open a window; sign into the brand's TikTok once (clears a stop too)
 *   tiktok-metrics.mjs catalog --client <slug> [--full] [--scrolls N]
 *                                                       the video list and counts (views, likes, comments, shares, saves)
 *   tiktok-metrics.mjs refresh --client <slug> [--limit 40] [--recent N] [--hot]
 *                                                       the retention curve for every DUE video (a latest row + a snapshot)
 *   tiktok-metrics.mjs match --client <slug>            pin each video to the clip it came from (caption + post time)
 *   tiktok-metrics.mjs match --set <creative_id> <tiktok_id|permalink> --client <slug>
 *   tiktok-metrics.mjs status --client <slug>           what is stored, what is due, whether TikTok has us stopped
 *   tiktok-metrics.mjs all --client <slug>              = catalog refresh match
 *
 * Flags: --dry-run (reads happen, nothing is written or sent) · --headed (show the window) ·
 *        --account lab (the optional second account set in loops.clip_loop.lab_handle).
 *
 * Schedule: a video is read again 1 day later through age 3 days, every 3 days through 14, every 7 through 30,
 * then frozen. Older than 10 days and views moved under 0.5%: frozen early. Up to 40 a run, one at a time,
 * 8 to 16 seconds apart.
 *
 * Stop rules: a login page, a captcha, a missing session or a 401/403 stops the run at once, leaves that video
 * untouched, tells the owner ONCE (lib/notify.mjs), and every later run exits without opening a browser until
 * `login` clears it. A 429 cools off for 48 hours on its own.
 *
 * The browser profile: TIKTOK_BROWSER_PROFILE (a folder) if set, else <cache>/<brand>/tiktok/profile.
 * The handle: loops.clip_loop.tiktok_handle in brand.yaml (plain text, for example "@alexsample.example").
 * Exit codes: 0 ok · 1 error · 2 config missing (no login yet, no handle set) · 3 partial · 4 stopped (login needed).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { getKey, cacheDir, clientSlug, loadProject, projectGet, projectKey, bufferCmd, wantsHelp } from '../../lib/env.mjs';
import { notify } from '../../lib/notify.mjs';
import { loopStore } from './loop-store.mjs';

const STUDIO = 'https://www.tiktok.com/tiktokstudio';
const BATCH = 40;                    // due videos per run
const THROTTLE_MS = 8000;            // pause between videos, plus up to JITTER_MS
const JITTER_MS = 8000;
const SCROLLS_NIGHTLY = 20;
const SCROLLS_FULL = 40;
const BACKFILL_MAX_AGE_DAYS = 180;   // a video first seen older than this keeps its counts but never gets a curve read
const WATCHDOG_MIN = 25;
const MATCH_WINDOW_H = 12;           // a video must be posted this close to its booked slot
const TIME_ONLY_MIN = 45;            // with no caption match, a lone video this close to the slot still counts
const MATCH_LOOKBACK_DAYS = 45;
const RATE_LIMIT_COOL_H = 48;
const LOGIN_WAIT_MIN = 20;
const HOT_MIN_GAP_H = 6;             // --hot: an open lineage's video is read again once its last read is this old
const HOT_MAX = 12;

// --- pure helpers (exported for the tests) ----------------------------------------------------------------------

/** How soon a video is read again, by age in days. */
export function tier(ageDays) {
  if (ageDays <= 3) return { days: 1, freeze: false };
  if (ageDays <= 14) return { days: 3, freeze: false };
  if (ageDays <= 30) return { days: 7, freeze: false };
  return { days: 365, freeze: true };
}

/** TikTok's retention list -> [{second, retained_fraction}] (a fraction, not a percent). */
export function parseRetention(insight) {
  const list = insight?.video_retention_rate_realtime?.value?.list || [];
  return list.map((p) => ({ second: Math.round(Number(p.timestamp) / 1000), retained_fraction: Number(p.value) }));
}

/** The headline numbers that ride along with the curve. */
export function summarize(insight) {
  const num = (k) => { const v = insight?.[k]?.value?.value; return v === undefined || v === null || Number.isNaN(Number(v)) ? null : Number(v); };
  const tsRaw = insight?.video_traffic_source_percent_realtime?.value;
  const tsArr = Array.isArray(tsRaw) ? tsRaw : (Array.isArray(tsRaw?.value) ? tsRaw.value : []);
  return {
    insight_views: num('realtime_total_video_views'), finish_rate: num('video_finish_rate_realtime'), avg_watch_time: num('video_per_duration_realtime'),
    total_watch_time: num('video_total_duration_realtime'), follows_generated: num('realtime_new_followers'),
    is_after_7d: insight?.video_retention_rate_realtime?.is_after_7d ?? null,
    traffic_source: tsArr.map((t) => ({ source: t.key, fraction: Number(t.value) })),
  };
}

/** One list item from TikTok Studio -> our row shape. */
export function catalogRow(it, username) {
  const n = (v) => (v === undefined || v === null ? null : Number(v));
  return {
    tiktok_id: String(it.item_id), caption: it.desc || '', duration_ms: n(it.duration),
    create_time: it.create_time ? new Date(Number(it.create_time) * 1000).toISOString() : null,
    permalink: username ? `https://www.tiktok.com/@${username}/video/${it.item_id}` : null,
    views: n(it.play_count), likes: n(it.like_count), comments: n(it.comment_count), shares: n(it.share_count), saves: n(it.favorite_count),
  };
}

export const normCaption = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
/** The caption's opening block (before the first blank line), normalized, first 60 characters. */
export function captionHead(s) {
  return normCaption(String(s || '').split(/\n\s*\n/)[0]).slice(0, 60);
}

/**
 * Which TikTok video is this booked clip? `reg` = {creative_id, caption, scheduled_at}, `videos` = unmatched
 * [{tiktok_id, caption, create_time}]. Caption opening inside a 12 hour window first; with no caption hit, a
 * lone video inside 45 minutes of the slot.
 */
export function pickMatch(reg, videos) {
  const anchor = Date.parse(reg.scheduled_at || '');
  if (!Number.isFinite(anchor)) return { video: null, why: 'no scheduled time on the booking' };
  const gap = (v) => Math.abs(Date.parse(v.create_time) - anchor);
  const near = videos.filter((v) => v.create_time && gap(v) <= MATCH_WINDOW_H * 3600000);
  const head = captionHead(reg.caption);
  const sameOpening = (v) => { const h = captionHead(v.caption); if (Math.min(h.length, head.length) < 8) return false; return h.startsWith(head) || head.startsWith(h); };
  const byCaption = near.filter(sameOpening).sort((a, b) => gap(a) - gap(b));
  if (byCaption.length === 1) return { video: byCaption[0], method: 'caption_time' };
  if (byCaption.length > 1) {
    const [first, second] = byCaption;
    if (gap(first) <= TIME_ONLY_MIN * 60000 && gap(second) > TIME_ONLY_MIN * 60000) return { video: first, method: 'caption_time' };
    return { video: null, why: `${byCaption.length} videos share that caption inside ${MATCH_WINDOW_H} h` };
  }
  const tight = near.filter((v) => gap(v) <= TIME_ONLY_MIN * 60000);
  if (tight.length === 1) return { video: tight[0], method: 'time_only' };
  return { video: null, why: near.length ? `no caption match among ${near.length} videos inside ${MATCH_WINDOW_H} h` : `nothing posted inside ${MATCH_WINDOW_H} h of the slot` };
}

/** --hot: the open lineages' videos worth a fresh read now, newest first. A frozen video never comes back. */
export function hotDue(rows, now = Date.now(), gapH = HOT_MIN_GAP_H, max = HOT_MAX) {
  return rows.filter((r) => r.refresh_state !== 'frozen' && (!r.fetched_at || now - Date.parse(r.fetched_at) >= gapH * 3600000))
    .sort((a, b) => String(b.create_time || '').localeCompare(String(a.create_time || ''))).slice(0, max);
}

/** The videos due for a curve read now, oldest due first. */
export function dueRows(rows, now = Date.now(), limit = BATCH) {
  return rows.filter((r) => r.refresh_state === 'active' && r.next_refresh_at && Date.parse(r.next_refresh_at) <= now)
    .sort((a, b) => String(a.next_refresh_at).localeCompare(String(b.next_refresh_at)) || String(b.create_time || '').localeCompare(String(a.create_time || ''))).slice(0, limit);
}

/**
 * The optional second account (format tests run there), or null until BOTH its handle (loops.clip_loop.lab_handle)
 * and its Buffer channel (channels.tiktok_lab.buffer_channel_env) are set.
 */
export function labAccount(project) {
  const handle = String(projectGet(project, 'loops.clip_loop.lab_handle', '') || '').replace(/^@/, '').toLowerCase();
  let channel = '';
  try { channel = projectKey(project, 'channels.tiktok_lab.buffer_channel_env'); } catch {}
  return channel && handle ? { channel, handle, bufferName: 'tiktok_lab' } : null;
}

/** Is this video on the lab account? The handle sits in the permalink the catalog wrote. */
export const onLab = (permalink, handle) => Boolean(handle) && String(permalink || '').toLowerCase().includes(`@${String(handle).toLowerCase()}/video/`);

/** Two health numbers: the share of posts under 10 views (is the account shown at all) and the 90th percentile of views. */
export function health(rows, { now = Date.now(), minH = 48, days = 30 } = {}) {
  const views = rows.filter((r) => r.create_time && r.views != null)
    .filter((r) => { const age = now - Date.parse(r.create_time); return age >= minH * 3600000 && age <= days * 86400000; })
    .map((r) => Number(r.views)).sort((a, b) => a - b);
  if (!views.length) return { n: 0, under10: null, p90: null };
  return { n: views.length, under10: views.filter((v) => v < 10).length / views.length, p90: views[Math.min(views.length - 1, Math.ceil(views.length * 0.9) - 1)] };
}

/** A TikTok id out of an id or a permalink. */
export function tiktokIdFrom(ref) {
  const s = String(ref || '');
  const m = /\/video\/(\d{6,})/.exec(s) || /^(\d{6,})$/.exec(s);
  return m ? m[1] : null;
}

// --- everything below runs only when this file is executed -----------------------------------------------------

const IS_MAIN = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
const USAGE = `usage: tiktok-metrics.mjs <login|catalog|refresh|match|status|all>... --client <slug> [--dry-run] [--headed] [--account lab]

  login                         open a window; sign into the brand's TikTok once (also clears a stop)
  catalog [--full] [--scrolls N]   the video list and counts
  refresh [--limit ${BATCH}] [--recent N] [--hot]   retention for due videos (--hot: open loop lineages first)
  match                         pin videos to the clips they came from
  match --set <creative_id> <tiktok_id|permalink>
  status                        what is stored, what is due, whether we are stopped
  all                           = catalog refresh match

Exit codes: 0 ok · 1 error · 2 config missing · 3 partial · 4 stopped (login or check needed)`;

class Stopped extends Error { constructor(reason) { super(reason); this.reason = reason; } }
class ConfigMissing extends Error {}

if (IS_MAIN) {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv) || !argv.length) { console.log(USAGE); process.exit(0); }
  const flags = { dryRun: false, headed: false, full: false, limit: null, recent: null, set: null, hot: false, scrolls: null, account: 'main' };
  const cmds = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') flags.dryRun = true;
    else if (a === '--headed') flags.headed = true;
    else if (a === '--full') flags.full = true;
    else if (a === '--hot') flags.hot = true;
    else if (a === '--limit') flags.limit = Number(argv[++i]);
    else if (a === '--recent') flags.recent = Number(argv[++i]);
    else if (a === '--scrolls') flags.scrolls = Number(argv[++i]);
    else if (a === '--account') flags.account = String(argv[++i] || '');
    else if (a === '--client') i++;
    else if (a.startsWith('--client=')) continue;
    else if (a === '--set') { flags.set = [argv[i + 1], argv[i + 2]]; i += 2; }
    else if (a.startsWith('--')) { console.error(`unknown flag ${a}\n${USAGE}`); process.exit(1); }
    else cmds.push(a);
  }
  if (!['main', 'lab'].includes(flags.account)) { console.error('--account is main or lab'); process.exit(1); }
  const slug = clientSlug(argv);
  if (!slug) { console.error('[tiktok-metrics] pass --client <slug>'); process.exit(2); }
  let project;
  try { project = await loadProject(slug); } catch (e) { console.error(`[tiktok-metrics] ${e.message}`); process.exit(2); }
  process.exitCode = await main({ project, slug, flags, cmds });
}

async function main({ project, slug, flags, cmds }) {
  const DRY = flags.dryRun;
  const LAB = flags.account === 'lab';
  const lab = labAccount(project);
  const label = LAB ? "the brand's second (lab) TikTok" : "the brand's TikTok";
  const ACCT_FLAG = LAB ? ' --account lab' : '';
  const sub = LAB ? 'tiktok-lab' : 'tiktok';
  const PROFILE_DIR = (!LAB && getKey('TIKTOK_BROWSER_PROFILE')) || (LAB && getKey('TIKTOK_LAB_BROWSER_PROFILE')) || path.join(cacheDir(slug), sub, 'profile');
  const STATE_DIR = path.join(cacheDir(slug), sub);
  const STATE_FILE = path.join(STATE_DIR, 'collector-state.json');
  const pinned = String((LAB ? projectGet(project, 'loops.clip_loop.lab_handle') : projectGet(project, 'loops.clip_loop.tiktok_handle')) || '').replace(/^@/, '').toLowerCase();
  const pinField = LAB ? 'loops.clip_loop.lab_handle' : 'loops.clip_loop.tiktok_handle';
  const db = loopStore({ slug });
  const self = `node modules/loops/tiktok-metrics.mjs`;

  const nowIso = () => new Date().toISOString();
  const log = (...a) => console.log('[tiktok-metrics]', ...a);
  const warn = (...a) => console.error('[tiktok-metrics]', ...a);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const loadState = () => { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; } };
  const saveState = (patch) => { const next = { ...loadState(), ...patch }; if (DRY) return next; fs.mkdirSync(STATE_DIR, { recursive: true }); fs.writeFileSync(STATE_FILE, JSON.stringify(next, null, 2)); return next; };
  const isRateLimit = (reason) => /429/.test(reason || '');
  const own = (permalink) => !lab || onLab(permalink, lab.handle) === LAB;

  async function recordStop(reason) {
    const st = loadState();
    const patch = { blockedSince: st.blockedSince || nowIso(), blockedReason: reason };
    if (!isRateLimit(reason) && !st.notifiedAt) {
      if (!DRY) await notify({ title: 'TikTok numbers paused', kind: 'failed',
        body: `TikTok asked for a login or a security check on ${label} (${reason}), so the clip loop's numbers are paused. Nothing is broken and nothing was posted. Ask Claude for "TikTok login" (or run: ${self} login --client ${slug}${ACCT_FLAG}).` });
      patch.notifiedAt = nowIso();
    }
    saveState(patch);
  }
  function standingStop() {
    const st = loadState();
    if (!st.blockedSince) return null;
    if (isRateLimit(st.blockedReason)) {
      const hours = (Date.now() - Date.parse(st.blockedSince)) / 3600000;
      if (hours >= RATE_LIMIT_COOL_H) { saveState({ blockedSince: null, blockedReason: null, notifiedAt: null }); return null; }
      return `${st.blockedReason}; cooling off until ${new Date(Date.parse(st.blockedSince) + RATE_LIMIT_COOL_H * 3600000).toISOString()}`;
    }
    return st.blockedReason || 'login needed';
  }

  let CONTEXT = null;
  async function openContext({ headed = flags.headed, forLogin = false } = {}) {
    if (CONTEXT) return CONTEXT;
    if (!forLogin && !fs.existsSync(PROFILE_DIR)) throw new ConfigMissing(`no saved login for ${label} yet. Run: ${self} login --client ${slug}${ACCT_FLAG}`);
    let chromium;
    try { ({ chromium } = await import('playwright')); } catch (e) { throw new Error(`playwright is not installed: ${e.message}`); }
    fs.mkdirSync(PROFILE_DIR, { recursive: true });
    try {
      CONTEXT = await chromium.launchPersistentContext(PROFILE_DIR, { headless: !headed, ...(headed ? {} : { channel: 'chromium' }), viewport: { width: 1400, height: 950 }, args: ['--disable-blink-features=AutomationControlled'] });
    } catch (e) {
      if (/ProcessSingleton|profile is already in use|SingletonLock/i.test(e.message)) throw new Error('the TikTok profile is already open in another window (is a login window still up?). Close it and run again.');
      throw e;
    }
    return CONTEXT;
  }
  async function closeContext() { if (!CONTEXT) return; try { await CONTEXT.close(); } catch {} CONTEXT = null; }
  const hasSession = async (ctx) => (await ctx.cookies('https://www.tiktok.com')).some((c) => c.name === 'sessionid');
  const studioUsername = (page) => page.evaluate(() => {
    const a = document.querySelector('[data-tt="components_PostInfoCell_a"]');
    const m = a && (a.getAttribute('href') || '').match(/@([^/]+)\//);
    return m ? m[1] : null;
  }).catch(() => null);

  /** Buffer post ids booked on the lab channel since `fromMs`. null = Buffer could not be read. */
  function labBufferIds(fromMs) {
    if (!lab) return new Set();
    const org = getKey('BUFFER_ORG_ID');
    if (!org || !getKey('BUFFER_API_KEY')) return null;
    const ids = new Set(); const t = bufferCmd(); let after = null;
    for (let page = 0; page < 12; page++) {
      const filter = { organizationId: org, filter: { channelIds: [lab.channel], dueAt: { start: new Date(fromMs).toISOString(), end: new Date(Date.now() + 86400000).toISOString() }, status: ['scheduled', 'sent'] }, sort: [{ field: 'dueAt', direction: 'asc' }] };
      const a = ['posts', 'list', '--organization-id', org, '--limit', '100', '--output', 'json', '--quiet', '--json', JSON.stringify(filter), '--fields', 'items.id,pageInfo.hasNextPage,pageInfo.endCursor'];
      if (after) a.push('--after', after);
      const r = spawnSync(t.cmd, [...t.pre, ...a], { encoding: 'utf8', maxBuffer: 1 << 26 });
      if (r.status !== 0) { warn(`buffer posts list failed: ${String(r.stderr || '').slice(0, 200)}`); return null; }
      let j; try { j = JSON.parse(r.stdout); } catch { return null; }
      for (const it of j.items || []) ids.add(it.id);
      if (!j.pageInfo?.hasNextPage || !j.pageInfo.endCursor) return ids;
      after = j.pageInfo.endCursor;
    }
    return ids;
  }

  async function cmdLogin() {
    const ctx = await openContext({ headed: true, forLogin: true });
    const page = ctx.pages()[0] || (await ctx.newPage());
    await page.goto(STUDIO, { waitUntil: 'domcontentloaded' }).catch((e) => warn(`nav note: ${e.message}`));
    log(`A Chromium window is open. Sign into ${label}${pinned ? ` (@${pinned})` : ''}. Waiting up to ${LOGIN_WAIT_MIN} minutes...`);
    const deadline = Date.now() + LOGIN_WAIT_MIN * 60000;
    let signedIn = false;
    while (Date.now() < deadline) { if (await hasSession(ctx)) { signedIn = true; break; } await sleep(3000); }
    if (!signedIn) throw new Error(`no login after ${LOGIN_WAIT_MIN} minutes; window closed. Run login again when ready.`);
    await sleep(4000);
    await page.goto(`${STUDIO}/content`, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await sleep(7000);
    const username = await studioUsername(page);
    saveState({ username, loggedInAt: nowIso(), blockedSince: null, blockedReason: null, notifiedAt: null });
    if (!username) warn('signed in, but the handle could not be read off the Content page (no posts listed yet?).');
    else if (!pinned) log(`signed in as @${username}. Put it in brand.yaml: ${pinField}: "@${username}"`);
    else if (pinned !== username.toLowerCase()) warn(`signed in as @${username}, but brand.yaml says @${pinned} (${pinField}). This is the WRONG account; nothing is collected until they agree.`);
    else log(`signed in as @${username}, which matches brand.yaml. The login is saved; this window will close.`);
    await sleep(2000);
  }

  async function cmdCatalog() {
    if (!pinned) throw new ConfigMissing(`${pinField} is not set in brand.yaml (run login, then put the handle it prints there)`);
    const ctx = await openContext();
    if (!(await hasSession(ctx))) throw new Stopped('session-expired');
    const existing = await db.all('tiktok_metrics');
    const known = new Set(existing.map((r) => r.tiktok_id));
    const scrolls = flags.scrolls || (flags.full || known.size === 0 ? SCROLLS_FULL : SCROLLS_NIGHTLY);
    const items = new Map(); let blocked = null;
    ctx.on('response', async (resp) => {
      try {
        if (!/item_list\/v1/.test(resp.request().url())) return;
        if ([401, 403, 429].includes(resp.status())) { blocked = `list-http-${resp.status()}`; return; }
        const j = await resp.json().catch(() => null);
        if (j && Array.isArray(j.item_list)) for (const it of j.item_list) if (it && it.item_id) items.set(String(it.item_id), it);
      } catch {}
    });
    const page = ctx.pages()[0] || (await ctx.newPage());
    await page.goto(`${STUDIO}/content`, { waitUntil: 'domcontentloaded' });
    await sleep(6000);
    if (/\/(login|captcha|challenge)(\/|\?|$)/i.test(page.url())) throw new Stopped('login-or-challenge');
    const username = await studioUsername(page);
    if (!username) { if (blocked) throw new Stopped(blocked); throw new Error('could not read the handle off the Content page (layout change, or no posts). Nothing written.'); }
    if (username.toLowerCase() !== pinned) throw new ConfigMissing(`the saved login is @${username}, but brand.yaml says @${pinned}. Wrong account; nothing written. Run login again with the right account.`);
    log(`@${username}: ${items.size} videos after the first load; scrolling (up to ${scrolls} cycles)`);
    await page.mouse.move(700, 500).catch(() => {});
    let stall = 0, prev = items.size;
    for (let i = 0; i < scrolls && stall < 5 && !blocked; i++) {
      await page.evaluate(async () => {
        const c = document.querySelector('[data-tt="components_PostTable_Container"]');
        const el = c || document.scrollingElement;
        for (let s = 0; s < 8; s++) { el.scrollTop = el.scrollTop + 600; await new Promise((r) => setTimeout(r, 180)); }
      }).catch(() => {});
      await page.mouse.wheel(0, 3000).catch(() => {});
      await sleep(2600);
      if (items.size > prev) stall = 0; else stall++;
      prev = items.size;
    }
    if (blocked) throw new Stopped(blocked);
    if (!items.size) throw new Error('the Content list returned no videos (layout or endpoint change). Nothing written.');
    const catalogAt = nowIso();
    const rows = [...items.values()].map((it) => catalogRow(it, username)).sort((a, b) => String(b.create_time).localeCompare(String(a.create_time)));
    const fresh = rows.filter((r) => !known.has(r.tiktok_id));
    log(`catalog: ${rows.length} videos, ${fresh.length} new`);
    if (DRY) { log('[dry-run] nothing written'); return; }
    const stamp = (r) => ({ ...r, catalog_at: catalogAt, updated_at: catalogAt });
    await db.upsert('tiktok_metrics', rows.filter((r) => known.has(r.tiktok_id)).map(stamp));
    const cutoff = Date.now() - BACKFILL_MAX_AGE_DAYS * 86400000;
    await db.upsert('tiktok_metrics', fresh.map((r) => ({ ...stamp(r), refresh_state: r.create_time && Date.parse(r.create_time) < cutoff ? 'frozen' : 'active', next_refresh_at: catalogAt, first_seen: catalogAt })));
    saveState({ username, lastCatalogAt: catalogAt, lastCatalogCount: rows.length });
  }

  async function pullRetention(ctx, itemId) {
    const page = await ctx.newPage();
    try {
      let insight = null, blocked = null;
      page.on('response', async (resp) => {
        try {
          const url = resp.request().url();
          if (!/aweme\/v2\/data\/insight\//.test(url) || !url.includes(String(itemId))) return;
          if ([401, 403, 429].includes(resp.status())) { blocked = `insight-http-${resp.status()}`; return; }
          const j = await resp.json().catch(() => null);
          if (j && j.video_retention_rate_realtime) insight = j;
        } catch {}
      });
      await page.goto(`${STUDIO}/analytics/${itemId}`, { waitUntil: 'domcontentloaded' });
      for (let i = 0; i < 30 && !insight && !blocked; i++) await sleep(500);
      if (/\/(login|captcha|challenge)(\/|\?|$)/i.test(page.url())) blocked = 'login-or-challenge';
      if (!blocked && !(await hasSession(ctx))) blocked = 'session-expired';
      if (!blocked && await page.locator('iframe[src*="captcha"], [id*="captcha"]').first().isVisible().catch(() => false)) blocked = 'captcha-visible';
      if (blocked) return { ok: false, reason: blocked, stop: true };
      if (!insight) return { ok: false, reason: 'no-analytics-response', noResponse: true };
      const curve = parseRetention(insight);
      return { ok: curve.length > 0, reason: curve.length ? null : 'empty-curve', curve, summary: summarize(insight) };
    } finally { await page.close().catch(() => {}); }
  }

  async function hotRows() {
    const lin = await db.all('clip_lineages', { status: ['waiting', 'round_due', 'round_scheduled', 'winner_due'] });
    if (!lin.length) return [];
    const reg = await db.all('clip_registry', { lineage_id: lin.map((l) => l.lineage_id) });
    if (!reg.length) return [];
    return hotDue((await db.all('tiktok_metrics', { creative_id: reg.map((r) => r.creative_id) })).filter((r) => own(r.permalink)));
  }
  const earliest = (a, b) => (a && Date.parse(a) < Date.parse(b) ? a : b);

  async function cmdRefresh() {
    const limit = flags.limit || BATCH;
    const all = (await db.all('tiktok_metrics')).filter((r) => own(r.permalink));
    let due = flags.recent
      ? all.filter((r) => r.create_time).sort((a, b) => String(b.create_time).localeCompare(String(a.create_time))).slice(0, flags.recent)
      : dueRows(all, Date.now(), limit);
    if (flags.hot) {
      const hot = await hotRows();
      const seen = new Set(hot.map((h) => h.tiktok_id));
      due = [...hot.map((h) => ({ ...h, hotOnly: !(h.next_refresh_at && Date.parse(h.next_refresh_at) <= Date.now()) })), ...due.filter((d) => !seen.has(d.tiktok_id))].slice(0, limit);
      if (hot.length) log(`refresh: ${hot.length} loop video${hot.length === 1 ? '' : 's'} first (--hot)`);
    }
    if (!due.length) { log('refresh: nothing due'); return; }
    const prevViews = new Map();
    for (const r of (await db.all('tiktok_metric_snapshots', { tiktok_id: due.map((d) => d.tiktok_id) })).sort((a, b) => String(b.snapshot_at).localeCompare(String(a.snapshot_at)))) if (!prevViews.has(r.tiktok_id)) prevViews.set(r.tiktok_id, r.insight_views);
    const ctx = await openContext();
    if (!(await hasSession(ctx))) throw new Stopped('session-expired');
    log(`refresh: ${due.length} video${due.length === 1 ? '' : 's'} (one at a time, ${THROTTLE_MS / 1000} to ${(THROTTLE_MS + JITTER_MS) / 1000} s apart)`);
    let pulled = 0, empty = 0, frozen = 0, missStreak = 0;
    for (let i = 0; i < due.length; i++) {
      const v = due[i];
      const age = (Date.now() - Date.parse(v.create_time)) / 86400000;
      const res = await pullRetention(ctx, v.tiktok_id);
      if (res.stop) throw new Stopped(res.reason);
      const now = nowIso();
      const inDays = (d) => new Date(Date.now() + d * 86400000).toISOString();
      if (res.ok) {
        missStreak = 0;
        const s = res.summary, t = tier(age);
        let freeze = t.freeze;
        const before = prevViews.get(v.tiktok_id);
        if (!freeze && age > 10 && before && s.insight_views != null && Math.abs(s.insight_views - before) / Math.max(1, before) < 0.005) freeze = true;
        const nums = { insight_views: s.insight_views, finish_rate: s.finish_rate, avg_watch_time: s.avg_watch_time, total_watch_time: s.total_watch_time == null ? null : Math.round(s.total_watch_time),
          follows_generated: s.follows_generated, is_after_7d: s.is_after_7d, traffic_source: s.traffic_source, retention_curve: res.curve };
        if (DRY) log(`[dry-run] ${v.tiktok_id} age ${age.toFixed(0)}d views ${s.insight_views} points ${res.curve.length}`);
        else {
          await db.insert('tiktok_metric_snapshots', [{ tiktok_id: v.tiktok_id, snapshot_at: now, age_days: Math.round(age), views: v.views, likes: v.likes, comments: v.comments, shares: v.shares, saves: v.saves, catalog_at: v.catalog_at, ...nums }]);
          await db.patch('tiktok_metrics', { tiktok_id: v.tiktok_id }, { ...nums, fetched_at: now, updated_at: now, refresh_count: (v.refresh_count || 0) + 1,
            refresh_state: freeze ? 'frozen' : 'active', next_refresh_at: v.hotOnly ? earliest(v.next_refresh_at, inDays(freeze ? 365 : t.days)) : inDays(freeze ? 365 : t.days) });
          log(`read ${v.tiktok_id} age ${age.toFixed(0)}d views ${s.insight_views} points ${res.curve.length}${freeze ? ' [frozen]' : ''}`);
        }
        pulled++; if (freeze) frozen++;
      } else {
        if (res.noResponse) missStreak++; else missStreak = 0;
        const freeze = age > 30;
        if (!DRY) await db.patch('tiktok_metrics', { tiktok_id: v.tiktok_id }, { updated_at: now, refresh_count: (v.refresh_count || 0) + 1, refresh_state: freeze ? 'frozen' : 'active', next_refresh_at: v.hotOnly ? earliest(v.next_refresh_at, inDays(freeze ? 365 : 2)) : inDays(freeze ? 365 : 2) });
        empty++; if (freeze) frozen++;
        log(`no data for ${v.tiktok_id} age ${age.toFixed(0)}d (${res.reason})${freeze ? ' [frozen]' : ''}`);
        if (missStreak >= 2) { const e = new Error('two analytics pages in a row returned nothing; stopped for now to be safe (not a login problem)'); e.partial = true; throw e; }
      }
      if (i < due.length - 1) await sleep(THROTTLE_MS + Math.floor(Math.random() * JITTER_MS));
    }
    const left = dueRows((await db.all('tiktok_metrics')).filter((r) => own(r.permalink)), Date.now(), 1e6).length;
    log(`refresh: ${pulled} read, ${empty} empty, ${frozen} frozen, ${left} still due`);
    saveState({ lastOk: nowIso(), lastPulled: pulled, stillDue: left });
  }

  async function cmdMatch() {
    if (flags.set) {
      const [creativeId, ref] = flags.set; const id = tiktokIdFrom(ref);
      if (!creativeId || !id) throw new Error('match --set needs <creative_id> <tiktok_id|permalink>');
      if (!(await db.all('tiktok_metrics', { tiktok_id: id })).length) throw new Error(`video ${id} is not stored yet (run catalog first)`);
      if (DRY) { log(`[dry-run] would match ${creativeId} to ${id} by hand`); return; }
      await db.patch('tiktok_metrics', { creative_id: creativeId }, { creative_id: null, match_method: null, matched_at: null });
      await db.patch('tiktok_metrics', { tiktok_id: id }, { creative_id: creativeId, match_method: 'manual', matched_at: nowIso(), updated_at: nowIso() });
      log(`matched ${creativeId} to ${id} by hand`);
      return;
    }
    const since = Date.now() - MATCH_LOOKBACK_DAYS * 86400000;
    const reg = (await db.all('post_metrics', { channel: 'tiktok' })).filter((r) => r.buffer_post_id && r.scheduled_at);
    const videos = (await db.all('tiktok_metrics')).filter((v) => v.create_time && Date.parse(v.create_time) >= since);
    const taken = new Set(videos.filter((v) => v.creative_id).map((v) => v.creative_id));
    const labIds = labBufferIds(since - 86400000);
    if (labIds === null) { warn('match: Buffer could not say which posts went to the second account, so nothing is matched this run'); return; }
    const mine = (r) => labIds.has(r.buffer_post_id) === LAB;
    const pool = videos.filter((v) => !v.creative_id && own(v.permalink));
    const todo = reg.filter((r) => !taken.has(r.creative_id) && mine(r) && Date.parse(r.scheduled_at) >= since && Date.parse(r.scheduled_at) <= Date.now());
    if (!todo.length) { log('match: every posted TikTok clip in the window is already matched'); return; }
    let matched = 0, unmatched = 0;
    for (const r of todo) {
      const p = pickMatch(r, pool);
      if (p.video) {
        if (!DRY) await db.patch('tiktok_metrics', { tiktok_id: p.video.tiktok_id }, { creative_id: r.creative_id, match_method: p.method, matched_at: nowIso(), updated_at: nowIso() });
        log(`${DRY ? '[dry-run] would match' : 'matched'} ${r.creative_id} to ${p.video.tiktok_id} (${p.method})`);
        pool.splice(pool.indexOf(p.video), 1); matched++;
      } else { unmatched++; log(`${r.creative_id}: ${p.why}; left unmatched (tried again next run)`); }
    }
    log(`match: ${matched} matched, ${unmatched} unmatched`);
  }

  async function cmdStatus() {
    const st = loadState();
    const rows = (await db.all('tiktok_metrics')).filter((r) => own(r.permalink));
    log(`account: ${label} · ${st.username ? `@${st.username}` : '(not signed in yet)'} · brand.yaml: ${pinned ? `@${pinned}` : '(not set)'} · profile: ${fs.existsSync(PROFILE_DIR) ? 'saved' : 'missing'} · store: ${db.kind}`);
    log(`videos: ${rows.length} stored · ${rows.filter((r) => r.refresh_state === 'active').length} active · ${dueRows(rows, Date.now(), 1e6).length} due now · ${rows.filter((r) => r.creative_id).length} matched to a clip`);
    const h = health(rows);
    log(h.n ? `health (${h.n} posts, 2 to 30 days old): ${(h.under10 * 100).toFixed(0)}% under 10 views · 90th percentile ${h.p90} views` : 'health: no posts between 2 and 30 days old yet');
    log(`last list scan: ${st.lastCatalogAt || 'never'} · last curve read: ${st.lastOk || 'never'}`);
    const stop = standingStop();
    log(stop ? `STOPPED since ${st.blockedSince}: ${stop}` : 'not stopped');
  }

  const COMMANDS = { login: cmdLogin, catalog: cmdCatalog, refresh: cmdRefresh, match: cmdMatch, status: cmdStatus };
  const ALL = ['catalog', 'refresh', 'match'];
  const NEEDS_BROWSER = new Set(['catalog', 'refresh']);
  let list = cmds.flatMap((c) => (c === 'all' ? ALL : [c]));
  if (flags.set && !list.includes('match')) list.push('match');
  for (const c of list) if (!COMMANDS[c]) { console.error(`unknown command "${c}"\n${USAGE}`); return 1; }
  if (LAB && !lab) { warn('no second account: set loops.clip_loop.lab_handle and channels.tiktok_lab.buffer_channel_env first'); return 2; }

  const watchdog = setTimeout(() => { warn(`watchdog: still running after ${WATCHDOG_MIN} minutes; giving up for now`); closeContext().finally(() => process.exit(3)); }, WATCHDOG_MIN * 60000);
  watchdog.unref();
  let ok = 0, failed = 0, code = 0;
  for (const c of list) {
    if (NEEDS_BROWSER.has(c)) { const stop = standingStop(); if (stop) { warn(`${c} skipped: still stopped (${stop}). Run login to clear it.`); code = 4; continue; } }
    try { await COMMANDS[c](); ok++; }
    catch (e) {
      if (e instanceof Stopped) { warn(`STOPPED during ${c}: ${e.reason}. Nothing was changed for the video in progress.`); if (!DRY) await recordStop(e.reason); code = 4; }
      else if (e instanceof ConfigMissing) { warn(`${c}: ${e.message}`); if (code !== 4) code = 2; }
      else { failed++; warn(`${c} failed: ${e.message || e}`); }
    }
  }
  await closeContext();
  clearTimeout(watchdog);
  // the second account rides along: the same commands on it after the main one; its own stop never fails the main run
  const labPass = list.filter((c) => ALL.includes(c));
  if (!LAB && lab && labPass.length && !flags.set) {
    const a = process.argv.slice(2).filter((x) => x !== 'login' && x !== 'status');
    const r = spawnSync(process.execPath, [process.argv[1], ...a, '--account', 'lab'], { stdio: 'inherit', env: process.env });
    if (r.status !== 0) { warn(`the second account's pass exited ${r.status}; the main account's numbers are not affected`); if (!code && !failed) code = 3; }
  }
  if (code) return code;
  if (failed) return ok ? 3 : 1;
  return 0;
}
