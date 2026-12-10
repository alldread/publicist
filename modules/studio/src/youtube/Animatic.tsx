import React, { useEffect, useMemo } from 'react';
import { AbsoluteFill, Easing, Img, continueRender, delayRender, interpolate, staticFile, useCurrentFrame, useVideoConfig, random, Audio, OffthreadVideo, Sequence } from 'remotion';
import { useBrand } from '../shared';
import { COLORS, FONTS, NOISE } from '../theme.js';
import { parseFigure, formatFigure, groupAt, groupWords } from '../plan-core';
import { LOOKS } from './kit/looks';
import { YTKit, type KitProps } from './kit/Kit';

export type YTTimed = { text: string; at: number };
export type YTProps = {
  kind: 'map' | 'list' | 'number' | 'deal' | 'math' | 'keyline' | 'proof' | 'story' | 'compare' | 'lowerthird';
  placement: 'full' | 'beside' | 'lower';
  duration: number;
  fps?: number;
  title?: string;
  items?: YTTimed[];
  rows?: { k: string; v: string; at: number }[];
  value?: string; label?: string;
  text?: string;
  src?: string; circle?: [number, number, number, number] | null; circleAt?: number;
  left?: { title: string; line: string }; right?: { title: string; line: string }; rightAt?: number;
  tiles?: string[]; active?: number;
  name?: string; line?: string;
};

const W = 1920, H = 1080;
const BESIDE = { x: 1190, w: 670 };
const ease = Easing.bezier(0.22, 1, 0.36, 1);
const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
const inAt = (t: number, a: number, d = 0.3) => interpolate(t, [a, a + d], [0, 1], { ...clamp, easing: ease });
const pop = (t: number, a: number, d = 0.32) => {
  const x = interpolate(t, [a, a + d], [0, 1], clamp);
  return x <= 0 ? 0 : x >= 1 ? 1 : 1 + 0.08 * Math.sin(Math.PI * x) * (1 - x) + (ease(x) - 1);
};
const src = (p?: string) => (!p ? '' : /^(https?:|data:)/.test(p) ? p : staticFile(p));

const Ops: React.FC<{ s: string }> = ({ s }) => (
  <>{s.split(/([×÷=+−→])/g).map((x, i) => /^[×÷=+−→]$/.test(x) ? <span key={i} style={{ fontFamily: FONTS.ui, fontWeight: 800, fontSize: '0.8em', verticalAlign: '0.08em', margin: '0 0.06em' }}>{x}</span> : <React.Fragment key={i}>{x}</React.Fragment>)}</>
);
const Marked: React.FC<{ text: string; gold?: string }> = ({ text, gold = COLORS.GOLD }) => (
  <>{String(text).split(/(\*[^*]+\*)/g).map((s, i) => /^\*[^*]+\*$/.test(s) ? <span key={i} style={{ color: gold }}><Ops s={s.slice(1, -1)} /></span> : <span key={i}><Ops s={s} /></span>)}</>
);

const Ink: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <AbsoluteFill style={{ background: COLORS.YT_INK }}>
    <AbsoluteFill style={{ background: 'radial-gradient(ellipse at 50% 45%, rgba(255,255,255,0.045), rgba(0,0,0,0) 62%)' }} />
    <AbsoluteFill style={{ backgroundImage: NOISE, opacity: 0.05, mixBlendMode: 'overlay' }} />
    {children}
  </AbsoluteFill>
);

const Panel: React.FC<{ t: number; dur: number; children: React.ReactNode; top?: number }> = ({ t, dur, children, top }) => {
  const a = inAt(t, 0, 0.28), out = interpolate(t, [dur - 0.25, dur], [1, 0], clamp);
  return (
    <div style={{ position: 'absolute', left: BESIDE.x, width: BESIDE.w, top: top ?? '50%',
      transform: `${top == null ? 'translateY(-50%) ' : ''}translateX(${(1 - a) * 40}px)`,
      opacity: a * out, background: 'rgba(14,13,11,0.9)', borderRadius: 22, padding: '40px 44px', boxShadow: '0 24px 60px rgba(0,0,0,0.35)' }}>
      {children}
    </div>
  );
};

const Eyebrow: React.FC<{ text?: string; size?: number }> = ({ text, size = 30 }) => text ? (
  <div style={{ fontFamily: FONTS.hook, fontStyle: 'italic', fontWeight: 500, fontSize: size, color: COLORS.GOLD, marginBottom: 18, letterSpacing: '0.005em' }}>{text}</div>
) : null;

