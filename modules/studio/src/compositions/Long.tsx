import React, { useEffect } from 'react';
import { AbsoluteFill, Easing, Sequence, interpolate, staticFile, useVideoConfig, Html5Audio, Img, OffthreadVideo, continueRender, delayRender, useCurrentFrame } from 'remotion';
import { Audio, Video } from '@remotion/media';
import { mix, onBrand, COLORS, FONTS, alpha } from '../theme';
import { fitText } from '@remotion/layout-utils';
import { useBrand, type EditPlan, type StageItem } from '../shared';
import { CARD16, LETTERBOX, LH, LW, longKind, stageAt16, stageGeom16, faceOnScreen, typeSize16 } from '../plan-core';
import { Card, DrawnSet, GridCard, IconCard, Panel, Title, TypeCard, Sfx } from '../layers';

export const SLIDE = { navy: '#13213C', cream: '#F5F1E6', rust: '#B34915', peach: '#EC8D55', rule: '#33415E', ink: '#15203E', muted: '#4A5470', face: "'Bricolage Grotesque', 'Inter', sans-serif", faceName: 'Bricolage Grotesque' };
onBrand((c, f) => {
  SLIDE.navy = c.INK; SLIDE.cream = c.CREAM; SLIDE.rust = c.GOLD; SLIDE.peach = c.GOLD2;
  SLIDE.rule = mix(c.INK, '#ffffff', 0.15); SLIDE.ink = mix(c.INK, '#000000', 0.1); SLIDE.muted = mix(c.INK, '#ffffff', 0.35);
  const name = (f as unknown as Record<string, string>).slides || 'Bricolage Grotesque';
  SLIDE.faceName = name; SLIDE.face = `'${name}', 'Inter', sans-serif`;
});
const EASE = Easing.bezier(0.16, 1, 0.3, 1);

export type Overlay = {
  kind: 'define' | 'line' | 'phone' | 'map' | 'circle' | 'hook';
  t0: number; t1: number;
  term?: string; text?: string; mark?: string;
  heading?: string; title?: string; count?: string;
  items?: { t: number; app: string; text: string; icon?: string }[];
  rows?: { label: string; title: string }[]; lit?: number;
  box?: [number, number, number, number];
  words?: { w: string; s: number; e: number }[];
};

const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
const inOut = (lt: number, dur: number, enter = 0.35, exit = 0.25) =>
  Math.min(interpolate(lt, [0, enter], [0, 1], { ...clamp, easing: EASE }), interpolate(lt, [dur - exit, dur], [1, 0], clamp));

const Underline: React.FC<{ p: number }> = ({ p }) => (
  <svg viewBox="0 0 400 24" preserveAspectRatio="none" style={{ position: 'absolute', left: -6, right: -6, bottom: -14, width: 'calc(100% + 12px)', height: 22, overflow: 'visible' }}>
    <path d="M4 15 C 90 6, 200 20, 300 10 S 380 9, 396 12" fill="none" stroke={SLIDE.rust} strokeWidth={7} strokeLinecap="round" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - p} />
  </svg>
);

