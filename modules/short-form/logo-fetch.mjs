#!/usr/bin/env node
/**
 * logo-fetch.mjs — fetch a company logo and rasterize it to a transparent PNG.
 *
 * Replaces the manual "Wikipedia Special:FilePath → Playwright rasterize" recipe
 * (Clearbit is dead). No API keys, no signups: Wikipedia/Wikimedia hosts the SVGs,
 * Playwright (already installed) does the rasterizing.
 *
 * Usage:
 *   node modules/short-form/logo-fetch.mjs "File:Anthropic logo.svg" --out logo.png [--white] [--size=800]
 *   node modules/short-form/logo-fetch.mjs "https://upload.wikimedia.org/.../logo.svg" --out logo.png
 *
 * Arg 1: a Wikipedia file title ("File:Xyz logo.svg" — find it in the article's infobox)
 *        OR a direct image URL (svg/png).
 * --out=<path>   output PNG (required)
 * --white        recolor the mark to solid white (filter: brightness(0) invert(1)) for dark slides
 * --size=800     max canvas dimension in px (default 800)
 *
 * GOTCHA: some wordmark SVGs rasterize with broken glyphs
 * (the Anthropic wordmark's "I" once rendered as a backslash → "ANTHROP\C").
 * ALWAYS Read the output PNG afterwards and check glyph integrity; if a wordmark
 * is broken, use the icon mark + typeset the company name in the slide's own font.
 */
const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) { console.log('usage: logo-fetch.mjs <"File:Xyz logo.svg" | image-url> --out=<png> [--white] [--size=800]'); process.exit(0); }
const { chromium } = await import('playwright');
const src = args.find(a => !a.startsWith('--'));
const flagVal = (n) => { const a = args.find(x => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : null; };
const out = flagVal('out');
const white = args.includes('--white');
const size = Number(flagVal('size') || 800);

if (!src || !out) {
  console.error('Usage: logo-fetch.mjs <"File:Xyz logo.svg" | image-url> --out=<png> [--white] [--size=800]');
  process.exit(1);
}

// A "File:..." title resolves through Wikipedia's Special:FilePath redirect.
const url = /^https?:\/\//i.test(src)
  ? src
  : `https://en.wikipedia.org/wiki/Special:FilePath/${encodeURIComponent(src.replace(/^File:/i, ''))}`;

console.log(`[logo-fetch] loading ${url}`);
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 2 });
  const filter = white ? 'filter: brightness(0) invert(1);' : '';
  await page.setContent(`<!doctype html><html><body style="margin:0;width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;background:transparent">
    <img id="logo" src="${url}" style="max-width:${size - 40}px;max-height:${size - 40}px;${filter}">
  </body></html>`, { waitUntil: 'networkidle' });

  const ok = await page.evaluate(() => {
    const img = document.getElementById('logo');
    return img && img.complete && img.naturalWidth > 0;
  });
  if (!ok) {
    console.error(`[logo-fetch] FAILED: image did not load (${url})`);
    console.error('[logo-fetch] Check the File: title on the Wikipedia article (infobox logo), or pass a direct URL.');
    process.exit(1);
  }

  await page.locator('#logo').screenshot({ path: out, omitBackground: true });
  console.log(`[logo-fetch] wrote ${out}`);
  console.log('[logo-fetch] NOW: Read the PNG and check wordmark glyph integrity (see GOTCHA in this script header).');
} finally {
  await browser.close();
}
