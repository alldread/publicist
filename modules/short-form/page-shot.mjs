#!/usr/bin/env node
/**
 * page-shot.mjs — a clean picture of a real web page for a callout card (the article the speaker is talking about).
 * It only reads public pages: it never signs in, posts or fills a form.
 *
 * Loads the page in Playwright's Chromium, clears cookie walls and sticky bars, and captures the top of the
 * page at 1200x760 (shown at half size on the 1080x1920 canvas, so it stays sharp). Writes a sidecar JSON with
 * the title and the outlet so the card can label itself.
 *
 * Usage: node page-shot.mjs <url> --out <card.png> [--mode card|screenshot] [--width 1200] [--height 760] [--wait 2500]
 *   --real: a REAL installed browser (PAGE_SHOT_CHANNEL, default chrome) with its own profile in the cache folder
 *   (browser-profile/proof; never your everyday profile), headed, for outlets that refuse a headless browser. With --crop:
 *     headline  the article's title region (masthead when it is close above) cropped tight, 2x, so it reads big on a clip
 *     article   the page as its site shows it, from the top of the masthead row to the bottom of the h1: ads,
 *               promo bars, tickers, side rails and the inline dek hidden in the DOM first (never painted over); full width
 *               at a phone --width (430), the article column at desktop (1280). Fails rather than guess (no masthead, no h1)
 *     hero      the top of the site (a company homepage)
 *     repo      a GitHub repository header (name, description, stars)
 *   The result is a real screenshot; nothing is drawn. Fails (exit 2) rather than inventing a card.
 *   --quote "<the words read on camera>": the page from the top to below the quote, and the box of every quote word
 *   in the sidecar (meta.quote.words[].box, page pixels), for the kit's page read (scroll, zoom, words light up as they are said).
 *   --mode card (default): the page's own photo (og:image), outlet and headline drawn as one clean card,
 *   so a video pop up or a cookie wall can never end up on the speaker's clip. --mode screenshot: the raw top of the page.
 * Prints JSON {out, meta:{title, site, url, description, image}} on stdout.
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

function USAGE_TEXT() { return 'usage: page-shot.mjs <url> --out <card.png> [--mode card|screenshot] [--real] [--crop headline|article|hero|repo] [--quote "<words>"] [--width 1200] [--height 760] [--wait 2500] [--card-only --title "<headline>" --site "<outlet>"]'; }
const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.findIndex((x) => x === `--${n}` || x.startsWith(`--${n}=`)); if (i < 0) return d; const a = argv[i]; return a.includes('=') ? a.slice(n.length + 3) : (argv[i + 1] ?? true); };
const url = argv.find((x) => /^https?:\/\//.test(x));
const out = flag('out');
if (!url || !out) { console.error(USAGE_TEXT()); process.exit(1); }
const W = Number(flag('width', 1200)), H = Number(flag('height', 760)), WAIT = Number(flag('wait', 2500));
const MODE = String(flag('mode', 'card'));
// --card-only --title "<headline>" --site "<outlet>": draw the card without visiting the page (outlets that block a headless
// browser); the picture is the outlet's icon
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
const QUOTE = flag('quote') ? String(flag('quote')) : null;   // --quote: the page read (see below)
const PROFILE = path.join(cacheDir(null), 'browser-profile', 'proof');
let browser = null, ctx;
if (REAL) {
  fs.mkdirSync(PROFILE, { recursive: true });
  // the real browser, headed, its own profile (never the user's everyday one)
  // --width works here too: a phone width (430) gets the site's own narrow layout, so a headline wraps into a
  // column that fits the spot beside the speaker's head instead of being shrunk until it cannot be read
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
  if (resp && resp.status() >= 400 && !(REAL && resp.status() === 403)) throw new Error(`HTTP ${resp.status()} for ${url}`);   // a real Chrome may get a 403 status with the full page behind it; the headline check decides
  await page.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => {});
  await page.waitForTimeout(WAIT);
  // cookie walls: click the first visible accept button
  const accept = /^(accept|accept all|accept all cookies|i agree|agree|got it|ok|okay|allow all|continue|yes, i agree)$/i;
  for (const b of await page.$$('button, [role=button], a')) {
    const txt = ((await b.textContent()) || '').trim();
    if (accept.test(txt) && await b.isVisible().catch(() => false)) { await b.click({ timeout: 1500 }).catch(() => {}); break; }
  }
  await page.waitForTimeout(400);
  meta = await page.evaluate((crop) => {
    const m = (sel) => document.querySelector(sel)?.getAttribute('content') || '';
    // sticky bars, cookie banners and modals sit over the article: drop fixed elements that are not the page itself
    for (const el of Array.from(document.querySelectorAll('dialog, [role=dialog], [aria-modal=true], [class*=modal i], [class*=overlay i], [class*=popup i], [class*=consent i], [id*=consent i], [class*=cookie i], [id*=cookie i]'))) if (!(crop === 'article' && el.querySelector('h1'))) el.remove();
    // --crop article keeps the site's own header even when it is pinned (Forbes pins its masthead at the top): it goes
    // back into the page flow instead of being dropped, so the capture starts at the real masthead row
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
    if (document.body) document.body.style.overflow = '';   // a page mid redirect can have no body yet (2026-10-24: an Entrepreneur capture died here)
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
  // a bot wall is never the article (2026-11-06: Bloomberg answers the real Chrome with "Are you a robot?")
  if (CROP && /are you a robot|access denied|just a moment|attention required|captcha|verify you are human/i.test(meta.title)) throw new Error(`bot wall: ${meta.title.slice(0, 60)}`);
  if (CROP) {
    // the real thing, cropped: the headline (plus the masthead when it sits within 400 px above), the hero, or a repo header
    const measure = () => page.evaluate((crop) => {
      const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 40 && r.height > 10 && getComputedStyle(el).visibility !== 'hidden'; };
      const rectOf = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }; };
      if (crop === 'article') return articleBox();
      // --crop article ("a screenshot that looks like their website", "stops after the headline"): the
      // real page from the top of its masthead row down to the bottom of the headline, with the ads, promo bars and the dek
      // taken out of the page itself (hidden in the DOM so the page reflows, never painted over)
      function articleBox() {
        // a block in the page's own column collapses (display none, the page closes the gap); a column of a grid or a flex
        // row is only blanked (visibility), so the article column keeps its real width (2026-11-06: hiding Inc.'s left rail
        // squeezed the headline into the rail's 350 px slot)
        const hide = (el) => {
          const pcs = el.parentElement ? getComputedStyle(el.parentElement) : null;
          const sideBySide = pcs && (pcs.display.includes('grid') || (pcs.display.includes('flex') && !pcs.flexDirection.startsWith('column')));
          // marked with an attribute that a page stylesheet hides, so an ad script that resets the inline style cannot bring
          // the slot back between the measurement and the shot (2026-11-06: a Fortune takeover ad came back)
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
        // the site's own mark: a small image or svg in the header above the title (ads and hero pictures are too wide)
        const LOGO_SEL = 'header a img, header a svg, header [class*=logo i], nav a svg, nav a img, a[href="/"] img, a[href="/"] svg, a[href="' + location.origin + '/"] svg, a[href="' + location.origin + '/"] img, a[href="' + location.origin + '"] svg, a[aria-label*=logo i], a[aria-label*=home i] svg, [class*=masthead i] img, [class*=masthead i] svg, img[alt*=logo i], svg[aria-label], [class*=logo i] svg, [class*=logo i] img, [data-testid*=logo i]';
        const findLogo = () => {
          const hr = h1.getBoundingClientRect();
          const c = Array.from(document.querySelectorAll(LOGO_SEL)).filter(vis).filter((el) => !h1.contains(el)).map((el) => ({ el, r: el.getBoundingClientRect() }))
            .filter(({ r }) => r.width >= 50 && r.width <= 560 && r.height >= 14 && r.height <= 160 && r.bottom <= hr.top + 2);
          // the mark nearest above the title wins, the biggest on a tie (a footer or sidebar logo never sits above it)
          c.sort((a, b) => (b.r.bottom - a.r.bottom) || (b.r.width * b.r.height - a.r.width * a.r.height));
          return c[0]?.el || null;
        };
        let logo = findLogo();
        const keep = (el) => el.contains(h1) || (logo && el.contains(logo)) || h1.contains(el);
        // 1. ads and clutter, anywhere on the page
        const TOKEN = /^(ad|ads|adv|adslot|adunit|adbox|advert.*|ad[-_].*|.*[-_]ads?|.*[-_]ad[-_].*|.*sponsor.*|.*promo.*|.*banner.*|.*newsletter.*|.*subscribe[-_]?wall.*|.*paywall.*|.*cookie.*|.*consent.*|.*ticker.*|.*related.*|.*recirc.*|.*taboola.*|.*outbrain.*)$/i;
        const CAMEL = /^(ad[A-Z]\w*|Ad[A-Z]\w*|\w*[a-z]Ads?([A-Z]\w*)?)$/;   // adSlot, topAd, AdContainer: case matters here ("head", "address" are not ads)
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
          // a label that is only "Advertisement" (the slot under it goes with it when it holds nothing else)
          if (el.children.length <= 2) {
            const t = (el.innerText || '').trim();
            if (/^(advertisement|ad|ads|sponsored|sponsored content|story continues below|story continues below advertisement|continue reading below|paid content)$/i.test(t)) hide(el);
          }
        }
        // the pinned overlays that are left (a bar, a video, a chat bubble): never the header that holds the mark
        for (const el of Array.from(document.querySelectorAll('body *'))) {
          const cs = getComputedStyle(el);
          if ((cs.position === 'fixed' || cs.position === 'sticky') && !keep(el)) hide(el);
        }
        h1 = bigH1() || h1; logo = findLogo();
        if (!logo) return { fail: 'no masthead above the headline' };
        // 2. the masthead ROW: the box around the mark that is still one header row (not the page, not the title)
        const logoH = logo.getBoundingClientRect().height;
        let row = logo;
        for (let p = logo.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
          const pr = p.getBoundingClientRect();
          if (p.contains(h1) || pr.height > Math.max(160, logoH + 80)) break;
          if (pr.height > 0) row = p;
        }
        // 3. between the masthead and the title: keep short text (a breadcrumb, a kicker, a nav row); hide anything tall (an
        // ad slot, a picture, a video, a "more from" strip), any coloured full width link bar (a promo, "Free Event") and any
        // stock ticker strip
        const rowBottom = () => row.getBoundingClientRect().bottom;
        const vw = document.documentElement.clientWidth;
        const colored = (el) => { const bg = getComputedStyle(el).backgroundColor; const m = bg.match(/rgba?\(([^)]+)\)/); if (!m) return false; const [r, g, b, a = 1] = m[1].split(',').map(Number); if (a < 0.3) return false; return !(r > 236 && g > 236 && b > 236); };
        const hasColoredBar = (el) => [el, ...Array.from(el.querySelectorAll('*'))].some((x) => { const r = x.getBoundingClientRect(); return r.width >= vw * 0.8 && r.height >= 24 && r.height <= 140 && colored(x) && x.querySelector('a, button') !== null || (r.width >= vw * 0.8 && r.height >= 24 && r.height <= 140 && colored(x) && x.tagName === 'A'); });
        const bulky = (el) => Array.from(el.querySelectorAll('img, svg, video, picture, canvas, iframe')).some((x) => { const r = x.getBoundingClientRect(); return r.width >= 140 && r.height >= 90; });
        const tickerish = (t) => (t.match(/[-+]?\d+(\.\d+)?%/g) || []).length >= 1 && /\$\s?[\d,]+\.\d\d|\bstocks?\b|\bDow\b|S&P|Nasdaq/i.test(t);
        const judgeBlock = (sib) => {
          const r = sib.getBoundingClientRect();
          if (r.height === 0 || getComputedStyle(sib).display === 'none') return;
          if (r.bottom <= rowBottom() + 2) return;   // beside or above the masthead row (the header's own buttons)
          if (r.top >= h1.getBoundingClientRect().top - 1) return;   // level with or under the title
          const text = (sib.innerText || '').trim();
          if (r.height > 110 || bulky(sib) || hasColoredBar(sib) || text.length > 220 || tickerish(text) || /^(more from|trending|most popular|most read|top stories|latest news|recommended)\b/i.test(text) || /trending|recirc|carousel/i.test((sib.id || '') + ' ' + (sib.querySelector('[id*=trending i]') ? 'trending' : ''))) hide(sib);
        };
        let common = row.parentElement; while (common && !common.contains(h1)) common = common.parentElement;
        if (common) {
          // the masthead's side: whatever follows the row inside each of its boxes, up to the title's branch
          for (let n = row; n && n !== common; n = n.parentElement) {
            for (let s = n.nextElementSibling; s; s = s.nextElementSibling) { if (s.contains(h1)) break; judgeBlock(s); }
          }
          // the title's side: whatever comes before the title inside each of its boxes, below the common box
          for (let n = h1; n && n.parentElement && n.parentElement !== common; n = n.parentElement) {
            for (let s = n.previousElementSibling; s; s = s.previousElementSibling) judgeBlock(s);
          }
        }
        // 4. an inline dek that shares the title's last line (Inc. puts a gray span inside or right after the h1)
        const hcs = getComputedStyle(h1), hf = parseFloat(hcs.fontSize);
        for (const sp of Array.from(h1.querySelectorAll('*'))) {
          const cs = getComputedStyle(sp);
          if ((parseFloat(cs.fontSize) < hf * 0.85 || (cs.color !== hcs.color && (sp.innerText || '').trim().split(/\s+/).length >= 5)) && (h1.innerText || '').replace((sp.innerText || ''), '').trim().length > 8) hide(sp);
        }
        for (let s = h1.nextElementSibling, k = 0; s && k < 3; s = s.nextElementSibling, k++) {
          const sr = s.getBoundingClientRect(), hr = h1.getBoundingClientRect();
          if (sr.height && sr.top < hr.bottom - 4 && getComputedStyle(s).display !== 'none') hide(s);
        }
        // 5. the box: the masthead row's top to the title's bottom (+16). Phone width: the whole width; desktop: the column
        const hr = rectOf(h1), rr = rectOf(row), lr = rectOf(logo);
        if (hr.y - (rr.y + rr.h) > 900) return { fail: 'masthead too far above the headline' };
        // the title's real text box (the h1 element can be wider than its words)
        const rg = document.createRange(); rg.selectNodeContents(h1); const tb = rg.getBoundingClientRect();
        const tx = { x: tb.left + scrollX, y: tb.top + scrollY, w: tb.width, h: tb.height };
        let x0 = 0, x1 = vw;
        if (vw > 700) {
          // desktop: the article's column, from the mark (or the title) to the title's right edge; a header button the edge
          // would cut in half comes in whole, the ones further right stay out (as the page's own column reads)
          x0 = Math.max(0, Math.min(hr.x, lr.x) - 32); x1 = Math.min(vw, Math.max(hr.x + hr.w, lr.x + lr.w) + 32);
          const leaves = Array.from(row.querySelectorAll('img, svg, a, button, input')).filter(vis).map(rectOf);
          for (let k = 0; k < 3; k++) for (const m of leaves) if (m.x < x1 && m.x + m.w > x1) x1 = Math.min(vw, m.x + m.w + 16);
          // a side rail beside the title ("Latest", "Top stories") is blanked where it would show inside the box
          const t0 = rr.y + rr.h, t1 = hr.y + hr.h;
          for (const el of Array.from(document.querySelectorAll('body *'))) {
            if (el.contains(h1) || h1.contains(el) || row.contains(el) || el.contains(row)) continue;
            const r = rectOf(el); if (r.w < 4 || r.h < 4) continue;
            const beside = (r.x >= hr.x + hr.w + 8 && r.x < x1) || (r.x + r.w <= hr.x - 8 && r.x + r.w > x0);
            if (beside && r.y < t1 && r.y + r.h > t0) el.setAttribute('data-ps-blank', '');
          }
        }
        const y0 = Math.max(0, rr.y - 8);   // a little air above the row, as the page itself shows it
        // air under the title the size of its own type (2026-11-06: 3 px under "Harnessing" and the card's rounded frame
        // ate the last line); whatever starts inside that air (a byline, its avatar) is blanked like an ad, never let it
        // pull the edge up against the words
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
        // the masthead: the site's own mark in the header (a small image or svg inside a link home), only when it sits
        // close above the title; ads and hero pictures never qualify (they are wide)
        const cands = Array.from(document.querySelectorAll('header a img, header a svg, header [class*=logo i], a[href="/"] img, a[href="/"] svg')).filter(vis).map(rectOf)
          .filter((m) => m.w >= 60 && m.w <= 420 && m.h <= 120 && m.y < r.y && r.y - (m.y + m.h) < 260);
        const mast = cands.sort((a, b) => b.y - a.y)[0] || null;
        // a byline or dek right under the title comes along when it is close
        const sub = Array.from(h1.parentElement ? h1.parentElement.querySelectorAll('h2, p, [class*=dek i], [class*=subtitle i], [class*=byline i]') : []).filter(vis).map(rectOf).filter((m) => m.y >= r.y + r.h - 4 && m.y - (r.y + r.h) < 60 && m.h < 160).sort((a, b) => a.y - b.y)[0] || null;
        // the card sits above his head as a STRIP (2026-10-24): the masthead and the dek come along only while the crop
        // stays wider than 3.2 to 1 (about 190 px of headroom at 940 wide); a tall crop (the Inc. one was 681x382)
        // drops the dek first, then the masthead
        // remake the card clean, nothing irrelevant from the page. The crop is the title alone with a
        // little air (the kicker above and the dek or byline below stay out); the logo band carries the publication.
        const build = (withMast, withSub) => {
          const padX = 24, padTop = withMast && mast ? 28 : 10, padBottom = withSub && sub ? 28 : 10;
          const x0 = Math.max(0, Math.min(r.x, withMast && mast ? mast.x : r.x) - padX), x1 = Math.min(document.documentElement.scrollWidth, Math.max(r.x + r.w, withMast && mast ? mast.x + mast.w : 0, withSub && sub ? sub.x + sub.w : 0) + padX);
          const y0 = Math.max(0, (withMast && mast ? mast.y : r.y) - padTop), y1 = (withSub && sub ? sub.y + sub.h : r.y + r.h) + padBottom;
          return { x: x0, y: y0, w: x1 - x0, h: Math.min(y1 - y0, 900), fontPx, title: h1.innerText.trim(), mast: Boolean(withMast && mast) };
        };
        // the title's own box inside the crop, as fractions: the part of the card that must stay readable (his hair over the
        // padding or the masthead does not count against it)
        // the outlet's own mark, anywhere in the header above the title, captured on its own for the card's logo band
        // ("if you're gonna do brands use their logos; the publications are really small")
        const mastAny = Array.from(document.querySelectorAll('header a img, header a svg, header [class*=logo i], nav a svg, nav a img, a[href="/"] img, a[href="/"] svg, a[aria-label*=logo i], a[aria-label*=home i] svg, [class*=masthead i] img, [class*=masthead i] svg, img[alt*=logo i], svg[aria-label], [class*=logo i] svg, [class*=logo i] img, [data-testid*=logo i]')).filter(vis).map(rectOf)
          .filter((m) => m.w >= 60 && m.w <= 520 && m.h >= 14 && m.h <= 140 && m.y < r.y).sort((a, b) => b.w * b.h - a.w * a.h)[0] || mast || null;
        const withText = (b) => ({ ...b, mastRect: mastAny, textRect: { x: +Math.max(0, (r.x - b.x) / b.w).toFixed(3), y: +Math.max(0, (r.y - b.y) / b.h).toFixed(3), w: +Math.min(1, r.w / b.w).toFixed(3), h: +Math.min(1, r.h / b.h).toFixed(3) } });
        return withText(build(false, false));   // the title only; the masthead rides on the card's own band (mastRect)
      }
      if (crop === 'repo') {
        const el = document.querySelector('#repository-container-header, .AppHeader-context, main') || document.body;
        const r = rectOf(el); return { x: 0, y: Math.max(0, r.y - 10), w: innerWidth, h: Math.min(520, Math.max(260, r.h + 40)), fontPx: 0, title: document.title };
      }
      return { x: 0, y: 0, w: innerWidth, h: Math.min(820, innerHeight), fontPx: 0, title: document.title };
    }, CROP);
    let box = await measure();
    // --crop article: late ads and lazy bars move the page after the first pass, so measure again until the box holds
    for (let k = 0; CROP === 'article' && box && !box.fail && k < 3; k++) {
      await page.waitForTimeout(600);
      const again = await measure();
      if (!again || again.fail) { box = again; break; }
      const same = Math.abs(again.y - box.y) < 2 && Math.abs(again.h - box.h) < 2 && Math.abs(again.w - box.w) < 2;
      box = again; if (same) break;
    }
    if (!box) throw new Error('no headline found on the page');
    if (box.fail) throw new Error(box.fail);   // --crop article: nothing is invented, the caller falls back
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
      // the masthead on its own (2x), with a little air around it, for the card's logo band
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
  // a dead page is never a card: "not found", "page unavailable", a 404 in the title
  if (/not found|couldn.?t find|page unavailable|404|does not exist|no longer available/i.test(meta.title + ' ' + (await page.evaluate(() => (document.body?.innerText || '').slice(0, 400))))) throw new Error(`dead page: ${meta.title.slice(0, 80)}`);
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  if (QUOTE) {
    // --quote "<words he reads>" (2026-11-07, the page read): the whole page from the top down to below the quote, plus
    // where every word of the quote sits on it, so a video can scroll to the line, zoom in and light each word as he says it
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
      // every place the words appear; the biggest one wins (2026-11-07: a repo name is in the small breadcrumb first
      // and the big title second, and the title is the one being read)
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
      // --quote-top N: only look in the first N px of the page (a repo's title row, not its README heading further down)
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
    // the clean card: the article's own photo on top, the outlet and the headline on a dark strip below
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
