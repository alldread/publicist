#!/usr/bin/env node
/**
 * podradar-sources.mjs: the discovery arms of the podcast topic radar (/podradar). No judgment
 * lives here. This file collects numbers; the command decides what they mean and
 * podradar-state.mjs owns the board. Every arm below is free except the optional transcription
 * of one window (--whisper) and the AI test, which calls Claude.
 *
 *   podradar-sources.mjs sweep --client <slug> [--days 7] [--dry-run] [--json] [--ring 1,2,3] [--show "<name>"] [--no-apple]
 *       The watchlist sweep. Reads the brand's show list (research.podradar.shows in brand.yaml, or
 *       the markdown table in research.podradar.bank_file), pulls each show's long form uploads from
 *       its free YouTube feed and works out, for every upload in the window: views, views per day
 *       and `multiple` (views against that show's OWN median). Adds the Apple Podcasts charts with
 *       rank changes since the last sweep, recent episodes of shows that are not on YouTube, and
 *       `clusters` (words two or more shows started using inside 14 days: hints, never topics).
 *       Writes <cache>/podradar/sweep-latest.json plus a dated copy. --dry-run writes nothing.
 *
 *   podradar-sources.mjs arguments --client <slug> [--subs a,b,c] [--dry-run]
 *       The Reddit arm, through Reddit's public pages (no account). Top of the week on the brand's
 *       subreddits (research.podradar.subreddits, at most 6). Signal: 80 or more comments AND
 *       comments divided by upvotes of 0.5 or more. A refusal or a rate limit ends the arm, never
 *       the run (exit code 0 either way).
 *
 *   podradar-sources.mjs thread <reddit url> [--limit 40]
 *       One thread with its top comments, to find the two sides.
 *
 *   podradar-sources.mjs probe --client <slug> [--peek]
 *       The next vidIQ probe words in turn (research.podradar.probes), with the exact parameters
 *       to pass. Moves the cursor on unless --peek. Spends nothing itself.
 *
 *   podradar-sources.mjs resolve <show name | @handle | channel url | UC id>
 *       Finds a show's YouTube channel id and Apple id and VERIFIES the channel by loading its feed.
 *       Prints a ready to paste shows entry. Never add an id that did not come out of this with
 *       "verified": true.
 *
 *   podradar-sources.mjs captions <youtubeId> [--grep "a|b"] [--from mm:ss --to mm:ss] [--chapter "<words>"] [--whisper] [--full]
 *       Chapters, description time stamps and the transcript, to find the second the argument
 *       starts. Needs yt-dlp. --whisper transcribes ONE window of at most 15 minutes through
 *       OPENAI_API_KEY or GROQ_API_KEY (a few cents); without a key it says so and skips.
 *
 *   podradar-sources.mjs comments <youtubeId> [--max 60]
 *       Top comments by likes with disagreement signals. Planted book plugs are flagged and never
 *       count as a side. Needs yt-dlp.
 *
 *   podradar-sources.mjs aitest "<question>" --beats "<beat 1>|<beat 2>|<beat 3>" [--out FILE] [--model sonnet]
 *       Gate P5. A plain model answers the question cold, then a second cold call grades whether
 *       that answer already contains the host's beats. Fails when 2 or more beats are covered
 *       (1 or more when only 2 beats were given).
 *
 * Gotchas worth knowing:
 * - A channel's plain feed mixes Shorts in with episodes, which wrecks the median. The uploads
 *   playlist with the UC prefix swapped for UULF is long form only and serves as a feed. That is
 *   the first source; the plain feed with Shorts dropped and then yt-dlp are the fallbacks.
 * - Feed view counts lag the watch page by minutes to hours. Compare feed against feed, run
 *   over run, never a feed number against a page number.
 * - YouTube sometimes answers 429 on caption tracks. `captions` always returns chapters and the
 *   description's time stamps, so startAt can be set without the words.
 * - With --write-comments yt-dlp replaces comment_count with how many it fetched. `comments`
 *   gets the real total separately (commentCountFrom says where it came from).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { cacheDir, getKey, projectGet, wantsHelp } from '../../lib/env.mjs';
import { openState, arg, has, positionals, readJson, writeJsonAtomic, nowMs } from './lib/state.mjs';
import { askClaude } from './lib/claude.mjs';
import { publicFeed, publicThread, stats as redditStats } from './reddit-read.mjs';

const execFileP = promisify(execFile);
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const YT_COOKIE = 'CONSENT=YES+1; SOCS=CAI';

export const DEFAULTS = Object.freeze({
  breakoutMultiple: 2,        // one episode at 2x its show's own median
  breakoutMinViews: 5000,     // twice a median of 33 views is 66 views: a breakout also needs real numbers
  clusterDays: 14,            // two independent sources in the last 14 days
  whisperMaxMin: 15,
  argMinComments: 80,
  argMinRatio: 0.5,
  maxSubs: 6,
});
export const DEFAULT_APPLE_GENRES = Object.freeze({ business: 1321, investing: 1412, entrepreneurship: 1493, management: 1491 });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = () => new Date(nowMs()).toISOString().slice(0, 10);
export const round = (n, p = 2) => (n == null || !isFinite(n) ? null : Math.round(n * 10 ** p) / 10 ** p);
export const showKey = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function median(nums) {
  const a = nums.filter((n) => typeof n === 'number' && isFinite(n)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
export function decodeXml(s = '') {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}
export const clock = (sec) => {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
};
export function parseClock(v) {
  if (v == null || v === true) return null;
  if (/^\d+(\.\d+)?$/.test(String(v))) return Number(v);
  const p = String(v).split(':').map(Number);
  if (p.some((n) => !isFinite(n))) return null;
  return p.reduce((a, n) => a * 60 + n, 0);
}

async function get(url, { timeout = 15000, headers = {}, tries = 2 } = {}) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeout);
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', ...headers }, signal: ctl.signal, redirect: 'follow' });
      const text = await res.text();
      clearTimeout(t);
      // 404, 400 and 429 are answers, not glitches: retrying them only burns time
      if (res.ok || [400, 404, 429].includes(res.status)) return { ok: res.ok, status: res.status, text };
      last = { ok: false, status: res.status, text };
    } catch (e) {
      clearTimeout(t);
      last = { ok: false, status: 0, text: '', error: e.name === 'AbortError' ? 'timeout' : e.message };
    }
    if (i < tries - 1) await sleep(800);
  }
  return last;
}

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

const ytdlpBin = () => getKey('YT_DLP_PATH', 'yt-dlp');
async function ytdlp(args, { timeout = 120000 } = {}) {
  try {
    const { stdout } = await execFileP(ytdlpBin(), ['--quiet', '--no-warnings', '--no-progress', ...args], { maxBuffer: 1 << 28, timeout });
    return { ok: true, out: stdout };
  } catch (e) {
    if (e.code === 'ENOENT') return { ok: false, out: '', err: 'yt-dlp is not installed (brew install yt-dlp, or set YT_DLP_PATH)' };
    return { ok: false, out: e.stdout || '', err: String(e.stderr || e.message).split('\n').filter(Boolean).slice(-2).join(' | ').slice(0, 300) };
  }
}

// ---- the source bank --------------------------------------------------------------------
/**
 * The markdown form of the bank: one or more tables. Columns Show | Ring | YouTube | Apple | Notes
 * for shows, a table headed Subreddit for subreddits, a table headed Probe | Use | Words for the
 * vidIQ probe words (use is outliers or comments). YouTube is a verified channel id (UC...); a
 * @handle or channel url also works and the sweep resolves it.
 */
