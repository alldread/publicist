#!/usr/bin/env node
/**
 * ig-render.mjs: turn a batch page of designed posts into the files that get posted.
 *
 * The weekly run writes ONE self contained HTML page per batch (start from
 * templates/ig-batch.html). This script opens it in a headless browser, checks it, and
 * writes one PNG per still, one PNG per carousel slide and one silent MP4 per animated reel.
 *
 * The page contract:
 *   <section class="creative" data-id="s-discount" data-kind="static|carousel|reel" [data-duration="12"]>
 *     <div class="canvas" style="--w:1080px;--h:1350px"> ... </div>     one canvas, or one per carousel slide
 *   </section>
 *   Canvas sizes: 1080x1350 (portrait), 1080x1080 (square), 1080x1920 (reel). Nothing may scale a canvas.
 *   A reel registers itself:  window.REELS['<id>'] = { duration: 12, seek(t) { ...draw the frame at t seconds... } }
 *   seek must be a pure function of t (no timers); it may return a promise (it is awaited). Optional:
 *   coverAt (seconds: the frame saved as the cover, default 0) and checkpoints (seconds at which the
 *   reel is checked against the Instagram Reels safe zone, default: the cover frame).
 *   The page may set window.SM_READY (a promise) when it needs time to lay itself out; it is awaited.
 *   Watermark: every still canvas carries exactly one element with class "watermark" and a reel at
 *   most one. With --client the brand decides: design.watermark: false means none anywhere, and
 *   design.watermark_on_reels: true means exactly one on reels too.
 *
 * Usage:
 *   ig-render.mjs <index.html> [--client <slug>] [--out <dir>] [--only id1,id2] [--fps 30] [--check] [--chrome]
 *   --check   run the checks only and write nothing.
 *   --client  also checks the watermark text and the banned phrases from that project.
 *   --chrome  render in the installed Google Chrome instead of Playwright's own browser (needed when a
 *             reel plays an H.264 .mp4 background; the design build turns those into .webm by itself).
 * Output: <out>/<id>.png | <id>-01.png ... | <id>.mp4, and <out>/manifest.json. Default out: <page folder>/render.
 * Exit code 1 when a check fails; nothing is written for a failing creative.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { tool, clientSlug, loadProject, projectGet, wantsHelp } from '../lib/env.mjs';

const USAGE = 'usage: ig-render.mjs <index.html> [--client <slug>] [--out <dir>] [--only id1,id2] [--fps 30] [--check] [--chrome]';
const argv = process.argv.slice(2);
if (wantsHelp(argv)) { console.log(USAGE); process.exit(0); }
const VALUE_FLAGS = new Set(['client', 'out', 'only', 'fps']);
const flag = (n, d) => { const i = argv.findIndex(x => x === `--${n}` || x.startsWith(`--${n}=`)); if (i < 0) return d; const a = argv[i]; return a.includes('=') ? a.slice(n.length + 3) : (argv[i + 1] ?? true); };
const htmlArg = argv.find((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--') && VALUE_FLAGS.has(argv[i - 1].slice(2))));
const die = m => { console.error(`error: ${m}`); process.exit(1); };
if (!htmlArg || !fs.existsSync(htmlArg)) die(USAGE);
const htmlPath = path.resolve(htmlArg);
const outDir = path.resolve(String(flag('out', path.join(path.dirname(htmlPath), 'render'))));
const only = flag('only') ? new Set(String(flag('only')).split(',').filter(Boolean)) : null;
const FPS = Number(flag('fps', 30));
if (!(FPS >= 10 && FPS <= 60)) die('--fps must be between 10 and 60');
const checkOnly = argv.includes('--check');
const SIZES = { static: ['1080x1350', '1080x1080'], carousel: ['1080x1350', '1080x1080'], reel: ['1080x1920'] };

let project = null;
if (clientSlug(argv)) { try { project = await loadProject(clientSlug(argv)); } catch (e) { die(e.message); } }
const watermark = project ? String(projectGet(project, 'watermark', '')) : '';
const banned = project ? (projectGet(project, 'voice.banned_phrases', []) || []).map(s => String(s).toLowerCase()) : [];
// the brand's taste settings (design: and voice.no_dashes in brand.yaml); without --client the old fixed rules hold
const marksOn = project ? projectGet(project, 'design.watermark', true) !== false : true;
const reelMarks = project ? (marksOn && projectGet(project, 'design.watermark_on_reels', false) === true ? 'one' : 'none') : 'any';
const dashOk = project ? (projectGet(project, 'voice.no_dashes') !== undefined ? projectGet(project, 'voice.no_dashes') === false : projectGet(project, 'design.punctuation.long_dash', false) === true) : false;
const FLOOR = Number(project ? projectGet(project, 'design.floors.text', 28) : 28) || 28;
const SAFE = { top: 0.14, bottom: 0.35, left: 60, right: 150, ...(project ? projectGet(project, 'design.reels.safe_zone', {}) || {} : {}) };

let chromium;
try { ({ chromium } = await import('playwright')); } catch { die('Playwright is not installed. Run: node scripts/doctor.mjs --install'); }
let browser;
try { browser = await chromium.launch(argv.includes('--chrome') ? { channel: 'chrome' } : {}); } catch (e) { die(`the headless browser did not start (${String(e.message).split('\n')[0]}). Run: node scripts/doctor.mjs --install`); }

const problems = [], manifest = [];
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 2200 }, deviceScaleFactor: 1 });
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(String(e.message)));
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' });
  await page.evaluate(async () => { await document.fonts.ready; if (window.SM_READY) await window.SM_READY; });
  if (pageErrors.length) problems.push(`the page has script errors: ${pageErrors.slice(0, 3).join(' | ')}`);

  // read the page: every creative, its canvases, and what the checks need
  const creatives = await page.evaluate(() => [...document.querySelectorAll('.creative')].map(sec => ({
    id: sec.dataset.id || '', kind: sec.dataset.kind || '', duration: Number(sec.dataset.duration || 0),
    hasReel: !!(window.REELS && window.REELS[sec.dataset.id] && typeof window.REELS[sec.dataset.id].seek === 'function'),
    reelDuration: (window.REELS && window.REELS[sec.dataset.id] && Number(window.REELS[sec.dataset.id].duration)) || 0,
    coverAt: (window.REELS && window.REELS[sec.dataset.id] && Number(window.REELS[sec.dataset.id].coverAt)) || 0,
    checkpoints: (window.REELS && window.REELS[sec.dataset.id] && window.REELS[sec.dataset.id].checkpoints) || null,
    canvases: [...sec.querySelectorAll('.canvas')].map(c => {
      const r = c.getBoundingClientRect();
      const marks = [...c.querySelectorAll('.watermark')];
      // text that runs out of its own box, or out of the canvas
      // measured on the text itself (a Range), so a nowrap line that overflows its box is caught too
      const spill = [];
      const walk = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (!n.textContent.trim() || !n.parentElement || !n.parentElement.getClientRects().length) continue;
        const rg = document.createRange(); rg.selectNodeContents(n);
        const out = [...rg.getClientRects()].some(b => b.width > 0 && (b.left < r.left - 1 || b.right > r.right + 1 || b.top < r.top - 1 || b.bottom > r.bottom + 1));
        if (out) spill.push(n.textContent.trim().slice(0, 40));
      }
      const sizes = [...c.querySelectorAll('*')].filter(el => [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && !el.classList.contains('watermark'))
        .map(el => parseFloat(getComputedStyle(el).fontSize));
      return { w: Math.round(r.width), h: Math.round(r.height), text: c.innerText || '', all: c.textContent || '', marks: marks.map(m => (m.textContent || '').trim()), spill, minFont: sizes.length ? Math.min(...sizes) : null };
    }),
  })));
  if (!creatives.length) problems.push('the page has no <section class="creative">');
  const seen = new Set();
  for (const c of creatives) {
    const tag = c.id || '(no id)';
    const errs = [];
    if (!/^[a-z0-9][a-z0-9-]*$/.test(c.id)) errs.push('data-id must be lowercase letters, digits and dashes');
    if (seen.has(c.id)) errs.push('the id is used twice'); seen.add(c.id);
    if (!SIZES[c.kind]) errs.push(`data-kind must be static, carousel or reel, not "${c.kind}"`);
    if (!c.canvases.length) errs.push('no .canvas inside');
    if (c.kind === 'static' && c.canvases.length !== 1) errs.push('a static has exactly one canvas');
    if (c.kind === 'carousel' && c.canvases.length < 2) errs.push('a carousel has at least two canvases');
    if (c.kind === 'reel') {
      if (c.canvases.length !== 1) errs.push('a reel has exactly one canvas');
      if (!c.hasReel) errs.push(`no window.REELS['${c.id}'].seek(t)`);
      const dur = c.reelDuration || c.duration;
      if (!(dur >= 5 && dur <= 60)) errs.push(`reel duration must be 5 to 60 seconds (got ${dur})`);
    }
    const sizeSet = new Set();
    c.canvases.forEach((cv, i) => {
      const where = c.canvases.length > 1 ? `slide ${i + 1}: ` : '';
      const size = `${cv.w}x${cv.h}`; sizeSet.add(size);
      if (SIZES[c.kind] && !SIZES[c.kind].includes(size)) errs.push(`${where}the canvas is ${size}; allowed for a ${c.kind}: ${SIZES[c.kind].join(' or ')}`);
      const want = c.kind === 'reel' ? reelMarks : (marksOn ? 'one' : 'none');
      if (want === 'one' && cv.marks.length !== 1) errs.push(`${where}${cv.marks.length} watermark element(s); there must be exactly one`);
      else if (want === 'none' && cv.marks.length) errs.push(`${where}${cv.marks.length} watermark element(s); this brand puts none here (design.watermark${c.kind === 'reel' ? '_on_reels' : ''})`);
      else if (want === 'any' && cv.marks.length > 1) errs.push(`${where}${cv.marks.length} watermark elements; at most one`);
      else if (watermark && cv.marks.length && cv.marks[0] !== watermark) errs.push(`${where}the watermark reads "${cv.marks[0]}"; the project's is "${watermark}"`);
      const words = c.kind === 'reel' ? cv.all : cv.text;   // a reel's later scenes are hidden at load; read them all
      if (!dashOk && /[—–]/.test(words)) errs.push(`${where}a long dash in the text; the house rule is none (design.punctuation.long_dash)`);
      for (const b of banned) if (b && words.toLowerCase().includes(b)) errs.push(`${where}banned phrase "${b}"`);
      if (cv.spill.length) errs.push(`${where}text runs outside the canvas: "${cv.spill[0]}"`);
      if (cv.minFont != null && cv.minFont < FLOOR) errs.push(`${where}text as small as ${cv.minFont}px; nothing under ${FLOOR}px reads on a phone`);
      if (c.kind === 'carousel' && cv.text.split('\n').some(line => /^\s*\d+\s*\/\s*\d+\s*$/.test(line))) errs.push(`${where}a slide counter is printed on the image; remove it`);
    });
    if (c.kind === 'carousel' && sizeSet.size > 1) errs.push('the slides are different sizes');
    if (errs.length) problems.push(...errs.map(e => `${tag}: ${e}`));
    c.ok = !errs.length;
  }

  // reels: nothing that matters may sit under Instagram's own buttons, header or caption (checked at each checkpoint)
  for (const c of creatives) {
    if (c.kind !== 'reel' || !c.hasReel || !c.ok) continue;
    const times = [...new Set([c.coverAt, ...(Array.isArray(c.checkpoints) ? c.checkpoints : [])].map(Number).filter(t => t >= 0))];
    for (const t of times) {
      await page.evaluate(([id, t]) => window.REELS[id].seek(t), [c.id, t]);
      const hits = await page.evaluate(([id, S]) => {
        const cv = document.querySelector(`.creative[data-id="${id}"] .canvas`), r0 = cv.getBoundingClientRect();
        const box = { l: S.left, r: r0.width - S.right, t: r0.height * S.top, b: r0.height * (1 - S.bottom) };
        const shown = (el) => { for (let a = el; a && a !== cv; a = a.parentElement) { const s = getComputedStyle(a); if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false; } return true; };
        const out = [];
        for (const el of cv.querySelectorAll('*')) {
          if (el.closest('.bgwrap, [data-bleed]')) continue;
          const own = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) || ['IMG', 'svg'].includes(el.tagName) || el.classList.contains('g');
          if (!own || !shown(el)) continue;
          const b = el.getBoundingClientRect(); if (!b.width || !b.height) continue;
          const x0 = b.left - r0.left, x1 = b.right - r0.left, y0 = b.top - r0.top, y1 = b.bottom - r0.top;
          const where = y0 < box.t - 1 ? 'the header' : y1 > box.b + 1 ? 'the caption and buttons' : x1 > box.r + 1 ? 'the button column' : x0 < box.l - 1 ? 'the left edge' : '';
          if (where) out.push(`"${(el.textContent || el.tagName).trim().slice(0, 30)}" sits under ${where} [${Math.round(x0)},${Math.round(y0)} to ${Math.round(x1)},${Math.round(y1)}]`);
        }
        return [...new Set(out)].slice(0, 4);
      }, [c.id, SAFE]);
      for (const h of hits) problems.push(`${c.id} at ${t.toFixed(2)}s: ${h} (Reels safe zone: top ${SAFE.top * 100}%, bottom ${SAFE.bottom * 100}% and ${SAFE.right}px on the right stay clear)`);
      if (hits.length) c.ok = false;
    }
  }

  if (!checkOnly) {
    fs.mkdirSync(outDir, { recursive: true });
    const FFMPEG = tool('ffmpeg');
    for (const c of creatives) {
      if (!c.ok || (only && !only.has(c.id))) continue;
      const loc = page.locator(`.creative[data-id="${c.id}"] .canvas`);
      const entry = { id: c.id, kind: c.kind, files: [] };
      if (c.kind === 'reel') {
        const dur = c.reelDuration || c.duration;
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-reel-'));
        try {
          const frames = Math.round(dur * FPS);
          process.stderr.write(`[ig-render] ${c.id}: ${frames} frames...\n`);
          const sums = new Set(); let first = '', last = '';
          for (let i = 0; i < frames; i++) {
            await page.evaluate(([id, t]) => window.REELS[id].seek(t), [c.id, i / FPS]);
            const buf = await loc.first().screenshot({ type: 'jpeg', quality: 93 });
            fs.writeFileSync(path.join(tmp, `f-${String(i).padStart(5, '0')}.jpg`), buf);
            const sum = crypto.createHash('md5').update(buf).digest('hex');
            sums.add(sum); if (i === 0) first = sum; last = sum;
          }
          if (sums.size < Math.max(3, frames / 20)) { problems.push(`${c.id}: the reel barely moves (${sums.size} different frames of ${frames}); seek(t) is not drawing the animation`); continue; }
          if (first === last) problems.push(`${c.id}: the first and last frames are identical; check the timeline`);
          const out = path.join(outDir, `${c.id}.mp4`);
          execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(tmp, 'f-%05d.jpg'),
            '-c:v', 'libx264', '-profile:v', 'high', '-crf', '17', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-movflags', '+faststart', out]);
          await page.evaluate(([id, t]) => window.REELS[id].seek(t), [c.id, c.coverAt || 0]);
          await loc.first().screenshot({ path: path.join(outDir, `${c.id}-cover.png`) });
          entry.files.push(path.basename(out)); entry.cover = `${c.id}-cover.png`; entry.duration = dur; entry.silent = true;
        } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
      } else if (c.kind === 'carousel') {
        for (let i = 0; i < c.canvases.length; i++) {
          const name = `${c.id}-${String(i + 1).padStart(2, '0')}.png`;
          await loc.nth(i).screenshot({ path: path.join(outDir, name) });
          entry.files.push(name);
        }
      } else {
        await loc.first().screenshot({ path: path.join(outDir, `${c.id}.png`) });
        entry.files.push(`${c.id}.png`);
      }
      entry.size = `${c.canvases[0].w}x${c.canvases[0].h}`;
      manifest.push(entry);
      console.log(`${c.id}: ${entry.files.join(', ')}`);
    }
    fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  }
} finally {
  await browser.close();
}

if (problems.length) {
  console.error(`IG CHECK FAILED (${problems.length}):\n` + problems.map(p => `  - ${p}`).join('\n'));
  process.exit(1);
}
console.log(checkOnly ? 'ig check OK' : `rendered ${manifest.length} creative(s) to ${outDir}`);
