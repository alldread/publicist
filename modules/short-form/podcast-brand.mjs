#!/usr/bin/env node
/**
 * podcast-brand.mjs — brand a composed 1080x1920 podcast clip as a "framed card":
 * the video is inset with ROUNDED corners on a background mat, wrapped by a single
 * accent border, with the show logo top-left (optional) and a topic lower third that is
 * FULLY VISIBLE FROM FRAME 0 (fast scrollers never see a hook that fades in) and swipes away
 * after a few seconds.
 *
 * Everything that names the show comes from the client's brand.yaml (see brandConfig below):
 *   show_card.label (else sources.podcast.name), show_card.handle (else handles.instagram),
 *   show_card.logo (a PNG path, relative to the project folder; optional), brand.colors.accent,
 *   brand.fonts.hook (the topic) and brand.fonts.body (label and handle pill).
 * Flags override the brand file for one run.
 *
 * Usage:
 *   node podcast-brand.mjs --input <mp4> --topic "Your first sales hire" [--client <slug>] \
 *     [--mat blur|dark|gold] [--out <mp4>] [--logo <png>] [--accent EBB94A] \
 *     [--label "<show name>"] [--handle @handle] [--life 5.6] [--slide 0] [--dur <sec>]
 *   --slide N   seconds of fade/slide-in for the lower third. 0 (default) = on from frame 0;
 *               0.45 gives the old swoop in.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { tool, wantsHelp, clientSlug, loadProject, projectGet } from '../../lib/env.mjs';
const execFileP = promisify(execFile);

const USAGE = 'usage: podcast-brand.mjs --input <mp4> --topic "<topic>" [--client <slug>] [--mat blur|dark|gold] [--out <mp4>] [--logo <png>] [--accent HEX] [--label "<show>"] [--handle @h] [--life 5.6] [--slide 0] [--dur <sec>]';

/** A Google Fonts css2 family parameter for a face name ("DM Serif Display" -> "DM+Serif+Display"). */
export const gfFamily = (name) => String(name).trim().replace(/\s+/g, '+');

/**
 * The show card's look for one client, from brand.yaml. Pure: no file reads beyond the logo
 * existence check, so tests can call it with a parsed project.
 */
export function brandConfig(project, over = {}) {
  const get = (k, d) => projectGet(project, k, d);
  const logoRaw = over.logo || get('show_card.logo', '');
  let logo = null;
  if (logoRaw) {
    const p = String(logoRaw).replace(/^~(?=\/|$)/, os.homedir());
    logo = path.isAbsolute(p) || !project ? p : path.join(project.dir, p);
  }
  const accent = '#' + String(over.accent || get('brand.colors.accent', '#EBB94A')).replace(/^#/, '');
  return {
    label: String(over.label || get('show_card.label', '') || get('sources.podcast.name', '') || 'Podcast'),
    handle: String(over.handle || get('show_card.handle', '') || get('handles.instagram', '') || ''),
    logo,
    accent,
    topicFont: String(get('brand.fonts.hook', 'Fraunces')),
    bodyFont: String(get('brand.fonts.body', 'Inter')),
    host: String(get('sources.podcast.host', '')),
  };
}

/** The plan.card block the studio renderer's card look reads. */
export function cardBlock(cfg, topic, lifeS = 5.6) {
  return { topic: String(topic), label: cfg.label, handle: cfg.handle, lifeS: Number(lifeS), logo: cfg.logo && fs.existsSync(cfg.logo) ? cfg.logo : null };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) await main();

async function main() {
const FFMPEG = tool('ffmpeg');
const argv = process.argv.slice(2);
if (wantsHelp(argv)) { console.log(USAGE); process.exit(0); }
const flag = (n, d) => { const i = argv.findIndex(x => x === `--${n}` || x.startsWith(`--${n}=`)); if (i < 0) return d; const a = argv[i]; return a.includes('=') ? a.slice(n.length + 3) : argv[i + 1]; };

const input = flag('input');
const topic = flag('topic');
if (!input || !topic) { console.error(USAGE); process.exit(1); }
const CLIENT = clientSlug(argv);
const project = CLIENT ? await loadProject(CLIENT) : null;
const cfg = brandConfig(project, { logo: flag('logo'), accent: flag('accent'), label: flag('label'), handle: flag('handle') });
const { chromium } = await import('playwright');
const mat = flag('mat', 'blur');           // blur | dark | gold
const out = flag('out', input.replace(/\.mp4$/i, '') + `-${mat}.mp4`);
const logo = cfg.logo;
const accent = cfg.accent;
const label = cfg.label;
const handle = cfg.handle;
const LIFE = Number(flag('life', 5.6));
const dur = flag('dur');                    // optional: trim output to N seconds (for samples)
const fps = 30;
const W = 1080, H = 1920;
const SLIDE = Number(flag('slide', 0)), OUT_T = 0.6;   // --slide 0 = visible at t=0 (default); 0.45 = the old swoop
// framed card geometry (keeps the 9:16 video aspect; uniform-ish margin).
// FLUSH BY CONSTRUCTION: the video is scaled to the
// border's OUTER rect (INW x INH at X0,Y0) and the 12px accent stroke is drawn ON TOP of
// its outer edge, so the video meets the stroke's inner edge with zero mat gap and the
// visible corner radius equals the border's inner radius (R - BORDER). Do NOT inset the
// video by the stroke width; the underlap is what makes seams impossible. If a "mat
// ring" ever shows inside the border, the ring is baked into the INPUT, not this geometry.
const INW = 992, INH = 1764, X0 = 44, Y0 = Math.round((H - INH) / 2); // 78
const R = 44, BORDER = 12;
const DARK = '0x14130f';

if (!fs.existsSync(input)) { console.error('input not found: ' + input); process.exit(1); }
const hasLogo = Boolean(logo && fs.existsSync(logo));
if (logo && !hasLogo) console.error(`[brand] logo not found (${logo}); branding without it`);
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'podbrand-'));
const browser = await chromium.launch();

