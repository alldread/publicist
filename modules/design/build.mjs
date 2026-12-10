#!/usr/bin/env node
/**
 * build.mjs: turn a batch of designed posts (concepts.json) into the one page that gets checked and rendered.
 *
 *   build.mjs <batchDir> --client <slug> [--out index.html] [--no-embed-fonts] [--keep-mp4]
 *
 * Reads   <batchDir>/concepts.json   the pieces (see modules/design/rules/designed-posts.md and the example
 *                                     in modules/design/examples/concepts.json)
 *         the brand's colours, fonts, watermark and design: settings (brand.yaml)
 * Writes  <batchDir>/index.html      self contained: the looks, the fonts (when fetched with fonts.mjs), the
 *                                     pictures (as data), the reel engine. Videos are copied to <batchDir>/media/.
 *
 * Then:   node modules/design/lint.mjs <batchDir> --client <slug>       the method as a check
 *         node scripts/ig-render.mjs <batchDir>/index.html --client <slug>   the PNGs and the reel MP4s
 *
 * The page follows the contract of scripts/ig-render.mjs: one <section class="creative" data-id data-kind> per
 * piece, canvases of exactly 1080x1350, 1080x1080 or 1080x1920, and each reel registered as window.REELS[id].
 * A piece may bring its own canvas HTML (`html` on a unit) when no layout fits; the lint still checks it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { clientSlug, loadProject, tool, wantsHelp } from '../../lib/env.mjs';
import { designOf, fontRoles, LOOKS } from './brand.mjs';
import { brandFamilies, fontCss } from './fonts.mjs';
import { FORMATS, KIND_OF, linesWithPayoff, payoffInside } from './words.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => fs.readFileSync(path.join(HERE, p), 'utf8');
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const DEFAULT_EMPHASIS = { poster: 'bar', sheet: 'marker', quiet: 'color', brand: 'bar' };
export const DEFAULT_GROUND = { poster: 'dark', sheet: 'light', quiet: 'light', brand: 'dark' };
const LAYOUTS = ['cover', 'statement', 'list', 'band', 'quote', 'split'];
const MIME = { '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };

/** Load a batch: concepts.json is a list of pieces, or { pieces: [...] }. */
export function loadBatch(batchDir) {
  const file = path.join(batchDir, 'concepts.json');
  if (!fs.existsSync(file)) throw new Error(`no concepts.json in ${batchDir} (start from modules/design/examples/concepts.json)`);
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  return Array.isArray(d) ? d : d.pieces || [];
}

/** Structural problems that stop a build (the method checks live in lint.mjs). */
export function validate(pieces, d) {
  const out = [], seen = new Set();
  const allowed = new Set([...d.design.looks, ...(d.design.custom_look ? ['brand'] : [])]);
  for (const p of pieces) {
    const who = p.id || '(no id)';
    if (!/^[a-z0-9][a-z0-9-]*$/.test(String(p.id || ''))) out.push(`${who}: id must be lowercase letters, digits and dashes`);
    if (seen.has(p.id)) out.push(`${who}: the id is used twice`); seen.add(p.id);
    if (!FORMATS[p.format]) out.push(`${who}: format must be portrait, square, carousel or reel, not "${p.format}"`);
    if (p.look && !allowed.has(p.look)) out.push(`${who}: look "${p.look}" is not one of this brand's looks (${[...allowed].join(', ')})`);
    if (!Array.isArray(p.units) || !p.units.length) { out.push(`${who}: no units (one per slide, scene, or the one canvas of a still)`); continue; }
    if (p.format === 'carousel' && p.units.length < 2) out.push(`${who}: a carousel has at least two slides`);
    if ((p.format === 'portrait' || p.format === 'square') && p.units.length !== 1) out.push(`${who}: a still has exactly one unit`);
    p.units.forEach((u, i) => {
      const at = `${who} unit ${i + 1}`;
      if (u.html) return;
      if (!String(u.text || '').trim() && !u.graphic) out.push(`${at}: no text`);
      if (u.layout && !LAYOUTS.includes(u.layout)) out.push(`${at}: layout "${u.layout}" is not one of ${LAYOUTS.join(', ')}`);
      const onBand = u.band && String(u.payoff || '').trim() === String(u.band.figure || '').trim();
      if (u.payoff && !onBand && !payoffInside(u.payoff, u.text)) out.push(`${at}: the payoff "${u.payoff}" is not a whole phrase inside the text (or the band figure)`);
    });
  }
  return out;
}

