#!/usr/bin/env node
/**
 * plate.mjs: background layers for cutout looks, painted sets and the parallax back layer.
 *
 *   node plate.mjs room <frame.png|video.mp4> --out plate.png [--at 8] [--mask alpha.png] [--engine auto|comfy|local]
 *        the empty room behind the person. From a video, the frame at --at seconds (default the middle, at most 8 s).
 *   node plate.mjs paint "<what to paint>" --out pic.png [--size 1920x1080] [--seed 1] [--image mine.png] [--client <slug>]
 *        a painted picture from words. --image uses your picture instead; with no GPU box, the brand colours' gradient.
 *   node plate.mjs restyle <photo> "<instruction>" --out pic.png [--size 1920x1080]
 *        a photo redrawn ("a loose watercolor painting of this room, no people"): the animatic's parallax back layer.
 *   node plate.mjs batch <jobs.json> --out-dir <dir> [--client <slug>]
 *        many paintings: jobs.json = [{ "name", "prompt", "w", "h", "seeds": [1, 2] }]; a picture already there is skipped.
 *   node plate.mjs gradient --out pic.png [--size 1920x1080] [--client <slug>]
 *
 * Without a GPU box nothing stops: room plates are filled on this computer (OpenCV), paintings fall back to --image or
 * the brand gradient (brand.colors.ink to brand.colors.accent_soft, or the defaults). Prints the output path.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { wantsHelp, tool, clientSlug, loadProject, projectGet } from '../../lib/env.mjs';
import { roomPlate, paintPicture, restyle, gradient } from './lib/plate.mjs';

const argv = process.argv.slice(2);
if (wantsHelp(argv) || !argv.length) { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(2, 20).map((l) => l.replace(/^ \*\/? ?/, '')).join('\n')); process.exit(0); }
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i < 0 ? d : argv[i + 1]; };
const pos = argv.filter((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
const [mode, a1, a2] = pos;
const log = (m) => process.stderr.write(`[plate] ${m}\n`);
const [W, H] = String(flag('size', '1920x1080')).split('x').map(Number);

async function brandColors() {
  try {
    if (!clientSlug()) return {};
    const p = await loadProject();
    return { from: projectGet(p, 'brand.colors.ink'), to: projectGet(p, 'brand.colors.accent_soft') || projectGet(p, 'brand.colors.accent') };
  } catch { return {}; }
}

try {
  let r;
  if (mode === 'room') {
    if (!a1 || !fs.existsSync(a1)) throw new Error('usage: plate.mjs room <frame|video> --out plate.png');
    let frame = a1, tmp = null;
    if (/\.(mp4|mov|m4v|mkv|webm)$/i.test(a1)) {
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-plate-'));
      const dur = Number(execFileSync(tool('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', a1], { encoding: 'utf8' }).trim()) || 2;
      frame = path.join(tmp, 'frame.png');
      execFileSync(tool('ffmpeg'), ['-v', 'error', '-y', '-ss', String(flag('at', Math.min(dur / 2, 8).toFixed(2))), '-i', a1, '-frames:v', '1', frame]);
    }
    r = await roomPlate(frame, flag('out'), { mask: flag('mask'), engine: flag('engine', 'auto'), log });
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  } else if (mode === 'paint') {
    r = await paintPicture(a1, flag('out'), { w: W, h: H, seed: Number(flag('seed', 1)), image: flag('image'), colors: await brandColors(), log });
  } else if (mode === 'restyle') {
    r = await restyle(a1, a2, flag('out'), { w: W, h: H, log });
  } else if (mode === 'gradient') {
    r = { out: gradient(flag('out'), { w: W, h: H, ...(await brandColors()) }), engine: 'gradient' };
  } else if (mode === 'batch') {
    const jobs = JSON.parse(fs.readFileSync(a1, 'utf8'));
    const dir = flag('out-dir', path.join(path.dirname(a1), 'paint'));
    const colors = await brandColors();
    for (const j of jobs) for (const seed of j.seeds || [1]) {
      const out = path.join(dir, `${j.name}-${seed}.png`);
      if (fs.existsSync(out)) { log(`have ${path.basename(out)}`); continue; }
      const x = await paintPicture(j.prompt, out, { w: j.w || 1152, h: j.h || 2048, seed, image: j.image, colors, log });
      log(`${x.engine} ${path.basename(out)}`);
    }
    r = { out: dir, engine: 'batch' };
  } else throw new Error(`unknown mode "${mode}" (room, paint, restyle, batch, gradient)`);
  if (!r.out) throw new Error('--out is needed');
  log(`made with: ${r.engine}`);
  console.log(r.out);
} catch (e) { console.error(`plate: ${e.message}`); process.exit(1); }
