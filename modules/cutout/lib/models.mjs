// models.mjs: the small public model files the local (no GPU) paths use, fetched once on first use.
// They are Google's MediaPipe task files (Apache 2.0), a few MB each, kept in ~/.config/social-machine/models/
// (MEDIAPIPE_MODEL_DIR moves them). Nothing is bundled in the repo.
import fs from 'node:fs';
import path from 'node:path';
import { getKey, CONFIG_DIR } from '../../../lib/env.mjs';

export const MODEL_URLS = {
  'selfie_segmenter.tflite': 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
  'face_landmarker.task': 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task',
};

export const modelDir = () => getKey('MEDIAPIPE_MODEL_DIR', path.join(CONFIG_DIR, 'models'));

/** The local path of a model file, downloading it the first time. */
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
