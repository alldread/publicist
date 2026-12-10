// HookType: the cold open's spoken hook typed out big behind the speaker's head, karaoke style (2026-12-05).
//
// The usual "text behind the subject" open: the room goes down to about half light and softens, the words type on
// letter by letter as he says them (the word he is saying in peach, the ones said in cream, a caret after the last
// letter), three or so words a page, sitting just above his head so his head covers the bottom of the middle letters.
// Each letter that lands gets one quiet typewriter key (single strikes cut from one ElevenLabs take, sfx/stage/type1-8),
// at about a fifth of his voice's level, never two keys closer than 50 ms. It hides under a full screen slide.
// Placed by a `hook` item in the project's overlays.json ({kind:'hook', at, until}); the long form pipeline fills in the words.
import React from 'react';
import { Easing, Sequence, interpolate, staticFile, useVideoConfig } from 'remotion';
import { Audio } from '@remotion/media';
import { fitText } from '@remotion/layout-utils';
import { SLIDE, type Overlay } from './LongOverlays';

const W = 1920;
const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
export type HookWord = { w: string; s: number; e: number };

const DIM = 0.55;          // how far the room goes down (brightness 0.45): cream type reads on his cream wall
const BLUR = 5;            // and how soft
export const HEAD_ABOVE = 228;    // his head's top sits this far above the face point at scale 1 (measured on Video 1)
const MAX_PAGE = 17;       // characters a page holds (about three words)

export const hookOf = (list: Overlay[] | undefined) => (list || []).find((o) => o.kind === 'hook' && o.words?.length);

/** How far the room is dimmed: in with the hook, out over 0.6 s after it. */
export function hookDim(list: Overlay[] | undefined, t: number) {
  const h = hookOf(list);
  if (!h) return 0;
  return DIM * Math.min(interpolate(t, [h.t0 - 0.3, h.t0], [0, 1], clamp), interpolate(t, [h.t1, h.t1 + 0.6], [1, 0], { ...clamp, easing: Easing.inOut(Easing.cubic) }));
}
export const hookBlur = (list: Overlay[] | undefined, t: number) => (hookDim(list, t) / DIM) * BLUR;

/** Pages: break after a stop or comma, or when the next word would overflow the page. */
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

/** Letters of a word shown at t: typed across the word (no slower than 60 ms a letter, done by its end). */
const typedOf = (w: HookWord, t: number) => {
  if (t < w.s) return 0;
  const span = Math.max(0.08, Math.min(w.e - w.s, w.w.length * 0.06));
  return Math.min(w.w.length, Math.ceil(((t - w.s) / span) * w.w.length));
};

export const HookCaptions: React.FC<{ list?: Overlay[]; t: number; headTop: number; hidden: boolean }> = ({ list, t, headTop, hidden }) => {
  const h = hookOf(list);
  if (!h || hidden || t < h.t0 - 0.05 || t > h.t1 + 0.5) return null;
  const pages = pagesOf(h.words!);
  // the page on screen: the last one that has started; it stays up through a pause, at most 1.2 s after its last word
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
  // just above his head: the baseline half the cap height into it, never off the top
  const cap = fs * 0.72;
  const base = Math.max(cap + 56, headTop + cap * 0.5);
  // the word he is saying: the last one started, lit until just after it ends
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
              {/* the letters still to come hold their room, so the page does not shift as it types */}
              <span style={{ visibility: 'hidden' }}>{rest}</span>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};

/** One quiet key per letter as it lands, never two within 50 ms, none under a full screen slide. */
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
