// settings.mjs: what the long form planners need to know about the brand, read from brand.yaml with safe defaults.
// Every one of these was one person's taste in the original system; here each is a brand setting (see projects/example/brand.yaml).
const DASH = /[‐-―-]/;

function get(data, dotted, def) {
  let cur = data;
  for (const k of dotted.split('.')) { if (cur == null) return def; cur = cur[k]; }
  return cur == null ? def : cur;
}

/** Words or phrases -> one case insensitive whole word pattern (null when the list is empty). */
export function topicPattern(list) {
  const items = (list || []).map((s) => String(s).trim()).filter(Boolean);
  if (!items.length) return null;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  return new RegExp(`\\b(${items.map(esc).join('|')})\\b`, 'i');
}

/**
 * The long form settings of a brand (project.data from loadProject, or a plain object in tests).
 * Returns {speaker, brand, about, audience, avoidTopics, avoidRe, noDashes, dashRe, privateNote, look, shorts,
 *          shortSeconds, gate, cutout, intro, overlays, dropCardKinds, colors, fonts, slideLook}
 */
export function longFormSettings(data = {}) {
  const lf = get(data, 'long_form', {}) || {};
  const houseRules = (get(data, 'voice.house_rules', []) || []).join(' ');
  const noDashes = get(data, 'voice.no_dashes') ?? lf.no_dashes ?? /no hyphens|no dashes/i.test(houseRules);
  const avoidTopics = [...(lf.avoid_topics || [])];
  const colors = get(data, 'brand.colors', {}) || {};
  return {
    speaker: get(data, 'name', 'the speaker'),
    brand: get(data, 'brand_name', ''),
    about: get(data, 'one_line', ''),
    audience: get(data, 'audience.who', ''),
    avoid: (get(data, 'content.avoid', []) || []).map(String),
    avoidTopics,
    avoidRe: topicPattern(avoidTopics),
    noDashes: Boolean(noDashes),
    dashRe: noDashes ? DASH : /(?!)/,
    privateNote: lf.private_note || 'Never keep a private person\'s name, a customer\'s or member\'s details, or anything said off the record.',
    look: lf.look || 'ink',
    shorts: Number.isFinite(Number(lf.shorts)) ? Number(lf.shorts) : 3,
    shortSeconds: lf.short_seconds || get(data, 'clips.target_seconds') || [18, 32],
    shortCeiling: lf.short_ceiling || get(data, 'clips.max_seconds') || 40,
    gate: { c: 4, u: 4, e: 4, conf: 75, ...(lf.gate || {}) },
    cutout: { engine: 'auto', subject: 'person, microphone, microphone stand', corridorkey: 'intro', ...(lf.cutout || {}) },
    intro: lf.intro ?? true,
    overlays: lf.overlays || 'auto',
    dropCardKinds: lf.drop_card_kinds || ['type'],
    colors,
    fonts: get(data, 'brand.fonts', {}) || {},
    // the second layer's palette: the brand's own colours unless the brand names a slide look
    slideLook: {
      dark: lf.slide_look?.dark || colors.ink || '#13213C',
      light: lf.slide_look?.light || colors.paper || '#F5F1E6',
      accent: lf.slide_look?.accent || colors.accent || '#B34915',
      accentSoft: lf.slide_look?.accent_soft || colors.accent_soft || '#EC8D55',
      font: lf.slide_look?.font || get(data, 'brand.fonts.slides') || get(data, 'brand.fonts.hook', 'Bricolage Grotesque'),
    },
  };
}

/** The house rules block every planner prompt carries, built from the brand. */
export function houseRules(s) {
  return [
    s.noDashes ? 'Written copy (title, description, chapter titles, hooks, card labels) uses no hyphens and no dashes of any kind, sentence case, plain words.' : 'Written copy (title, description, chapter titles, hooks, card labels) uses sentence case and plain words.',
    s.privateNote,
    ...(s.avoidTopics.length ? [`Never keep a story about: ${s.avoidTopics.join(', ')}.`] : []),
    ...s.avoid.map((a) => `Avoid: ${a}`),
  ];
}

/** The client's long form settings, loaded from its brand.yaml (the defaults when the project has none). */
export async function loadSettings() {
  const { loadProject } = await import('../../../lib/env.mjs');
  const project = await loadProject();
  return longFormSettings(project.data || {});
}
