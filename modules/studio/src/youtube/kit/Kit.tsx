// Kit: round 2 of the YouTube graphics for the speaker's desk videos (2026-11-07). the first kit was "rolling text on a
// black pill"; make it look like his website, with charts, real screenshots that swoosh in, imagery, a lower third, an
// intro and punch in crops. Every piece takes a `look` (looks.js: paper, night, glass), so one cue renders in any look.
// One art style for drawn imagery: line icons that draw themselves (no generated 3D objects). Times are seconds from
// the piece's start. placement: full paints its own stage; beside and lower stay see through over his footage.
import React, { useEffect } from 'react';
import { AbsoluteFill, Easing, Img, OffthreadVideo, Sequence, continueRender, delayRender, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { Audio } from '@remotion/media';
import { CameraMotionBlur } from '@remotion/motion-blur';
import { useBrand } from '../../brand';
import { LOOKS, KIT_FONTS, type Look, type LookName } from './looks.js';
// a look can bring its own fonts; the default ones use the brand's (KIT_FONTS)
const FF = (L: Look) => ((L as any).fonts || KIT_FONTS) as typeof KIT_FONTS;
import { NOISE } from '../../theme.js';
import { ICONS, type IconName } from './icons';

export type KitProps = {
  look: LookName;
  kind: 'swoosh' | 'waterfall' | 'number' | 'iconlist' | 'photo' | 'chapter' | 'lowerthird' | 'intro' | 'keyline' | 'deal' | 'math' | 'compare' | 'pageread'
    | 'bar' | 'line' | 'donut' | 'icons' | 'progress' | 'split' | 'punch' | 'terminal' | 'pipeline' | 'strip';
  placement: 'full' | 'beside' | 'lower';
  duration: number;
  fps?: number;
  preview?: string;          // a still (or video) of the speaker drawn under a beside or lower piece, for previews only
  sfx?: boolean;
  data: any;
};

const W = 1920, H = 1080;
const BESIDE = { x: 1080, w: 760 };
const ease = Easing.bezier(0.16, 1, 0.3, 1);               // the site's ease out
const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
const k = (t: number, a: number, d = 0.5) => interpolate(t, [a, a + d], [0, 1], { ...clamp, easing: ease });
const src = (p?: string) => (!p ? '' : /^(https?:|data:)/.test(p) ? p : staticFile(p));

// a figure that counts up while keeping its own shape: "$2,000,000", "72%", "$128.7B", "3 in 4"
function countUp(display: string, p: number) {
  const m = String(display).match(/^(.*?)(\d[\d,]*(?:\.\d+)?)(.*)$/);
  if (!m) return display;
  const raw = m[2].replace(/,/g, ''), dec = (raw.split('.')[1] || '').length, n = parseFloat(raw) * p;
  let s = n.toFixed(dec);
  if (m[2].includes(',')) s = Number(s).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  return m[1] + s + m[3];
}

function useT() { const f = useCurrentFrame(); const { fps } = useVideoConfig(); return { t: f / fps, f, fps }; }
function useSpring(at: number, cfg = { damping: 16, stiffness: 140, mass: 0.7 }) {
  const { f, fps } = useT();
  return spring({ frame: f - Math.round(at * fps), fps, config: cfg });
}
const outK = (t: number, dur: number, d = 0.35) => interpolate(t, [dur - d, dur], [1, 0], { ...clamp, easing: Easing.in(Easing.cubic) });

// ---------- shared parts ----------

// the site's backdrop: base color, two slow drifting amber glows, grain. Glass uses a blurred still (kit/backdrop.jpg, a drop in; see docs/studio.md).
const Stage: React.FC<{ L: Look; children?: React.ReactNode }> = ({ L, children }) => {
  const { t } = useT();
  const dx = Math.sin(t / 4.2) * 60, dy = Math.cos(t / 5.1) * 40;
  return (
    <AbsoluteFill style={{ background: L.bg, overflow: 'hidden' }}>
      {L.backdrop ? (
        <AbsoluteFill>
          <Img src={staticFile(`kit/${L.backdrop}`)} style={{ width: '100%', height: '100%', objectFit: 'cover', filter: `blur(${L.blur || 24}px) saturate(0.9) brightness(0.62)`, transform: `scale(${1.12 + t * 0.004})` }} />
          <AbsoluteFill style={{ background: 'linear-gradient(180deg, rgba(10,8,6,0.25), rgba(10,8,6,0.55))' }} />
        </AbsoluteFill>
      ) : null}
      <AbsoluteFill style={{ background: `radial-gradient(900px 700px at ${1450 + dx}px ${260 + dy}px, ${L.glow[0]}, rgba(0,0,0,0) 70%)` }} />
      <AbsoluteFill style={{ background: `radial-gradient(800px 600px at ${300 - dx}px ${900 - dy}px, ${L.glow[1]}, rgba(0,0,0,0) 70%)` }} />
      <AbsoluteFill style={{ backgroundImage: NOISE, opacity: L.grain, mixBlendMode: L.grainBlend as any }} />
      {children}
    </AbsoluteFill>
  );
};

// a rounded card with the thin gold edge (site: rounded-[2.5rem], gold at 30%, soft warm shadow); glass frosts what is behind
const Card: React.FC<{ L: Look; style?: React.CSSProperties; children: React.ReactNode; pad?: number | string }> = ({ L, style, children, pad = '44px 48px' }) => (
  <div style={{ background: L.cardBg, color: L.cardInk, borderRadius: (L as any).radius ?? 40, border: `${(L as any).edgeW ?? 1.5}px solid ${L.edge}`, boxShadow: L.shadow, padding: pad,
    backdropFilter: L.backdrop ? 'blur(22px) saturate(1.2)' : undefined, ...style }}>{children}</div>
);

const Eyebrow: React.FC<{ L: Look; text: string; size?: number; style?: React.CSSProperties }> = ({ L, text, size = 34, style }) => (
  <div style={{ fontFamily: FF(L).mono, fontWeight: 600, fontSize: size, letterSpacing: '0.24em', textTransform: 'uppercase', color: L.gold, ...style }}>{text}</div>
);

const GoldText: React.FC<{ L: Look; children: React.ReactNode; style?: React.CSSProperties }> = ({ L, children, style }) => (
  <span style={{ backgroundImage: L.goldText, WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent', ...style }}>{children}</span>
);

// the gold line that draws itself
const Rule: React.FC<{ L: Look; p: number; w?: number; style?: React.CSSProperties }> = ({ L, p, w = 160, style }) => (
  <div style={{ width: w * p, height: 5, borderRadius: 3, background: L.gold, ...style }} />
);

// a line icon that draws itself in gold, inside a soft rounded tile
export type CustomIcon = { transform: string; paths: string[]; viewBox?: string };
const Icon: React.FC<{ L: Look; name: IconName; p: number; size?: number; lit?: boolean; custom?: CustomIcon }> = ({ L, name, p, size = 96, lit = true, custom }) => (
  <div style={{ width: size, height: size, borderRadius: size * 0.3, background: lit ? L.goldSoft : 'transparent', border: `1.5px solid ${lit ? L.edge : L.line}`,
    display: 'grid', placeItems: 'center', flex: 'none' }}>
    {custom ? (
      // a PC made icon (yt-icons.mjs): potrace outlines; the outline draws, then the shape fills in
      <svg width={size * 0.64} height={size * 0.64} viewBox={custom.viewBox || '0 0 512 512'}>
        <g transform={custom.transform}>
          {custom.paths.map((d, i) => <path key={i} d={d} fill={lit ? L.gold : L.muted} fillOpacity={interpolate(p, [0.45, 1], [0, 1], clamp)} stroke={lit ? L.gold : L.muted} strokeWidth={28} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - Math.min(1, p * 1.6)} />)}
        </g>
      </svg>
    ) : <svg width={size * 0.56} height={size * 0.56} viewBox="0 0 24 24" fill="none" stroke={lit ? L.gold : L.muted} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
      {ICONS[name].map((d, i) => d.startsWith('circle:')
        ? (() => { const [cx, cy, r] = d.slice(7).split(',').map(Number); return <circle key={i} cx={cx} cy={cy} r={r} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - p} />; })()
        : <path key={i} d={d} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - p} />)}
    </svg>}
  </div>
);

const Swish: React.FC<{ at: number; out?: boolean; on?: boolean }> = ({ at, out, on = true }) => {
  const { fps } = useVideoConfig();
  if (!on) return null;
  return <Sequence from={Math.max(0, Math.round(at * fps))} durationInFrames={Math.round(0.45 * fps)} layout="none"><Audio src={staticFile(out ? 'sfx/swish-out.wav' : 'sfx/swish-in.wav')} volume={out ? 0.5 : 0.6} /></Sequence>;
};

// a beside piece: the card springs in from the right with a small tilt and settles, then floats
const Beside: React.FC<{ L: Look; dur: number; children: React.ReactNode; top?: number; w?: number; sfx?: boolean }> = ({ L, dur, children, top, w = BESIDE.w, sfx }) => {
  const { t } = useT();
  const s = useSpring(0);
  const o = outK(t, dur);
  const float = Math.sin(t * 2.6) * 2;
  return (
    <>
      <div style={{ position: 'absolute', left: BESIDE.x + (BESIDE.w - w), width: w, top: top ?? '50%',
        transform: `${top == null ? 'translateY(-50%) ' : ''}translateX(${(1 - s) * 180}px) translateY(${(1 - s) * 24 + float}px) rotate(${(1 - s) * 3}deg) scale(${0.94 + 0.06 * s})`,
        opacity: Math.min(1, s * 1.4) * o }}>
        <Card L={L}>{children}</Card>
      </div>
    </>
  );
};

