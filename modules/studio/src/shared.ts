import { staticFile, continueRender, delayRender } from 'remotion';
import { FONT_FAMILIES, applyBrand, type Brand } from './theme';
import { useEffect } from 'react';

const KIT_FAMILIES = ['Bricolage Grotesque', 'Geist', 'Geist Mono', 'Space Mono'];
const loaded = new Set<string>();
let pending: Promise<unknown> = Promise.resolve();
let localCss: Promise<string> | null = null;

function inject(css: string, id: string) {
  if (typeof document === 'undefined' || document.getElementById(id)) return;
  const el = document.createElement('style');
  el.id = id;
  el.textContent = css;
  document.head.appendChild(el);
}

async function local(): Promise<string> {
  if (!localCss) {
    localCss = fetch(staticFile('fonts/fonts.css'))
      .then((r) => (r.ok ? r.text() : ''))
      .then((t) => { const css = t.split('FONTDIR/').join(staticFile('fonts/')); if (css) inject(css, 'sm-fonts-local'); return css; })
      .catch(() => '');
  }
  return localCss;
}

const AXES = [':ital,wght@0,100..900;1,100..900', ':wght@100..900', ':ital,wght@0,400;0,700;1,400;1,700', ':wght@400;700', ''];
async function google(family: string): Promise<boolean> {
  const fam = encodeURIComponent(family).replace(/%20/g, '+');
  for (const ax of AXES) {
    try {
      const r = await fetch(`https://fonts.googleapis.com/css2?family=${fam}${ax}&display=block`);
      if (!r.ok) continue;
      inject(await r.text(), `sm-font-${family.replace(/\W+/g, '-')}`);
      return true;
    } catch { continue; }
  }
  return false;
}

const timeout = <T,>(p: Promise<T>, ms: number, v: T) => Promise.race([p, new Promise<T>((res) => setTimeout(() => res(v), ms))]);

export function ensureFonts(extra: (string | null | undefined)[] = []): Promise<unknown> {
  const want = [...new Set([...Object.values(FONT_FAMILIES), ...KIT_FAMILIES, ...extra].filter((x): x is string => Boolean(x)))].filter((f) => !loaded.has(f));
  if (!want.length) return pending;
  want.forEach((f) => loaded.add(f));
  const run = async () => {
    const css = await local();
    const missing = want.filter((f) => !css.includes(`'${f}'`) && !css.includes(`"${f}"`) && !css.includes(`family: ${f};`));
    const got = await Promise.all(missing.map((f) => google(f)));
    const failed = missing.filter((_, i) => !got[i]);
    if (failed.length) console.warn(`[fonts] not loaded (fallback face used): ${failed.join(', ')}. Run fetch-fonts.mjs for an offline copy.`);
    await Promise.all(want.flatMap((f) => ['400', '700', '900', 'italic 700'].map((w) => document.fonts.load(`${w} 40px '${f}'`).catch(() => null))));
  };
  pending = Promise.all([pending, timeout(run(), 25000, undefined)]);
  return pending;
}

export function useBrand(props: { brand?: Brand; style?: { hookFont?: string; capFont?: string } | null } | null | undefined) {
  applyBrand(props?.brand);
  const extra = [props?.style?.hookFont, props?.style?.capFont];
  useEffect(() => {
    const handle = delayRender('brand fonts');
    ensureFonts(extra).then(() => document.fonts.ready).then(() => continueRender(handle)).catch(() => continueRender(handle));
  }, []);
}

