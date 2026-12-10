#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tool, wantsHelp } from '../../lib/env.mjs';
import { safeBoxes } from './frames.mjs';

const arg = (name, def) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : def; };

export function gridGuides(w, h, width) {
  if (h / w < 1.2) return null;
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