// ---------- 1. the screenshot swoosh: a real page flies in inside a browser window, pushes in, a highlighter marks the line ----------
const Swoosh: React.FC<{ L: Look; dur: number; d: any; full: boolean; sfx?: boolean }> = ({ L, dur, d, full, sfx }) => {
  // 2026-11-07: the zoom is a camera push into the whole browser window, framed so the page always fills the frame
  // (the browser bar and the window's edges slide off; no white gaps inside a box), and the highlighter sits exactly on the
  // words being read, the size of the text, like a real marker. Pages with nothing to read (a node graph) get no marker.
  const { t } = useT();
  const s = useSpring(0.05, { damping: 18, stiffness: 120, mass: 0.8 });
  const o = outK(t, dur, 0.4);
  const exit = interpolate(t, [dur - 0.4, dur], [0, 1], { ...clamp, easing: Easing.in(Easing.cubic) });
  const [cx, cy, cw, ch] = d.crop as number[];              // the part of the screenshot shown, in its own pixels
  const winW = full ? 1460 : 820;
  const scale0 = winW / cw, viewH = Math.min(full ? 760 : 470, ch * scale0);
  const bar = 54;
  const wx = full ? (W - winW) / 2 : BESIDE.x + BESIDE.w - winW;
  const wy = (H - viewH - bar) / 2 - (full ? 10 : 0);
  // highlight: one box per line of words being read ([x, y, w, h] in screenshot px); hl is their union, for the push
  const lines: number[][] = Array.isArray(d.highlight) ? (Array.isArray(d.highlight[0]) ? d.highlight : [d.highlight]) : [];
  const hl: number[] | null = lines.length ? (() => { const x0 = Math.min(...lines.map((b) => b[0])), y0 = Math.min(...lines.map((b) => b[1])); return [x0, y0, Math.max(...lines.map((b) => b[0] + b[2])) - x0, Math.max(...lines.map((b) => b[1] + b[3])) - y0]; })() : null;
  // the push: starts once the window has landed, ends before the exit (short swooshes still get a rising range)
  const pushEnd = Math.min(dur - 0.6, 3.4), pushStart = Math.min(0.85, pushEnd - 0.05);
  const push = full && pushEnd > 0.05 ? interpolate(t, [Math.max(0, pushStart), pushEnd], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) }) : 0;
  // where to push: the highlighted words, or the middle of the page when there are none
  const fx = wx + (hl ? (hl[0] + hl[2] / 2 - cx) * scale0 : winW / 2), fy = wy + bar + (hl ? (hl[1] + hl[3] / 2 - cy) * scale0 : viewH / 2);
  // how far: small words get a closer push (about 340 px wide on screen), and the page must cover the frame at the end
  const want = hl ? 340 / Math.max(40, hl[2] * scale0) : 1.6;
  const Z1 = Math.max(Math.min(Math.max(want, 1.6), 2.6), W / winW + 0.03, H / viewH + 0.03);
  const clampT = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const tx1 = clampT(W / 2 - Z1 * fx, W - Z1 * (wx + winW), -Z1 * wx);
  const ty1 = clampT(H / 2 - Z1 * fy, H - Z1 * (wy + bar + viewH), -Z1 * (wy + bar));
  const Z = 1 + (Z1 - 1) * push, tx = tx1 * push, ty = ty1 * push;
  const markAt = Math.min(dur - 0.9, Math.max(pushEnd + 0.1, 1.2));
  return (
    <>
      <CameraMotionBlur shutterAngle={200} samples={8}>
        <AbsoluteFill style={{ transformOrigin: '0 0', transform: `translate(${tx}px, ${ty}px) scale(${Z})` }}>
          <div style={{ position: 'absolute', left: wx, top: wy, width: winW,
            transform: `translateX(${(1 - s) * 1300 + exit * 1400}px) rotate(${(1 - s) * 6 - exit * 4}deg) scale(${0.92 + 0.08 * s})`, opacity: o,
            borderRadius: (L as any).radius ?? 22, overflow: 'hidden', boxShadow: L.shadow, border: `${(L as any).edgeW ?? 1.5}px solid ${L.edge}`, background: d.pageBg || '#fff' }}>
            <div style={{ height: bar, background: L.panel === '#efe6d3' ? '#efe6d3' : '#1c1c22', display: 'flex', alignItems: 'center', gap: 10, padding: '0 20px' }}>
              {[0, 1, 2].map((i) => <div key={i} style={{ width: 13, height: 13, borderRadius: 7, background: L.panel === '#efe6d3' ? '#d6cab2' : '#3a3a44' }} />)}
              <div style={{ marginLeft: 18, flex: 1, height: 32, borderRadius: 16, background: L.panel === '#efe6d3' ? '#fbf7ef' : '#131316', display: 'flex', alignItems: 'center', padding: '0 16px',
                fontFamily: FF(L).body, fontSize: 27, color: L.panel === '#efe6d3' ? '#5c5648' : '#a6a094' }}>🔒&nbsp;&nbsp;{d.url}</div>
            </div>
            <div style={{ position: 'relative', height: viewH, overflow: 'hidden' }}>
              <Img src={src(d.src)} style={{ position: 'absolute', left: -cx * scale0, top: -cy * scale0, width: d.imgW * scale0, height: 'auto' }} />
              {lines.map((b, i) => {
                // a marker stroke per line: the size of the words plus a hair of bleed, laid down left to right, line after
                // line, multiplied like ink
                const mk = k(t, markAt + i * 0.3, 0.4);
                return <div key={i} style={{ position: 'absolute', left: (b[0] - cx) * scale0 - 4, top: (b[1] - cy) * scale0 - 1, height: b[3] * scale0 + 3, width: (b[2] * scale0 + 8) * mk,
                  background: 'rgba(255,214,0,0.55)', mixBlendMode: 'multiply', borderRadius: 3 }} />;
              })}
            </div>
          </div>
        </AbsoluteFill>
      </CameraMotionBlur>
      {d.chip ? (
        <div style={{ position: 'absolute', left: wx + 28, top: (H + viewH + bar) / 2 + (full ? 6 : 16), opacity: k(t, 0.8, 0.4) * o * Math.max(0, 1 - push * 4), transform: `translateY(${(1 - k(t, 0.8, 0.4)) * 10}px)` }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 12, padding: '12px 22px', borderRadius: 999, background: L.cardBg, border: `1.5px solid ${L.edge}`, boxShadow: L.shadow,
            backdropFilter: L.backdrop ? 'blur(18px)' : undefined }}>
            <Eyebrow L={L} text={d.chip} size={30} />
          </div>
        </div>
      ) : null}
      <Swish at={0.05} on={sfx} />
      <Swish at={dur - 0.42} out on={sfx} />
    </>
  );
};

