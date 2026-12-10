#!/usr/bin/env node
/**
 * frames.mjs: pull frames out of a rendered reel and lay them out as one contact sheet, so a person
 * (or Claude) can look at the whole reel in one picture before anyone approves it.
 *
 *   node frames.mjs <reel.mp4> [--at 0,0.5,3,8] [--every 2] [--width 270] [--cols 5] [--out sheet.png]
 *
 * Defaults: frame 0 and 0.5 s (the hook has to be moving at frame 0), then one every 2 seconds, and
 * the last frame. Each tile carries the reels safe zone as a faint band (top 14%, bottom 35%) unless
 * --no-safe. Needs ffmpeg.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { tool, wantsHelp } from '../../lib/env.mjs';

const arg = (name, def) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : def; };

export function frameTimes(duration, { at, every = 2 } = {}) {
  if (at) return at.split(',').map(Number).filter((t) => t >= 0 && t <= duration);
  const ts = [0, 0.5];
  for (let t = every; t < duration - 0.3; t += every) ts.push(Math.round(t * 100) / 100);
  ts.push(Math.max(0, Math.round((duration - 0.1) * 100) / 100));
  return [...new Set(ts)];
}

/** The ffmpeg drawbox filters that shade the reels safe zone on a tile of the given width. */
export function safeBoxes(width, safe = { top: 0.14, bottom: 0.35, right: 150 }) {
  const h = Math.round(width * 1920 / 1080), r = Math.round((safe.right / 1080) * width);
  return [
    `drawbox=x=0:y=0:w=iw:h=${Math.round(h * safe.top)}:color=red@0.18:t=fill`,
    `drawbox=x=0:y=${Math.round(h * (1 - safe.bottom))}:w=iw:h=${Math.round(h * safe.bottom)}:color=red@0.18:t=fill`,
    `drawbox=x=iw-${r}:y=${Math.round(h * safe.top)}:w=${r}:h=${Math.round(h * (1 - safe.top - safe.bottom))}:color=red@0.10:t=fill`,
  ].join(',');
}

export function contactSheet(mp4, { at, every = 2, width = 270, cols = 5, out, safe = true } = {}) {
  const ffmpeg = tool('ffmpeg'), ffprobe = tool('ffprobe');
  const duration = Number(execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp4]).toString().trim());
  const times = frameTimes(duration, { at, every });
  const dir = mkdtempSync(join(tmpdir(), 'sm-frames-'));
  const tiles = times.map((t, i) => {
    const f = join(dir, `f${String(i).padStart(3, '0')}.png`);
    const vf = [`scale=${width}:-2`, safe ? safeBoxes(width) : null].filter(Boolean).join(',');
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-ss', String(t), '-i', mp4, '-frames:v', '1', '-vf', vf, f]);
    return f;
  });
  const rows = Math.ceil(tiles.length / cols);
  const dest = out || join(dirname(mp4), basename(mp4).replace(/\.mp4$/i, '') + '-sheet.png');
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-framerate', '1', '-i', join(dir, 'f%03d.png'), '-vf', `tile=${cols}x${rows}:padding=8:color=white`, '-frames:v', '1', dest]);
  return { sheet: dest, times, duration };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (wantsHelp() || !process.argv[2] || !existsSync(process.argv[2])) {
    console.log('usage: node frames.mjs <reel.mp4> [--at 0,0.5,3] [--every 2] [--width 270] [--cols 5] [--out sheet.png] [--no-safe]');
    process.exit(process.argv[2] ? 1 : 0);
  }
  const r = contactSheet(process.argv[2], { at: arg('--at'), every: Number(arg('--every', 2)), width: Number(arg('--width', 270)), cols: Number(arg('--cols', 5)), out: arg('--out'), safe: !process.argv.includes('--no-safe') });
  console.log(`${r.sheet} (${r.times.length} frames of ${r.duration.toFixed(2)} s: ${r.times.join(', ')})`);
}
