#!/usr/bin/env node
/**
 * reddit-read.mjs: read Reddit with no account, no token and no key, through its public JSON
 * pages (and the public Atom feeds when JSON is refused). Read only: nothing here can post.
 *
 * It is polite on purpose: one call at a time with a gap between calls (6.5 seconds by
 * default), it waits out a rate limit (HTTP 429) up to twice, stops asking for the rest of the
 * run after two refusals (HTTP 403) in a row, and caps a run at 80 calls.
 *
 *   import { publicFeed, publicSearch, publicThread, publicRules, stats } from './reddit-read.mjs';
 *   await publicFeed({ subreddit: 'smallbusiness', sort: 'top', t: 'week', limit: 25 })  -> { items: [...] }
 *   await publicThread('https://www.reddit.com/r/x/comments/abc/...')                       -> { post, comments }
 *
 * From the command line:
 *   reddit-read.mjs feed <subreddit> [--sort new|hot|top|rising] [--t week] [--limit 25]
 *   reddit-read.mjs search "<words>" [--sub <subreddit>] [--sort top] [--t month]
 *   reddit-read.mjs thread <url>
 *   reddit-read.mjs rules <subreddit>
 *
 * Settings (environment): REDDIT_PUBLIC_OFF=1 never asks Reddit; REDDIT_PUBLIC_MIN_GAP_MS,
 * REDDIT_PUBLIC_MAX_WAIT_MS and REDDIT_PUBLIC_MAX_CALLS tune the pacing.
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (v, d) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Number(v) : d);

/** generic on purpose: no username, no project name, no contact detail */
export const PUBLIC_UA = 'social-machine-reader/1.0 (public feed reader)';
const BASE = 'https://www.reddit.com';
const MIN_GAP_MS = () => num(process.env.REDDIT_PUBLIC_MIN_GAP_MS, 6500);
const MAX_WAIT_MS = () => num(process.env.REDDIT_PUBLIC_MAX_WAIT_MS, 90_000);
const MAX_CALLS = () => num(process.env.REDDIT_PUBLIC_MAX_CALLS, 80);
const MAX_429_RETRIES = 2;
const BLOCKED_AFTER = 2; // this many 403s in a row and the rest of the run stops asking

// ---------------------------------------------------------------- parsers (pure, no network)

const iso = (sec) => (Number.isFinite(Number(sec)) ? new Date(Number(sec) * 1000).toISOString() : null);
const abs = (p) => (String(p || '').startsWith('http') ? String(p) : p ? `${BASE}${p}` : '');
const removedText = (d) => (d.removed_by_category || d.removed_by ? '[removed]' : null);

/** one Reddit post object (`kind: t3`) -> one feed item */
export function postFromJson(d = {}) {
  return {
    id: d.id, title: d.title || '', selftext: removedText(d) && !/^\[(removed|deleted)\]$/i.test(d.selftext || '') ? removedText(d) : (d.selftext || ''),
    subreddit: d.subreddit || '', author: d.author || '',
    createdUtc: Number.isFinite(Number(d.created_utc)) ? Math.floor(Number(d.created_utc)) : null,
    numComments: Number.isFinite(Number(d.num_comments)) ? Number(d.num_comments) : null,
    score: Number.isFinite(Number(d.score)) ? Number(d.score) : null,
    permalink: abs(d.permalink), url: d.url || abs(d.permalink),
    stickied: !!d.stickied, over18: !!d.over_18, locked: !!d.locked, archived: !!d.archived,
  };
}

/** a listing (`/r/<sub>/new.json`, `/search.json`) -> {items: [...]} */
export function parseListingJson(json) {
  const children = json?.data?.children;
  if (!Array.isArray(children)) throw new Error('reddit public: the answer is not a listing');
  return { items: children.filter((c) => c?.kind === 't3' && c.data).map((c) => postFromJson(c.data)), after: json.data.after || null };
}

/**
 * a thread (`/r/<sub>/comments/<id>.json`) -> {post, comments}.
 * Reddit says outright when a thread is locked or archived; that becomes canReply: false on
 * every comment (the signal that a thread is alive).
 */