// ---------- 1b. the page read (2026-11-07): the page swooshes in, scrolls down to what he is reading, zooms in, the
// rest of the page dims, and a highlighter swipes over only the key phrases as he says them . page-shot.mjs --quote gives the full page and every quote word's box.
const PageRead: React.FC<{ L: Look; dur: number; d: any; sfx?: boolean }> = ({ L, dur, d, sfx }) => {
  const { t } = useT();
  const s = useSpring(0.05, { damping: 18, stiffness: 120, mass: 0.8 });
  const exit = interpolate(t, [dur - 0.4, dur], [0, 1], { ...clamp, easing: Easing.in(Easing.cubic) });
  const words: { w: string; box: number[] }[] = d.words;
  const keys: { from: number; to: number; at: number }[] = d.keys || [];
  const winW = 1500, viewH = 800, bar = 54;
  const base = winW / d.imgW;
  // the quote's box on the page
  const xs = words.map((w) => w.box[0]), ys = words.map((w) => w.box[1]);
  const qx0 = Math.min(...xs), qy0 = Math.min(...ys), qx1 = Math.max(...words.map((w) => w.box[0] + w.box[2])), qy1 = Math.max(...words.map((w) => w.box[1] + w.box[3]));
  const qcx = (qx0 + qx1) / 2, qcy = (qy0 + qy1) / 2;
  const scrollP = interpolate(t, [0.7, d.scrollEnd ?? 2.3], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) });
  const zoomP = interpolate(t, [d.scrollEnd ?? 2.3, (d.scrollEnd ?? 2.3) + 0.9], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) });
  // in close, the view follows the reading: it starts on the quote, then glides to each key phrase just before he says it
  const zEnd = d.zoom ?? 2.2;
  const z = 1 + (zEnd - 1) * zoomP;
  const focus = (kk: { from: number; to: number }) => { const b = words[kk.from].box; return [b[0] + Math.min(380, (words[kk.to].box[1] === b[1] ? words[kk.to].box[0] + words[kk.to].box[2] - b[0] : 300)) / 2, b[1] + b[3] / 2]; };
  let [fx, fy] = [qcx, qcy];
  keys.forEach((kk) => { const [tx, ty] = focus(kk); const g = k(t, kk.at - 0.55, 0.6); fx += (tx - fx) * g; fy += (ty - fy) * g; });
  const cxRaw = d.imgW / 2 + (fx - d.imgW / 2) * zoomP;
  const cy0 = viewH / (2 * base);
  const cyQ = cy0 + (qcy - cy0) * scrollP;
  // never past the page's edges
  const hw = winW / (2 * base * z), hh = viewH / (2 * base * z);
  // and in close, on the text column itself (not the page's empty margins)
  const colL = qx0 - 40 + hw, colR = qx1 + 40 - hw;
  const cxCol = colL <= colR ? Math.min(Math.max(cxRaw, colL), colR) : (qx0 + qx1) / 2;
  const cx = Math.min(Math.max(cxRaw + (cxCol - cxRaw) * zoomP, hw), d.imgW - hw);
  const cy = Math.min(Math.max(cyQ + (fy - qcy) * zoomP, hh), d.imgH - hh);
  const scrollBlur = Math.abs(interpolate(t, [0.7, 1.5, (d.scrollEnd ?? 2.3) - 0.3, d.scrollEnd ?? 2.3], [0, 1, 1, 0], clamp));
  const dim = zoomP;
  // a key phrase becomes one marker stroke per line it sits on
  const strokes = keys.flatMap((kk) => {
    const lines: number[][][] = [];
    for (const w of words.slice(kk.from, kk.to + 1)) {
      const line = lines.find((l) => Math.abs(l[0][1] - w.box[1]) < w.box[3] * 0.5);
      if (line) line.push(w.box); else lines.push([w.box]);
    }
    return lines.map((l, li) => ({ x: Math.min(...l.map((b) => b[0])) - 4, y: Math.min(...l.map((b) => b[1])) - 2, w: Math.max(...l.map((b) => b[0] + b[2])) - Math.min(...l.map((b) => b[0])) + 8, h: Math.max(...l.map((b) => b[3])) + 4, at: kk.at + li * 0.3 }));
  });
  return (
    <>
      <AbsoluteFill>
        <div style={{ position: 'absolute', left: (W - winW) / 2, top: (H - viewH - bar) / 2, width: winW,
          transform: `translateX(${(1 - s) * 1300 + exit * 1400}px) rotate(${(1 - s) * 6 - exit * 4}deg) scale(${0.92 + 0.08 * s})`, opacity: outK(t, dur, 0.4),
          borderRadius: (L as any).radius ?? 22, overflow: 'hidden', boxShadow: L.shadow, border: `${(L as any).edgeW ?? 1.5}px solid ${L.edge}`, background: '#fff' }}>
          <div style={{ height: bar, background: '#1c1c22', display: 'flex', alignItems: 'center', gap: 10, padding: '0 20px' }}>
            {[0, 1, 2].map((i) => <div key={i} style={{ width: 13, height: 13, borderRadius: 7, background: '#3a3a44' }} />)}
            <div style={{ marginLeft: 18, flex: 1, height: 32, borderRadius: 16, background: '#131316', display: 'flex', alignItems: 'center', padding: '0 16px', fontFamily: FF(L).body, fontSize: 27, color: '#a6a094' }}>🔒&nbsp;&nbsp;{d.url}</div>
          </div>
          <div style={{ position: 'relative', height: viewH, overflow: 'hidden', background: d.pageBg || '#fff', filter: scrollBlur > 0.01 ? `blur(${scrollBlur * 1.6}px)` : undefined }}>
            <div style={{ position: 'absolute', left: 0, top: 0, transformOrigin: '0 0', transform: `translate(${winW / 2}px, ${viewH / 2}px) scale(${base * z}) translate(${-cx}px, ${-cy}px)` }}>
              <Img src={src(d.src)} style={{ position: 'absolute', left: 0, top: 0, width: d.imgW, height: d.imgH }} />
              {/* everything but the quote dims once we are in close */}
              <div style={{ position: 'absolute', left: qx0 - 14, top: qy0 - 10, width: qx1 - qx0 + 28, height: qy1 - qy0 + 20, borderRadius: 8, boxShadow: `0 0 0 6000px rgba(10,8,6,${0.55 * dim})` }} />
              {strokes.map((st, i) => {
                const p = k(t, st.at, 0.42);
                return <div key={i} style={{ position: 'absolute', left: st.x, top: st.y, width: st.w * p, height: st.h, borderRadius: 4, background: d.markColor || 'rgba(245,186,60,0.45)', mixBlendMode: d.dark ? 'screen' : 'multiply' }} />;
              })}
            </div>
          </div>
        </div>
      </AbsoluteFill>
      {d.chip ? (
        <div style={{ position: 'absolute', left: (W - winW) / 2 + 28, top: (H + viewH + bar) / 2 + 10, opacity: k(t, 0.8, 0.4) * outK(t, dur, 0.4) }}>
          <div style={{ display: 'inline-flex', padding: '12px 22px', borderRadius: 999, background: L.cardBg, border: `1.5px solid ${L.edge}`, boxShadow: L.shadow, backdropFilter: L.backdrop ? 'blur(18px)' : undefined }}><Eyebrow L={L} text={d.chip} size={30} /></div>
        </div>
      ) : null}
      <Swish at={0.05} on={sfx} />
      <Swish at={dur - 0.42} out on={sfx} />
    </>
  );
};

// ---------- 2. waterfall: the price, each layer taking a bite, the gap left ----------
const Waterfall: React.FC<{ L: Look; dur: number; d: any }> = ({ L, dur, d }) => {
  const { t } = useT();
  const steps: { label: string; value: number; show: string }[] = d.steps;
  const total: number = d.total;
  const n = steps.length + 2;
  const x0 = 170, x1 = 1750, colW = (x1 - x0) / n, barW = colW * 0.62, top = 300, base = 900, hgt = base - top;
  const y = (v: number) => base - (v / total) * hgt;
  const each = Math.min(0.42, (dur - 2.2) / (steps.length + 1));
  let left = total;
  // upto (2026-11-07): the same chart comes back each time a layer is named; the earlier layers are already drawn
  // and only the new one drops in. Without upto the whole chart builds column by column.
  const upto: number | null = d.upto ?? null;
  const at = (i: number) => upto == null ? 0.5 + i * each : i < upto ? -10 : i === upto ? 0.7 : i === steps.length + 1 && upto === steps.length ? 1.5 : 1e9;
  const gapNow = (() => { let g = total; steps.forEach((s, i) => { g -= s.value * k(t, at(i + 1), 0.4); }); return Math.max(0, g); })();
  const fmt = (v: number) => v >= 1e6 ? `$${(v / 1e6).toFixed(v % 1e6 ? 1 : 0)}M` : v >= 1000 ? `$${Math.round(v / 1000)}K` : `$${Math.round(v)}`;
  const head = k(t, 0, 0.6);
  return (
    <AbsoluteFill>
      <div style={{ position: 'absolute', left: x0, top: 96, opacity: head, transform: `translateY(${(1 - head) * 16}px)` }}>
        <Eyebrow L={L} text={d.eyebrow || 'The gap'} />
        <div style={{ fontFamily: FF(L).display, fontWeight: 600, fontSize: 77, color: L.ink, letterSpacing: '-0.02em', marginTop: 10 }}>{d.title}</div>
      </div>
      <div style={{ position: 'absolute', right: W - x1, top: 104, textAlign: 'right', opacity: head }}>
        <Eyebrow L={L} text="Gap left" style={{ color: L.muted }} />
        <div style={{ fontFamily: FF(L).display, fontWeight: 650, fontSize: 92, lineHeight: 1, marginTop: 6 }}><GoldText L={L}>{fmt(gapNow)}</GoldText></div>
      </div>
      <svg width={W} height={H} style={{ position: 'absolute', inset: 0 }}>
        <line x1={x0 - 20} x2={x1} y1={base} y2={base} stroke={L.line} strokeWidth={2} />
        {/* the price */}
        {(() => { const p = k(t, at(0), 0.5); return <rect x={x0 + (colW - barW) / 2} y={base - hgt * p} width={barW} height={hgt * p} rx={10} fill={L.ink} opacity={0.88} />; })()}
        {steps.map((s, i) => {
          const p = k(t, at(i + 1), 0.45);
          const hi = left; left -= s.value;
          const yTop = y(hi), yBot = y(left);
          const x = x0 + colW * (i + 1) + (colW - barW) / 2;
          return (
            <g key={i}>
              {/* a layer not named yet: a faint dashed slot, so the chart reads whole from the first look */}
              {upto != null && i + 1 > upto ? <rect x={x} y={yTop} width={barW} height={Math.max(4, yBot - yTop)} rx={8} fill="none" stroke={L.muted} strokeOpacity={0.35} strokeWidth={2} strokeDasharray="6 7" opacity={k(t, 0.3, 0.5)} /> : null}
              <g opacity={p > 0 ? 1 : 0}>
                <line x1={x - (colW - barW) + 4} x2={x} y1={yTop} y2={yTop} stroke={L.muted} strokeWidth={1.5} strokeDasharray="5 6" opacity={0.6 * p} />
                <rect x={x} y={yTop} width={barW} height={Math.max(4, (yBot - yTop) * p)} rx={8} fill={L.gold} />
              </g>
            </g>
          );
        })}
        {(() => { const p = k(t, at(steps.length + 1), 0.4); const x = x0 + colW * (n - 1) + (colW - barW) / 2; return <rect x={x} y={base - 6} width={barW} height={6} rx={3} fill={L.goldHi} opacity={p} />; })()}
      </svg>
      {[{ label: d.startLabel || 'Price', show: fmt(total) }, ...steps.map((s) => ({ label: s.label, show: s.show || `−${fmt(s.value)}` })), { label: 'Out of pocket', show: fmt(0) }].map((c, i) => {
        const p = k(t, at(i), 0.4);
        let v = total; for (let j = 0; j < i - 1 && j < steps.length; j++) v -= steps[j].value;   // the top of column i is what was left before its step
        const yTop = i === 0 ? top : i === n - 1 ? base - 6 : y(v);
        return (
          <React.Fragment key={i}>
            <div style={{ position: 'absolute', left: x0 + colW * i, width: colW, top: yTop - 46, textAlign: 'center', opacity: p, fontFamily: FF(L).display, fontWeight: 600, fontSize: 45, color: i === 0 ? L.ink : L.gold }}>{c.show}</div>
            <div style={{ position: 'absolute', left: x0 + colW * i - 6, width: colW + 12, top: base + 18, textAlign: 'center', opacity: upto != null && p === 0 ? 0.35 * k(t, 0.3, 0.5) : p, fontFamily: FF(L).mono, fontSize: 24, letterSpacing: '0.06em', lineHeight: 1.25, textTransform: 'uppercase', color: L.muted }}>{c.label}</div>
          </React.Fragment>
        );
      })}
    </AbsoluteFill>
  );
};

