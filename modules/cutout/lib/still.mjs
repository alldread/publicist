// still.mjs: a transparent PNG of the person in one picture (rembg on this computer, or SAM 3 through ComfyUI).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { tool, pythonBin } from '../../../lib/env.mjs';
import { upload, runToFile, stillMask, comfyProblem } from './comfy.mjs';

/** The rembg command next to the social-machine python (installed from modules/cutout/requirements.txt). */
export function rembgBin() {
  const b = path.join(path.dirname(pythonBin()), 'rembg');
  return fs.existsSync(b) ? b : null;
}

export function rembg(input, out) {
  const bin = rembgBin();
  const r = bin ? spawnSync(bin, ['i', input, out], { encoding: 'utf8', maxBuffer: 1 << 26 })
    : spawnSync(pythonBin(), ['-m', 'rembg.cli', 'i', input, out], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status !== 0 || !fs.existsSync(out)) {
    const why = (r.stderr || r.stdout || r.error?.message || '').trim().split('\n').pop();
    throw new Error(`rembg failed (${why || `exit ${r.status}`}); install modules/cutout/requirements.txt into the social-machine python (docs/cutout.md)`);
  }
  return out;
}

/** A gray mask + the picture -> RGBA PNG (the mask scaled to the picture). */
export function applyMask(input, mask, out) {
  execFileSync(tool('ffmpeg'), ['-v', 'error', '-y', '-i', input, '-i', mask, '-filter_complex', '[1:v]format=gray[m0];[m0][0:v]scale2ref[m][v];[v][m]alphamerge,format=rgba', '-frames:v', '1', out]);
  return out;
}

export async function samStill(input, out, { subject = 'person' } = {}) {
  const problem = await comfyProblem();
  if (problem) throw new Error(`the SAM cutout needs ComfyUI: ${problem}`);
  const name = await upload(input, 'social-machine/still');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-still-'));
  try {
    const mask = await runToFile(stillMask(name, subject), path.join(work, 'mask.png'), { label: 'the still cutout', match: /\.png$/i });
    return applyMask(input, mask, out);
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}

export async function cutoutStill(input, out, { engine = 'auto', subject = 'person', log = () => {} } = {}) {
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  if (engine === 'rembg') return { out: rembg(input, out), engine: 'rembg' };
  if (engine === 'sam') return { out: await samStill(input, out, { subject }), engine: 'sam' };
  const problem = await comfyProblem();
  if (!problem) {
    try { return { out: await samStill(input, out, { subject }), engine: 'sam' }; } catch (e) { log(`SAM did not cut the still (${e.message.slice(0, 100)}); using rembg`); }
  } else log(`no GPU cutout (${problem}); using rembg on this computer`);
  return { out: rembg(input, out), engine: 'rembg' };
}