export function parseThreadJson(json, { limit = 50 } = {}) {
  if (!Array.isArray(json) || !json[0]?.data?.children?.[0]?.data) throw new Error('reddit public: the answer is not a thread');
  const post = postFromJson(json[0].data.children[0].data);
  const closed = post.locked || post.archived;
  const walk = (children) => (children || []).filter((c) => c?.kind === 't1' && c.data).map(({ data: d }) => ({
    id: d.id, message: d.body || '', likeCount: Number.isFinite(Number(d.score)) ? Number(d.score) : 0,
    from: { username: d.author || '' }, url: abs(d.permalink), createdTime: iso(d.created_utc),
    canReply: !(closed || d.locked || d.archived),
    replies: walk(d.replies?.data?.children),
  }));
  return { post, comments: walk(json[1]?.data?.children).slice(0, limit) };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const decodeEntities = (s) => String(s || '').replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] === '#') { const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; }
  return ENTITIES[e.toLowerCase()] ?? m;
});
/** the HTML Reddit puts in an Atom <content> -> the plain words a person wrote */
export function htmlToText(html) {
  return decodeEntities(String(html || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/(p|blockquote|h\d)>/gi, '\n\n').replace(/<\/(div|li)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ''))
    .replace(/\s*submitted by\s+\/u\/\S+[\s\S]*$/i, '') // the "submitted by /u/x [link] [comments]" footer
    .replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

const tagText = (xml, tag) => { const m = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i')); return m ? m[1] : ''; };
const cdata = (s) => String(s).replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1');
function atomEntries(xml) {
  if (!/<feed[\s>]/i.test(String(xml))) throw new Error('reddit public: the answer is not an Atom feed');
  return [...String(xml).matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi)].map((m) => {
    const e = m[1];
    const link = e.match(/<link[^>]*\bhref="([^"]+)"/i)?.[1] || '';
    const when = Date.parse(tagText(e, 'published') || tagText(e, 'updated'));
    return {
      fullname: decodeEntities(tagText(e, 'id')).trim(),
      title: decodeEntities(cdata(tagText(e, 'title'))).trim(),
      author: decodeEntities(tagText(tagText(e, 'author'), 'name')).trim().replace(/^\/?u\//, ''),
      link: decodeEntities(link),
      subreddit: e.match(/<category[^>]*\bterm="([^"]+)"/i)?.[1] || link.match(/\/r\/(\w+)\//)?.[1] || '',
      createdUtc: Number.isFinite(when) ? Math.floor(when / 1000) : null,
      text: htmlToText(decodeEntities(cdata(tagText(e, 'content')))),
    };
  });
}

/**
 * a subreddit or search feed (`.rss`, Atom) -> {items: [...]}. The feed carries no comment
 * count and no score: both come back null ("not known yet"), and the thread read fills them in.
 */
export function parseAtomFeed(xml) {
  const items = atomEntries(xml).filter((e) => /^t3_/.test(e.fullname) && e.createdUtc).map((e) => ({
    id: e.fullname.slice(3), title: e.title, selftext: e.text, subreddit: e.subreddit, author: e.author,
    createdUtc: e.createdUtc, numComments: null, score: null, permalink: e.link, url: e.link,
    stickied: false, over18: false, locked: false, archived: false,
  }));
  return { items, after: null };
}

/** a thread's Atom feed -> {post, comments}: flat, no scores, the count is what the feed shows */
export function parseAtomThread(xml, { limit = 50 } = {}) {
  const entries = atomEntries(xml);
  const p = entries.find((e) => /^t3_/.test(e.fullname));
  if (!p) throw new Error('reddit public: the thread feed has no post in it');
  const comments = entries.filter((e) => /^t1_/.test(e.fullname)).slice(0, limit).map((e) => ({
    id: e.fullname.slice(3), message: e.text, likeCount: 0, from: { username: e.author }, url: e.link,
    createdTime: iso(e.createdUtc), replies: [],
  }));
  return {
    post: { id: p.fullname.slice(3), title: p.title, selftext: p.text, subreddit: p.subreddit, author: p.author, createdUtc: p.createdUtc, numComments: comments.length, score: null, permalink: p.link, url: p.link, stickied: false, over18: false, locked: false, archived: false },
    comments,
  };
}

// ---------------------------------------------------------------- the polite public client

/** what this process has asked of Reddit's public feed (the caller prints it, tests read it) */
export const stats = { calls: 0, ok: 0, rateLimited: 0, refused: 0, waitedMs: 0, blocked: false, blockedWhy: null };
/** tests only: forget the breaker and the counters */
export function resetPublic() { Object.assign(stats, { calls: 0, ok: 0, rateLimited: 0, refused: 0, waitedMs: 0, blocked: false, blockedWhy: null }); _refusedInARow = 0; _lastDoneAt = 0; _notBefore = 0; }

let _gate = Promise.resolve();
let _lastDoneAt = 0;
let _notBefore = 0;       // Reddit's own "you have none left until" clock (x-ratelimit headers)
let _refusedInARow = 0;