// ---------- 3. number: the figure counts up in gold ----------
const NumberHero: React.FC<{ L: Look; dur: number; d: any; full: boolean; sfx?: boolean }> = ({ L, dur, d, full, sfx }) => {
  const { t } = useT();
  const p = k(t, 0.15, 1.1);
  const body = (size: number) => (
    <>
      <Eyebrow L={L} text={d.label} />
      <div style={{ fontFamily: FF(L).display, fontWeight: 650, fontSize: size, lineHeight: 1, letterSpacing: '-0.03em', marginTop: 18, fontVariantNumeric: 'tabular-nums' }}><GoldText L={L}>{countUp(d.value, p)}</GoldText></div>
      <Rule L={L} p={k(t, 0.9, 0.6)} w={200} style={{ marginTop: 26 }} />
      {d.note ? <div style={{ fontFamily: FF(L).body, fontSize: 45, color: L.muted, marginTop: 20, opacity: k(t, 1.1, 0.5) }}>{d.note}</div> : null}
    </>
  );
  if (full) return <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}><div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>{body(220)}</div></AbsoluteFill>;
  return <Beside L={L} dur={dur} sfx={sfx}>{body(d.value.length > 9 ? 112 : 132)}</Beside>;
};

// ---------- 4. icon list: rows with line icons that draw themselves; the current row is lit ----------
const IconList: React.FC<{ L: Look; dur: number; d: any }> = ({ L, dur, d }) => {
  const { t } = useT();
  const items: { text: string; icon: IconName; at: number; note?: string; custom?: CustomIcon }[] = d.items;
  const head = k(t, 0, 0.6);
  const cur = items.reduce((c, it, i) => (t >= it.at ? i : c), -1);
  // more than 6 rows will not fit the frame at full size, so the whole card tightens
  const dense = items.length > 6;
  // a dense list also sits a little higher, clear of the captions along the bottom (2026-11-10)
  return (
    <AbsoluteFill style={{ padding: dense ? '0 190px 130px' : '0 190px', justifyContent: 'center' }}>
      <div style={{ opacity: head, transform: `translateY(${(1 - head) * 16}px)`, marginBottom: dense ? 50 : 80 }}>
        <Eyebrow L={L} text={d.eyebrow || 'The listing'} size={38} />
        <div style={{ fontFamily: FF(L).display, fontWeight: 600, fontSize: dense ? 80 : 96, color: L.ink, letterSpacing: '-0.025em', marginTop: 14 }}>{d.title}</div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: dense ? '36px 80px' : '64px 80px' }}>
        {items.map((it, i) => {
          const p = k(t, it.at, 0.55), lit = i === cur;
          return (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 30, opacity: p * (lit || cur < 0 ? 1 : 0.55), transform: `translateY(${(1 - p) * 22}px)` }}>
              <Icon L={L} name={it.icon} custom={it.custom} p={k(t, it.at + 0.1, 0.9)} size={dense ? 116 : 150} lit={lit || i < cur} />
              <div>
                <div style={{ fontFamily: FF(L).display, fontWeight: 600, fontSize: dense ? 62 : 77, lineHeight: dense ? 1.05 : undefined, color: L.ink, letterSpacing: '-0.02em' }}>{it.text}</div>
                {it.note ? <div style={{ fontFamily: FF(L).body, fontSize: 51, color: L.muted, marginTop: 8 }}>{it.note}</div> : null}
              </div>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

// ---------- 5. photo card: one warm photo style (the site's .photo-warm: amber wash, vignette, grain) ----------
const Photo: React.FC<{ L: Look; dur: number; d: any; full: boolean; sfx?: boolean }> = ({ L, dur, d, full, sfx }) => {
  const { t } = useT();
  const zoom = 1.04 + 0.06 * (t / dur);
  const pic = (w: number, h: number) => (
    <div style={{ position: 'relative', width: w, height: h, borderRadius: 30, overflow: 'hidden' }}>
      <Img src={src(d.src)} style={{ width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${zoom})`, filter: 'sepia(0.18) saturate(0.92) contrast(1.04)' }} />
      <AbsoluteFill style={{ background: 'linear-gradient(180deg, rgba(216,162,74,0.10), rgba(185,116,26,0.16))', mixBlendMode: 'multiply' }} />
      <AbsoluteFill style={{ boxShadow: 'inset 0 0 140px rgba(20,12,4,0.45)' }} />
      <AbsoluteFill style={{ backgroundImage: NOISE, opacity: 0.08, mixBlendMode: 'overlay' }} />
    </div>
  );
  const cap = <div style={{ marginTop: 22, opacity: k(t, 0.6, 0.5) }}><Eyebrow L={L} text={d.label} size={32} /></div>;
  if (full) {
    const s = k(t, 0, 0.7);
    return <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}><div style={{ opacity: s * outK(t, dur), transform: `scale(${0.96 + 0.04 * s})` }}><Card L={L} pad={18}>{pic(1500, 780)}<div style={{ padding: '0 14px 6px' }}>{cap}</div></Card></div></AbsoluteFill>;
  }
  return <Beside L={L} dur={dur} sfx={sfx}><div style={{ margin: -20 }}>{pic(720, 470)}<div style={{ padding: '0 10px' }}>{cap}</div></div></Beside>;
};

// ---------- 6. chapter card ----------
const Chapter: React.FC<{ L: Look; dur: number; d: any }> = ({ L, dur, d }) => {
  const { t } = useT();
  const tiles: string[] = d.tiles || [];
  if (d.overview) {
    // the roadmap: every part of the video, numbered, in order (more than 8 parts: two columns, read down then across)
    const many = tiles.length > 8;
    return (
      <AbsoluteFill style={{ justifyContent: 'center', padding: many ? '0 120px' : '0 220px' }}>
        <div style={{ opacity: k(t, 0, 0.5) }}><Eyebrow L={L} text="The roadmap" size={38} /></div>
        <div style={many ? { display: 'grid', gap: '22px 70px', marginTop: 40, gridTemplateColumns: '1fr 1fr', gridTemplateRows: `repeat(${Math.ceil(tiles.length / 2)}, auto)`, gridAutoFlow: 'column' } : { display: 'grid', gap: 18, marginTop: 34 }}>
          {tiles.map((x, i) => {
            const p = k(t, 0.2 + i * 0.16, 0.5);
            return (
              <div key={i} style={{ display: 'flex', alignItems: 'baseline', gap: 34, opacity: p, transform: `translateY(${(1 - p) * 18}px)` }}>
                <span style={{ fontFamily: FF(L).mono, fontSize: 42, letterSpacing: '0.12em', color: L.gold, width: 56 }}>{String(i + 1).padStart(2, '0')}</span>
                <span style={{ fontFamily: FF(L).display, fontWeight: 600, fontSize: many ? 50 : tiles.length > 6 ? 68 : 84, lineHeight: 1.04, letterSpacing: '-0.025em', color: L.ink }}>{x}</span>
              </div>
            );
          })}
        </div>
        <Rule L={L} p={k(t, 0.4 + tiles.length * 0.16, 0.6)} w={260} style={{ marginTop: 40 }} />
      </AbsoluteFill>
    );
  }
  const words = String(d.title).split(' ');
  return (
    <AbsoluteFill style={{ justifyContent: 'center', padding: '0 220px' }}>
      <div style={{ opacity: k(t, 0, 0.5) }}><Eyebrow L={L} text={`Part ${d.n} of ${tiles.length || d.of}`} size={38} /></div>
      <div style={{ fontFamily: FF(L).display, fontWeight: 600, fontSize: 150, lineHeight: 0.98, letterSpacing: '-0.035em', color: L.ink, marginTop: 24 }}>
        {words.map((w, i) => { const p = k(t, 0.15 + i * 0.12, 0.6); return <span key={i} style={{ display: 'inline-block', opacity: p, transform: `translateY(${(1 - p) * 30}px)`, marginRight: '0.24em' }}>{w}</span>; })}
      </div>
      <Rule L={L} p={k(t, 0.5, 0.9)} w={260} style={{ marginTop: 40 }} />
      {tiles.length ? (
        <div style={{ display: 'flex', gap: 26, marginTop: 70 }}>
          {tiles.map((x, i) => {
            const p = k(t, 0.7 + i * 0.07, 0.4), on = i + 1 === d.n, done = i + 1 < d.n;
            return (
              <div key={i} style={{ flex: 1, opacity: p, transform: `translateY(${(1 - p) * 12}px)` }}>
                <div style={{ height: 6, borderRadius: 3, background: on ? L.gold : done ? L.edge : L.line }} />
                <div style={{ fontFamily: FF(L).body, fontWeight: 500, fontSize: 32, lineHeight: 1.15, marginTop: 16, color: on ? L.gold : L.muted }}>{x}</div>
              </div>
            );
          })}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};

// ---------- 7. lower third ----------
const LowerThird: React.FC<{ L: Look; dur: number; d: any; sfx?: boolean }> = ({ L, dur, d, sfx }) => {
  const { t } = useT();
  const s = useSpring(0.05, { damping: 20, stiffness: 120, mass: 0.8 });
  const o = outK(t, dur, 0.4);
  const line = k(t, 0.25, 0.7);
  return (
    <>
      <div style={{ position: 'absolute', left: 110, bottom: 120, opacity: Math.min(1, s * 1.5) * o, transform: `translateX(${(1 - s) * -60}px)` }}>
        <Card L={L} pad="26px 40px 28px 34px" style={{ display: 'flex', alignItems: 'stretch', gap: 26, borderRadius: 28 }}>
          <div style={{ width: 6, borderRadius: 3, background: L.gold, transform: `scaleY(${line})`, transformOrigin: 'top' }} />
          <div>
            <div style={{ fontFamily: FF(L).display, fontWeight: 600, fontSize: 62, letterSpacing: '-0.02em', lineHeight: 1.05 }}>{d.name}</div>
            <div style={{ fontFamily: FF(L).mono, fontWeight: 600, fontSize: 36, letterSpacing: '0.14em', textTransform: 'uppercase', color: L.gold, marginTop: 12, opacity: k(t, 0.45, 0.5) }}>{d.line}</div>
          </div>
        </Card>
      </div>
    </>
  );
};

// ---------- 8. intro: the title lights up word by word (the site's statement motif), the gold line, his name ----------
const Intro: React.FC<{ L: Look; dur: number; d: any }> = ({ L, dur, d }) => {
  const { t } = useT();
  const words = String(d.title).split(' ');
  const o = outK(t, dur, 0.5);
  return (
    <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', textAlign: 'center', opacity: o }}>
      <div style={{ opacity: k(t, 0.1, 0.6) }}><Eyebrow L={L} text={d.kicker || ''} size={36} /></div>
      <div style={{ fontFamily: FF(L).display, fontWeight: 600, fontSize: 132, lineHeight: 1.0, letterSpacing: '-0.035em', maxWidth: 1500, marginTop: 30, textWrap: 'balance' as any }}>
        {words.map((w, i) => {
          const lit = k(t, 0.35 + i * 0.16, 0.35);
          const gold = (d.gold || []).includes(i);
          return <span key={i} style={{ marginRight: '0.22em', display: 'inline-block', transform: `translateY(${(1 - k(t, 0.2 + i * 0.08, 0.6)) * 26}px)`, opacity: 0.18 + 0.82 * lit, color: gold ? undefined : L.ink }}>{gold ? <GoldText L={L}>{w}</GoldText> : w}</span>;
        })}
      </div>
      <Rule L={L} p={k(t, 0.35 + words.length * 0.16, 0.7)} w={240} style={{ marginTop: 44 }} />
    </AbsoluteFill>
  );
};

// ---------- charts ----------
const ChartHead: React.FC<{ L: Look; d: any; x?: number; y?: number }> = ({ L, d, x = 220, y = 120 }) => {
  const { t } = useT(); const h = k(t, 0, 0.6);
  return (
    <div style={{ position: 'absolute', left: x, top: y, opacity: h, transform: `translateY(${(1 - h) * 14}px)` }}>
      {d.eyebrow ? <Eyebrow L={L} text={d.eyebrow} /> : null}
      <div style={{ fontFamily: FF(L).display, fontWeight: 600, fontSize: 74, letterSpacing: '-0.02em', color: L.ink, marginTop: 10 }}>{d.title}</div>
    </div>
  );
};
const Source: React.FC<{ L: Look; text?: string }> = ({ L, text }) => text ? <div style={{ position: 'absolute', left: 220, bottom: 64, fontFamily: FF(L).mono, fontSize: 24, letterSpacing: '0.1em', textTransform: 'uppercase', color: L.muted, opacity: 0.8 }}>{text}</div> : null;

// bars that grow, values count up; one bar can be the hero (gold), the rest ink
const Bars: React.FC<{ L: Look; dur: number; d: any }> = ({ L, d }) => {
  const { t } = useT();
  const bars: { label: string; value: number; show: string; hero?: boolean }[] = d.bars;
  const max = Math.max(...bars.map((b) => b.value));
  const x0 = 300, x1 = 1620, base = 880, hgt = 500, colW = (x1 - x0) / bars.length, bw = Math.min(220, colW * 0.56);
  return (
    <AbsoluteFill>
      <ChartHead L={L} d={d} />
      <div style={{ position: 'absolute', left: x0 - 40, width: x1 - x0 + 80, top: base, height: 2, background: L.line }} />
      {bars.map((b, i) => {
        const p = k(t, 0.5 + i * 0.25, 0.9), h = (b.value / max) * hgt * p;
        const x = x0 + colW * i + (colW - bw) / 2;
        return (
          <React.Fragment key={i}>
            <div style={{ position: 'absolute', left: x, width: bw, top: base - h, height: h, borderRadius: '14px 14px 4px 4px', background: b.hero ? L.goldText : L.ink, opacity: b.hero ? 1 : 0.86 }} />
            <div style={{ position: 'absolute', left: x - 40, width: bw + 80, top: base - h - 74, textAlign: 'center', fontFamily: FF(L).display, fontWeight: 650, fontSize: 62, color: b.hero ? L.gold : L.ink, opacity: k(t, 0.6 + i * 0.25, 0.4) }}>{countUp(b.show, p)}</div>
            <div style={{ position: 'absolute', left: x - 60, width: bw + 120, top: base + 22, textAlign: 'center', fontFamily: FF(L).mono, fontSize: 30, letterSpacing: '0.12em', textTransform: 'uppercase', color: L.muted, opacity: k(t, 0.4 + i * 0.25, 0.4) }}>{b.label}</div>
          </React.Fragment>
        );
      })}
      <Source L={L} text={d.source} />
    </AbsoluteFill>
  );
};

// a line that draws itself, the area under it fills, the last point gets its label
const LineChart: React.FC<{ L: Look; dur: number; d: any }> = ({ L, dur, d }) => {
  const { t } = useT();
  const pts: { label: string; value: number; show?: string }[] = d.points;
  const max = Math.max(...pts.map((p) => p.value)) * 1.08;
  const x0 = 260, x1 = 1580, top = 300, base = 880;
  const X = (i: number) => x0 + (i / (pts.length - 1)) * (x1 - x0), Y = (v: number) => base - (v / max) * (base - top);
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${X(i)},${Y(p.value)}`).join(' ');
  const p = k(t, 0.5, Math.min(2.4, dur - 1.6));
  const seg = p * (pts.length - 1), si = Math.min(pts.length - 2, Math.floor(seg)), sf = seg - si;
  const hx = X(si) + (X(si + 1) - X(si)) * sf, hy = Y(pts[si].value) + (Y(pts[si + 1].value) - Y(pts[si].value)) * sf;
  const curVal = pts[si].value + (pts[si + 1].value - pts[si].value) * sf;
  const last = pts[pts.length - 1];
  return (
    <AbsoluteFill>
      <ChartHead L={L} d={d} />
      <svg width={W} height={H} style={{ position: 'absolute', inset: 0 }}>
        <defs>
          <linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={L.gold} stopOpacity={0.32} /><stop offset="1" stopColor={L.gold} stopOpacity={0} /></linearGradient>
          <clipPath id="reveal"><rect x={0} y={0} width={hx} height={H} /></clipPath>
        </defs>
        {[0.25, 0.5, 0.75, 1].map((f) => <line key={f} x1={x0} x2={x1} y1={base - f * (base - top)} y2={base - f * (base - top)} stroke={L.line} strokeWidth={1.5} strokeDasharray="4 8" />)}
        <line x1={x0} x2={x1} y1={base} y2={base} stroke={L.line} strokeWidth={2} />
        <path d={`${path} L${x1},${base} L${x0},${base} Z`} fill="url(#area)" clipPath="url(#reveal)" />
        <path d={path} stroke={L.gold} strokeWidth={7} fill="none" strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - p} />
        {pts.map((q, i) => i / (pts.length - 1) <= p + 0.001 ? <circle key={i} cx={X(i)} cy={Y(q.value)} r={9} fill={L.bg === '#f4ede0' ? '#fbf7ef' : L.bg} stroke={L.gold} strokeWidth={4} /> : null)}
        <circle cx={hx} cy={hy} r={14} fill={L.gold} />
      </svg>
      {pts.map((q, i) => <div key={i} style={{ position: 'absolute', left: X(i) - 80, width: 160, top: base + 20, textAlign: 'center', fontFamily: FF(L).mono, fontSize: 30, letterSpacing: '0.1em', color: L.muted }}>{q.label}</div>)}
      <div style={{ position: 'absolute', left: hx + 26, top: hy - 70, fontFamily: FF(L).display, fontWeight: 650, fontSize: 72, whiteSpace: 'nowrap' }}>
        <GoldText L={L}>{p >= 0.999 ? (last.show || String(last.value)) : (d.prefix || '') + curVal.toFixed(d.decimals ?? 1) + (d.suffix || '')}</GoldText>
      </div>
      <Source L={L} text={d.source} />
    </AbsoluteFill>
  );
};

// one or two donuts that fill, the share counting up in the middle
const Donuts: React.FC<{ L: Look; dur: number; d: any }> = ({ L, d }) => {
  const { t } = useT();
  const items: { value: number; label: string; show?: string }[] = d.items;
  const r = 190, sw = 46, C = 2 * Math.PI * r;
  return (
    <AbsoluteFill>
      <ChartHead L={L} d={d} />
      <div style={{ position: 'absolute', left: 0, right: 0, top: 330, display: 'flex', justifyContent: 'center', gap: 220 }}>
        {items.map((it, i) => {
          const p = k(t, 0.5 + i * 0.6, 1.2), frac = (it.value / 100) * p;
          return (
            <div key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', opacity: k(t, 0.3 + i * 0.6, 0.4) }}>
              <div style={{ position: 'relative', width: 2 * r + sw, height: 2 * r + sw }}>
                <svg width={2 * r + sw} height={2 * r + sw} style={{ transform: 'rotate(-90deg)' }}>
                  <circle cx={r + sw / 2} cy={r + sw / 2} r={r} stroke={L.line} strokeWidth={sw} fill="none" />
                  <circle cx={r + sw / 2} cy={r + sw / 2} r={r} stroke={i === items.length - 1 ? L.gold : L.ink} strokeOpacity={i === items.length - 1 ? 1 : 0.85} strokeWidth={sw} fill="none" strokeDasharray={`${C * frac} ${C}`} strokeLinecap="round" />
                </svg>
                <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontFamily: FF(L).display, fontWeight: 650, fontSize: 104, letterSpacing: '-0.03em', color: i === items.length - 1 ? L.gold : L.ink }}>{Math.round(it.value * p)}%</div>
              </div>
              <div style={{ fontFamily: FF(L).mono, fontSize: 35, letterSpacing: '0.16em', textTransform: 'uppercase', color: L.muted, marginTop: 34 }}>{it.label}</div>
            </div>
          );
        })}
      </div>
      <Source L={L} text={d.source} />
    </AbsoluteFill>
  );
};

