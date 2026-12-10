// The stage look (2026-11-18): the speaker cut out over a clean plate of his own room, with cards from a fixed kit (his
// words as a title, a line icon that draws itself, a typed line, a grid of icon tiles). Three styles share the
// engine and differ in everything you see and hear:
//   paper  cream cards that rise and float, Fraunces words on the gold block, full screen cuts to paper
//   ink    dark cards that pop out of a blur, Anton words, punch ins on the big lines, full screen cuts to a
//          drifting glow in the brand accent
//   split  the reference's structure: a paper panel on top, the speaker below with his head over the panel's edge, Geist
//          words with a gold underline sweep, cards that slide in
// Nudges glide on plan-core's settle curve; every other change is a hard cut. All of it is computed per frame.
import React from 'react';
import { Easing, Img, OffthreadVideo, interpolate, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { Audio, Video } from '@remotion/media';
import type { EditPlan, StageItem } from '../types';
import { H, W, settle, stageAt, stageGeom } from '../plan-core';
import { COLORS, FONTS, NOISE, alpha, mix } from '../theme';
import { ICONS } from '../youtube/kit/icons';

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const ease = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.cubic) } as const;

type Look = {
  card: string; tile: string; text: string; icon: string; tileGold: string; iconOnGold: string; shadow: string; radius: number;
  font: string; weight: number; spacing: string; upper: boolean; mark: 'block' | 'underline'; lead: number; panel: string; italic?: boolean; edge?: string;
};
// built from the theme on every call, so the brand applied for this render is the one you see
const looks = (): Record<string, Look> => ({
  paper: { card: COLORS.PAPER, tile: mix(COLORS.PAPER, COLORS.INK, 0.06), text: COLORS.INK, icon: COLORS.INK, tileGold: COLORS.GOLD, iconOnGold: COLORS.INK, shadow: '0 30px 70px rgba(0,0,0,.5), 0 4px 12px rgba(0,0,0,.3)', radius: 36, font: FONTS.hook, weight: 800, spacing: '-0.022em', upper: false, mark: 'block', lead: 1.0, panel: COLORS.PAPER },
  ink: { card: alpha(COLORS.INK, 0.94), tile: mix(COLORS.INK, '#ffffff', 0.08), text: COLORS.CREAM, icon: COLORS.GOLD, tileGold: COLORS.GOLD, iconOnGold: COLORS.INK, shadow: '0 30px 80px rgba(0,0,0,.7)', radius: 28, font: FONTS.display, weight: 400, spacing: '0.01em', upper: true, mark: 'block', lead: 0.96, panel: COLORS.INK },
  set: { card: alpha(COLORS.PAPER, 0.96), tile: mix(COLORS.PAPER, COLORS.INK, 0.07), text: COLORS.INK, icon: COLORS.INK, tileGold: COLORS.GOLD, iconOnGold: COLORS.INK, shadow: '0 30px 80px rgba(0,0,0,.6), 0 4px 12px rgba(0,0,0,.35)', radius: 34, font: FONTS.hook, weight: 800, spacing: '-0.022em', upper: false, mark: 'block', lead: 1.0, panel: COLORS.YT_INK },
  split: { card: '#ffffff', tile: '#efede7', text: COLORS.INK, icon: COLORS.INK, tileGold: COLORS.GOLD, iconOnGold: COLORS.INK, shadow: '0 18px 44px rgba(20,18,12,.16), 0 2px 6px rgba(20,18,12,.1)', radius: 30, font: FONTS.ui, weight: 800, spacing: '-0.035em', upper: false, mark: 'underline', lead: 1.02, panel: '#f1efe9' },
});

/**
 * A set drawn in code, for when the painted set file for a preset is not in kit/stage/ (see docs/studio.md):
 *   studio   a warm dark room: vertical wood slats, two pendant glows
 *   loft     blue hour through tall windows: a cool gradient with window mullions
 *   gallery  a warm plaster wall with a soft bench line
 * Anything else gets the brand's ink with an accent glow. Drawn at w x h.
 */