const KeyLine: React.FC<{ p: YTProps; t: number }> = ({ p, t }) => {
  const words = String(p.text || '').split(/\s+/).filter(Boolean);
  const units: string[] = [];
  for (let i = 0; i < words.length; i++) {
    if (words[i].startsWith('*') && !words[i].endsWith('*')) {
      let j = i; let s = words[i];
      while (j + 1 < words.length && !words[j].endsWith('*')) { j++; s += ' ' + words[j]; }
      units.push(s); i = j;
    } else units.push(words[i]);
  }
  const len = String(p.text || '').replace(/\*/g, '').length;
  const size = len > 60 ? 104 : len > 38 ? 128 : 156;
  return (
    <Ink>
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', padding: '0 170px' }}>
        <div style={{ fontFamily: FONTS.display, fontSize: size, lineHeight: 1.08, color: COLORS.WHITE, textTransform: 'uppercase', textAlign: 'center', letterSpacing: '0.005em', textWrap: 'balance' }}>
          {units.map((u, i) => {
            const a = pop(t, 0.06 + i * 0.07, 0.3);
            return <span key={i} style={{ display: 'inline-block', marginRight: '0.24em', opacity: Math.min(1, a * 1.4), transform: `translateY(${(1 - a) * 26}px)` }}><Marked text={u} /></span>;
          })}
        </div>
      </AbsoluteFill>
    </Ink>
  );
};

const Slot: React.FC<{ n: number; text: string; on: number; size: number; compact?: boolean }> = ({ n, text, on, size, compact }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: compact ? 22 : 30, marginBottom: compact ? 18 : 26 }}>
    <div style={{ flex: 'none', width: size * 1.05, height: size * 1.05, borderRadius: 999, display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontFamily: FONTS.display, fontSize: size * 0.58, color: on > 0.5 ? COLORS.YT_INK : COLORS.GOLD,
      background: on > 0.5 ? COLORS.GOLD : 'transparent', border: `3px solid ${COLORS.GOLD}`, transform: `scale(${1 + 0.12 * Math.sin(Math.PI * Math.min(1, on))})` }}>{n}</div>
    <div style={{ position: 'relative', flex: 1, height: size * 1.05, display: 'flex', alignItems: 'center' }}>
      <div style={{ position: 'absolute', inset: 0, borderRadius: 14, background: COLORS.YT_PANEL, opacity: 1 - on }} />
      <div style={{ position: 'relative', fontFamily: FONTS.display, fontSize: size * 0.82, lineHeight: 1, color: COLORS.WHITE, textTransform: 'uppercase',
        opacity: on, transform: `translateX(${(1 - on) * 30}px)`, paddingLeft: on < 1 ? 0 : 0, whiteSpace: 'nowrap' }}><Marked text={text} /></div>
    </div>
  </div>
);

const List: React.FC<{ p: YTProps; t: number }> = ({ p, t }) => {
  const items = p.items || [];
  const longest = Math.max(1, ...items.map((it) => String(it.text).replace(/\*/g, '').length));
  const fit = (avail: number, max: number) => Math.min(max, Math.floor(avail / (longest * 0.47 * 0.82 + 1.05 + 0.4)));
  if (p.placement === 'beside') {
    const size = Math.max(34, fit(582 - 22, items.length > 3 ? 56 : 64));
    return (
      <Panel t={t} dur={p.duration}>
        <Eyebrow text={p.title} size={32} />
        {items.map((it, i) => <Slot key={i} n={i + 1} text={it.text} on={pop(t, it.at)} size={size} compact />)}
      </Panel>
    );
  }
  const size = Math.max(44, fit(1540 - 30, items.length > 5 ? 70 : 86));
  return (
    <Ink>
      <div style={{ position: 'absolute', left: 190, right: 190, top: '50%', transform: 'translateY(-50%)' }}>
        {p.title ? <div style={{ fontFamily: FONTS.display, fontSize: 64, color: COLORS.CREAM, textTransform: 'uppercase', marginBottom: 46, opacity: inAt(t, 0) }}><Marked text={p.title} /></div> : null}
        {items.map((it, i) => <div key={i} style={{ opacity: inAt(t, 0.08 + i * 0.05, 0.25) }}><Slot n={i + 1} text={it.text} on={pop(t, it.at)} size={size} /></div>)}
      </div>
    </Ink>
  );
};

const NumberPop: React.FC<{ p: YTProps; t: number }> = ({ p, t }) => {
  const fig = parseFigure(p.value || '');
  const k = interpolate(t, [0.15, 1.15], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
  const shown = fig ? formatFigure(fig, fig.value * k) : String(p.value || '');
  const len = String(p.value || '').length;
  const size = Math.min(len > 8 ? 120 : len > 6 ? 150 : 180, Math.floor((p.placement === 'full' ? 1500 : 582) / Math.max(1, len * 0.5)));
  const body = (
    <>
      <div style={{ fontFamily: FONTS.display, fontSize: size, lineHeight: 1, color: COLORS.GOLD, transform: `scale(${0.9 + 0.1 * pop(t, 0.05, 0.4)})`, transformOrigin: 'left center', whiteSpace: 'nowrap' }}>{shown}</div>
      {p.label ? <div style={{ fontFamily: FONTS.ui, fontWeight: 600, fontSize: 38, lineHeight: 1.22, color: COLORS.WHITE, marginTop: 18, opacity: inAt(t, 0.35) }}><Marked text={p.label} /></div> : null}
    </>
  );
  if (p.placement === 'full') return <Ink><AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}><div>{body}</div></AbsoluteFill></Ink>;
  return <Panel t={t} dur={p.duration}>{body}</Panel>;
};

