/**
 * theme.js: the only place colours and fonts live. Every layer reads COLORS and FONTS from here.
 *
 * The values below are neutral defaults. A render passes the brand (brand.yaml's brand.colors and brand.fonts,
 * copied into the plan as `plan.brand` by render.mjs) and every composition calls applyBrand(plan.brand) before it
 * draws, which rewrites these objects in place. One render is one brand, so a module level object is safe.
 *
 * brand.colors -> COLORS:  accent -> GOLD (the highlight: the aha in the hook, the spoken caption word),
 *                          accent_soft -> GOLD2, light -> CREAM (light text on dark), ink -> INK (dark panels),
 *                          paper -> PAPER (light cards), card -> CARD (dark card fill), alert -> ALERT.
 * brand.fonts  -> FONTS:   hook, caption, body (ui), display, mono, slides. Any Google Fonts family name works.
 * brand.colors.never: colour names that must never appear (lintPalette in plan-core checks the theme).
 */
export const DEFAULT_COLORS = {
  GOLD: '#F2C94C',     // the accent
  GOLD2: '#F7D774',    // a lighter accent: the spoken word in the captions
  CREAM: '#F4F1EA',    // light text on dark
  INK: '#16181D',      // dark background and panels
  WHITE: '#ffffff',
  CARD: '#15171B',     // dark card fill
  PAPER: '#F7F5F0',    // light card fill
  BLACK: '#000000',    // the bars look: true black above and below the footage
  YT_INK: '#0F1013',   // the one neutral behind every full screen visual
  YT_PANEL: '#1B1D22', // empty slots and pills on the ink
  YT_RED: '#D93A2B',   // the proof circle and the strike on a wrong belief, nothing else
  GOLD_DEEP: '#8A6A10', // the accent dark enough to read on a light card
};

export const DEFAULT_FONTS = {
  hook: 'Fraunces',
  caption: 'Montserrat',
  ui: 'Inter',
  display: 'Anton',
  mono: 'Geist Mono',
  slides: 'Bricolage Grotesque',   // the long video's own graphics (LongOverlays, HookType, LongVert)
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
/** `#rrggbb` + alpha -> rgba. Anything that is not a 6 digit hex comes back as it is. */
export function alpha(hex, a) {
  if (!HEX.test(String(hex))) return hex;
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
/** Mix two hex colours (t = 0 gives a, 1 gives b). */
export function mix(a, b, t) {
  if (!HEX.test(a) || !HEX.test(b)) return a;
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const c = (s) => Math.round(((pa >> s) & 255) + (((pb >> s) & 255) - ((pa >> s) & 255)) * t);
  return `#${[16, 8, 0].map((s) => c(s).toString(16).padStart(2, '0')).join('')}`;
}

const listeners = [];
/** Other palettes built from the theme (the graphics kit looks, the slide palette) refresh through this. */
export function onBrand(fn) { listeners.push(fn); fn(COLORS, FONT_FAMILIES); }

let lastKey = '';
/**
 * Apply a brand ({ colors, fonts } in brand.yaml's shape). Missing fields keep the defaults. Safe to call every frame:
 * it only does work when the brand changes.
 */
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

// film grain: an SVG turbulence tile, painted at a few percent
export const NOISE = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`;
