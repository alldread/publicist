import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getKey, CONFIG_DIR, tool, pythonBin, sleep } from '../../lib/env.mjs';
import { comfy, hasGpuHost, gpuSsh, gpuOs, gpuCopyTo, gpuCopyFrom } from '../../lib/gpu.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const MODELS = {
  sam3: () => getKey('COMFY_SAM3_CKPT', 'sam3.1_multiplex_fp16.safetensors'),
  zimage: () => getKey('COMFY_ZIMAGE_UNET', 'z_image_turbo_bf16.safetensors'),
  zimageClip: () => getKey('COMFY_ZIMAGE_CLIP', 'qwen_3_4b.safetensors'),
  zimageVae: () => getKey('COMFY_ZIMAGE_VAE', 'ae.safetensors'),
  qwenEdit: () => getKey('COMFY_QWEN_EDIT_UNET', 'qwen_image_2.1_turbo_int8_convrot.safetensors'),
  qwenEditClip: () => getKey('COMFY_QWEN_EDIT_CLIP', 'qwen3vl_8b_int8_convrot.safetensors'),
  qwenEditVae: () => getKey('COMFY_QWEN_EDIT_VAE', 'qwen_image_2.1_vae_bf16.safetensors'),
};

export const direct = () => Boolean(getKey('COMFY_URL')) || !hasGpuHost();
export const comfyBase = () => (getKey('COMFY_URL') || 'http://127.0.0.1:8188').replace(/\/$/, '');
const comfyDir = () => getKey('COMFY_DIR').replace(/\\/g, '/').replace(/\/$/, '');

export async function comfyUp() {
  const j = await comfy('GET', '/system_stats');
  return Boolean(j && (j.system || j.devices));
}

export async function comfyProblem() {
  if (!direct() && !comfyDir()) return 'COMFY_DIR is not set (ComfyUI\'s folder on the GPU box; needed when ComfyUI is reached over ssh)';
  if (!(await comfyUp())) return hasGpuHost() || getKey('COMFY_URL') ? `ComfyUI is not answering (${getKey('COMFY_URL') || `on ${getKey('GPU_HOST')}`})` : 'there is no GPU box set up (GPU_HOST or COMFY_URL) and no ComfyUI on this computer';
  return '';
}