const Define: React.FC<{ o: Overlay; lt: number }> = ({ o, lt }) => {
  const a = inOut(lt, o.t1 - o.t0);
  return (
    <div style={{ position: 'absolute', left: 72, top: 300, width: 470, opacity: a, translate: `${(1 - a) * -28}px 0`, background: SLIDE.cream, borderRadius: 6, padding: '30px 34px 34px', boxShadow: '0 18px 44px rgba(10,16,32,.32)', fontFamily: SLIDE.face }}>
      <div style={{ fontSize: 26, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase', color: SLIDE.rust }}>{o.term}</div>
      <div style={{ marginTop: 12, fontSize: 38, lineHeight: 1.2, fontWeight: 600, color: SLIDE.ink, textWrap: 'pretty' } as React.CSSProperties}>{o.text}</div>
    </div>
  );
};

const Line: React.FC<{ o: Overlay; lt: number }> = ({ o, lt }) => {
  const a = inOut(lt, o.t1 - o.t0);
  const p = interpolate(lt, [0.35, 0.8], [0, 1], { ...clamp, easing: Easing.inOut(Easing.quad) });
  const text = o.text || '';
  const i = o.mark ? text.indexOf(o.mark) : -1;
  return (
    <div style={{ position: 'absolute', left: 96, bottom: 104, width: 'fit-content', maxWidth: 1640, opacity: a, translate: `0 ${(1 - a) * 26}px`, background: SLIDE.cream, padding: '22px 36px 30px', boxShadow: '0 18px 44px rgba(10,16,32,.32)', fontFamily: SLIDE.face, fontSize: 52, lineHeight: 1.15, fontWeight: 700, color: SLIDE.ink } as React.CSSProperties}>
      {i < 0 ? text : (
        <>
          {text.slice(0, i)}
          <span style={{ position: 'relative', display: 'inline-block' }}>{o.mark}<Underline p={p} /></span>
          {text.slice(i + (o.mark || '').length)}
        </>
      )}
    </div>
  );
};

const ICONS: Record<string, React.ReactNode> = {
  chat: <path d="M8 10h32v20H20l-8 7v-7H8z" />,
  phone: <path d="M14 8l7 6-4 5c2 5 6 9 11 11l5-4 6 7-5 5C19 37 11 29 10 14z" />,
  doc: <><path d="M13 6h16l7 7v29H13z" /><path d="M19 22h11M19 29h11M19 36h7" /></>,
  mail: <><path d="M7 12h34v24H7z" /><path d="M7 13l17 13 17-13" /></>,
  team: <><circle cx="18" cy="17" r="6" /><circle cx="32" cy="19" r="5" /><path d="M7 38c1-8 6-12 11-12s10 4 11 12M29 27c6 0 10 4 11 11" /></>,
};

const Phone: React.FC<{ o: Overlay; t: number; lt: number }> = ({ o, t, lt }) => {
  const dur = o.t1 - o.t0;
  const a = inOut(lt, dur, 0.3, 0.2);
  const items = (o.items || []).filter((it) => t >= it.t);
  const n = items.length;
  const pulse = n ? interpolate(t - items[n - 1].t, [0, 0.12, 0.4], [1, 1.12, 1], clamp) : 1;
  return (
    <AbsoluteFill style={{ background: SLIDE.navy, opacity: a, fontFamily: SLIDE.face }}>
      <div style={{ position: 'absolute', left: 128, top: 140, width: 700 }}>
        <div style={{ fontSize: 40, fontWeight: 700, letterSpacing: '0.02em', color: SLIDE.peach }}>{o.heading}</div>
        <div style={{ marginTop: 26, fontSize: 92, lineHeight: 1.02, fontWeight: 700, color: SLIDE.cream }}>{o.title}</div>
      </div>
      <div style={{ position: 'absolute', left: 128, bottom: 150, display: 'flex', alignItems: 'baseline', gap: 26 }}>
        <div style={{ fontSize: 300, lineHeight: 0.8, fontWeight: 800, color: SLIDE.peach, fontVariantNumeric: 'tabular-nums', scale: String(pulse), transformOrigin: '20% 80%' }}>{n}</div>
        <div style={{ fontSize: 44, fontWeight: 700, color: SLIDE.cream, maxWidth: 360, lineHeight: 1.1 }}>{o.count}</div>
      </div>
      <div style={{ position: 'absolute', left: 940, top: 120, width: 860 }}>
        {[...items].reverse().map((it, k) => {
          const age = t - it.t;
          const e = interpolate(age, [0, 0.42], [0, 1], { ...clamp, easing: EASE });
          return (
            <div key={it.t} style={{ position: 'absolute', left: 0, top: k * 168, width: 860, height: 148, translate: `0 ${(1 - e) * -60}px`, opacity: Math.min(1, e * 1.6), scale: String(0.96 + 0.04 * e) }}>
              <div style={{ height: '100%', boxSizing: 'border-box', background: 'rgba(245,241,230,.97)', borderRadius: 30, padding: '24px 30px', display: 'flex', gap: 24, alignItems: 'center', boxShadow: '0 16px 40px rgba(0,0,0,.35)' }}>
                <div style={{ width: 84, height: 84, flex: 'none', borderRadius: 20, background: SLIDE.navy, display: 'grid', placeItems: 'center' }}>
                  <svg viewBox="0 0 48 48" width={52} height={52} fill="none" stroke={SLIDE.cream} strokeWidth={3.2} strokeLinejoin="round" strokeLinecap="round">{ICONS[it.icon || 'chat']}</svg>
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 24, fontWeight: 700, letterSpacing: '0.06em', color: SLIDE.muted }}><span>{it.app.toUpperCase()}</span><span style={{ letterSpacing: 0, fontWeight: 600 }}>now</span></div>
                  <div style={{ marginTop: 6, fontSize: 38, fontWeight: 700, color: SLIDE.ink, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.text}</div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

const SectionMap: React.FC<{ o: Overlay; lt: number }> = ({ o, lt }) => {
  const a = inOut(lt, o.t1 - o.t0, 0.3, 0.2);
  return (
    <AbsoluteFill style={{ background: SLIDE.cream, opacity: a, fontFamily: SLIDE.face, padding: '0 128px', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
      <div style={{ fontSize: 40, fontWeight: 700, letterSpacing: '0.02em', color: SLIDE.rust, textTransform: 'uppercase' }}>{o.heading}</div>
      <div style={{ marginTop: 40, borderTop: `3px solid ${SLIDE.rule}33` }}>
        {(o.rows || []).map((r, i) => {
          const e = interpolate(lt, [0.15 + i * 0.18, 0.55 + i * 0.18], [0, 1], { ...clamp, easing: EASE });
          const lit = o.lit == null || o.lit === i;
          return (
            <div key={i} style={{ display: 'flex', alignItems: 'baseline', gap: 48, padding: '34px 0', borderBottom: `3px solid ${SLIDE.rule}33`, opacity: e * (lit ? 1 : 0.35), translate: `${(1 - e) * 40}px 0` }}>
              <div style={{ width: 220, fontSize: 40, fontWeight: 800, letterSpacing: '0.04em', color: SLIDE.rust }}>{r.label}</div>
              <div style={{ fontSize: 104, lineHeight: 1, fontWeight: 700, color: SLIDE.ink }}>{r.title}</div>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

const Circle: React.FC<{ o: Overlay; lt: number }> = ({ o, lt }) => {
  const [x, y, w, h] = o.box || [0, 0, 0, 0];
  const p = interpolate(lt, [0, 0.5], [0, 1], { ...clamp, easing: Easing.inOut(Easing.quad) });
  const a = interpolate(lt, [o.t1 - o.t0 - 0.2, o.t1 - o.t0], [1, 0], clamp);
  const cx = x + w / 2, cy = y + h / 2, rx = w / 2 + 52, ry = h / 2 + 46;
  const pts: string[] = [];
  const a0 = -1.9, sweep = Math.PI * 2 + 0.45;
  for (let i = 0; i <= 64; i++) {
    const th = a0 + (sweep * i) / 64;
    const k = 1 + 0.025 * Math.sin(th * 3 + 0.7) + 0.05 * Math.max(0, (i - 56) / 8);
    pts.push(`${(cx + rx * k * Math.cos(th)).toFixed(1)} ${(cy + ry * k * Math.sin(th)).toFixed(1)}`);
  }
  const d = `M ${pts[0]} L ${pts.slice(1).join(' L ')}`;
  return (
    <svg viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0, width: 1920, height: 1080, opacity: a, rotate: '-2deg' }}>
      <path d={d} fill="none" stroke={SLIDE.rust} strokeWidth={11} strokeLinecap="round" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - p} />
    </svg>
  );
};

export const fullOverlayAt = (list: Overlay[] | undefined, t: number) => (list || []).some((o) => (o.kind === 'phone' || o.kind === 'map') && t >= o.t0 && t < o.t1);

export const LongOverlays: React.FC<{ list?: Overlay[]; t: number; slideUp?: boolean }> = ({ list, t, slideUp = false }) => {
  if (!list || !list.length) return null;
  return (
    <>
      {list.map((o, i) => {
        if (t < o.t0 || t >= o.t1) return null;
        const lt = t - o.t0;
        if (slideUp && (o.kind === 'define' || o.kind === 'line')) return null;
        if (o.kind === 'define') return <Define key={i} o={o} lt={lt} />;
        if (o.kind === 'line') return <Line key={i} o={o} lt={lt} />;
        if (o.kind === 'phone') return <Phone key={i} o={o} t={t} lt={lt} />;
        if (o.kind === 'map') return <SectionMap key={i} o={o} lt={lt} />;
        if (o.kind === 'circle') return <Circle key={i} o={o} lt={lt} />;
        return null;
      })}
    </>
  );
};

export const LongOverlaySfx: React.FC<{ list?: Overlay[] }> = ({ list }) => {
  const { fps } = useVideoConfig();
  if (!list || !list.length) return null;
  const hits: { t: number; src: string; v: number }[] = [];
  for (const o of list) {
    if (o.kind === 'define' || o.kind === 'line') hits.push({ t: o.t0, src: 'sfx/stage/pop.wav', v: 0.35 });
    if (o.kind === 'circle') hits.push({ t: o.t0, src: 'sfx/stage/marker.wav', v: 0.45 });
    if (o.kind === 'map') hits.push({ t: o.t0, src: 'sfx/stage/whoosh.wav', v: 0.4 });
    if (o.kind === 'phone') { hits.push({ t: o.t0, src: 'sfx/stage/whoosh.wav', v: 0.4 }); for (const it of o.items || []) hits.push({ t: it.t, src: 'sfx/stage/ding.wav', v: 0.3 }); }
  }
  return (
    <>
      {hits.map((h, i) => (
        <Sequence key={i} from={Math.max(0, Math.round(h.t * fps))} durationInFrames={Math.round(1.5 * fps)} layout="none" name={`overlay sfx ${i}`}>
          <Audio src={staticFile(h.src)} volume={h.v} />
        </Sequence>
      ))}
    </>
  );
};

const HOOK_W = 1920;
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
  const { fontSize: fit } = fitText({ text, withinWidth: HOOK_W - 200, fontFamily: SLIDE.faceName, fontWeight: 800 });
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

type St = ReturnType<typeof stageAt16>;
const DESK_Y = 905;

const SetBackdrop: React.FC<{ plan: EditPlan; st: St; t: number }> = ({ plan, st, t }) => {
  const s = plan.stage!;
  const setW = s.setW || 1152, setH = s.setH || 2048;
  const hs = (setH * LW) / setW;
  const pos = Math.max(0, Math.min(100, ((s.setY ?? 0.5) * hs - LH / 2) / (hs - LH) * 100));
  const ax = 30 + Math.sin(t * 0.35) * 18, ay = 20 + Math.cos(t * 0.27) * 8;
  const back = st.bgS < 0.995;
  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: `radial-gradient(60% 50% at ${ax}% ${ay}%, ${alpha(COLORS.GOLD, 0.22)}, transparent 70%), ${COLORS.YT_INK}` }}>
      <div style={{ position: 'absolute', left: 0, top: 0, width: LW, height: LH, transformOrigin: '50% 55%', scale: String(st.bgS), borderRadius: back ? 40 / st.bgS : 0, overflow: 'hidden', boxShadow: back ? '0 40px 120px rgba(0,0,0,.7)' : 'none' }}>
        {s.set
          ? <Img src={staticFile(s.set)} style={{ position: 'absolute', left: 0, top: 0, width: LW, height: LH, objectFit: 'cover', objectPosition: `50% ${pos}%`, transformOrigin: '50% 50%', translate: `${-st.x * 0.45}px ${-st.y * 0.1}px`, scale: String(1.08 * (1 + (st.zoom - 1) * 0.6)), filter: `blur(${1.5 + st.blur}px) brightness(${1 - st.dim})` }} />
          : <DrawnSet name={s.drawn} w={LW} h={LH} style={{ transformOrigin: '50% 50%', translate: `${-st.x * 0.45}px ${-st.y * 0.1}px`, scale: String(1.08 * (1 + (st.zoom - 1) * 0.6)), filter: `blur(${1.5 + st.blur}px) brightness(${1 - st.dim})` }} />}
      </div>
    </div>
  );
};

const RoomBackdrop: React.FC<{ plan: EditPlan; st: St }> = ({ plan, st }) => {
  const shift = -st.x * 0.45;
  const sc = 1 + Math.abs(shift) / (LW / 2) + (st.zoom - 1) * 0.6 + Math.max(0, (Math.abs(st.y) * 0.1) / (LH / 2));
  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: COLORS.YT_INK }}>
      <Img src={staticFile(plan.stage!.plate!)} style={{ position: 'absolute', left: 0, top: 0, width: LW, height: LH, objectFit: 'cover', transformOrigin: '50% 50%', translate: `${shift}px ${-st.y * 0.1}px`, scale: String(sc), filter: `blur(${st.blur}px) brightness(${1 - st.dim})` }} />
    </div>
  );
};

const INTRO = { zoom: 1.55, out: 0.9, hold: 1.5, fade: 0.7 };
const introOf = (plan: EditPlan) => (plan.intro && plan.matte && kindNeedsCutout(plan) ? { ...INTRO, ...plan.intro } : null);
function kindNeedsCutout(plan: EditPlan) { return (plan.stage?.style || longKind(plan.look)) !== 'plain'; }
export function introZoom(plan: EditPlan, t: number) {
  const it = introOf(plan);
  if (!it || t >= it.out) return 1;
  return interpolate(t, [0, it.out], [it.zoom, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.bezier(0.22, 1, 0.36, 1) });
}
export function introStage(plan: EditPlan, t: number) {
  const it = introOf(plan);
  if (!it) return 0;
  return interpolate(t, [it.hold, it.hold + it.fade], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.cubic) });
}

const IntroStage: React.FC<{ plan: EditPlan; t: number; a: number }> = ({ plan, t, a }) => {
  if (a <= 0) return null;
  const s = plan.stage!;
  const fx = (s.faceX / LW) * 100, fy = (s.faceY / LH) * 100;
  const sweep = -30 + t * 26;
  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', opacity: a, background: COLORS.YT_INK }}>
      <div style={{ position: 'absolute', inset: 0, background: `radial-gradient(38% 58% at ${fx}% ${fy + 14}%, ${alpha(COLORS.GOLD, 0.55)}, ${alpha(COLORS.GOLD, 0.12)} 55%, transparent 75%)` }} />
      <div style={{ position: 'absolute', inset: 0, background: `radial-gradient(70% 90% at ${fx}% 105%, ${alpha(COLORS.GOLD_DEEP, 0.45)}, transparent 70%)` }} />
      <div style={{ position: 'absolute', inset: '-20%', background: `linear-gradient(${100 + sweep * 0.2}deg, transparent ${sweep + 20}%, ${alpha(COLORS.GOLD2, 0.16)} ${sweep + 34}%, transparent ${sweep + 48}%)` }} />
      <div style={{ position: 'absolute', inset: 0, background: 'radial-gradient(120% 90% at 50% 45%, transparent 55%, rgba(0,0,0,.75))' }} />
      <svg width={LW} height={LH} style={{ position: 'absolute', inset: 0, opacity: 0.16, mixBlendMode: 'overlay' }}>
        <filter id="introGrain"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves={2} seed={Math.floor(t * 24) % 9} /></filter>
        <rect width={LW} height={LH} filter="url(#introGrain)" />
      </svg>
    </div>
  );
};

const LongCutout: React.FC<{ plan: EditPlan; st: St; stageA?: number; hookDim?: number }> = ({ plan, st, stageA = 0, hookDim = 0 }) => {
  const s = plan.stage!;
  if (!plan.matte || st.hidden) return null;
  const sides = 'linear-gradient(90deg, transparent 0, #000 220px, #000 1700px, transparent 1920px)';
  const fx = s.faceX ?? LW / 2, dl = fx - 260, dr = fx + 360;
  const under = `linear-gradient(90deg, transparent 0, transparent ${dl - 120}px, #000 ${dl}px, #000 ${dr}px, transparent ${dr + 120}px, transparent ${LW}px)`;
  const deskMask = `linear-gradient(180deg, transparent 0, transparent ${DESK_Y - 22}px, #000 ${DESK_Y + 14}px), ${under}`;
  const masked = (m: string): React.CSSProperties => ({ WebkitMaskImage: m, maskImage: m, WebkitMaskComposite: 'source-in', maskComposite: 'intersect' } as React.CSSProperties);
  const clip = st.beat && st.beat.layout === 'split' ? 'inset(0 0 0 640px)' : undefined;
  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', clipPath: clip }}>
      <div style={{ position: 'absolute', left: 0, top: 0, width: LW, height: LH, transformOrigin: `${s.faceX}px ${s.faceY}px`, translate: `${st.x}px ${st.y}px`, scale: String(st.s) }}>
        {plan.base && stageA < 1 ? <OffthreadVideo src={staticFile(plan.base)} muted style={{ position: 'absolute', left: 0, top: 0, width: LW, height: LH, opacity: 1 - stageA, ...(hookDim > 0 ? { filter: `brightness(${1 - hookDim})` } : {}), ...masked(deskMask) }} /> : null}
        <OffthreadVideo src={staticFile(plan.matte)} transparent muted style={{ position: 'absolute', left: 0, top: 0, width: LW, height: LH, ...masked(sides), filter: 'drop-shadow(0 18px 40px rgba(0,0,0,.45))' }} />
      </div>
    </div>
  );
};

const PlainFootage: React.FC<{ plan: EditPlan; st: St }> = ({ plan, st }) => {
  const s = plan.stage!;
  const vid = (extra: React.CSSProperties = {}, mute = false) => <Video name="Footage" src={staticFile(plan.base)} objectFit="cover" volume={mute ? 0 : 1} style={{ position: 'absolute', left: 0, top: 0, width: LW, height: LH, transformOrigin: `${s.faceX}px ${s.faceY}px`, scale: String(st.s), ...extra }} />;
  if (plan.look === 'letterbox') {
    return <div style={{ position: 'absolute', left: 0, top: LETTERBOX.y, width: LW, height: LETTERBOX.h, overflow: 'hidden' }}><div style={{ position: 'absolute', left: 0, top: -LETTERBOX.y, width: LW, height: LH }}>{vid()}</div></div>;
  }
  if (plan.look === 'card') {
    const k = CARD16.w / LW;
    return (
      <>
        <Video name="Mat (blurred)" src={staticFile(plan.base)} volume={0} objectFit="cover" style={{ position: 'absolute', left: 0, top: 0, width: LW, height: LH, filter: 'blur(28px) brightness(0.9) saturate(0.92)', scale: '1.1' }} />
        <div style={{ position: 'absolute', left: CARD16.x, top: CARD16.y, width: CARD16.w, height: CARD16.h, borderRadius: CARD16.r, overflow: 'hidden', background: COLORS.CARD }}>
          <div style={{ position: 'absolute', left: 0, top: (CARD16.h - LH * k) / 2, width: LW, height: LH, transformOrigin: '0 0', scale: String(k) }}>{vid()}</div>
        </div>
      </>
    );
  }
  return vid();
};

const CardFrame16: React.FC<{ plan: EditPlan; t: number }> = ({ plan, t }) => {
  const card = (plan as EditPlan & { card?: { label?: string; handle?: string; logo?: string | null; topic?: string; lifeS: number } }).card!;
  const p = interpolate(t, [card.lifeS - 0.6, card.lifeS], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const { x, y, w, h, r, border } = CARD16;
  return (
    <>
      {card.topic && t < card.lifeS ? (
        <div style={{ position: 'absolute', left: x, top: y, width: w, height: h, borderRadius: r, overflow: 'hidden', opacity: 1 - p, translate: `0px ${90 * p}px` }}>
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 360, background: `linear-gradient(to top, ${alpha(COLORS.YT_INK, 0.9)} 16%, ${alpha(COLORS.YT_INK, 0)})` }} />
          <div style={{ position: 'absolute', left: 60, bottom: 56, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 14, maxWidth: 1100 }}>
            {card.label ? <div style={{ fontFamily: FONTS.ui, fontWeight: 700, fontSize: 28, letterSpacing: 5, textTransform: 'uppercase', color: COLORS.GOLD }}>{card.label}</div> : null}
            <div style={{ fontFamily: FONTS.hook, fontWeight: 600, fontSize: 60, lineHeight: 1.08, color: COLORS.WHITE, textShadow: '0 2px 14px rgba(0,0,0,.5)' }}>{card.topic}</div>
          </div>
        </div>
      ) : null}
      {card.logo ? <Img src={staticFile(card.logo)} style={{ position: 'absolute', left: x + 26, top: y + 22, width: 120, height: 'auto', filter: 'drop-shadow(0 2px 6px rgba(0,0,0,.55))' }} /> : null}
      {card.handle ? <div style={{ position: 'absolute', right: LW - x - w + 34, bottom: LH - y - h + 30, fontFamily: FONTS.ui, fontWeight: 600, fontSize: 26, color: mix(COLORS.GOLD, '#000000', 0.85), background: COLORS.GOLD, padding: '9px 20px', borderRadius: 999 }}>{card.handle}</div> : null}
      <div style={{ position: 'absolute', left: x, top: y, width: w, height: h, boxSizing: 'border-box', border: `${border}px solid ${COLORS.GOLD}`, borderRadius: r, boxShadow: '0 10px 34px rgba(0,0,0,.34)', pointerEvents: 'none' }} />
    </>
  );
};

const LongCards: React.FC<{ plan: EditPlan; st: St; t: number }> = ({ plan, st, t }) => {
  const b = st.beat;
  if (!b || !b.items.length) return null;
  const slide = b.items.find((it) => it.kind === 'slide');
  if (slide && slide.src) {
    const lt = t - b.t0, dur = b.t1 - b.t0;
    const inA = interpolate(lt, [0, 0.35], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.bezier(0.16, 1, 0.3, 1) });
    const outA = interpolate(lt, [dur - 0.2, dur], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
    const sc = 1.035 - 0.035 * inA + 0.018 * Math.min(1, lt / Math.max(1, dur));
    return (
      <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: COLORS.YT_INK, opacity: Math.min(1, 0.25 + 0.75 * inA) * outA }}>
        <Img src={staticFile(slide.src)} style={{ position: 'absolute', left: 0, top: 0, width: LW, height: LH, objectFit: 'cover', scale: String(sc), transformOrigin: '50% 50%' }} />
      </div>
    );
  }
  const fam = plan.stage!.cards || 'set';
  const g = stageGeom16(b.layout, plan);
  const panel = b.layout === 'out' || b.layout === 'split';
  const bare = panel && fam !== 'set';
  const beatT = t - b.t0;
  return (
    <div style={{ position: 'absolute', left: g.x, top: g.y, width: g.w, height: g.h, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 36 }}>
      {b.items.map((it, i) => {
        const lt = beatT - (it.at || 0);
        if (lt < 0) return null;
        if (it.kind === 'title') return <Card key={it.id} look={fam} lt={lt} t={t} seed={i} bare={bare} pad="34px 48px 40px"><Title plan={plan} it={it} t={t} look={fam} /></Card>;
        if (it.kind === 'icon') return <Card key={it.id} look={fam} lt={lt} t={t} seed={i + 1} pad="28px 30px 24px"><IconCard it={it} lt={lt} look={fam} big={b.layout === 'out'} small={b.layout === 'center'} /></Card>;
        if (it.kind === 'type') return <Card key={it.id} look={fam} lt={lt} t={t} seed={i + 2} pad="28px 38px"><TypeCard it={it} lt={lt} look={fam} size={typeSize16(b.layout, g.w)} /></Card>;
        if (it.kind === 'grid') return <Card key={it.id} look={fam} lt={lt} t={t} seed={i + 3} pad="26px"><GridCard it={it} lt={lt} look={fam} /></Card>;
        return null;
      })}
    </div>
  );
};

