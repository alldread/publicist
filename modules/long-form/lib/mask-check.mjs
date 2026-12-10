// mask-check.mjs: may a side card slide the speaker sideways here?
// A side card (layout left/right) moves the cutout off the room plate. Where a hand moves fast, the mask carries a
// half transparent trail and sometimes a thin piece of the room (lib/mask-scan.py); off the plate they read as a ghost
// hand. Measured at 480x270, 10 fps: the visible ones scored a trail of 368 to 1798 or a stray of 34+, the clean ones
// under 310 and 8. A beat over the limits keeps the speaker centered (render.mjs drops its card).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pythonBin, tool } from '../../../lib/env.mjs';

export const MASK_LIMITS = { trail: 340, stray: 30 };
const W = 480, H = 270;

/** For each beat that slides the speaker sideways, scan the mask; returns the beats over the limits with their scores. */
export async function shakyShifts(matte, beats) {
  const shifted = beats.filter((b) => b.layout === 'left' || b.layout === 'right');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-mask-'));
  const bad = [];
  try {
    for (const [i, b] of shifted.entries()) {
      const raw = path.join(tmp, `${i}.raw`);
      const f = spawnSync(tool('ffmpeg'), ['-nostdin', '-v', 'error', '-y', '-c:v', 'libvpx-vp9', '-ss', b.t0.toFixed(2), '-t', (b.t1 - b.t0).toFixed(2), '-i', matte, '-vf', `alphaextract,scale=${W}:${H},fps=10`, '-f', 'rawvideo', '-pix_fmt', 'gray', raw], { timeout: 5 * 60000 });
      if (f.status !== 0 || !fs.existsSync(raw)) continue;
      const r = spawnSync(pythonBin(), [path.join(import.meta.dirname, 'mask-scan.py'), raw, String(W), String(H)], { encoding: 'utf8', timeout: 120000 });
      let s = {};
      try { s = JSON.parse((r.stdout || '{}').trim() || '{}'); } catch { /* the scan failed: keep the card */ }
      if ((s.trail || 0) > MASK_LIMITS.trail || (s.stray || 0) > MASK_LIMITS.stray) bad.push({ t0: b.t0, t1: b.t1, ...s });
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  return bad;
}
