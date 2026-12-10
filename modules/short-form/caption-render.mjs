/**
 * caption-render.mjs — shared caption helpers for the podcast clip tools.
 * This ffmpeg build has no libass/drawtext, so captions are rendered in the browser
 * (Playwright) to transparent PNGs and composited with the core `overlay` filter.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export const W = 1080, H = 1920, FPS = 30;
export const CAP_W = W, CAP_H = 460, CAP_Y = 1120; // caption band, lower third

const FILLERS = new Set(['uh', 'um', 'uhh', 'umm', 'mm', 'hmm', 'er', 'ah', 'like', 'you know']);

export function parseSrt(text) {
  const cues = [];
  for (const b of text.replace(/\r/g, '').split(/\n\n+/)) {
    const lines = b.split('\n').filter(Boolean);
    const tl = lines.find(l => l.includes('-->'));
    if (!tl) continue;
    const m = tl.match(/(\d+):(\d+):(\d+)[,.](\d+)\s*-->\s*(\d+):(\d+):(\d+)[,.](\d+)/);
    if (!m) continue;
    const s = (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) + (+m[4]) / 1000;
    const e = (+m[5]) * 3600 + (+m[6]) * 60 + (+m[7]) + (+m[8]) / 1000;
    const txt = lines.slice(lines.indexOf(tl) + 1).join(' ').trim();
    if (txt) cues.push({ s, e, txt });
  }
  return cues;
}

// Slice cues into a clip window, rebased to clip-relative time; drop fillers if clean.
export function sliceCues(cues, clipStart, clipDur, clean = false) {
  const sel = [];
  for (const c of cues) {
    if (c.e <= clipStart || c.s >= clipStart + clipDur) continue;
    let txt = c.txt.replace(/\s+/g, ' ').trim();
    if (clean) {
      const stripped = txt.toLowerCase().replace(/[^a-z\s]/g, '').trim();
      if (FILLERS.has(stripped)) continue;
    }
    const s = Math.max(0, c.s - clipStart);
    const e = Math.min(clipDur, c.e - clipStart);
    if (e <= s || !txt) continue;
    sel.push({ s, e, txt });
  }
  return sel;
}

// Render each cue to a transparent PNG via Playwright. Returns [{png,s,e}] or null.
export async function renderCaptionPngs(sel, dir) {
  let chromium;
  try { ({ chromium } = await import('playwright')); } catch { return null; }
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: CAP_W, height: CAP_H }, deviceScaleFactor: 1 });
    const out = [];
    for (let i = 0; i < sel.length; i++) {
      const text = sel[i].txt.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
        html,body{margin:0;width:${CAP_W}px;height:${CAP_H}px;background:transparent}
        .wrap{width:${CAP_W}px;height:${CAP_H}px;display:flex;align-items:center;justify-content:center}
        .cap{max-width:900px;text-align:center;font-family:-apple-system,'Helvetica Neue',Arial,sans-serif;
          font-weight:800;font-size:58px;line-height:1.22;color:#fff;letter-spacing:.2px;
          -webkit-text-stroke:2px #000;text-shadow:0 4px 18px rgba(0,0,0,.85),0 2px 4px rgba(0,0,0,.95);
          paint-order:stroke fill}
      </style></head><body><div class="wrap"><div class="cap">${text}</div></div></body></html>`, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      const png = path.join(dir, `cap-${String(i).padStart(3, '0')}.png`);
      await page.screenshot({ path: png, omitBackground: true });
      out.push({ png, s: sel[i].s, e: sel[i].e });
    }
    return out;
  } finally {
    await browser.close();
  }
}