const Deal: React.FC<{ p: YTProps; t: number }> = ({ p, t }) => {
  const rows = p.rows || [];
  const full = p.placement === 'full';
  const fs = full ? 50 : 46;
  const grid = (
    <div style={{ display: 'grid', gridTemplateColumns: full ? '1fr 1fr' : '1.1fr 1fr', columnGap: full ? 34 : 16, rowGap: full ? 22 : 14 }}>
      {rows.map((r, i) => {
        const on = pop(t, r.at, 0.3);
        return (
          <React.Fragment key={i}>
            <div style={{ borderRadius: 14, background: COLORS.YT_PANEL, padding: full ? '22px 30px' : '14px 20px', fontFamily: FONTS.ui, fontWeight: 600, fontSize: full ? fs * 0.8 : fs * 0.72, color: COLORS.CREAM, opacity: inAt(t, 0.05 + i * 0.05) }}>{r.k}</div>
            <div style={{ position: 'relative', borderRadius: 14, padding: full ? '22px 30px' : '14px 20px', background: on > 0.5 ? COLORS.GOLD : COLORS.YT_PANEL, transform: `scale(${1 + 0.06 * Math.sin(Math.PI * Math.min(1, on))})` }}>
              <div style={{ fontFamily: FONTS.display, fontSize: fs, lineHeight: 1.05, color: COLORS.YT_INK, opacity: on, whiteSpace: 'nowrap' }}>{r.v}</div>
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
  if (!full) return <Panel t={t} dur={p.duration}><Eyebrow text={p.title} />{grid}</Panel>;
  return (
    <Ink>
      <div style={{ position: 'absolute', left: 330, right: 330, top: '50%', transform: 'translateY(-50%)' }}>
        {p.title ? <div style={{ fontFamily: FONTS.display, fontSize: 70, color: COLORS.WHITE, textTransform: 'uppercase', textAlign: 'center', marginBottom: 44, opacity: inAt(t, 0) }}><Marked text={p.title} /></div> : null}
        {grid}
      </div>
    </Ink>
  );
};

const MathBuild: React.FC<{ p: YTProps; t: number }> = ({ p, t }) => {
  const lines = p.items || [];
  const last = lines.length - 1;
  return (
    <Ink>
      <div style={{ position: 'absolute', left: 260, right: 260, top: '50%', transform: 'translateY(-50%)' }}>
        <Eyebrow text={p.title} size={40} />
        {lines.map((l, i) => {
          const on = pop(t, l.at, 0.32);
          const ans = i === last && lines.length > 1;
          return (
            <div key={i} style={{ display: 'flex', alignItems: 'baseline', gap: 26, marginTop: ans ? 30 : 12, paddingTop: ans ? 30 : 0,
              borderTop: ans ? `3px solid rgba(235,185,74,${0.6 * on})` : 'none', opacity: Math.min(1, on * 1.3), transform: `translateY(${(1 - on) * 24}px)` }}>
              <div style={{ fontFamily: FONTS.display, fontSize: ans ? 118 : 84, lineHeight: 1.04, color: ans ? COLORS.GOLD : COLORS.WHITE, textTransform: 'uppercase', textWrap: 'balance' }}><Marked text={l.text} /></div>
            </div>
          );
        })}
      </div>
    </Ink>
  );
};

const Proof: React.FC<{ p: YTProps; t: number }> = ({ p, t }) => {
  const push = interpolate(t, [0, p.duration], [1, 1.05], clamp);
  const c = p.circle;
  const ca = p.circleAt ?? 0.9;
  const draw = interpolate(t, [ca, ca + 0.55], [1, 0], { ...clamp, easing: Easing.inOut(Easing.cubic) });
  const FW = 1560, FH = 880;
  return (
    <Ink>
      <div style={{ position: 'absolute', left: (W - FW) / 2, top: (H - FH) / 2 + 20, width: FW, height: FH, borderRadius: 18, overflow: 'hidden', background: '#ffffff',
        boxShadow: '0 30px 80px rgba(0,0,0,0.55)', opacity: inAt(t, 0, 0.25), transform: `scale(${push})` }}>
        <Img src={src(p.src)} style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top' }} />
        {c ? (
          <svg width={FW} height={FH} style={{ position: 'absolute', inset: 0 }}>
            <ellipse cx={(c[0] + c[2] / 2) * FW} cy={(c[1] + c[3] / 2) * FH} rx={c[2] / 2 * FW * 1.1 + 10} ry={c[3] / 2 * FH * 1.18 + 8}
              fill="none" stroke={COLORS.YT_RED} strokeWidth={9} strokeLinecap="round" pathLength={1} strokeDasharray="1 1" strokeDashoffset={draw}
              transform={`rotate(-1 ${(c[0] + c[2] / 2) * FW} ${(c[1] + c[3] / 2) * FH})`} />
          </svg>
        ) : null}
      </div>
      {p.label ? (
        <div style={{ position: 'absolute', left: (W - FW) / 2, top: 26, fontFamily: FONTS.ui, fontWeight: 600, fontSize: 30, color: COLORS.CREAM, opacity: inAt(t, 0.2) }}>{p.label}</div>
      ) : null}
    </Ink>
  );
};

const Story: React.FC<{ p: YTProps; t: number }> = ({ p, t }) => {
  const k = interpolate(t, [0, Math.max(1, p.duration)], [1.0, 1.08], clamp);
  return (
    <AbsoluteFill style={{ background: COLORS.YT_INK, overflow: 'hidden' }}>
      <Img src={src(p.src)} style={{ width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${k})` }} />
      <AbsoluteFill style={{ background: 'linear-gradient(180deg, rgba(0,0,0,0) 62%, rgba(0,0,0,0.55) 100%)' }} />
      {p.label ? (
        <div style={{ position: 'absolute', left: 80, bottom: 70, fontFamily: FONTS.display, fontSize: 64, lineHeight: 1, color: COLORS.WHITE, textTransform: 'uppercase',
          opacity: inAt(t, 0.25), transform: `translateY(${(1 - inAt(t, 0.25)) * 18}px)`, textShadow: '0 4px 24px rgba(0,0,0,0.6)' }}><Marked text={p.label} /></div>
      ) : null}
    </AbsoluteFill>
  );
};

const Compare: React.FC<{ p: YTProps; t: number }> = ({ p, t }) => {
  const ra = p.rightAt ?? 1.2;
  const strike = interpolate(t, [ra - 0.35, ra], [0, 1], { ...clamp, easing: ease });
  const col = (side: { title: string; line: string } | undefined, on: number, wrong: boolean) => (
    <div style={{ flex: 1, padding: '0 60px', opacity: on, transform: `translateY(${(1 - on) * 24}px)` }}>
      <div style={{ fontFamily: FONTS.display, fontSize: 104, lineHeight: 1.08, textTransform: 'uppercase', color: wrong ? 'rgba(243,236,221,0.55)' : COLORS.GOLD }}>
        <span style={wrong ? { backgroundImage: `linear-gradient(${COLORS.YT_RED}, ${COLORS.YT_RED})`, backgroundRepeat: 'no-repeat', backgroundPosition: 'left 54%',
          backgroundSize: `${strike * 100}% 9px`, WebkitBoxDecorationBreak: 'clone', boxDecorationBreak: 'clone', padding: '0 6px' } : undefined}>{side?.title}</span>
      </div>
      <div style={{ fontFamily: FONTS.ui, fontWeight: 500, fontSize: 40, lineHeight: 1.3, color: wrong ? 'rgba(243,236,221,0.6)' : COLORS.WHITE, marginTop: 30 }}><Marked text={side?.line || ''} /></div>
    </div>
  );
  return (
    <Ink>
      <AbsoluteFill style={{ flexDirection: 'row', alignItems: 'center', padding: '0 110px' }}>
        {col(p.left, inAt(t, 0.05), true)}
        <div style={{ width: 2, height: 420, background: 'rgba(243,236,221,0.16)' }} />
        {col(p.right, inAt(t, ra, 0.35), false)}
      </AbsoluteFill>
    </Ink>
  );
};

const MapTiles: React.FC<{ p: YTProps; t: number }> = ({ p, t }) => {
  const tiles = p.tiles || [];
  const act = p.active || 1;
  const n = tiles.length;
  const tw = Math.min(330, (W - 240 - (n - 1) * 30) / n);
  return (
    <Ink>
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
        {p.title ? <div style={{ fontFamily: FONTS.hook, fontStyle: 'italic', fontSize: 44, color: COLORS.GOLD, marginBottom: 46, opacity: inAt(t, 0) }}>{p.title}</div> : null}
        <div style={{ display: 'flex', gap: 30 }}>
          {tiles.map((label, i) => {
            const isAct = i + 1 === act, done = i + 1 < act;
            const on = inAt(t, 0.05 + i * 0.06, 0.28);
            const lit = isAct ? pop(t, 0.35 + n * 0.06, 0.35) : 0;
            return (
              <div key={i} style={{ width: tw, height: tw * 1.1, borderRadius: 24, padding: 28, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
                background: isAct ? `rgba(235,185,74,${0.12 * lit})` : COLORS.YT_PANEL, border: `3px solid ${isAct ? COLORS.GOLD : 'rgba(243,236,221,0.10)'}`,
                opacity: on * (done ? 0.55 : 1), transform: `translateY(${(1 - on) * 30}px) scale(${1 + 0.06 * lit})` }}>
                <div style={{ fontFamily: FONTS.display, fontSize: tw * 0.36, lineHeight: 1, color: isAct ? COLORS.GOLD : done ? COLORS.GOLD : 'rgba(243,236,221,0.4)' }}>{done ? '✓' : i + 1}</div>
                <div style={{ fontFamily: FONTS.display, fontSize: Math.min(46, tw * 0.15), lineHeight: 1.05, textTransform: 'uppercase', color: isAct ? COLORS.WHITE : 'rgba(243,236,221,0.7)', textWrap: 'balance' }}>{label}</div>
              </div>
            );
          })}
        </div>
      </AbsoluteFill>
    </Ink>
  );
};

const LowerThird: React.FC<{ p: YTProps; t: number }> = ({ p, t }) => {
  const a = inAt(t, 0, 0.32), out = interpolate(t, [p.duration - 0.25, p.duration], [1, 0], clamp);
  return (
    <div style={{ position: 'absolute', left: 90, bottom: 90, opacity: a * out, transform: `translateX(${(1 - a) * -30}px)`, background: 'rgba(14,13,11,0.9)', borderRadius: 18, padding: '24px 34px' }}>
      <div style={{ fontFamily: FONTS.display, fontSize: 58, lineHeight: 1, color: COLORS.WHITE, textTransform: 'uppercase' }}>{p.name}</div>
      {p.line ? <div style={{ fontFamily: FONTS.ui, fontWeight: 600, fontSize: 30, color: COLORS.GOLD, marginTop: 12, opacity: inAt(t, 0.2) }}>{p.line}</div> : null}
    </div>
  );
};

export const YTGraphic: React.FC<YTProps> = (p) => {
  useBrand(p as any);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const body = (() => {
    switch (p.kind) {
      case 'keyline': return <KeyLine p={p} t={t} />;
      case 'list': return <List p={p} t={t} />;
      case 'number': return <NumberPop p={p} t={t} />;
      case 'deal': return <Deal p={p} t={t} />;
      case 'math': return <MathBuild p={p} t={t} />;
      case 'proof': return <Proof p={p} t={t} />;
      case 'story': return <Story p={p} t={t} />;
      case 'compare': return <Compare p={p} t={t} />;
      case 'map': return <MapTiles p={p} t={t} />;
      case 'lowerthird': return <LowerThird p={p} t={t} />;
      default: return null;
    }
  })();
  return <AbsoluteFill style={{ width: W, height: H }}>{body}</AbsoluteFill>;
};

export type ThumbWallProps = { variant: 'burst' | 'mosaic' | 'avalanche'; count: number; cutout?: string; thumbDir: string; thumbs?: string[]; children?: React.ReactNode };

const L = LOOKS.night;
const thumb = (dir: string, i: number, thumbs?: string[]) => staticFile(thumbs?.[i] || `${dir}/${String(i).padStart(3, '0')}.jpg`);

const Tile: React.FC<{ src: string; w: number; style: React.CSSProperties }> = ({ src, w, style }) => (
  <Img src={src} style={{ position: 'absolute', width: w, height: (w * 9) / 16, objectFit: 'cover', borderRadius: w * 0.025,
    boxShadow: '0 10px 30px rgba(0,0,0,0.55)', ...style }} />
);

const Burst: React.FC<{ n: number; dir: string; thumbs?: string[] }> = ({ n, dir, thumbs }) => {
  const f = useCurrentFrame();
  const tiles = [];
  for (let i = 0; i < n; i++) {
    const start = Math.floor(random(`s${i}`) * 40);
    const t = (f - start) / 26;
    if (t <= 0) continue;
    const ang = random(`a${i}`) * Math.PI * 2;
    const dist = Easing.out(Easing.cubic)(Math.min(t, 1)) * (700 + random(`d${i}`) * 900);
    const z = interpolate(Math.min(t, 1.4), [0, 1.4], [0.15, 1.1 + random(`z${i}`) * 0.9]);
    const x = W / 2 + Math.cos(ang) * dist * 1.5 - 160;
    const y = H * 0.42 + Math.sin(ang) * dist - 90;
    const rot = (random(`r${i}`) - 0.5) * 70 * Math.min(t, 1);
    const blur = Math.max(0, 6 - t * 8);
    tiles.push(<Tile key={i} src={thumb(dir, i, thumbs)} w={320} style={{ left: x, top: y, transform: `scale(${z}) rotate(${rot}deg)`,
      filter: `blur(${blur}px) brightness(${0.75 + 0.25 * Math.min(t, 1)})`, zIndex: Math.round(z * 100) }} />);
  }
  const flash = interpolate(f, [0, 3, 10], [0.9, 0.6, 0], { extrapolateRight: 'clamp' });
  return <>{tiles}<AbsoluteFill style={{ background: `radial-gradient(circle at 50% 40%, rgba(255,240,210,${flash}) 0%, transparent 55%)`, zIndex: 400 }} /></>;
};

const Mosaic: React.FC<{ n: number; dir: string; thumbs?: string[] }> = ({ n, dir, thumbs }) => {
  const f = useCurrentFrame();
  const cols = 15, w = 220, gap = 8, rows = Math.ceil(n / cols);
  const tiles = [];
  for (let i = 0; i < Math.min(n, cols * rows); i++) {
    const c = i % cols, r = Math.floor(i / cols);
    const start = Math.floor(random(`m${i}`) * 50);
    const t = Math.min(1, Math.max(0, (f - start) / 5));
    if (t <= 0) continue;
    const s = interpolate(t, [0, 1], [2.2, 1]);
    tiles.push(<Tile key={i} src={thumb(dir, i, thumbs)} w={w} style={{ left: c * (w + gap) - 160, top: r * ((w * 9) / 16 + gap) - 120,
      transform: `scale(${s})`, opacity: t, boxShadow: 'none' }} />);
  }
  return <AbsoluteFill style={{ transform: 'perspective(1800px) rotateX(8deg) rotateZ(-7deg) scale(1.15)', transformOrigin: '50% 45%' }}>{tiles}</AbsoluteFill>;
};

const Avalanche: React.FC<{ n: number; dir: string; thumbs?: string[] }> = ({ n, dir, thumbs }) => {
  const f = useCurrentFrame();
  const tiles = [];
  for (let i = 0; i < n; i++) {
    const start = Math.floor((i / n) * 60 + random(`v${i}`) * 6);
    const t = Math.min(1, Math.max(0, (f - start) / 9));
    if (t <= 0) continue;
    const x = random(`x${i}`) * (W + 200) - 260;
    const yEnd = random(`y${i}`) * (H + 120) - 160;
    const y = interpolate(Easing.in(Easing.quad)(t), [0, 1], [-400, yEnd]);
    const rot = (random(`q${i}`) - 0.5) * 50;
    const sq = t >= 1 ? 1 : 1.08;
    tiles.push(<Tile key={i} src={thumb(dir, i, thumbs)} w={300} style={{ left: x, top: y, transform: `rotate(${rot}deg) scale(${sq})` }} />);
  }
  return <>{tiles}</>;
};

export const ThumbWall: React.FC<ThumbWallProps> = ({ variant, count, cutout, thumbDir, thumbs, children }) => {
  const f = useCurrentFrame();
  const push = interpolate(f, [0, 90], [1.0, 1.08]);
  return (
    <AbsoluteFill style={{ background: L.bg, overflow: 'hidden' }}>
      <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 45%, ${L.glow[0]} 0%, transparent 60%)` }} />
      {variant === 'burst' && <Burst n={count} dir={thumbDir} thumbs={thumbs} />}
      {variant === 'mosaic' && <Mosaic n={count} dir={thumbDir} thumbs={thumbs} />}
      {variant === 'avalanche' && <Avalanche n={count} dir={thumbDir} thumbs={thumbs} />}
      <AbsoluteFill style={{ background: 'radial-gradient(ellipse 34% 60% at 50% 62%, rgba(10,10,12,0.72) 0%, rgba(10,10,12,0.25) 60%, transparent 85%)', zIndex: 500 }} />
      <AbsoluteFill style={{ zIndex: 600, transform: `scale(${push})`, transformOrigin: '50% 30%' }}>
        {children ?? (cutout ? <Img src={staticFile(cutout)} style={{ position: 'absolute', height: H * 1.25, left: '50%', bottom: -H * 0.12, transform: 'translateX(-50%)',
          filter: `drop-shadow(0 0 28px ${L.glow[0]}) drop-shadow(0 0 2px rgba(255,220,170,0.6))` }} /> : null)}
      </AbsoluteFill>
      <AbsoluteFill style={{ background: 'radial-gradient(ellipse at center, transparent 55%, rgba(0,0,0,0.55) 100%)', zIndex: 700 }} />
    </AbsoluteFill>
  );
};

export type AnimaticPose = { src: string; t0: number; t1: number; flip?: boolean; x?: number; height?: number };
type SketchBase = { kind: 'sketch'; poses: AnimaticPose[]; bg?: string; bgs?: { src: string; t0: number; t1: number }[] };
type AnimaticKitCue = Omit<KitProps, 'kind'> & { kind: KitProps['kind'] | 'wall'; id: string; t0: number };
export type AnimaticProps = {
  fps: number;
  duration: number;
  audio: string;
  base: SketchBase | { kind: 'video'; src: string; head?: [number, number]; zoom?: number };
  cues: (YTProps & { id: string; t0: number })[];
  kitCues?: AnimaticKitCue[];
  camera?: Camera;
  tag?: string;
  captions?: CaptionWord[];
};

const PAPER = '#F4EFE4';

export type CaptionWord = { word: string; start: number; end: number; br?: boolean };
const AnimaticCaptions: React.FC<{ words: CaptionWord[] }> = ({ words }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const groups = useMemo(() => groupWords(words, 5), [words]);
  const g = groupAt(groups, t);
  if (!g) return null;
  const pop = interpolate(t, [g.start - 0.05, g.start + 0.17], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.back(1.3)) });
  const fade = interpolate(t, [g.start - 0.05, g.start + 0.1], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <div style={{ position: 'absolute', left: 120, right: 120, bottom: 54, height: 96, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ display: 'flex', flexWrap: 'nowrap', justifyContent: 'center', alignItems: 'baseline', gap: 22, whiteSpace: 'nowrap',
        fontFamily: FONTS.caption, fontWeight: 900, fontSize: 56, lineHeight: 1.2, textTransform: 'uppercase', opacity: fade, scale: String(0.92 + 0.08 * pop) }}>
        {g.words.map((w: CaptionWord, i: number) => {
          const on = t >= w.start - 0.03 && t <= w.end + 0.03;
          return (
            <span key={i} style={{ display: 'inline-block', color: on ? COLORS.GOLD2 : COLORS.WHITE, scale: on ? '1.05' : '1',
              WebkitTextStroke: '7px rgba(0,0,0,.85)', paintOrder: 'stroke fill', textShadow: '0 3px 14px rgba(0,0,0,.85)' }}>{w.word.trim().replace(/[<>&]/g, '')}</span>
          );
        })}
      </div>
    </div>
  );
};

export type Camera = { shift: { t: number; v: number }[]; zoom: { t: number; v: number; push?: number }[] };
const HEAD = { x: 960, y: 400 };
function camAt(cam: Camera | undefined, t: number) {
  if (!cam) return { shift: 0, zoom: 1 };
  let shift = 0;
  for (let i = 0; i < cam.shift.length; i++) {
    const k = cam.shift[i]; if (t < k.t) break;
    const prev = i ? cam.shift[i - 1].v : 0;
    shift = prev + (k.v - prev) * interpolate(t, [k.t, k.t + 0.5], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.bezier(0.16, 1, 0.3, 1) });
  }
  let zoom = 1;
  for (let i = 0; i < cam.zoom.length; i++) {
    const k = cam.zoom[i]; if (t < k.t) break;
    const prev = i ? cam.zoom[i - 1].v : 1;
    zoom = k.push ? prev + (k.v - prev) * interpolate(t, [k.t, k.t + k.push], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.quad) }) : k.v;
  }
  return { shift, zoom };
}
const animSrc = (p: string) => (/^(https?:|data:)/.test(p) ? p : staticFile(p));

