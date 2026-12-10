// plate.mjs: the background layers behind a cut out person.
//   roomPlate     the empty room behind the person, from one frame of the footage (the stage looks set the cutout on it)
//   paintPicture  a painted picture from words (a thumbnail scene, a painted set, a parallax back layer)
//   restyle       a photo redrawn in another style (a watercolor of the room for the animatic's parallax layer)
//   gradient      two brand colours, top to bottom: the last fallback, always works
// The GPU path is ComfyUI (Qwen Image edit and Z-Image Turbo, models already on the box). Without a GPU box each one
// falls back: a picture you supply, OpenCV inpainting for the room, or the gradient. The result says which was used.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tool } from '../../../lib/env.mjs';
import { py } from './py.mjs';
import { upload, runToFile, editImage, textToImage, comfyProblem } from './comfy.mjs';

const HERE = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const ROOM_PROMPT = 'Remove the person and the microphone with its stand and arm completely. Show the empty room exactly as it is behind them: the same walls, shelves, furniture, desk, lamps, colours, light, camera angle and framing. Fill the space where the person was with what would be behind them. No people, no microphone, no text.';

const hex = (c, d) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(c || '')); return m ? m[1] : d; };

/** A vertical gradient between two colours, w x h, as a PNG (ffmpeg geq: works in every build). */
export function gradient(out, { w = 1920, h = 1080, from = '#14201A', to = '#2A3A30' } = {}) {
  const a = hex(from, '14201a'), b = hex(to, '2a3a30');
  const ch = (s, i) => parseInt(s.slice(i, i + 2), 16);
  const e = (i) => `${ch(a, i)}+(${ch(b, i)}-${ch(a, i)})*Y/H`;
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  execFileSync(tool('ffmpeg'), ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=black:s=${w}x${h}:d=1`, '-vf', `format=rgb24,geq=r='${e(0)}':g='${e(2)}':b='${e(4)}'`, '-frames:v', '1', out]);
  return out;
}

/** Scale and centre crop a picture to exactly w x h. */
export function fit(input, out, { w, h, blur = 0 } = {}) {
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  execFileSync(tool('ffmpeg'), ['-v', 'error', '-y', '-i', input, '-vf', `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}${blur ? `,gblur=sigma=${blur}` : ''}`, '-frames:v', '1', out]);
  return out;
}

/** The empty room. frame: a still of the footage; mask: the person's matte at that moment (for the local fallback). */
export async function roomPlate(frame, out, { mask = null, prompt = ROOM_PROMPT, engine = 'auto', log = () => {} } = {}) {
  if (engine !== 'local') {
    const problem = await comfyProblem();
    if (!problem) {
      try {
        const name = await upload(frame, 'social-machine/plate');
        await runToFile(editImage(name, prompt, { prefix: 'social-machine/plate' }), out, { label: 'the empty room', match: /\.png$/i });
        return { out, engine: 'comfy' };
      } catch (e) { if (engine === 'comfy') throw e; log(`ComfyUI did not paint the room (${e.message.slice(0, 100)}); filling it on this computer`); }
    } else if (engine === 'comfy') throw new Error(`painting the room needs ComfyUI: ${problem}`);
    else log(`no GPU box (${problem}); filling the room on this computer`);
  }
  py([path.join(HERE, 'local_plate.py'), frame, mask || '-', out], { what: 'the local room plate' });
  return { out, engine: 'local' };
}

/** A painted picture from words; image = your own picture to use instead; colors = the gradient fallback. */
export async function paintPicture(prompt, out, { w = 1344, h = 768, seed = 1, image = null, colors = {}, log = () => {} } = {}) {
  if (image && fs.existsSync(image)) return { out: fit(image, out, { w, h }), engine: 'image' };
  const problem = await comfyProblem();
  if (!problem) {
    try {
      const W = Math.round(w / 16) * 16, H = Math.round(h / 16) * 16;
      const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sm-paint-')), 'p.png');
      await runToFile(textToImage(prompt, { w: W, h: H, seed, prefix: 'social-machine/paint' }), tmp, { label: 'the painted picture', match: /\.png$/i });
      fit(tmp, out, { w, h });
      fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
      return { out, engine: 'comfy' };
    } catch (e) { log(`ComfyUI did not paint it (${e.message.slice(0, 100)}); using the brand gradient`); }
  } else log(`no GPU box (${problem}); using the brand gradient`);
  return { out: gradient(out, { w, h, from: colors.from, to: colors.to }), engine: 'gradient' };
}

/** A photo redrawn by an instruction (ComfyUI), else the photo itself softened. */
export async function restyle(photo, prompt, out, { w = 1920, h = 1080, seed = 7, log = () => {} } = {}) {
  const problem = await comfyProblem();
  if (!problem) {
    try {
      const name = await upload(photo, 'social-machine/restyle');
      const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sm-restyle-')), 'r.png');
      await runToFile(editImage(name, prompt, { seed, prefix: 'social-machine/restyle' }), tmp, { label: 'the restyled picture', match: /\.png$/i });
      fit(tmp, out, { w, h });
      fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
      return { out, engine: 'comfy' };
    } catch (e) { log(`ComfyUI did not redraw it (${e.message.slice(0, 100)}); using the photo softened`); }
  } else log(`no GPU box (${problem}); using the photo softened`);
  return { out: fit(photo, out, { w, h, blur: 2 }), engine: 'photo' };
}
