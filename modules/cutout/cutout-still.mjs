#!/usr/bin/env node
/**
 * cutout-still.mjs: cut the person (or a product) out of one picture, to a transparent PNG.
 *
 *   node cutout-still.mjs <imagePathOrUrl> --out <file.png> [--engine auto|rembg|sam] [--subject "person"]
 *
 * Engines:
 *   rembg  on this computer (the rembg package in the social-machine python; its model, about 170 MB, downloads once)
 *   sam    SAM 3 through ComfyUI on the GPU box: a tight cutout of what --subject names (best for people; a video matte
 *          made for motion keeps a strip of the room beside the head, which shows on a still)
 *   auto   sam when ComfyUI answers, else rembg (the default)
 * Prints the output path.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { wantsHelp } from '../../lib/env.mjs';
import { cutoutStill } from './lib/still.mjs';

const argv = process.argv.slice(2);
if (wantsHelp(argv) || !argv.length) { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(2, 14).map((l) => l.replace(/^ \*\/? ?/, '')).join('\n')); process.exit(0); }
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i < 0 ? d : argv[i + 1]; };
const src = argv.find((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
const out = flag('out');
if (!src || !out) { console.error('usage: cutout-still.mjs <imageUrlOrPath> --out <png> [--engine auto|rembg|sam]'); process.exit(1); }

let input = src, tmp = null;
if (/^https?:\/\//.test(src)) {
  const res = await fetch(src, { headers: { 'User-Agent': 'social-machine' } });
  if (!res.ok) { console.error(`download HTTP ${res.status}`); process.exit(1); }
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-cut-'));
  input = path.join(tmp, `src${path.extname(new URL(src).pathname) || '.png'}`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(input));
}
try {
  const r = await cutoutStill(input, out, { engine: flag('engine', 'auto'), subject: flag('subject', 'person'), log: (m) => process.stderr.write(`[cutout] ${m}\n`) });
  process.stderr.write(`[cutout] ${r.engine}\n`);
  console.log(out);
} catch (e) {
  console.error(`cutout failed: ${e.message}`);
  process.exitCode = 1;
} finally { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); }
