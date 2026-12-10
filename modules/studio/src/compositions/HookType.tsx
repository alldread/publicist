import React from 'react';
import { Easing, Sequence, interpolate, staticFile, useVideoConfig } from 'remotion';
import { Audio } from '@remotion/media';
import { fitText } from '@remotion/layout-utils';
import { SLIDE, type Overlay } from './LongOverlays';

const W = 1920;
const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
export type HookWord = { w: string; s: number; e: number };

const DIM = 0.55;
const BLUR = 5;
export const HEAD_ABOVE = 228;
const MAX_PAGE = 17;

export const hookOf = (list: Overlay[] | undefined) => (list || []).find((o) => o.kind === 'hook' && o.words?.length);

export function hookDim(list: Overlay[] | undefined, t: number) {
  const h = hookOf(list);
  if (!h) return 0;
  return DIM * Math.min(interpolate(t, [h.t0 - 0.3, h.t0], [0, 1], clamp), interpolate(t, [h.t1, h.t1 + 0.6], [1, 0], { ...clamp, easing: Easing.inOut(Easing.cubic) }));
}
export const hookBlur = (list: Overlay[] | undefined, t: number) => (hookDim(list, t) / DIM) * BLUR;

function pagesOf(words: HookWord[]) {
  const pages: HookWord[][] = [];
  let cur: HookWord[] = [];
  const len = (p: HookWord[]) => p.reduce((n, x) => n + x.w.length + 1, -1);
  for (const w of words) {
    if (cur.length && len([...cur, w]) > MAX_PAGE) { pages.push(cur); cur = []; }
    cur.push(w);
    if (/[.,!?;:]$/.test(w.w)) { pages.push(cur); cur = []; }
  }
  if (cur.length) pages.push(cur);
  return pages;
}

const typedOf = (w: HookWord, t: number) => {
  if (t < w.s) return 0;
  const span = Math.max(0.08, Math.min(w.e - w.s, w.w.length * 0.06));
  return Math.min(w.w.length, Math.ceil(((t - w.s) / span) * w.w.length));
};

export const HookCaptions: React.FC<{ list?: Overlay[]; t: number; headTop: number; hidden: boolean }> = ({ list, t, headTop, hidden }) => {
  const h = hookOf(list);
  if (!h || hidden || t < h.t0 - 0.05 || t > h.t1 + 0.5) return null;
  const pages = pagesOf(h.words!);
  let pi = -1;
  for (let i = 0; i < pages.length; i++) if (pages[i][0].s <= t) pi = i;
  if (pi < 0) return null;
  const page = pages[pi];
  const last = page[page.length - 1];
  const out = interpolate(t, [last.e + 1.0, last.e + 1.2], [1, 0], clamp) * interpolate(t, [h.t1 + 0.2, h.t1 + 0.5], [1, 0], clamp);
  if (out <= 0) return null;
  const text = page.map((x) => x.w).join(' ');
  const { fontSize: fit } = fitText({ text, withinWidth: W - 200, fontFamily: SLIDE.faceName, fontWeight: 800 });
  const fs = Math.min(232, fit);
  const cap = fs * 0.72;
  const base = Math.max(cap + 56, headTop + cap * 0.5);
  let caretAt = -1;
  for (let i = 0; i < page.length; i++) if (page[i].s <= t) caretAt = i;
  const cur = caretAt >= 0 && t < page[caretAt].e + 0.12 ? caretAt : -1;
  const blink = t > last.e + 0.15 ? (Math.floor(t * 2.2) % 2 === 0 ? 1 : 0) : 1;
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, top: base - fs * 0.95, display: 'flex', justifyContent: 'center', opacity: out, pointerEvents: 'none' }}>
      <div style={{ fontFamily: SLIDE.face, fontWeight: 800, fontSize: fs, lineHeight: 1, letterSpacing: '-0.02em', whiteSpace: 'pre', color: SLIDE.cream, textShadow: '0 6px 30px rgba(0,0,0,.35)' }}>
        {page.map((x, i) => {
          const n = typedOf(x, t);
          const shown = x.w.slice(0, n), rest = x.w.slice(n);
          return (
            <React.Fragment key={i}>
              {i ? ' ' : ''}
              <span style={{ color: i === cur ? SLIDE.peach : SLIDE.cream }}>{shown}</span>
              {i === caretAt ? <span style={{ display: 'inline-block', width: fs * 0.07, height: fs * 0.78, marginLeft: fs * 0.04, translate: `0 ${fs * 0.08}px`, background: SLIDE.peach, opacity: blink, verticalAlign: 'baseline' }} /> : null}
              <span style={{ visibility: 'hidden' }}>{rest}</span>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};

export const HookSfx: React.FC<{ list?: Overlay[]; hiddenAt: (t: number) => boolean }> = ({ list, hiddenAt }) => {
  const { fps } = useVideoConfig();
  const h = hookOf(list);
  if (!h) return null;
  const hits: number[] = [];
  let prev = -1;
  for (const w of h.words!) {
    const letters = w.w.replace(/[^A-Za-z0-9$%]/g, '').length;
    const span = Math.max(0.08, Math.min(w.e - w.s, w.w.length * 0.06));
    for (let i = 0; i < letters; i++) {
      const t = w.s + (span * i) / Math.max(1, letters);
      if (t - prev < 0.05 || hiddenAt(t)) continue;
      hits.push(t); prev = t;
    }
  }
  return (
    <>
      {hits.map((t, i) => (
        <Sequence key={i} from={Math.round(t * fps)} durationInFrames={Math.round(0.15 * fps)} layout="none" name="type key">
          <Audio src={staticFile(`sfx/stage/type${1 + ((i * 5 + 3) % 8)}.wav`)} volume={0.16 + 0.04 * (((i * 7) % 5) / 4)} />
        </Sequence>
      ))}
    </>
  );
};