/** seconds Reddit asks us to wait: Retry-After first, then its rate limit reset header */
export function publicWaitSeconds(res) {
  const h = res?.headers?.get?.('retry-after');
  if (h && /^\d+(\.\d+)?$/.test(h.trim()) && Number(h) > 0) return Number(h);
  const reset = res?.headers?.get?.('x-ratelimit-reset');
  if (reset && /^\d+(\.\d+)?$/.test(reset.trim())) return Number(reset);
  return 0;
}

const refusal = (status, body) => {
  const t = String(body || '');
  if (/blocked by network security/i.test(t)) return `HTTP ${status}, "blocked by network security": Reddit wants a login or a developer token for this kind of read`;
  if (status === 403) return 'HTTP 403, Reddit refused the anonymous read';
  if (status === 404) return 'HTTP 404, Reddit says there is nothing at that address';
  return `HTTP ${status}`;
};

/** one GET to Reddit's public site. Returns {text, type}. Throws an Error with .status. */
async function publicGet(pathAndQuery) {
  if (process.env.REDDIT_PUBLIC_OFF === '1') { const e = new Error('reddit public: turned off (REDDIT_PUBLIC_OFF=1)'); e.status = 0; e.off = true; throw e; }
  const prev = _gate;
  let release;
  _gate = new Promise((r) => { release = r; });
  await prev;
  try {
    for (let attempt = 0; ; attempt++) {
      if (stats.blocked) { const e = new Error(`reddit public: not asked again this run (${stats.blockedWhy})`); e.status = 403; e.blocked = true; throw e; }
      if (stats.calls >= MAX_CALLS()) { const e = new Error(`reddit public: this run already made ${MAX_CALLS()} calls, the polite limit`); e.status = 0; e.capped = true; throw e; }
      const wait = Math.max(_lastDoneAt + MIN_GAP_MS() - Date.now(), _notBefore - Date.now());
      if (wait > 0) { stats.waitedMs += wait; await sleep(wait); }
      stats.calls++;
      let res, text = '';
      try {
        // GET only, no cookies, no Authorization: this is the same read a logged out browser makes
        res = await fetch(`${BASE}${pathAndQuery}`, { method: 'GET', redirect: 'manual', headers: { 'User-Agent': PUBLIC_UA, Accept: 'application/json, application/atom+xml;q=0.9, */*;q=0.5' } });
        text = await res.text().catch(() => '');
      } catch (e) { _lastDoneAt = Date.now(); const err = new Error(`reddit public: network error (${e.message})`); err.status = 0; throw err; }
      _lastDoneAt = Date.now();
      // Reddit counts for us: when it says none are left, the next call waits for the reset
      const left = Number(res.headers.get('x-ratelimit-remaining'));
      const reset = Number(res.headers.get('x-ratelimit-reset'));
      if (Number.isFinite(left) && left < 1 && Number.isFinite(reset) && reset > 0) _notBefore = Date.now() + Math.min(MAX_WAIT_MS(), reset * 1000 + 500);

      if (res.ok) { _refusedInARow = 0; stats.ok++; return { text, type: res.headers.get('content-type') || '' }; }
      if (res.status === 429 && attempt < MAX_429_RETRIES) {
        stats.rateLimited++;
        const w = Math.min(MAX_WAIT_MS(), Math.max(publicWaitSeconds(res) * 1000 + 500, 5000 * (attempt + 1)));
        console.error(`[reddit public] HTTP 429 on ${pathAndQuery.split('?')[0]}, waiting ${Math.round(w / 1000)}s, retry ${attempt + 1} of ${MAX_429_RETRIES}`);
        stats.waitedMs += w; await sleep(w);
        continue;
      }
      if (res.status === 429) stats.rateLimited++;
      const err = new Error(`reddit public: ${res.status >= 300 && res.status < 400 ? `HTTP ${res.status}, Reddit sent the read to its login page` : refusal(res.status, text)}`);
      err.status = res.status;
      // 403 (and the redirect to the login page) is Reddit saying "not you": never retried, and
      // after two in a row the rest of the run stops asking instead of knocking fifty more times
      if (res.status === 403 || (res.status >= 300 && res.status < 400)) {
        stats.refused++;
        if (++_refusedInARow >= BLOCKED_AFTER) { stats.blocked = true; stats.blockedWhy = err.message.replace(/^reddit public: /, ''); }
      }
      throw err;
    }
  } finally { release(); }
}

