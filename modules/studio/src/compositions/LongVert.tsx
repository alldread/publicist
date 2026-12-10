// LongVert (2026-12-09): a 1080x1920 clip cut from a finished Long plan. Nothing is planned again: the clip
// is a list of ranges of the long video's own timeline (plan.clip.segs), and every element is read from the long plan
// at that time and put where a phone has room for it.
//   the board   y 250 to 858 (a 16:9 window): the speaker's slide when the long video shows one, a definition or key line
//               when the long video has one, otherwise his words typed big, three or so at a time (the long video's
//               typed hook, kept running for the whole clip)
//   the strip   y 858 to 960: one small line of his words while a slide or graphic holds the board
//   the speaker      y 960 to 1920: the long video's own footage, framed on his face, with the long video's punch ins
// Instagram's Reels chrome covers the top 14% and the bottom 35%: no words go there (the board and strip sit between).
import React, { useEffect } from 'react';
import { AbsoluteFill, Easing, Html5Audio, Img, OffthreadVideo, Sequence, continueRender, delayRender, interpolate, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { Audio } from '@remotion/media';
import { useBrand } from '../brand';
import type { EditPlan } from '../types';
import { SLIDE, type Overlay } from './LongOverlays';
import { COLORS, FONTS } from '../theme';
import { Long } from './Long';

const W = 1080, H = 1920;
const BOARD = { y: 250, h: 608 };
const STRIP = { y: 858, h: 102 };
const ZONE = { y: 960, h: 960 };
const FACE_Y = 1300;          // where his face point sits on the phone frame
const K = 1.25;               // the footage's scale at rest (1920x1080 source)
const EASE = Easing.bezier(0.16, 1, 0.3, 1);
const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;

export type VertStyle = 'stack' | 'letterbox' | 'room' | 'push' | 'cutout';
// The moves (2026-12-09). Every style takes any of them. Left out, a clip cycles through each list:
// a new graphic move per graphic and a new shot per sentence. The words keep ONE move and ONE place for the whole clip.
export const GRAPHIC_MOVES = ['rise', 'side', 'pop', 'drop', 'wipe'] as const;   // how a slide or card arrives
export const WORD_MOVES = ['settle', 'pop', 'mark', 'one', 'type'] as const;       // how his words arrive
export const SHOTS = ['wide', 'punch', 'drift', 'left', 'tight', 'right'] as const; // how the camera sits on him, changed on a hard cut
export type GraphicMove = typeof GRAPHIC_MOVES[number];
export type WordMove = typeof WORD_MOVES[number];
export type Shot = typeof SHOTS[number];
export type Moves = { graphic?: GraphicMove; words?: WordMove; shot?: Shot };
// A clip's own visuals (2026-12-09). A long video shows a slide every 20 seconds or so; a phone clip needs something new to look
// at every 3 to 5. These are made for the clip from what he says in it, drawn in the slides' palette, and they take the
// board exactly as a slide does (every style, every graphic move). t0 and t1 are the long video's time.
export type Visual = { t0: number; t1: number; tone?: 'navy' | 'cream' | 'rust' } & (
  | { kind: 'number'; value: string; label?: string; kicker?: string; logo?: string }                     // one big figure, counted up
  | { kind: 'stamp'; text: string; sub?: string; logo?: string }                                          // two or three words hit in hard
  | { kind: 'line'; text: string; mark?: string }                                          // a sentence, one phrase underlined
  | { kind: 'list'; title?: string; items: string[]; at?: number[] }                       // rows arriving one by one (at: seconds after t0)
  | { kind: 'versus'; left: { label: string; value: string; logo?: string }; right: { label: string; value: string; logo?: string }; at?: number }   // two blocks, the second later
  | { kind: 'bars'; bars: { label: string; value: number; show: string; logo?: string }[]; at?: number[] } // bars growing to scale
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
/** The clip's whole length: his ranges, then the "watch on YouTube" card when the clip has one. */
export const clipDuration = (clip?: Clip) => talkDuration(clip) + outroSeconds(clip);

type W3 = { word: string; start: number; end: number };
/**
 * His words: ONE line, in ONE place for the whole clip (2026-12-09). Up to three words (18
 * characters) at a time, centred, a new group at a sentence end or a pause. Every word of the group holds its place from
 * the start (unsaid words are there but clear), so nothing slides sideways as he talks. `move` is how a word arrives.
 */
const Caption: React.FC<{ words: W3[]; t: number; y: number; h?: number; size?: number; move?: WordMove }> = ({ words, t, y, h = 120, size = 72, move = 'settle' }) => {
  // the house captions every clip of his wears (Captions.tsx): Montserrat 900, capitals, white, the spoken word gold, a black edge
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

/** The clip's headline: what holds the board when no graphic is on it (stack), and sits over the picture (letterbox). */
const Headline: React.FC<{ text: string; y: number; h: number; size?: number }> = ({ text, y, h, size = 104 }) => (
  <div style={{ position: 'absolute', left: 72, width: W - 144, top: y, height: h, display: 'flex', flexDirection: 'column', justifyContent: 'center', fontFamily: SLIDE.face }}>
    <div style={{ width: 120, height: 10, background: SLIDE.rust, marginBottom: 28 }} />
    <div style={{ fontWeight: 800, fontSize: Math.min(size, Math.floor(h / 3.6)), lineHeight: 1.04, letterSpacing: '-0.025em', color: SLIDE.cream, textWrap: 'balance' } as React.CSSProperties}>{text}</div>
  </div>
);

/** the speaker's slide in the board: the slide's own wide margins are trimmed so its words read on a phone. */
const BoardSlide: React.FC<{ src: string; lt: number; dur: number }> = ({ src, lt, dur }) => {
  const a = interpolate(lt, [0, 0.32], [0, 1], { ...clamp, easing: EASE });
  const out = interpolate(lt, [dur - 0.18, dur], [1, 0], clamp);
  return (
    <div style={{ position: 'absolute', left: 0, top: 0, width: W, height: BOARD.h, overflow: 'hidden', background: SLIDE.cream, opacity: Math.min(1, 0.2 + 0.8 * a) * out, translate: `0 ${(1 - a) * 22}px` }}>
      <Img src={staticFile(src)} style={{ position: 'absolute', left: 0, top: 0, width: W, height: BOARD.h, objectFit: 'cover', scale: String(1 + 0.012 * Math.min(1, lt / Math.max(1, dur))), transformOrigin: '50% 50%' }} />
    </div>
  );
};

/** A definition or a key line from the long video, set for the board. */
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

/** One of the clip's own visuals, drawn 1080x608 in the slides' palette. Everything inside it moves on its own clock. */
const BoardVisual: React.FC<{ v: Visual; lt: number; onCream?: boolean }> = ({ v, lt, onCream }) => {
  const dur = v.t1 - v.t0;
  const out = interpolate(lt, [dur - 0.2, dur], [1, 0], clamp);
  const tone0 = v.tone || (v.kind === 'line' || v.kind === 'list' ? 'cream' : 'navy');
  const tone = onCream && tone0 === 'cream' ? 'navy' : tone0;   // on the cutout style's cream wall a cream card would vanish
  const bg = tone === 'cream' ? SLIDE.cream : tone === 'rust' ? SLIDE.rust : SLIDE.navy;
  const fg = tone === 'cream' ? SLIDE.ink : SLIDE.cream, hot = tone === 'cream' ? SLIDE.rust : tone === 'rust' ? SLIDE.navy : SLIDE.peach, soft = tone === 'cream' ? SLIDE.muted : 'rgba(245,241,230,.72)';
  const inAt = (at: number, d = 0.34) => interpolate(lt, [at, at + d], [0, 1], { ...clamp, easing: EASE });
  const back = (at: number) => interpolate(lt, [at, at + 0.3], [0, 1], { ...clamp, easing: Easing.out(Easing.back(2)) });
  const wrap: React.CSSProperties = { position: 'absolute', inset: 0, background: bg, opacity: out, fontFamily: SLIDE.face, color: fg, padding: '0 72px', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', justifyContent: 'center' };
  if (v.kind === 'number') {
    // the figure counts up to its value over 0.7 s (digits only; the signs and letters around them stay put)
    const m = v.value.match(/^([^0-9]*)([0-9][0-9,.]*)(.*)$/);
    const p = interpolate(lt, [0.1, 0.8], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
    let shown = v.value;
    if (m && Number(m[2].replace(/,/g, '')) >= 10) {   // a single digit (question 3, three partners) never counts up from 0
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
  // bars: each grows to its share of the biggest, its figure riding the end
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

/**
 * A company's own logo (2026-12-09). A name from plan.clip.logos (or kit/logos, fetched with logo-fetch.mjs), on a white chip so any mark reads
 * on navy, cream or rust.
 */
// the clip's own logo files (plan.clip.logos {name: path}, staged by render.mjs); a name not there is kit/logos/<name>.png
let LOGOS: Record<string, string> = {};
const Logo: React.FC<{ name: string; h: number; style?: React.CSSProperties }> = ({ name, h, style }) => (
  <div style={{ display: 'inline-flex', alignSelf: 'flex-start', background: '#fff', borderRadius: h * 0.2, padding: `${h * 0.16}px ${h * 0.26}px`, boxShadow: '0 6px 18px rgba(8,14,30,.22)', ...style }}>
    <Img src={staticFile(LOGOS[name] || `kit/logos/${name}.png`)} style={{ height: h, width: 'auto', maxWidth: h * 4.6, objectFit: 'contain', display: 'block' }} />
  </div>
);

/** Where a board piece (drawn 1080x608) sits: its corner, its width, and for a floating card a radius, shadow and tilt. */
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

/**
 * The end card (2026-12-09). It rises over the last frame as he finishes: the YouTube mark, "Watch the
 * full video", the video's name. Everything sits inside the Reels safe zone. The chime (a soft shimmer) peaks about 15 dB under his voice.
 */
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

// The styles (2026-12-09):
//   stack      the board over the speaker (the first one made)
//   letterbox  the YouTube picture itself, whole, with his words big under it
//   room       closest to the YouTube video: his cutout zoomed out in his own room, the graphics as cards over his head
//   push       the speaker full screen; he moves down and makes room as a graphic slides in above him
//   cutout     the speaker cut out and standing on the graphics: a cream and navy board, the slides as tilted cards behind him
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
  const t = seg.a + (tc - seg.off);   // the long video's time
  const inSeg = (x: number) => x >= seg.a - 0.001 && x < seg.b;

  // what the long video shows at t
  // a visual made for the clip wins over the long video's slide or card at the same moment: it was drawn for a phone
  const vis = (plan.clip?.visuals || []).find((v) => t >= v.t0 && t < v.t1 && inSeg(v.t0));
  const beat = vis ? undefined : (plan.beats || []).find((b) => t >= b.t0 && t < b.t1 && (b.items || []).some((it) => it.kind === 'slide' && it.src));
  const slide = beat ? beat.items.find((it) => it.kind === 'slide') : null;
  const card = vis ? undefined : (plan.overlays || []).find((o) => (o.kind === 'define' || o.kind === 'line') && t >= o.t0 && t < o.t1);
  const words = (plan.words || []).filter((w) => inSeg(w.start)) as W3[];
  const busy = Boolean(slide || card || vis);
  // the graphic on the board, and how far in it is (0 to 1, eased both ways): what the push style moves on
  const g0 = slide && beat ? Math.max(beat.t0, seg.a) : card ? Math.max(card.t0, seg.a) : vis ? vis.t0 : 0;
  const g1 = slide && beat ? Math.min(beat.t1, seg.b) : card ? Math.min(card.t1, seg.b) : vis ? Math.min(vis.t1, seg.b) : 0;
  // a graphic that is up as the clip opens is already settled at frame 0: the first frame is the hook, never an empty
  // board or a figure still counting up from zero
  const lead = busy && seg.off + g0 - seg.a < 0.35 ? 1.5 : 0;
  const held = (x: number) => (lead ? Math.max(x, lead) : x);   // time already past every entrance, then running as usual
  const gl = held(t - g0);
  const gp = busy ? Math.min(interpolate(gl, [0, 0.42], [0, 1], { ...clamp, easing: EASE }), interpolate(t, [g1 - 0.32, g1], [1, 0], { ...clamp, easing: Easing.inOut(Easing.cubic) })) : 0;
  const graphic = slide && beat ? <BoardSlide src={slide.src as string} lt={gl} dur={g1 - g0} /> : card ? <BoardCard o={card} lt={held(t - card.t0)} /> : vis ? <BoardVisual v={vis} lt={held(t - vis.t0)} onCream={style === 'cutout'} /> : null;

  // push only: graphics that follow each other within 1.6 s are one block, and he stays down for the whole block instead
  // of bobbing up and down between them (2026-12-09)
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

  // which moves play now: the clip's own pick, or the next one in each list
  const toClip = (x: number) => { const sg = segs.find((q) => x >= q.a - 0.001 && x < q.b); return sg ? sg.off + x - sg.a : -1; };
  const starts = [...(plan.beats || []).filter((b) => (b.items || []).some((it) => it.kind === 'slide' && it.src)).map((b) => b.t0), ...(plan.overlays || []).filter((o) => o.kind === 'define' || o.kind === 'line').map((o) => o.t0), ...(plan.clip?.visuals || []).map((v) => v.t0)]
    .map((x) => toClip(Math.max(x, segs.find((q) => x < q.b && x >= q.a - 3)?.a ?? x))).filter((x) => x >= 0).sort((p, q) => p - q);
  const gi = Math.max(0, starts.filter((x) => x <= tc + 0.001).length - 1);          // which graphic this is
  const mv = plan.clip?.moves || {};
  const gMove = mv.graphic || 'rise';   // one way in for a whole clip (2026-12-09)
  const wMove = mv.words || 'settle';   // one way for the words in a clip: a change mid clip reads as a mistake
  // his framing: a new shot on a hard cut at a sentence start, no sooner than 2.8 s after the last (the jump cut that
  // keeps a talking head moving). wide 1.0, punch 1.1, drift a slow push, left and right a punch set off to a side, tight 1.18
  // calmer since 2026-12-09: a new shot no sooner than 6 s after the last, wide and punch only (the side shots, the
  // drift and the tight one stay as a clip's own pick), and none at all where the layout already moves him (push)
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
  // each range's frames, end to end with no gap; the last one runs past the end so the final frame is never empty
  const span = (sg: Seg, i: number) => ({ from: Math.round(sg.off * fps), durationInFrames: Math.max(1, Math.round((sg.off + sg.b - sg.a) * fps) - Math.round(sg.off * fps)) + (i === segs.length - 1 ? 4 + (outroS ? 12 : 0) : 0) });
  const outro = outroS ? (
    <>
      {tc >= talk ? <EndCard lt={tc - talk} video={plan.clip?.outro?.video} channel={plan.clip?.outro?.channel || plan.card?.label || undefined} /> : null}
      <Sequence from={Math.round(talk * fps)} durationInFrames={Math.round(outroS * fps)} layout="none"><Audio src={staticFile('sfx/stage/whoosh.wav')} volume={0.12} /></Sequence>
      <Sequence from={Math.round((talk + 0.15) * fps)} durationInFrames={Math.round((outroS - 0.15) * fps)} layout="none"><Audio src={staticFile('sfx/shimmer.wav')} volume={(f) => 0.3 * interpolate(f, [(outroS - 0.6) * fps, (outroS - 0.15) * fps], [1, 0], clamp)} /></Sequence>
    </>
  ) : null;
  /** the speaker (the footage, or his cutout) at scale k with his face point at (540, faceY); dy is the parent's top. */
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
  // a soft whoosh as a slide lands, like the long video
  const whoosh = plan.sfx !== false ? segs.flatMap((sg, i) => (plan.beats || []).filter((b) => b.t0 >= sg.a && b.t0 < sg.b - 0.5 && (b.items || []).some((it) => it.kind === 'slide'))
    .map((b, j) => <Sequence key={`${i}-${j}`} from={Math.round((sg.off + b.t0 - sg.a) * fps)} durationInFrames={Math.round(0.6 * fps)} layout="none"><Audio src={staticFile('sfx/stage/whoosh.wav')} volume={0.22} /></Sequence>)) : null;

  const title = plan.clip?.title || '';
  if (style === 'letterbox') {
    // the YouTube picture itself (the Long composition, playing the same ranges), 1080x608, the headline over it and
    // his words in one line under it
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

  // where his words sit for the whole clip. room and cutout: over his chest, under his chin (the house place, a little
  // lower because he is zoomed out). push: over his head, the one place that is free both when he fills the frame and
  // when he has moved down for a graphic
  const CAP_Y = 268, CHEST_Y = 1462, TOP_Y = 262;
  if (style === 'room') {
    // his own room behind him (the clean plate, covering the phone), his cutout zoomed out so his head and shoulders
    // sit in the lower two thirds, the long video's graphics as cards behind his head, his words in one line on top
    // the parallax the long video uses: as a card comes in he eases back and down a touch and the room slides the other way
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
    // the speaker cut out and standing on the graphics: cream above, a navy floor behind his shoulders, his words in ink in
    // one line on top, the slides as cards tilted a touch behind his head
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
    // the speaker full screen with his words in one line over his head; when a graphic comes he moves down and back and it
    // slides in under the words, which never move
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

  // stack: the board over the speaker. The board holds the clip's headline until a graphic takes it. the speaker is the top
  // layer (2026-12-09): his room fills the lower part, and his cutout sits on it in the same place with his
  // head rising over the line onto the board. No fade over the footage. His words sit over his chest, like room and cutout.
  const SEAM = 940, FY = 1180, KA = 1.4;   // 1.4 fills to the bottom edge and lifts his hair about 110 px over the line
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
