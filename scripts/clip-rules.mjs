/**
 * clip-rules.mjs: the one place the clip length and score gates live. Everything that checks a clip reads these,
 * so the numbers are never restated (and never drift) in the command or the rules.
 * The aim and the ceiling come from the project (clips.target_seconds, clips.max_seconds); these are the defaults.
 */
export const CLIP_AIM = [18, 32];      // seconds: where a clip should land
export const CLIP_CEILING = 40;        // over this needs long: true and a reason
export const CLIP_LONG_CAP = 90;       // nothing is longer than this

/** null when the length is fine, else what to do about it. */
export function durationProblem(duration, { long = false, long_why = '' } = {}, { ceiling = CLIP_CEILING, aim = CLIP_AIM } = {}) {
  const d = Number(duration);
  if (!Number.isFinite(d) || d <= 0) return null;
  if (d > CLIP_LONG_CAP) return `${d.toFixed(1)}s is over the ${CLIP_LONG_CAP}s hard cap. Recut it.`;
  if (d > ceiling && !long) return `${d.toFixed(1)}s is over the ${ceiling}s ceiling (aim ${aim[0]} to ${aim[1]}s). Recut to the sharpest beat, or set long: true with a one line long_why (one per batch).`;
  if (d > ceiling && long && !String(long_why).trim()) return `${d.toFixed(1)}s is flagged long but has no long_why. Say in one line why this clip earns the length.`;
  return null;
}

/** null when the scorecard passes the gates, else the first failure. */
export function scorecardProblem(sc) {
  if (!sc) return null;
  const low = [['completeness', sc.c], ['understandability', sc.u], ['editing', sc.e]].filter(([, v]) => v != null && Number(v) < 4);
  if (low.length) return `${low.map(([k, v]) => `${k} ${v}`).join(', ')} is under 4. Rescope the clip or drop it.`;
  if (sc.conf != null && Number(sc.conf) < 75) return `confidence ${sc.conf} is under 75. Rescope the clip or drop it.`;
  return null;
}