// "3 in 4": a row of people, the counted ones fill in gold one by one
const IconArray: React.FC<{ L: Look; dur: number; d: any }> = ({ L, d }) => {
  const { t } = useT();
  const total: number = d.total, filled: number = d.filled;
  const size = total <= 4 ? 230 : total <= 10 ? 150 : 90;
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
      <ChartHead L={L} d={d} />
      <div style={{ display: 'flex', gap: size * 0.3, marginTop: 120 }}>
        {Array.from({ length: total }, (_, i) => {
          const pin = k(t, 0.3 + i * 0.12, 0.5), on = i < filled, lit = k(t, 1.1 + i * 0.3, 0.4) * (on ? 1 : 0);
          return (
            <svg key={i} width={size} height={size * 1.25} viewBox="0 0 24 30" style={{ opacity: pin, transform: `translateY(${(1 - pin) * 20}px)` }}>
              <circle cx={12} cy={7} r={5.4} fill={lit > 0.5 ? L.gold : 'none'} stroke={on ? L.gold : L.muted} strokeWidth={1.4} opacity={on ? 1 : 0.6} />
              <path d="M2.5 29 v-6.5 a9.5 9 0 0 1 19 0 V29 z" fill={lit > 0.5 ? L.gold : 'none'} stroke={on ? L.gold : L.muted} strokeWidth={1.4} opacity={on ? 1 : 0.6} />
            </svg>
          );
        })}
      </div>
      <div style={{ fontFamily: FF(L).display, fontWeight: 650, fontSize: 96, marginTop: 50, opacity: k(t, 1.1 + filled * 0.3, 0.5) }}><GoldText L={L}>{d.big}</GoldText></div>
      <div style={{ fontFamily: FF(L).mono, fontSize: 35, letterSpacing: '0.16em', textTransform: 'uppercase', color: L.muted, marginTop: 10, opacity: k(t, 1.3 + filled * 0.3, 0.5) }}>{d.label}</div>
      <Source L={L} text={d.source} />
    </AbsoluteFill>
  );
};