// ---- 1. lower-third frames -> alpha mov ----
const LT_HTML = `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=${gfFamily(cfg.topicFont)}:wght@600;700&family=${gfFamily(cfg.bodyFont)}:wght@600;700&display=swap" rel="stylesheet">
<style>*{margin:0;box-sizing:border-box}html,body{width:${W}px;height:${H}px;background:transparent;overflow:hidden;font-family:'${cfg.bodyFont}',sans-serif}
#lt{position:absolute;inset:0}
#grad{position:absolute;left:${X0}px;right:${X0}px;bottom:${Y0}px;height:540px;background:linear-gradient(to top, rgba(10,14,17,.92) 16%, rgba(10,14,17,0));border-radius:0 0 ${R}px ${R}px}
#wrap{position:absolute;left:${X0+44}px;right:${X0+44}px;bottom:${Y0+70}px;display:flex;flex-direction:column;align-items:flex-start;gap:18px}
#label{font-weight:700;font-size:32px;letter-spacing:5px;text-transform:uppercase;color:${accent}}
#topic{font-family:'${cfg.topicFont}',Georgia,serif;font-weight:600;font-size:70px;line-height:1.08;color:#fff;text-shadow:0 2px 14px rgba(0,0,0,.5)}
#pill{font-weight:600;font-size:28px;color:#15130d;background:${accent};padding:10px 22px;border-radius:999px}
</style></head><body><div id="lt"><div id="grad"></div><div id="wrap">
<div id="label">${esc(label)}</div><div id="topic">${esc(topic)}</div>${handle ? `<div id="pill">${esc(handle)}</div>` : ''}</div></div>
<script>const LIFE=${LIFE},SLIDE=${SLIDE},OUT=${OUT_T},lt=document.getElementById('lt');
function render(t){let op=1,ty=0;if(t<SLIDE){const p=t/SLIDE;op=p;ty=120*(1-p);}else if(t>LIFE-OUT){const p=Math.min(1,(t-(LIFE-OUT))/OUT);op=1-p;ty=-40*p+0;ty=120*p;}lt.style.opacity=op;lt.style.transform='translateY('+ty+'px)';}
window.__render=render;</script></body></html>`;
{
  const f = path.join(tmp, 'lt.html'); fs.writeFileSync(f, LT_HTML);
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  await page.goto('file://' + f, { waitUntil: 'load' }); await page.evaluate(() => document.fonts.ready);
  const frames = Math.ceil(LIFE * fps);
  for (let i = 0; i < frames; i++) { await page.evaluate(t => window.__render(t), i / fps); await page.screenshot({ path: path.join(tmp, `lt-${String(i).padStart(5, '0')}.png`), omitBackground: true }); }
  await page.close();
}
const ltMov = path.join(tmp, 'lt.mov');
await execFileP(FFMPEG, ['-y', '-framerate', String(fps), '-i', path.join(tmp, 'lt-%05d.png'), '-c:v', 'qtrle', '-pix_fmt', 'argb', ltMov, '-loglevel', 'error'], { maxBuffer: 1 << 26 });