async function http(route, opts = {}) {
  const r = await fetch(comfyBase() + route, { signal: AbortSignal.timeout(opts.timeout ?? 20000), ...opts });
  if (!r.ok) throw new Error(`ComfyUI ${route}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r;
}

export async function upload(file, subfolder = 'publicist') {
  const name = path.basename(file);
  if (direct()) {
    const fd = new FormData();
    fd.append('image', new Blob([fs.readFileSync(file)]), name);
    fd.append('overwrite', 'true');
    fd.append('subfolder', subfolder);
    const j = await (await http('/upload/image', { method: 'POST', body: fd, timeout: 30 * 60000 })).json();
    return j.subfolder ? `${j.subfolder}/${j.name}` : j.name;
  }
  const dir = `${comfyDir()}/input/${subfolder}`;
  await gpuSsh(gpuOs() === 'windows' ? `New-Item -ItemType Directory -Force -Path '${dir}' | Out-Null` : `mkdir -p '${dir}'`);
  const r = await gpuCopyTo(file, `${dir}/${name}`);
  if (r.code !== 0) throw new Error(`could not copy ${name} to the GPU box: ${r.stderr.split('\n').pop()}`);
  return `${subfolder}/${name}`;
}

function trackWorkflow(video, w, h, subject, maxObjects) {
  return {
    1: { class_type: 'LoadVideo', inputs: { file: video } },
    2: { class_type: 'GetVideoComponents', inputs: { video: ['1', 0] } },
    3: { class_type: 'ImageScale', inputs: { image: ['2', 0], upscale_method: 'bilinear', width: w, height: h, crop: 'disabled' } },
    4: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: MODELS.sam3() } },
    5: { class_type: 'CLIPTextEncode', inputs: { clip: ['4', 1], text: subject } },
    6: { class_type: 'SAM3_VideoTrack', inputs: { images: ['3', 0], model: ['4', 0], conditioning: ['5', 0], detection_threshold: 0.4, max_objects: maxObjects, detect_interval: 100000 } },
    7: { class_type: 'SAM3_TrackToMask', inputs: { track_data: ['6', 0], object_indices: '' } },
    8: { class_type: 'MaskToImage', inputs: { mask: ['7', 0] } },
    9: { class_type: 'CreateVideo', inputs: { images: ['8', 0], fps: ['2', 2] } },
    10: { class_type: 'SaveVideo', inputs: { video: ['9', 0], filename_prefix: 'publicist/matte', format: 'mp4', 'format.codec': 'h264' } },
  };
}

async function post(route, body) {
  if (direct()) return (await http(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  return comfy('POST', route, body);
}
async function get(route) {
  if (direct()) return (await http(route)).json();
  const j = await comfy('GET', route);
  if (!j) throw new Error(`ComfyUI ${route}: no answer`);
  return j;
}

export async function runWorkflow(workflow, { label = 'ComfyUI', onTick, maxMin = 240 } = {}) {
  const res = await post('/prompt', { prompt: workflow, client_id: 'publicist' });
  if (!res?.prompt_id) throw new Error(`${label}: ComfyUI refused the job (${JSON.stringify(res?.error || res?.node_errors || res).slice(0, 200)})`);
  const id = res.prompt_id;
  const t0 = Date.now();
  let quiet = 0;
  for (;;) {
    await sleep(3000);
    let h;
    try { h = (await get(`/history/${id}`))[id]; quiet = 0; } catch (e) {
      quiet ||= Date.now(); if (Date.now() - quiet > 15 * 60000) throw e; continue;
    }
    if (h?.status?.status_str === 'error') {
      const err = h.status.messages?.find((m) => m[0] === 'execution_error')?.[1];
      throw new Error(`${label} failed in ComfyUI: ${err ? `${err.node_type}: ${String(err.exception_message).split('\n')[0]}` : 'unknown error'}`);
    }
    if (h?.status?.completed) {
      const files = [];
      for (const o of Object.values(h.outputs || {})) for (const f of [...(o.gifs || []), ...(o.videos || []), ...(o.images || [])]) {
        if (f.type === 'output') files.push({ filename: f.filename, subfolder: f.subfolder || '', type: f.type });
      }
      return files;
    }
    if (onTick) onTick((Date.now() - t0) / 1000);
    if (Date.now() - t0 > maxMin * 60000) throw new Error(`${label} did not finish in ${maxMin} minutes`);
  }
}

export async function download(rec, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (direct()) {
    const q = new URLSearchParams({ filename: rec.filename, subfolder: rec.subfolder || '', type: rec.type || 'output' });
    const buf = Buffer.from(await (await http(`/view?${q}`, { timeout: 30 * 60000 })).arrayBuffer());
    fs.writeFileSync(dest, buf);
    return dest;
  }
  const r = await gpuCopyFrom(`${comfyDir()}/output/${rec.subfolder ? `${rec.subfolder}/` : ''}${rec.filename}`, dest);
  if (r.code !== 0) throw new Error(`could not copy ${rec.filename} back from the GPU box: ${r.stderr.split('\n').pop()}`);
  return dest;
}

export async function runToFile(workflow, dest, { label, match = /./, onTick } = {}) {
  const files = await runWorkflow(workflow, { label, onTick });
  const f = files.find((x) => match.test(x.filename));
  if (!f) throw new Error(`${label || 'ComfyUI'} finished without a file`);
  return download(f, dest);
}

export function textToImage(text, { w = 1344, h = 768, seed = 1, steps = 8, prefix = 'publicist/picture' } = {}) {
  return {
    1: { class_type: 'UNETLoader', inputs: { unet_name: MODELS.zimage(), weight_dtype: 'default' } },
    2: { class_type: 'CLIPLoader', inputs: { clip_name: MODELS.zimageClip(), type: 'lumina2', device: 'default' } },
    3: { class_type: 'VAELoader', inputs: { vae_name: MODELS.zimageVae() } },
    10: { class_type: 'ModelSamplingAuraFlow', inputs: { model: ['1', 0], shift: 3 } },
    4: { class_type: 'CLIPTextEncode', inputs: { clip: ['2', 0], text } },
    5: { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['4', 0] } },
    6: { class_type: 'EmptySD3LatentImage', inputs: { width: w, height: h, batch_size: 1 } },
    7: { class_type: 'KSampler', inputs: { model: ['10', 0], seed, steps, cfg: 1, sampler_name: 'res_multistep', scheduler: 'simple', positive: ['4', 0], negative: ['5', 0], latent_image: ['6', 0], denoise: 1 } },
    8: { class_type: 'VAEDecode', inputs: { samples: ['7', 0], vae: ['3', 0] } },
    9: { class_type: 'SaveImage', inputs: { images: ['8', 0], filename_prefix: prefix } },
  };
}

export function editImage(source, text, { seed = 7, prefix = 'publicist/edit' } = {}) {
  return {
    1: { class_type: 'UNETLoader', inputs: { unet_name: MODELS.qwenEdit(), weight_dtype: 'default' } },
    2: { class_type: 'CLIPLoader', inputs: { clip_name: MODELS.qwenEditClip(), type: 'qwen_image', device: 'default' } },
    3: { class_type: 'VAELoader', inputs: { vae_name: MODELS.qwenEditVae() } },
    20: { class_type: 'LoadImage', inputs: { image: source } },
    10: { class_type: 'QwenImage21Cache', inputs: { model: ['1', 0], device: 'auto', dtype: 'default' } },
    4: { class_type: 'TextEncodeQwenImage21', inputs: { clip: ['2', 0], prompt: text, negative_prompt: '', resolution: 1024, 'images.image_1': ['20', 0], vae: ['3', 0] } },
    7: { class_type: 'KSampler', inputs: { model: ['10', 0], seed, steps: 8, cfg: 1, sampler_name: 'euler', scheduler: 'simple', positive: ['4', 0], negative: ['4', 1], latent_image: ['4', 2], denoise: 1 } },
    8: { class_type: 'VAEDecode', inputs: { samples: ['7', 0], vae: ['3', 0] } },
    9: { class_type: 'SaveImage', inputs: { images: ['8', 0], filename_prefix: prefix } },
  };
}

export function stillMask(source, subject = 'person', { prefix = 'publicist/still-mask' } = {}) {
  return {
    1: { class_type: 'LoadImage', inputs: { image: source } },
    4: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: MODELS.sam3() } },
    5: { class_type: 'CLIPTextEncode', inputs: { clip: ['4', 1], text: subject } },
    6: { class_type: 'SAM3_Detect', inputs: { model: ['4', 0], image: ['1', 0], conditioning: ['5', 0], threshold: 0.4, refine_iterations: 3, individual_masks: false } },
    8: { class_type: 'MaskToImage', inputs: { mask: ['6', 0] } },
    9: { class_type: 'SaveImage', inputs: { images: ['8', 0], filename_prefix: prefix } },
  };
}


export const MODEL_URLS = {
  'selfie_segmenter.tflite': 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
  'face_landmarker.task': 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task',
};

export const modelDir = () => getKey('MEDIAPIPE_MODEL_DIR', path.join(CONFIG_DIR, 'models'));

export async function ensureModel(name) {
  const file = path.join(modelDir(), name);
  if (fs.existsSync(file) && fs.statSync(file).size > 0) return file;
  const url = MODEL_URLS[name];
  if (!url) throw new Error(`no download address for the model ${name}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const r = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error(`could not download ${name} (HTTP ${r.status}); put the file in ${path.dirname(file)} by hand`);
  fs.writeFileSync(`${file}.part`, Buffer.from(await r.arrayBuffer()));
  fs.renameSync(`${file}.part`, file);
  return file;
}


export function py(args, { what = 'the python helper', timeout = 0 } = {}) {
  const r = spawnSync(pythonBin(), args, { encoding: 'utf8', maxBuffer: 1 << 28, ...(timeout ? { timeout } : {}) });
  if (r.error && r.error.code === 'ENOENT') throw new Error(`${what} needs the publicist python (${pythonBin()}), which is not set up yet: run node scripts/doctor.mjs --install`);
  if (r.status !== 0) {
    const why = (r.stderr || r.stdout || '').trim().split('\n').pop() || `exit ${r.status}`;
    throw new Error(/No module named '?(\w+)/.test(why) ? `${what} needs the python package ${why.match(/No module named '?(\w+)/)[1]}: install scripts/requirements.txt into that python (see docs/cutout.md). ${why}` : `${what} failed: ${why}`);
  }
  return r.stdout;
}


const FF = () => tool('ffmpeg'), FP = () => tool('ffprobe');

export function probeVideo(file) {
  const [w, h] = execFileSync(FP(), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim().split(',').map(Number);
  const secs = Number(execFileSync(FP(), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim()) || 0;
  return { width: w, height: h, secs };
}

export function matteGaps(alphaPath, fps = 30) {
  const raw = execFileSync(FF(), ['-v', 'error', '-i', alphaPath, '-vf', 'scale=64:48,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 });
  return gapsOf(raw, fps);
}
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

export async function samMatte(clip, out, { subject = 'person', label = 'the tracked cutout', onTick } = {}) {
  const problem = await comfyProblem();
  if (problem) throw new Error(`the SAM cutout needs ComfyUI: ${problem}`);
  const info = probeVideo(clip);
  const name = await upload(clip, 'publicist/matte');
  const mw = Math.round(info.width / 2 / 16) * 16, mh = Math.round(info.height / 2 / 16) * 16;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-matte-'));
  try {
    const objects = subject.split(',').map((s) => s.trim()).filter(Boolean);
    const sam = await runToFile(trackWorkflow(name, mw, mh, objects.join(', '), Math.min(6, Math.max(1, objects.length))),
      path.join(work, 'sam.mp4'), { label, match: /\.(mp4|mov|webm)$/i, onTick });
    return { ...buildAlpha(clip, sam, out, info), engine: 'sam' };
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}

export async function localMatte(clip, out) {
  const model = await ensureModel('selfie_segmenter.tflite');
  const stdout = py([path.join(HERE, 'cutout.py'), 'matte', clip, out, model, '--ffmpeg', FF()], { what: 'the local cutout' });
  const res = JSON.parse(stdout.trim().split('\n').pop());
  return { out, engine: 'local', ...res };
}

export async function matteVideo(clip, out, { engine = 'auto', subject = 'person', log = () => {} } = {}) {
  if (engine === 'sam') return samMatte(clip, out, { subject });
  if (engine === 'local') return localMatte(clip, out);
  const problem = await comfyProblem();
  if (!problem) return samMatte(clip, out, { subject });
  log(`no GPU cutout (${problem}); using the local MediaPipe cutout`);
  return localMatte(clip, out);
}

export function mergeAlpha(base, alpha, out, { crf = 28 } = {}) {
  const { width: w, height: h } = probeVideo(base);
  execFileSync(FF(), ['-y', '-loglevel', 'error', '-i', base, '-i', alpha,
    '-filter_complex', `[1:v]scale=${w}:${h},format=gray[m];[0:v][m]alphamerge,format=yuva420p[v]`, '-map', '[v]', '-an',
    '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', String(crf), '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4', '-auto-alt-ref', '0', out]);
  return out;
}


export const ROOM_PROMPT = 'Remove the person and the microphone with its stand and arm completely. Show the empty room exactly as it is behind them: the same walls, shelves, furniture, desk, lamps, colours, light, camera angle and framing. Fill the space where the person was with what would be behind them. No people, no microphone, no text.';

const hex = (c, d) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(c || '')); return m ? m[1] : d; };

export function gradient(out, { w = 1920, h = 1080, from = '#14201A', to = '#2A3A30' } = {}) {
  const a = hex(from, '14201a'), b = hex(to, '2a3a30');
  const ch = (s, i) => parseInt(s.slice(i, i + 2), 16);
  const e = (i) => `${ch(a, i)}+(${ch(b, i)}-${ch(a, i)})*Y/H`;
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  execFileSync(tool('ffmpeg'), ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=black:s=${w}x${h}:d=1`, '-vf', `format=rgb24,geq=r='${e(0)}':g='${e(2)}':b='${e(4)}'`, '-frames:v', '1', out]);
  return out;
}