export function parseBank(text = '') {
  const shows = []; const subs = []; const probes = [];
  let cols = null;
  for (const raw of String(text).split('\n')) {
    const line = raw.trim();
    if (!line.startsWith('|')) { cols = null; continue; }
    const cells = line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
    const lower = cells.map((c) => c.toLowerCase());
    if (lower.includes('show') && lower.some((c) => c.startsWith('youtube'))) {
      cols = { kind: 'shows', show: lower.indexOf('show'), ring: lower.indexOf('ring'), youtube: lower.findIndex((c) => c.startsWith('youtube')), apple: lower.findIndex((c) => c.startsWith('apple')), notes: lower.findIndex((c) => c.startsWith('note')) };
      continue;
    }
    if (lower[0] === 'subreddit') { cols = { kind: 'subs' }; continue; }
    if (lower[0] === 'probe') { cols = { kind: 'probes' }; continue; }
    if (!cols) continue;
    if (cols.kind === 'probes') {
      const use = (cells[1] || '').toLowerCase();
      if (/^p\d+$/i.test(cells[0]) && ['outliers', 'comments'].includes(use) && cells[2]) probes.push({ id: cells[0].toLowerCase(), use, words: cells[2].replace(/^`|`$/g, '') });
      continue;
    }
    if (cols.kind === 'subs') {
      const name = cells[0].replace(/^`|`$/g, '').replace(/^\/?r\//i, '').trim();
      if (/^\w{2,}$/.test(name)) subs.push(name);
      continue;
    }
    const clean = (i) => (i >= 0 && cells[i] != null ? cells[i].replace(/^`|`$/g, '').trim() : '');
    const show = clean(cols.show);
    if (!show) continue;
    const yt = clean(cols.youtube);
    shows.push({ show, ring: Number((clean(cols.ring).match(/[123]/) || [])[0]) || 2, youtube: /^(none|n\/a|)$/i.test(yt) ? '' : yt, apple: clean(cols.apple).replace(/\D/g, ''), notes: clean(cols.notes) });
  }
  return { shows, subs, probes };
}

/** the bank from brand.yaml (research.podradar.shows / subreddits / probes), or its markdown file */
export function bankFrom(project) {
  const file = projectGet(project, 'research.podradar.bank_file');
  if (file && project) {
    const s = String(file).replace(/^~(?=\/|$)/, process.env.HOME || '');
    const p = path.isAbsolute(s) ? s : path.join(project.dir || '.', s);
    if (!fs.existsSync(p)) return { shows: [], subs: [], probes: [], error: `the bank file ${p} does not exist` };
    return parseBank(fs.readFileSync(p, 'utf8'));
  }
  const shows = (projectGet(project, 'research.podradar.shows', []) || []).map((s) => ({
    show: String(s.name || s.show || '').trim(), ring: [1, 2, 3].includes(Number(s.ring)) ? Number(s.ring) : 2,
    youtube: String(s.youtube || '').trim(), apple: String(s.apple || '').replace(/\D/g, ''), notes: String(s.notes || ''),
  })).filter((s) => s.show);
  const subs = (projectGet(project, 'research.podradar.subreddits', []) || []).map((s) => String(s).replace(/^\/?r\//i, '').trim()).filter((s) => /^\w{2,}$/.test(s));
  const probes = (projectGet(project, 'research.podradar.probes', []) || []).map((p, i) => ({ id: String(p.id || `p${String(i + 1).padStart(2, '0')}`).toLowerCase(), use: String(p.kind || p.use || '').toLowerCase(), words: String(p.words || '') }))
    .filter((p) => ['outliers', 'comments'].includes(p.use) && p.words);
  return { shows, subs, probes };
}

export function appleGenres(project) {
  const g = projectGet(project, 'research.podradar.apple_genres');
  if (!g) return { ...DEFAULT_APPLE_GENRES };
  if (Array.isArray(g)) return Object.fromEntries(g.map((x) => (typeof x === 'object' ? [String(x.name || x.id), Number(x.id)] : [`genre ${x}`, Number(x)])).filter(([, id]) => id > 0));
  return Object.fromEntries(Object.entries(g).filter(([, id]) => Number(id) > 0).map(([k, id]) => [k, Number(id)]));
}

/** shows that three kills inside 90 days have muted for 30 days (podradar-state.mjs writes killed.json) */
export function mutedShows(killed, d = today()) {
  const byShow = new Map();
  for (const k of killed || []) {
    const at = (k.at || '').slice(0, 10);
    if (!at || (Date.parse(d) - Date.parse(at)) / 86400_000 > 90) continue;
    for (const s of k.shows || []) {
      const key = showKey(s);
      if (!byShow.has(key)) byShow.set(key, []);
      byShow.get(key).push(at);
    }
  }
  const muted = new Map();
  for (const [show, dates] of byShow) {
    if (dates.length < 3) continue;
    const until = new Date(Date.parse(dates.sort().slice(-1)[0]) + 30 * 86400_000).toISOString().slice(0, 10);
    if (until > d) muted.set(show, until);
  }
  return muted;
}

// ---- YouTube feeds ----------------------------------------------------------------------
export function parseFeed(xml) {
  const head = xml.split('<entry>')[0];
  const title = decodeXml((head.match(/<author>\s*<name>([\s\S]*?)<\/name>/) || head.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '').trim();
  const entries = [];
  for (const block of xml.split('<entry>').slice(1)) {
    const pick = (re) => decodeXml((block.match(re) || [])[1] || '');
    const id = pick(/<yt:videoId>([^<]+)<\/yt:videoId>/);
    if (!id) continue;
    entries.push({
      videoId: id,
      title: pick(/<title>([\s\S]*?)<\/title>/).trim(),
      published: pick(/<published>([^<]+)<\/published>/),
      views: Number(pick(/<media:statistics views="(\d+)"/)) || 0,
      likes: Number(pick(/<media:starRating count="(\d+)"/)) || 0,
      short: /\/shorts\//.test(pick(/<link rel="alternate" href="([^"]+)"/)),
      description: pick(/<media:description>([\s\S]*?)<\/media:description>/).trim(),
    });
  }
  return { title, entries };
}

// Share of an episode's first 30 days of views that has usually arrived by day N. An ASSUMPTION,
// used only for `pace` (a projection for young episodes). `multiple` never uses it.
const CURVE = [[0, 0], [1, 0.30], [2, 0.45], [3, 0.55], [5, 0.68], [7, 0.77], [10, 0.85], [14, 0.91], [21, 0.96], [30, 1]];
export function shareByDay(age) {
  if (age >= 30) return 1;
  for (let i = 1; i < CURVE.length; i++) {
    const [a0, s0] = CURVE[i - 1]; const [a1, s1] = CURVE[i];
    if (age <= a1) return s0 + ((age - a0) / (a1 - a0)) * (s1 - s0);
  }
  return 1;
}

async function channelFeed(channelId) {
  const bare = channelId.replace(/^UC/, '');
  let r = await get(`https://www.youtube.com/feeds/videos.xml?playlist_id=UULF${bare}`);
  if (r.ok) { const f = parseFeed(r.text); const entries = f.entries.filter((e) => !e.short); if (entries.length) return { title: f.title, entries, via: 'long form feed' }; }
  r = await get(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`);
  if (r.ok) {
    const f = parseFeed(r.text);
    const entries = f.entries.filter((e) => !e.short);
    if (entries.length) return { title: f.title, entries, via: 'channel feed' };
  }
  const y = await ytdlp(['--skip-download', '--flat-playlist', '--playlist-end', '15', '--extractor-args', 'youtubetab:approximate_date',
    '--print', '%(id)s\t%(title)s\t%(view_count)s\t%(timestamp)s\t%(channel)s', `https://www.youtube.com/channel/${channelId}/videos`], { timeout: 60000 });
  if (y.ok && y.out.trim()) {
    let title = '';
    const entries = y.out.trim().split('\n').map((l) => {
      const [videoId, t, v, ts, ch] = l.split('\t');
      title = title || ch || '';
      return { videoId, title: t, views: Number(v) || 0, likes: 0, short: false, description: '', published: Number(ts) ? new Date(Number(ts) * 1000).toISOString() : '' };
    }).filter((e) => e.videoId);
    if (entries.length) return { title, entries, via: 'yt-dlp', roughDates: true };
  }
  return { title: '', entries: [], via: 'none', error: r?.error || `feed HTTP ${r?.status}` };
}

/** a show's uploads against its own median. Young episodes stay out of the baseline whenever four settled ones exist. */
export function measure(entries, days, { now = nowMs(), cfg = DEFAULTS } = {}) {
  const rows = entries.map((e) => {
    const age = e.published ? Math.max(0, (now - Date.parse(e.published)) / 86400_000) : null;
    return { ...e, ageDays: round(age, 1), viewsPerDay: age == null ? null : Math.round(e.views / Math.max(age, 0.25)) };
  });
  let base = rows.filter((e) => e.ageDays != null && e.ageDays >= 7);
  let basis = 'episodes 7 days or older';
  if (base.length < 4) { base = rows.filter((e) => e.ageDays != null && e.ageDays >= 2); basis = 'episodes 2 days or older (fewer than 4 settled)'; }
  if (base.length < 3) { base = rows; basis = 'every episode in the feed (too few settled)'; }
  const med = median(base.map((e) => e.views));
  const medProjected = median(base.map((e) => e.views / Math.max(shareByDay(e.ageDays ?? 30), 0.05)));
  for (const e of rows) {
    e.multiple = med ? round(e.views / med, 2) : null;
    const projected = e.ageDays == null ? null : e.views / Math.max(shareByDay(e.ageDays), 0.05);
    e.pace = medProjected && projected != null ? round(projected / medProjected, 2) : null;
    e.breakout = e.multiple != null && e.multiple >= cfg.breakoutMultiple && e.views >= cfg.breakoutMinViews;
    e.onPace = !e.breakout && e.ageDays != null && e.ageDays < 7 && e.pace != null && e.pace >= cfg.breakoutMultiple && e.multiple >= 1 && e.views >= cfg.breakoutMinViews;
  }
  return {
    median: med == null ? null : Math.round(med), medianBasis: basis, baseline: base.length,
    window: rows.filter((e) => e.ageDays != null && e.ageDays <= days),
    recent: rows.filter((e) => e.ageDays != null && e.ageDays <= cfg.clusterDays),
    older: rows.filter((e) => e.ageDays != null && e.ageDays > cfg.clusterDays),
  };
}

const slim = (e, show) => ({
  show, videoId: e.videoId, title: e.title, url: `https://www.youtube.com/watch?v=${e.videoId}`,
  published: (e.published || '').slice(0, 10), ageDays: e.ageDays, views: e.views, likes: e.likes,
  viewsPerDay: e.viewsPerDay, multiple: e.multiple, pace: e.pace, breakout: e.breakout, onPace: e.onPace,
  about: (e.description || '').replace(/\s+/g, ' ').slice(0, 320),
});

// ---- resolving a handle or url ------------------------------------------------------------
async function idFromPage(url) {
  const r = await get(url, { headers: { Cookie: YT_COOKIE } });
  if (!r.ok) return null;
  const m = r.text.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/) || r.text.match(/"externalId":"(UC[\w-]{22})"/) || r.text.match(/"browseId":"(UC[\w-]{22})"/);
  return m ? m[1] : null;
}
async function toChannelId(ref, cacheFile, { write = true } = {}) {
  const s = String(ref).trim();
  if (/^UC[\w-]{22}$/.test(s)) return s;
  const inUrl = s.match(/youtube\.com\/channel\/(UC[\w-]{22})/);
  if (inUrl) return inUrl[1];
  const cache = cacheFile ? readJson(cacheFile, {}) : {};
  if (cache[s.toLowerCase()]) return cache[s.toLowerCase()];
  let url = null;
  if (s.startsWith('@')) url = `https://www.youtube.com/${s}`;
  else if (/^https?:\/\/(www\.)?youtube\.com\//.test(s)) url = s;
  if (!url) return null;
  const id = await idFromPage(url);
  if (id && write && cacheFile) { cache[s.toLowerCase()] = id; writeJsonAtomic(cacheFile, cache); }
  return id;
}

// ---- Apple ------------------------------------------------------------------------------
async function appleCharts(genres, country = 'us') {
  const charts = {}; const errors = [];
  const top = await get(`https://rss.marketingtools.apple.com/api/v2/${country}/podcasts/top/50/podcasts.json`);
  if (top.ok) {
    try { charts.overall = JSON.parse(top.text).feed.results.map((r, i) => ({ rank: i + 1, id: String(r.id), name: r.name, artist: r.artistName, genre: (r.genres || []).map((g) => g.name).join(', ') })); } catch (e) { errors.push(`overall: ${e.message}`); }
  } else errors.push(`overall: HTTP ${top.status}`);
  for (const [name, gid] of Object.entries(genres)) {
    const r = await get(`https://itunes.apple.com/${country}/rss/toppodcasts/limit=100/genre=${gid}/json`);
    if (!r.ok) { errors.push(`${name}: HTTP ${r.status}`); continue; }
    try { charts[name] = (JSON.parse(r.text).feed.entry || []).map((e, i) => ({ rank: i + 1, id: String(e.id?.attributes?.['im:id'] || ''), name: e['im:name']?.label || '', artist: e['im:artist']?.label || '', genre: e.category?.attributes?.label || '' })); } catch (e) { errors.push(`${name}: ${e.message}`); }
    await sleep(400);
  }
  return { charts, errors };
}

function previousCharts(chartDir) {
  try {
    const files = fs.readdirSync(chartDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) < today()).sort();
    if (!files.length) return null;
    const f = files[files.length - 1];
    return { date: f.slice(0, 10), charts: readJson(path.join(chartDir, f), {}).charts || {} };
  } catch { return null; }
}

/** chart rows against the last read: watchlist shows on a chart, climbers, newcomers */
export function chartMoves(charts, prev, bankShows) {
  const byApple = new Map(bankShows.filter((s) => s.apple).map((s) => [s.apple, s.show]));
  const byName = new Map(bankShows.map((s) => [s.show.toLowerCase(), s.show]));
  const onCharts = []; const climbers = []; const fresh = [];
  for (const [name, list] of Object.entries(charts)) {
    const before = new Map(((prev?.charts || {})[name] || []).map((r) => [r.id, r.rank]));
    for (const r of list) {
      const was = before.get(r.id);
      const change = was == null ? null : was - r.rank;
      const watched = byApple.get(r.id) || byName.get(String(r.name).toLowerCase());
      if (watched) onCharts.push({ show: watched, chart: name, rank: r.rank, change });
      else if (prev && before.size && was == null && r.rank <= 40) fresh.push({ chart: name, rank: r.rank, id: r.id, name: r.name, artist: r.artist });
      else if (change != null && change >= 10) climbers.push({ chart: name, rank: r.rank, change, id: r.id, name: r.name, artist: r.artist });
    }
  }
  return { watchlistOnCharts: onCharts.sort((a, b) => a.rank - b.rank), climbers: climbers.sort((a, b) => b.change - a.change).slice(0, 15), newOnCharts: fresh.slice(0, 15) };
}

async function appleEpisodes(id, country = 'us') {
  const r = await get(`https://itunes.apple.com/lookup?id=${id}&media=podcast&entity=podcastEpisode&limit=12&country=${country}`);
  if (!r.ok) return { error: `lookup HTTP ${r.status}`, episodes: [] };
  try {
    const rows = JSON.parse(r.text).results || [];
    const showRow = rows.find((x) => x.wrapperType === 'track' && x.kind === 'podcast') || rows[0] || {};
    const episodes = rows.filter((x) => x.wrapperType === 'podcastEpisode').map((x) => ({
      title: x.trackName, published: (x.releaseDate || '').slice(0, 10),
      ageDays: round((nowMs() - Date.parse(x.releaseDate)) / 86400_000, 1),
      url: x.trackViewUrl, minutes: x.trackTimeMillis ? Math.round(x.trackTimeMillis / 60000) : null,
      about: (x.shortDescription || x.description || '').replace(/\s+/g, ' ').slice(0, 320),
    })).filter((e) => e.ageDays != null);
    return { name: showRow.collectionName || '', episodes };
  } catch (e) { return { error: e.message, episodes: [] }; }
}

// ---- clusters (hints only) ----------------------------------------------------------------
const CSTOP = new Set(`a an and are as at be been but by can did do does for from had has have he her his how i if in into is it its just me more most my no not of on or our out over she so than that the their them then there these they this to too up us was we were what when where which who why will with you your vs ft feat featuring episode ep podcast show interview full clip live part new best ever every year years day days week weeks month months today thing things way ways make makes made get gets got going go know need want really actually about after before here who's what's it's i'm don't can't won't all any one two three four five ten first last next big biggest real truth secret secrets why's how's guide explained official video watch says said talk talks talking told tells tell people person man guy woman world life time only long everyone everything anyone nobody minutes minute hours hour inside behind without never always stop start still level exactly here's heres whats thats dont cant wont isnt youre youll ive im again back down under many much less`.split(/\s+/));
export function words(text) {
  return (text || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9$%\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !CSTOP.has(w) && !/^\d+$/.test(w));
}
/**
 * A word is a hint when it is in the air NOW and was not before. Everything older than 14 days
 * is the background: words that sit in every show's back catalog score nothing, a word three
 * shows started using this fortnight scores high. Ranking by show count alone surfaces filler.
 */
export function clusters(recent, older) {
  const termsOf = (title) => { const w = words(title); return new Set([...w, ...w.slice(0, -1).map((x, i) => `${x} ${w[i + 1]}`)]); };
  const bg = new Map();
  for (const e of older) for (const t of termsOf(e.title)) { if (!bg.has(t)) bg.set(t, new Set()); bg.get(t).add(e.show); }
  const bgShows = new Set(older.map((e) => e.show)).size || 1;
  const nowShows = new Set(recent.map((e) => e.show)).size || 1;
  const byTerm = new Map();
  for (const e of recent) for (const t of termsOf(e.title)) { if (!byTerm.has(t)) byTerm.set(t, []); byTerm.get(t).push(e); }
  const out = [];
  for (const [term, list] of byTerm) {
    const shows = new Set(list.map((e) => e.show));
    if (shows.size < 2) continue;
    const before = bg.get(term)?.size || 0;
    const lift = (shows.size / nowShows) / ((before + 0.5) / bgShows);
    if (lift < 1.5) continue;
    out.push({
      term, shows: shows.size, showsBefore: before, lift: round(lift, 1), views: list.reduce((a, e) => a + (e.views || 0), 0),
      episodes: list.sort((a, b) => (b.views || 0) - (a.views || 0)).slice(0, 6).map((e) => ({ show: e.show, title: e.title, videoId: e.videoId || null, url: e.url, views: e.views ?? null, multiple: e.multiple ?? null, published: e.published })),
    });
  }
  const score = (c) => c.shows * Math.min(c.lift, 8) + (c.term.includes(' ') ? 2 : 0);
  const kept = [];
  for (const c of out.sort((a, b) => score(b) - score(a) || b.views - a.views)) {
    if (!kept.some((k) => k.term.includes(' ') && k.term.split(' ').includes(c.term) && k.shows >= c.shows)) kept.push(c);
    if (kept.length === 40) break;
  }
  return kept;
}

// ---- the Reddit arm -------------------------------------------------------------------------
/** one subreddit's top posts -> rows with the argument signal */
export function argumentRows(items, sub, { now = nowMs(), cfg = DEFAULTS } = {}) {
  const rows = (items || []).filter((p) => !p.stickied).map((p) => {
    const comments = p.numComments ?? 0;
    return {
      sub: p.subreddit || sub, title: p.title, url: p.permalink || p.url,
      comments, commentsKnown: p.numComments != null, upvotes: p.score, ratio: round(comments / Math.max(1, p.score || 0), 2),
      posted: p.createdUtc ? new Date(p.createdUtc * 1000).toISOString().slice(0, 10) : null,
      ageDays: p.createdUtc ? round((now - p.createdUtc * 1000) / 86400_000, 1) : null,
      text: (p.selftext || '').replace(/\s+/g, ' ').slice(0, 500),
    };
  });
  const hits = rows.filter((p) => p.comments >= cfg.argMinComments && p.ratio >= cfg.argMinRatio);
  const near = rows.filter((p) => !hits.includes(p) && ((p.comments >= cfg.argMinComments / 2 && p.ratio >= cfg.argMinRatio) || (p.comments >= cfg.argMinComments && p.ratio >= 0.3)));
  return { rows, hits, near };
}

// ---- captions and comments ------------------------------------------------------------------
export function descriptionStamps(desc = '') {
  const out = [];
  for (const line of desc.split('\n')) {
    const m = line.match(/^\W{0,3}\(?((?:\d{1,2}:)?\d{1,2}:\d{2})\)?\s*[-–—:|]?\s*(.{3,120})$/);
    if (m) out.push({ t: parseClock(m[1]), at: m[1], title: m[2].trim() });
  }
  return out;
}
function parseJson3(text) {
  const segs = [];
  for (const ev of JSON.parse(text).events || []) {
    const t = (ev.segs || []).map((s) => s.utf8 || '').join('').replace(/\s+/g, ' ').trim();
    if (t) segs.push({ t: round((ev.tStartMs || 0) / 1000, 1), text: t });
  }
  return segs;
}
export function mergeSegs(segs, span = 10) {
  const out = [];
  for (const s of segs) {
    const last = out[out.length - 1];
    if (last && s.t - last.t < span) last.text += ` ${s.text}`;
    else out.push({ t: s.t, text: s.text });
  }
  return out;
}
async function captionTrack(info) {
  const tracks = [info.subtitles?.en, info.subtitles?.['en-US'], info.automatic_captions?.['en-orig'], info.automatic_captions?.en].filter(Boolean);
  for (const list of tracks) {
    const j3 = list.find((x) => x.ext === 'json3');
    if (!j3?.url) continue;
    const r = await get(j3.url, { tries: 1 });
    if (r.ok && r.text.trim().startsWith('{')) { try { return { segs: parseJson3(r.text) }; } catch { /* next track */ } }
    if (r.status === 429) return { blocked: true };
  }
  return { none: true };
}

/** which paid transcription service the --whisper window uses, or null */
export function whisperService() {
  if (getKey('OPENAI_API_KEY')) return { name: 'OpenAI', url: 'https://api.openai.com/v1/audio/transcriptions', model: 'whisper-1', key: 'OPENAI_API_KEY' };
  if (getKey('GROQ_API_KEY')) return { name: 'Groq', url: 'https://api.groq.com/openai/v1/audio/transcriptions', model: 'whisper-large-v3-turbo', key: 'GROQ_API_KEY' };
  return null;
}

export const DISAGREE = /\b(disagree|wrong|nonsense|terrible advice|bad advice|bad take|not true|isn'?t true|that'?s false|misleading|out of touch|clueless|ridiculous|bs|scam|grift|nope|hard pass|couldn'?t disagree|respectfully|with all due respect|this is why|the problem with|missed the point|misses the point|except that|but in reality|in the real world|survivorship)\b/i;
export const PLUG = /\b(by [A-Z][a-z]+ [A-Z][a-z]+)\b[^.]{0,80}\b(pushed me|changed my|opened my eyes|helped me|taught me|showed me|game changer|must read|recommend)|\b(book|guide|ebook)\b[^.]{0,60}\bby [A-Z][a-z]+ [A-Z][a-z]+\b|\b(whatsapp|telegram|t\.me\/|dm me)\b/;

/** yt-dlp comment rows -> the read: real comments, plugs, disagreement share, threads */
export function readComments(rawComments) {
  const all = (rawComments || []).map((c) => {
    const text = String(c.text || '').replace(/\s+/g, ' ').trim();
    return { by: c.author || '', likes: c.like_count || 0, reply: c.parent && c.parent !== 'root', parent: c.parent, age: c._time_text || '', uploader: !!c.author_is_uploader, id: c.id, plug: PLUG.test(text), disagrees: DISAGREE.test(text), text: text.slice(0, 600) };
  });
  const roots = all.filter((c) => !c.reply && !c.uploader);
  const replies = new Map();
  for (const c of all.filter((x) => x.reply)) replies.set(c.parent, (replies.get(c.parent) || 0) + 1);
  for (const c of roots) c.replies = replies.get(c.id) || 0;
  const real = roots.filter((c) => !c.plug);
  const dis = real.filter((c) => c.disagrees);
  const view = (c) => ({ by: c.by, likes: c.likes, replies: c.replies, age: c.age, text: c.text });
  return {
    fetched: all.length,
    signals: { real: real.length, plugs: roots.length - real.length, disagree: dis.length, disagreeShare: real.length ? round(dis.length / real.length, 2) : 0, threads: real.filter((c) => c.replies >= 2).length, note: 'disagree counts top level comments that push back; plugs are planted promotions and never count as a side' },
    disagreements: [...dis].sort((a, b) => b.likes - a.likes).slice(0, 10).map(view),
    top: [...real].sort((a, b) => b.likes - a.likes).slice(0, 15).map(view),
  };
}

// ---- gate P5, the AI test -------------------------------------------------------------------
export const ANSWER_SYSTEM = 'You are a helpful assistant. Answer the question directly and completely, the way you would for a business owner who asked it. Keep it under 450 words.';
export const GRADER_SYSTEM = 'You are a strict grader. You output JSON only.';
export function gradePrompt(answer, beats) {
  return `ANSWER:\n"""\n${answer}\n"""\n\nPOINTS:\n${beats.map((b, i) => `${i + 1}. ${b}`).join('\n')}\n\nFor each point decide whether the ANSWER already makes that point. covered is true ONLY when the answer states the same idea with comparable specificity: the same mechanism, the same recommendation, or the same kind of number. A general gesture at the same subject area is NOT covered. Reply with JSON only, no prose, in exactly this shape: {"points":[{"n":1,"covered":true,"evidence":"a short quote from the answer, or empty"}]}`;
}
/** the verdict from graded points: fail when 2 or more of 3 to 4 beats are covered (1 or more of 2) */
export function aiVerdict(beats, graded) {
  const out = beats.map((b, i) => { const p = graded.find((x) => Number(x.n) === i + 1) || {}; return { beat: b, covered: p.covered === true, evidence: String(p.evidence || '').slice(0, 200) }; });
  const covered = out.filter((b) => b.covered).length;
  const limit = beats.length === 2 ? 1 : 2;
  return { beats: out, covered, verdict: covered >= limit ? 'fail' : 'pass' };
}
/** two cold calls: the answer, then a grader (never the same call that wants the card) */
export async function runAiTest(question, beats, { model = 'sonnet' } = {}) {
  const out = { question, beats: beats.map((b) => ({ beat: b, covered: null })), rule: 'fails when the cold answer already covers 2 or more beats (1 or more when only 2 beats were given)', verdict: 'unclear' };
  if (beats.length < 2) return { ...out, error: 'give 2 to 4 beats' };
  let answer;
  try { answer = await askClaude({ prompt: question, system: ANSWER_SYSTEM, model, cold: true, timeoutMs: 240000 }); } catch (e) { return { ...out, error: `cold answer failed: ${e.message}` }; }
  if (!answer) return { ...out, error: 'cold answer was empty' };
  out.answer = answer;
  let graded = null;
  for (let i = 0; i < 2 && !graded; i++) {
    try {
      const g = await askClaude({ prompt: gradePrompt(answer, beats), system: GRADER_SYSTEM, model, cold: true, timeoutMs: 240000 });
      const m = String(g).match(/\{[\s\S]*\}/);
      const j = JSON.parse(m ? m[0] : g);
      if (Array.isArray(j.points) && j.points.length) graded = j.points;
    } catch (e) { out.error = `grader failed: ${e.message}`; }
  }
  if (!graded) return out;
  delete out.error;
  const v = aiVerdict(beats, graded);
  return { ...out, ...v, meaning: v.verdict === 'fail' ? 'A plain AI already says this. No card.' : 'A plain AI does not get to the host\'s angle. The topic clears P5.' };
}

// ---- the commands ---------------------------------------------------------------------------
export async function main(argv = process.argv.slice(2)) {
  const [cmd, ...rest] = positionals(argv, ['client', 'dir', 'days', 'ring', 'show', 'subs', 'limit', 'grep', 'from', 'to', 'chapter', 'max', 'beats', 'out', 'model']);
  if (!cmd || wantsHelp(argv)) {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\*?/, '').replace(/^ \* ?/gm, ''));
    return cmd ? 0 : 1;
  }
  const st = await openState('podradar', { argv });
  const project = st.project;
  const CACHE = path.join(cacheDir(st.slug), 'podradar');
  const dry = has(argv, 'dry-run');
  const country = String(projectGet(project, 'research.podradar.apple_country', 'us')).toLowerCase();
  const print = (o) => console.log(JSON.stringify(o, null, 1));

  if (cmd === 'sweep') {
    const days = Number(arg(argv, 'days', 7)) || 7;
    const bank = bankFrom(project);
    if (bank.error) { console.error(`[podradar] ${bank.error}`); return 1; }
    if (!bank.shows.length) { console.error('[podradar] no shows to sweep. Add research.podradar.shows to brand.yaml (see modules/research/brand.fields.yaml).'); return 1; }
    const rings = String(arg(argv, 'ring', '1,2,3')).split(',').map(Number);
    const only = arg(argv, 'show');
    const muted = mutedShows(st.read('killed.json', { killed: [] }).killed, today());
    let shows = bank.shows.filter((s) => rings.includes(s.ring));
    if (only) shows = shows.filter((s) => s.show.toLowerCase().includes(String(only).toLowerCase()));
    const resolvedFile = path.join(CACHE, 'resolved.json');
    const t0 = Date.now();
    const rows = await pool(shows, 6, async (s) => {
      const row = { show: s.show, ring: s.ring, notes: s.notes, apple: s.apple || null };
      const until = muted.get(showKey(s.show));
      if (until) return { ...row, muted: true, mutedUntil: until, uploads: [], recent: [] };
      if (s.youtube) {
        const id = await toChannelId(s.youtube, resolvedFile, { write: !dry });
        if (!id) return { ...row, error: `could not resolve "${s.youtube}" to a channel id. Run: podradar-sources.mjs resolve "${s.show}"`, uploads: [], recent: [] };
        const feed = await channelFeed(id);
        if (!feed.entries.length) return { ...row, channelId: id, error: feed.error || 'feed returned no episodes', uploads: [], recent: [] };
        const m = measure(feed.entries, days);
        return { ...row, channelId: id, feedTitle: feed.title, via: feed.via, ...(feed.roughDates ? { roughDates: true } : {}), median: m.median, medianBasis: m.medianBasis, baseline: m.baseline, uploads: m.window.map((e) => slim(e, s.show)), recent: m.recent.map((e) => slim(e, s.show)), older: m.older.map((e) => ({ show: s.show, title: e.title })) };
      }
      if (s.apple) {
        const a = await appleEpisodes(s.apple, country);
        const eps = a.episodes.map((e) => ({ show: s.show, ...e, videoId: null, views: null, multiple: null }));
        return { ...row, appleOnly: true, feedTitle: a.name || '', ...(a.error ? { error: a.error } : {}), uploads: eps.filter((e) => e.ageDays <= days), recent: eps.filter((e) => e.ageDays <= DEFAULTS.clusterDays), older: eps.filter((e) => e.ageDays > DEFAULTS.clusterDays).map((e) => ({ show: s.show, title: e.title })) };
      }
      return { ...row, error: 'no YouTube id and no Apple id for this show', uploads: [], recent: [] };
    });
    let apple = null;
    if (!has(argv, 'no-apple')) {
      const chartDir = path.join(CACHE, 'charts');
      const { charts, errors } = await appleCharts(appleGenres(project), country);
      const prev = previousCharts(chartDir);
      apple = {
        comparedWith: prev?.date || null,
        note: prev ? `rank changes are against the ${prev.date} sweep` : 'first chart read, so there are no rank changes yet',
        ...chartMoves(charts, prev, bank.shows),
        top10: Object.fromEntries(Object.entries(charts).map(([k, v]) => [k, v.slice(0, 10).map((r) => `${r.rank}. ${r.name}`)])),
        ...(errors.length ? { errors } : {}),
      };
      if (!dry && Object.keys(charts).length) writeJsonAtomic(path.join(chartDir, `${today()}.json`), { date: today(), charts });
    }
    const ok = rows.filter((r) => !r.error && !r.muted);
    const allUploads = ok.flatMap((r) => r.uploads);
    const allRecent = ok.flatMap((r) => r.recent);
    const out = {
      sweptAt: new Date().toISOString(), date: today(), days, tookSeconds: round((Date.now() - t0) / 1000, 1),
      counts: { shows: rows.length, read: ok.length, failed: rows.filter((r) => r.error).length, muted: rows.filter((r) => r.muted).length, uploadsInWindow: allUploads.length, breakouts: allUploads.filter((e) => e.breakout).length, onPace: allUploads.filter((e) => e.onPace).length },
      rules: {
        breakout: `multiple of ${DEFAULTS.breakoutMultiple} or more (raw views against the show's own median) and at least ${DEFAULTS.breakoutMinViews} views. This is the number a card may quote.`,
        onPace: 'under 7 days old, already at or past the median, and projected to at least double it. A projection, never a quoted fact.',
        clusters: `words two or more shows used inside ${DEFAULTS.clusterDays} days that their older episodes did not. Hints for where to look, never topics.`,
      },
      breakouts: allUploads.filter((e) => e.breakout).sort((a, b) => b.multiple - a.multiple),
      onPace: allUploads.filter((e) => e.onPace).sort((a, b) => b.pace - a.pace),
      clusters: clusters(allRecent, ok.flatMap((r) => r.older || [])),
      apple,
      failed: rows.filter((r) => r.error).map((r) => ({ show: r.show, error: r.error })),
      muted: rows.filter((r) => r.muted).map((r) => ({ show: r.show, until: r.mutedUntil })),
      shows: rows.map((r) => ({ ...r, recent: undefined, older: undefined, recentCount: (r.recent || []).length })),
      recent: allRecent.sort((a, b) => (b.published || '').localeCompare(a.published || '')),
    };
    if (dry) {
      if (has(argv, 'json')) { print(out); return 0; }
      console.log(`Podcast radar sweep (dry run) ${out.date}, window ${days} days, ${out.counts.read} of ${out.counts.shows} shows read in ${out.tookSeconds}s\n`);
      for (const r of rows) {
        const best = [...(r.uploads || [])].sort((a, b) => (b.multiple ?? -1) - (a.multiple ?? -1))[0];
        const tail = r.muted ? `muted until ${r.mutedUntil}` : r.error ? `FAILED: ${r.error}` : best ? `${best.multiple != null ? `${best.multiple}x` : 'no views'}${best.breakout ? ' BREAKOUT' : best.onPace ? ' on pace' : ''}, ${best.ageDays}d, ${String(best.title).slice(0, 60)}` : 'nothing new';
        console.log(`${r.show.slice(0, 33).padEnd(34)} ring ${r.ring}  median ${String(r.median ?? (r.appleOnly ? 'apple' : '')).padStart(9)}  ${tail}`);
      }
      console.log(`\nbreakouts ${out.counts.breakouts}, on pace ${out.counts.onPace}, failed ${out.counts.failed}, muted ${out.counts.muted}`);
      console.log(`top clusters: ${out.clusters.slice(0, 14).map((c) => `${c.term} (${c.shows} shows)`).join(', ') || 'none'}`);
      return 0;
    }
    const latest = path.join(CACHE, 'sweep-latest.json');
    writeJsonAtomic(latest, out);
    writeJsonAtomic(path.join(CACHE, 'sweeps', `sweep-${out.date}.json`), out);
    print({ wrote: latest, counts: out.counts, breakouts: out.breakouts.slice(0, 12).map((e) => `${e.multiple}x, ${e.show}, ${e.title.slice(0, 70)}, ${e.views} views, ${e.ageDays}d, ${e.videoId}`), onPace: out.onPace.slice(0, 8).map((e) => `pace ${e.pace}x, ${e.show}, ${e.title.slice(0, 70)}, ${e.videoId}`), clusters: out.clusters.slice(0, 15).map((c) => `${c.term} (${c.shows} shows)`), failed: out.failed, muted: out.muted });
    return 0;
  }

  if (cmd === 'arguments') {
    const bank = bankFrom(project);
    const fromFlag = arg(argv, 'subs');
    const subs = (fromFlag ? String(fromFlag).split(',') : bank.subs).map((s) => s.replace(/^\/?r\//i, '').trim()).filter(Boolean).slice(0, DEFAULTS.maxSubs);
    const signal = `${DEFAULTS.argMinComments}+ comments and comments / upvotes of ${DEFAULTS.argMinRatio}+`;
    if (!subs.length) { print({ result: 'skipped', why: 'no subreddits set (research.podradar.subreddits in brand.yaml)' }); return 0; }
    if (dry) { print({ dryRun: true, wouldRead: subs.map((s) => `r/${s} top of the week`), signal, note: 'one public call per subreddit, 6.5 seconds apart' }); return 0; }
    const out = { date: today(), signal, subs: [], arguments: [], near: [] };
    for (const sub of subs) {
      try {
        const r = await publicFeed({ subreddit: sub, sort: 'top', t: 'week', limit: 25 });
        const { rows, hits, near } = argumentRows(r.items, sub);
        out.arguments.push(...hits); out.near.push(...near);
        out.subs.push({ sub, ok: true, source: r.source, posts: rows.length, arguments: hits.length, near: near.length });
      } catch (e) {
        out.subs.push({ sub, ok: false, error: String(e.message).slice(0, 200) });
        if (e.blocked || e.capped || e.status === 429) { out.stopped = `Reddit stopped answering (${String(e.message).slice(0, 120)}); the arm is over, the run carries on`; break; }
      }
    }
    out.arguments.sort((a, b) => b.comments - a.comments);
    out.near.sort((a, b) => b.comments - a.comments);
    out.reddit = { ...redditStats };
    const read = out.subs.filter((s) => s.ok).length;
    out.result = read === subs.length ? 'ok' : read ? 'partial' : 'skipped';
    writeJsonAtomic(path.join(CACHE, 'arguments-latest.json'), out);
    writeJsonAtomic(path.join(CACHE, 'sweeps', `arguments-${out.date}.json`), out);
    print(out);
    return 0;
  }

  if (cmd === 'thread') {
    const url = rest[0];
    if (!url) { console.error('thread needs a reddit url'); return 1; }
    try {
      const t = await publicThread(url, { limit: Number(arg(argv, 'limit', 40)) || 40 });
      const p = t.post || {};
      const flat = []; const walk = (list) => { for (const c of list || []) { flat.push(c); walk(c.replies); } };
      walk(t.comments);
      print({
        url, result: 'ok', source: t.source,
        post: { title: p.title, sub: p.subreddit, upvotes: p.score, comments: p.numComments, posted: p.createdUtc ? new Date(p.createdUtc * 1000).toISOString().slice(0, 10) : null, text: (p.selftext || '').slice(0, 1500) },
        top: flat.map((c) => ({ by: c.from?.username || '', likes: c.likeCount ?? 0, text: String(c.message || '').replace(/\s+/g, ' ').slice(0, 500) })).sort((a, b) => b.likes - a.likes).slice(0, 25),
      });
    } catch (e) { print({ url, result: 'skipped', why: String(e.message).slice(0, 200) }); }
    return 0;
  }

  if (cmd === 'probe') {
    const bank = bankFrom(project);
    const file = path.join(CACHE, 'probe-rotation.json');
    const rot = readJson(file, { outliers: { cursor: 0, lastUsed: {} }, comments: { cursor: 0, lastUsed: {} } });
    const d = today();
    const since = new Date(nowMs() - 60 * 86400_000).toISOString().slice(0, 10);
    const pick = (use) => {
      const list = bank.probes.filter((x) => x.use === use);
      if (!list.length) return null;
      const s = rot[use] || (rot[use] = { cursor: 0, lastUsed: {} });
      for (let i = 0; i < list.length; i++) {
        const at = (s.cursor + i) % list.length;
        const last = s.lastUsed[list[at].id];
        if (last && last !== d && (Date.parse(d) - Date.parse(last)) / 86400_000 < 10 && list.length > 3) continue;
        if (!has(argv, 'peek')) { s.cursor = (at + 1) % list.length; s.lastUsed[list[at].id] = d; }
        return list[at];
      }
      return list[s.cursor % list.length];
    };
    const o = pick('outliers'); const c = pick('comments');
    if (!has(argv, 'peek')) writeJsonAtomic(file, rot);
    const budget = projectGet(project, 'research.podradar.budget', {}) || {};
    print({
      budget: `vidIQ ${budget.planned ?? 10} planned, ${budget.cap ?? 15} hard cap. Under ${budget.floor ?? 300} credits left, skip both calls.`,
      outliers: o ? { id: o.id, tool: 'vidiq_outliers', credits: 5, params: { keyword: o.words, contentType: 'long', publishedWithin: 'thisWeek', minViews: 20000, minSubscribers: 50000, requireAllTitleTerms: true, sort: 'breakoutScore', limit: 25, language: 'en' } } : null,
      comments: c ? { id: c.id, tool: 'vidiq_comment_insights', credits: 5, params: { mode: 'discover', niche: c.words, language: 'en', commentPublishedAfter: since }, then: 'poll vidiq_job_poll (free) with the mcpJobId until status is completed' } : null,
      note: bank.probes.length ? 'If this run\'s sweep found a cluster that needs a second voice, its term may replace the outliers keyword. Say so in notes.probe.' : 'no probe words set (research.podradar.probes in brand.yaml)',
    });
    return 0;
  }

  if (cmd === 'resolve') {
    const q = rest.join(' ').trim();
    if (!q) { console.error('resolve needs a show name, a @handle, a channel url or a UC id'); return 1; }
    const direct = /^UC[\w-]{22}$/.test(q) || q.startsWith('@') || /youtube\.com\//.test(q);
    const out = { query: q, youtube: [], pick: null };
    const verify = async (id) => {
      const feed = await channelFeed(id);
      if (!feed.entries.length) return { channelId: id, verified: false, error: feed.error || 'no episodes in the feed' };
      const m = measure(feed.entries, 30);
      const newest = [...feed.entries].sort((a, b) => (b.published || '').localeCompare(a.published || ''))[0];
      return { channelId: id, verified: true, feedTitle: feed.title, via: feed.via, episodesInFeed: feed.entries.length, uploads30d: m.window.length, median: m.median, lastUpload: (newest.published || '').slice(0, 10), lastTitle: newest.title, active: m.window.length > 0 };
    };
    if (direct) {
      const id = await toChannelId(q, null, { write: false });
      if (id) out.youtube.push({ ...(await verify(id)), from: q });
      else out.note = `could not read a channel id from "${q}"`;
    } else {
      const r = await get(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&sp=EgIQAg%253D%253D`, { headers: { Cookie: YT_COOKIE }, timeout: 20000 });
      const ids = [...new Set([...(r?.text || '').matchAll(/"channelId":"(UC[\w-]{22})"/g)].map((m) => m[1]))].slice(0, 5);
      out.youtube = await pool(ids, 3, verify);
    }
    const a = await get(`https://itunes.apple.com/search?term=${encodeURIComponent(direct ? (out.youtube[0]?.feedTitle || q) : q)}&media=podcast&entity=podcast&limit=5&country=${country}`);
    try { out.apple = (JSON.parse(a.text).results || []).map((x) => ({ id: String(x.collectionId), name: x.collectionName, artist: x.artistName, genre: x.primaryGenreName, episodes: x.trackCount, lastRelease: (x.releaseDate || '').slice(0, 10) })); } catch { out.apple = []; }
    const yt = out.youtube.find((c) => c.verified);
    if (yt || out.apple[0]) {
      out.pick = {
        entry: { name: yt?.feedTitle || q, ring: 2, youtube: yt?.channelId || '', apple: out.apple[0]?.id || '', notes: '' },
        check: 'Read feedTitle and lastTitle against the show you meant before adding it. A clips channel or a fan channel can share the name.',
      };
    }
    print(out);
    return 0;
  }

  if (cmd === 'captions') {
    const id = rest[0];
    if (!id) { console.error('captions needs a YouTube video id'); return 1; }
    const url = `https://www.youtube.com/watch?v=${id}`;
    const d = await ytdlp(['--skip-download', '--dump-json', '--no-playlist', url]);
    if (!d.ok) { print({ id, result: 'failed', error: d.err }); return 0; }
    const info = JSON.parse(d.out);
    const chapters = (info.chapters || []).map((c) => ({ t: Math.round(c.start_time), at: clock(c.start_time), end: Math.round(c.end_time), title: c.title }));
    const stamps = descriptionStamps(info.description || '');
    const out = {
      id, url, title: info.title, channel: info.channel,
      published: info.upload_date ? `${info.upload_date.slice(0, 4)}-${info.upload_date.slice(4, 6)}-${info.upload_date.slice(6, 8)}` : null,
      views: info.view_count ?? null, likes: info.like_count ?? null, comments: info.comment_count ?? null,
      minutes: info.duration ? Math.round(info.duration / 60) : null, chapters, stamps: chapters.length ? [] : stamps,
      captions: { source: 'none', segments: 0 },
    };
    let segs = null;
    let got = await captionTrack(info);
    if (got.segs) { segs = got.segs; out.captions.source = 'caption track'; }
    else {
      const a = await ytdlp(['--skip-download', '--dump-json', '--no-playlist', '--extractor-args', 'youtube:player_client=android', url]);
      if (a.ok) { try { got = await captionTrack(JSON.parse(a.out)); } catch { /* keep the first answer */ } }
      if (got.segs) { segs = got.segs; out.captions.source = 'caption track (android client)'; }
      else if (got.blocked) out.captions.blocked = 'YouTube answered 429 on the caption track. Chapters still give startAt; add --whisper with a window for the words.';
    }
    let from = parseClock(arg(argv, 'from')); let to = parseClock(arg(argv, 'to'));
    const want = arg(argv, 'chapter');
    if (want && from == null) {
      const hit = [...chapters, ...stamps.map((s, i) => ({ ...s, end: stamps[i + 1]?.t ?? (s.t + 600) }))].find((c) => words(String(want)).every((w) => c.title.toLowerCase().includes(w)));
      if (hit) { from = hit.t; to = hit.end; out.window = { chapter: hit.title }; } else out.chapterMiss = `no chapter title contains "${want}"`;
    }
    if (!segs && has(argv, 'whisper')) {
      const svc = whisperService();
      if (from == null) out.captions.whisper = 'needs a window: pass --from and --to, or --chapter "<words from a chapter title>"';
      else if (!svc) out.captions.whisper = 'no transcription key: set OPENAI_API_KEY or GROQ_API_KEY to transcribe one window (optional). Chapters still give startAt.';
      else {
        if (to == null || to <= from) to = from + 600;
        if (to - from > DEFAULTS.whisperMaxMin * 60) to = from + DEFAULTS.whisperMaxMin * 60;
        const base = path.join(CACHE, 'captions', `${id}-${from}-${to}`);
        fs.mkdirSync(path.dirname(base), { recursive: true });
        const dl = await ytdlp(['-f', 'ba[abr<=70]/ba/18', '--no-playlist', '--download-sections', `*${clock(from)}-${clock(to)}`, '-x', '--audio-format', 'mp3', '--audio-quality', '9', '--postprocessor-args', 'ffmpeg:-loglevel error', '-o', `${base}.%(ext)s`, url], { timeout: 900000 });
        const mp3 = `${base}.mp3`;
        if (!dl.ok || !fs.existsSync(mp3)) out.captions.whisper = `audio download failed: ${dl.err || 'no file'}`;
        else {
          try {
            const fd = new FormData();
            fd.append('file', new Blob([fs.readFileSync(mp3)]), 'window.mp3');
            fd.append('model', svc.model); fd.append('response_format', 'verbose_json'); fd.append('language', 'en');
            const res = await fetch(svc.url, { method: 'POST', headers: { Authorization: `Bearer ${getKey(svc.key)}` }, body: fd });
            const j = await res.json();
            if (!res.ok) out.captions.whisper = `${svc.name} HTTP ${res.status}`;
            else {
              segs = (j.segments || []).map((s) => ({ t: round(from + s.start, 1), text: String(s.text).trim() }));
              out.captions.source = `whisper (${svc.name}) on one window`;
              out.window = { ...(out.window || {}), from, to, fromAt: clock(from), toAt: clock(to) };
            }
          } catch (e) { out.captions.whisper = `transcription failed: ${e.message}`; }
          try { fs.unlinkSync(mp3); } catch { /* nothing to clean */ }
        }
      }
    }
    let lines = segs ? mergeSegs(segs) : [];
    if (segs && from != null && out.captions.source.startsWith('caption')) lines = lines.filter((s) => s.t >= from && (to == null || s.t <= to));
    out.captions.segments = lines.length;
    const grep = arg(argv, 'grep');
    if (grep) {
      const terms = String(grep).split('|').map((s) => s.trim().toLowerCase()).filter(Boolean);
      const inTitles = [...chapters, ...stamps].filter((c) => terms.some((t) => c.title.toLowerCase().includes(t))).map((c) => ({ t: c.t, at: c.at, where: 'chapter', text: c.title }));
      const inWords = lines.filter((s) => terms.some((t) => s.text.toLowerCase().includes(t))).map((s) => ({ t: Math.floor(s.t), at: clock(s.t), where: 'spoken', text: s.text.slice(0, 240) }));
      out.matches = [...inTitles, ...inWords].sort((a, b) => a.t - b.t).slice(0, 40);
    }
    const file = path.join(CACHE, 'captions', `${id}.json`);
    if (!dry) { writeJsonAtomic(file, { ...out, transcript: lines.map((s) => ({ t: s.t, at: clock(s.t), text: s.text })) }); out.saved = file; }
    if (has(argv, 'full')) out.transcript = lines.map((s) => `[${clock(s.t)}] ${s.text}`);
    else if (lines.length) out.preview = lines.slice(0, 6).map((s) => `[${clock(s.t)}] ${s.text.slice(0, 160)}`);
    print(out);
    return 0;
  }

  if (cmd === 'comments') {
    const id = rest[0];
    if (!id) { console.error('comments needs a YouTube video id'); return 1; }
    const max = Math.min(Number(arg(argv, 'max', 60)) || 60, 200);
    const dir = path.join(CACHE, 'comments');
    fs.mkdirSync(dir, { recursive: true });
    const base = path.join(dir, `raw-${id}`);
    const y = await ytdlp(['--skip-download', '--write-comments', '--no-playlist', '--write-info-json', '--extractor-args', `youtube:max_comments=${max},all,all,5;comment_sort=top`, '-o', base, `https://www.youtube.com/watch?v=${id}`], { timeout: 180000 });
    const raw = `${base}.info.json`;
    if (!fs.existsSync(raw)) { print({ id, result: 'failed', error: y.err || 'yt-dlp wrote no file' }); return 0; }
    const info = JSON.parse(fs.readFileSync(raw, 'utf8'));
    try { fs.unlinkSync(raw); } catch { /* the raw file is mostly formats we never need */ }
    let total = { count: null, from: 'unknown: the watch page gave no total, so treat fetched as a floor' };
    const cap = readJson(path.join(CACHE, 'captions', `${id}.json`), null);
    if (cap && cap.comments != null) total = { count: cap.comments, from: 'the captions read of this video' };
    else {
      const d = await ytdlp(['--skip-download', '--dump-json', '--no-playlist', `https://www.youtube.com/watch?v=${id}`]);
      if (d.ok) { try { const n = JSON.parse(d.out).comment_count; if (n != null) total = { count: n, from: 'watch page, this run' }; } catch { /* keep unknown */ } }
    }
    const read = readComments(info.comments);
    const out = { id, url: `https://www.youtube.com/watch?v=${id}`, title: info.title, channel: info.channel, views: info.view_count ?? null, likes: info.like_count ?? null, commentCount: total.count, commentCountFrom: total.from, ...read };
    if (!dry) { const f = path.join(dir, `${id}.json`); writeJsonAtomic(f, out); out.saved = f; }
    print(out);
    return 0;
  }

  if (cmd === 'aitest') {
    const question = rest[0];
    const beatsRaw = arg(argv, 'beats');
    if (!question || !beatsRaw) { console.error('usage: podradar-sources.mjs aitest "<question>" --beats "<beat 1>|<beat 2>|<beat 3>" [--out FILE]'); return 1; }
    const beats = String(beatsRaw).split('|').map((s) => s.trim()).filter(Boolean).slice(0, 4);
    const out = await runAiTest(question, beats, { model: arg(argv, 'model', 'sonnet') });
    const file = arg(argv, 'out') || path.join(CACHE, 'cold', `aitest-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    out.answerFile = path.resolve(file);
    writeJsonAtomic(out.answerFile, { at: new Date().toISOString(), ...out });
    print({ ...out, answer: out.answer ? `${out.answer.slice(0, 900)}${out.answer.length > 900 ? ' ...' : ''}` : undefined });
    return 0;
  }

  console.error(`unknown command "${cmd}". Run with --help.`);
  return 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().then((c) => process.exit(c || 0), (e) => { console.error(`error: ${e.message}`); process.exit(1); });
}