export type Word = { word: string; start: number; end: number; br?: boolean };
export type CueKind = 'proof' | 'web' | 'logo' | 'image' | 'number' | 'quote' | 'name';
export type Anchor = 'left' | 'right' | 'top' | 'track' | 'above';
export type Cue = {
  id: string;
  kind: CueKind;
  t0: number;
  t1: number;
  anchor: Anchor;
  src?: string;
  text?: string;
  sub?: string;
  confidence?: number;
  render?: boolean;
  placement?: 'behind' | 'front';
  support?: boolean;
  proof?: 'headline' | 'youtube' | 'github' | 'homepage' | 'logo' | 'cutout';
  w?: number; h?: number;
  place?: { mode: 'room' | 'head'; x: number; y: number; w: number; h: number; tag: string; head: number; body: number; block: number; text: number; front: boolean; anchorT: number; off: [number, number] | null; memberW?: Record<string, number>; clearUntil?: number };
  run?: string | null; runIndex?: number; runSize?: number; runEach?: number;
  fontPx?: number;
  hasMasthead?: boolean;
  mast?: string;
  textRect?: { x: number; y: number; w: number; h: number };
  url?: string; views?: number; claim?: string;
};
export type TrackFrame = { t: number; face: [number, number, number, number] | null; tip: [number, number] | null; pointing: boolean; board?: [number, number, number, number] | null };
export type Camera = { fps: number; frames: [number, number, number, number][]; reliable: boolean; okFrac: number; medianInliers: number; badSpans: [number, number][] };
export type Track = { fps: number; frames: TrackFrame[]; spans: { t0: number; t1: number; side: string; tip: [number, number] }[]; camera?: Camera | null };
export type Hook = { text: string; holdS: number; fadeS: number; shift: number | 'max'; pos: 'center' | 'bottom' | 'top'; bg: 'gradient' | 'none' | 'band'; fadeWhenSaid?: boolean };
export type HookStyle = { font: 'hook' | 'caption'; weight: number; color: 'cream' | 'white'; goldItalic: boolean; shadow: boolean; grow: boolean; letterSpacing: string; lineHeight: number; transform: 'none' | 'uppercase' };
export type StageItem = {
  id: string; kind: 'title' | 'icon' | 'type' | 'grid' | 'slide'; at: number; sound?: false; src?: string;
  from?: number; to?: number; breaks?: number[]; size?: number; end?: string;
  icon?: string; label?: string; gold?: boolean; text?: string;
  icons?: string[]; cols?: number; lit?: number; litAt?: number;
};
export type LongLook = 'studio' | 'loft' | 'gallery' | 'paper' | 'ink' | 'split' | 'fullframe' | 'letterbox' | 'card';
export type Punch = { t0: number; t1: number; z: number; push?: boolean };
export type Beat = { id: string; layout: 'center' | 'left' | 'right' | 'punch' | 'split' | 'out' | 'back'; t0: number; t1: number; items: StageItem[] };
export type EditPlan = {
  slug: string;
  base: string;
  duration: number;
  fps: number;
  size: [number, number];
  look: 'fullframe' | 'coaching' | 'card' | 'bars' | 'stage' | LongLook;
  format?: 'long';
  punches?: Punch[];
  stage?: { preset?: string; drawn?: string | Record<string, string> | null; setPos?: string; style: 'paper' | 'ink' | 'split' | 'set' | 'room' | 'plain'; plate: string | null; set?: string | null; cards?: 'set' | 'ink' | 'split' | 'paper'; srcW?: number; faceX: number; faceY: number; zoom: number; push: number; face?: [number, number, number, number]; nudge?: number; setY?: number; setW?: number; setH?: number };
  beats?: Beat[];
  sounds?: { t: number; name: string; vol?: number }[];
  video?: { w: number; h: number } | null;
  hook: Hook;
  words: Word[];
  captions: { size: number; perGroup: number; seamSpans?: [number, number][]; none?: boolean };
  cues: Cue[];
  track?: Track | null;
  matte?: string | null;
  sfx?: boolean;
  avoid?: [number, number, number, number][];
  card?: { topic: string; label: string; handle: string; logo?: string | null; lifeS: number } | null;
  brand?: import('./theme').Brand;
  style?: Record<string, any>;
  styleCycle?: { seg: number; variants: { style?: Record<string, unknown>; hookText?: string }[] };
  intro?: { zoom?: number; out?: number; hold?: number; fade?: number } | null;
  debug?: boolean;
};
export type Layout = {
  look: string; videoH: number; videoTop: number; capTop: number; capH: number; capSize: number; capPad: number; capTransform: 'uppercase' | 'none'; capWeight: number;
  hookTop: number; hookH: number; hookPad: number; hookAlign: 'left' | 'center'; hookJustify: 'center' | 'flex-end';
  hookMin: number; hookMax: number; featherY: number | null; featherH: number; panelY: number | null; hookBg: string; hookShift: number;
  hookStyle: HookStyle;
};
