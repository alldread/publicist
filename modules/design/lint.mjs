#!/usr/bin/env node
/**
 * lint.mjs: the checks a designed batch passes before anyone is asked to approve it.
 *
 *   node lint.mjs <batchDir> --client <slug> [--no-browser] [--no-cold-read] [--json]
 *
 * Three passes, every rule a brand setting (brand.yaml `design:`), never one person's taste:
 *   1. The words (concepts.json): line and word ceilings, banned line openers, a verb in every
 *      sentence, one payoff per canvas and inside the text, no lone word after the payoff, the
 *      punctuation settings, the brand's banned phrases, a visual on every cover and reel scene.
 *   2. The page (index.html, as built by build.mjs or edited by hand): every colour is a brand token,
 *      no banned hue family, no gradient unless the brand allows it, only the brand's fonts, pictures
 *      with a size and never lazy, no looping backgrounds, no endless or bouncy motion, no blend modes.
 *   3. In a headless browser: the fonts really loaded, every letter keeps `design.clearance` px from
 *      any picture, each reel scene has a visual, the reel runs `design.reels.seconds` long.
 * Plus the cold read: cold-read.json must match the words (a hash) and pass every piece.
 *
 * Exit 0 when clean (warnings allowed), 1 with the list of problems. Ported from a house lint; the
 * taste parts (colours, the watermark, the dashes) became settings with defaults.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadProject, clientSlug, wantsHelp } from '../../lib/env.mjs';
import { designOf, hexToRgb, bannedHue, contrast } from './brand.mjs';
import { parseLines, payoffInside, linesWithPayoff, normalizeWords, wordsHash, unitWords } from './words.mjs';
import { loadBatch } from './build.mjs';

// ---- 1. the words ----
const VERBS = new Set(`is are was were be been being am has have had having do does did done can could will would shall should may might must
get gets got give gives gave go goes went gone come comes came make makes made take takes took keep keeps kept hold holds held pay pays paid
cost costs price prices priced count counts counted find finds found look looks looked ask asks asked buy buys bought sell sells sold run runs ran
own owns owned build builds built need needs needed want wants wanted know knows knew think thinks thought say says said tell tells told see sees
saw watch watches read reads write writes wrote put puts call calls called open opens opened close closes closed lose loses lost win wins won earn
earns earned spend spends spent leave leaves left stay stays stayed follow follows followed walk walks walked work works worked land lands landed
trade trades traded offer offers offered sign signs signed grow grows grew lower lowers lowered raise raises raised drop drops fall falls fell rise
rises rose add adds added cut cuts stop stops stopped start starts started wait waits waited show shows showed mean means meant turn turns turned
move moves moved belong belongs hit hits skip skips let lets send sends sent bring brings brought set sets become becomes became fill fills filled
discount discounts discounted plant plants planted water waters sow sows sowed pick picks picked feed feeds fed end ends happen happens learn learns
learned teach teaches taught try tries tried use uses used fix fixes fixed check checks checked compare compares manage manages hire hires hired
decide decides decided prove proves proved help helps helped carry carries carried name names named play plays played reach reaches reached rent
rents pass passes passed miss misses missed save saves saved answer answers answered talk talks talked sit sits sat stand stands stood eat eats
ate sleep sleeps slept plan plans planned trust trusts expect expects expected remember remembers forget forgets change changes changed owe owes
owed deliver delivers delivered ship ships shipped beat beats double doubles doubled halve halves halved order orders ordered book books booked`.split(/\s+/));
const ED_NOUNS = new Set(['bed', 'red', 'speed', 'seed', 'deed', 'shed', 'sled', 'need', 'weed', 'reed', 'creed', 'greed', 'hundred', 'flowerbed']);

/** A verb heuristic over one sentence: a listed verb or a form of one, a past tense in "ed", or a contraction. */
export function hasVerb(sentence) {
  const toks = String(sentence).toLowerCase().replace(/[’']/g, '’').match(/[a-z’]+/g) || [];
  for (const t of toks) {
    if (VERBS.has(t)) return true;
    if (/’(t|s|d|ve|ll|re|m)$/.test(t)) return true;
    if (t.endsWith('s') && (VERBS.has(t.slice(0, -1)) || VERBS.has(t.slice(0, -2)) || VERBS.has(t.slice(0, -3) + 'y'))) return true;
    if (t.length >= 5 && t.endsWith('ed') && !ED_NOUNS.has(t)) return true;
    if (t.length >= 6 && t.endsWith('ing')) return true;
  }
  return false;
}
/** Sentences in a run of text: split on . ! ? (a number like 2.5 is not a stop). */
export const sentences = (text) => String(text).split(/(?<=[.!?])\s+(?=[^a-z0-9])/).map((s) => s.trim()).filter(Boolean);
const wordCount = (s) => normalizeWords(s).split(' ').filter((w) => /[A-Za-z0-9]/.test(w)).length;
const firstWord = (s) => (String(s).trim().match(/^[“"‘']?([A-Za-z’']+)/) || [])[1] || '';
const isFigure = (s) => wordCount(s) <= 2 && /\d/.test(s);

/** Blocks of a unit: consecutive headline lines are one block, the second voice another, each list item its own. */
function blocksOf(lines) {
  const out = [];
  for (const l of lines) {
    const group = l.kind === 'big' ? 'head' : l.kind;
    const last = out[out.length - 1];
    if (group !== 'item' && last && last.group === group && last.half === l.half) last.lines.push(l);
    else out.push({ group, half: l.half, lines: [l] });
  }
  return out;
}
const nounsOf = (s) => normalizeWords(s).toLowerCase().split(/\s+/).map((w) => w.replace(/[^a-z]/g, '')).filter((w) => w.length > 3);

/** The words pass. Returns { errors: [], warnings: [] } of plain sentences. */
export function lintWords(pieces, d) {
  const errors = [], warnings = [];
  const W = d.design.words, P = d.design.punctuation, V = d.design.visual_required;
  const banned = (d.banned || []).map((b) => String(b).toLowerCase()).filter(Boolean);
  for (const p of pieces) {
    if (!String(p.aha || '').trim()) errors.push(`${p.id}: no "aha" (write the one thing a stranger should get, before the words on the image)`);
    (p.units || []).forEach((u, i) => {
      const where = `${p.id} ${p.format === 'reel' ? 'scene' : p.format === 'carousel' ? 'slide' : 'canvas'} ${i + 1}`;
      const lines = parseLines(u.text);
      const all = unitWords(u);
      for (const b of blocksOf(lines)) {
        const words = b.lines.reduce((n, l) => n + wordCount(l.text), 0);
        if (b.lines.length > W.max_lines || words > W.max_words) errors.push(`${where}: a block runs ${b.lines.length} lines and ${words} words (“${b.lines.map((l) => l.text).join(' / ').slice(0, 70)}”); the ceiling is ${W.max_lines} lines and ${W.max_words} words`);
      }
      for (const l of lines) {
        const fw = firstWord(l.text);
        if (W.banned_openers.includes(fw)) errors.push(`${where}: a line opens with “${fw}” (“${l.text.slice(0, 60)}”); ${W.banned_openers.join(' / ')} never open a line`);
      }
      // a verb in every sentence: headline and second voice (figures, list items and labels are exempt)
      for (const b of blocksOf(lines).filter((x) => x.group !== 'item')) {
        const prose = b.lines.map((l) => l.text).join(' ');
        for (const s of sentences(prose)) if (!isFigure(s) && wordCount(s) > 1 && !hasVerb(s)) errors.push(`${where}: “${s.slice(0, 70)}” has no verb; every sentence on a creative is complete`);
      }
      // the payoff
      if (u.payoff != null && u.payoff !== '') {
        const inBand = u.band && normalizeWords(u.band.figure) === normalizeWords(u.payoff);
        if (!inBand && !payoffInside(u.payoff, u.text)) errors.push(`${where}: payoff “${u.payoff}” is not a whole phrase inside the text`);
        if (!inBand) {
          const ls = linesWithPayoff(u.text, u.payoff);
          const lastPay = ls.map((l, k) => (l.pay ? k : -1)).filter((k) => k >= 0).pop();
          if (lastPay != null) {
            const after = ls[lastPay].html.split('</span>')[1] || '';
            const rest = normalizeWords(after.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' '));
            if (rest && wordCount(rest) === 1) errors.push(`${where}: a lone word “${rest}” after the payoff on its line (end the line with the payoff, or carry more words)`);
          }
        }
      } else if (p.format !== 'reel' && i === 0) warnings.push(`${where}: no payoff on the cover (the accent has nothing to mark)`);
      // punctuation, as the brand set it
      if (!P.long_dash && /[—–]/.test(all)) errors.push(`${where}: a long dash in “${all.slice(0, 60)}” (brand setting punctuation.long_dash is false)`);
      if (!P.hyphen_between_letters && /[A-Za-z]-[A-Za-z]/.test(all)) errors.push(`${where}: a hyphen between letters in “${all.slice(0, 60)}”`);
      if (P.straight_quotes !== 'off' && /[A-Za-z]'|'[A-Za-z]|"/.test(all)) (P.straight_quotes === 'fail' ? errors : warnings).push(`${where}: straight quotes in “${all.slice(0, 60)}” (use ’ “ ”)`);
      for (const b of banned) if (all.toLowerCase().includes(b)) errors.push(`${where}: banned phrase “${b}”`);
      // a visual: a picture, a number panel, a list, a graphic or a background
      const visual = !!(u.picture || u.band || u.graphic || u.bg || u.html || lines.some((l) => l.kind === 'item' || (l.kind === 'big' && isFigure(l.text))) || u.layout === 'split');
      const needs = V === 'all' || (V === 'covers' && (p.format === 'reel' || i === 0));
      if (needs && !visual) errors.push(`${where}: no visual (add a picture, a number band, a list or a graphic; brand setting design.visual_required is "${V}")`);
      if (u.band && u.band.label) {
        const head = nounsOf(lines.map((l) => l.text).join(' '));
        if (!nounsOf(u.band.label).some((n) => head.some((h) => h.replace(/s$/, '') === n.replace(/s$/, '')))) warnings.push(`${where}: the band label “${u.band.label}” shares no word with the text above it (does a stranger know what the number counts?)`);
      }
    });
  }
  return { errors, warnings };
}

/** The cold read: cold-read.json beside concepts.json, tied to the words by their hash, every piece passed. */
export function lintColdRead(pieces, batchDir) {
  const errors = [], file = join(batchDir, 'cold-read.json');
  if (!existsSync(file)) return { errors: [`cold-read.json is missing (node cold-read.mjs ${batchDir} prompt, hand the prompt to a fresh reader, then judge)`], warnings: [] };
  let j; try { j = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { return { errors: [`cold-read.json is not valid JSON: ${e.message}`], warnings: [] }; }
  if (j.hash !== wordsHash(pieces)) errors.push('cold-read.json does not match the words in concepts.json (they changed after the read); run the cold read again');
  for (const p of pieces) {
    const r = (j.pieces || []).find((x) => x.id === p.id);
    if (!r) errors.push(`${p.id}: no entry in cold-read.json`);
    else if (r.pass !== true) errors.push(`${p.id}: the cold reader did not pass it${r.flags && r.flags.length ? ` (${r.flags.join('; ')})` : ''}`);
  }
  return { errors, warnings: [] };
}

// ---- 2. the page ----
const NAMED = new Set('red green blue yellow orange purple pink brown gray grey black white gold silver navy teal maroon olive lime aqua fuchsia cyan magenta beige tan coral salmon crimson indigo violet'.split(' '));
const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'system-ui', 'ui-sans-serif', 'ui-serif', 'cursive', 'fantasy', 'inherit', 'initial', 'unset']);

/** The brand's allowed colours as lower case six digit hex. */
export function tokenSet(d) {
  const c = d.colors, out = new Set();
  for (const [k, v] of Object.entries(c)) if (k !== 'never' && typeof v === 'string' && hexToRgb(v)) out.add('#' + hexToRgb(v).map((n) => n.toString(16).padStart(2, '0')).join(''));
  for (const v of d.design.extra_colors || []) if (hexToRgb(v)) out.add('#' + hexToRgb(v).map((n) => n.toString(16).padStart(2, '0')).join(''));
  return out;
}
const hex6 = (h) => { const r = hexToRgb(h); return r ? '#' + r.map((n) => n.toString(16).padStart(2, '0')).join('') : null; };

/** Static checks over the built page. Pictures and drawn art inside <img> are exempt (they are pictures). */
export function lintPage(html, d) {
  const errors = [], warnings = [];
  const tokens = tokenSet(d);
  const fam = [d.fonts.hook, d.fonts.caption, d.fonts.body, d.fonts.display, d.fonts.label, d.fonts.text].filter(Boolean).map((f) => f.toLowerCase());
  // the styles that carry the look: every <style> except the fonts and the review page chrome, plus inline style=""
  const styles = [...html.matchAll(/<style([^>]*)>([\s\S]*?)<\/style>/gi)].filter((m) => !/data-(fonts|chrome)/.test(m[1])).map((m) => m[2]);
  const inline = [...html.matchAll(/\sstyle="([^"]*)"/gi)].map((m) => m[1]);
  const css = [...styles, ...inline].join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of css.matchAll(/#([0-9a-f]{3,8})\b/gi)) {
    const h = hex6('#' + m[1]);
    if (!h || !tokens.has(h)) errors.push(`colour #${m[1]} is not a brand token (use var(--ink), var(--paper), var(--light), var(--accent) or var(--accent-soft))`);
    else { const fam2 = bannedHue(h, d.colors.never || []); if (fam2) errors.push(`colour ${h} is in the banned hue family "${fam2}" (brand.colors.never)`); }
  }
  for (const m of css.matchAll(/\b(rgba?|hsla?|oklch|oklab|lab|lch)\(\s*[\d.]/gi)) errors.push(`a literal ${m[1]}() colour; use the brand tokens`);
  for (const m of css.matchAll(/(?:^|[;{\s])(color|background(?:-color)?|border(?:-[a-z]+)?|fill|stroke|outline(?:-color)?|text-decoration(?:-color)?)\s*:\s*([^;}]*)/gi)) {
    for (const w of m[2].toLowerCase().match(/[a-z]+/g) || []) if (NAMED.has(w)) errors.push(`named colour "${w}" in ${m[1]}; use the brand tokens`);
  }
  if (!d.design.allow_gradients && /\b(repeating-)?(linear|radial|conic)-gradient\s*\(/i.test(css)) errors.push('a gradient (brand setting design.allow_gradients is false)');
  for (const m of css.matchAll(/font-family\s*:\s*([^;}]+)/gi)) {
    for (const f of m[1].split(',').map((x) => x.trim().replace(/^["']|["']$/g, '').toLowerCase())) {
      if (!f || f.startsWith('var(') || GENERIC.has(f) || fam.includes(f)) continue;
      errors.push(`font "${f}" is not one of the brand's fonts (${[...new Set(fam)].join(', ')})`);
    }
  }
  if (/mix-blend-mode\s*:\s*(?!normal)/i.test(css)) errors.push('a blend mode (blended layers flicker when they fade; flatten the colour instead)');
  if (/animation[^;{}]*\binfinite\b|animation-iteration-count\s*:\s*infinite/i.test(css)) errors.push('an endless CSS animation (every motion plays once)');
  for (const m of css.matchAll(/cubic-bezier\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/gi)) {
    if (+m[2] < 0 || +m[2] > 1 || +m[4] < 0 || +m[4] > 1) errors.push(`a bouncy curve ${m[0]} (no overshoot: ease out, never back or elastic)`);
  }
  // pictures and video
  const markup = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi, '');
  for (const m of markup.matchAll(/<img\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    const a = m[1];
    if (!/\bwidth=/.test(a) || !/\bheight=/.test(a)) errors.push(`a picture without width and height (${(a.match(/alt="([^"]*)"/) || [])[1] || 'no alt'})`);
    if (/loading\s*=\s*["']?lazy/i.test(a)) errors.push('a picture with loading="lazy" (it renders blank in the headless pass)');
    if (/\bclass="[^"]*\bobj\b/.test(a) && !/\salt="[^"]+"/.test(a)) warnings.push('a picture with no alt text (it goes in the post’s alt text field)');
  }
  for (const m of markup.matchAll(/<video\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) if (/\bloop\b/.test(m[1])) errors.push('a <video loop> (backgrounds play once)');
  // scripts outside the kit (the engine and fit.js are the only places allowed to drive time)
  const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)].filter((m) => !/data-kit/.test(m[1])).map((m) => m[2]);
  for (const s of scripts) {
    if (/\bsetInterval\s*\(/.test(s)) errors.push('setInterval in a page script (motion runs on the reel engine’s clock so frames can be seeked)');
    if (/\brequestAnimationFrame\s*\(/.test(s)) errors.push('requestAnimationFrame in a page script (motion runs on the reel engine’s clock)');
  }
  return { errors, warnings };
}

/** Text colours against their grounds, from the brand tokens (fails a brand whose own colours cannot be read). */
export function lintContrast(d) {
  const c = d.colors, min = d.design.min_contrast || 4.5, errors = [];
  const pairs = [['light', 'ink', 'text on the dark ground'], ['ink', 'paper', 'text on the light ground'], ['accent', 'ink', 'the accent on the dark ground'], ['ink', 'accent', 'text on an accent bar']];
  for (const [fg, bg, what] of pairs) {
    if (!hexToRgb(c[fg]) || !hexToRgb(c[bg])) continue;
    const r = contrast(c[fg], c[bg]);
    if (r < min) errors.push(`${what} reads at ${r.toFixed(2)}:1, under ${min}:1 (brand.colors.${fg} on brand.colors.${bg})`);
  }
  return { errors, warnings: [] };
}

// ---- 3. in the browser ----
/** Fonts, clearance and reel timing, measured on the real page. Needs Playwright (installed at the root). */
export async function lintBrowser(htmlPath, d, pieces) {
  const errors = [], warnings = [];
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 2000 } });
    const pageErrors = []; page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.goto(pathToFileURL(resolve(htmlPath)).href);
    await page.evaluate(() => window.SM_READY || document.fonts.ready);
    for (const e of pageErrors) errors.push(`page error: ${e}`);
    // fonts: every brand family actually loaded (a fallback face is a silent failure)
    const fams = [...new Set([d.fonts.hook, d.fonts.caption, d.fonts.body].filter(Boolean))];
    // only the families some text on the page actually asks for (an unused face never loads, and that is fine)
    const missing = await page.evaluate((fams) => {
      const used = new Set();
      for (const el of document.querySelectorAll('.canvas *')) {
        if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
        used.add(getComputedStyle(el).fontFamily.split(',')[0].trim().replace(/["']/g, ''));
      }
      return fams.filter((f) => used.has(f) && ![...document.fonts].some((ff) => ff.family.replace(/["']/g, '') === f && ff.status === 'loaded'));
    }, fams);
    for (const f of missing) errors.push(`font "${f}" did not load (run node modules/design/fonts.mjs fetch --client <slug>, or check the name on fonts.google.com)`);
    // clearance: shade the pictures' own pixels, then look for any inside each line's box grown by the gap
    const gap = d.design.clearance || 0;
    const hits = await page.evaluate(async (gap) => {
      const out = [];
      for (const c of document.querySelectorAll('.canvas:not(.f-reel)')) {
        const id = c.closest('.creative').dataset.id, cr = c.getBoundingClientRect();
        const imgs = [...c.querySelectorAll('img.obj')].filter((i) => !i.classList.contains('place-full'));
        if (!imgs.length) continue;
        const cv = document.createElement('canvas'); cv.width = cr.width; cv.height = cr.height;
        const g = cv.getContext('2d');
        for (const img of imgs) {
          await img.decode().catch(() => {});
          const r = img.getBoundingClientRect(), s = getComputedStyle(img);
          const nw = img.naturalWidth || r.width, nh = img.naturalHeight || r.height;
          const k = s.objectFit === 'cover' ? Math.max(r.width / nw, r.height / nh) : s.objectFit === 'fill' ? null : Math.min(r.width / nw, r.height / nh);
          const dw = k ? nw * k : r.width, dh = k ? nh * k : r.height;
          const [px, py] = s.objectPosition.split(' ').map((v, ax) => { const free = ax ? r.height - dh : r.width - dw; return v.endsWith('%') ? (parseFloat(v) / 100) * free : parseFloat(v) || 0; });
          g.drawImage(img, r.left - cr.left + px, r.top - cr.top + py, dw, dh);
        }
        const data = g.getImageData(0, 0, cv.width, cv.height).data;
        for (const el of c.querySelectorAll('.ln, .second, .items li, .band, .kicker, .big, .watermark')) {
          const b = el.getBoundingClientRect(); if (!b.width) continue;
          const x0 = Math.max(0, Math.floor(b.left - cr.left - gap)), x1 = Math.min(cv.width, Math.ceil(b.right - cr.left + gap));
          const y0 = Math.max(0, Math.floor(b.top - cr.top - gap)), y1 = Math.min(cv.height, Math.ceil(b.bottom - cr.top + gap));
          let hit = 0;
          for (let y = y0; y < y1 && !hit; y += 2) for (let x = x0; x < x1; x += 2) if (data[(y * cv.width + x) * 4 + 3] > 24) { hit = 1; break; }
          if (hit) out.push({ id, text: (el.textContent || '').trim().slice(0, 40) });
        }
      }
      return out;
    }, gap);
    for (const h of hits) errors.push(`${h.id}: “${h.text}” sits within ${gap}px of the picture (move the words or the picture; brand setting design.clearance)`);
    // reels: a visual in every scene, and the length
    const reels = await page.evaluate(() => Object.entries(window.REELS || {}).map(([id, r]) => ({ id, duration: r.duration, scenes: r.scenes || [] })));
    const [lo, hi] = d.design.reels.seconds;
    for (const r of reels) {
      r.scenes.forEach((s, i) => { if (!s.hasVisual && d.design.visual_required !== 'off') errors.push(`${r.id} scene ${i + 1}: no visual (a graphic, a picture or footage in every scene)`); });
      if (r.duration < lo - 0.25 || r.duration > hi + 0.25) errors.push(`${r.id}: runs ${r.duration.toFixed(1)} s; the brand's reels run ${lo} to ${hi} s (design.reels.seconds)`);
    }
    // grid crop: words in the strips a 4:5 post loses on the profile grid
    if (d.design.grid_crop) {
      const crop = await page.evaluate(() => [...document.querySelectorAll('.creative[data-kind="static"] .canvas.f-portrait, .creative[data-kind="carousel"] .canvas.f-portrait:first-of-type')].flatMap((c) => {
        const cr = c.getBoundingClientRect(), side = (cr.width - cr.height * 0.75) / 2;
        return [...c.querySelectorAll('.ln, .big, .fig')].filter((el) => { const b = el.getBoundingClientRect(); return b.left - cr.left < side - 2 || cr.right - b.right < side - 2; }).map((el) => ({ id: c.closest('.creative').dataset.id, text: el.textContent.trim().slice(0, 40) }));
      }));
      for (const h of crop) warnings.push(`${h.id}: “${h.text}” runs into the strip the profile grid crops (fine in the feed, cut on the grid)`);
    }
  } finally { await browser.close(); }
  return { errors, warnings };
}

export async function lintBatch(batchDir, d, { browser = true, coldRead = d.design.cold_read } = {}) {
  const pieces = loadBatch(batchDir);
  const parts = [lintWords(pieces, d), lintContrast(d)];
  const html = join(batchDir, 'index.html');
  if (existsSync(html)) parts.push(lintPage(readFileSync(html, 'utf8'), d));
  else parts.push({ errors: [`${html} is missing (node build.mjs ${batchDir} --client <slug>)`], warnings: [] });
  if (coldRead) parts.push(lintColdRead(pieces, batchDir));
  if (browser && existsSync(html)) parts.push(await lintBrowser(html, d, pieces));
  return { errors: parts.flatMap((p) => p.errors), warnings: parts.flatMap((p) => p.warnings) };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2];
  if (wantsHelp() || !dir) { console.log('usage: node lint.mjs <batchDir> --client <slug> [--no-browser] [--no-cold-read] [--json]'); process.exit(dir ? 0 : 1); }
  const project = await loadProject(clientSlug()).catch(() => null);
  const d = designOf(project);
  const r = await lintBatch(dir, d, { browser: !process.argv.includes('--no-browser'), coldRead: process.argv.includes('--no-cold-read') ? false : d.design.cold_read });
  if (process.argv.includes('--json')) console.log(JSON.stringify(r, null, 2));
  else {
    for (const w of r.warnings) console.log(`  warn: ${w}`);
    if (r.errors.length) { console.log(`DESIGN LINT FAILED (${r.errors.length}):`); for (const e of r.errors) console.log(`  - ${e}`); }
    else console.log(`design lint passed (${r.warnings.length} warning${r.warnings.length === 1 ? '' : 's'})`);
  }
  process.exit(r.errors.length ? 1 : 0);
}
