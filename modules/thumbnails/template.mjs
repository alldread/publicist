#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tool, wantsHelp, clientSlug, loadProject } from '../../lib/env.mjs';
import { fontCss } from '../design/fonts.mjs';
import { lookOf, colorOf, thumbStyles } from '../design/look.mjs';

export const THUMB_W = 1280;
export const THUMB_H = 720;
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const uri = (f) => (!f ? null : /^(data:|https?:)/.test(f) ? f : `data:${MIME[path.extname(f).toLowerCase()] || 'image/png'};base64,${fs.readFileSync(f).toString('base64')}`);

export const BASE_CSS = `*{margin:0;padding:0;box-sizing:border-box}
html,body{width:${THUMB_W}px;height:${THUMB_H}px;overflow:hidden;background:#000}
.thumb{position:relative;width:${THUMB_W}px;height:${THUMB_H}px;overflow:hidden;background:var(--ink);-webkit-font-smoothing:antialiased}
.thumb .bg{position:absolute;inset:0;background-size:cover;background-position:center}
.thumb .panel{position:absolute}
.thumb .person{position:absolute;right:0;bottom:0;height:96%;width:auto;z-index:1}
.thumb .words{position:absolute;left:64px;top:0;bottom:0;width:620px;display:flex;flex-direction:column;justify-content:center;z-index:2}
.thumb .ln{display:block;white-space:nowrap;font:400 128px/.95 var(--font-display);text-transform:uppercase;color:var(--light)}
.thumb .pay{color:var(--accent)}
.thumb .logo{position:absolute;left:64px;bottom:56px;height:72px;width:auto;z-index:2}`;

const FIT_JS = `(async () => {
  await document.fonts.ready;
  const p = document.querySelector('.person');
  if (p && p.src) {
    await (p.complete ? Promise.resolve() : new Promise((ok) => { p.onload = ok; p.onerror = ok; }));
    const c = document.createElement('canvas'); c.width = p.naturalWidth; c.height = p.naturalHeight;
    const x = c.getContext('2d'); x.drawImage(p, 0, 0);
    const a = x.getImageData(0, 0, c.width, c.height).data;
    let l = c.width, r = 0, t = c.height, b = 0;
    for (let y = 0; y < c.height; y += 2) for (let i = 0; i < c.width; i += 2) if (a[(y * c.width + i) * 4 + 3] > 24) { if (i < l) l = i; if (i > r) r = i; if (y < t) t = y; if (y > b) b = y; }
    if (r > l && b > t) { const o = document.createElement('canvas'); o.width = r - l + 1; o.height = c.height - t; o.getContext('2d').drawImage(c, l, t, o.width, o.height, 0, 0, o.width, o.height); p.src = o.toDataURL('image/png'); await new Promise((ok) => { p.onload = ok; }); }
  }
  const box = document.querySelector('.words');
  if (box) for (const ln of box.querySelectorAll('.ln')) {
    let s = parseFloat(getComputedStyle(ln).fontSize);
    for (let i = 0; i < 60 && (ln.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1) && s > 36; i++) { s *= 0.95; ln.style.fontSize = s.toFixed(1) + 'px'; }
  }
  window.THUMB_READY = true;
})();`;

export function caseOf(text, mode) {
  const s = String(text);
  if (mode === 'upper') return s.toUpperCase();
  if (mode === 'lower') return s.toLowerCase();
  if (mode === 'sentence') return s.toLowerCase().replace(/(^|[.!?]\s+)([a-z])/g, (m, a, b) => a + b.toUpperCase()).replace(/\bi\b/g, 'I');
  return s;
}

export function wordsHtml(lines, mode) {
  let first = true;
  return (lines || []).map((l) => `<span class="ln">${(l || []).map(([w, c]) => {
    let t = mode === 'sentence' ? caseOf(w, 'lower').replace(/^i('|$)/, 'I$1') : caseOf(w, mode);
    if (mode === 'sentence' && first) t = t.charAt(0).toUpperCase() + t.slice(1);
    first = false;
    return c === 'gold' ? `<span class="pay">${esc(t)}</span>` : esc(t);
  }).join(' ')}</span>`).join('');
}