const SketchPose: React.FC<{ pose: AnimaticPose; i: number; bg?: string; cam?: Camera; t0: number }> = ({ pose, i, bg, cam, t0 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const len = Math.max(1, (pose.t1 - pose.t0) * fps);
  const k = interpolate(frame, [0, len], [1.0, 1.02]);
  const boil = Math.floor(frame / 4) % 3;
  const c = camAt(cam, t0 + frame / fps);
  return (
    <AbsoluteFill style={{ background: PAPER, overflow: 'hidden' }}>
      {bg ? <Img src={animSrc(bg)} style={{ position: 'absolute', inset: 0, width: 1920, height: 1080, objectFit: 'cover', transformOrigin: `${HEAD.x}px ${HEAD.y}px`,
        transform: `translateX(${c.shift * 0.35}px) scale(${1.3 + (c.zoom - 1) * 0.6})` }} /> : null}
      <AbsoluteFill style={{ transformOrigin: `${HEAD.x}px ${HEAD.y}px`, transform: `translateX(${c.shift}px) scale(${c.zoom})` }}>
        <div style={{ position: 'absolute', left: HEAD.x - 806, bottom: -40, width: 1520, height: 1000, transform: `scale(${1.17 * k}) ${pose.flip ? 'scaleX(-1)' : ''}`, transformOrigin: '50% 100%',
          filter: `url(#boil${boil}) drop-shadow(0 6px 18px rgba(40,25,10,0.25))` }}>
          <Img src={animSrc(pose.src)} style={{ width: '100%', height: '100%', objectFit: 'contain', objectPosition: 'center bottom' }} />
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const poseAt = (base: SketchBase, frame: number, fps: number) => base.poses.find((p) => frame >= Math.round(p.t0 * fps) && frame < Math.round(p.t1 * fps));

const SketchFigure: React.FC<{ pose: AnimaticPose; t: number; cam?: Camera }> = ({ pose, t, cam }) => {
  const c = camAt(cam, t);
  const breathe = 1 + 0.006 * Math.sin((2 * Math.PI * t) / 3.6);
  const sway = 0.4 * Math.sin((2 * Math.PI * t) / 7.3) + (c.shift < -10 ? 0.6 : 0);
  const height = pose.height != null ? pose.height * 1080 : 1170;
  const width = height * 1520 / 1000;
  const x = pose.x != null ? pose.x * 1920 : HEAD.x - 46;
  return (
    <AbsoluteFill style={{ transformOrigin: `${HEAD.x}px ${HEAD.y}px`, transform: `translateX(${c.shift}px) scale(${c.zoom})` }}>
      <div style={{ position: 'absolute', left: x - width / 2, bottom: pose.height != null ? 0 : -40, width, height,
        transform: `rotate(${sway}deg) scaleY(${breathe}) ${pose.flip ? 'scaleX(-1)' : ''}`, transformOrigin: '50% 100%', filter: 'drop-shadow(0 6px 18px rgba(40,25,10,0.25))' }}>
        <Img src={animSrc(pose.src)} style={{ width: '100%', height: '100%', objectFit: 'contain', objectPosition: 'center bottom' }} />
      </div>
    </AbsoluteFill>
  );
};

const SketchRooms: React.FC<{ base: SketchBase; cam?: Camera }> = ({ base, cam }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps, c = camAt(cam, t), bgs = base.bgs || [];
  const i = bgs.findIndex((b) => frame >= Math.round(b.t0 * fps) && frame < Math.round(b.t1 * fps));
  const bg = bgs[i], previous = bgs[i - 1];
  const fade = bg ? Math.min(1, Math.max(0, (frame - Math.round(bg.t0 * fps)) / 6)) : 1;
  const pose = poseAt(base, frame, fps);
  const room = (p: string, opacity: number) => <Img key={p} src={animSrc(p)} style={{ position: 'absolute', inset: 0, width: 1920, height: 1080, objectFit: 'cover', opacity,
    transformOrigin: `${HEAD.x}px ${HEAD.y}px`, transform: `translateX(${c.shift * 0.35}px) scale(${1.3 + (c.zoom - 1) * 0.6})` }} />;
  return (
    <AbsoluteFill style={{ background: PAPER, overflow: 'hidden' }}>
      {previous && fade < 1 ? room(previous.src, 1) : null}
      {bg ? room(bg.src, previous ? fade : 1) : null}
      {pose ? <SketchFigure pose={pose} t={t} cam={cam} /> : null}
    </AbsoluteFill>
  );
};

const SketchWall: React.FC<{ cue: AnimaticKitCue; base: AnimaticProps['base']; cam?: Camera }> = ({ cue, base, cam }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const globalFrame = Math.round(cue.t0 * fps) + frame;
  const pose = base.kind === 'sketch' ? poseAt(base, globalFrame, fps) : undefined;
  return <ThumbWall variant={cue.data.variant} count={cue.data.count} thumbDir={cue.data.thumbDir} thumbs={cue.data.thumbs}>
    {pose ? <SketchFigure pose={pose} t={globalFrame / fps} cam={cam} /> : null}
  </ThumbWall>;
};

const TakeBase: React.FC<{ base: { src: string; head?: [number, number]; zoom?: number }; cam?: Camera }> = ({ base, cam }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const c = camAt(cam, frame / fps);
  const [hx, hy] = base.head || [0.5, 0.37];
  const z = (base.zoom || 1) * c.zoom;
  return (
    <AbsoluteFill style={{ background: '#000', overflow: 'hidden' }}>
      <AbsoluteFill style={{ transformOrigin: `${HEAD.x}px ${HEAD.y}px`, transform: `translateX(${c.shift}px) scale(${z}) translate(${HEAD.x - hx * 1920}px, ${HEAD.y - hy * 1080}px)` }}>
        <OffthreadVideo src={animSrc(base.src)} muted style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

export const Animatic: React.FC<AnimaticProps> = (p) => {
  useBrand(p as any);
  const { fps } = p;
  return (
    <AbsoluteFill style={{ background: PAPER }}>
      <svg width={0} height={0} style={{ position: 'absolute' }}>
        {[0, 1, 2].map((n) => (
          <filter key={n} id={`boil${n}`}>
            <feTurbulence type="fractalNoise" baseFrequency="0.02" numOctaves={2} seed={n * 7 + 3} />
            <feDisplacementMap in="SourceGraphic" scale={4} />
          </filter>
        ))}
      </svg>
      {p.base.kind === 'sketch'
        ? p.base.bgs ? <SketchRooms base={p.base} cam={p.camera} /> : p.base.poses.map((pose, i) => (
            <Sequence key={i} from={Math.round(pose.t0 * fps)} durationInFrames={Math.max(1, Math.round(pose.t1 * fps) - Math.round(pose.t0 * fps))}>
              <SketchPose pose={pose} i={i} bg={p.base.kind === 'sketch' ? p.base.bg : undefined} cam={p.camera} t0={pose.t0} />
            </Sequence>
          ))
        : <TakeBase base={p.base} cam={p.camera} />}
      {(p.kitCues || []).map((c) => (
        <Sequence key={c.id} from={Math.round(c.t0 * fps)} durationInFrames={Math.max(1, Math.round(c.duration * fps))}>
          {c.kind === 'wall' ? <SketchWall cue={c} base={p.base} cam={p.camera} /> : <YTKit {...c} kind={c.kind} />}
        </Sequence>
      ))}
      {p.cues.map((c) => (
        <Sequence key={c.id} from={Math.round(c.t0 * fps)} durationInFrames={Math.max(1, Math.round(c.duration * fps))}>
          <YTGraphic {...c} />
        </Sequence>
      ))}
      {p.captions && p.captions.length ? <AnimaticCaptions words={p.captions} /> : null}
      {p.audio ? <Audio src={animSrc(p.audio)} /> : null}
      {p.tag ? (
        <div style={{ position: 'absolute', right: 34, top: 28, padding: '8px 16px', borderRadius: 999, background: 'rgba(14,13,11,0.78)', color: COLORS.CREAM,
          fontFamily: FONTS.ui, fontWeight: 700, fontSize: 22, letterSpacing: '0.08em' }}>{p.tag}</div>
      ) : null}
    </AbsoluteFill>
  );
};