// a progress bar (or half gauge) that fills to a share; beside or full
const Progress: React.FC<{ L: Look; dur: number; d: any; full: boolean; sfx?: boolean }> = ({ L, dur, d, full, sfx }) => {
  const { t } = useT();
  const p = k(t, 0.4, 1.4), v = d.value * p;
  const r = full ? 330 : 250, sw = full ? 46 : 36, C = Math.PI * r;
  const body = (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <Eyebrow L={L} text={d.eyebrow || ''} />
      <div style={{ position: 'relative', width: 2 * r + sw, height: r + sw, marginTop: 24 }}>
        <svg width={2 * r + sw} height={r + sw}>
          <path d={`M${sw / 2},${r + sw / 2} A${r},${r} 0 0 1 ${2 * r + sw / 2},${r + sw / 2}`} stroke={L.line} strokeWidth={sw} fill="none" strokeLinecap="round" />
          <path d={`M${sw / 2},${r + sw / 2} A${r},${r} 0 0 1 ${2 * r + sw / 2},${r + sw / 2}`} stroke={L.gold} strokeWidth={sw} fill="none" strokeLinecap="round" strokeDasharray={`${C * v / 100} ${C}`} />
        </svg>
        <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, textAlign: 'center', fontFamily: FF(L).display, fontWeight: 650, fontSize: full ? 150 : 112, lineHeight: 1 }}><GoldText L={L}>{Math.round(v)}%</GoldText></div>
      </div>
      <div style={{ fontFamily: FF(L).body, fontSize: full ? 50 : 44, color: L.muted, marginTop: 26, textAlign: 'center' }}>{d.label}</div>
    </div>
  );
  return full ? <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>{body}</AbsoluteFill> : <Beside L={L} dur={dur} sfx={sfx}>{body}</Beside>;
};

// a total split into its parts: one bar that divides, each part labeled
const Split: React.FC<{ L: Look; dur: number; d: any }> = ({ L, d }) => {
  const { t } = useT();
  const parts: { label: string; value: number; show: string; hero?: boolean }[] = d.parts;
  const total = parts.reduce((a, p) => a + p.value, 0);
  const x0 = 220, x1 = 1700, y = 520, h = 150, gap = 18;
  const grow = k(t, 0.4, 0.8), apart = k(t, 1.4, 0.6);
  const room = (x1 - x0) - gap * (parts.length - 1) * apart;
  let acc = 0, labX = -1e9;   // labels never overlap: each starts at its part, or right after the previous label
  return (
    <AbsoluteFill>
      <ChartHead L={L} d={d} />
      <div style={{ position: 'absolute', left: x0, top: y - 90, fontFamily: FF(L).display, fontWeight: 650, fontSize: 77, opacity: k(t, 0.3, 0.5) }}><GoldText L={L}>{d.totalShow}</GoldText></div>
      <div style={{ position: 'absolute', left: x0, top: y, width: (x1 - x0) * grow, height: h, borderRadius: 18, background: L.ink, opacity: 0.85 * (1 - apart) }} />
      {parts.map((p, i) => {
        const w = room * (p.value / total), left = x0 + acc + i * gap * apart; acc += w;
        const lab = k(t, 1.7 + i * 0.3, 0.5);
        const lx = Math.max(left, labX + 300); labX = lx;
        return (
          <React.Fragment key={i}>
            <div style={{ position: 'absolute', left, top: y, width: w, height: h, borderRadius: 18, background: p.hero ? L.goldText : L.ink, opacity: apart * (p.hero ? 1 : 0.85) }} />
            <div style={{ position: 'absolute', left: lx, top: y + h + 26, opacity: lab, transform: `translateY(${(1 - lab) * 12}px)` }}>
              <div style={{ fontFamily: FF(L).display, fontWeight: 650, fontSize: 67, color: p.hero ? L.gold : L.ink }}>{p.show}</div>
              <div style={{ fontFamily: FF(L).mono, fontSize: 30, letterSpacing: '0.14em', textTransform: 'uppercase', color: L.muted, marginTop: 6 }}>{p.label}</div>
            </div>
          </React.Fragment>
        );
      })}
    </AbsoluteFill>
  );
};

// ---------- the round 1 tools, restyled (2026-11-07): statement, deal terms, math, compare, a list beside him ----------

// "*word*" marks the gold words
const marked = (text: string) => String(text).split(/(\*[^*]+\*)/g).filter(Boolean).flatMap((s, si) => {
  const gold = /^\*[^*]+\*$/.test(s);
  return (gold ? s.slice(1, -1) : s).split(/(\s+)/).filter((w) => w.trim()).map((w, wi) => ({ w, gold, key: `${si}-${wi}` }));
});

// a statement: the words light up one by one (the site's statement motif), gold on the marked words, the gold line under it
const KeyLine: React.FC<{ L: Look; dur: number; d: any }> = ({ L, d }) => {
  const { t } = useT();
  const ws = marked(d.text);
  const per = Math.min(0.14, 1.2 / Math.max(1, ws.length));
  const size = ws.length > 9 ? 104 : ws.length > 6 ? 120 : 140;
  return (
    <AbsoluteFill style={{ justifyContent: 'center', padding: '0 200px' }}>
      <div style={{ fontFamily: FF(L).display, fontWeight: 600, fontSize: size, lineHeight: 1.04, letterSpacing: '-0.03em', maxWidth: 1450, textWrap: 'balance' as any }}>
        {ws.map((x, i) => {
          const lit = k(t, 0.15 + i * per, 0.3), rise = k(t, 0.05 + i * per * 0.6, 0.5);
          return <span key={x.key} style={{ display: 'inline-block', marginRight: '0.22em', opacity: 0.16 + 0.84 * lit, transform: `translateY(${(1 - rise) * 22}px)`, color: x.gold ? undefined : L.ink }}>{x.gold ? <GoldText L={L}>{x.w}</GoldText> : x.w}</span>;
        })}
      </div>
      <Rule L={L} p={k(t, 0.3 + ws.length * per, 0.7)} w={240} style={{ marginTop: 44 }} />
    </AbsoluteFill>
  );
};