function resolveFile(src, batchDir, brandDir) {
  if (/^(https?:|data:)/.test(src)) return src;
  for (const base of [batchDir, brandDir, process.cwd()].filter(Boolean)) {
    const p = path.resolve(base, String(src).replace(/^~(?=\/)/, process.env.HOME));
    if (fs.existsSync(p)) return p;
  }
  throw new Error(`picture not found: ${src} (looked in the batch folder and the brand folder)`);
}
function dataUri(file) {
  if (/^(https?:|data:)/.test(file)) return file;
  const mime = MIME[path.extname(file).toLowerCase()];
  if (!mime) throw new Error(`unsupported picture type: ${file} (use svg, png, jpg or webp)`);
  return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
}
/** A background video, copied next to the page. Playwright's own Chromium cannot decode H.264, so an .mp4 is
 *  turned into a VP9 .webm once (ffmpeg). Pass --keep-mp4 when you render with Chrome (ig-render --chrome). */
function videoFor(file, batchDir, keepMp4) {
  const media = path.join(batchDir, 'media'); fs.mkdirSync(media, { recursive: true });
  const base = path.basename(file, path.extname(file));
  if (keepMp4 || !/\.(mp4|mov)$/i.test(file)) { const out = path.join(media, path.basename(file)); if (path.resolve(file) !== out) fs.copyFileSync(file, out); return `media/${path.basename(file)}`; }
  const out = path.join(media, `${base}.webm`);
  if (!fs.existsSync(out)) execFileSync(tool('ffmpeg'), ['-y', '-loglevel', 'error', '-i', file, '-an', '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '30', '-row-mt', '1', '-deadline', 'good', out]);
  return `media/${base}.webm`;
}

// ---- the pieces of a canvas ----
function groups(lines) {
  const out = [];
  for (const l of lines) { const last = out[out.length - 1]; if (last && last.kind === l.kind && l.kind !== 'big') last.lines.push(l); else out.push({ kind: l.kind, lines: [l] }); }
  return out;
}
function textBlocks(lines) {
  return groups(lines).map((g) => {
    if (g.kind === 'big') return `<div class="big"><span class="ln">${g.lines[0].html}</span></div>`;
    if (g.kind === 'second') return `<div class="second">${g.lines.map((l) => `<span class="ln2">${l.html}</span>`).join('')}</div>`;
    if (g.kind === 'item') return `<ul class="items">${g.lines.map((l) => `<li>${l.html}</li>`).join('')}</ul>`;
    return `<h2 class="hook">${g.lines.map((l) => `<span class="ln">${l.html}</span>`).join('')}</h2>`;
  }).join('\n      ');
}
function pictureHtml(pic, ctx) {
  if (!pic || !pic.src) return '';
  const place = ['right', 'bottom', 'full'].includes(pic.place) ? pic.place : 'right';
  const uri = dataUri(resolveFile(pic.src, ctx.batchDir, ctx.brandDir));
  const face = pic.face ? ` data-face="${esc(pic.face.join(','))}"` : '';
  return `<img class="obj place-${place}" src="${uri}" alt="${esc(pic.alt || '')}" width="1" height="1"${face}>${place === 'full' ? '<div class="shade"></div>' : ''}`;
}
function stillCanvas(p, u, ctx) {
  const [w, h] = FORMATS[p.format];
  const look = p.look || ctx.d.design.looks[0];
  const ground = u.ground || p.ground || DEFAULT_GROUND[look] || 'dark';
  const em = p.emphasis || ctx.d.design.emphasis || DEFAULT_EMPHASIS[look] || 'bar';
  const fmt = p.format === 'square' ? 'f-square' : 'f-portrait';
  const mark = ctx.d.watermark ? `\n    <div class="watermark">${esc(ctx.d.watermark)}</div>` : '';
  const cls = (extra = '') => `canvas look-${look} g-${ground} em-${em} ${fmt}${extra}`;
  if (u.html) return `  <div class="${cls()}" style="--w:${w}px;--h:${h}px">\n    ${u.html}${mark}\n  </div>`;
  const lines = linesWithPayoff(u.text, u.payoff);
  const isSplit = u.layout === 'split' || lines.some((l) => l.half === 1);
  const pic = pictureHtml(u.picture, ctx);
  const picCls = u.picture && u.picture.src ? ` has-pic-${['right', 'bottom', 'full'].includes(u.picture.place) ? u.picture.place : 'right'}` : '';
  const kicker = u.kicker ? `<div class="kicker">${esc(u.kicker)}</div>\n      ` : '';
  const band = u.band ? `\n      <div class="band"><div class="label">${esc(u.band.label || '')}</div><div class="fig">${esc(u.band.figure || '')}</div></div>` : '';
  if (isSplit) {
    const top = lines.filter((l) => l.half === 0), bot = lines.filter((l) => l.half === 1);
    return `  <div class="${cls(picCls)} lay-split" style="--w:${w}px;--h:${h}px;--horizon:${u.horizon || '52%'}">
    <div class="half top">${kicker}${textBlocks(top)}</div>
    <div class="half bottom">${textBlocks(bot)}</div>
    ${pic}${mark}
  </div>`;
  }
  const layout = u.layout || (u.band ? 'band' : lines.some((l) => l.kind === 'item') ? 'list' : 'cover');
  return `  <div class="${cls(picCls)}" style="--w:${w}px;--h:${h}px">
    ${pic}
    <div class="stack lay-${layout}">
      ${kicker}${textBlocks(lines)}${band}
    </div>${mark}
  </div>`;
}

// ---- reels ----
const chartPath = (pts, W = 858, H = 440) => {
  const max = Math.max(...pts), min = Math.min(...pts), span = max - min || 1;
  const xy = pts.map((v, i) => [Math.round((i / (pts.length - 1)) * W), Math.round(H - 20 - ((v - min) / span) * (H - 60))]);
  let len = 0; for (let i = 1; i < xy.length; i++) len += Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]);
  return { d: 'M' + xy.map((p) => p.join(' ')).join(' L'), len: Math.ceil(len) + 10, end: xy[xy.length - 1] };
};
export function graphicHtml(g, ctx) {
  const lab = g.label ? `<div class="glabel">${esc(g.label)}</div>` : '';
  switch (g.kind) {
    case 'count': return `<div class="g g-count">${lab}<div class="gnum"><span data-from="${esc(g.from ?? 0)}" data-count="${esc(g.to)}" data-dur="${Number(g.dur) || 1300}">${esc(g.to)}</span></div></div>`;
    case 'bar': return `<div class="g g-bar"><div class="track" style="--goal:${Number(g.goal ?? 100)}%"><div class="fill" style="--to:${Number(g.to)}%"></div><div class="goal"></div></div>${lab}</div>`;
    case 'rows': return `<div class="g g-rows">${(g.rows || []).map((r, i) => `<div class="${r.hit ? 'hit' : ''}" style="--d:${(0.1 + i * 0.45).toFixed(2)}s"><span>${esc(r.label)}</span><b>${esc(r.value)}</b></div>`).join('')}</div>${lab}`;
    case 'chart': { const c = chartPath(g.points || [1, 2]); return `<div class="g g-chart"><svg viewBox="0 0 858 440" style="--len:${c.len}"><path class="line" d="${c.d}"/><circle cx="${c.end[0]}" cy="${c.end[1]}" r="18"/></svg>${lab}</div>`; }
    case 'versus': return `<div class="g g-versus"><div class="${g.pick === 'left' ? 'pick' : ''}" style="--d:.1s">${esc(g.left)}</div><div class="${g.pick === 'right' ? 'pick' : ''}" style="--d:.5s">${esc(g.right)}</div>${g.middle ? `<div class="mid" style="--d:.9s">${esc(g.middle)}</div>` : ''}</div>`;
    case 'stack': return `<div class="g g-stack">${(g.items || []).map((it, i) => `<div style="--d:${(i * 0.5).toFixed(2)}s">${esc(it)}${g.stamp ? `<u>${esc(g.stamp)}</u>` : ''}</div>`).join('')}</div>`;
    case 'pic': return `<div class="g g-pic"><img alt="" src="${dataUri(resolveFile(g.src, ctx.batchDir, ctx.brandDir))}"></div>`;
    default: throw new Error(`unknown graphic kind "${g.kind}" (count, bar, rows, chart, versus, stack, pic)`);
  }
}
/** The least a graphic may hold on screen: its own motion plus about 400 ms to read the end state. */
export function graphicMinMs(g) {
  const n = (a) => (Array.isArray(a) ? a.length : 0);
  switch (g.kind) {
    case 'count': return (Number(g.dur) || 1300) + 150 + 400;
    case 'bar': return 200 + 1600 + 400;
    case 'rows': return 100 + Math.max(0, n(g.rows) - 1) * 450 + 500 + 400;
    case 'chart': return 2600 + 400;
    case 'versus': return (g.middle ? 1400 : 1000) + 400;
    case 'stack': return Math.max(0, n(g.items) - 1) * 500 + 900 + 400;
    default: return 1600;
  }
}
const REEL_CLASS = { big: 'xl', head: 'l', second: 'm', item: 'm' };
export function reelSpec(p, ctx) {
  const scenes = p.units.map((u) => {
    const blocks = u.html ? [{ c: '', h: u.html }] : linesWithPayoff(u.text, u.payoff).map((l) => ({ c: REEL_CLASS[l.kind], h: l.html }));
    if (u.graphic) { const g = { c: 'gblk', h: graphicHtml(u.graphic, ctx), t: Math.max(Number(u.graphic.t) || 0, graphicMinMs(u.graphic)), now: !!u.graphic.now }; if (u.graphic.first) blocks.unshift(g); else blocks.push(g); }
    let bg = null;
    if (u.bg) { const f = resolveFile(u.bg, ctx.batchDir, ctx.brandDir); bg = /\.(mp4|mov|webm)$/i.test(f) ? videoFor(f, ctx.batchDir, ctx.keepMp4) : dataUri(f); }
    return { blocks, bg, hold: u.hold || 0 };
  });
  return { id: p.id, scenes, shade: scenes.some((s) => s.bg), wordMs: ctx.d.design.reels.word_ms, hookWordMs: ctx.d.design.reels.hook_word_ms };
}
function reelCanvas(p, ctx) {
  const look = p.look || ctx.d.design.looks[0];
  const ground = p.ground || DEFAULT_GROUND[look] || 'dark';
  const mark = ctx.d.watermark && ctx.d.design.watermark_on_reels ? `<div class="watermark">${esc(ctx.d.watermark)}</div>` : '';
  return `  <div class="canvas f-reel look-${look} g-${ground} em-color" style="--w:1080px;--h:1920px">${mark}</div>`;
}

