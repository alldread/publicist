// matte.mjs: the speaker as a gray matte video (white = the person), the layer every cutout look is built on.
//
// Two ways to make it, picked by matteVideo(..., {engine}):
//   sam     SAM 3 tracks the person (and props you name, such as a microphone) through ComfyUI on the GPU box, at half
//           size; buildAlpha scales it up and softens the edge. A green screen behind the person is keyed as well.
//   local   MediaPipe's selfie segmenter on this computer (local_matte.py), frame by frame. No card needed.
//   auto    sam when ComfyUI answers, else local (the default).
// matteGaps() is the coverage check: a matte that loses the person for over half a second is refused, because the
// cards would then draw ON the person while everything reports "behind".
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tool } from '../../../lib/env.mjs';
import { py } from './py.mjs';
import { upload, loadWorkflow, runToFile, comfyProblem, MODELS } from './comfy.mjs';
import { ensureModel } from './models.mjs';

const HERE = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const FF = () => tool('ffmpeg'), FP = () => tool('ffprobe');

export function probeVideo(file) {
  const [w, h] = execFileSync(FP(), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim().split(',').map(Number);
  const secs = Number(execFileSync(FP(), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim()) || 0;
  return { width: w, height: h, secs };
}

/** Coverage of a matte, frame by frame at 64x48: the stretches (seconds) where the person is missing. */
export function matteGaps(alphaPath, fps = 30) {
  const raw = execFileSync(FF(), ['-v', 'error', '-i', alphaPath, '-vf', 'scale=64:48,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 });
  return gapsOf(raw, fps);
}
/** Pure part of matteGaps: raw 64x48 gray frames -> {frames, empty, spans}. */
export function gapsOf(raw, fps = 30) {
  const n = Math.floor(raw.length / 3072), spans = [];
  let start = -1, empty = 0;
  for (let f = 0; f <= n; f++) {
    let on = 0;
    if (f < n) for (let i = f * 3072; i < (f + 1) * 3072; i++) if (raw[i] > 128) on++;
    const miss = f < n && on / 3072 < 0.01;
    if (miss) { empty++; if (start < 0) start = f; }
    else if (start >= 0) { if ((f - start) / fps > 0.5) spans.push([+(start / fps).toFixed(2), +(f / fps).toFixed(2)]); start = -1; }
  }
  return { frames: n, empty, spans };
}

// Average RGB of a frame, optionally weighted by a matte (invert = measure what is NOT the person).
function meanRGB(file, matteFile, at = 1, invert = false) {
  const grab = (f, fmt) => execFileSync(FF(), ['-v', 'error', '-ss', String(at), '-i', f, '-frames:v', '1', '-vf', 'scale=64:36', '-f', 'rawvideo', '-pix_fmt', fmt, '-'], { maxBuffer: 1 << 24 });
  const px = grab(file, 'rgb24'); const m = matteFile ? grab(matteFile, 'gray') : null;
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < 64 * 36; i++) {
    let w = m ? m[i] / 255 : 1; if (invert) w = 1 - w;
    r += px[i * 3] * w; g += px[i * 3 + 1] * w; b += px[i * 3 + 2] * w; n += w;
  }
  return n ? [r / n, g / n, b / n] : [0, 0, 0];
}

/**
 * SAM's half size matte -> a full size soft alpha. With a green screen behind the person, the screen is keyed too and
 * SAM's mask becomes the garbage matte (it throws away stands, lights and the screen's edges).
 */
export function buildAlpha(clip, samMatte, out, info = probeVideo(clip)) {
  const { width: W, height: H, secs } = info;
  const screen = meanRGB(clip, samMatte, Math.min(1, secs / 2), true);
  const isGreen = screen[1] > 1.25 * screen[0] && screen[1] > 1.25 * screen[2];
  const hex = screen.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('');
  const grow = Math.max(4, Math.round(W / 120)), sim = Number(process.env.CUTOUT_KEY_SIMILARITY || 0.12);
  const fc = isGreen
    ? `[1:v]scale=${W}:${H},format=gray,split[sa][sb];[sa]gblur=sigma=${grow},lut=y='if(gt(val,12),255,0)'[garbage];[sb]gblur=sigma=${grow},lut=y='if(gt(val,245),255,0)',gblur=sigma=${Math.round(grow / 2)}[core];[0:v]format=yuva444p,chromakey=color=0x${hex}:similarity=${sim}:blend=0.1,alphaextract,lut=y='clip((val-40)*255/110,0,255)'[key];[key][garbage]blend=all_mode=darken[ek];[ek][core]blend=all_mode=lighten,tmix=frames=3:weights='1 2 1',format=yuv420p[v]`
    : `[1:v]scale=${W}:${H},format=gray,gblur=sigma=1.5,tmix=frames=3:weights='1 2 1',format=yuv420p[v]`;
  execFileSync(FF(), ['-v', 'error', '-y', '-i', clip, '-i', samMatte, '-filter_complex', fc, '-map', '[v]', '-c:v', 'libx264', '-crf', '8', out]);
  return { out, greenScreen: isGreen };
}

/** SAM 3 tracking through ComfyUI. subject: what to keep ("person, microphone, microphone stand"; up to 6 objects). */
export async function samMatte(clip, out, { subject = 'person', label = 'the tracked cutout', onTick } = {}) {
  const problem = await comfyProblem();
  if (problem) throw new Error(`the SAM cutout needs ComfyUI: ${problem}`);
  const info = probeVideo(clip);
  const name = await upload(clip, 'social-machine/matte');
  const mw = Math.round(info.width / 2 / 16) * 16, mh = Math.round(info.height / 2 / 16) * 16;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-matte-'));
  try {
    const objects = subject.split(',').map((s) => s.trim()).filter(Boolean);
    const sam = await runToFile(loadWorkflow('matte-track.json', { VIDEO: name, WIDTH: mw, HEIGHT: mh, SUBJECT: objects.join(', '), MAX_OBJECTS: Math.min(6, Math.max(1, objects.length)), PREFIX: 'social-machine/matte', SAM3_CKPT: MODELS.sam3() }),
      path.join(work, 'sam.mp4'), { label, match: /\.(mp4|mov|webm)$/i, onTick });
    return { ...buildAlpha(clip, sam, out, info), engine: 'sam' };
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}

/** MediaPipe on this computer. Needs mediapipe and opencv in the social-machine python (cutout/requirements.txt). */
export async function localMatte(clip, out) {
  const model = await ensureModel('selfie_segmenter.tflite');
  const stdout = py([path.join(HERE, 'local_matte.py'), clip, out, model, '--ffmpeg', FF()], { what: 'the local cutout' });
  const res = JSON.parse(stdout.trim().split('\n').pop());
  return { out, engine: 'local', ...res };
}

/** The matte by the engine asked for: auto = SAM when ComfyUI answers, else local. */
export async function matteVideo(clip, out, { engine = 'auto', subject = 'person', log = () => {} } = {}) {
  if (engine === 'sam') return samMatte(clip, out, { subject });
  if (engine === 'local') return localMatte(clip, out);
  const problem = await comfyProblem();
  if (!problem) return samMatte(clip, out, { subject });
  log(`no GPU cutout (${problem}); using the local MediaPipe cutout`);
  return localMatte(clip, out);
}

/** Footage + gray matte -> VP9 WebM with alpha (what the studio plays above a card so the shoulder sits over it). */
export function mergeAlpha(base, alpha, out, { crf = 28 } = {}) {
  const { width: w, height: h } = probeVideo(base);
  execFileSync(FF(), ['-y', '-loglevel', 'error', '-i', base, '-i', alpha,
    '-filter_complex', `[1:v]scale=${w}:${h},format=gray[m];[0:v][m]alphamerge,format=yuva420p[v]`, '-map', '[v]', '-an',
    '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', String(crf), '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4', '-auto-alt-ref', '0', out]);
  return out;
}