// deal terms: a term sheet card, each value lands in gold on its word
const Deal: React.FC<{ L: Look; dur: number; d: any; full: boolean }> = ({ L, dur, d, full }) => {
  const { t } = useT();
  const rows: { k: string; v: string; at: number }[] = d.rows || [];
  const body = (big: boolean) => (
    <div style={{ minWidth: big ? 1000 : 0 }}>
      <Eyebrow L={L} text={d.title || 'The terms'} size={big ? 26 : 22} />
      <div style={{ marginTop: big ? 30 : 22, display: 'grid', gap: big ? 6 : 2 }}>
        {rows.map((r, i) => {
          const p = k(t, r.at, 0.45);
          return (
            <div key={i} style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 40, padding: big ? '18px 0' : '13px 0', borderTop: i ? `1.5px solid ${L.line}` : 'none', opacity: 0.25 + 0.75 * k(t, Math.max(0, r.at - 0.4), 0.3) }}>
              <span style={{ fontFamily: FF(L).body, fontSize: big ? 52 : 44, color: L.muted }}>{r.k}</span>
              <span style={{ fontFamily: FF(L).display, fontWeight: 650, fontSize: big ? 84 : 66, letterSpacing: '-0.02em', transform: `translateY(${(1 - p) * 14}px)`, opacity: p }}><GoldText L={L}>{countUp(r.v, Math.min(1, p * 1.2))}</GoldText></span>
            </div>
          );
        })}
      </div>
    </div>
  );
  if (full) return <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}><Card L={L} pad="56px 70px">{body(true)}</Card></AbsoluteFill>;
  return <Beside L={L} dur={dur}>{body(false)}</Beside>;
};

// math: each line of the sum drops in, the answer in gold under a rule that draws
const MathBuild: React.FC<{ L: Look; dur: number; d: any }> = ({ L, d }) => {
  const { t } = useT();
  const items: { text: string; at: number }[] = d.items || [];
  return (
    <AbsoluteFill style={{ justifyContent: 'center', padding: '0 260px' }}>
      {d.title ? <div style={{ marginBottom: 30, opacity: k(t, 0, 0.5) }}><Eyebrow L={L} text={d.title} size={38} /></div> : null}
      {items.map((it, i) => {
        const p = k(t, it.at, 0.5), last = i === items.length - 1;
        return (
          <React.Fragment key={i}>
            {last ? <div style={{ width: 900 * k(t, it.at - 0.2, 0.5), height: 4, borderRadius: 2, background: L.line, margin: '26px 0 30px' }} /> : null}
            <div style={{ fontFamily: FF(L).display, fontWeight: last ? 650 : 500, fontSize: last ? 128 : 92, lineHeight: 1.12, letterSpacing: '-0.025em', opacity: p, transform: `translateX(${(1 - p) * -30}px)`, color: L.ink }}>
              {marked(it.text).map((x) => <span key={x.key} style={{ marginRight: '0.24em' }}>{x.gold || last ? <GoldText L={L}>{x.w}</GoldText> : x.w}</span>)}
            </div>
          </React.Fragment>
        );
      })}
    </AbsoluteFill>
  );
};

// compare: the old way (muted, a strike draws through it) against the new way (gold edge, lifts in);
// leftLabel / rightLabel / strike: false make it a plain side by side (2026-11-10)
const Compare: React.FC<{ L: Look; dur: number; d: any }> = ({ L, d }) => {
  const { t } = useT();
  const ra = d.rightAt ?? 1.4;
  const a = k(t, 0.1, 0.5), b = k(t, ra, 0.55), strike = k(t, ra - 0.2, 0.5);
  const box = (side: any, on: boolean, p: number) => (
    <div style={{ flex: 1, minWidth: 0, opacity: p, transform: `translateY(${(1 - p) * 26}px)` }}>
      <Card L={L} pad="46px 50px" style={{ height: 380, display: 'flex', flexDirection: 'column', justifyContent: 'center', border: `${on ? 2.5 : 1.5}px solid ${on ? L.gold : L.line}` }}>
        <Eyebrow L={L} text={on ? d.rightLabel || 'Instead' : d.leftLabel || 'The usual way'} style={{ color: on ? L.gold : L.muted }} />
        <div style={{ position: 'relative', display: 'inline-block', alignSelf: 'flex-start', marginTop: 16 }}>
          <div style={{ fontFamily: FF(L).display, fontWeight: 600, fontSize: 86, lineHeight: 1.05, letterSpacing: '-0.025em', color: on || d.strike === false ? L.ink : L.muted }}>{side.title}</div>
          {!on && d.strike !== false ? <div style={{ position: 'absolute', left: -6, top: '52%', height: 6, borderRadius: 3, width: `calc(${strike * 100}% + 12px)`, background: L.gold, opacity: 0.85 }} /> : null}
        </div>
        <div style={{ fontFamily: FF(L).body, fontSize: 54, lineHeight: 1.3, color: L.muted, marginTop: 14 }}>{side.line}</div>
      </Card>
    </div>
  );
  return <AbsoluteFill style={{ justifyContent: 'center', padding: '0 160px' }}><div style={{ display: 'flex', gap: 50 }}>{box(d.left, false, a)}{box(d.right, true, b)}</div></AbsoluteFill>;
};

// a list beside him: icon rows in a card
const IconListBeside: React.FC<{ L: Look; dur: number; d: any }> = ({ L, dur, d }) => {
  const { t } = useT();
  const items: { text: string; icon: IconName; at: number; custom?: CustomIcon }[] = d.items;
  const cur = items.reduce((c, it, i) => (t >= it.at ? i : c), -1);
  return (
    <Beside L={L} dur={dur}>
      <Eyebrow L={L} text={d.title} />
      <div style={{ display: 'grid', gap: 20, marginTop: 26 }}>
        {items.map((it, i) => {
          const p = k(t, it.at, 0.5);
          return (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 22, opacity: 0.2 + 0.8 * p * (i === cur ? 1 : 0.7), transform: `translateX(${(1 - p) * 20}px)` }}>
              <Icon L={L} name={it.icon} custom={it.custom} p={k(t, it.at + 0.1, 0.8)} size={76} lit={i <= cur} />
              <div style={{ fontFamily: FF(L).display, fontWeight: 600, fontSize: items.length > 4 ? 38 : 44, letterSpacing: '-0.015em', lineHeight: 1.1 }}>{it.text}</div>
            </div>
          );
        })}
      </div>
    </Beside>
  );
};

