/**
 * brand.mjs: everything the design module reads from a brand file, with sensible defaults.
 *
 * The look of every designed post comes from brand.yaml: the colours (brand.colors), the fonts
 * (brand.fonts), the watermark, and the `design:` block (which looks this brand uses and the
 * house taste settings: watermark on reels, the punctuation rules, the word ceilings, the reel
 * pacing). Nothing here is one person's taste hard coded: every rule that was a taste is a
 * setting with a default, and the defaults are written down below (the example brand.yaml shows the fields).
 *
 *   import { designOf } from './brand.mjs';
 *   const d = designOf(project);   // project from loadProject(), or null for the plain defaults
 */
export const LOOKS = ['poster', 'sheet', 'quiet'];

export const DEFAULTS = {
  colors: { ink: '#16181D', paper: '#F1F2F4', light: '#F7F8FA', accent: '#2F6FEB', accent_soft: '#9DBBF5', never: [] },
  fonts: { hook: 'Bricolage Grotesque', caption: 'Inter', body: 'Inter' },
  design: {
    looks: ['poster', 'sheet', 'quiet'],   // the looks this brand may use; the first is the default
    custom_look: null,                      // a CSS file in the brand folder, used when a piece says look: "brand"
    emphasis: null,                         // bar | marker | color | underline; null: each look's own
    extra_colors: [],                       // more hex colours the lint accepts
    watermark: true,                        // one watermark per still and slide (false: none anywhere)
    watermark_on_reels: false,              // Instagram prints the account name under every reel already
    allow_gradients: false,                 // flat grounds read as designed; gradients read as templates
    reel_backgrounds: true,                 // a reel scene may play a picture or a video behind the words
    punctuation: { long_dash: false, hyphen_between_letters: true, straight_quotes: 'warn' },
    words: {
      max_lines: 3,                         // a block of hand set lines on one canvas
      max_words: 14,                        // words in one block
      banned_openers: ['That', 'This', 'It', 'They', 'Because', 'And', 'But'],
    },
    floors: { text: 28, body: 38, reel_text: 48 },   // px on the 1080 wide canvas
    clearance: 28,                          // px between any letter and any picture
    reels: {
      seconds: [14, 20],                    // a designed reel runs this long
      word_ms: 190, hook_word_ms: 160,      // karaoke pacing
      safe_zone: { top: 0.14, bottom: 0.35, left: 60, right: 150 },   // Instagram Reels UI (fractions of height, px from the sides)
    },
    grid_crop: true,                        // warn when a portrait post puts words in the strip the profile grid crops
    visual_required: 'covers',              // a non text visual on: 'covers' (stills, carousel covers, every reel scene), 'all', or 'off'
    min_contrast: 4.5,                      // the lint fails a brand whose text colours read below this on their ground
    cold_read: true,                        // a fresh reader must pass the words before a render ships
  },
};

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
export function merge(base, over) {
  if (!isObj(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = isObj(v) && isObj(base[k]) ? merge(base[k], v) : v;
  return out;
}

/** The brand's design settings: { colors, fonts, design, watermark, banned, name, dir }. */
export function designOf(project) {
  const data = (project && project.data) || {};
  const brand = data.brand || {};
  const colors = merge(DEFAULTS.colors, brand.colors || {});
  const fonts = merge(DEFAULTS.fonts, brand.fonts || {});
  const design = merge(DEFAULTS.design, data.design || {});
  if (!Array.isArray(design.looks) || !design.looks.length) design.looks = [...DEFAULTS.design.looks];
  // the dash rule lives in voice: (voice.no_dashes, voice.no_hyphens); it wins over design.punctuation
  const v = data.voice || {};
  if (v.no_dashes !== undefined) design.punctuation = { ...design.punctuation, long_dash: v.no_dashes === false };
  if (v.no_hyphens !== undefined) design.punctuation = { ...design.punctuation, hyphen_between_letters: v.no_hyphens !== true };
  return {
    name: data.name || '', slug: data.slug || (project && project.slug) || '', dir: (project && project.dir) || null,
    colors, fonts, design,
    watermark: design.watermark ? String(data.watermark || '') : '',
    banned: (data.voice && data.voice.banned_phrases) || [],
    notes: brand.design_notes || '',
  };
}

/** The fonts a brand uses, by role: display (hooks), label (small labels, data), text (body). */
export function fontRoles(fonts) {
  return { display: fonts.hook || fonts.display, label: fonts.caption || fonts.label || fonts.body, text: fonts.body || fonts.text || fonts.caption };
}

// ---- colour helpers (shared by the build and the lint) ----
export function hexToRgb(hex) {
  let h = String(hex).trim().replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}
export function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
/** Hue families a brand can ban by name in brand.colors.never. Each is [from, to] degrees (wraps past 360). */
export const HUE_FAMILIES = {
  red: [[345, 360], [0, 12]], orange: [[12, 40]], yellow: [[40, 65]], green: [[65, 165]], teal: [[165, 195]], cyan: [[180, 200]],
  blue: [[195, 255]], indigo: [[230, 260]], purple: [[260, 300]], violet: [[255, 290]], magenta: [[290, 330]], pink: [[300, 350]],
};
/** The banned family a colour falls in, or null. Greys and near greys (low saturation) are never a hue. */
export function bannedHue(hex, never = []) {
  const rgb = hexToRgb(hex); if (!rgb) return null;
  const [h, s, l] = rgbToHsl(rgb);
  if (s < 0.18 || l < 0.08 || l > 0.96) return null;
  for (const name of never) {
    const ranges = HUE_FAMILIES[String(name).toLowerCase()];
    if (ranges && ranges.some(([a, b]) => h >= a && h <= b)) return String(name).toLowerCase();
  }
  return null;
}
/** WCAG contrast ratio of two hex colours. */
export function contrast(a, b) {
  const lum = (hex) => { const c = hexToRgb(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
