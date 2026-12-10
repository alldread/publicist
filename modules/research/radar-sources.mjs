#!/usr/bin/env node
/**
 * radar-sources.mjs: where the trend radar gets real short video data. Every command is best
 * effort: on any failure it prints a JSON object with an "error" field and exits 0, so a sweep
 * degrades to the next source instead of dying.
 *
 * FREE (a headless browser through Playwright, no account):
 *   radar-sources.mjs teaser [--region US] [--period 7]
 *       the public TikTok Creative Center teaser: the top few hashtags and trending video creators.
 *       Logged out it shows about 3 hashtag rows; 3 is the normal yield, not a fault.
 *   radar-sources.mjs render <tiktok music or tag page url> [--scrolls 8]
 *       renders the page and captures the video list it loads: id, creator, plays, caption, date
 *       and the sound on every video. TikTok slows down after a few quick renders; wait a minute.
 *   radar-sources.mjs groups <render.json> [--since YYYY-MM-DD]
 *       groups a render by sound: a sound used by 2 or more different creators is a trend signal.
 *
 * PAID (Apify, optional; needs APIFY_TOKEN; pay per use, usually a few cents a call):
 *   radar-sources.mjs apify hashtag <tag> [--limit 30]      a hashtag's top videos, grouped by sound
 *   radar-sources.mjs apify sound <tiktok music url> [--limit 12]   top videos for one sound
 *   radar-sources.mjs apify trends <hashtag|sound|creator|video> [--limit 20] [--period 7]   chart rows
 *   Add --dry-run to print the call it would make and spend nothing. Runs are started and polled
 *   (never the sync endpoint, which times out while the run keeps billing), and each run carries a
 *   server side timeout so a stuck run cannot keep spending.
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getKey, wantsHelp } from '../../lib/env.mjs';
import { arg, has, positionals } from './lib/state.mjs';

const API = 'https://api.apify.com/v2';
export const ACTORS = {
  trends: 'automation-lab~tiktok-trends-scraper',
  hashtag: 'clockworks~tiktok-scraper',
  sound: 'clockworks~tiktok-sound-scraper',
};
const RUN_TIMEOUT_SECS = 480;
const POLL_CAP_MS = 10 * 60_000;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36';

const num = (v) => (typeof v === 'number' ? v : (parseInt(v, 10) || null));
/** the date a TikTok id was minted (the top 32 bits are seconds) */
export function idDate(id) { try { return new Date(Number(BigInt(id) >> 32n) * 1000).toISOString().slice(0, 10); } catch { return null; } }

export function mapVideo(it) {
  const url = it.webVideoUrl || it.postPage || it.videoUrl || (it.authorMeta?.name && it.id ? `https://www.tiktok.com/@${it.authorMeta.name}/video/${it.id}` : null);
  return {
    url,
    videoId: it.id || (url ? (url.match(/video\/(\d+)/) || [])[1] : null) || null,
    views: num(it.playCount ?? it.views),
    likes: num(it.diggCount ?? it.likes),
    creator: it.authorMeta?.name ? `@${it.authorMeta.name}` : (it.authorName || null),
    caption: (it.text || it.title || it.desc || '').slice(0, 140),
    sound: it.musicMeta ? { name: it.musicMeta.musicName, artist: it.musicMeta.musicAuthor, id: it.musicMeta.musicId || null, original: !!it.musicMeta.musicOriginal } : null,
  };
}

/** videos (mapVideo shape) -> sound groups sorted by how many different creators use the sound */
export function soundGroups(videos) {
  const groups = new Map();
  for (const v of videos) {
    if (!v.sound?.name) continue;
    const key = v.sound.id || v.sound.name.toLowerCase();
    const g = groups.get(key) || { sound: v.sound.name, artist: v.sound.artist, soundId: v.sound.id, original: v.sound.original, creators: new Set(), totalViews: 0, topVideo: null };
    g.creators.add(v.creator || v.url);
    g.totalViews += v.views || 0;
    if (!g.topVideo || (v.views || 0) > (g.topVideo.views || 0)) g.topVideo = { url: v.url, videoId: v.videoId, views: v.views, creator: v.creator, caption: v.caption };
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => ({ ...g, creators: g.creators.size })).sort((a, b) => b.creators - a.creators || b.totalViews - a.totalViews);
}

/** a rendered page's items -> sounds with 2 or more creators, with how many posted since a date */
export function groupRender(apiItems, since = '') {
  const g = {};
  for (const it of apiItems || []) {
    if (!it.musicId) continue;
    const k = it.musicId;
    g[k] ??= { musicId: k, title: it.musicTitle, author: it.musicAuthor, soundDate: idDate(k), creators: new Set(), recent: new Set(), top: null };
    g[k].creators.add(it.author);
    if (!since || (it.date || '') >= since) g[k].recent.add(it.author);
    if (!g[k].top || (it.plays || 0) > (g[k].top.plays || 0)) g[k].top = it;
  }
  return Object.values(g)
    .map((x) => ({ ...x, creators: x.creators.size, recent: x.recent.size, recentHandles: [...x.recent].slice(0, 8), top: x.top && { id: x.top.id, author: x.top.author, plays: x.top.plays, likes: x.top.likes, date: x.top.date, desc: x.top.desc } }))
    .filter((x) => x.creators >= 2)
    .sort((a, b) => b.creators - a.creators);
}

