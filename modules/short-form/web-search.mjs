#!/usr/bin/env node
/**
 * web-search.mjs — real web search results through a real, visible browser.
 *
 * DuckDuckGo's plain html endpoint can answer 403 and Bing's no script page serves junk to a script, so the searches
 * run in a real browser window (PAGE_SHOT_CHANNEL, default chrome) with its own profile in the cache folder
 * (browser-profile/search, separate from the page shot profile and never your everyday one). DuckDuckGo first;
 * Bing only when DuckDuckGo gives fewer than three links. Reads results only: never signs in or posts. Ads are dropped. Nothing is invented: every link is one a person would have clicked.
 *
 * Usage: node web-search.mjs --queries '["q1","q2 site:forbes.com"]' [--max 10] [--engine ddg|bing]
 * Prints JSON on stdout: { "<query>": [{ "url": "...", "title": "..." }, ...], ... }
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

import { PLUGIN_ROOT, cacheDir, wantsHelp } from '../../lib/env.mjs';

const SELF = path.dirname(fileURLToPath(import.meta.url));
if (wantsHelp()) { console.log(USAGE_TEXT()); process.exit(0); }
const { chromium } = createRequire(path.join(PLUGIN_ROOT, 'package.json'))('playwright');
// --real runs the installed Google Chrome by default (PAGE_SHOT_CHANNEL=chrome|msedge|chromium; "chromium" = Playwright's own)
const CHANNEL = (process.env.PAGE_SHOT_CHANNEL || 'chrome') === 'chromium' ? undefined : (process.env.PAGE_SHOT_CHANNEL || 'chrome');
function USAGE_TEXT() { return 'usage: web-search.mjs --queries \'["q1","q2 site:example.com"]\' [--max 10] [--engine ddg|bing]'; }
const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.findIndex((x) => x === `--${n}` || x.startsWith(`--${n}=`)); if (i < 0) return d; const a = argv[i]; return a.includes('=') ? a.slice(n.length + 3) : (argv[i + 1] ?? true); };
const log = (m) => process.stderr.write(`[search] ${m}\n`);
const queries = JSON.parse(String(flag('queries', '[]')));
const MAX = Number(flag('max', 10));
const ENGINE = String(flag('engine', 'ddg'));
const isAd = (u) => /duckduckgo\.com\/y\.js|bing\.com\/aclick|ad_provider=|googleadservices/.test(u);
if (!queries.length) { console.error('usage: web-search.mjs --queries \'["q1","q2"]\''); process.exit(1); }

const PROFILE = path.join(cacheDir(null), 'browser-profile', 'search');
fs.mkdirSync(PROFILE, { recursive: true });
const ctx = await chromium.launchPersistentContext(PROFILE, { channel: CHANNEL, headless: false, viewport: { width: 1280, height: 1000 }, locale: 'en-US' });
const page = await ctx.newPage();

const unwrapBing = (href) => { const u = href.match(/[?&]u=a1([A-Za-z0-9_-]+)/); if (!u) return href; try { return Buffer.from(u[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); } catch { return href; } };
async function bing(q) {
  await page.goto(`https://www.bing.com/search?q=${encodeURIComponent(q)}&setlang=en&cc=US`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('li.b_algo h2 a, #b_results', { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(500);
  const rows = await page.$$eval('li.b_algo h2 a', (as) => as.map((a) => ({ url: a.href, title: (a.textContent || '').trim() })));
  return rows.map((r) => ({ ...r, url: unwrapBing(r.url) })).filter((r) => /^https?:/.test(r.url) && !/bing\.com\//.test(r.url));
}
async function ddg(q) {
  await page.goto(`https://duckduckgo.com/?q=${encodeURIComponent(q)}&ia=web&kl=us-en`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('a[data-testid="result-title-a"], article', { timeout: 12000 }).catch(() => {});
  await page.waitForTimeout(600);
  return page.$$eval('a[data-testid="result-title-a"]', (as) => as.map((a) => ({ url: a.href, title: (a.textContent || '').trim() })));
}

const out = {};
try {
  for (const q of queries) {
    let rows = [];
    const first = ENGINE === 'bing' ? bing : ddg, second = ENGINE === 'bing' ? ddg : bing;
    try { rows = (await first(q)).filter((r) => !isAd(r.url)); } catch (e) { log(`${ENGINE} failed for "${q}" (${e.message.split('\n')[0].slice(0, 80)})`); }
    if (rows.length < 3) { try { const more = (await second(q)).filter((r) => !isAd(r.url)); if (more.length > rows.length) rows = more; } catch (e) { log(`fallback failed for "${q}" (${e.message.split('\n')[0].slice(0, 80)})`); } }
    const seen = new Set();
    out[q] = rows.filter((r) => /^https?:/.test(r.url) && !seen.has(r.url) && seen.add(r.url)).slice(0, MAX);
    log(`${out[q].length} result(s): ${q}`);
  }
} finally {
  await ctx.close().catch(() => {});
}
console.log(JSON.stringify(out));
