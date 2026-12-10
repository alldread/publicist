#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { cacheDir, wantsHelp } from '../../lib/env.mjs';
import { arg } from './lib/state.mjs';

const argv = process.argv.slice(2);
if (wantsHelp(argv)) { console.log('usage: web-search.mjs --queries \'["q1","q2"]\' [--max 10] [--engine ddg|bing]'); process.exit(0); }
const log = (m) => process.stderr.write(`[search] ${m}\n`);
let queries = [];
try { queries = JSON.parse(String(arg(argv, 'queries', '[]'))); } catch { console.error('--queries must be a JSON list of strings'); process.exit(1); }
const MAX = Number(arg(argv, 'max', 10));
const ENGINE = String(arg(argv, 'engine', 'ddg'));
const isAd = (u) => /duckduckgo\.com\/y\.js|bing\.com\/aclick|ad_provider=|googleadservices/.test(u);
if (!queries.length) { console.error('usage: web-search.mjs --queries \'["q1","q2"]\''); process.exit(1); }

const { chromium } = await import('playwright');
const PROFILE = path.join(cacheDir(null), 'search-profile');
fs.mkdirSync(PROFILE, { recursive: true });
const CHANNEL = (process.env.PAGE_SHOT_CHANNEL || 'chrome') === 'chromium' ? undefined : (process.env.PAGE_SHOT_CHANNEL || 'chrome');
const ctx = await chromium.launchPersistentContext(PROFILE, {
  channel: CHANNEL, headless: false, viewport: { width: 1280, height: 1000 }, locale: 'en-US',
  ignoreDefaultArgs: ['--enable-automation'], args: ['--window-position=2000,2000', '--disable-blink-features=AutomationControlled'],
});
await ctx.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); });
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
    const first = ENGINE === 'bing' ? bing : ddg; const second = ENGINE === 'bing' ? ddg : bing;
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
