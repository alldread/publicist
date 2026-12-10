import fs from 'node:fs';
import path from 'node:path';
import { cacheDir } from '../../lib/env.mjs';

export const trialDir = (slug) => path.join(cacheDir(slug), 'trials');
export const trialStateFile = (slug) => path.join(trialDir(slug), 'state.json');

const readJson = (p, d = null) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };

export function loadTrialState(slug) {
  const s = readJson(trialStateFile(slug), {}) || {};
  return { clips: {}, results: {}, refeedOffered: [], fails: {}, ...s };
}

export function saveTrialState(slug, state) {
  const file = trialStateFile(slug);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 1));
  fs.renameSync(tmp, file);
  return file;
}

export function trialBufferIds(slug) {
  const ids = new Set();
  for (const c of Object.values(loadTrialState(slug).clips || {})) for (const s of Object.values(c.steps || {})) if (s && s.postId) ids.add(s.postId);
  const lab = readJson(path.join(cacheDir(slug), 'state', 'format-lab.json'), {}) || {};
  for (const p of lab.posts || []) if (p.trial && p.trial.bufferId) ids.add(p.trial.bufferId);
  return ids;
}