/** The whole page as a string. */
export function buildPage(pieces, ctx) {
  const d = ctx.d, roles = fontRoles(d.fonts);
  const fams = brandFamilies(d);
  const fonts = fontCss(fams, { embed: ctx.embedFonts !== false });
  const looksUsed = [...new Set(pieces.map((p) => p.look || d.design.looks[0]))];
  let css = read('looks/core.css') + '\n' + looksUsed.filter((l) => LOOKS.includes(l)).map((l) => read(`looks/${l}.css`)).join('\n');
  if (pieces.some((p) => p.format === 'reel')) css += '\n' + read('reels/reels.css');
  if (looksUsed.includes('brand') && d.design.custom_look) css += '\n' + fs.readFileSync(path.resolve(d.dir || '.', d.design.custom_look), 'utf8');
  const q = (f) => `"${f}"`;
  const tokens = `:root{--ink:${d.colors.ink};--paper:${d.colors.paper};--light:${d.colors.light || d.colors.paper};--accent:${d.colors.accent};--accent-soft:${d.colors.accent_soft || d.colors.accent};` +
    `--font-display:${q(roles.display)},system-ui,sans-serif;--font-label:${q(roles.label)},system-ui,sans-serif;--font-text:${q(roles.text)},system-ui,sans-serif}`;
  const sections = [], reels = [];
  for (const p of pieces) {
    const kind = KIND_OF[p.format];
    const label = esc(p.label || p.aha || '');
    if (kind === 'reel') {
      reels.push(reelSpec(p, ctx));
      sections.push(`<section class="creative" data-id="${esc(p.id)}" data-kind="reel" data-label="${label}">\n${reelCanvas(p, ctx)}\n</section>`);
    } else {
      sections.push(`<section class="creative" data-id="${esc(p.id)}" data-kind="${kind}" data-label="${label}">\n${p.units.map((u) => stillCanvas(p, u, ctx)).join('\n')}\n</section>`);
    }
  }
  const f = d.design.floors;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(d.name || 'Designed posts')}: batch page</title>