/** the teaser page's text -> hashtag rows and creator rows */
export function parseTeaser(hashtagText = '', videoText = '') {
  const hashtags = []; const videoCreators = [];
  const re1 = /^(\d{1,2})\n(#\S+)\n([^\n]+)\n([\d.,]+[KMB]?)\nPosts\n([\d.,]+[KMB]?)\nViews/gm;
  let m;
  while ((m = re1.exec(hashtagText)) && hashtags.length < 20) hashtags.push({ rank: +m[1], tag: m[2], category: m[3].trim(), posts: m[4], views: m[5] });
  const re2 = /^([^\n]{2,60})\n([\d.,]+[KMB]?) followers\nVideo views\n([\d.,]+[KMB]?)/gm;
  while ((m = re2.exec(videoText)) && videoCreators.length < 15) videoCreators.push({ creator: m[1].trim(), followers: m[2], views: m[3] });
  return { hashtags, videoCreators };
}

async function browser() {
  const { chromium } = await import('playwright');
  return chromium.launch({ headless: true });
}

async function teaser(argv) {
  const region = arg(argv, 'region', 'US'); const period = arg(argv, 'period', '7');
  const base = 'https://ads.tiktok.com/creative/creativeCenter/trends';
  const b = await browser();
  try {
    const page = await b.newPage({ userAgent: UA, viewport: { width: 1440, height: 1200 } });
    await page.goto(`${base}/hashtag?region=${region}&period=${period}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForTimeout(8_000);
    const t1 = await page.evaluate(() => document.body.innerText).catch(() => '');
    await page.goto(`${base}/video?region=${region}&period=${period}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForTimeout(8_000);
    const t2 = await page.evaluate(() => document.body.innerText).catch(() => '');
    return { fetchedAt: new Date().toISOString(), ...parseTeaser(t1, t2) };
  } finally { await b.close().catch(() => {}); }
}

async function render(url, argv) {
  if (!/^https:\/\/(www\.)?tiktok\.com\/(music|tag)\//.test(url || '')) return { error: 'render needs a tiktok.com/music/... or tiktok.com/tag/... address' };
  const b = await browser();
  const apiItems = [];
  try {
    const ctx = await b.newContext({ userAgent: UA, viewport: { width: 1280, height: 1800 }, locale: 'en-US' });
    const page = await ctx.newPage();
    page.on('response', async (r) => {
      if (!/api\/(music\/item_list|challenge\/item_list|post\/item_list)/.test(r.url())) return;
      try {
        const j = await r.json();
        for (const it of j.itemList || []) apiItems.push({ id: it.id, author: it.author?.uniqueId, plays: it.stats?.playCount, likes: it.stats?.diggCount, desc: (it.desc || '').slice(0, 90), created: it.createTime, musicId: it.music?.id, musicTitle: it.music?.title, musicAuthor: it.music?.authorName, original: it.music?.original });
      } catch {}
    });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
    await page.waitForTimeout(8000);
    const scrolls = Number(arg(argv, 'scrolls', 8));
    for (let i = 0; i < scrolls; i++) {
      await page.evaluate(() => { const a = [...document.querySelectorAll('a[href*="/video/"]')]; if (a.length) a[a.length - 1].scrollIntoView({ block: 'end' }); window.scrollBy(0, 3000); });
      await page.keyboard.press('End').catch(() => {});
      await page.waitForTimeout(3000);
    }
    const links = await page.evaluate(() => [...new Set([...document.querySelectorAll('a[href*="/video/"]')].map((a) => a.href))]);
    return {
      fetchedAt: new Date().toISOString(), url, title: await page.title(),
      links: links.map((l) => ({ url: l, date: idDate((l.match(/video\/(\d+)/) || [])[1] || '0') })),
      apiItems: apiItems.map((x) => ({ ...x, date: x.created ? new Date(x.created * 1000).toISOString().slice(0, 10) : idDate(x.id) })),
    };
  } finally { await b.close().catch(() => {}); }
}

// ---- Apify ---------------------------------------------------------------------------------
async function apifyCall(route, opts, token) {
  const sep = route.includes('?') ? '&' : '?';
  const res = await fetch(`${API}${route}${sep}token=${token}`, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts?.headers || {}) } });
  if (!res.ok) throw new Error(`${route.split('?')[0]} HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}
async function runActor(actorId, input, token, log) {
  const start = await apifyCall(`/acts/${actorId}/runs?timeout=${RUN_TIMEOUT_SECS}`, { method: 'POST', body: JSON.stringify(input) }, token);
  const run = start.data;
  const deadline = Date.now() + POLL_CAP_MS;
  let { status } = run; let datasetId = run.defaultDatasetId; let cost = 0;
  while (!['SUCCEEDED', 'FAILED', 'ABORTED', 'TIMED-OUT'].includes(status)) {
    if (Date.now() > deadline) throw new Error(`run ${run.id} passed the ${POLL_CAP_MS / 60000} minute limit`);
    const r = (await apifyCall(`/actor-runs/${run.id}?waitForFinish=60`, {}, token)).data;
    status = r.status; datasetId = r.defaultDatasetId; cost = r.usageTotalUsd ?? cost;
    log(`status ${status}${cost ? ` ($${cost.toFixed(4)})` : ''}`);
  }
  if (status !== 'SUCCEEDED') throw new Error(`run ${run.id} ended ${status}`);
  const items = await apifyCall(`/datasets/${datasetId}/items?clean=true&limit=1000`, {}, token);
  return { items: Array.isArray(items) ? items : [], cost };
}

export function apifyPlan(kind, target, argv = []) {
  if (kind === 'hashtag') return { actor: ACTORS.hashtag, input: { hashtags: [String(target || '').replace(/^#/, '')], resultsPerPage: Number(arg(argv, 'limit', 30)) } };
  if (kind === 'sound') return { actor: ACTORS.sound, input: { musics: [target], resultsPerPage: Number(arg(argv, 'limit', 12)) } };
  if (kind === 'trends') return { actor: ACTORS.trends, input: { trendType: target, countryCode: arg(argv, 'region', 'US'), period: Number(arg(argv, 'period', 7)), maxResults: Number(arg(argv, 'limit', 20)) } };
  return null;
}

async function apify(kind, target, argv) {
  const plan = apifyPlan(kind, target, argv);
  if (!plan) return { error: 'apify needs hashtag <tag>, sound <music url> or trends <hashtag|sound|creator|video>' };
  if (kind === 'hashtag' && !plan.input.hashtags[0]) return { error: 'apify hashtag needs a tag' };
  if (kind === 'sound' && !/^https?:\/\//.test(target || '')) return { error: 'apify sound needs a TikTok music address' };
  if (kind === 'trends' && !['hashtag', 'sound', 'creator', 'video'].includes(target)) return { error: 'apify trends needs hashtag, sound, creator or video' };
  if (has(argv, 'dry-run')) return { dryRun: true, wouldRun: plan, note: 'nothing was spent' };
  const token = getKey('APIFY_TOKEN');
  if (!token) return { error: 'APIFY_TOKEN is not set (optional; the radar runs on the free sources without it)' };
  const log = (s) => { if (has(argv, 'verbose')) console.error(`[radar-sources] ${s}`); };
  const { items, cost } = await runActor(plan.actor, plan.input, token, log);
  const out = { fetchedAt: new Date().toISOString(), cost };
  if (kind === 'hashtag' || kind === 'sound') {
    const videos = items.map(mapVideo).filter((v) => v.url).sort((a, b) => (b.views || 0) - (a.views || 0));
    Object.assign(out, { videos }, kind === 'hashtag' ? { tag: plan.input.hashtags[0], soundGroups: soundGroups(videos) } : {});
  } else if (target === 'hashtag') {
    out.hashtags = items.map((it) => {
      const n = it.name || it.hashtag || '';
      return { rank: it.rank ?? null, tag: n.startsWith('#') ? n : `#${n}`, category: it.category || it.industry || '', posts: it.posts ?? it.publishedVideoCount ?? it.videoCount ?? null, views: it.views ?? it.videoViews ?? it.viewCount ?? null };
    }).filter((h) => h.tag !== '#');
  } else if (target === 'sound') {
    out.sounds = items.map((it) => ({ rank: it.rank ?? null, sound: it.name || it.title || null, soundId: it.soundId || it.songId || it.clipId || null, soundAuthor: it.soundAuthor || it.author || null, linkedVideoUrl: it.linkedVideoUrl || it.videoUrl || null, isOriginal: it.isOriginal ?? null })).filter((s) => s.sound);
  } else out.items = items;
  return out;
}

export async function main(argv = process.argv.slice(2)) {
  const [cmd, a1, a2] = positionals(argv, ['client', 'region', 'period', 'limit', 'scrolls', 'since']);
  if (!cmd || wantsHelp(argv)) {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\*?/, '').replace(/^ \* ?/gm, ''));
    return 0;
  }
  let out;
  try {
    if (cmd === 'teaser') out = await teaser(argv);
    else if (cmd === 'render') out = await render(a1, argv);
    else if (cmd === 'groups') {
      const j = JSON.parse(fs.readFileSync(a1, 'utf8'));
      out = { groups: groupRender(j.apiItems, arg(argv, 'since', '')) };
    } else if (cmd === 'apify') out = await apify(a1, a2, argv);
    else out = { error: `unknown command "${cmd}" (teaser, render, groups, apify)` };
  } catch (e) {
    out = { fetchedAt: new Date().toISOString(), error: e.message };
  }
  console.log(JSON.stringify(out, null, 2));
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().then((c) => process.exit(c || 0));
}
