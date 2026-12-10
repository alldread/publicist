// comfy.mjs: run a saved ComfyUI workflow and bring its files back. Shared by the cutout, long form and thumbnail
// modules (the SAM matte, the painted room plate, thumbnail backgrounds).
//
// Where ComfyUI is (lib/gpu.mjs settings, never a hard coded address):
//   COMFY_URL   its address as seen from this computer. Files go up through /upload/image and come back through /view.
//   GPU_HOST    with no COMFY_URL: ComfyUI is reached over ssh on the box. Then COMFY_DIR must name ComfyUI's own folder
//               on the box (the one with input/ and output/), and files go up and down with scp.
// Neither set: http://127.0.0.1:8188, a ComfyUI on this computer.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getKey } from '../../../lib/env.mjs';
import { comfy, hasGpuHost, gpuSsh, gpuOs, gpuCopyTo, gpuCopyFrom } from '../../../lib/gpu.mjs';

export const WORKFLOWS = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'workflows');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The model files the workflows name. Each can be renamed in the env file when the box keeps them under another name. */
export const MODELS = {
  sam3: () => getKey('COMFY_SAM3_CKPT', 'sam3.1_multiplex_fp16.safetensors'),
  zimage: () => getKey('COMFY_ZIMAGE_UNET', 'z_image_turbo_bf16.safetensors'),
  zimageClip: () => getKey('COMFY_ZIMAGE_CLIP', 'qwen_3_4b.safetensors'),
  zimageVae: () => getKey('COMFY_ZIMAGE_VAE', 'ae.safetensors'),
  qwenEdit: () => getKey('COMFY_QWEN_EDIT_UNET', 'qwen_image_2.1_turbo_int8_convrot.safetensors'),
  qwenEditClip: () => getKey('COMFY_QWEN_EDIT_CLIP', 'qwen3vl_8b_int8_convrot.safetensors'),
  qwenEditVae: () => getKey('COMFY_QWEN_EDIT_VAE', 'qwen_image_2.1_vae_bf16.safetensors'),
};

/** Direct HTTP (COMFY_URL, or a ComfyUI on this computer) or through ssh on the GPU box. */
export const direct = () => Boolean(getKey('COMFY_URL')) || !hasGpuHost();
export const comfyBase = () => (getKey('COMFY_URL') || 'http://127.0.0.1:8188').replace(/\/$/, '');
const comfyDir = () => getKey('COMFY_DIR').replace(/\\/g, '/').replace(/\/$/, '');

/** Is ComfyUI answering? */
export async function comfyUp() {
  const j = await comfy('GET', '/system_stats');
  return Boolean(j && (j.system || j.devices));
}

/** A one line reason when ComfyUI cannot be used, or '' when it can. */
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

/** Put a file in ComfyUI's input folder. Returns the name a LoadImage / LoadVideo node takes ("sub/name.ext"). */
export async function upload(file, subfolder = 'social-machine') {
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

/** Fill {{PLACEHOLDERS}} in a saved API format workflow. Strings are JSON escaped; numbers go in bare. */
export function loadWorkflow(name, vars) {
  let txt = fs.readFileSync(path.join(WORKFLOWS, name), 'utf8');
  for (const [k, v] of Object.entries(vars)) {
    const val = typeof v === 'number' ? String(v) : JSON.stringify(String(v)).slice(1, -1);
    txt = txt.replaceAll(`"{{${k}}}"`, typeof v === 'number' ? val : `"${val}"`).replaceAll(`{{${k}}}`, val);
  }
  const left = txt.match(/\{\{[A-Z_0-9]+\}\}/g);
  if (left) throw new Error(`workflow ${name} still has unfilled ${[...new Set(left)].join(', ')}`);
  return JSON.parse(txt);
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

/**
 * Queue a workflow and wait for it. Returns the output file records [{filename, subfolder, type}] (inputs echoed back
 * by LoadVideo are left out). A big video decode can keep ComfyUI's web server quiet for minutes: waited out (15 min).
 */
export async function runWorkflow(workflow, { label = 'ComfyUI', onTick, maxMin = 240 } = {}) {
  const res = await post('/prompt', { prompt: workflow, client_id: 'social-machine' });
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

/** Bring one output file back to dest. */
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

/** Run a workflow and download its first output matching `match` to dest. */
export async function runToFile(workflow, dest, { label, match = /./, onTick } = {}) {
  const files = await runWorkflow(workflow, { label, onTick });
  const f = files.find((x) => match.test(x.filename));
  if (!f) throw new Error(`${label || 'ComfyUI'} finished without a file`);
  return download(f, dest);
}

// ---- the graphs written in code (pictures) ----

/** Z-Image Turbo, text to picture. */
export function textToImage(text, { w = 1344, h = 768, seed = 1, steps = 8, prefix = 'social-machine/picture' } = {}) {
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

/** Qwen Image edit: a picture changed by an instruction (the empty room behind the speaker, a sketch of a photo). */
export function editImage(source, text, { seed = 7, prefix = 'social-machine/edit' } = {}) {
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

/** SAM 3 on one still: a white on black mask of `subject`. */
export function stillMask(source, subject = 'person', { prefix = 'social-machine/still-mask' } = {}) {
  return {
    1: { class_type: 'LoadImage', inputs: { image: source } },
    4: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: MODELS.sam3() } },
    5: { class_type: 'CLIPTextEncode', inputs: { clip: ['4', 1], text: subject } },
    6: { class_type: 'SAM3_Detect', inputs: { model: ['4', 0], image: ['1', 0], conditioning: ['5', 0], threshold: 0.4, refine_iterations: 3, individual_masks: false } },
    8: { class_type: 'MaskToImage', inputs: { mask: ['6', 0] } },
    9: { class_type: 'SaveImage', inputs: { images: ['8', 0], filename_prefix: prefix } },
  };
}
