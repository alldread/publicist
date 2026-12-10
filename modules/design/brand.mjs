export const LOOKS = ['poster', 'sheet', 'quiet'];

export const DEFAULTS = {
  colors: { ink: '#16181D', paper: '#F1F2F4', light: '#F7F8FA', accent: '#2F6FEB', accent_soft: '#9DBBF5', never: [] },
  fonts: { hook: 'Bricolage Grotesque', caption: 'Inter', body: 'Inter' },
  design: {
    looks: ['poster', 'sheet', 'quiet'],
    custom_look: null,
    emphasis: null,
    extra_colors: [],
    watermark: true,
    watermark_on_reels: false,
    allow_gradients: false,
    reel_backgrounds: true,
    punctuation: { long_dash: false, hyphen_between_letters: true, straight_quotes: 'warn' },
    words: {
      max_lines: 3,
      max_words: 14,
      banned_openers: ['That', 'This', 'It', 'They', 'Because', 'And', 'But'],
    },
    floors: { text: 28, body: 38, reel_text: 48 },
    clearance: 28,
    reels: {
      seconds: [14, 20],
      word_ms: 190, hook_word_ms: 160,
      safe_zone: { top: 0.14, bottom: 0.35, left: 60, right: 150 },
    },
    grid_crop: true,
    visual_required: 'covers',
    min_contrast: 4.5,
    cold_read: true,
  },
};

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
export function merge(base, over) {
  if (!isObj(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = isObj(v) && isObj(base[k]) ? merge(base[k], v) : v;
  return out;
}

export function designOf(project) {
  const data = (project && project.data) || {};
  const brand = data.brand || {};
  const colors = merge(DEFAULTS.colors, brand.colors || {});
  const fonts = merge(DEFAULTS.fonts, brand.fonts || {});
  const design = merge(DEFAULTS.design, data.design || {});
  if (!Array.isArray(design.looks) || !design.looks.length) design.looks = [...DEFAULTS.design.looks];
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

export function fontRoles(fonts) {
  return { display: fonts.hook || fonts.display, label: fonts.caption || fonts.label || fonts.body, text: fonts.body || fonts.text || fonts.caption };
}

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
export const HUE_FAMILIES = {
  red: [[345, 360], [0, 12]], orange: [[12, 40]], yellow: [[40, 65]], green: [[65, 165]], teal: [[165, 195]], cyan: [[180, 200]],
  blue: [[195, 255]], indigo: [[230, 260]], purple: [[260, 300]], violet: [[255, 290]], magenta: [[290, 330]], pink: [[300, 350]],
};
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
export function contrast(a, b) {
  const lum = (hex) => { const c = hexToRgb(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