const Debug16: React.FC<{ plan: EditPlan; st: St }> = ({ plan, st }) => {
  if (!st.beat) return null;
  const f = faceOnScreen(plan, st), g = stageGeom16(st.beat.layout, plan);
  return (
    <>
      <div style={{ position: 'absolute', left: f.x, top: f.y, width: f.w, height: f.h, border: '3px solid #2f2', pointerEvents: 'none' }} />
      {st.beat.items.length ? <div style={{ position: 'absolute', left: g.x, top: g.y, width: g.w, height: g.h, border: '3px dashed #2af', pointerEvents: 'none' }} /> : null}
      <div style={{ position: 'absolute', left: 20, bottom: 16, fontFamily: FONTS.mono, fontSize: 26, color: '#2f2', background: 'rgba(0,0,0,.6)', padding: '4px 10px' }}>{`${st.beat.id} ${st.beat.layout} zoom ${st.zoom.toFixed(2)} x ${Math.round(st.x)}`}</div>
    </>
  );
};

export const Long: React.FC<EditPlan> = (plan) => {
  useBrand(plan);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const st0 = stageAt16(plan, t);
  const iz = introZoom(plan, t);
  const stageA = introStage(plan, t);
  const overlays = (plan as EditPlan & { overlays?: Overlay[] }).overlays;
  const hd = hookDim(overlays, t);
  const st1 = iz === 1 ? st0 : { ...st0, s: st0.s * iz, zoom: st0.zoom * (1 + (iz - 1) * 0.6) };
  const st = hd > 0 ? { ...st1, dim: Math.max(st1.dim, hd), blur: Math.max(st1.blur, hookBlur(overlays, t)) } : st1;
  const outAt = (x: number) => (plan.beats || []).some((b) => b.layout === 'out' && x >= b.t0 && x < b.t1);
  const kind = plan.stage?.style || longKind(plan.look);
  const fam = plan.stage!.cards || 'set';
  const layout = st.beat ? st.beat.layout : 'center';
  const picture = (
    <>
      {kind === 'plain' ? <PlainFootage plan={plan} st={st} /> : kind === 'set' ? <SetBackdrop plan={plan} st={st} t={t} /> : <RoomBackdrop plan={plan} st={st} />}
      {stageA > 0 ? <IntroStage plan={plan} t={t} a={stageA} /> : null}
      {kind !== 'plain' && plan.base ? <Html5Audio src={staticFile(plan.base)} /> : null}
      {layout === 'out' ? <Panel look={fam === 'set' ? 'ink' : fam} w={LW} h={LH} t={t} /> : null}
      {layout === 'split' ? <Panel look={fam} w={640} h={LH} t={t} /> : null}
      {fullOverlayAt(overlays, t) ? null : <LongCards plan={plan} st={st} t={t} />}
      {kind !== 'plain' && plan.matte ? <HookCaptions list={overlays} t={t} hidden={layout === 'out'} headTop={plan.stage!.faceY + st.y - HEAD_ABOVE * st.s} /> : null}
      {kind !== 'plain' ? <LongCutout plan={plan} st={st} stageA={stageA} hookDim={hd} /> : null}
      <LongOverlays list={overlays} t={t} slideUp={layout === 'out'} />
    </>
  );
  return (
    <AbsoluteFill style={{ background: plan.look === 'letterbox' ? COLORS.BLACK : COLORS.YT_INK }}>
      {picture}
      {plan.look === 'card' && (plan as EditPlan & { card?: unknown }).card ? <CardFrame16 plan={plan} t={t} /> : null}
      <Sfx plan={plan} />
      <LongOverlaySfx list={overlays} />
      {kind !== 'plain' && plan.matte ? <HookSfx list={overlays} hiddenAt={outAt} /> : null}
      {introOf(plan) ? (
        <>
          <Sequence from={0} durationInFrames={Math.round(2.6 * fps)} layout="none" name="intro shimmer"><Audio src={staticFile('sfx/shimmer.wav')} volume={0.5} /></Sequence>
          <Sequence from={0} durationInFrames={Math.round(0.6 * fps)} layout="none" name="intro whoosh"><Audio src={staticFile('sfx/stage/whoosh.wav')} volume={0.55} /></Sequence>
        </>
      ) : null}
      {plan.debug ? <Debug16 plan={plan} st={st} /> : null}
    </AbsoluteFill>
  );
};

