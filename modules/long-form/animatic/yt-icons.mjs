#!/usr/bin/env node
/**
 * yt-icons.mjs: custom line icons for the YouTube kit, made with ComfyUI on the GPU box. The kit's built in icons repeat
 * and miss ("equipment" got a box), so a video can have its own. One art style for every icon: a simple single weight
 * line pictogram, drawn by Z-Image Turbo, then traced by potrace into vector outlines so the kit can still draw it on
 * screen (outline draws, then the shape fills in the accent colour). Needs COMFY_URL or GPU_HOST, and potrace.
 *
 *   node yt-icons.mjs make "<subject>" [--name slug] [--seed N]     one icon -> <cache>/yt-icons/<slug>.{png,svg,json}
 *   node yt-icons.mjs batch <list.json>                                [{name, subject}] -> every icon not made yet
 *   node yt-icons.mjs retrace                                          trace every saved picture again, no GPU needed
 * The .json next to each svg holds the traced path data the kit reads (viewBox 0 0 100 100). Without a GPU box the
 * kit's built in icons are used (yt-kit-map.mjs iconFor).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tool } from '../../../lib/env.mjs';
import { ICON_CACHE } from './yt-kit-map.mjs';
import { textToImage, runToFile, comfyProblem } from '../../cutout/lib/comfy.mjs';

const OUT = ICON_CACHE();
const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

// the one style (kept word for word so every icon matches)
const STYLE = 'A single minimal line icon, a clean pictogram drawn with one uniform thick black stroke, rounded line ends and corners, '
  + 'simple geometric shapes, outline only with no fill, no shading, no gradients, no texture, centered with a generous empty margin, no frame, no border, no corner brackets, no circle around it, the isolated object only with nothing else in the image, '
  + 'pure white background, flat vector style like a modern UI icon set, no text, no letters, no numbers, no logos. The icon shows: ';

async function generate(subject, name, seed) {
  const problem = await comfyProblem();
  if (problem) throw new Error(`making icons needs ComfyUI: ${problem}`);
  return runToFile(textToImage(STYLE + subject, { w: 1024, h: 1024, seed, prefix: `yt-icons/${name}` }), path.join(OUT, `${name}.png`), { label: `the icon ${name}`, match: /\.png$/i });
}

// corner brackets the model sometimes draws around an icon (a "scan" frame): small separate shapes sitting in a corner,
// away from the art. Found by flood fill on the bitmap and erased before tracing.
function debracket(pbm) {
  const buf = fs.readFileSync(pbm);
  let i = 0, nl = 0; while (nl < 2) { if (buf[i++] === 10) nl++; }
  const W = 512, row = W / 8, at = (x, y) => (buf[i + y * row + (x >> 3)] >> (7 - (x & 7))) & 1;
  const seen = new Uint8Array(W * W), comps = [];
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    if (seen[y * W + x] || !at(x, y)) continue;
    const px = [], st = [[x, y]]; seen[y * W + x] = 1;
    let x0 = x, x1 = x, y0 = y, y1 = y;
    while (st.length) {
      const [a, b] = st.pop(); px.push(a, b);
      if (a < x0) x0 = a; if (a > x1) x1 = a; if (b < y0) y0 = b; if (b > y1) y1 = b;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const c = a + dx, d = b + dy;
        if (c < 0 || d < 0 || c >= W || d >= W || seen[d * W + c] || !at(c, d)) continue;
        seen[d * W + c] = 1; st.push([c, d]);
      }
    }
    comps.push({ px, x0, x1, y0, y1, n: px.length / 2 });
  }
  if (comps.length < 2) return 0;
  const main = comps.reduce((a, b) => (b.n > a.n ? b : a));
  let erased = 0;
  for (const c of comps) {
    if (c === main) continue;
    const cx = (c.x0 + c.x1) / 2, cy = (c.y0 + c.y1) / 2;
    const inCorner = (cx < W * 0.4 || cx > W * 0.6) && (cy < W * 0.4 || cy > W * 0.6) && c.x1 - c.x0 < W * 0.25 && c.y1 - c.y0 < W * 0.25
      && (c.x0 < W * 0.3 || c.x1 > W * 0.7) && (c.y0 < W * 0.3 || c.y1 > W * 0.7);
    const lShape = c.n < (c.x1 - c.x0 + 1) * (c.y1 - c.y0 + 1) * 0.45;   // thin: an L, not a solid dot
    if (inCorner && lShape && c.n < W * W * 0.02) {
      for (let k = 0; k < c.px.length; k += 2) { const x = c.px[k], y = c.px[k + 1]; buf[i + y * row + (x >> 3)] &= ~(0x80 >> (x & 7)); }
      erased++;
    }
  }
  fs.writeFileSync(pbm, buf);
  return erased;
}

// trace: black lines on white -> vector outlines, scaled into a 100 by 100 box with the art centered
function trace(png, name) {
  const pbm = path.join(OUT, `${name}.pbm`), svg = path.join(OUT, `${name}.svg`);
  execFileSync(tool('ffmpeg'), ['-v', 'error', '-y', '-i', png, '-vf', 'format=gray,lutyuv=y=if(lt(val\\,140)\\,0\\,255),scale=512:512', '-pix_fmt', 'monob', pbm]);
  debracket(pbm);
  execFileSync('potrace', ['-s', '-o', svg, '--turdsize', '12', '--alphamax', '1.1', '--opttolerance', '0.4', pbm]);
  const s = fs.readFileSync(svg, 'utf8');
  const tf = (s.match(/<g transform="([^"]+)"/) || [])[1] || '';
  const paths = [...s.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1].replace(/\s+/g, ' ').trim());
  // potrace writes translate(0,H) scale(0.1,-0.1): keep that transform, the kit wraps it in a 100 box
  // the art's own box (plus a little room), so every icon fills its tile the same way
  const buf = fs.readFileSync(pbm); let i = 0, nl = 0; while (nl < 2) { if (buf[i++] === 10) nl++; }
  let x0 = 512, y0 = 512, x1 = 0, y1 = 0;
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) if (buf[i + y * 64 + (x >> 3)] & (0x80 >> (x & 7))) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const side = Math.max(x1 - x0, y1 - y0) * 1.08 + 8, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const json = { name, transform: tf, viewBox: `${(cx - side / 2).toFixed(1)} ${(cy - side / 2).toFixed(1)} ${side.toFixed(1)} ${side.toFixed(1)}`, paths };
  fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(json));
  return json;
}

// a frame drawn around the icon: ink in at least three of the four corner squares (a real icon keeps its margin); P4 bitmap
function framed(name) {
  const buf = fs.readFileSync(path.join(OUT, `${name}.pbm`));
  let i = 0, nl = 0; while (nl < 2) { if (buf[i++] === 10) nl++; }   // header: "P4\n512 512\n"
  const W = 512, row = W / 8, c = Math.round(W * 0.2), cnt = [0, 0, 0, 0];
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const q = x < c ? 0 : x >= W - c ? 1 : -1, r = y < c ? 0 : y >= W - c ? 1 : -1;
    if (q < 0 || r < 0) continue;
    if (buf[i + y * row + (x >> 3)] & (0x80 >> (x & 7))) cnt[q + 2 * r]++;
  }
  return cnt.filter((v) => v > 40).length >= 3;
}

async function make(subject, name, seed) {
  fs.mkdirSync(OUT, { recursive: true });
  let png, tries = 0;
  for (;;) {
    png = await generate(subject, name, seed + tries * 101);
    trace(png, name);
    if (!framed(name) || ++tries >= 5) break;
    console.log(`  ${name}: drew a frame, again (seed ${seed + tries * 101})`);
  }
  const j = trace(png, name);
  console.log(`ok ${name}: ${j.paths.length} paths`);
  return j;
}

const cmd = argv[0];
if (cmd === 'make') {
  const subject = argv[1];
  await make(subject, flag('name', slug(subject)), Number(flag('seed', 7)));
} else if (cmd === 'batch') {
  const list = JSON.parse(fs.readFileSync(argv[1], 'utf8'));
  for (const it of list) {
    const name = it.name || slug(it.subject);
    if (!argv.includes('--force') && fs.existsSync(path.join(OUT, `${name}.json`))) { console.log(`have ${name}`); continue; }
    await make(it.subject, name, Number(it.seed ?? flag('seed', 7)));
  }
} else if (cmd === 'retrace') {
  // trace every icon again from its saved picture (after a change to the tracing), no GPU needed
  for (const f of fs.readdirSync(OUT).filter((x) => x.endsWith('.png'))) { const n = f.replace(/\.png$/, ''); const j = trace(path.join(OUT, f), n); console.log(`retraced ${n}: ${j.paths.length} paths`); }
} else {
  console.error('usage: yt-icons.mjs make "<subject>" [--name slug] [--seed N] | batch <list.json> [--force]');
  process.exit(1);
}
