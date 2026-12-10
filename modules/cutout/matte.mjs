#!/usr/bin/env node
/**
 * matte.mjs: cut the person out of a video, no green screen needed.
 *
 *   node matte.mjs <clip.mp4> [--out <clip>.alpha.mp4] [--engine auto|sam|local] [--keep "microphone, microphone stand"]
 *                  [--webm <clip>.cutout.webm] [--proof <proof.png> [--at 1,4,8]] [--client <slug>]
 *
 * Writes a gray matte video (white = the person). --webm also writes the footage with that matte as its alpha (VP9),
 * which is what the studio plays over a card. --proof writes a picture to check by eye: the frame with the person tinted
 * red where the matte has them, and the cutout alone on a checkerboard.
 *
 * Engines: sam = SAM 3 through ComfyUI on the GPU box (sharpest, keeps props you name with --keep); local = MediaPipe
 * on this computer (no card needed, softer at the hair); auto = sam when ComfyUI answers, else local.
 * The matte is refused (exit 3) when it loses the person for over half a second.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { wantsHelp, pythonBin } from '../../lib/env.mjs';
import { matteVideo, matteGaps, mergeAlpha } from './lib/matte.mjs';

const argv = process.argv.slice(2);
const HERE = path.dirname(fileURLToPath(import.meta.url));
if (wantsHelp(argv) || !argv.length) { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(2, 17).map((l) => l.replace(/^ \*\/? ?/, '')).join('\n')); process.exit(0); }
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i < 0 ? d : argv[i + 1]; };
const clip = argv.find((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
if (!clip || !fs.existsSync(clip)) { console.error(`no clip at ${clip}`); process.exit(1); }
const out = flag('out', clip.replace(/\.[^.]+$/, '') + '.alpha.mp4');
const subject = ['person', ...String(flag('keep', '')).split(',').map((x) => x.trim()).filter(Boolean)].join(', ');
const log = (m) => process.stderr.write(`[matte] ${m}\n`);

try {
  const r = await matteVideo(clip, out, { engine: flag('engine', 'auto'), subject, log });
  log(`${r.engine} matte -> ${out}`);
  const gaps = matteGaps(out);
  if (gaps.spans.length) { log(`refused: the matte loses the person at ${gaps.spans.map(([a, b]) => `${a} to ${b} s`).join(', ')} (${gaps.empty} of ${gaps.frames} frames empty)`); process.exit(3); }
  if (flag('webm')) { mergeAlpha(clip, out, flag('webm')); log(`cutout -> ${flag('webm')}`); }
  if (flag('proof')) {
    const at = String(flag('at', '1')).split(',');
    const p = spawnSync(pythonBin(), [path.join(HERE, 'matte-proof.py'), clip, out, flag('proof'), ...at], { encoding: 'utf8' });
    log(p.status === 0 ? `proof -> ${flag('proof')}` : `the proof picture failed: ${(p.stderr || '').trim().split('\n').pop()}`);
  }
  console.log(out);
} catch (e) { log(e.message); process.exit(1); }