export const DrawnSet: React.FC<{ name?: string | null; w: number; h: number; style?: React.CSSProperties }> = ({ name, w, h, style }) => {
  const base: React.CSSProperties = { position: 'absolute', left: 0, top: 0, width: w, height: h, ...style };
  if (name === 'studio') {
    return (
      <div style={{ ...base, background: `repeating-linear-gradient(90deg, #2a1d14 0 ${w / 36}px, #20160f ${w / 36}px ${w / 30}px), #24180f` }}>
        <div style={{ position: 'absolute', inset: 0, background: `radial-gradient(18% 14% at 28% 18%, ${alpha('#ffd28a', 0.55)}, transparent 70%), radial-gradient(18% 14% at 72% 16%, ${alpha('#ffd28a', 0.5)}, transparent 70%), linear-gradient(180deg, rgba(0,0,0,0) 40%, rgba(0,0,0,.55) 100%)` }} />
        <div style={{ position: 'absolute', inset: 0, opacity: 0.06, backgroundImage: NOISE }} />
      </div>
    );
  }
  if (name === 'loft') {
    const mull = `repeating-linear-gradient(90deg, transparent 0 ${w / 4 - 10}px, rgba(10,14,22,.9) ${w / 4 - 10}px ${w / 4}px), repeating-linear-gradient(0deg, transparent 0 ${h / 5 - 10}px, rgba(10,14,22,.9) ${h / 5 - 10}px ${h / 5}px)`;
    return (
      <div style={{ ...base, background: 'linear-gradient(180deg, #1b2a4a 0%, #3b4f7a 45%, #e3a86a 78%, #2a2a33 100%)' }}>
        <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: h * 0.3, background: 'repeating-linear-gradient(90deg, rgba(255,214,150,.0) 0 18px, rgba(255,214,150,.35) 18px 22px)', opacity: 0.5, filter: 'blur(2px)' }} />
        <div style={{ position: 'absolute', inset: 0, backgroundImage: mull }} />
        <div style={{ position: 'absolute', inset: 0, opacity: 0.05, backgroundImage: NOISE }} />
      </div>
    );
  }
  if (name === 'gallery') {
    return (
      <div style={{ ...base, background: 'radial-gradient(80% 60% at 50% 30%, #efe6d6, #d9cbb3 70%, #bfae92 100%)' }}>
        <div style={{ position: 'absolute', left: 0, right: 0, top: h * 0.78, height: h * 0.04, background: '#8a6a48', boxShadow: '0 20px 40px rgba(0,0,0,.25)' }} />
        <div style={{ position: 'absolute', inset: 0, opacity: 0.08, backgroundImage: NOISE, mixBlendMode: 'multiply' }} />
      </div>
    );
  }
  return <div style={{ ...base, background: `radial-gradient(70% 50% at 40% 30%, ${alpha(COLORS.GOLD, 0.25)}, transparent 70%), ${COLORS.INK}` }} />;
};

/** The room: a clean plate without him (bigger than the frame so its edges and the footage's black top never show). */
export const StageBase: React.FC<{ plan: EditPlan }> = ({ plan }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const st = stageAt(plan, t);
  if (!plan.base || !st.beat) return null;
  const s = plan.stage!;
  const prog = clamp01((t - st.beat.t0) / Math.max(0.01, st.beat.t1 - st.beat.t0));
  if (!(plan.matte && s.plate)) {
    return <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: COLORS.YT_INK }}><Video name="Footage" src={staticFile(plan.base)} objectFit="cover" style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, transformOrigin: `${s.faceX}px ${s.faceY}px`, translate: `${st.x}px ${st.y}px`, scale: String(st.s * (1 + s.push * prog)), opacity: st.hidden ? 0 : 1 }} /></div>;
  }
  if (st.style === 'set' && (s.set || (s as { drawn?: string }).drawn)) {
    // a new set behind him: it drops back into a dark surround (smaller, softer, darker, rounded) when a graphic needs
    // the space over his head; the accent glow lives in the surround
    const r = 44 / st.bgS;
    const ax = 30 + Math.sin(t * 0.35) * 18, ay = 20 + Math.cos(t * 0.27) * 8;
    return (
      <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: `radial-gradient(70% 35% at ${ax}% ${ay}%, ${alpha(COLORS.GOLD, 0.22)}, transparent 70%), ${COLORS.YT_INK}` }}>
        <div style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, transformOrigin: '50% 64%', scale: String(st.bgS), borderRadius: st.bgS < 0.995 ? r : 0, overflow: 'hidden', boxShadow: st.bgS < 0.995 ? '0 40px 120px rgba(0,0,0,.7)' : 'none' }}>
          {s.set
            ? <Img src={staticFile(s.set)} style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, objectFit: 'cover', objectPosition: (s as { setPos?: string }).setPos || '50% 50%', transformOrigin: '50% 60%', translate: `${-st.x * 0.45}px ${-st.y * 0.1}px`, scale: String(1.1 * (1 + s.push * 0.5 * prog)), filter: `blur(${st.blur}px) brightness(${1 - st.dim})` }} />
            : <DrawnSet name={(s as { drawn?: string }).drawn} w={W} h={H} style={{ transformOrigin: '50% 60%', translate: `${-st.x * 0.45}px ${-st.y * 0.1}px`, scale: String(1.1 * (1 + s.push * 0.5 * prog)), filter: `blur(${st.blur}px) brightness(${1 - st.dim})` }} />}
        </div>
        <Audio src={staticFile(plan.base)} />
      </div>
    );
  }
  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: COLORS.YT_INK }}>
      {st.hidden ? null : <Img src={staticFile(s.plate!)} style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, objectFit: 'cover', transformOrigin: '50% 60%', translate: `${-st.x * 0.45}px ${st.roomY - st.y * 0.12 - 70}px`, scale: String(1.2 * (1 + s.push * 0.5 * prog)), filter: `blur(${st.blur}px) brightness(${1 - st.dim})` }} />}
      <Audio src={staticFile(plan.base)} />
    </div>
  );
};