<!-- Built by modules/design/build.mjs from concepts.json. Change the words in concepts.json and build again;
     hand edits here are lost on the next build. Check: lint.mjs. Render: scripts/ig-render.mjs. -->
${fonts.links.map((l) => `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n<link rel="stylesheet" href="${esc(l)}">`).join('\n')}
<style data-fonts>
${fonts.css}
</style>
<style data-chrome>
/* the page around the canvases (a contact sheet at native size); not part of any post */
html{background:#1b1b1b}
body{display:flex;flex-direction:column;align-items:flex-start;gap:72px;padding:64px 48px;margin:0;font-family:system-ui,sans-serif}
.creative{position:relative;display:flex;flex-direction:row;gap:24px;align-items:flex-start}
.creative::before{content:attr(data-kind) "  " attr(data-id) "  " attr(data-label);position:absolute;transform:translateY(-36px);color:#bbb;font:500 20px/1 system-ui,sans-serif;white-space:nowrap}
.canvas{position:relative;flex:none;overflow:hidden;width:var(--w);height:var(--h)}
</style>
<style data-tokens>
${tokens}
</style>
<style data-looks>
${css}
</style>
</head>
<body data-floor-text="${f.text}" data-floor-body="${f.body}" data-floor-reel="${f.reel_text}">
${sections.join('\n\n')}
<script data-kit>
${read('looks/fit.js')}
</script>
${reels.length ? `<script data-kit>\n${read('reels/engine.js')}\n</script>` : ''}
<script data-kit>
// size the type once the fonts are in, then mount every reel; ig-render.mjs waits for window.SM_READY
window.SM_READY = document.fonts.ready.then(() => {
  window.SM_FIT(document);
  const specs = ${JSON.stringify(reels)};
  window.__SM_REELS = specs.map((r) => window.SM_REEL.mount(document.querySelector('.creative[data-id="' + r.id + '"] .canvas'), r));
});
</script>
</body>
</html>
`;
}

async function main() {
  const argv = process.argv.slice(2);
  const USAGE = 'usage: build.mjs <batchDir> --client <slug> [--out index.html] [--no-embed-fonts] [--keep-mp4]';
  if (wantsHelp(argv)) { console.log(USAGE); return; }
  const batchDir = argv.find((a, i) => !a.startsWith('--') && !['--client', '--out'].includes(argv[i - 1]));
  if (!batchDir || !fs.existsSync(batchDir)) { console.error(USAGE); process.exit(2); }
  const slug = clientSlug(argv);
  if (!slug) { console.error('error: pass --client <slug> (the look comes from the brand file)'); process.exit(2); }
  const project = await loadProject(slug);
  const d = designOf(project);
  const pieces = loadBatch(path.resolve(batchDir));
  const problems = validate(pieces, d);
  if (problems.length) { console.error(`BUILD STOPPED (${problems.length}):\n` + problems.map((p) => `  - ${p}`).join('\n')); process.exit(1); }
  const ctx = { d, batchDir: path.resolve(batchDir), brandDir: project.dir, embedFonts: !argv.includes('--no-embed-fonts'), keepMp4: argv.includes('--keep-mp4') };
  const html = buildPage(pieces, ctx);
  const i = argv.indexOf('--out');
  const out = path.resolve(batchDir, i >= 0 ? argv[i + 1] : 'index.html');
  fs.writeFileSync(out, html);
  const fonts = fontCss(brandFamilies(d), { embed: false });
  console.log(`built ${pieces.length} piece(s) -> ${out}`);
  if (fonts.remote.length) console.log(`note: ${fonts.remote.join(', ')} load from Google Fonts by URL (needs the internet while rendering). To render offline: node modules/design/fonts.mjs fetch --client ${slug}`);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(`[build] ${e.message}`); process.exit(1); });