export function fit(input, out, { w, h, blur = 0 } = {}) {
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  execFileSync(tool('ffmpeg'), ['-v', 'error', '-y', '-i', input, '-vf', `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}${blur ? `,gblur=sigma=${blur}` : ''}`, '-frames:v', '1', out]);
  return out;
}

export async function roomPlate(frame, out, { mask = null, prompt = ROOM_PROMPT, engine = 'auto', log = () => {} } = {}) {
  if (engine !== 'local') {
    const problem = await comfyProblem();
    if (!problem) {
      try {
        const name = await upload(frame, 'publicist/plate');
        await runToFile(editImage(name, prompt, { prefix: 'publicist/plate' }), out, { label: 'the empty room', match: /\.png$/i });
        return { out, engine: 'comfy' };
      } catch (e) { if (engine === 'comfy') throw e; log(`ComfyUI did not paint the room (${e.message.slice(0, 100)}); filling it on this computer`); }
    } else if (engine === 'comfy') throw new Error(`painting the room needs ComfyUI: ${problem}`);
    else log(`no GPU box (${problem}); filling the room on this computer`);
  }
  py([path.join(HERE, 'cutout.py'), 'plate', frame, mask || '-', out], { what: 'the local room plate' });
  return { out, engine: 'local' };
}

export async function paintPicture(prompt, out, { w = 1344, h = 768, seed = 1, image = null, colors = {}, log = () => {} } = {}) {
  if (image && fs.existsSync(image)) return { out: fit(image, out, { w, h }), engine: 'image' };
  const problem = await comfyProblem();
  if (!problem) {
    try {
      const W = Math.round(w / 16) * 16, H = Math.round(h / 16) * 16;
      const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sm-paint-')), 'p.png');
      await runToFile(textToImage(prompt, { w: W, h: H, seed, prefix: 'publicist/paint' }), tmp, { label: 'the painted picture', match: /\.png$/i });
      fit(tmp, out, { w, h });
      fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
      return { out, engine: 'comfy' };
    } catch (e) { log(`ComfyUI did not paint it (${e.message.slice(0, 100)}); using the brand gradient`); }
  } else log(`no GPU box (${problem}); using the brand gradient`);
  return { out: gradient(out, { w, h, from: colors.from, to: colors.to }), engine: 'gradient' };
}

