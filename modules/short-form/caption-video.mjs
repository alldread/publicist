#!/usr/bin/env node
/**
 * caption-video.mjs — render a transparent 1080x1920 IG karaoke caption track.
 *
 * Shows a few words at a time in a bold sans, highlights the active word (amber),
 * and positions the band by layout: the seam (~y880) during SPLIT so it doesn't cover
 * a face, the lower third during SOLO. Output is an alpha .mov the compositor overlays
 * once. Frames rendered via Playwright (this ffmpeg may have no drawtext or libass).
 *
 * Usage: caption-video.mjs --words words.json --layout layout.json --dur <sec> --out cap.mov [--fps 15] [--size 66] [--max-words 4] [--client <slug>]
 *   --client: the active word takes brand.colors.accent and the font brand.fonts.caption from that client's brand.yaml
 *   words.json:  [{word,start,end}]
 *   layout.json: [{split:bool, s, e}]   (split=true -> seam; false -> bottom)
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tool, wantsHelp, clientSlug, loadProject, projectGet } from '../../lib/env.mjs';
const execFileP = promisify(execFile);
const FFMPEG = tool('ffmpeg');

const argv = process.argv.slice(2);
if (wantsHelp(argv) || !argv.length) { console.log('usage: caption-video.mjs --words words.json --layout layout.json --dur <sec> --out cap.mov [--fps 15] [--size 66] [--max-words 4] [--client <slug>]'); process.exit(argv.length ? 0 : 1); }
const { chromium } = await import('playwright');
let ACCENT = '#f0b429', CAP_FONT = 'Montserrat';
if (clientSlug(argv)) { const pj = await loadProject(clientSlug(argv)); ACCENT = projectGet(pj, 'brand.colors.accent', ACCENT); CAP_FONT = projectGet(pj, 'brand.fonts.caption', CAP_FONT); }
const flag = (n, d) => { const i = argv.findIndex(x => x === `--${n}` || x.startsWith(`--${n}=`)); if (i < 0) return d; const a = argv[i]; return a.includes('=') ? a.slice(n.length + 3) : argv[i + 1]; };
const words = JSON.parse(fs.readFileSync(flag('words'), 'utf8'));
const layout = JSON.parse(fs.readFileSync(flag('layout'), 'utf8'));
const dur = Number(flag('dur'));
const out = flag('out');
const fps = Number(flag('fps', 15));
const SIZE = Number(flag('size', 66));   // --size <px>: karaoke word size (66 default; 84 reads better on the show card clips)
const MAXW = Number(flag('max-words', 4));   // --max-words <n>: words per karaoke group (4 at 66px; 3 at 84px so a group stays on one line, "too many words on the screen at once")
const W = 1080, H = 1920;

// layout lookup
function isSplit(t) { const s = layout.find(l => t >= l.s && t < l.e); return s ? !!s.split : false; }

// a word that closes a sentence (. ? !), not an abbreviation or initials; same rule as the studio's plan-core.js
const endsSentence = (word) => { const t = String(word || '').trim().replace(/["'“”‘’)\]]+$/, ''); return /[?!]$/.test(t) || (/\.$/.test(t) && !/^(mr|mrs|ms|dr|st|jr|sr|vs|inc|co|corp|ltd|llc|no|approx)\.$/i.test(t) && !/^([a-z]\.){2,}$/i.test(t)); };
// build groups: <=4 words, break on >0.6s gap, a sentence end, or a layout change between words
const groups = [];
let cur = null;
for (let i = 0; i < words.length; i++) {
  const w = words[i];
  const brk = !cur || cur.words.length >= MAXW ||
    (w.start - cur.words[cur.words.length - 1].end > 0.6) ||
    endsSentence(cur.words[cur.words.length - 1].word) ||   // a group ends with its sentence (2026-12-08)
    (isSplit(w.start) !== isSplit(cur.words[0].start));
  if (brk) { cur = { words: [w], start: w.start, end: w.end }; groups.push(cur); }
  else { cur.words.push(w); cur.end = w.end; }
}

const HTML = `<!doctype html><html><head><meta charset="utf-8">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=${encodeURIComponent(CAP_FONT).replace(/%20/g, '+')}:wght@800;900&display=swap" rel="stylesheet">
<style>
*{margin:0;box-sizing:border-box}
html,body{width:${W}px;height:${H}px;background:transparent;overflow:hidden}
#band{position:absolute;left:90px;width:900px;display:flex;flex-wrap:wrap;justify-content:center;gap:0 18px;
  font-family:'${CAP_FONT}',sans-serif;font-weight:900;font-size:${SIZE}px;line-height:1.18;text-align:center;
  transition:none}
.w{color:#fff;-webkit-text-stroke:2px #000;
  text-shadow:0 4px 16px rgba(0,0,0,.9),0 2px 3px rgba(0,0,0,1);paint-order:stroke fill;text-transform:none}
.w.on{color:${ACCENT}}
</style></head><body><div id="band"></div>
<script>
const GROUPS=${JSON.stringify(groups)};
const band=document.getElementById('band');
function layoutSplit(t){ const L=${JSON.stringify(layout)}; const s=L.find(l=>t>=l.s&&t<l.e); return s?!!s.split:false; }
function render(t){
  // active group = last group whose start <= t (held until next starts)
  let g=null; for(const x of GROUPS){ if(x.start<=t+0.05) g=x; else break; }
  if(!g || t>g.end+1.2){ band.innerHTML=''; return; }
  band.innerHTML=g.words.map(w=>{
    const on = t>=w.start-0.03 && t<=w.end+0.03;
    return '<span class="w'+(on?' on':'')+'">'+w.word.trim().replace(/[<>&]/g,'')+'</span>';
  }).join('');
  // position: seam (~center) during split, lower third during solo
  const split=layoutSplit(t);
  const top = split ? 800 : 1380;
  band.style.top = top+'px';
}
window.__render=render;
</script></body></html>`;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'capvid-'));
const htmlFile = path.join(tmp, 'cap.html');
fs.writeFileSync(htmlFile, HTML);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
await page.goto('file://' + htmlFile, { waitUntil: 'load' });
await page.evaluate(() => document.fonts.ready);
const frames = Math.ceil(dur * fps);
for (let f = 0; f < frames; f++) {
  const t = f / fps;
  await page.evaluate(tt => window.__render(tt), t);
  await page.screenshot({ path: path.join(tmp, `f-${String(f).padStart(5, '0')}.png`), omitBackground: true });
}
await browser.close();

// frames -> alpha mov (qtrle preserves alpha)
await execFileP(FFMPEG, ['-y', '-framerate', String(fps), '-i', path.join(tmp, 'f-%05d.png'),
  '-c:v', 'qtrle', '-pix_fmt', 'argb', out, '-loglevel', 'error'], { maxBuffer: 1 << 26 });
await fsp.rm(tmp, { recursive: true, force: true });
console.log(out);