const W = 1080, H = 1920;
const BOARD = { y: 250, h: 608 };
const STRIP = { y: 858, h: 102 };
const ZONE = { y: 960, h: 960 };
const FACE_Y = 1300;
const K = 1.25;

export type VertStyle = 'stack' | 'letterbox' | 'room' | 'push' | 'cutout';
export const GRAPHIC_MOVES = ['rise', 'side', 'pop', 'drop', 'wipe'] as const;
export const WORD_MOVES = ['settle', 'pop', 'mark', 'one', 'type'] as const;
export const SHOTS = ['wide', 'punch', 'drift', 'left', 'tight', 'right'] as const;
export type GraphicMove = typeof GRAPHIC_MOVES[number];
export type WordMove = typeof WORD_MOVES[number];
export type Shot = typeof SHOTS[number];
export type Moves = { graphic?: GraphicMove; words?: WordMove; shot?: Shot };
export type Visual = { t0: number; t1: number; tone?: 'navy' | 'cream' | 'rust' } & (
  | { kind: 'number'; value: string; label?: string; kicker?: string; logo?: string }
  | { kind: 'stamp'; text: string; sub?: string; logo?: string }
  | { kind: 'line'; text: string; mark?: string }
  | { kind: 'list'; title?: string; items: string[]; at?: number[] }
  | { kind: 'versus'; left: { label: string; value: string; logo?: string }; right: { label: string; value: string; logo?: string }; at?: number }
  | { kind: 'bars'; bars: { label: string; value: number; show: string; logo?: string }[]; at?: number[] }
);
export type Clip = { segs: [number, number][]; logos?: Record<string, string>; title?: string; style?: VertStyle; moves?: Moves; visuals?: Visual[]; outro?: { video?: string; seconds?: number; channel?: string } };
type VPlan = EditPlan & { clip?: Clip; overlays?: Overlay[]; punches?: { t0: number; t1: number; z: number; push?: boolean }[] };
type Seg = { a: number; b: number; off: number };

export const clipSegs = (clip?: Clip): Seg[] => {
  let off = 0;
  return (clip?.segs || []).map(([a, b]) => { const s = { a, b, off }; off += b - a; return s; });
};
const talkDuration = (clip?: Clip) => (clip?.segs || []).reduce((n, [a, b]) => n + (b - a), 0);
const outroSeconds = (clip?: Clip) => (clip?.outro ? clip.outro.seconds ?? 2.8 : 0);
export const clipDuration = (clip?: Clip) => talkDuration(clip) + outroSeconds(clip);

