// looks.js: the three looks for the 16:9 graphics kit (Kit.tsx), built from the brand (theme.js): its accent, its ink
// and its light colour, its display and body faces, a slow glow and faint film grain. Plain JS so the palette lint test
// can read it. Every piece takes a `look`, so one cue renders in any of them:
//   paper  a light page: the brand's paper, ink text, the accent darkened enough to read on it
//   night  a dark page: the brand's ink, light text, the accent as it is
//   glass  frosted panels over a blurred still (kit/backdrop.jpg in the cache's public folder or <project>/kit/, a picture of the speaker's own room you drop
//          in; without it, the dark page shows through)
// Refreshed whenever a render applies its brand.
import { COLORS, FONTS, alpha, mix, onBrand } from '../../theme.js';

export const LOOKS = {};
export const KIT_FONTS = {};

function build(C) {
  const gold = C.GOLD, deep = C.GOLD_DEEP, hi = C.GOLD2;
  const paperBg = mix(C.PAPER, gold, 0.06);
  LOOKS.paper = {
    name: 'Paper',
    bg: paperBg, panel: mix(paperBg, C.INK, 0.04), card: C.PAPER, ink: mix(C.INK, '#000000', 0.1), muted: mix(C.INK, C.PAPER, 0.55), line: mix(paperBg, C.INK, 0.12),
    gold: deep, goldHi: mix(deep, gold, 0.5), goldSoft: alpha(gold, 0.16),
    goldText: `linear-gradient(135deg, ${mix(deep, gold, 0.5)} 0%, ${deep} 70%)`,
    edge: alpha(deep, 0.3), shadow: '0 30px 80px rgba(0,0,0,0.16), 0 6px 18px rgba(0,0,0,0.09)',
    glow: [alpha(gold, 0.3), alpha(hi, 0.1)], grain: 0.045, grainBlend: 'multiply',
    cardBg: C.PAPER, cardInk: mix(C.INK, '#000000', 0.1), backdrop: null,
  };
  LOOKS.night = {
    name: 'Night',
    bg: C.INK, panel: mix(C.INK, '#ffffff', 0.03), card: mix(C.INK, '#ffffff', 0.06), ink: C.CREAM, muted: mix(C.CREAM, C.INK, 0.35), line: mix(C.INK, '#ffffff', 0.12),
    gold, goldHi: hi, goldSoft: alpha(gold, 0.16),
    goldText: `linear-gradient(135deg, ${hi} 0%, ${gold} 45%, ${deep} 100%)`,
    edge: alpha(gold, 0.3), shadow: '0 30px 80px rgba(0,0,0,0.50), 0 6px 18px rgba(0,0,0,0.30)',
    glow: [alpha(gold, 0.16), alpha(hi, 0.08)], grain: 0.09, grainBlend: 'overlay',
    cardBg: alpha(mix(C.INK, '#ffffff', 0.06), 0.94), cardInk: C.CREAM, backdrop: null,
  };
  LOOKS.glass = {
    name: 'Glass',
    bg: C.YT_INK, panel: alpha(C.YT_INK, 0.55), card: alpha(C.YT_INK, 0.5), ink: C.CREAM, muted: mix(C.CREAM, C.INK, 0.25), line: alpha(C.CREAM, 0.18),
    gold: hi, goldHi: mix(hi, '#ffffff', 0.3), goldSoft: alpha(hi, 0.2),
    goldText: `linear-gradient(135deg, ${mix(hi, '#ffffff', 0.3)} 0%, ${hi} 50%, ${deep} 100%)`,
    edge: alpha(C.CREAM, 0.22), shadow: '0 30px 80px rgba(0,0,0,0.45)',
    glow: [alpha(gold, 0.1), alpha(hi, 0.06)], grain: 0.06, grainBlend: 'overlay',
    cardBg: alpha(C.YT_INK, 0.5), cardInk: C.CREAM, backdrop: 'backdrop.jpg', blur: 26,
  };
  KIT_FONTS.display = FONTS.hook;
  KIT_FONTS.body = FONTS.ui;
  KIT_FONTS.mono = FONTS.mono;
}
build(COLORS);
onBrand((C) => build(C));

// colors only, for the palette lint
export const lookColors = () => {
  const out = {};
  for (const [k, l] of Object.entries(LOOKS)) for (const [f, v] of Object.entries(l)) if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) out[`${k}.${f}`] = v;
  return out;
};
