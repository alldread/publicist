// beats-check.mjs: build a video's beats and prove them with the studio's own validators (plan-core.js): the vertical
// stage rules (validatePlan) for a short, the Long rules (validateLongPlan) for the YouTube video. A card whose beat
// breaks a rule is dropped and the beats are rebuilt (a few rounds), so a bad card never stops a job.
// Without the studio module installed, the beats are built the same way and the studio's checks are skipped.
import { buildBeats, LOOK_STAGE, LONG_KIND_OF } from './beats.mjs';
import { planCore } from './studio.mjs';

const core = (await planCore()) || {};
export const HAS_STUDIO = typeof core.validatePlan === 'function';
// the long beats are always built in the Long shape (the studio's Long composition); its validator runs when present
export const HAS_LONG = true;
const CUT = new Set(['studio', 'loft', 'gallery', 'paper', 'ink', 'split']);

/** A plan of the right shape around some beats, only for checking (media paths are stand ins). */
export function checkPlanFor({ look, long, duration, words, beats, face }) {
  const ws = words.map(({ word, start, end, br }) => ({ word, start, end, ...(br ? { br: true } : {}) }));
  const bs = beats.map(({ card, ...b }) => b);
  if (long) {
    if (typeof core.validateLongPlan !== 'function') return [];
    const st = { plate: CUT.has(look) ? 'plate.png' : null, ...(face ? { faceX: face.x, faceY: face.y, ...(face.box ? { face: face.box } : {}) } : {}) };
    return core.validateLongPlan(core.normalizeLong({ format: 'long', slug: 'check', base: 'base.mp4', matte: CUT.has(look) ? 'speaker.webm' : null, look, duration, fps: 30, words: ws, stage: st, beats: bs, sounds: [] }));
  }
  if (!HAS_STUDIO) return [];
  const st = LOOK_STAGE[look] || { style: 'paper' };
  return core.validatePlan(core.normalizePlan({ slug: 'check', base: 'base.mp4', matte: 'speaker.webm', duration, fps: 30, look: 'stage', hook: { text: '' }, words: ws, stage: { ...st, plate: 'plate.png' }, beats: bs, sounds: [] }));
}

/** cards -> beats that pass. Returns {beats, errs, dropped} (errs only when even the plain beats fail). */
export function settleBeats({ cards, words, duration, look, long = false, face = null, openTitle = false }) {
  const st = LOOK_STAGE[look] || { style: 'paper' };
  let cs = [...(cards || [])];
  const dropped = [];
  for (let round = 0; round < 8; round++) {
    const { beats } = buildBeats(cs, words, duration, { style: st.style, openTitle, long: long && HAS_LONG, kind: LONG_KIND_OF[look] || 'plain' });
    const errs = checkPlanFor({ look, long, duration, words, beats, face });
    if (!errs.length) return { beats, errs: [], dropped };
    const bad = new Set();
    for (const e of errs) {
      const m = e.match(/^beat(\d+)|^b(\d+)i\d+/);
      if (m) { const b = beats[Number(m[1] || m[2]) - 1]; if (b && b.card != null) bad.add(b.card); }
    }
    if (!bad.size) { if (openTitle) { openTitle = false; continue; } return { beats, errs, dropped }; }
    for (const i of bad) dropped.push({ card: cs[i], why: errs.find((e) => true) });
    cs = cs.filter((_, i) => !bad.has(i));
  }
  return { beats: [], errs: ['the beats would not settle'], dropped };
}
