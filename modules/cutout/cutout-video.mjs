#!/usr/bin/env node
/**
 * cutout-video.mjs: the person as a transparent video layer (VP9 WebM with alpha) from a clip and its matte.
 *
 * The studio plays this ABOVE a web card or photo so the picture sits behind the person, with a shoulder over it.
 * The matte comes from matte.mjs (SAM 3 on the GPU box, or MediaPipe on this computer).
 *
 * Usage: node cutout-video.mjs <base.mp4> <alpha.mp4> --out <name>.cutout.webm [--crf 28]
 *        node cutout-video.mjs --check <alpha.mp4>   prints {frames, empty, spans} and exits 3 when the person goes missing
 *
 * The coverage check: a matte tracked from frame 1 can lose the person at the first jump cut and stay empty for the rest
 * of the clip; the cards then render ON the person while everything reports "behind". Any stretch over 0.5 s where the
 * matte holds under 1% of the frame is refused, so the caller redoes it frame by frame (matte.mjs --engine local).
 */
import fs from 'node:fs';
import { wantsHelp } from '../../lib/env.mjs';
import { matteGaps, mergeAlpha } from './lib/matte.mjs';

const argv = process.argv.slice(2);
if (wantsHelp(argv)) { console.log('usage: cutout-video.mjs <base.mp4> <alpha.mp4> --out <name>.cutout.webm [--crf 28] | --check <alpha.mp4>'); process.exit(0); }
const flag = (n, d) => { const i = argv.findIndex((x) => x === `--${n}` || x.startsWith(`--${n}=`)); if (i < 0) return d; const a = argv[i]; return a.includes('=') ? a.slice(n.length + 3) : argv[i + 1]; };
if (argv[0] === '--check') {
  const r = matteGaps(argv[1]);
  console.log(JSON.stringify(r));
  process.exit(r.spans.length ? 3 : 0);
}
const [base, alpha] = argv.filter((a) => !a.startsWith('--') && fs.existsSync(a));
const out = flag('out');
if (!base || !alpha || !out) { console.error('usage: cutout-video.mjs <base.mp4> <alpha.mp4> --out <name>.cutout.webm'); process.exit(1); }
const gaps = matteGaps(alpha);
if (gaps.spans.length) { console.error(`[cutout] refused: the matte loses the person for ${gaps.spans.map(([a, b]) => `${a}-${b}s`).join(', ')} (${gaps.empty} of ${gaps.frames} frames empty); redo it with matte.mjs --engine local`); process.exit(3); }
const t0 = Date.now();
mergeAlpha(base, alpha, out, { crf: Number(flag('crf', 28)) });
process.stderr.write(`[cutout] ${out} (${((Date.now() - t0) / 1000).toFixed(0)}s)\n`);
console.log(out);