// ---------- punch in crops on his footage: hard cuts to a tighter frame on emphasis, slow push on a story ----------
const Punch: React.FC<{ dur: number; d: any }> = ({ d }) => {
  const { t } = useT();
  const cuts: { at: number; zoom: number; x?: number; y?: number; kind?: 'cut' | 'push' }[] = d.cuts;
  let z = 1, cx = 0.5, cy = 0.42;
  for (let i = 0; i < cuts.length; i++) {
    const c = cuts[i];
    if (t < c.at) break;
    const prevZ = z;
    cx = c.x ?? 0.5; cy = c.y ?? 0.4;
    if (c.kind === 'push') { const next = cuts[i + 1]?.at ?? d.end ?? 99; z = prevZ + (c.zoom - prevZ) * interpolate(t, [c.at, Math.min(next, c.at + 3)], [0, 1], { ...clamp, easing: Easing.inOut(Easing.quad) }); }
    else z = c.zoom;
  }
  const label = cuts.reduce((l, c) => (t >= c.at ? c : l), cuts[0]);
  return (
    <AbsoluteFill style={{ background: '#000', overflow: 'hidden' }}>
      <AbsoluteFill style={{ transform: `scale(${z})`, transformOrigin: `${cx * 100}% ${cy * 100}%` }}>
        {/\.(mp4|mov|webm)$/i.test(d.src) ? <OffthreadVideo src={src(d.src)} startFrom={Math.round((d.startAt || 0) * 30)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <Img src={src(d.src)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
      </AbsoluteFill>
      {d.showLabels ? <div style={{ position: 'absolute', right: 40, top: 36, padding: '10px 18px', borderRadius: 999, background: 'rgba(0,0,0,0.55)', color: '#f6f1e7', fontFamily: KIT_FONTS.mono, fontSize: 32, letterSpacing: '0.16em', textTransform: 'uppercase' }}>{label.kind === 'push' ? `slow push to ${label.zoom}x` : label.zoom === 1 ? 'wide' : `punch in ${label.zoom}x`}</div> : null}
    </AbsoluteFill>
  );
};

// ---------- build video pieces (terminal, pipeline, strip) ----------
// terminal: commands type out ("$ " lines, about 38 characters a second), then each output line appears
const Terminal: React.FC<{ L: Look; dur: number; d: any }> = ({ L, dur, d }) => {
  const { t } = useT();
  const lines: string[] = d.lines || [];
  let at = 0.45;
  const sched = lines.map((ln) => { const typed = ln.startsWith('$ '); const a = at; const len = typed ? (ln.length - 2) / 38 : 0; at += typed ? len + 0.35 : 0.3; return { ln, typed, a, len }; });
  const inK = useSpring(0);
  const blink = Math.floor(t * 2) % 2 === 0;
  const dark = '#1E1B16', paper = '#F7F2E9';
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', opacity: outK(t, dur) }}>
      <div style={{ width: 1560, background: dark, borderRadius: (L as any).radius ?? 22, border: `${(L as any).edgeW ?? 1.5}px solid ${L.edge}`, boxShadow: L.shadow, overflow: 'hidden',
        transform: `translateY(${(1 - inK) * 60}px) scale(${0.96 + 0.04 * inK})`, opacity: inK }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '20px 26px', borderBottom: `2px solid #3a352d` }}>
          {['#E23D28', '#F2C94C', '#F7F2E9'].map((c) => <div key={c} style={{ width: 20, height: 20, borderRadius: 10, background: c }} />)}
          <div style={{ marginLeft: 18, fontFamily: FF(L).mono, fontSize: 26, letterSpacing: '0.16em', textTransform: 'uppercase', color: '#9c958a' }}>{d.title || 'terminal'}</div>
        </div>
        <div style={{ padding: '34px 44px 44px', minHeight: 260 }}>
          {sched.map(({ ln, typed, a, len }, i) => {
            if (t < a) return null;
            const shown = typed ? '$ ' + ln.slice(2, 2 + Math.floor(((t - a) / Math.max(len, 0.01)) * (ln.length - 2))) : ln;
            const typing = typed && t < a + len;
            const last = i === sched.reduce((m, x, j) => (t >= x.a ? j : m), -1);
            return (
              <div key={i} style={{ fontFamily: FF(L).mono, fontSize: 40, lineHeight: 1.45, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                color: typed ? paper : /^(passed|ok|cards over face: 0|listening|adapters)/i.test(ln) ? '#F2C94C' : '#bdb6aa', opacity: typed ? 1 : k(t, a, 0.25) }}>
                {typed ? <><span style={{ color: '#E23D28' }}>$ </span>{shown.slice(2)}</> : shown}
                {last && (typing || blink) ? <span style={{ display: 'inline-block', width: 22, height: 42, marginLeft: 4, verticalAlign: 'text-bottom', background: paper, opacity: 0.85 }} /> : null}
              </div>
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
};

// pipeline: steps in a row joined by arrows; the step being said lights up (inverted, pressed in), earlier ones are done
const Pipeline: React.FC<{ L: Look; dur: number; d: any }> = ({ L, dur, d }) => {
  const { t } = useT();
  const items: { text: string; at: number }[] = d.items || [];
  const n = items.length, gap = 34, w = Math.min(330, (1680 - gap * (n - 1)) / n);
  const cur = items.reduce((c, it, i) => (t >= it.at ? i : c), -1);
  // one size for the row, small enough that the longest word fits inside its tile
  const longest = Math.max(1, ...items.flatMap((it) => it.text.split(' ').map((x) => x.length)));
  const fs = Math.min(n > 6 ? 38 : 46, Math.floor((w - 32) / (longest * 0.58)));
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', opacity: outK(t, dur) }}>
      <Eyebrow L={L} text={d.title || 'The pipeline'} style={{ opacity: k(t, 0, 0.5), marginBottom: 54 }} />
      <div style={{ display: 'flex', alignItems: 'center', gap }}>
        {items.map((it, i) => {
          const p = k(t, Math.min(it.at, 0.15 + i * 0.12), 0.45), on = i === cur, done = i < cur;
          return (
            <React.Fragment key={i}>
              {i ? <div style={{ fontFamily: FF(L).mono, fontSize: 44, color: done || on ? L.ink : L.line, opacity: p, marginLeft: -gap / 2, marginRight: -gap / 2 }}>→</div> : null}
              <div style={{ width: w, height: 200, display: 'grid', placeItems: 'center', textAlign: 'center', padding: 16, boxSizing: 'border-box',
                borderRadius: (L as any).radius ?? 22, border: `${(L as any).edgeW ?? 1.5}px solid ${on || done ? L.ink : L.line}`,
                background: on ? L.ink : done ? L.goldSoft : L.cardBg, color: on ? L.bg : L.ink,
                boxShadow: on ? 'none' : done ? L.shadow : 'none', transform: `translate(${on ? 5 : 0}px, ${(on ? 5 : 0) + (1 - p) * 40}px)`, opacity: p }}>
                <div>
                  <div style={{ fontFamily: FF(L).mono, fontSize: 26, letterSpacing: '0.14em', color: on ? '#F2C94C' : L.gold }}>{String(i + 1).padStart(2, '0')}</div>
                  <div style={{ fontFamily: FF(L).display, fontWeight: 700, fontSize: fs, lineHeight: 1.08, marginTop: 10 }}>{it.text}</div>
                </div>
              </div>
            </React.Fragment>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

// strip: how a picture becomes a puppet, panel by panel (real frame, sketch, cutout, layers), each landing on its word
const Strip: React.FC<{ L: Look; dur: number; d: any }> = ({ L, dur, d }) => {
  const { t, f, fps } = useT();
  const items: { label: string; src: string; at: number }[] = d.items || [];
  const n = items.length, gap = 64, w = Math.min(420, (1720 - gap * (n - 1)) / n);
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', opacity: outK(t, dur) }}>
      <Eyebrow L={L} text={d.title || 'How it is made'} style={{ opacity: k(t, 0, 0.5), marginBottom: 50 }} />
      <div style={{ display: 'flex', alignItems: 'flex-start', gap }}>
        {items.map((it, i) => {
          const sp = spring({ frame: f - Math.round(it.at * fps), fps, config: { damping: 16, stiffness: 140, mass: 0.7 } });
          return (
            <div key={i} style={{ width: w, opacity: Math.min(1, sp * 1.5), transform: `translateY(${(1 - sp) * 70}px) rotate(${(1 - sp) * (i % 2 ? 3 : -3)}deg)` }}>
              <div style={{ width: w, height: w * 1.15, borderRadius: (L as any).radius ?? 22, border: `${(L as any).edgeW ?? 1.5}px solid ${L.edge}`, boxShadow: L.shadow, overflow: 'hidden',
                background: /cut|layer/i.test(it.label) ? `repeating-conic-gradient(${L.line} 0% 25%, ${L.cardBg} 0% 50%) 0 0 / 36px 36px` : L.cardBg }}>
                <Img src={src(it.src)} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
              </div>
              <div style={{ marginTop: 26, textAlign: 'center' }}>
                <span style={{ fontFamily: FF(L).mono, fontSize: 28, color: L.gold, letterSpacing: '0.12em', marginRight: 14 }}>{String(i + 1).padStart(2, '0')}</span>
                <span style={{ fontFamily: FF(L).display, fontWeight: 700, fontSize: 44, color: L.ink }}>{it.label}</span>
              </div>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

// ---------- the composition ----------
export const YTKit: React.FC<KitProps> = (props) => {
  const { look, kind, placement, duration, preview, sfx = true, data } = props;
  useBrand(props as any);
  const L = LOOKS[look] || LOOKS.night;
  const full = placement === 'full';
  if (kind === 'punch') return <Punch dur={duration} d={data} />;
  const piece = (() => {
    switch (kind) {
      case 'swoosh': return <Swoosh L={L} dur={duration} d={data} full={full} sfx={sfx} />;
      case 'waterfall': return <Waterfall L={L} dur={duration} d={data} />;
      case 'number': return <NumberHero L={L} dur={duration} d={data} full={full} sfx={sfx} />;
      case 'iconlist': return full ? <IconList L={L} dur={duration} d={data} /> : <IconListBeside L={L} dur={duration} d={data} />;
      case 'keyline': return <KeyLine L={L} dur={duration} d={data} />;
      case 'pageread': return <PageRead L={L} dur={duration} d={data} sfx={sfx} />;
      case 'deal': return <Deal L={L} dur={duration} d={data} full={full} />;
      case 'math': return <MathBuild L={L} dur={duration} d={data} />;
      case 'compare': return <Compare L={L} dur={duration} d={data} />;
      case 'photo': return <Photo L={L} dur={duration} d={data} full={full} sfx={sfx} />;
      case 'chapter': return <Chapter L={L} dur={duration} d={data} />;
      case 'lowerthird': return <LowerThird L={L} dur={duration} d={data} sfx={sfx} />;
      case 'intro': return <Intro L={L} dur={duration} d={data} />;
      case 'bar': return <Bars L={L} dur={duration} d={data} />;
      case 'line': return <LineChart L={L} dur={duration} d={data} />;
      case 'donut': return <Donuts L={L} dur={duration} d={data} />;
      case 'icons': return <IconArray L={L} dur={duration} d={data} />;
      case 'progress': return <Progress L={L} dur={duration} d={data} full={full} sfx={sfx} />;
      case 'split': return <Split L={L} dur={duration} d={data} />;
      case 'terminal': return <Terminal L={L} dur={duration} d={data} />;
      case 'pipeline': return <Pipeline L={L} dur={duration} d={data} />;
      case 'strip': return <Strip L={L} dur={duration} d={data} />;
      default: return null;
    }
  })();
  if (full) return <Stage L={L}>{piece}</Stage>;
  return (
    <AbsoluteFill>
      {preview ? (/\.(mp4|mov|webm)$/i.test(preview) ? <OffthreadVideo src={src(preview)} muted style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <Img src={src(preview)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />) : null}
      {piece}
    </AbsoluteFill>
  );
};
