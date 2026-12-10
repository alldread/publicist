#!/usr/bin/env node
/**
 * podcast-clip.mjs: cut a simple vertical, captioned clip from a podcast episode with ffmpeg.
 *
 * This is the plain path (sentence captions from the episode SRT, no hook, no um cut). The
 * house clip with the tight cut, the hook and word by word captions is coaching-clip.mjs,
 * which takes --recording too. Use this one for a quick cut or an intro + clip combo.
 *
 * Pulls only the needed window over HTTP (Riverside signed URLs support byte ranges),
 * so it never downloads the full 2GB episode. Burns captions sliced from the episode
 * SRT (timestamps rebased to the clip), formats to 1080x1920, and can prepend an
 * animated GSAP intro (rendered to MP4 elsewhere) for the "animation -> clip" combo.
 *
 * Source (one of):
 *   --src <path|url>            local file or direct/signed video URL
 *   --recording <id>           Riverside recording id; resolves a fresh signed URL (add --client <slug>)
 *     [--track=composed|participant]   (default composed)
 *
 * Window (start required; one of end/dur):
 *   --start <t>   --end <t>   |   --start <t> --dur <seconds>
 *   (t = seconds, or HH:MM:SS(.ms), or MM:SS)
 *
 * Captions:
 *   --srt <path>     episode SRT to slice + burn (omit for no captions)
 *   --no-captions    force off
 *   --clean          drop standalone filler cues (uh, um, like, you know)
 *   --font <name>    caption font (default Arial)
 *
 * Layout / output:
 *   --layout fill|crop|fit   (default fill = blurred background, video centered)
 *   --intro <path>           MP4 to prepend (normalized + concatenated)
 *   --out <path>             output (default <cache>/<client>/clips/<name>.mp4)
 *
 * Examples:
 *   node podcast-clip.mjs --recording <id> --start 0:01:30 --dur 35 --srt ep.srt
 *   node podcast-clip.mjs --src clip.mp4 --start 30 --end 65 --srt ep.srt --intro intro.mp4
 */
import { cacheDir, clientSlug, tool, wantsHelp } from '../lib/env.mjs';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileP = promisify(execFile);
const SELF_DIR = path.dirname(fileURLToPath(import.meta.url));
const W = 1080, H = 1920, FPS = 30;

// ---- CLI ----
const argv = process.argv.slice(2);
if (wantsHelp(argv)) { console.log('usage: podcast-clip.mjs (--src <path|url> | --recording <id> [--track=composed|participant]) --start <t> (--end <t> | --dur <sec>) [--client <slug>] [--srt <path>] [--clean] [--no-captions] [--layout fill|crop|fit] [--intro <mp4>] [--out <path>]'); process.exit(0); }
function flag(name, def) {
  const i = argv.findIndex(x => x === `--${name}` || x.startsWith(`--${name}=`));
  if (i === -1) return def;
  const a = argv[i];
  if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  // bare --name: take next token as value unless it's another flag (then boolean true)
  const next = argv[i + 1];
  if (next != null && !next.startsWith('--')) return next;
  return true;
}
function toSeconds(t) {
  if (t == null) return null;
  const s = String(t);
  if (!s.includes(':')) return Number(s);
  const parts = s.split(':').map(Number);
  let sec = 0;
  for (const p of parts) sec = sec * 60 + p;
  return sec;
}
function die(msg) { console.error(`error: ${msg}`); process.exit(1); }

const srcArg = flag('src');
const recording = flag('recording');
const track = flag('track', 'composed');
const start = toSeconds(flag('start'));
const end = flag('end') != null ? toSeconds(flag('end')) : null;
const dur = flag('dur') != null ? Number(flag('dur')) : null;
const srtPath = flag('srt');
const noCaptions = !!flag('no-captions');
const clean = !!flag('clean');
const font = flag('font', 'Arial');
const layout = flag('layout', 'fill');
const introPath = flag('intro');
let outPath = flag('out');

if (!srcArg && !recording) die('need --src <path|url> or --recording <id>');
if (start == null || Number.isNaN(start)) die('need --start');
if (end == null && dur == null) die('need --end or --dur');
const duration = dur != null ? dur : (end - start);
if (!(duration > 0)) die('clip duration must be positive');

// ---- helpers ----
function ffmpegBin() { return tool('ffmpeg'); }

