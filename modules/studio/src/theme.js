export const DEFAULT_COLORS = {
  GOLD: '#F2C94C',
  GOLD2: '#F7D774',
  CREAM: '#F4F1EA',
  INK: '#16181D',
  WHITE: '#ffffff',
  CARD: '#15171B',
  PAPER: '#F7F5F0',
  BLACK: '#000000',
  YT_INK: '#0F1013',
  YT_PANEL: '#1B1D22',
  YT_RED: '#D93A2B',
  GOLD_DEEP: '#8A6A10',
};

export const DEFAULT_FONTS = {
  hook: 'Fraunces',
  caption: 'Montserrat',
  ui: 'Inter',
  display: 'Anton',
  mono: 'Geist Mono',
  slides: 'Bricolage Grotesque',
};

export const COLORS = { ...DEFAULT_COLORS };
export const FONTS = {};
export const FONT_FAMILIES = { ...DEFAULT_FONTS };

const STACK = {
  hook: 'Georgia, serif',
  caption: 'Helvetica, Arial, sans-serif',
  ui: 'Helvetica, Arial, sans-serif',
  display: "Impact, 'Arial Narrow', sans-serif",
  mono: 'ui-monospace, Menlo, monospace',
};
function setFonts(fams) {
  for (const k of Object.keys(STACK)) FONTS[k] = `'${String(fams[k]).replace(/'/g, '')}', ${STACK[k]}`;
}
setFonts(FONT_FAMILIES);

const HEX = /^#[0-9a-f]{6}$/i;
export function alpha(hex, a) {
  if (!HEX.test(String(hex))) return hex;
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
export function mix(a, b, t) {
  if (!HEX.test(a) || !HEX.test(b)) return a;
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const c = (s) => Math.round(((pa >> s) & 255) + (((pb >> s) & 255) - ((pa >> s) & 255)) * t);
  return `#${[16, 8, 0].map((s) => c(s).toString(16).padStart(2, '0')).join('')}`;
}

const listeners = [];
export function onBrand(fn) { listeners.push(fn); fn(COLORS, FONT_FAMILIES); }

let lastKey = '';
export function applyBrand(brand) {
  const key = JSON.stringify(brand || null);
  if (key === lastKey) return;
  lastKey = key;
  const c = (brand && brand.colors) || {};
  const f = (brand && brand.fonts) || {};
  Object.assign(COLORS, DEFAULT_COLORS);
  const pick = (v) => (HEX.test(String(v || '')) ? String(v) : null);
  if (pick(c.accent)) { COLORS.GOLD = c.accent; COLORS.GOLD2 = pick(c.accent_soft) || mix(c.accent, '#ffffff', 0.25); COLORS.GOLD_DEEP = mix(c.accent, '#000000', 0.42); }
  else if (pick(c.accent_soft)) COLORS.GOLD2 = c.accent_soft;
  if (pick(c.light)) COLORS.CREAM = c.light;
  if (pick(c.ink)) { COLORS.INK = c.ink; COLORS.CARD = mix(c.ink, '#000000', 0.08); COLORS.YT_INK = mix(c.ink, '#000000', 0.3); COLORS.YT_PANEL = mix(c.ink, '#ffffff', 0.06); }
  if (pick(c.paper)) COLORS.PAPER = c.paper;
  if (pick(c.card)) COLORS.CARD = c.card;
  if (pick(c.alert)) COLORS.YT_RED = c.alert;
  Object.assign(FONT_FAMILIES, DEFAULT_FONTS);
  if (f.hook) FONT_FAMILIES.hook = f.hook;
  if (f.caption) FONT_FAMILIES.caption = f.caption;
  if (f.body) FONT_FAMILIES.ui = f.body;
  if (f.display) FONT_FAMILIES.display = f.display;
  if (f.mono) FONT_FAMILIES.mono = f.mono;
  if (f.slides) FONT_FAMILIES.slides = f.slides;
  setFonts(FONT_FAMILIES);
  for (const fn of listeners) fn(COLORS, FONT_FAMILIES);
}

export const NOISE = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`;