export function thumbHtml({ lines = [], person = null, background = null, logo = null, colors = {}, fonts = {}, css = '', template = null, wordCase = 'upper', radius = 0, fontFaces = '', fontLinks = [] }) {
  const parts = {
    background: background ? `<div class="bg" style="background-image:url('${uri(background)}')"></div>` : '',
    panel: '<div class="panel"></div>',
    person: person ? `<img class="person" alt="" src="${uri(person)}">` : '',
    words: `<div class="words">${wordsHtml(lines, wordCase)}</div>`,
    logo: logo ? `<img class="logo" alt="" src="${uri(logo)}">` : '',
  };
  const body = template ? template.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => parts[k] ?? '') : `${parts.background}${parts.panel}${parts.person}${parts.words}${parts.logo}`;
  const q = (f, d) => `"${String(f || d).replace(/"/g, '')}",${d}`;
  const tokens = `:root{--ink:${colors.ink || '#16181D'};--paper:${colors.paper || '#F1F2F4'};--light:${colors.light || colors.paper || '#F7F8FA'};--accent:${colors.accent || '#F2C94C'};` +
    `--accent-soft:${colors.accent_soft || colors.accent || '#F7D774'};--card:${colors.card || colors.paper || '#F1F2F4'};--bar:${colors.bar || colors.accent || '#C8683C'};--radius:${Number(radius) || 0}px;` +
    `--font-display:${q(fonts.display, 'sans-serif')};--font-text:${q(fonts.sans || fonts.text, 'sans-serif')};--font-marker:${q(fonts.marker, 'cursive')}}`;
  return `<!doctype html><html><head><meta charset="utf-8">${fontLinks.map((l) => `<link rel="stylesheet" href="${esc(l)}">`).join('')}
<style>${fontFaces}</style><style>${tokens}</style><style>${BASE_CSS}</style><style>${css}</style></head>
<body><div class="thumb">${body}</div><script>${FIT_JS}</script></body></html>`;
}

export function mergeAlpha(rgb, alpha, out) {
  execFileSync(tool('ffmpeg'), ['-y', '-v', 'error', '-i', rgb, '-i', alpha, '-filter_complex', '[1:v]format=gray[a];[0:v][a]alphamerge,format=rgba', '-frames:v', '1', out], { stdio: ['ignore', 'ignore', 'pipe'] });
  return out;
}

export function styleSpec(look, name) {
  const s = thumbStyles(look)[name];
  if (!s || s.builtIn) throw new Error(`"${name}" is not a template thumbnail style of this brand (${Object.keys(thumbStyles(look)).filter((k) => !thumbStyles(look)[k].builtIn).join(', ') || 'none defined'})`);
  return {
    name,
    css: s.css ? fs.readFileSync(s.css, 'utf8') : '',
    template: s.template ? fs.readFileSync(s.template, 'utf8') : null,
    wordCase: s.case || 'upper',
    background: s.background || 'painted',
    calm: s.calm === true,
  };
}

export function thumbTokens(look) {
  const c = look.brand.colors || {};
  const t = look.thumbnails || {};
  const fonts = { display: t.fonts?.display || look.brand.fonts?.display || look.brand.fonts?.hook || 'Anton', sans: t.fonts?.sans || look.brand.fonts?.body || 'Figtree', marker: t.fonts?.marker || 'Permanent Marker' };
  return { colors: { ...c, bar: colorOf(look, t.bar, c.accent) }, fonts, radius: look.radius };
}

export async function renderThumb(spec, out, { browser = null } = {}) {
  const fams = [...new Set([spec.fonts?.display, spec.fonts?.sans].filter(Boolean))];
  const f = fontCss(fams, { embed: true });
  const html = thumbHtml({ ...spec, fontFaces: f.css, fontLinks: f.links });
  const { chromium } = await import('playwright');
  const own = !browser;
  const b = browser || await chromium.launch();
  try {
    const page = await b.newPage({ viewport: { width: THUMB_W, height: THUMB_H }, deviceScaleFactor: 1 });
    await page.setContent(html, { waitUntil: 'load' });
    await page.waitForFunction(() => window.THUMB_READY === true, null, { timeout: 30000 });
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    await page.screenshot({ path: out, type: /\.png$/i.test(out) ? 'png' : 'jpeg', ...(/\.png$/i.test(out) ? {} : { quality: 92 }) });
    await page.close();
  } finally { if (own) await b.close(); }
  return out;
}

async function main() {
  const argv = process.argv.slice(2);
  const USAGE = 'usage: template.mjs --client <slug> --style <name> --person <cutout.png> --words "LINE ONE|LINE *TWO*" --out <thumb.jpg> [--background <picture>] [--logo <png>]';
  if (wantsHelp(argv)) { console.log(USAGE); return; }
  const opt = (k) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : null; };
  const slug = clientSlug(argv);
  if (!slug || !opt('style') || !opt('words') || !opt('out')) { console.error(USAGE); process.exit(2); }
  const look = lookOf(await loadProject(slug));
  const s = styleSpec(look, opt('style'));
  const lines = opt('words').split('|').map((l) => l.trim().split(/\s+/).map((w) => (/^\*.*\*$/.test(w) ? [w.slice(1, -1), 'gold'] : [w, 'white'])));
  await renderThumb({ ...thumbTokens(look), ...s, lines, person: opt('person'), background: opt('background'), logo: opt('logo') }, opt('out'));
  console.log(opt('out'));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(`[template] ${e.message}`); process.exit(1); });