async function resolveSource() {
  if (srcArg) return srcArg;
  // resolve a fresh signed URL right before use (they expire ~60s)
  const out = execFileSync(process.execPath, [path.join(SELF_DIR, 'riverside.mjs'), 'signed-url', recording, `--track=${track}`, ...(clientSlug(argv) ? ['--client', clientSlug(argv)] : [])], { encoding: 'utf8' });
  return out.trim();
}

const FILLERS = new Set(['uh', 'um', 'uhh', 'umm', 'mm', 'hmm', 'er', 'ah', 'like', 'you know']);

function parseSrt(text) {
  const cues = [];
  const blocks = text.replace(/\r/g, '').split(/\n\n+/);
  for (const b of blocks) {
    const lines = b.split('\n').filter(Boolean);
    if (lines.length < 2) continue;
    const tl = lines.find(l => l.includes('-->'));
    if (!tl) continue;
    const m = tl.match(/(\d+):(\d+):(\d+)[,.](\d+)\s*-->\s*(\d+):(\d+):(\d+)[,.](\d+)/);
    if (!m) continue;
    const s = (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) + (+m[4]) / 1000;
    const e = (+m[5]) * 3600 + (+m[6]) * 60 + (+m[7]) + (+m[8]) / 1000;
    const txtLines = lines.slice(lines.indexOf(tl) + 1);
    const txt = txtLines.join(' ').trim();
    if (txt) cues.push({ s, e, txt });
  }
  return cues;
}

