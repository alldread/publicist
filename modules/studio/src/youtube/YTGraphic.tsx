// YTGraphic: the 16:9 graphics for the speaker's desk YouTube videos (2026-11-06).
// One composition renders every tool in the visuals doctrine (Work/the speaker YouTube Visuals (canonical).md):
// map, list, number, deal, math, keyline, proof, story, compare, lowerthird.
// yt-graphics.mjs turns each [EDITOR: Gnn · tool · ...] cue in a script into these props and renders them before
// the speaker records. Full screen tools paint the ink; beside and lower third tools leave the background see through
// (ProRes 4444) so the editor lays them over him. Times inside the props are seconds from the graphic's start.
import React, { useEffect } from 'react';
import { AbsoluteFill, Easing, Img, continueRender, delayRender, interpolate, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { useBrand } from '../brand';
import { COLORS, FONTS, NOISE } from '../theme.js';
import { parseFigure, formatFigure } from '../plan-core.js';

export type YTTimed = { text: string; at: number };
export type YTProps = {
  kind: 'map' | 'list' | 'number' | 'deal' | 'math' | 'keyline' | 'proof' | 'story' | 'compare' | 'lowerthird';
  placement: 'full' | 'beside' | 'lower';
  duration: number;
  fps?: number;
  title?: string;
  items?: YTTimed[];                       // list items, math lines (the last one is the answer)
  rows?: { k: string; v: string; at: number }[];   // deal card rows
  value?: string; label?: string;          // number
  text?: string;                           // keyline, with *gold* words
  src?: string; circle?: [number, number, number, number] | null; circleAt?: number;   // proof and story (circle = x, y, w, h as fractions of the image)
  left?: { title: string; line: string }; right?: { title: string; line: string }; rightAt?: number;   // compare
  tiles?: string[]; active?: number;       // map (active is 1 based)
  name?: string; line?: string;            // lower third
};

const W = 1920, H = 1080;
const BESIDE = { x: 1190, w: 670 };        // the right 38% of the frame, where he leaves room
const ease = Easing.bezier(0.22, 1, 0.36, 1);
const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
const inAt = (t: number, a: number, d = 0.3) => interpolate(t, [a, a + d], [0, 1], { ...clamp, easing: ease });
// a small overshoot so things land instead of sliding
const pop = (t: number, a: number, d = 0.32) => {
  const x = interpolate(t, [a, a + d], [0, 1], clamp);
  return x <= 0 ? 0 : x >= 1 ? 1 : 1 + 0.08 * Math.sin(Math.PI * x) * (1 - x) + (ease(x) - 1);
};
const src = (p?: string) => (!p ? '' : /^(https?:|data:)/.test(p) ? p : staticFile(p));

// "*word*" marks the gold words
// Anton draws math signs tiny, so they get Inter at full weight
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

// the panel a beside graphic sits on: the frame behind it is unknown footage, so text always gets its own ink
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

// ---------- the tools ----------

const KeyLine: React.FC<{ p: YTProps; t: number }> = ({ p, t }) => {
  const words = String(p.text || '').split(/\s+/).filter(Boolean);
  // keep *gold runs* together as one unit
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
  // the row is the panel (582 inner) minus the badge; Anton caps run about 0.47 em a character at 0.82 of the slot size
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
  // Anton figures run about 0.5 em each; the beside panel has 582 px inside, full screen allows 1500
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
  const fs = full ? 50 : 46;   // beside rows read on a phone (36 was too small, 2026-11-06)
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
  // the shot sits in a 1560x880 frame; the circle is placed in that frame's coordinates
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
        {/* the strike is a background on the inline text, cloned per line, so a title that wraps is struck on every line */}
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