type W3 = { word: string; start: number; end: number };
const Caption: React.FC<{ words: W3[]; t: number; y: number; h?: number; size?: number; move?: WordMove }> = ({ words, t, y, h = 120, size = 72, move = 'settle' }) => {
  const ink = COLORS.WHITE, hot = COLORS.GOLD2;
  const groups: W3[][] = [];
  let cur: W3[] = [];
  for (const w of words) {
    const prev = cur[cur.length - 1];
    if (cur.length && (cur.length >= 3 || cur.reduce((n, x) => n + x.word.length + 1, 0) + w.word.length > 18 || w.start - prev.end > 0.45 || /[.!?]$/.test(prev.word))) { groups.push(cur); cur = []; }
    cur.push(w);
  }
  if (cur.length) groups.push(cur);
  const g = groups.find((x, i) => t >= x[0].start - 0.06 && t < Math.min(x[x.length - 1].end + 0.35, groups[i + 1] ? groups[i + 1][0].start - 0.06 : 1e9));
  if (!g) return null;
  const chars = g.reduce((n, w) => n + w.word.length + 1, 0);
  const fs = Math.min(size, Math.floor((W - 180) / (chars * 0.84)));
  const one = move === 'one' ? [...g].reverse().find((w) => t >= w.start - 0.04) || g[0] : null;
  return (
    <div style={{ position: 'absolute', left: 0, width: W, top: y, height: h, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: FONTS.caption, fontWeight: 900, textTransform: 'uppercase', fontSize: one ? Math.min(size * 1.25, Math.floor((W - 180) / (Math.max(5, one.word.length) * 0.84))) : fs, lineHeight: 1, color: ink, whiteSpace: 'nowrap', WebkitTextStroke: '8px rgba(0,0,0,.85)', paintOrder: 'stroke fill', textShadow: '0 4px 18px rgba(0,0,0,.85)' } as React.CSSProperties}>
      {(one ? [one] : g).map((w, i, list) => {
        const said = t >= w.start - 0.04, now = said && t < w.end + 0.08;
        const gap = i < list.length - 1 ? '0.26em' : 0;
        if (one) {
          const a = interpolate(t, [w.start - 0.04, w.start + 0.1], [0, 1], { ...clamp, easing: Easing.out(Easing.back(2)) });
          return <span key={w.start} style={{ display: 'inline-block', color: g.indexOf(w) % 2 ? hot : ink, scale: String(0.82 + 0.18 * a) }}>{w.word}</span>;
        }
        if (move === 'mark') return <span key={i} style={{ display: 'inline-block', marginRight: gap, padding: '0.08em 0.14em', margin: `0 calc(${gap || '0em'} - 0.14em) 0 -0.14em`, borderRadius: 10, background: now ? hot : 'transparent', color: now ? COLORS.INK : ink, opacity: said ? 1 : 0.5, ...(now ? { textShadow: 'none', WebkitTextStroke: '0px transparent' } : {}) } as React.CSSProperties}>{w.word}</span>;
        if (move === 'type') {
          const n = Math.ceil(interpolate(t, [w.start - 0.04, Math.max(w.start + 0.08, w.end - 0.05)], [0, w.word.length], clamp));
          return <span key={i} style={{ display: 'inline-block', marginRight: gap, color: now ? hot : ink }}>{w.word.slice(0, n)}<span style={{ opacity: 0 }}>{w.word.slice(n)}</span></span>;
        }
        const a = move === 'pop' ? interpolate(t, [w.start - 0.04, w.start + 0.12], [0, 1], { ...clamp, easing: Easing.out(Easing.back(2.4)) }) : interpolate(t, [w.start - 0.04, w.start + 0.08], [0, 1], { ...clamp, easing: EASE });
        return <span key={i} style={{ display: 'inline-block', marginRight: gap, color: now ? hot : ink, opacity: said ? (move === 'pop' ? 1 : 0.35 + 0.65 * a) : 0, ...(move === 'pop' ? { scale: String(0.6 + 0.4 * a), transformOrigin: '50% 70%' } : { translate: `0 ${(1 - a) * 10}px` }) }}>{w.word}</span>;
      })}
    </div>
  );
};

const Headline: React.FC<{ text: string; y: number; h: number; size?: number }> = ({ text, y, h, size = 104 }) => (
  <div style={{ position: 'absolute', left: 72, width: W - 144, top: y, height: h, display: 'flex', flexDirection: 'column', justifyContent: 'center', fontFamily: SLIDE.face }}>
    <div style={{ width: 120, height: 10, background: SLIDE.rust, marginBottom: 28 }} />
    <div style={{ fontWeight: 800, fontSize: Math.min(size, Math.floor(h / 3.6)), lineHeight: 1.04, letterSpacing: '-0.025em', color: SLIDE.cream, textWrap: 'balance' } as React.CSSProperties}>{text}</div>
  </div>
);

const BoardSlide: React.FC<{ src: string; lt: number; dur: number }> = ({ src, lt, dur }) => {
  const a = interpolate(lt, [0, 0.32], [0, 1], { ...clamp, easing: EASE });
  const out = interpolate(lt, [dur - 0.18, dur], [1, 0], clamp);
  return (
    <div style={{ position: 'absolute', left: 0, top: 0, width: W, height: BOARD.h, overflow: 'hidden', background: SLIDE.cream, opacity: Math.min(1, 0.2 + 0.8 * a) * out, translate: `0 ${(1 - a) * 22}px` }}>
      <Img src={staticFile(src)} style={{ position: 'absolute', left: 0, top: 0, width: W, height: BOARD.h, objectFit: 'cover', scale: String(1 + 0.012 * Math.min(1, lt / Math.max(1, dur))), transformOrigin: '50% 50%' }} />
    </div>
  );
};

const BoardCard: React.FC<{ o: Overlay; lt: number }> = ({ o, lt }) => {
  const dur = o.t1 - o.t0;
  const a = Math.min(interpolate(lt, [0, 0.32], [0, 1], { ...clamp, easing: EASE }), interpolate(lt, [dur - 0.2, dur], [1, 0], clamp));
  const p = interpolate(lt, [0.35, 0.85], [0, 1], { ...clamp, easing: Easing.inOut(Easing.quad) });
  const text = o.text || '';
  const i = o.kind === 'line' && o.mark ? text.indexOf(o.mark) : -1;
  return (
    <div style={{ position: 'absolute', left: 0, top: 0, width: W, height: BOARD.h, background: SLIDE.cream, opacity: a, translate: `0 ${(1 - a) * 22}px`, display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: '0 72px', boxSizing: 'border-box', fontFamily: SLIDE.face }}>
      {o.kind === 'define' ? (
        <>
          <div style={{ fontSize: 84, fontWeight: 800, letterSpacing: '-0.02em', lineHeight: 1.02, color: SLIDE.rust }}>{o.term}</div>
          <div style={{ marginTop: 22, fontSize: 50, lineHeight: 1.18, fontWeight: 600, color: SLIDE.ink, textWrap: 'pretty' } as React.CSSProperties}>{text}</div>
        </>
      ) : (
        <div style={{ fontSize: text.length > 34 ? 78 : 92, fontWeight: 800, letterSpacing: '-0.02em', lineHeight: 1.08, color: SLIDE.ink, textWrap: 'balance' } as React.CSSProperties}>
          {i < 0 ? text : (
            <>
              {text.slice(0, i)}
              <span style={{ position: 'relative', display: 'inline-block' }}>
                {o.mark}
                <svg viewBox="0 0 400 24" preserveAspectRatio="none" style={{ position: 'absolute', left: -6, bottom: -14, width: 'calc(100% + 12px)', height: 24, overflow: 'visible' }}>
                  <path d="M4 15 C 90 6, 200 20, 300 10 S 380 9, 396 12" fill="none" stroke={SLIDE.rust} strokeWidth={8} strokeLinecap="round" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - p} />
                </svg>
              </span>
              {text.slice(i + (o.mark || '').length)}
            </>
          )}
        </div>
      )}
    </div>
  );
};

