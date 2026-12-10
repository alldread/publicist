/**
 * page.mjs: the one standalone HTML page shell the radar, the podcast radar, the ideas bank and
 * the scripts shelf all render into. No server, no build step: one file you open in a browser
 * (or attach to a message). It takes the brand's own colors and fonts from brand.yaml
 * (brand.colors.ink / paper / accent, brand.fonts.hook / body) and follows the reader's light
 * or dark setting.
 *
 *   import { brandTheme, renderPage, esc, pill, card } from '../research/lib/page.mjs';
 *   const html = renderPage({ theme: brandTheme(project), title, kicker, intro, updated, sections });
 *
 * sections: [{ id, title, note, html, count, wide }]. wide: true gives long reading cards a wider column. Each section's html is usually a run of card(...) calls.
 */
import { projectGet } from '../../../lib/env.mjs';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const HEX = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;
const FONT = /^[A-Za-z0-9 ]{2,40}$/;

export function brandTheme(project) {
  const color = (k, def) => { const v = projectGet(project, `brand.colors.${k}`); return HEX.test(String(v || '')) ? v : def; };
  const font = (k, def) => { const v = projectGet(project, `brand.fonts.${k}`); return FONT.test(String(v || '')) ? v : def; };
  return {
    name: projectGet(project, 'name', ''),
    brand: projectGet(project, 'brand_name', ''),
    ink: color('ink', '#16191D'),
    paper: color('paper', '#F7F6F2'),
    accent: color('accent', '#2F5BD3'),
    display: font('hook', 'Fraunces'),
    body: font('body', 'Inter'),
  };
}

function fontsUrl(t) {
  const fam = (f, spec) => `family=${encodeURIComponent(f).replace(/%20/g, '+')}:${spec}`;
  const parts = [fam(t.display, 'wght@500;650')];
  if (t.body !== t.display) parts.push(fam(t.body, 'wght@400;600'));
  return `https://fonts.googleapis.com/css2?${parts.join('&')}&display=swap`;
}

export function pill(text, tone = 'plain') {
  return `<span class="pill" data-tone="${esc(tone)}">${esc(text)}</span>`;
}

/** A card: title, an optional line of pills, an optional body (already HTML), optional footer HTML. */
export function card({ title, href, pills = [], meta = '', body = '', footer = '', tone = '' }) {
  const head = href ? `<a href="${esc(href)}" rel="noopener">${esc(title)}</a>` : esc(title);
  return `<article class="card"${tone ? ` data-tone="${esc(tone)}"` : ''}>
<header>${pills.length ? `<p class="pills">${pills.join(' ')}</p>` : ''}<h3>${head}</h3>${meta ? `<p class="meta">${esc(meta).replace(/(\d{4})-(\d{2})-(\d{2})/g, '$1\u2011$2\u2011$3')}</p>` : ''}</header>
${body ? `<div class="body">${body}</div>` : ''}
${footer ? `<footer>${footer}</footer>` : ''}
</article>`;
}

/** A copy button for a take or a hook: the text rides in a data attribute. */
export function copyButton(text, label = 'Copy') {
  return `<button type="button" class="copy" data-copy="${esc(text)}">${esc(label)}</button>`;
}