// Slice cues overlapping the window, rebase to clip-relative time, drop fillers if --clean.
function sliceCues(cues, clipStart, clipDur) {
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

// Many ffmpeg builds ship without libass and drawtext. So caption text is drawn in a headless
// browser (Playwright) to transparent PNGs, then composited
// with the core `overlay` filter. Returns [{png, s, e}] or null if Playwright is missing.
const CAP_W = W, CAP_H = 460, CAP_Y = 1120; // overlay band sits in the lower third
async function renderCaptionPngs(sel, dir) {
  let chromium;
  try { ({ chromium } = await import('playwright')); }
  catch { return null; }
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: CAP_W, height: CAP_H }, deviceScaleFactor: 1 });
    const out = [];
    for (let i = 0; i < sel.length; i++) {
      const text = sel[i].txt.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
        html,body{margin:0;width:${CAP_W}px;height:${CAP_H}px;background:transparent;}
        .wrap{width:${CAP_W}px;height:${CAP_H}px;display:flex;align-items:center;justify-content:center;}
        .cap{max-width:900px;text-align:center;font-family:-apple-system,'Helvetica Neue',Arial,sans-serif;
          font-weight:800;font-size:58px;line-height:1.22;color:#fff;letter-spacing:.2px;
          -webkit-text-stroke:2px #000;
          text-shadow:0 4px 18px rgba(0,0,0,.85),0 2px 4px rgba(0,0,0,.95);
          paint-order:stroke fill;}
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

// Base layout filter producing the given output label from input [0:v].
function layoutBase(outLabel) {
  if (layout === 'crop') {
    return `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${FPS}[${outLabel}]`;
  }
  if (layout === 'fit') {
    return `[0:v]scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,fps=${FPS}[${outLabel}]`;
  }
  // fill: blurred cover background + centered foreground.
  // Blur at 1/4 resolution then upscale — the upscale itself softens, so a small
  // sigma is enough. Full-res gblur with a large sigma is pathologically slow.
  return `[0:v]split=2[bg][fg];` +
    `[bg]scale=${W / 4}:${H / 4}:force_original_aspect_ratio=increase,crop=${W / 4}:${H / 4},gblur=sigma=6,eq=brightness=-0.12,scale=${W}:${H}[bgb];` +
    `[fg]scale=${W}:-2[fgs];` +
    `[bgb][fgs]overlay=(W-w)/2:(H-h)/2,fps=${FPS}[${outLabel}]`;
}

async function buildBody(src, bodyOut, tmp) {
  // Prepare captions (browser-rendered PNGs) when an SRT is supplied.
  let caps = null;
  if (srtPath && !noCaptions) {
    if (!fs.existsSync(srtPath)) die(`srt not found: ${srtPath}`);
    const sel = sliceCues(parseSrt(await fsp.readFile(srtPath, 'utf8')), start, duration);
    if (sel.length) {
      const capDir = path.join(tmp, 'caps');
      fs.mkdirSync(capDir, { recursive: true });
      caps = await renderCaptionPngs(sel, capDir);
      if (!caps) process.stderr.write('warning: Playwright unavailable, rendering clip without captions\n');
    }
  }

  // Build filter graph: layout base, then overlay each caption PNG with enable timing.
  const parts = [layoutBase(caps && caps.length ? 'base' : 'outv')];
  const imgInputs = [];
  if (caps && caps.length) {
    let cur = 'base';
    caps.forEach((c, i) => {
      imgInputs.push('-i', c.png);
      const inIdx = i + 1; // input 0 is the video
      const next = i === caps.length - 1 ? 'outv' : `ov${i}`;
      // commas inside the expression are escaped (no shell, no quotes) so the filter parser keeps them
      parts.push(`[${cur}][${inIdx}:v]overlay=0:${CAP_Y}:enable=between(t\\,${c.s.toFixed(2)}\\,${c.e.toFixed(2)})[${next}]`);
      cur = next;
    });
  }
  const fc = parts.join(';');

  // -ss and -t BEFORE -i: limit the input read to just the clip window. This both
  // bounds the output duration AND (over HTTP) pulls only the needed bytes. Putting
  // -t after -i would attach it to the next input and let the encode run to EOF.
  const args = [
    '-y',
    '-ss', String(start),
    '-t', String(duration),
    '-i', src,
    ...imgInputs,
    '-filter_complex', fc,
    '-map', '[outv]',
    '-map', '0:a?',
    '-c:v', 'libx264', '-profile:v', 'high', '-crf', '19', '-preset', 'medium',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k',
    '-r', String(FPS),
    '-movflags', '+faststart',
    '-loglevel', 'error',
    bodyOut,
  ];
  await execFileP(ffmpegBin(), args, { maxBuffer: 1 << 26 });
}

async function normalizeIntro(introSrc, introOut) {
  // Force intro to exact output specs + silent stereo audio so concat is clean.
  const fc = `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${FPS},setsar=1[v]`;
  const args = [
    '-y', '-i', introSrc,
    '-f', 'lavfi', '-t', '60', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
    '-filter_complex', fc,
    '-map', '[v]', '-map', '1:a',
    '-shortest',
    '-c:v', 'libx264', '-profile:v', 'high', '-crf', '19', '-preset', 'medium', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k', '-r', String(FPS),
    introOut,
  ];
  await execFileP(ffmpegBin(), args, { maxBuffer: 1 << 26 });
}

async function concatParts(parts, finalOut) {
  // Re-encode concat via filter so differing GOP/timestamps don't break.
  const inputs = parts.flatMap(p => ['-i', p]);
  const n = parts.length;
  // Normalize every input to identical size/SAR/fps so concat won't reject on a
  // tiny SAR mismatch (e.g. 2560:2559 vs 1:1 coming out of scale/overlay).
  const norm = parts.map((_, i) => `[${i}:v:0]scale=${W}:${H},setsar=1,fps=${FPS}[v${i}]`).join(';');
  const streams = parts.map((_, i) => `[v${i}][${i}:a:0]`).join('');
  const fc = `${norm};${streams}concat=n=${n}:v=1:a=1[v][a]`;
  const args = [
    '-y', ...inputs,
    '-filter_complex', fc,
    '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-profile:v', 'high', '-crf', '19', '-preset', 'medium', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k', '-r', String(FPS),
    '-movflags', '+faststart',
    '-loglevel', 'error',
    finalOut,
  ];
  await execFileP(ffmpegBin(), args, { maxBuffer: 1 << 26 });
}

(async () => {
  try {
    const src = await resolveSource();
    if (!outPath) {
      const dir = path.join(cacheDir(), 'clips');
      fs.mkdirSync(dir, { recursive: true });
      outPath = path.join(dir, `clip_${Math.floor(start)}_${Math.floor(duration)}s.mp4`);
    }
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'podcast-clip-'));
    try {
      const body = path.join(tmp, 'body.mp4');
      process.stderr.write(`cutting ${duration}s from ${start}s (layout=${layout}${srtPath && !noCaptions ? ', captions' : ''})...\n`);
      await buildBody(src, body, tmp);

      if (introPath) {
        if (!fs.existsSync(introPath)) die(`intro not found: ${introPath}`);
        process.stderr.write(`prepending intro...\n`);
        const intro = path.join(tmp, 'intro.mp4');
        await normalizeIntro(introPath, intro);
        await concatParts([intro, body], outPath);
      } else {
        await fsp.copyFile(body, outPath);
      }
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true });
    }
    console.log(outPath);
  } catch (e) {
    die(e.message);
  }
})();
