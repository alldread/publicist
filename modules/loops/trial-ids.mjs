/**
 * trial-ids.mjs: where the trial ladder keeps its state, and the one question other scripts ask it:
 * "is this Buffer post one of the brand's Instagram trial reels?"
 *
 * A trial reel sits in the Instagram queue in Buffer beside the real posts, but followers never see it. So every
 * script that reads that queue to find "the days Instagram already has a post" or "the last scheduled post"
 * (week-push.mjs, week-auto.mjs) drops these ids first. Sole writer of the trial state: trial-ladder.mjs.
 *
 * State: <cache>/<brand>/trials/state.json (the same place the first version of the ladder used, so
 * week-push.mjs keeps reading it unchanged). The format test keeps its own state through lib/store.mjs
 * (<cache>/<brand>/state/format-lab.json); its Instagram trial reels are counted here too.
 */
import fs from 'node:fs';
import path from 'node:path';
import { cacheDir } from '../../lib/env.mjs';

export const trialDir = (slug) => path.join(cacheDir(slug), 'trials');
export const trialStateFile = (slug) => path.join(trialDir(slug), 'state.json');

const readJson = (p, d = null) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };

/** The ladder's state with every field present. clips: { key: { id, gateDir, mainAt, file, steps: {}, skipped: {} } } */
export function loadTrialState(slug) {
  const s = readJson(trialStateFile(slug), {}) || {};
  return { clips: {}, results: {}, refeedOffered: [], fails: {}, ...s };
}

/** Atomic write: a temp file, then a rename, so a reader never sees half a file. */
export function saveTrialState(slug, state) {
  const file = trialStateFile(slug);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 1));
  fs.renameSync(tmp, file);
  return file;
}

/** Buffer ids of every trial reel the ladder (and the format test) has booked for this brand. */
export function trialBufferIds(slug) {
  const ids = new Set();
  for (const c of Object.values(loadTrialState(slug).clips || {})) for (const s of Object.values(c.steps || {})) if (s && s.postId) ids.add(s.postId);
  const lab = readJson(path.join(cacheDir(slug), 'state', 'format-lab.json'), {}) || {};
  for (const p of lab.posts || []) if (p.trial && p.trial.bufferId) ids.add(p.trial.bufferId);
  return ids;
}