/** the speaker himself (microphone included), over the panel and the cards. */
export const StageCutout: React.FC<{ plan: EditPlan }> = ({ plan }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const st = stageAt(plan, t);
  const s = plan.stage!;
  if (!plan.matte || !s.plate || !st.beat || st.hidden) return null;
  const prog = clamp01((t - st.beat.t0) / Math.max(0.01, st.beat.t1 - st.beat.t0));
  // a wide source (stage.srcW, e.g. 1620 from the 16:9 camera) is drawn wider than the frame and centred, so when he
  // nudges aside his arms and elbows are still there
  const sw = s.srcW || W, sx = -(sw - W) / 2;
  const tf: React.CSSProperties = { position: 'absolute', left: sx, top: 0, width: sw, height: H, objectFit: 'cover', transformOrigin: `${s.faceX - sx}px ${s.faceY}px`, translate: `${st.x}px ${st.y}px`, scale: String(st.s * s.zoom * (1 + s.push * prog)) };
  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
      {/* on a new set his own desk comes with him (the counter strip of the room plate), so his arms rest on something */}
      {st.style === 'set' ? <Img src={staticFile(s.plate!)} style={{ ...tf, WebkitMaskImage: 'linear-gradient(180deg, transparent 0, transparent 1630px, #000 1675px)', maskImage: 'linear-gradient(180deg, transparent 0, transparent 1630px, #000 1675px)' }} /> : null}
      <OffthreadVideo src={staticFile(plan.matte)} transparent muted style={{ ...tf, filter: 'drop-shadow(0 18px 40px rgba(0,0,0,.45))' }} />
    </div>
  );
};

export const Icon: React.FC<{ name: string; size: number; p: number; color: string; stroke?: number }> = ({ name, size, p, color, stroke = 1.7 }) => {
  const paths = (ICONS as unknown as Record<string, readonly string[]>)[name] || ICONS.box;
  const n = paths.length;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round">
      {paths.map((d, i) => {
        const q = clamp01((p * (n + 1.2) - i) / 2.2);   // strokes one after another, overlapping, like a hand
        if (d.startsWith('circle:')) { const [cx, cy, r] = d.slice(7).split(',').map(Number); return <circle key={i} cx={cx} cy={cy} r={r} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - q} opacity={q > 0 ? 1 : 0} />; }
        return <path key={i} d={d} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - q} opacity={q > 0 ? 1 : 0} />;
      })}
    </svg>
  );
};

/** How a card arrives, per style: paper rises and floats, ink pops out of a blur, split slides in from the right. */
export const Card: React.FC<{ look: string; lt: number; t: number; seed: number; children: React.ReactNode; pad?: string; bare?: boolean }> = ({ look, lt, t, seed, children, pad = '40px 46px', bare }) => {
  const L = looks()[look];
  let style: React.CSSProperties;
  if (look === 'ink') {
    const k = settle(lt, 17);
    style = { opacity: clamp01(k * 2), scale: String(0.72 + 0.28 * k), filter: `blur(${(1 - k) * 16}px)`, translate: `0 ${Math.sin(t * 1.1 + seed * 2) * 3}px` };
  } else if (look === 'split') {
    const k = settle(lt, 16);
    style = { opacity: clamp01(k * 2.2), translate: `${(1 - k) * 150}px 0` };
  } else {
    const k = settle(lt, 15);
    style = { opacity: clamp01(k * 1.8), translate: `0 ${(1 - k) * 90 + Math.sin(t * 1.3 + seed * 1.9) * 5}px`, scale: String(0.9 + 0.1 * k) };
  }
  return <div style={{ ...style, ...(bare ? {} : { background: L.card, borderRadius: L.radius, padding: pad, boxShadow: L.shadow, border: L.edge || 'none' }), color: L.text, maxWidth: '100%' }}>{children}</div>;
};