const parseJsonText = (text) => { try { return JSON.parse(text); } catch { throw new Error('reddit public: the answer is not JSON'); } };
/** JSON first; when Reddit refuses the JSON (403 or 404) the Atom feed gets one try */
async function jsonThenAtom(jsonPath, atomPath, fromJson, fromAtom) {
  let first;
  try { const { text } = await publicGet(jsonPath); return { ...fromJson(parseJsonText(text)), source: 'reddit-json' }; }
  catch (e) { if (e.blocked || e.capped || e.off || ![403, 404].includes(e.status) && !/not JSON|not a listing|not a thread/.test(e.message)) throw e; first = e; }
  try { const { text } = await publicGet(atomPath); return { ...fromAtom(text), source: 'reddit-rss' }; }
  catch (e) { const err = new Error(`${first.message}; the RSS feed: ${e.message.replace(/^reddit public: /, '')}`); err.status = e.status || first.status; err.blocked = !!e.blocked; throw err; }
}

const cleanSub = (s) => { const sub = String(s || '').replace(/^\/?r\//, ''); if (!/^\w{2,30}$/.test(sub)) throw new Error(`not a subreddit name: ${s}`); return sub; };
const SORTS = ['new', 'hot', 'top', 'rising'];

/** a subreddit's feed */
export async function publicFeed({ subreddit, sort = 'new', limit = 25, t } = {}) {
  const sub = cleanSub(subreddit), s = SORTS.includes(sort) ? sort : 'new';
  const q = new URLSearchParams({ limit: String(Math.min(100, limit)), raw_json: '1' });
  if (t) q.set('t', t);
  return jsonThenAtom(`/r/${sub}/${s}.json?${q}`, `/r/${sub}/${s}/.rss?limit=${Math.min(100, limit)}`, parseListingJson, parseAtomFeed);
}

/** a Reddit search */
export async function publicSearch({ q, subreddit, sort = 'new', limit = 25, t } = {}) {
  const p = new URLSearchParams({ q: String(q || ''), sort, limit: String(Math.min(100, limit)), raw_json: '1', type: 'link' });
  if (t) p.set('t', t);
  const root = subreddit ? `/r/${cleanSub(subreddit)}/search` : '/search';
  if (subreddit) p.set('restrict_sr', '1');
  return jsonThenAtom(`${root}.json?${p}`, `${root}.rss?${p}`, parseListingJson, parseAtomFeed);
}

/** one thread, post and comments */
export async function publicThread(urlOrId, { subreddit, limit = 50 } = {}) {
  const m = String(urlOrId).match(/reddit\.com\/r\/(\w+)\/comments\/(\w+)/i);
  const postId = m ? m[2] : String(urlOrId).replace(/^t3_/, '');
  if (!/^[a-z0-9]{4,12}$/i.test(postId)) throw new Error(`not a reddit thread URL or post id: ${urlOrId}`);
  const sub = m ? m[1] : subreddit ? cleanSub(subreddit) : null;
  const root = sub ? `/r/${sub}/comments/${postId}` : `/comments/${postId}`;
  return jsonThenAtom(`${root}.json?limit=${Math.min(200, limit)}&raw_json=1`, `${root}/.rss?limit=${Math.min(200, limit)}`, (j) => parseThreadJson(j, { limit }), (x) => parseAtomThread(x, { limit }));
}

/** a subreddit's posting rules */
export async function publicRules(subreddit) {
  const { text } = await publicGet(`/r/${cleanSub(subreddit)}/about/rules.json?raw_json=1`);
  const j = parseJsonText(text);
  if (!Array.isArray(j?.rules)) throw new Error('reddit public: the answer has no rules in it');
  return { rules: j.rules, source: 'reddit-json' };
}


export async function main(argv = process.argv.slice(2)) {
  const val = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
  const words = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--') && !['--help'].includes(argv[i - 1])));
  const [cmd, target] = words;
  if (!cmd || argv.includes('--help')) {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\*?/, '').replace(/^ \* ?/gm, ''));
    return 0;
  }
  let out;
  try {
    if (cmd === 'feed') out = await publicFeed({ subreddit: target, sort: val('sort', 'new'), t: val('t'), limit: Number(val('limit', 25)) });
    else if (cmd === 'search') out = await publicSearch({ q: target, subreddit: val('sub'), sort: val('sort', 'new'), t: val('t'), limit: Number(val('limit', 25)) });
    else if (cmd === 'thread') out = await publicThread(target, { limit: Number(val('limit', 50)) });
    else if (cmd === 'rules') out = await publicRules(target);
    else { console.error('commands: feed, search, thread, rules (see --help)'); return 1; }
  } catch (e) { out = { error: e.message }; }
  console.log(JSON.stringify({ ...out, stats }, null, 2));
  return out?.error ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().then((c) => process.exit(c || 0));
}
