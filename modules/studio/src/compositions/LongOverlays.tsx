// LongOverlays: the long video's second layer of graphics, on top of the slides, the jump cuts and the punch ins. Each
// kind is a move that strong videos in a lane use often, drawn in the slide look (theme based, see SLIDE below):
//   define  a jargon word and its meaning, on the room beside the speaker
//   line    one key line under the speaker, one phrase underlined by hand
//   phone   the example acted out: notifications piling up, full screen
//   map     the sections, the one starting now lit, full screen
//   circle  a hand drawn ring on a number on one of the slides
//   hook    the spoken hook typed out big behind the speaker's head (HookType.tsx)
// Times come from the project's overlays.json (word numbers turned into seconds by the long form render step).
import React from 'react';
import { AbsoluteFill, Easing, Sequence, interpolate, staticFile, useVideoConfig } from 'remotion';
import { Audio } from '@remotion/media';
import { mix, onBrand } from '../theme';

// The slide palette: the long video's own graphics (definitions, key lines, the phone, the section map, the typed hook).
// Built from the brand (ink for the dark ground, light for the paper, accent and accent_soft for the marks); the face is
// brand.fonts.slides when set, else Bricolage Grotesque. Refreshed whenever a render applies its brand.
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
  words?: { w: string; s: number; e: number }[];   // hook: the spoken words, typed out (HookType.tsx)
};

const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
const inOut = (lt: number, dur: number, enter = 0.35, exit = 0.25) =>
  Math.min(interpolate(lt, [0, enter], [0, 1], { ...clamp, easing: EASE }), interpolate(lt, [dur - exit, dur], [1, 0], clamp));

/** A rust hand drawn stroke under a phrase, drawn on from left to right. */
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

// small line icons for the notification apps, drawn in cream on the navy tile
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
      {/* newest on top, the rest pushed down */}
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

/** A ring drawn on by hand around a box [x, y, w, h] of the slide under it. */
const Circle: React.FC<{ o: Overlay; lt: number }> = ({ o, lt }) => {
  const [x, y, w, h] = o.box || [0, 0, 0, 0];
  const p = interpolate(lt, [0, 0.5], [0, 1], { ...clamp, easing: Easing.inOut(Easing.quad) });
  const a = interpolate(lt, [o.t1 - o.t0 - 0.2, o.t1 - o.t0], [1, 0], clamp);
  const cx = x + w / 2, cy = y + h / 2, rx = w / 2 + 52, ry = h / 2 + 46;
  // a pen ring: a full loop with a slight wobble, starting top right and overshooting its start a little wider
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

/** Full screen overlays (phone, map) cover him: true while one is up, so the caller can drop the cards under it. */
export const fullOverlayAt = (list: Overlay[] | undefined, t: number) => (list || []).some((o) => (o.kind === 'phone' || o.kind === 'map') && t >= o.t0 && t < o.t1);

export const LongOverlays: React.FC<{ list?: Overlay[]; t: number; slideUp?: boolean }> = ({ list, t, slideUp = false }) => {
  if (!list || !list.length) return null;
  return (
    <>
      {list.map((o, i) => {
        if (t < o.t0 || t >= o.t1) return null;
        const lt = t - o.t0;
        // a card or a line never sits on one of the slides' full screen slides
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

/** The overlays' sounds: a soft pop for a card or line, a ding per notification, a pen stroke for a ring, a whoosh for a full screen. */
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
