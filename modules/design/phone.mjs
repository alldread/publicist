#!/usr/bin/env node
/**
 * phone.mjs: see the renders the size people see them. Every PNG in a render folder is shrunk to a
 * phone's width (390 points) and written next to it as <name>-phone.png, with guides drawn on:
 *   - stills and carousel slides: the profile grid crop (the grid shows the middle 3:4 of a 4:5 post),
 *     two thin lines, so nothing that matters sits in the strips that get cut
 *   - reel covers: the reels safe zone (top 14%, bottom 35%, the buttons column on the right) shaded
 *
 *   node phone.mjs <renderDir> [--width 390] [--no-guides]
 *
 * Read the result at 100%: if a line is hard to read here, it is hard to read on the phone. Needs ffmpeg.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tool, wantsHelp } from '../../lib/env.mjs';
import { safeBoxes } from './frames.mjs';

const arg = (name, def) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : def; };

/** Grid crop lines for a still of size w x h shown at `width`: the middle 3:4 stays on the grid. */
export function gridGuides(w, h, width) {
  if (h / w < 1.2) return null;                 // squares are not cropped
  const keep = (h * 3) / 4, side = ((w - keep) / 2 / w) * width;
  if (side < 1) return null;
  const x = Math.round(side);
  return `drawbox=x=${x}:y=0:w=2:h=ih:color=red@0.7:t=fill,drawbox=x=iw-${x + 2}:y=0:w=2:h=ih:color=red@0.7:t=fill`;
}

export function phonePreviews(dir, { width = 390, guides = true } = {}) {
  const ffmpeg = tool('ffmpeg'), ffprobe = tool('ffprobe');
  const out = [];
  for (const f of readdirSync(dir).filter((n) => /\.png$/i.test(n) && !/-(phone|sheet)\.png$/i.test(n))) {
    const src = join(dir, f);
    const [w, h] = execFileSync(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', src]).toString().trim().split(',').map(Number);
    const reel = h / w > 1.6;
    const g = guides ? (reel ? safeBoxes(width) : gridGuides(w, h, width)) : null;
    const dest = join(dir, f.replace(/\.png$/i, '-phone.png'));
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-i', src, '-vf', [`scale=${width}:-2:flags=lanczos`, g].filter(Boolean).join(','), dest]);
    out.push(dest);
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2];
  if (wantsHelp() || !dir || !existsSync(dir)) { console.log('usage: node phone.mjs <renderDir> [--width 390] [--no-guides]'); process.exit(dir ? 1 : 0); }
  const made = phonePreviews(dir, { width: Number(arg('--width', 390)), guides: !process.argv.includes('--no-guides') });
  console.log(`${made.length} phone preview(s) in ${dir}`);
}