export function renderPage({ theme, title, kicker = '', intro = '', updated = '', sections = [], empty = 'Nothing here yet. The next run fills this page.' }) {
  const t = theme || brandTheme(null);
  const nav = sections.length > 1
    ? `<nav aria-label="Sections"><ul>${sections.map((s) => `<li><a href="#${esc(s.id)}">${esc(s.title)}<span class="count">${s.count ?? ''}</span></a></li>`).join('')}</ul></nav>`
    : '';
  const body = sections.length
    ? sections.map((s) => `<section id="${esc(s.id)}" aria-labelledby="${esc(s.id)}-h">
<h2 id="${esc(s.id)}-h">${esc(s.title)}</h2>${s.note ? `<p class="note">${esc(s.note)}</p>` : ''}
<div class="grid"${s.wide ? ' data-wide' : ''}>${s.html || `<p class="empty">${esc(s.empty || empty)}</p>`}</div>
</section>`).join('\n')
    : `<p class="empty">${esc(empty)}</p>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${fontsUrl(t)}">
<style>
:root {
  color-scheme: light dark;
  --ink: ${t.ink}; --paper: ${t.paper}; --accent: ${t.accent};
  --bg: light-dark(var(--paper), var(--ink));
  --fg: light-dark(var(--ink), var(--paper));
  --sheet: light-dark(#fff, color-mix(in oklab, var(--ink), white 7%));
  --muted: color-mix(in oklab, var(--fg), var(--bg) 38%);
  --line: color-mix(in oklab, var(--fg), var(--bg) 84%);
  --tint: color-mix(in oklab, var(--accent), var(--sheet) 86%);
  --display: "${t.display}", Georgia, serif;
  --body: "${t.body}", system-ui, sans-serif;
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 400 1.0625rem/1.55 var(--body); }
.wrap { max-width: 72rem; margin-inline: auto; padding: clamp(1.25rem, 4vw, 3rem) clamp(1rem, 4vw, 2.5rem) 4rem; }
.top { display: grid; gap: .5rem; padding-block-end: 1.5rem; border-block-end: 1px solid var(--line); }
.kicker { margin: 0; color: var(--muted); font-size: .9375rem; font-weight: 600; letter-spacing: .02em; }
h1 { margin: 0; font: 650 clamp(2rem, 5.5vw, 3.25rem)/1.05 var(--display); letter-spacing: -.015em; text-wrap: balance; }
.intro { margin: .25rem 0 0; max-width: 62ch; color: var(--muted); text-wrap: pretty; }
.updated { margin: 0; font-size: .9375rem; color: var(--muted); font-variant-numeric: tabular-nums; }
nav ul { list-style: none; display: flex; flex-wrap: wrap; gap: .5rem; margin: 1.25rem 0 0; padding: 0; }
nav a { display: inline-flex; align-items: center; gap: .5rem; min-height: 2.75rem; padding: .5rem .9rem; border: 1px solid var(--line); border-radius: .5rem; color: inherit; text-decoration: none; font-weight: 600; font-size: .9375rem; }
nav a:hover { border-color: var(--accent); }
nav a:focus-visible, button:focus-visible, .card a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.count { color: var(--muted); font-variant-numeric: tabular-nums; }
section { margin-block-start: 2.5rem; scroll-margin-top: 1rem; }
h2 { margin: 0 0 .25rem; font: 650 1.5rem/1.2 var(--display); }
.note { margin: 0 0 1rem; color: var(--muted); max-width: 62ch; }
.grid { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fill, minmax(min(100%, var(--col, 21rem)), 1fr)); align-items: start; }
.grid[data-wide] { --col: 30rem; }
.card { container-type: inline-size; display: grid; gap: .75rem; padding: 1.25rem; background: var(--sheet); border: 1px solid var(--line); border-radius: .75rem; }
.card[data-tone="lead"] { border-color: var(--accent); box-shadow: inset 4px 0 0 var(--accent); }
.card[data-tone="quiet"] { opacity: .78; }
.card header { display: grid; gap: .375rem; }
.card h3 { margin: 0; font: 650 1.1875rem/1.3 var(--display); text-wrap: balance; }
.card h3 a { color: inherit; text-decoration-color: color-mix(in oklab, var(--fg), transparent 70%); text-underline-offset: .2em; }
.card h3 a:hover { text-decoration-color: var(--accent); }
.meta { margin: 0; color: var(--muted); font-size: .9375rem; font-variant-numeric: tabular-nums; }
.pills { margin: 0; display: flex; flex-wrap: wrap; gap: .375rem; }
.pill { display: inline-block; padding: .125rem .5rem; border-radius: 999px; font-size: .875rem; font-weight: 600; border: 1px solid var(--line); color: var(--muted); }
.pill[data-tone="hot"] { background: var(--tint); border-color: var(--accent); color: var(--fg); }
.pill[data-tone="new"] { background: var(--tint); border-color: transparent; color: var(--fg); }
.pill[data-tone="warn"] { border-color: currentColor; color: var(--fg); }
.body { display: grid; gap: .625rem; }
.body p, .body ul, .body ol, .body dl { margin: 0; }
.body ul, .body ol { padding-inline-start: 1.15rem; }
.body li + li { margin-block-start: .25rem; }
.body dt { font-weight: 600; font-size: .9375rem; }
.body dd { margin: 0 0 .375rem; }
.body .lead { font-size: 1.0625rem; }
.body .quiet { color: var(--muted); font-size: .9375rem; }
blockquote { margin: 0; padding: .5rem .875rem; border-inline-start: 3px solid var(--accent); background: var(--tint); border-radius: 0 .5rem .5rem 0; }
details { border-block-start: 1px solid var(--line); padding-block-start: .5rem; }
summary { cursor: pointer; min-height: 2.75rem; display: flex; align-items: center; gap: .5rem; font-weight: 600; font-size: .9375rem; list-style: none; }
summary::-webkit-details-marker { display: none; }
summary::before { content: ""; flex: none; width: .45rem; height: .45rem; border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(-45deg); transition: transform .15s ease-out; }
details[open] > summary::before { transform: rotate(45deg); }
details > :not(summary) + * { margin-block-start: .5rem; }
details ol { margin: 0; padding-inline-start: 1.25rem; }
@media (prefers-reduced-motion: reduce) { summary::before { transition: none; } }
.card footer { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
.card footer a { color: inherit; font-weight: 600; font-size: .9375rem; text-underline-offset: .2em; min-height: 2.75rem; display: inline-flex; align-items: center; }
button.copy { justify-self: start; min-height: 2.75rem; padding: .5rem .875rem; border-radius: .5rem; border: 1px solid var(--line); background: transparent; color: inherit; font: 600 .9375rem var(--body); cursor: pointer; }
button.copy:hover { border-color: var(--accent); }
button.copy[data-done] { background: var(--tint); }
.empty { margin: 0; padding: 2rem 1.25rem; border: 1px dashed var(--line); border-radius: .75rem; color: var(--muted); text-align: center; grid-column: 1 / -1; }
@container (min-width: 34rem) { .card .body.two { grid-template-columns: 1fr 1fr; column-gap: 1.25rem; } }
@media (prefers-reduced-motion: no-preference) { html { scroll-behavior: smooth; } }
@media print { nav, button.copy { display: none; } .card { break-inside: avoid; } }
</style>
</head>
<body>
<main class="wrap">
<header class="top">
${kicker ? `<p class="kicker">${esc(kicker)}</p>` : ''}
<h1>${esc(title)}</h1>
${intro ? `<p class="intro">${esc(intro)}</p>` : ''}
${updated ? `<p class="updated">${esc(updated)}</p>` : ''}
${nav}
</header>
${body}
</main>
<script>
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button.copy'); if (!b) return;
  try { await navigator.clipboard.writeText(b.dataset.copy); const was = b.textContent; b.textContent = 'Copied'; b.dataset.done = ''; setTimeout(() => { b.textContent = was; delete b.dataset.done; }, 1600); }
  catch { b.textContent = 'Select and copy by hand'; }
});
</script>
</body>
</html>
`;
}
