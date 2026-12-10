#!/usr/bin/env node
// art.mjs: the art of the mock video (the animatic): sketched poses of the speaker and a painted room behind them.
// Fed real photos or frames of the speaker (talking, pointing at the camera, pointing at a board; posed gags read as
// fake). Never a generated person: every pose is a redrawing of a real picture.
//
//   node art.mjs sketch <videoDir> <photo> [<photo> ...] [--note "<pose note>"] [--seed 7]
//        each photo -> a pencil storyboard sketch (Qwen Image edit through ComfyUI), cut out -> <videoDir>/art/cut/<name>.png
//        Without a GPU box: the photo itself, cut out with rembg (the animatic then shows the real photo poses).
//   node art.mjs room <videoDir> <photo> [--style watercolor|pencil|<words>]
//        the room behind the speaker redrawn as a painting -> <videoDir>/art/bg/room.png (1920x1080)
//        Without a GPU box: the photo itself, softened. No photo at all: room --gradient paints the brand gradient.
//   node art.mjs room <videoDir> --gradient --client <slug>
//
// The parallax (yt-kit-map.mjs planCamera and the studio's Animatic): the room moves at 0.35x of the camera's shift and
// 0.6x of its zoom, the sketch at 1.0x, so the speaker reads in front of the room. See rules/animatic.md.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { wantsHelp, loadProject, projectGet, clientSlug } from '../../../lib/env.mjs';
import { upload, runToFile, editImage, comfyProblem } from '../../cutout/lib/comfy.mjs';
import { cutoutStill } from '../../cutout/lib/still.mjs';
import { restyle, fit, gradient } from '../../cutout/lib/plate.mjs';

export const SKETCH_STYLE = 'Redraw this photo as a loose hand drawn storyboard sketch: confident black ink outlines with soft gray pencil shading on warm off white paper, simple cartoon style, a few quick hatching strokes. Keep this exact person: the same face shape, eyes, nose, mouth, smile and hair, so anyone who knows them recognizes them instantly. The same clothes, upper body, on plain white paper with nothing behind them and no desk, the drawing fading out softly at the bottom. Keep the expression and gesture. No color except a little warm gray. No text, letters, numbers or logos anywhere.';
export const ROOM_STYLES = {
  watercolor: 'Repaint this room as a loose watercolor illustration: soft washes, visible paper texture, gentle ink lines on the edges of furniture and shelves, warm light. Keep the same room, layout, camera angle and framing exactly. No people, no text, no letters, no logos.',
  pencil: 'Redraw this room as a soft pencil sketch on warm off white paper, light hatching, the same layout, camera angle and framing exactly. No people, no text, no letters, no logos.',
};

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i < 0 ? d : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true); };
const say = (m) => process.stderr.write(`[art] ${m}\n`);
const USAGE = 'usage: art.mjs sketch <videoDir> <photo...> [--note "..."] | room <videoDir> <photo> [--style watercolor] | room <videoDir> --gradient --client <slug>';

async function sketch(dir, photos) {
  const cut = path.join(dir, 'art', 'cut');
  fs.mkdirSync(cut, { recursive: true });
  const problem = await comfyProblem();
  if (problem) say(`no GPU box (${problem}): the photos are used as they are, cut out`);
  const note = flag('note') && flag('note') !== true ? String(flag('note')) : '';
  for (const photo of photos) {
    const name = path.basename(photo).replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const out = path.join(cut, `${name}.png`);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-art-'));
    try {
      let src = photo;
      if (!problem) {
        const up = await upload(photo, 'social-machine/art');
        src = await runToFile(editImage(up, `${SKETCH_STYLE} ${note}`.trim(), { seed: Number(flag('seed', 7)), prefix: 'social-machine/art' }), path.join(tmp, 'sketch.png'), { label: `the sketch of ${name}`, match: /\.png$/i });
      }
      await cutoutStill(src, out, { engine: 'rembg', log: say });
      console.log(`pose: ${out}`);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
}

async function room(dir, photo) {
  const out = path.join(dir, 'art', 'bg', 'room.png');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  if (argv.includes('--gradient') || !photo) {
    const slug = clientSlug(argv);
    const p = slug ? await loadProject(slug) : null;
    gradient(out, { w: 1920, h: 1080, from: projectGet(p, 'brand.colors.ink', '#14201A'), to: projectGet(p, 'brand.colors.accent_soft', '#2A3A30') });
    console.log(`room (gradient): ${out}`);
    return;
  }
  const style = String(flag('style', 'watercolor'));
  const r = await restyle(photo, ROOM_STYLES[style] || style, out, { w: 1920, h: 1080, log: say });
  console.log(`room (${r.engine}): ${out}`);
}

if (wantsHelp(argv) || !['sketch', 'room'].includes(argv[0]) || !argv[1]) { console.log(USAGE); process.exit(wantsHelp(argv) ? 0 : 2); }
const VAL = new Set(['--note', '--seed', '--style', '--client']);
const pos = argv.slice(2).filter((a, i, arr) => !a.startsWith('--') && !VAL.has(arr[i - 1]));
const dir = path.resolve(argv[1]);
try {
  for (const f of pos) if (!fs.existsSync(f)) throw new Error(`no such picture: ${f}`);
  if (argv[0] === 'sketch') { if (!pos.length) throw new Error('give at least one photo of the speaker'); await sketch(dir, pos.map((f) => path.resolve(f))); }
  else await room(dir, pos[0] ? path.resolve(pos[0]) : null);
} catch (e) { console.error(`[art] ${e.message}`); process.exit(1); }
