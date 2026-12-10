// GuestClip: a guest share kit clip (gigs/guest-kit.mjs makes the props and renders it).
// 4:5 (1080x1350): the show's cover art, the show and guest names, and word timed captions in the show's own
// colors, over a 20 to 45 second cut of the episode audio. Made for the guest to post on publish day.
import React, { useEffect } from 'react';
import { AbsoluteFill, Audio, Easing, Img, continueRender, delayRender, interpolate, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { useBrand } from '../brand';

export type GcWord = { word: string; start: number; end: number };
export type GuestClipProps = {
  slug: string; fps: number; width: number; height: number; duration: number;
  audio: string; cover: string; show: string; guest: string; eyebrow?: string;
  bg: string; ink: string; accent: string; soft?: string;
  words: GcWord[];
};

const SANS = "'Inter', Helvetica, Arial, sans-serif";
const CAP = "'Montserrat', Helvetica, Arial, sans-serif";
const src = (p?: string) => (!p ? '' : /^https?:/.test(p) ? p : staticFile(p));
const ease = Easing.bezier(0.22, 1, 0.36, 1);
const fadeIn = (t: number, a: number, d = 0.35) => interpolate(t, [a, a + d], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease });

export const GuestClip: React.FC<GuestClipProps> = (p) => {
  useBrand(p as any);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const soft = p.soft || 'rgba(255,255,255,.72)';
  const k = fadeIn(t, 0.1, 0.5);
  const out = interpolate(t, [p.duration - 0.6, p.duration], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  // a slow breath on the art so the frame is never dead still
  const breathe = 1 + 0.012 * Math.sin((t / p.duration) * Math.PI);
  return (
    <AbsoluteFill style={{ background: p.bg, fontFamily: SANS, color: p.ink, opacity: out }}>
      <div style={{ position: 'absolute', left: 70, right: 70, top: 64, display: 'flex', alignItems: 'center', justifyContent: 'space-between', opacity: k }}>
        <div style={{ fontWeight: 700, fontSize: 30, color: soft, letterSpacing: '-0.01em' }}>{p.eyebrow || 'From the episode'}</div>
        <div style={{ width: 18, height: 18, borderRadius: 99, background: p.accent, opacity: 0.5 + 0.5 * Math.abs(Math.sin(t * 3)) }} />
      </div>
      <div style={{ position: 'absolute', left: (1080 - 620) / 2, top: 140, width: 620, height: 620, borderRadius: 40, overflow: 'hidden', boxShadow: '0 40px 90px rgba(0,0,0,.35)', opacity: k, scale: String(0.96 + 0.04 * k) }}>
        <Img src={src(p.cover)} style={{ width: '100%', height: '100%', objectFit: 'cover', scale: String(breathe) }} />
      </div>
      <div style={{ position: 'absolute', left: 70, right: 70, top: 800, textAlign: 'center', opacity: fadeIn(t, 0.4, 0.5) }}>
        <div style={{ fontWeight: 800, fontSize: 44, letterSpacing: '-0.02em', lineHeight: 1.1 }}>{p.show}</div>
        {p.guest ? <div style={{ display: 'inline-block', marginTop: 16, fontWeight: 700, fontSize: 30, color: p.bg, background: p.accent, borderRadius: 999, padding: '10px 26px' }}>with {p.guest}</div> : null}
      </div>
      <Captions words={p.words} t={t} ink={p.ink} accent={p.accent} />
      {p.audio ? <Audio src={src(p.audio)} /> : null}
    </AbsoluteFill>
  );
};

type Group = { start: number; end: number; words: GcWord[] };
function groups(words: GcWord[]): Group[] {
  const out: Group[] = [];
  let g: GcWord[] = [];
  const flush = () => { if (g.length) out.push({ start: g[0].start, end: g[g.length - 1].end, words: g }); g = []; };
  for (const w of words) {
    if (g.length && (g.length >= 3 || w.start - g[g.length - 1].end > 0.5)) flush();
    g.push(w);
    if (/[.?!,:;]$/.test(w.word) && g.length >= 2) flush();
  }
  flush();
  return out;
}
const Captions: React.FC<{ words: GcWord[]; t: number; ink: string; accent: string }> = ({ words, t, ink, accent }) => {
  const gs = React.useMemo(() => groups(words), [words]);
  const i = gs.findIndex((g, j) => t >= g.start - 0.08 && t < (gs[j + 1] ? Math.min(gs[j + 1].start - 0.08, g.end + 0.7) : g.end + 0.7));
  if (i < 0) return null;
  const g = gs[i];
  const pop = interpolate(t, [g.start - 0.08, g.start + 0.1], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease });
  const chars = g.words.reduce((n, w) => n + w.word.length, 0) + 2 * (g.words.length - 1);
  const size = Math.round(Math.min(72, (72 * 23) / Math.max(1, chars)));
  return (
    <div style={{ position: 'absolute', left: 40, right: 40, top: 960, height: 330, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ display: 'flex', flexWrap: 'nowrap', gap: 22, fontFamily: CAP, fontWeight: 800, fontSize: size, lineHeight: 1.1, letterSpacing: '-0.01em', opacity: pop, translate: `0 ${(1 - pop) * 10}px`, whiteSpace: 'nowrap' }}>
        {g.words.map((w, k) => {
          const on = t >= w.start - 0.03 && t <= w.end + 0.05;
          return <span key={k} style={{ color: on ? accent : ink }}>{w.word.replace(/[<>&]/g, '')}</span>;
        })}
      </div>
    </div>
  );
};
