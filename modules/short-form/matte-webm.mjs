#!/usr/bin/env node
/**
 * matte-webm.mjs — the speaker as a transparent video layer (VP9 WebM with alpha) from a clip and its matte.
 *
 * The studio renderer plays this ABOVE a web card or photo so the picture sits behind the speaker, shoulder over it.
 * The matte is a grayscale video (white = the person): `pointing.py --matte` makes one locally with MediaPipe, or
 * drop in a better one from any segmenter as <base>.alpha.mp4.
 *
 * Usage: node matte-webm.mjs <base.mp4> <alpha.mp4> --out <slug>.person.webm [--crf 28]
 *        node matte-webm.mjs --check <alpha.mp4>   prints {frames, empty, spans} and exits 3 when the speaker goes missing
 *
 * The coverage check: a matte tracked from frame 1 can lose the speaker at the first jump cut and stay
 * empty for the rest of the clip; the cards then render ON him while everything reports "behind". Any stretch over
 * 0.5 s where the matte holds under 1% of the frame is refused, so the caller redoes it per frame (pointing.py --matte).
 */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tool, wantsHelp } from '../../lib/env.mjs';

const FFMPEG = tool('ffmpeg'), FFPROBE = tool('ffprobe');
const argv = process.argv.slice(2);
const USAGE = 'usage: matte-webm.mjs <base.mp4> <alpha.mp4> --out <slug>.person.webm [--crf 28]\n       matte-webm.mjs --check <alpha.mp4>';
if (wantsHelp(argv)) { console.log(USAGE); process.exit(0); }
const flag = (n, d) => { const i = argv.findIndex((x) => x === `--${n}` || x.startsWith(`--${n}=`)); if (i < 0) return d; const a = argv[i]; return a.includes('=') ? a.slice(n.length + 3) : argv[i + 1]; };
// the coverage of a matte, frame by frame, at 64x48: the stretches where the speaker is missing
export function matteGaps(alphaPath, fps = 30) {
  const raw = execFileSync(FFMPEG, ['-v', 'error', '-i', alphaPath, '-vf', 'scale=64:48,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 });
  const n = Math.floor(raw.length / (64 * 48)), spans = [];
  let start = -1, empty = 0;
  for (let f = 0; f <= n; f++) {
    let on = 0;
    if (f < n) for (let i = f * 3072; i < (f + 1) * 3072; i++) if (raw[i] > 128) on++;
    const miss = f < n && on / 3072 < 0.01;
    if (miss) { empty++; if (start < 0) start = f; }
    else if (start >= 0) { if ((f - start) / fps > 0.5) spans.push([+(start / fps).toFixed(2), +(f / fps).toFixed(2)]); start = -1; }
  }
  return { frames: n, empty, spans };
}
if (argv[0] === '--check') {
  const r = matteGaps(argv[1]);
  console.log(JSON.stringify(r));
  process.exit(r.spans.length ? 3 : 0);
}
const [base, alpha] = argv.filter((a) => !a.startsWith('--') && fs.existsSync(a));
const out = flag('out');
if (!base || !alpha || !out) { console.error(USAGE); process.exit(1); }
const [w, h] = execFileSync(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', base], { encoding: 'utf8' }).trim().split(',').map(Number);
const gaps = matteGaps(alpha);
if (gaps.spans.length) { console.error(`[cutout] refused: the matte loses the speaker for ${gaps.spans.map(([a, b]) => `${a}-${b}s`).join(', ')} (${gaps.empty} of ${gaps.frames} frames empty); redo it per frame with pointing.py --matte`); process.exit(3); }
const t0 = Date.now();
// the matte is grayscale (white = the speaker); alphamerge makes it the alpha of the footage; VP9 keeps the alpha for Chrome
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', base, '-i', alpha,
  '-filter_complex', `[1:v]scale=${w}:${h},format=gray[m];[0:v][m]alphamerge,format=yuva420p[v]`, '-map', '[v]', '-an',
  '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', String(flag('crf', 28)), '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4', '-auto-alt-ref', '0', out]);
process.stderr.write(`[cutout] ${out} (${((Date.now() - t0) / 1000).toFixed(0)}s)\n`);
console.log(out);