// ---- 2. rounded-rect MASK png (white rrect on black, inset size) ----
const maskPng = path.join(tmp, 'mask.png');
{
  const f = path.join(tmp, 'mask.html');
  fs.writeFileSync(f, `<!doctype html><html><head><meta charset="utf-8"><style>*{margin:0}html,body{width:${INW}px;height:${INH}px;background:#000;overflow:hidden}#r{width:${INW}px;height:${INH}px;background:#fff;border-radius:${R}px}</style></head><body><div id="r"></div></body></html>`);
  const page = await browser.newPage({ viewport: { width: INW, height: INH }, deviceScaleFactor: 1 });
  await page.goto('file://' + f, { waitUntil: 'load' });
  await page.screenshot({ path: maskPng });
  await page.close();
}

// ---- 3. accent FRAME border png (transparent, single rounded stroke + soft shadow) ----
const framePng = path.join(tmp, 'frame.png');
{
  const f = path.join(tmp, 'frame.html');
  fs.writeFileSync(f, `<!doctype html><html><head><meta charset="utf-8"><style>*{margin:0;box-sizing:border-box}html,body{width:${W}px;height:${H}px;background:transparent;overflow:hidden}
#fr{position:absolute;left:${X0}px;top:${Y0}px;width:${INW}px;height:${INH}px;border:${BORDER}px solid ${accent};border-radius:${R}px;box-shadow:0 10px 34px rgba(0,0,0,.34)}</style></head><body><div id="fr"></div></body></html>`);
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  await page.goto('file://' + f, { waitUntil: 'load' });
  await page.screenshot({ path: framePng, omitBackground: true });
  await page.close();
}
await browser.close();

// ---- 4. composite ----
// backdrop per mat: blur = darkened blurred zoom; dark/gold (or accent) = solid fill from the frame.
const bgFilter = mat === 'blur'
  ? `[vbg]scale=${W/4}:${H/4},gblur=sigma=12,eq=brightness=-0.10:saturation=0.92,scale=${W}:${H},setsar=1[bg]`
  : `[vbg]drawbox=x=0:y=0:w=iw:h=ih:t=fill:c=${(mat === 'gold' || mat === 'accent') ? accent.replace('#','0x') : DARK}[bg]`;

const fc =
  `[0:v]split=2[vbg][vins];` +
  bgFilter + `;` +
  `[vins]scale=${INW}:${INH},setsar=1,format=rgba[ins];` +
  `[3:v]format=gray[mask];` +
  `[ins][mask]alphamerge[rnd];` +
  `[bg][rnd]overlay=${X0}:${Y0}[c1];` +
  `[c1][2:v]overlay=0:0:enable='between(t,0,${LIFE})':eof_action=pass[c2];` +
  (hasLogo ? `[1:v]scale=132:-1[lg];[c2][lg]overlay=${X0+22}:${Y0+22}[c3];` : `[c2]null[c3];`) +
  `[c3][4:v]overlay=0:0[outv]`;

// input 1 is the logo; with no logo a 1x1 transparent color source holds its place so the indexes stay put
const logoIn = hasLogo ? ['-i', logo] : ['-f', 'lavfi', '-i', 'color=c=black@0:s=2x2:d=1'];
const args = ['-y', '-i', input, ...logoIn, '-i', ltMov, '-i', maskPng, '-i', framePng,
  '-filter_complex', fc, '-map', '[outv]', '-map', '0:a?'];
if (dur) args.push('-t', String(dur));
args.push('-c:v', 'libx264', '-profile:v', 'high', '-level', '4.2', '-pix_fmt', 'yuv420p', '-crf', '18',
  '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out, '-loglevel', 'error');
console.log(`[brand] mat=${mat} -> compositing...`);
await execFileP(FFMPEG, args, { maxBuffer: 1 << 26 });
await fsp.rm(tmp, { recursive: true, force: true });
console.log(out);
}
