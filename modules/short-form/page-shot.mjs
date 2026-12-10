#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

import { PLUGIN_ROOT, cacheDir, wantsHelp } from '../../lib/env.mjs';

const SELF = path.dirname(fileURLToPath(import.meta.url));
if (wantsHelp()) { console.log(USAGE_TEXT()); process.exit(0); }
const { chromium } = createRequire(path.join(PLUGIN_ROOT, 'package.json'))('playwright');
const CHANNEL = (process.env.PAGE_SHOT_CHANNEL || 'chrome') === 'chromium' ? undefined : (process.env.PAGE_SHOT_CHANNEL || 'chrome');

function USAGE_TEXT() { return 'usage: page-shot.mjs <url> --out <card.png> [--mode card|screenshot] [--real] [--crop headline|article|hero|repo] [--quote "<words>"] [--width 1200] [--height 760] [--wait 2500] [--card-only --title "<headline>" --site "<outlet>"]'; }
const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.findIndex((x) => x === `--${n}` || x.startsWith(`--${n}=`)); if (i < 0) return d; const a = argv[i]; return a.includes('=') ? a.slice(n.length + 3) : (argv[i + 1] ?? true); };
const url = argv.find((x) => /^https?:\/\//.test(x));
const out = flag('out');
if (!url || !out) { console.error(USAGE_TEXT()); process.exit(1); }
const W = Number(flag('width', 1200)), H = Number(flag('height', 760)), WAIT = Number(flag('wait', 2500));
const MODE = String(flag('mode', 'card'));
if (flag('card-only')) {
  const { chromium: ch } = createRequire(path.join(PLUGIN_ROOT, 'package.json'))('playwright');
  const title = String(flag('title', '')), site = String(flag('site', new URL(url).hostname.replace(/^www\./, '')));
  const domain = new URL(url).hostname.replace(/^www\./, '');
  const b = await ch.launch(); const pg = await (await b.newContext({ viewport: { width: W, height: H } })).newPage();
  const esc2 = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  await pg.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>*{margin:0;box-sizing:border-box}html,body{width:${W}px;height:${H}px;overflow:hidden;background:#14130f;font-family:-apple-system,Helvetica,Arial,sans-serif}
    #top{position:absolute;left:0;top:0;width:${W}px;height:${H}px;background:linear-gradient(135deg,#2a2823,#14130f);display:flex;align-items:center;justify-content:center}
    #top img{width:380px;height:380px;object-fit:contain;border-radius:64px;background:#fff;padding:44px}
  </style></head><body><div id="top"><img src="https://www.google.com/s2/favicons?sz=256&domain=${esc2(domain)}"></div></body></html>`, { waitUntil: 'load' });
  await pg.waitForTimeout(800);
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  await pg.screenshot({ path: out }); await b.close();
  const meta = { title, site, url, description: '', image: '', mode: 'card-only' };
  fs.writeFileSync(out.replace(/\.png$/i, '') + '.json', JSON.stringify(meta, null, 1));
  console.log(JSON.stringify({ out, meta })); process.exit(0);
}
const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const REAL = Boolean(flag('real'));
const CROP = flag('crop') ? String(flag('crop')) : null;
const QUOTE = flag('quote') ? String(flag('quote')) : null;
const PROFILE = path.join(cacheDir(null), 'browser-profile', 'proof');
let browser = null, ctx;
if (REAL) {
  fs.mkdirSync(PROFILE, { recursive: true });
  const realW = argv.some((x) => x === '--width' || x.startsWith('--width=')) ? W : 1280;
  ctx = await chromium.launchPersistentContext(PROFILE, { channel: CHANNEL, headless: false, viewport: { width: realW, height: 1100 }, deviceScaleFactor: 2, locale: 'en-US' });
} else {
  browser = await chromium.launch();
  ctx = await browser.newContext({
    viewport: { width: W, height: Math.max(H, 900) }, deviceScaleFactor: 1, colorScheme: flag('dark') ? 'dark' : 'light',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    locale: 'en-US',
  });
}
const closeAll = async () => { try { await ctx.close(); } catch {} try { if (browser) await browser.close(); } catch {} };
const page = await ctx.newPage();
let meta = { title: '', site: '', url, description: '' };
try {
  const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  if (resp && resp.status() >= 400 && !(REAL && resp.status() === 403)) throw new Error(`HTTP ${resp.status()} for ${url}`);
  await page.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => {});
  await page.waitForTimeout(WAIT);
  const accept = /^(accept|accept all|accept all cookies|i agree|agree|got it|ok|okay|allow all|continue|yes, i agree)$/i;
  for (const b of await page.$$('button, [role=button], a')) {
    const txt = ((await b.textContent()) || '').trim();
    if (accept.test(txt) && await b.isVisible().catch(() => false)) { await b.click({ timeout: 1500 }).catch(() => {}); break; }
  }
  await page.waitForTimeout(400);
  meta = await page.evaluate((crop) => {
    const m = (sel) => document.querySelector(sel)?.getAttribute('content') || '';
    for (const el of Array.from(document.querySelectorAll('dialog, [role=dialog], [aria-modal=true], [class*=modal i], [class*=overlay i], [class*=popup i], [class*=consent i], [id*=consent i], [class*=cookie i], [id*=cookie i]'))) if (!(crop === 'article' && el.querySelector('h1'))) el.remove();
    const homeMark = (el) => el.querySelector('a[href="/"], a[href="' + location.origin + '"], a[href="' + location.origin + '/"], [class*=logo i], [data-testid*=logo i], [aria-label*=logo i]');
    for (const el of Array.from(document.querySelectorAll('body *'))) {
      const cs = getComputedStyle(el);
      if (cs.position !== 'fixed' && cs.position !== 'sticky') continue;
      const r = el.getBoundingClientRect();
      if (crop === 'article' && r.top < innerHeight * 0.75 && r.height < 300 && (el.matches('header, [role=banner], nav, [class*=header i], [class*=masthead i], [id*=header i]') || el.closest('header') || (r.top <= 4 && r.height <= 160)) && homeMark(el)) {
        el.style?.setProperty('position', 'relative', 'important'); el.style?.setProperty('top', 'auto', 'important'); el.style?.setProperty('transform', 'none', 'important');
        continue;
      }
      if (r.width >= innerWidth * 0.5 && r.height < innerHeight * 0.6) el.remove();
      else if (r.width >= innerWidth * 0.9 && r.height >= innerHeight * 0.6 && cs.position === 'fixed') el.remove();
      else if (Number(cs.zIndex) >= 100 && r.width * r.height >= innerWidth * innerHeight * 0.05) el.remove();
    }
    if (document.body) document.body.style.overflow = '';
    document.documentElement.style.overflow = 'hidden';
    window.scrollTo(0, 0);
    return {
      title: m('meta[property="og:title"]') || document.title || '',
      site: m('meta[property="og:site_name"]') || location.hostname.replace(/^www\./, ''),
      url: location.href,
      description: m('meta[property="og:description"]') || m('meta[name="description"]') || '',
      image: m('meta[property="og:image"]') || m('meta[name="twitter:image"]') || '',
    };
  }, CROP);
  await page.waitForTimeout(250);
  if (CROP && /are you a robot|access denied|just a moment|attention required|captcha|verify you are human/i.test(meta.title)) throw new Error(`bot wall: ${meta.title.slice(0, 60)}`);
  if (CROP) {
    const measure = () => page.evaluate((crop) => {
      const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 40 && r.height > 10 && getComputedStyle(el).visibility !== 'hidden'; };
      const rectOf = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }; };
      if (crop === 'article') return articleBox();
      function articleBox() {
        const hide = (el) => {
          const pcs = el.parentElement ? getComputedStyle(el.parentElement) : null;
          const sideBySide = pcs && (pcs.display.includes('grid') || (pcs.display.includes('flex') && !pcs.flexDirection.startsWith('column')));
          if (sideBySide && el.getBoundingClientRect().height > 0) el.setAttribute('data-ps-blank', '');
          else el.setAttribute('data-ps-hide', '');
        };
        if (!document.getElementById('ps-hide-style')) {
          const st = document.createElement('style'); st.id = 'ps-hide-style';
          st.textContent = '[data-ps-hide]{display:none!important}[data-ps-blank]{visibility:hidden!important;opacity:0!important}';
          (document.head || document.documentElement).appendChild(st);
        }
        const bigH1 = () => Array.from(document.querySelectorAll('h1')).filter(vis).sort((a, b) => b.getBoundingClientRect().width * parseFloat(getComputedStyle(b).fontSize) - a.getBoundingClientRect().width * parseFloat(getComputedStyle(a).fontSize))[0] || null;
        let h1 = bigH1(); if (!h1) return { fail: 'no headline found on the page' };
        const LOGO_SEL = 'header a img, header a svg, header [class*=logo i], nav a svg, nav a img, a[href="/"] img, a[href="/"] svg, a[href="' + location.origin + '/"] svg, a[href="' + location.origin + '/"] img, a[href="' + location.origin + '"] svg, a[aria-label*=logo i], a[aria-label*=home i] svg, [class*=masthead i] img, [class*=masthead i] svg, img[alt*=logo i], svg[aria-label], [class*=logo i] svg, [class*=logo i] img, [data-testid*=logo i]';
        const findLogo = () => {
          const hr = h1.getBoundingClientRect();
          const c = Array.from(document.querySelectorAll(LOGO_SEL)).filter(vis).filter((el) => !h1.contains(el)).map((el) => ({ el, r: el.getBoundingClientRect() }))
            .filter(({ r }) => r.width >= 50 && r.width <= 560 && r.height >= 14 && r.height <= 160 && r.bottom <= hr.top + 2);
          c.sort((a, b) => (b.r.bottom - a.r.bottom) || (b.r.width * b.r.height - a.r.width * a.r.height));
          return c[0]?.el || null;
        };
        let logo = findLogo();
        const keep = (el) => el.contains(h1) || (logo && el.contains(logo)) || h1.contains(el);
        const TOKEN = /^(ad|ads|adv|adslot|adunit|adbox|advert.*|ad[-_].*|.*[-_]ads?|.*[-_]ad[-_].*|.*sponsor.*|.*promo.*|.*banner.*|.*newsletter.*|.*subscribe[-_]?wall.*|.*paywall.*|.*cookie.*|.*consent.*|.*ticker.*|.*related.*|.*recirc.*|.*taboola.*|.*outbrain.*)$/i;
        const CAMEL = /^(ad[A-Z]\w*|Ad[A-Z]\w*|\w*[a-z]Ads?([A-Z]\w*)?)$/;
        const attrHit = (el) => {
          for (const a of Array.from(el.attributes)) {
            if (/^data-(ad|ads|ad-.*|google-query-id|sponsor.*|promo.*)$/i.test(a.name)) return true;
            if (a.name === 'id' || a.name === 'class' || a.name === 'aria-label' || a.name.startsWith('data-')) {
              if (a.value.length > 300) continue;
              if (a.value.split(/[\s,]+/).some((t) => t && (TOKEN.test(t) || CAMEL.test(t)))) return true;
            }
          }
          return false;
        };
        const JUNK = 'iframe, aside, [role=dialog], [aria-modal=true], [data-ad], ins.adsbygoogle, [id^=google_ads], [id^=div-gpt-ad], [class*=gpt-ad i], [id*=taboola i], [id*=outbrain i]';
        for (const el of Array.from(document.querySelectorAll(JUNK))) if (!keep(el)) hide(el);
        for (const el of Array.from(document.querySelectorAll('body *'))) {
          if (el === h1 || keep(el)) continue;
          if (/^(SCRIPT|STYLE|LINK|META|NOSCRIPT|TEMPLATE)$/.test(el.tagName)) continue;
          if (attrHit(el)) { hide(el); continue; }
          if (el.children.length <= 2) {
            const t = (el.innerText || '').trim();
            if (/^(advertisement|ad|ads|sponsored|sponsored content|story continues below|story continues below advertisement|continue reading below|paid content)$/i.test(t)) hide(el);
          }
        }
        for (const el of Array.from(document.querySelectorAll('body *'))) {
          const cs = getComputedStyle(el);
          if ((cs.position === 'fixed' || cs.position === 'sticky') && !keep(el)) hide(el);
        }
        h1 = bigH1() || h1; logo = findLogo();
        if (!logo) return { fail: 'no masthead above the headline' };
        const logoH = logo.getBoundingClientRect().height;
        let row = logo;
        for (let p = logo.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
          const pr = p.getBoundingClientRect();
          if (p.contains(h1) || pr.height > Math.max(160, logoH + 80)) break;
          if (pr.height > 0) row = p;
        }
        const rowBottom = () => row.getBoundingClientRect().bottom;
        const vw = document.documentElement.clientWidth;
        const colored = (el) => { const bg = getComputedStyle(el).backgroundColor; const m = bg.match(/rgba?\(([^)]+)\)/); if (!m) return false; const [r, g, b, a = 1] = m[1].split(',').map(Number); if (a < 0.3) return false; return !(r > 236 && g > 236 && b > 236); };
        const hasColoredBar = (el) => [el, ...Array.from(el.querySelectorAll('*'))].some((x) => { const r = x.getBoundingClientRect(); return r.width >= vw * 0.8 && r.height >= 24 && r.height <= 140 && colored(x) && x.querySelector('a, button') !== null || (r.width >= vw * 0.8 && r.height >= 24 && r.height <= 140 && colored(x) && x.tagName === 'A'); });
        const bulky = (el) => Array.from(el.querySelectorAll('img, svg, video, picture, canvas, iframe')).some((x) => { const r = x.getBoundingClientRect(); return r.width >= 140 && r.height >= 90; });
        const tickerish = (t) => (t.match(/[-+]?\d+(\.\d+)?%/g) || []).length >= 1 && /\$\s?[\d,]+\.\d\d|\bstocks?\b|\bDow\b|S&P|Nasdaq/i.test(t);
        const judgeBlock = (sib) => {
          const r = sib.getBoundingClientRect();
          if (r.height === 0 || getComputedStyle(sib).display === 'none') return;
          if (r.bottom <= rowBottom() + 2) return;
          if (r.top >= h1.getBoundingClientRect().top - 1) return;
          const text = (sib.innerText || '').trim();
          if (r.height > 110 || bulky(sib) || hasColoredBar(sib) || text.length > 220 || tickerish(text) || /^(more from|trending|most popular|most read|top stories|latest news|recommended)\b/i.test(text) || /trending|recirc|carousel/i.test((sib.id || '') + ' ' + (sib.querySelector('[id*=trending i]') ? 'trending' : ''))) hide(sib);
        };
        let common = row.parentElement; while (common && !common.contains(h1)) common = common.parentElement;
        if (common) {
          for (let n = row; n && n !== common; n = n.parentElement) {
            for (let s = n.nextElementSibling; s; s = s.nextElementSibling) { if (s.contains(h1)) break; judgeBlock(s); }
          }
          for (let n = h1; n && n.parentElement && n.parentElement !== common; n = n.parentElement) {
            for (let s = n.previousElementSibling; s; s = s.previousElementSibling) judgeBlock(s);
          }
        }
        const hcs = getComputedStyle(h1), hf = parseFloat(hcs.fontSize);
        for (const sp of Array.from(h1.querySelectorAll('*'))) {
          const cs = getComputedStyle(sp);
          if ((parseFloat(cs.fontSize) < hf * 0.85 || (cs.color !== hcs.color && (sp.innerText || '').trim().split(/\s+/).length >= 5)) && (h1.innerText || '').replace((sp.innerText || ''), '').trim().length > 8) hide(sp);
        }
        for (let s = h1.nextElementSibling, k = 0; s && k < 3; s = s.nextElementSibling, k++) {
          const sr = s.getBoundingClientRect(), hr = h1.getBoundingClientRect();
          if (sr.height && sr.top < hr.bottom - 4 && getComputedStyle(s).display !== 'none') hide(s);
        }
        const hr = rectOf(h1), rr = rectOf(row), lr = rectOf(logo);
        if (hr.y - (rr.y + rr.h) > 900) return { fail: 'masthead too far above the headline' };
        const rg = document.createRange(); rg.selectNodeContents(h1); const tb = rg.getBoundingClientRect();
        const tx = { x: tb.left + scrollX, y: tb.top + scrollY, w: tb.width, h: tb.height };
        let x0 = 0, x1 = vw;
        if (vw > 700) {
          x0 = Math.max(0, Math.min(hr.x, lr.x) - 32); x1 = Math.min(vw, Math.max(hr.x + hr.w, lr.x + lr.w) + 32);
          const leaves = Array.from(row.querySelectorAll('img, svg, a, button, input')).filter(vis).map(rectOf);
          for (let k = 0; k < 3; k++) for (const m of leaves) if (m.x < x1 && m.x + m.w > x1) x1 = Math.min(vw, m.x + m.w + 16);
          const t0 = rr.y + rr.h, t1 = hr.y + hr.h;
          for (const el of Array.from(document.querySelectorAll('body *'))) {
            if (el.contains(h1) || h1.contains(el) || row.contains(el) || el.contains(row)) continue;
            const r = rectOf(el); if (r.w < 4 || r.h < 4) continue;
            const beside = (r.x >= hr.x + hr.w + 8 && r.x < x1) || (r.x + r.w <= hr.x - 8 && r.x + r.w > x0);
            if (beside && r.y < t1 && r.y + r.h > t0) el.setAttribute('data-ps-blank', '');
          }
        }
        const y0 = Math.max(0, rr.y - 8);
        const tBottom = tx.y + tx.h;
        const y1 = tBottom + Math.max(16, Math.round(hf * 0.4));
        for (const el of Array.from(document.querySelectorAll('body *'))) {
          if (h1.contains(el) || el.contains(h1)) continue;
          const r = el.getBoundingClientRect(); if (r.width < 4 || r.height < 4) continue;
          const top = r.top + scrollY;
          if (top >= tBottom - 1 && top < y1 && r.right > x0 && r.left < x1 && getComputedStyle(el).visibility !== 'hidden') el.setAttribute('data-ps-blank', '');
        }
        const b = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        return { ...b, fontPx: hf, title: h1.innerText.replace(/\s+/g, ' ').trim(), mast: true,
          textRect: { x: +Math.max(0, (tx.x - b.x) / b.w).toFixed(3), y: +Math.max(0, (tx.y - b.y) / b.h).toFixed(3), w: +Math.min(1, tx.w / b.w).toFixed(3), h: +Math.min(1, tx.h / b.h).toFixed(3) } };
      }
      if (crop === 'headline') {
        const h1s = Array.from(document.querySelectorAll('h1')).filter(vis).sort((a, b) => b.getBoundingClientRect().width * parseFloat(getComputedStyle(b).fontSize) - a.getBoundingClientRect().width * parseFloat(getComputedStyle(a).fontSize));
        const h1 = h1s[0]; if (!h1) return null;
        const r = rectOf(h1);
        const fontPx = parseFloat(getComputedStyle(h1).fontSize);
        const cands = Array.from(document.querySelectorAll('header a img, header a svg, header [class*=logo i], a[href="/"] img, a[href="/"] svg')).filter(vis).map(rectOf)
          .filter((m) => m.w >= 60 && m.w <= 420 && m.h <= 120 && m.y < r.y && r.y - (m.y + m.h) < 260);
        const mast = cands.sort((a, b) => b.y - a.y)[0] || null;
        const sub = Array.from(h1.parentElement ? h1.parentElement.querySelectorAll('h2, p, [class*=dek i], [class*=subtitle i], [class*=byline i]') : []).filter(vis).map(rectOf).filter((m) => m.y >= r.y + r.h - 4 && m.y - (r.y + r.h) < 60 && m.h < 160).sort((a, b) => a.y - b.y)[0] || null;
        const build = (withMast, withSub) => {
          const padX = 24, padTop = withMast && mast ? 28 : 10, padBottom = withSub && sub ? 28 : 10;
          const x0 = Math.max(0, Math.min(r.x, withMast && mast ? mast.x : r.x) - padX), x1 = Math.min(document.documentElement.scrollWidth, Math.max(r.x + r.w, withMast && mast ? mast.x + mast.w : 0, withSub && sub ? sub.x + sub.w : 0) + padX);
          const y0 = Math.max(0, (withMast && mast ? mast.y : r.y) - padTop), y1 = (withSub && sub ? sub.y + sub.h : r.y + r.h) + padBottom;
          return { x: x0, y: y0, w: x1 - x0, h: Math.min(y1 - y0, 900), fontPx, title: h1.innerText.trim(), mast: Boolean(withMast && mast) };
        };
        const mastAny = Array.from(document.querySelectorAll('header a img, header a svg, header [class*=logo i], nav a svg, nav a img, a[href="/"] img, a[href="/"] svg, a[aria-label*=logo i], a[aria-label*=home i] svg, [class*=masthead i] img, [class*=masthead i] svg, img[alt*=logo i], svg[aria-label], [class*=logo i] svg, [class*=logo i] img, [data-testid*=logo i]')).filter(vis).map(rectOf)
          .filter((m) => m.w >= 60 && m.w <= 520 && m.h >= 14 && m.h <= 140 && m.y < r.y).sort((a, b) => b.w * b.h - a.w * a.h)[0] || mast || null;
        const withText = (b) => ({ ...b, mastRect: mastAny, textRect: { x: +Math.max(0, (r.x - b.x) / b.w).toFixed(3), y: +Math.max(0, (r.y - b.y) / b.h).toFixed(3), w: +Math.min(1, r.w / b.w).toFixed(3), h: +Math.min(1, r.h / b.h).toFixed(3) } });
        return withText(build(false, false));
      }
      if (crop === 'repo') {
        const el = document.querySelector('#repository-container-header, .AppHeader-context, main') || document.body;
        const r = rectOf(el); return { x: 0, y: Math.max(0, r.y - 10), w: innerWidth, h: Math.min(520, Math.max(260, r.h + 40)), fontPx: 0, title: document.title };
      }
      return { x: 0, y: 0, w: innerWidth, h: Math.min(820, innerHeight), fontPx: 0, title: document.title };
    }, CROP);
    let box = await measure();
    for (let k = 0; CROP === 'article' && box && !box.fail && k < 3; k++) {
      await page.waitForTimeout(600);
      const again = await measure();
      if (!again || again.fail) { box = again; break; }
      const same = Math.abs(again.y - box.y) < 2 && Math.abs(again.h - box.h) < 2 && Math.abs(again.w - box.w) < 2;
      box = again; if (same) break;
    }
    if (!box) throw new Error('no headline found on the page');
    if (box.fail) throw new Error(box.fail);
    if (CROP === 'article' && box.h > 1060) throw new Error(`masthead to headline is too tall (${Math.round(box.h)} px)`);
    if (box.w < 300 || box.h < 60) throw new Error(`crop too small (${Math.round(box.w)}x${Math.round(box.h)})`);
    await page.evaluate((y) => window.scrollTo(0, Math.max(0, y - 20)), box.y);
    await page.waitForTimeout(400);
    const sy = await page.evaluate(() => scrollY);
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    const vpW = await page.evaluate(() => document.documentElement.clientWidth);
    await page.screenshot({ path: out, clip: { x: box.x, y: box.y - sy, width: Math.min(box.w, Math.max(vpW, 1280) - box.x), height: Math.min(box.h, 1080) } });
    meta.crop = CROP; meta.cropWidth = Math.round(box.w); meta.cropHeight = Math.round(box.h); meta.fontPx = box.fontPx; meta.headline = box.title; meta.hasMasthead = Boolean(box.mast); if (box.textRect) meta.textRect = box.textRect;
    if (box.mastRect && box.mastRect.w >= 60) {
      try {
        const m = box.mastRect;
        await page.evaluate((y) => window.scrollTo(0, Math.max(0, y - 20)), m.y);
        await page.waitForTimeout(250);
        const sy2 = await page.evaluate(() => scrollY);
        const mastOut = out.replace(/\.png$/i, '') + '-mast.png';
        await page.screenshot({ path: mastOut, clip: { x: Math.max(0, m.x - 8), y: Math.max(0, m.y - sy2 - 8), width: Math.min(m.w + 16, 1280), height: m.h + 16 }, omitBackground: false });
        meta.mast = mastOut; meta.mastWidth = Math.round(m.w + 16); meta.mastHeight = Math.round(m.h + 16);
      } catch (e) { process.stderr.write(`page-shot: masthead not captured (${String(e.message).split('\n')[0].slice(0, 80)})\n`); }
    }
    meta.title = meta.title.replace(/\s+/g, ' ').trim().slice(0, 140);
    await closeAll();
    fs.writeFileSync(out.replace(/\.png$/i, '') + '.json', JSON.stringify(meta, null, 1));
    console.log(JSON.stringify({ out, meta }));
    process.exit(0);
  }
  if (/not found|couldn.?t find|page unavailable|404|does not exist|no longer available/i.test(meta.title + ' ' + (await page.evaluate(() => (document.body?.innerText || '').slice(0, 400))))) throw new Error(`dead page: ${meta.title.slice(0, 80)}`);
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  if (QUOTE) {
    const found = await page.evaluate(([q, top]) => {
      const norm = (x) => x.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let full = '', map = [], n;
      while ((n = walker.nextNode())) {
        if (!n.parentElement || !n.parentElement.offsetParent && getComputedStyle(n.parentElement).position !== 'fixed') continue;
        for (let i = 0; i < n.data.length; i++) {
          const ch = n.data[i];
          if (/\s/.test(ch)) { if (full && !full.endsWith(' ')) { full += ' '; map.push([n, i]); } continue; }
          full += ch; map.push([n, i]);
        }
      }
      const target = norm(q).replace(/\s+/g, ' ').trim();
      const hay = norm(full);
      const hits = [];
      for (let at = hay.indexOf(target); at >= 0; at = hay.indexOf(target, at + 1)) {
        const words = [];
        const re = /\S+/g; let m;
        while ((m = re.exec(target))) {
          const a = map[at + m.index], b = map[at + m.index + m[0].length - 1];
          const r = document.createRange(); r.setStart(a[0], a[1]); r.setEnd(b[0], b[1] + 1);
          const rects = Array.from(r.getClientRects()).filter((x) => x.width > 1);
          const box = rects[0] || r.getBoundingClientRect();
          words.push({ w: m[0], x: box.left + scrollX, y: box.top + scrollY, w2: box.width, h: box.height });
        }
        if (words.every((w) => w.w2 > 0 && w.h > 0)) hits.push(words);
        if (hits.length > 20) break;
      }
      if (!hits.length) return null;
      const pool = top ? hits.filter((h) => h[0].y < top) : hits;
      const words = (pool.length ? pool : hits).sort((p, q2) => Math.max(...q2.map((w) => w.h)) - Math.max(...p.map((w) => w.h)))[0];
      return { words, pageW: document.documentElement.scrollWidth, pageH: document.documentElement.scrollHeight };
    }, [String(QUOTE), Number(flag('quote-top', 0)) || 0]);
    if (!found) throw new Error(`quote not found on the page: "${String(QUOTE).slice(0, 60)}"`);
    const dpr = REAL ? 2 : 1;
    const bottom = Math.min(found.pageH, Math.max(...found.words.map((x) => x.y + x.h)) + 700);
    const vpW = await page.evaluate(() => innerWidth);
    await page.screenshot({ path: out, fullPage: true, clip: { x: 0, y: 0, width: vpW, height: bottom } });
    meta.mode = 'page';
    meta.quote = { text: String(QUOTE), scale: dpr, words: found.words.map((x) => ({ w: x.w, box: [x.x, x.y, x.w2, x.h].map((v) => Math.round(v * dpr)) })) };
    meta.size = [Math.round(vpW * dpr), Math.round(bottom * dpr)];
  } else if (MODE === 'card' && meta.image) {
    const card = await ctx.newPage();
    await card.setViewportSize({ width: W, height: H });
    await card.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
      *{margin:0;box-sizing:border-box}html,body{width:${W}px;height:${H}px;overflow:hidden;background:#14130f;font-family:-apple-system,Helvetica,Arial,sans-serif}
      #img{position:absolute;left:0;top:0;width:${W}px;height:${Math.round(H * 0.66)}px;object-fit:cover;background:#222}
      #strip{position:absolute;left:0;right:0;bottom:0;height:${H - Math.round(H * 0.66)}px;padding:26px 40px 0;background:#14130f}
      #site{font-weight:700;font-size:24px;letter-spacing:4px;text-transform:uppercase;color:#EBB94A}
      #title{margin-top:10px;font-family:Georgia,'Times New Roman',serif;font-weight:600;font-size:${meta.title.length > 70 ? 36 : 44}px;line-height:1.15;color:#F3ECDD;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
    </style></head><body><img id="img" src="${esc(meta.image)}"><div id="strip"><div id="site">${esc(meta.site)}</div><div id="title">${esc(meta.title)}</div></div></body></html>`, { waitUntil: 'load' });
    await card.waitForTimeout(600);
    await card.screenshot({ path: out });
    await card.close();
    meta.mode = 'card';
  } else {
    await page.screenshot({ path: out, clip: { x: 0, y: 0, width: W, height: H } });
    meta.mode = 'screenshot';
  }
} catch (e) {
  await closeAll();
  console.error(`page-shot: ${e.message.split('\n')[0]}`);
  process.exit(2);
}
await closeAll();
meta.title = meta.title.replace(/\s+/g, ' ').trim().slice(0, 140);
fs.writeFileSync(out.replace(/\.png$/i, '') + '.json', JSON.stringify(meta, null, 1));
console.log(JSON.stringify({ out, meta }));