export const Title: React.FC<{ plan: EditPlan; it: StageItem; t: number; look: string }> = ({ plan, it, t, look }) => {
  const L = looks()[look];
  const words = plan.words.slice(it.from!, it.to! + 1);
  const want = it.size || 100;
  // fit: a line never runs past its card. After layout the widest line is measured against the room the card has
  // (its column minus the card's own padding). A little too wide: the size comes down. Far too wide (a narrow side
  // column): the words wrap onto more lines first, then any single word still too wide shrinks. Measured every
  // render, so it settles once the brand's fonts are in.
  const ref = React.useRef<HTMLDivElement>(null);
  const [fit, setFit] = React.useState({ k: 1, wrap: 0 });
  React.useLayoutEffect(() => {
    const el = ref.current, card = el?.parentElement, col = card?.parentElement;
    if (!el || !card || !col) return;
    const cs = getComputedStyle(card);
    const room = Math.floor(col.clientWidth - parseFloat(cs.paddingLeft || '0') - parseFloat(cs.paddingRight || '0'));
    if (room <= 0) return;
    const natural = el.scrollWidth / fit.k;
    if (!fit.wrap && words.length > 1 && room / natural < 0.75) { setFit({ k: 1, wrap: room }); return; }
    const k = natural > room ? Math.max(0.4, room / natural) : 1;
    if (Math.abs(k - fit.k) > 0.005 || (fit.wrap && fit.wrap !== room)) setFit({ k, wrap: fit.wrap ? room : 0 });
  });
  const size = Math.floor(want * fit.k);
  const breaks = new Set(it.breaks || []);
  const lines: { w: typeof words[number]; i: number }[][] = [[]];
  words.forEach((w, k) => { lines[lines.length - 1].push({ w, i: k }); if (breaks.has(it.from! + k) && k < words.length - 1) lines.push([]); });
  return (
    <div ref={ref} style={{ width: fit.wrap ? fit.wrap : 'max-content', fontFamily: L.font, fontWeight: L.weight, fontStyle: L.italic ? 'italic' : 'normal', fontSize: size, lineHeight: L.lead, letterSpacing: L.spacing, textTransform: L.upper ? 'uppercase' : 'none', textAlign: 'center' }}>
      {lines.map((line, li) => (
        <div key={li} style={{ whiteSpace: fit.wrap ? 'normal' : 'nowrap', textWrap: 'balance' } as React.CSSProperties}>
          {line.map(({ w, i }) => {
            const next = words[i + 1];
            // the whole line is up the moment the card lands (a quick stagger, not word by word with his voice), so a
            // viewer can read it all; only the gold mark follows what he is saying
            const inK = settle(t - (plan.beats!.find((bt) => bt.items.includes(it))!.t0 + (it.at || 0)) - i * 0.04, look === 'ink' ? 30 : 26);
            const on = clamp01((t - w.start + 0.04) / 0.08) * (next ? 1 - clamp01((t - next.start + 0.04) / 0.1) : 1);
            const sweep = interpolate(t, [w.start - 0.02, w.start + 0.22], [0, 1], ease);   // the underline still sweeps as he says the word
            let text = w.word.trim().replace(/[<>&]/g, '');
            if (i === 0) text = text.charAt(0).toUpperCase() + text.slice(1);
            if (i === words.length - 1) text += it.end ?? '.';
            const enter: React.CSSProperties = look === 'ink' ? { opacity: clamp01(inK * 1.6), scale: String(1.25 - 0.25 * inK) } : { opacity: clamp01(inK * 1.6), translate: `0 ${(1 - inK) * 24}px` };
            return (
              <span key={i} style={{ display: 'inline-block', position: 'relative', marginRight: i < words.length - 1 ? '0.22em' : 0, ...enter }}>
                {L.mark === 'block'
                  ? <span style={{ position: 'absolute', left: '-0.08em', right: '-0.08em', top: look === 'ink' ? '-0.02em' : '0.05em', bottom: '-0.02em', background: COLORS.GOLD, opacity: on }} />
                  : <span style={{ position: 'absolute', left: 0, bottom: '0.02em', height: '0.2em', width: `${100 * sweep}%`, background: COLORS.GOLD, opacity: 0.9 }} />}
                <span style={{ position: 'relative', color: look === 'ink' && on > 0.5 ? COLORS.INK : undefined }}>{text}</span>
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
};

export const IconCard: React.FC<{ it: StageItem; lt: number; look: string; big?: boolean; small?: boolean }> = ({ it, lt, look, big, small }) => {
  const L = looks()[look];
  const p = interpolate(lt, [0.1, 0.9], [0, 1], ease);
  const lab = it.label || '';
  const typed = Math.floor(clamp01((lt - 0.4) / Math.max(0.3, lab.length * 0.045)) * lab.length);
  const tile = big ? 380 : small ? 220 : 290;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20 }}>
      <div style={{ width: tile, height: tile, borderRadius: L.radius + 12, background: it.gold ? L.tileGold : L.tile, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={it.icon!} size={tile * 0.64} p={p} color={it.gold ? L.iconOnGold : L.icon} stroke={look === 'ink' ? 1.5 : 1.7} />
      </div>
      {lab ? <div style={{ fontFamily: look === 'ink' ? FONTS.display : FONTS.mono, fontWeight: look === 'ink' ? 400 : 600, fontSize: look === 'ink' ? 66 : 56, textTransform: look === 'ink' ? 'uppercase' : 'none', letterSpacing: look === 'ink' ? '0.02em' : '-0.01em', height: 72, whiteSpace: 'nowrap' }}>{lab.slice(0, typed)}<span style={{ opacity: typed < lab.length ? 1 : 0, color: COLORS.GOLD }}>|</span></div> : null}
    </div>
  );
};

export const TypeCard: React.FC<{ it: StageItem; lt: number; look: string; size?: number }> = ({ it, lt, look, size = 54 }) => {
  const L = looks()[look];
  const text = it.text || '';
  const n = Math.floor(clamp01((lt - 0.2) / Math.max(0.4, text.length * 0.05)) * text.length);
  const caret = n < text.length || Math.floor(lt * 2.4) % 2 === 0;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: size * 0.4, fontFamily: FONTS.mono, fontWeight: 600, fontSize: size, whiteSpace: 'nowrap', color: L.text }}>
      <Icon name="search" size={size * 1.1} p={clamp01(lt / 0.4)} color={look === 'ink' ? COLORS.GOLD : COLORS.GOLD_DEEP} stroke={2.2} />
      <span>{text.slice(0, n)}<span style={{ display: 'inline-block', width: size * 0.09, height: size * 1.05, marginLeft: 4, verticalAlign: 'text-bottom', background: look === 'ink' ? COLORS.GOLD : COLORS.INK, opacity: caret ? 1 : 0 }} /></span>
    </div>
  );
};

export const GridCard: React.FC<{ it: StageItem; lt: number; look: string }> = ({ it, lt, look }) => {
  const L = looks()[look];
  const icons = it.icons || [];
  const cols = it.cols || 3;
  const litK = it.lit != null ? settle(lt - (it.litAt ?? 0.7), 18) : 0;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, 150px)`, gap: 18 }}>
      {icons.map((name, i) => {
        const k = settle(lt - 0.08 - i * 0.07, 18);
        const lit = i === it.lit ? litK : 0;
        return (
          <div key={i} style={{ width: 150, height: 150, borderRadius: L.radius - 4, background: L.tile, position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: clamp01(k * 1.8), scale: String((0.8 + 0.2 * k) * (1 + 0.14 * lit)), zIndex: i === it.lit ? 2 : 1, boxShadow: lit > 0.02 ? `0 ${16 * lit}px ${34 * lit}px rgba(0,0,0,${0.35 * lit})` : 'none' }}>
            <div style={{ position: 'absolute', inset: 0, borderRadius: L.radius - 4, background: L.tileGold, opacity: lit }} />
            <div style={{ position: 'relative' }}><Icon name={name} size={86} p={clamp01((lt - 0.12 - i * 0.07) / 0.6)} color={lit > 0.5 ? L.iconOnGold : L.icon} stroke={1.9} /></div>
          </div>
        );
      })}
    </div>
  );
};

/** The panel behind a split or full screen beat, per style. */
export const Panel: React.FC<{ look: string; h: number; t: number; w?: number }> = ({ look, h, t, w = W }) => {
  const L = looks()[look];
  if (look === 'ink') {
    // the brand site's dark mode: a slow amber glow drifting over the charcoal
    const ax = 30 + Math.sin(t * 0.35) * 18, ay = 28 + Math.cos(t * 0.27) * 10, bx = 72 + Math.cos(t * 0.31) * 16, by = 70 + Math.sin(t * 0.22) * 12;
    return <div style={{ position: 'absolute', left: 0, top: 0, width: w, height: h, background: `radial-gradient(60% 40% at ${ax}% ${ay}%, ${alpha(COLORS.GOLD, 0.3)}, transparent 70%), radial-gradient(55% 38% at ${bx}% ${by}%, ${alpha(COLORS.GOLD2, 0.16)}, transparent 70%), ${L.panel}` }}><div style={{ position: 'absolute', inset: 0, opacity: 0.09, backgroundImage: NOISE }} /></div>;
  }
  return (
    <div style={{ position: 'absolute', left: 0, top: 0, width: w, height: h, background: L.panel, boxShadow: look === 'split' ? '0 6px 16px rgba(0,0,0,.12)' : 'none', backgroundImage: look === 'paper' ? 'linear-gradient(rgba(21,21,21,.045) 2px, transparent 2px), linear-gradient(90deg, rgba(21,21,21,.045) 2px, transparent 2px)' : 'none', backgroundSize: '108px 108px' }}>
      <div style={{ position: 'absolute', inset: 0, opacity: 0.05, backgroundImage: NOISE, mixBlendMode: 'multiply' }} />
    </div>
  );
};

/** layer 'back': the panel and the cards (between the room and the speaker, so he overlaps them). */
export const Stage: React.FC<{ plan: EditPlan; layer: 'back' | 'front' }> = ({ plan, layer }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const st = stageAt(plan, t);
  const beat = st.beat;
  if (!beat || layer === 'front') return null;
  // the set style can wear any card family (set: cream Fraunces, ink: dark Anton, split: white Geist)
  const look = st.style === 'set' ? (plan.stage!.cards || 'set') : st.style;
  const a = stageGeom(beat.layout);
  const beatT = t - beat.t0;
  const big = beat.layout === 'out' || beat.layout === 'split';
  const side = beat.layout === 'left' || beat.layout === 'right';
  // center and punch: a title spans the top; an icon alone sits up in the corner, clear of his head
  const corner = (beat.layout === 'center' || beat.layout === 'punch') && !beat.items.some((x) => x.kind === 'title' || x.kind === 'type');
  return (
    <>
      {beat.layout === 'out' ? <Panel look={look} h={H} t={t} /> : beat.layout === 'split' ? <Panel look={look} h={900} t={t} /> : null}
      {beat.items.length ? (
        <div style={{ position: 'absolute', left: a.x, top: a.y, width: a.w, height: a.h, display: 'flex', flexDirection: 'column', alignItems: side ? (beat.layout === 'left' ? 'flex-end' : 'flex-start') : corner ? 'flex-start' : 'center', justifyContent: corner ? 'flex-start' : 'center', gap: 40 }}>
          {beat.items.map((it, i) => {
            const lt = beatT - (it.at || 0);
            if (it.kind === 'title') return <Card key={it.id} look={look} lt={lt} t={t} seed={i} bare={big} pad="36px 50px 42px"><Title plan={plan} it={it} t={t} look={look} /></Card>;
            if (it.kind === 'icon') return <Card key={it.id} look={look} lt={lt} t={t} seed={i + 1} pad="30px 32px 26px"><IconCard it={it} lt={lt} look={look} big={big} small={corner} /></Card>;
            if (it.kind === 'type') return <Card key={it.id} look={look} lt={lt} t={t} seed={i + 2} pad="30px 40px"><TypeCard it={it} lt={lt} look={look} size={big ? 64 : 54} /></Card>;
            if (it.kind === 'grid') return <Card key={it.id} look={look} lt={lt} t={t} seed={i + 3} pad="28px"><GridCard it={it} lt={lt} look={look} /></Card>;
            return null;
          })}
        </div>
      ) : null}
    </>
  );
};
