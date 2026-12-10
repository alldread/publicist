import React, { useEffect } from 'react';
import { AbsoluteFill, continueRender, delayRender, useCurrentFrame, useVideoConfig, Audio, Easing, Img, interpolate, staticFile } from 'remotion';
import { useBrand, type EditPlan } from '../shared';
import { layoutFor, H, W } from '../plan-core';
import { COLORS } from '../theme';
import { Base, Scrim, Callouts, Captions, Hook, CardFrame, Debug, Cutout, Stage, StageBase, StageCutout, Sfx } from '../layers';

const CycleText: React.FC<{ plan: EditPlan }> = ({ plan }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const cyc = (plan as any).styleCycle as { seg: number; variants: { style?: Record<string, unknown>; hookText?: string }[] };
  const k = Math.floor(frame / fps / Math.max(0.05, cyc.seg)) % cyc.variants.length;
  return (
    <>
      {cyc.variants.map((v, i) => {
        const vp = { ...plan, style: { ...(v.style || {}) }, hook: { ...plan.hook, text: v.hookText ?? plan.hook.text } } as EditPlan;
        const vl = layoutFor(vp);
        return (
          <AbsoluteFill key={i} style={{ opacity: i === k ? 1 : 0 }}>
            <Captions plan={vp} layout={vl} />
            <Hook plan={vp} layout={vl} />
          </AbsoluteFill>
        );
      })}
    </>
  );
};

export const Reel: React.FC<EditPlan> = (plan) => {
  const layout = layoutFor(plan);
  const cycling = Boolean((plan as any).styleCycle?.variants?.length);
  useBrand(plan);
  if (plan.look === 'stage') {
    return (
      <AbsoluteFill style={{ background: COLORS.YT_INK }}>
        <StageBase plan={plan} /><Stage plan={plan} layer="back" /><StageCutout plan={plan} />
        <Stage plan={plan} layer="front" />
        <Captions plan={plan} layout={layout} />
        <Sfx plan={plan} />
        {plan.debug ? <Debug plan={plan} /> : null}
      </AbsoluteFill>
    );
  }
  return (
    <AbsoluteFill style={{ background: plan.look === 'bars' ? COLORS.BLACK : COLORS.INK }}>
      <Base plan={plan} layout={layout} />
      <Callouts plan={plan} layout={layout} placement="behind" />
      <Cutout plan={plan} />
      <Scrim plan={plan} layout={layout} />
      <Callouts plan={plan} layout={layout} placement="front" />
      {cycling ? <CycleText plan={plan} /> : <><Captions plan={plan} layout={layout} /><Hook plan={plan} layout={layout} /></>}
      {plan.look === 'card' && plan.card ? <CardFrame plan={plan} /> : null}
      {plan.debug ? <Debug plan={plan} /> : null}
    </AbsoluteFill>
  );
};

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
      <GuestCaptions words={p.words} t={t} ink={p.ink} accent={p.accent} />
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
const GuestCaptions: React.FC<{ words: GcWord[]; t: number; ink: string; accent: string }> = ({ words, t, ink, accent }) => {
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