export async function restyle(photo, prompt, out, { w = 1920, h = 1080, seed = 7, log = () => {} } = {}) {
  const problem = await comfyProblem();
  if (!problem) {
    try {
      const name = await upload(photo, 'publicist/restyle');
      const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sm-restyle-')), 'r.png');
      await runToFile(editImage(name, prompt, { seed, prefix: 'publicist/restyle' }), tmp, { label: 'the restyled picture', match: /\.png$/i });
      fit(tmp, out, { w, h });
      fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
      return { out, engine: 'comfy' };
    } catch (e) { log(`ComfyUI did not redraw it (${e.message.slice(0, 100)}); using the photo softened`); }
  } else log(`no GPU box (${problem}); using the photo softened`);
  return { out: fit(photo, out, { w, h, blur: 2 }), engine: 'photo' };
}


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
    throw new Error(`rembg failed (${why || `exit ${r.status}`}); install scripts/requirements.txt into the publicist python (docs/cutout.md)`);
  }
  return out;
}

export function applyMask(input, mask, out) {
  execFileSync(tool('ffmpeg'), ['-v', 'error', '-y', '-i', input, '-i', mask, '-filter_complex', '[1:v]format=gray[m0];[m0][0:v]scale2ref[m][v];[v][m]alphamerge,format=rgba', '-frames:v', '1', out]);
  return out;
}

export async function samStill(input, out, { subject = 'person' } = {}) {
  const problem = await comfyProblem();
  if (problem) throw new Error(`the SAM cutout needs ComfyUI: ${problem}`);
  const name = await upload(input, 'publicist/still');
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