const BoardVisual: React.FC<{ v: Visual; lt: number; onCream?: boolean }> = ({ v, lt, onCream }) => {
  const dur = v.t1 - v.t0;
  const out = interpolate(lt, [dur - 0.2, dur], [1, 0], clamp);
  const tone0 = v.tone || (v.kind === 'line' || v.kind === 'list' ? 'cream' : 'navy');
  const tone = onCream && tone0 === 'cream' ? 'navy' : tone0;
  const bg = tone === 'cream' ? SLIDE.cream : tone === 'rust' ? SLIDE.rust : SLIDE.navy;
  const fg = tone === 'cream' ? SLIDE.ink : SLIDE.cream, hot = tone === 'cream' ? SLIDE.rust : tone === 'rust' ? SLIDE.navy : SLIDE.peach, soft = tone === 'cream' ? SLIDE.muted : 'rgba(245,241,230,.72)';
  const inAt = (at: number, d = 0.34) => interpolate(lt, [at, at + d], [0, 1], { ...clamp, easing: EASE });
  const back = (at: number) => interpolate(lt, [at, at + 0.3], [0, 1], { ...clamp, easing: Easing.out(Easing.back(2)) });
  const wrap: React.CSSProperties = { position: 'absolute', inset: 0, background: bg, opacity: out, fontFamily: SLIDE.face, color: fg, padding: '0 72px', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', justifyContent: 'center' };
  if (v.kind === 'number') {
    const m = v.value.match(/^([^0-9]*)([0-9][0-9,.]*)(.*)$/);
    const p = interpolate(lt, [0.1, 0.8], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
    let shown = v.value;
    if (m && Number(m[2].replace(/,/g, '')) >= 10) {
      const target = Number(m[2].replace(/,/g, '')), dec = (m[2].split('.')[1] || '').length; const n = target * p; shown = m[1] + (dec ? n.toFixed(dec) : Math.round(n).toLocaleString('en-US')) + m[3]; }
    return (
      <div style={wrap}>
        {v.logo ? <Logo name={v.logo} h={84} style={{ marginBottom: 22, opacity: inAt(0), scale: String(0.9 + 0.1 * back(0)), transformOrigin: '0 50%' }} /> : null}
        {v.kicker ? <div style={{ fontSize: 34, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: hot, opacity: inAt(0), marginBottom: 10 }}>{v.kicker}</div> : null}
        <div style={{ fontSize: (v.value.length > 6 ? 200 : 250) * (v.logo ? 0.8 : 1), fontWeight: 800, letterSpacing: '-0.04em', lineHeight: 0.95, color: hot, fontVariantNumeric: 'tabular-nums', scale: String(0.9 + 0.1 * back(0)), transformOrigin: '0 60%' }}>{shown}</div>
        {v.label ? <div style={{ marginTop: 18, fontSize: 52, fontWeight: 700, lineHeight: 1.1, letterSpacing: '-0.01em', opacity: inAt(0.5), translate: `0 ${(1 - inAt(0.5)) * 18}px` }}>{v.label}</div> : null}
      </div>
    );
  }
  if (v.kind === 'stamp') {
    const words = v.text.split(' ');
    return (
      <div style={wrap}>
        {v.logo ? <Logo name={v.logo} h={150} style={{ marginBottom: 30, opacity: Math.min(1, back(0) * 2), scale: String(0.8 + 0.2 * back(0)), transformOrigin: '0 50%' }} /> : null}
        <div style={{ fontSize: (v.text.length > 14 ? 150 : 190) * (v.logo ? 0.66 : 1), fontWeight: 800, letterSpacing: '-0.035em', lineHeight: 0.96, textTransform: 'uppercase' }}>
          {words.map((w, i) => <span key={i} style={{ display: 'inline-block', marginRight: '0.22em', color: i === words.length - 1 ? hot : fg, opacity: Math.min(1, back(i * 0.16) * 2), scale: String(1.5 - 0.5 * back(i * 0.16)), transformOrigin: '50% 60%' }}>{w}</span>)}
        </div>
        {v.sub ? <div style={{ marginTop: 20, fontSize: 46, fontWeight: 600, color: soft, opacity: inAt(words.length * 0.16 + 0.2) }}>{v.sub}</div> : null}
      </div>
    );
  }
  if (v.kind === 'line') {
    const i = v.mark ? v.text.indexOf(v.mark) : -1;
    const pp = interpolate(lt, [0.45, 0.95], [0, 1], { ...clamp, easing: Easing.inOut(Easing.quad) });
    return (
      <div style={wrap}>
        <div style={{ fontSize: v.text.length > 40 ? 76 : 94, fontWeight: 800, letterSpacing: '-0.02em', lineHeight: 1.08, opacity: inAt(0), translate: `0 ${(1 - inAt(0)) * 20}px`, textWrap: 'balance' } as React.CSSProperties}>
          {i < 0 ? v.text : <>{v.text.slice(0, i)}<span style={{ position: 'relative', display: 'inline-block' }}>{v.mark}
            <svg viewBox="0 0 400 24" preserveAspectRatio="none" style={{ position: 'absolute', left: -6, bottom: -14, width: 'calc(100% + 12px)', height: 24, overflow: 'visible' }}><path d="M4 15 C 90 6, 200 20, 300 10 S 380 9, 396 12" fill="none" stroke={hot} strokeWidth={8} strokeLinecap="round" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - pp} /></svg>
          </span>{v.text.slice(i + (v.mark || '').length)}</>}
        </div>
      </div>
    );
  }
  if (v.kind === 'list') {
    const n = v.items.length, at = (k: number) => v.at?.[k] ?? 0.25 + k * Math.min(0.7, (dur - 1) / Math.max(1, n));
    const fs = n > 4 ? 44 : n > 3 ? 50 : 58;
    return (
      <div style={wrap}>
        {v.title ? <div style={{ fontSize: 34, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: hot, marginBottom: 14, opacity: inAt(0) }}>{v.title}</div> : null}
        {v.items.map((it, k) => {
          const a = inAt(at(k)), fresh = lt >= at(k) && (k === n - 1 || lt < at(k + 1));
          return (
            <div key={k} style={{ display: 'flex', alignItems: 'baseline', gap: 26, padding: `${n > 4 ? 9 : 13}px 0`, borderTop: k ? `2px solid ${tone === 'cream' ? 'rgba(21,32,62,.14)' : 'rgba(245,241,230,.16)'}` : 'none', opacity: a, translate: `${(1 - a) * 60}px 0` }}>
              <span style={{ fontSize: fs, fontWeight: 800, color: hot, fontVariantNumeric: 'tabular-nums', width: 44 }}>{k + 1}</span>
              <span style={{ fontSize: fs, fontWeight: fresh ? 800 : 600, lineHeight: 1.1, letterSpacing: '-0.01em' }}>{it}</span>
            </div>
          );
        })}
      </div>
    );
  }
  if (v.kind === 'versus') {
    const at = v.at ?? 1.1, a = inAt(0.05), b = inAt(at);
    const block = (x: { label: string; value: string; logo?: string }, on: number, right: boolean) => (
      <div style={{ flex: 1, background: right ? hot : (tone === 'cream' ? '#fff' : 'rgba(245,241,230,.09)'), color: right ? (tone === 'cream' ? SLIDE.cream : SLIDE.navy) : fg, borderRadius: 16, padding: '34px 36px', opacity: on, translate: `${(1 - on) * (right ? 90 : -90)}px 0` }}>
        {x.logo ? <Logo name={x.logo} h={62} style={{ marginBottom: 18 }} /> : null}
        <div style={{ fontSize: 34, fontWeight: 700, lineHeight: 1.15, opacity: 0.85 }}>{x.label}</div>
        <div style={{ marginTop: 12, fontSize: x.value.length > 6 ? 96 : 128, fontWeight: 800, letterSpacing: '-0.035em', lineHeight: 1 }}>{x.value}</div>
      </div>
    );
    return <div style={{ ...wrap, flexDirection: 'row', alignItems: 'center', gap: 28, padding: '0 56px' }}>{block(v.left, a, false)}{block(v.right, b, true)}</div>;
  }
  const max = Math.max(...v.bars.map((b) => b.value));
  return (
    <div style={{ ...wrap, gap: 30 }}>
      {v.bars.map((b, k) => {
        const at = v.at?.[k] ?? 0.15 + k * 1.0, g = interpolate(lt, [at, at + 0.7], [0, 1], { ...clamp, easing: EASE }), last = k === v.bars.length - 1;
        return (
          <div key={k} style={{ opacity: Math.min(1, inAt(at) * 2) }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 20, fontSize: 40, fontWeight: 700, color: soft, marginBottom: 12 }}>{b.logo ? <Logo name={b.logo} h={62} style={{ alignSelf: 'center' }} /> : null}<span>{b.label}</span></div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 22 }}>
              <div style={{ height: v.bars.some((q) => q.logo) ? 80 : 96, width: Math.max(10, 640 * (b.value / max) * g), background: last ? hot : (tone === 'cream' ? SLIDE.navy : 'rgba(245,241,230,.3)'), borderRadius: 10 }} />
              <div style={{ fontSize: 88, fontWeight: 800, letterSpacing: '-0.03em', color: last ? hot : fg, opacity: g }}>{b.show}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
};

let LOGOS: Record<string, string> = {};
const Logo: React.FC<{ name: string; h: number; style?: React.CSSProperties }> = ({ name, h, style }) => (
  <div style={{ display: 'inline-flex', alignSelf: 'flex-start', background: '#fff', borderRadius: h * 0.2, padding: `${h * 0.16}px ${h * 0.26}px`, boxShadow: '0 6px 18px rgba(8,14,30,.22)', ...style }}>
    <Img src={staticFile(LOGOS[name] || `kit/logos/${name}.png`)} style={{ height: h, width: 'auto', maxWidth: h * 4.6, objectFit: 'contain', display: 'block' }} />
  </div>
);

const Frame: React.FC<{ x?: number; y: number; w?: number; r?: number; lift?: boolean; tilt?: number; move?: GraphicMove; lt?: number; children: React.ReactNode }> = ({ x = 0, y, w = W, r = 0, lift, tilt = 0, move = 'rise', lt = 9, children }) => {
  const a = interpolate(lt, [0, 0.4], [0, 1], { ...clamp, easing: EASE });
  const b = interpolate(lt, [0, 0.36], [0, 1], { ...clamp, easing: Easing.out(Easing.back(1.7)) });
  const m: React.CSSProperties = move === 'side' ? { translate: `${(1 - a) * W * 0.7}px 0` }
    : move === 'drop' ? { translate: `0 ${-(1 - a) * 240}px`, opacity: Math.min(1, a * 3) }
    : move === 'pop' ? { scale: String(0.8 + 0.2 * b), opacity: Math.min(1, a * 4) }
    : move === 'wipe' ? { clipPath: `inset(0 ${(1 - a) * 100}% 0 0)` }
    : { translate: `0 ${(1 - a) * 70}px` };
  return (
  <div style={{ position: 'absolute', left: x, top: y, width: w, height: (BOARD.h * w) / W, rotate: `${tilt}deg`, ...m, filter: lift ? 'drop-shadow(0 18px 36px rgba(0,0,0,.4))' : undefined }}>
    <div style={{ position: 'absolute', left: 0, top: 0, width: W, height: BOARD.h, transformOrigin: '0 0', scale: String(w / W), borderRadius: r / (w / W), overflow: 'hidden' }}>{children}</div>
  </div>
  );
};

const EndCard: React.FC<{ lt: number; video?: string; channel?: string }> = ({ lt, video, channel }) => {
  const up = interpolate(lt, [0, 0.32], [0, 1], { ...clamp, easing: EASE });
  const pop = interpolate(lt, [0.18, 0.5], [0, 1], { ...clamp, easing: Easing.out(Easing.back(2)) });
  const a = (at: number) => interpolate(lt, [at, at + 0.35], [0, 1], { ...clamp, easing: EASE });
  return (
    <div style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, background: SLIDE.navy, translate: `0 ${(1 - up) * H}px`, fontFamily: SLIDE.face }}>
      <div style={{ position: 'absolute', left: 72, right: 72, top: 270, height: 978, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'flex-start' }}>
        <svg width={230} height={162} viewBox="0 0 230 162" style={{ scale: String(0.6 + 0.4 * pop), opacity: Math.min(1, pop * 2), transformOrigin: '0 50%' }}>
          <rect x={0} y={0} width={230} height={162} rx={38} fill="#FF0033" />
          <path d="M92 46 L92 116 L154 81 Z" fill="#fff" />
        </svg>
        <div style={{ marginTop: 44, fontSize: 128, fontWeight: 800, letterSpacing: '-0.03em', lineHeight: 0.98, color: SLIDE.cream, opacity: a(0.3), translate: `0 ${(1 - a(0.3)) * 24}px` }}>Watch the full video</div>
        {video ? <div style={{ marginTop: 30, fontSize: 54, fontWeight: 700, lineHeight: 1.12, letterSpacing: '-0.01em', color: SLIDE.peach, opacity: a(0.5), translate: `0 ${(1 - a(0.5)) * 18}px`, textWrap: 'balance' } as React.CSSProperties}>{video}</div> : null}
        <div style={{ marginTop: 34, fontSize: 40, fontWeight: 600, color: 'rgba(245,241,230,.72)', opacity: a(0.7) }}>{channel ? `${channel} on YouTube` : 'On YouTube'}</div>
      </div>
    </div>
  );
};

export const LongVert: React.FC<VPlan> = (plan) => {
  useBrand(plan);
  LOGOS = plan.clip?.logos || {};
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const tc = frame / fps;
  const style = plan.clip?.style || 'stack';
  const segs = clipSegs(plan.clip);
  const talk = talkDuration(plan.clip), outroS = outroSeconds(plan.clip);
  const seg = segs.find((s) => tc >= s.off && tc < s.off + (s.b - s.a)) || segs[segs.length - 1];
  if (!seg) return <AbsoluteFill style={{ background: SLIDE.navy }} />;
  const t = seg.a + (tc - seg.off);
  const inSeg = (x: number) => x >= seg.a - 0.001 && x < seg.b;

  const vis = (plan.clip?.visuals || []).find((v) => t >= v.t0 && t < v.t1 && inSeg(v.t0));
  const beat = vis ? undefined : (plan.beats || []).find((b) => t >= b.t0 && t < b.t1 && (b.items || []).some((it) => it.kind === 'slide' && it.src));
  const slide = beat ? beat.items.find((it) => it.kind === 'slide') : null;
  const card = vis ? undefined : (plan.overlays || []).find((o) => (o.kind === 'define' || o.kind === 'line') && t >= o.t0 && t < o.t1);
  const words = (plan.words || []).filter((w) => inSeg(w.start)) as W3[];
  const busy = Boolean(slide || card || vis);
  const g0 = slide && beat ? Math.max(beat.t0, seg.a) : card ? Math.max(card.t0, seg.a) : vis ? vis.t0 : 0;
  const g1 = slide && beat ? Math.min(beat.t1, seg.b) : card ? Math.min(card.t1, seg.b) : vis ? Math.min(vis.t1, seg.b) : 0;
  const lead = busy && seg.off + g0 - seg.a < 0.35 ? 1.5 : 0;
  const held = (x: number) => (lead ? Math.max(x, lead) : x);
  const gl = held(t - g0);
  const gp = busy ? Math.min(interpolate(gl, [0, 0.42], [0, 1], { ...clamp, easing: EASE }), interpolate(t, [g1 - 0.32, g1], [1, 0], { ...clamp, easing: Easing.inOut(Easing.cubic) })) : 0;
  const graphic = slide && beat ? <BoardSlide src={slide.src as string} lt={gl} dur={g1 - g0} /> : card ? <BoardCard o={card} lt={held(t - card.t0)} /> : vis ? <BoardVisual v={vis} lt={held(t - vis.t0)} onCream={style === 'cutout'} /> : null;

  const spans: [number, number][] = [];
  for (const sg of segs) {
    const put = (x0: number, x1: number) => { const p0 = Math.max(x0, sg.a), p1 = Math.min(x1, sg.b); if (p1 - p0 > 0.3) spans.push([sg.off + p0 - sg.a, sg.off + p1 - sg.a]); };
    (plan.beats || []).filter((b) => (b.items || []).some((it) => it.kind === 'slide' && it.src)).forEach((b) => put(b.t0, b.t1));
    (plan.overlays || []).filter((o) => o.kind === 'define' || o.kind === 'line').forEach((o) => put(o.t0, o.t1));
    (plan.clip?.visuals || []).filter((v) => v.t0 >= sg.a - 0.001 && v.t0 < sg.b).forEach((v) => put(v.t0, v.t1));
  }
  spans.sort((p, q) => p[0] - q[0]);
  const blocks: [number, number][] = [];
  for (const sp of spans) { const last = blocks[blocks.length - 1]; if (last && sp[0] - last[1] < 1.6) last[1] = Math.max(last[1], sp[1]); else blocks.push([sp[0], sp[1]]); }
  const block = blocks.find((b) => tc >= b[0] && tc < b[1]);
  const bp = block ? Math.min(block[0] < 0.35 ? 1 : interpolate(tc - block[0], [0, 0.5], [0, 1], { ...clamp, easing: EASE }), interpolate(tc, [block[1] - 0.45, block[1]], [1, 0], { ...clamp, easing: Easing.inOut(Easing.cubic) })) : 0;

  const toClip = (x: number) => { const sg = segs.find((q) => x >= q.a - 0.001 && x < q.b); return sg ? sg.off + x - sg.a : -1; };
  const starts = [...(plan.beats || []).filter((b) => (b.items || []).some((it) => it.kind === 'slide' && it.src)).map((b) => b.t0), ...(plan.overlays || []).filter((o) => o.kind === 'define' || o.kind === 'line').map((o) => o.t0), ...(plan.clip?.visuals || []).map((v) => v.t0)]
    .map((x) => toClip(Math.max(x, segs.find((q) => x < q.b && x >= q.a - 3)?.a ?? x))).filter((x) => x >= 0).sort((p, q) => p - q);
  const gi = Math.max(0, starts.filter((x) => x <= tc + 0.001).length - 1);
  const mv = plan.clip?.moves || {};
  const gMove = mv.graphic || 'rise';
  const wMove = mv.words || 'settle';
  const CUT_GAP = 6, CALM: Shot[] = ['wide', 'punch'];
  const shots: { at: number; kind: Shot }[] = [];
  for (const sg of segs) {
    const ws = (plan.words || []).filter((w) => w.start >= sg.a - 0.001 && w.start < sg.b);
    shots.push({ at: sg.off, kind: CALM[shots.length % CALM.length] });
    ws.forEach((w, i) => {
      const at = sg.off + w.start - sg.a - 0.06;
      if (i && /[.!?]$/.test(ws[i - 1].word) && at - shots[shots.length - 1].at >= CUT_GAP && sg.off + (sg.b - sg.a) - at > 2.5) shots.push({ at, kind: CALM[shots.length % CALM.length] });
    });
  }
  const si = Math.max(0, shots.filter((x) => x.at <= tc).length - 1);
  const shot = mv.shot || (style === 'push' ? 'wide' : shots[si].kind);
  const sl = tc - shots[si].at;
  const z = shot === 'punch' ? 1.1 : shot === 'tight' ? 1.18 : shot === 'drift' ? 1.02 + 0.012 * sl : shot === 'wide' ? 1 : 1.08;
  const dx = shot === 'left' ? -44 : shot === 'right' ? 44 : 0;
  const s = plan.stage!;
  const segIn = 1;
  const span = (sg: Seg, i: number) => ({ from: Math.round(sg.off * fps), durationInFrames: Math.max(1, Math.round((sg.off + sg.b - sg.a) * fps) - Math.round(sg.off * fps)) + (i === segs.length - 1 ? 4 + (outroS ? 12 : 0) : 0) });
  const outro = outroS ? (
    <>
      {tc >= talk ? <EndCard lt={tc - talk} video={plan.clip?.outro?.video} channel={plan.clip?.outro?.channel || plan.card?.label || undefined} /> : null}
      <Sequence from={Math.round(talk * fps)} durationInFrames={Math.round(outroS * fps)} layout="none"><Audio src={staticFile('sfx/stage/whoosh.wav')} volume={0.12} /></Sequence>
      <Sequence from={Math.round((talk + 0.15) * fps)} durationInFrames={Math.round((outroS - 0.15) * fps)} layout="none"><Audio src={staticFile('sfx/shimmer.wav')} volume={(f) => 0.3 * interpolate(f, [(outroS - 0.6) * fps, (outroS - 0.15) * fps], [1, 0], clamp)} /></Sequence>
    </>
  ) : null;
  const speaker = (k: number, faceY: number, o: { cut?: boolean; dy?: number; shadow?: boolean } = {}) => segs.map((sg, i) => (
    <Sequence key={`${o.cut ? 'c' : 'v'}${i}`} {...span(sg, i)} layout="none">
      <OffthreadVideo src={staticFile(o.cut ? plan.matte! : plan.base)} muted transparent={o.cut} trimBefore={Math.round(sg.a * fps)}
        style={{ position: 'absolute', left: W / 2 - s.faceX * k + dx, top: faceY - s.faceY * k - (o.dy || 0), width: 1920 * k, height: 1080 * k, maxWidth: 'none', scale: String(segIn), transformOrigin: `${s.faceX * k}px ${s.faceY * k}px`, filter: o.shadow ? 'drop-shadow(0 16px 36px rgba(0,0,0,.38))' : undefined }} />
    </Sequence>
  ));
  const voice = segs.map((sg, i) => (
    <Sequence key={`a${i}`} from={Math.round(sg.off * fps)} durationInFrames={Math.max(1, Math.round((sg.off + sg.b - sg.a) * fps) - Math.round(sg.off * fps))} layout="none">
      <Html5Audio src={staticFile(plan.base)} trimBefore={Math.round(sg.a * fps)} />
    </Sequence>
  ));
  const whoosh = plan.sfx !== false ? segs.flatMap((sg, i) => (plan.beats || []).filter((b) => b.t0 >= sg.a && b.t0 < sg.b - 0.5 && (b.items || []).some((it) => it.kind === 'slide'))
    .map((b, j) => <Sequence key={`${i}-${j}`} from={Math.round((sg.off + b.t0 - sg.a) * fps)} durationInFrames={Math.round(0.6 * fps)} layout="none"><Audio src={staticFile('sfx/stage/whoosh.wav')} volume={0.22} /></Sequence>)) : null;

  const title = plan.clip?.title || '';
  if (style === 'letterbox') {
    const Y = title ? 470 : 380, sc = W / 1920;
    return (
      <AbsoluteFill style={{ background: '#0b1326' }}>
        {segs.map((sg, i) => (
          <Sequence key={i} from={Math.round(sg.off * fps)} durationInFrames={Math.max(1, Math.round((sg.off + sg.b - sg.a) * fps) - Math.round(sg.off * fps))} layout="none">
            <Sequence from={-Math.round(sg.a * fps)} layout="none">
              <div style={{ position: 'absolute', left: 0, top: Y, width: W, height: BOARD.h, overflow: 'hidden' }}>
                <div style={{ position: 'absolute', left: 0, top: 0, width: 1920, height: 1080, transformOrigin: '0 0', scale: String(sc) }}><Long {...plan} /></div>
              </div>
            </Sequence>
          </Sequence>
        ))}
        {title ? <Headline text={title} y={262} h={Y - 262 - 10} size={72} /> : null}
        <Caption words={words} t={t} y={Y + BOARD.h + 14} h={130} move={wMove} />
        {outro}
      </AbsoluteFill>
    );
  }

  const CAP_Y = 268, CHEST_Y = 1462, TOP_Y = 262;
  if (style === 'room') {
    const k = 1.45 * z * (1 + 0.05 * gp), faceY = H - (1080 - s.faceY) * 1.45 + 26 * gp;
    return (
      <AbsoluteFill style={{ background: '#0b1326', overflow: 'hidden' }}>
        {s.plate ? <Img src={staticFile(s.plate)} style={{ position: 'absolute', left: W / 2 - s.faceX * (H / 1080), top: 0, width: 1920 * (H / 1080), height: H, maxWidth: 'none', filter: `blur(${4 + 4 * gp}px) brightness(${0.78 - 0.18 * gp})`, scale: String(1.06 - 0.03 * gp), translate: `${-dx * 0.45}px ${-22 * gp}px` }} /> : null}
        <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 900, background: 'linear-gradient(180deg, rgba(11,19,38,.7), rgba(11,19,38,0))' }} />
        {graphic ? <Frame x={90} y={TOP_Y + 10} w={900} r={18} lift move={gMove} lt={gl}>{graphic}</Frame> : null}
        {speaker(k, faceY, { cut: true, shadow: true })}
        <Caption words={words} t={t} y={CHEST_Y} move={wMove} />
        {voice}{whoosh}{outro}
      </AbsoluteFill>
    );
  }

  if (style === 'cutout') {
    const k = 1.5 * z * (1 + 0.05 * gp), faceY = H - (1080 - s.faceY) * 1.5 + 26 * gp;
    return (
      <AbsoluteFill style={{ background: SLIDE.cream, overflow: 'hidden' }}>
        <div style={{ position: 'absolute', left: 0, right: 0, top: 1060, bottom: 0, background: SLIDE.navy }} />
        <div style={{ position: 'absolute', left: 72, top: 1060, width: 220, height: 10, background: SLIDE.rust }} />
        {graphic ? <Frame x={80} y={TOP_Y + 14} w={920} r={18} lift tilt={-1.4 + 1.4 * (1 - gp)} move={gMove} lt={gl}><div style={{ position: 'absolute', inset: 0, background: SLIDE.navy }} />{graphic}</Frame> : null}
        {speaker(k, faceY, { cut: true, shadow: true })}
        <Caption words={words} t={t} y={CHEST_Y} move={wMove} />
        {voice}{whoosh}{outro}
      </AbsoluteFill>
    );
  }

  if (style === 'push') {
    const PANEL = CAP_Y + 130 + BOARD.h + 12, DOWN = PANEL + 330;
    const k = (H / 1080 - 0.43 * bp) * z, faceY = s.faceY * (H / 1080) + (DOWN - s.faceY * (H / 1080)) * bp;
    return (
      <AbsoluteFill style={{ background: '#0b1326', overflow: 'hidden' }}>
        {speaker(k, faceY)}
        <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 700, background: 'linear-gradient(180deg, rgba(11,19,38,.78), rgba(11,19,38,0))' }} />
        {block ? (
          <div style={{ position: 'absolute', left: 0, top: 0, width: W, height: PANEL, background: SLIDE.navy, translate: `0 ${-(1 - bp) * PANEL}px`, boxShadow: '0 12px 40px rgba(0,0,0,.45)' }}>
            {graphic ? <Frame y={CAP_Y + 130}>{graphic}</Frame> : null}
          </div>
        ) : null}
        <Caption words={words} t={t} y={CAP_Y} move={wMove} />
        {voice}{whoosh}{outro}
      </AbsoluteFill>
    );
  }

  const SEAM = 940, FY = 1180, KA = 1.4;
  return (
    <AbsoluteFill style={{ background: SLIDE.navy }}>
      <div style={{ position: 'absolute', left: 0, top: SEAM, width: W, height: H - SEAM, overflow: 'hidden', background: '#0b1326' }}>
        {speaker(KA * z, FY, { dy: SEAM })}
      </div>
      {title ? <div style={{ opacity: 1 - gp }}><Headline text={title} y={BOARD.y} h={BOARD.h} /></div> : null}
      {graphic ? <Frame y={BOARD.y} move={gMove} lt={gl}>{graphic}</Frame> : null}
      {plan.matte ? speaker(KA * z, FY, { cut: true }) : null}
      <Caption words={words} t={t} y={1484} move={wMove} />
      {voice}{whoosh}{outro}
    </AbsoluteFill>
  );
};
