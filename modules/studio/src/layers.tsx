import React, { useMemo, useEffect, useRef, useState } from 'react';
import { Video, Audio } from '@remotion/media';
import { staticFile, useCurrentFrame, useVideoConfig, OffthreadVideo, Img, interpolate, Easing, continueRender, delayRender, Sequence, spring } from 'remotion';
import { type EditPlan, type Layout, type Cue, type StageItem, ensureFonts } from './shared';
import { CARD_INSET, H, W, insetFor, punchAt, behindSpans, CARD_TITLE_SCALE_DEFAULT, groupAt, groupWords, stageAt, hookParts, hookSaidEnd, chooseLineBreaks, SAFE_BOTTOM, boardAt, cardBoundsFor, clearBoxes, faceAt, formatFigure, hairTop, headFollow, headroom, parseFigure, renderableCues, roomRectAt, runTiming, slotFor, tipAt, camRel, textRectFor, stageSounds, settle, stageGeom } from './plan-core';
import { COLORS, NOISE, alpha, FONTS, mix } from './theme';
import { prepareWithSegments } from '@chenglou/pretext';
import { ICONS } from './youtube/kit/icons';

export const Base: React.FC<{ plan: EditPlan; layout: Layout }> = ({ plan, layout }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (!plan.base) return null;
  const src = staticFile(plan.base);
  const z = punchAt((plan as any).style?.punches, frame / fps);
  const punch = z !== 1 ? { scale: String(z), transformOrigin: '50% 36%' } : {};

  if (plan.look === 'bars') {
    const i = insetFor(plan)!;
    return (
      <div style={{ position: 'absolute', left: i.x, top: i.y, width: i.w, height: i.h, overflow: 'hidden' }}>
        <Video name="Footage" src={src} objectFit="cover" style={{ width: i.w, height: i.h, ...punch }} />
      </div>
    );
  }

  if (plan.look === 'coaching') {
    return (
      <>
        <Video name="Room (blurred)" src={src} volume={0} objectFit="cover" style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, filter: 'blur(42px) brightness(0.45) saturate(0.9)', scale: '1.18' }} />
        <Video name="Footage" src={src} objectFit="cover" style={{ position: 'absolute', left: 0, top: 0, width: W, height: layout.videoH }} />
      </>
    );
  }

  if (plan.look === 'card') {
    return (
      <>
        <Video name="Mat (blurred)" src={src} volume={0} objectFit="cover" style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, filter: 'blur(28px) brightness(0.9) saturate(0.92)', scale: '1.1' }} />
        <div style={{ position: 'absolute', left: CARD_INSET.x, top: CARD_INSET.y, width: CARD_INSET.w, height: CARD_INSET.h, borderRadius: CARD_INSET.r, overflow: 'hidden', background: COLORS.CARD }}>
          <Video name="Footage" src={src} objectFit="cover" style={{ width: CARD_INSET.w, height: CARD_INSET.h, ...punch }} />
        </div>
      </>
    );
  }

  return <Video name="Footage" src={src} objectFit="cover" style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, ...punch }} />;
};

export const Scrim: React.FC<{ plan: EditPlan; layout: Layout }> = ({ plan, layout }) => {
  if (plan.look === 'card') return null;
  if (plan.look === 'bars' || layout.featherY == null) return null;
  const ink = (a: number) => alpha(COLORS.INK, a);
  const fy = layout.featherY;
  if (plan.look === 'coaching') {
    return (
      <>
        <div style={{ position: 'absolute', left: 0, top: fy, width: W, height: layout.featherH, background: `linear-gradient(180deg, ${ink(0)} 0%, ${ink(0.18)} 30%, ${ink(0.52)} 60%, ${ink(0.78)} 85%, ${ink(0.84)} 100%)` }} />
        <div style={{ position: 'absolute', left: 0, top: layout.panelY ?? layout.videoH, width: W, height: H - (layout.panelY ?? layout.videoH), background: `linear-gradient(180deg, ${ink(0.84)} 0%, ${ink(0.7)} 100%)` }} />
        <div style={{ position: 'absolute', left: 0, top: fy, width: W, height: H - fy, opacity: 0.04, backgroundImage: NOISE, WebkitMaskImage: `linear-gradient(180deg, transparent 0, #000 ${layout.featherH}px, #000 100%)` }} />
      </>
    );
  }
  return (
    <>
      <div style={{ position: 'absolute', left: 0, top: fy, width: W, height: layout.featherH, background: `linear-gradient(180deg, ${ink(0)} 0%, ${ink(0.22)} 40%, ${ink(0.45)} 75%, ${ink(0.55)} 100%)` }} />
      <div style={{ position: 'absolute', left: 0, top: fy, width: W, height: H - fy, opacity: 0.04, backgroundImage: NOISE, WebkitMaskImage: `linear-gradient(180deg, transparent 0, #000 ${layout.featherH}px, #000 100%)` }} />
    </>
  );
};

export const Cutout: React.FC<{ plan: EditPlan }> = ({ plan }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  if (!plan.matte) return null;
  const on = behindSpans(plan).some(([a, b]) => t >= a - 0.1 && t <= b + 0.1);
  if (!on) return null;
  const inset = insetFor(plan);
  if (inset) {
    return (
      <div style={{ position: 'absolute', left: inset.x, top: inset.y, width: inset.w, height: inset.h, borderRadius: inset.r, overflow: 'hidden' }}>
        <OffthreadVideo src={staticFile(plan.matte)} transparent muted style={{ width: inset.w, height: inset.h, objectFit: 'cover' }} />
      </div>
    );
  }
  return <OffthreadVideo src={staticFile(plan.matte)} transparent muted style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, objectFit: 'cover' }} />;
};

export const CardFrame: React.FC<{ plan: EditPlan }> = ({ plan }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const card = plan.card!;
  const OUT = 0.6;
  const p = interpolate(t, [card.lifeS - OUT, card.lifeS], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const { x, y, w, h, r, border } = CARD_INSET;
  const k = (plan as { style?: { titleScale?: number } }).style?.titleScale ?? CARD_TITLE_SCALE_DEFAULT;
  return (
    <>
      {t < card.lifeS ? (
        <div style={{ position: 'absolute', left: x, top: y, width: w, height: h, borderRadius: r, overflow: 'hidden', opacity: 1 - p, translate: `0px ${120 * p}px` }}>
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 540, background: `linear-gradient(to top, ${alpha(COLORS.YT_INK, 0.92)} 16%, ${alpha(COLORS.YT_INK, 0)})` }} />
          <div style={{ position: 'absolute', left: 44, right: 44, bottom: 70, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 18 }}>
            {card.label ? <div style={{ fontFamily: FONTS.ui, fontWeight: 700, fontSize: Math.round(32 * Math.min(k, 1.15)), letterSpacing: 5, textTransform: 'uppercase', color: COLORS.GOLD }}>{card.label}</div> : null}
            <div style={{ fontFamily: FONTS.hook, fontWeight: 600, fontSize: Math.round(70 * k), lineHeight: 1.08, color: COLORS.WHITE, textShadow: '0 2px 14px rgba(0,0,0,.5)' }}>{String(card.topic || '').split('*').map((part, i) => (i % 2 ? <span key={i} style={{ color: COLORS.GOLD }}>{part}</span> : part))}</div>
            {card.handle ? <div style={{ fontFamily: FONTS.ui, fontWeight: 600, fontSize: 28, color: mix(COLORS.GOLD, '#000000', 0.85), background: COLORS.GOLD, padding: '10px 22px', borderRadius: 999 }}>{card.handle}</div> : null}
          </div>
        </div>
      ) : null}
      {card.logo ? <Img src={staticFile(card.logo)} style={{ position: 'absolute', left: x + 22, top: y + 22, width: 132, height: 'auto', filter: 'drop-shadow(0 2px 6px rgba(0,0,0,.55))' }} /> : null}
      <div style={{ position: 'absolute', left: x, top: y, width: w, height: h, boxSizing: 'border-box', border: `${border}px solid ${COLORS.GOLD}`, borderRadius: r, boxShadow: '0 10px 34px rgba(0,0,0,.34)', pointerEvents: 'none' }} />
    </>
  );
};

export const Captions: React.FC<{ plan: EditPlan; layout: Layout }> = ({ plan, layout }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const groups = useMemo(() => groupWords(plan.words, plan.captions.perGroup), [plan.words, plan.captions.perGroup]);
  const g = groupAt(groups, t);
  if (!g) return null;
  const pop = interpolate(t, [g.start - 0.05, g.start + 0.17], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.back(1.3)) });
  const fade = interpolate(t, [g.start - 0.05, g.start + 0.1], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const atSeam = (plan.captions.seamSpans || []).some(([s, e]) => t >= s && t < e);
  const st = plan.look === 'stage' ? stageAt(plan, t) : null;
  const top = st ? st.capCy - layout.capH / 2 : atSeam ? 880 - layout.capH / 2 : layout.capTop;
  if (st && st.onPaper) {
    return (
      <div style={{ position: 'absolute', left: layout.capPad, width: W - 2 * layout.capPad, top, height: layout.capH, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'baseline', gap: '6px 6px', fontFamily: FONTS.caption, fontWeight: 900, fontSize: layout.capSize, lineHeight: 1.22, textTransform: 'uppercase', opacity: fade, scale: String(0.94 + 0.06 * pop) }}>
          {g.words.map((w, i) => {
            const on = t >= w.start - 0.03 && t <= w.end + 0.03;
            return <span key={i} style={{ display: 'inline-block', color: COLORS.INK, background: on ? COLORS.GOLD : 'transparent', padding: '0 14px' }}>{w.word.trim().replace(/[<>&]/g, '')}</span>;
          })}
        </div>
      </div>
    );
  }
  const chars = g.words.reduce((n, w) => n + w.word.trim().length, 0) + (g.words.length - 1);
  const fit = st ? Math.min(layout.capSize, Math.floor((W - 2 * layout.capPad) / Math.max(1, chars * 0.84))) : layout.capSize;
  return (
    <div style={{ position: 'absolute', left: layout.capPad, width: W - 2 * layout.capPad, top, height: layout.capH, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{
        display: 'flex', flexWrap: st ? 'nowrap' : 'wrap', justifyContent: 'center', alignItems: 'baseline', gap: '6px 28px',
        fontFamily: (layout as any).capFamily || FONTS.caption, fontWeight: layout.capWeight, fontSize: fit, lineHeight: 1.22, textAlign: 'center', textTransform: layout.capTransform,
        opacity: fade, scale: String(0.9 + 0.1 * pop),
      }}>
        {g.words.map((w, i) => {
          const on = t >= w.start - 0.03 && t <= w.end + 0.03;
          return (
            <span key={i} style={{
              display: 'inline-block', color: on ? COLORS.GOLD2 : COLORS.WHITE, scale: on ? '1.05' : '1',
              WebkitTextStroke: '8px rgba(0,0,0,.85)', paintOrder: 'stroke fill', textShadow: '0 4px 18px rgba(0,0,0,.85)',
            }}>{w.word.trim().replace(/[<>&]/g, '')}</span>
          );
        })}
      </div>
    </div>
  );
};

type Fit = { size: number; bandTop: number; bandH: number; breaks: number[] | null };

type Token = { pieces: { text: string; gold: boolean }[] };
function tokensOf(parts: ReturnType<typeof hookParts>): Token[] {
  const out: Token[] = [];
  parts.forEach((p, i) => p.words.forEach((w, j) => {
    if (j === 0 && i > 0 && /^[.,!?;:]/.test(w) && out.length) out[out.length - 1].pieces.push({ text: w, gold: p.gold });
    else out.push({ pieces: [{ text: w, gold: p.gold }] });
  }));
  return out;
}
const pxOf = (v: unknown, size: number) => {
  if (typeof v === 'number') return v;
  const m = String(v ?? '').match(/^(-?[\d.]+)(em|px)?$/);
  if (!m) return 0;
  return m[2] === 'em' ? parseFloat(m[1]) * size : parseFloat(m[1]);
};

export const Hook: React.FC<{ plan: EditPlan; layout: Layout }> = ({ plan, layout }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const zoneRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<Fit | null>(null);
  const [breaksNow, setBreaksNow] = useState<number[] | null>(null);
  const text = plan.hook.text;
  const parts = hookParts(text);
  const st = layout.hookStyle;
  const family = (st as any).family || (st.font === 'caption' ? FONTS.caption : FONTS.hook);

  useEffect(() => {
    if (!text.trim()) return;
    const handle = delayRender('fit the hook');
    let cancelled = false;
    ensureFonts().then(() => document.fonts.ready).then(() => {
      if (cancelled) return;
      const el = textRef.current, zone = zoneRef.current;
      if (!el || !zone) { continueRender(handle); return; }
      const tokens = tokensOf(parts);
      const upper = st.transform === 'uppercase';
      const boxPad = box ? 0.64 : 0;
      const zoneW = zone.offsetWidth || (W - 2 * layout.hookPad);
      const lh = box ? 1.5 : Number(st.lineHeight) || 1.1;
      let goldWhole = true;
      const plan_ = (size: number): number[] | null => {
        try {
          const font = (gold: boolean) => `${gold && st.goldItalic ? 'italic ' : ''}${gold && st.goldItalic ? 700 : st.weight} ${size}px ${family}`;
          const ls = pxOf(st.letterSpacing, size);
          const widthOf = (text: string, gold: boolean) => {
            const pr = prepareWithSegments(upper ? text.toUpperCase() : text, font(gold), ls ? { letterSpacing: ls } : undefined);
            let w = 0; for (let k = 0; k < pr.widths.length; k++) w += pr.widths[k]; return w;
          };
          const sp = prepareWithSegments('x x', font(false), ls ? { letterSpacing: ls } : undefined);
          const space = sp.kinds.map((k, i) => (k === 'space' ? sp.widths[i] : 0)).reduce((a, b) => a + b, 0) || size * 0.25;
          const words = tokens.map((t) => ({ w: t.pieces.reduce((a, p) => a + widthOf(p.text, p.gold), 0) + boxPad * size, gold: t.pieces.some((p) => p.gold) }));
          const maxW = zoneW * 0.97;
          if (goldWhole) {
            const gi = words.map((x, i) => (x.gold ? i : -1)).filter((i) => i >= 0);
            if (gi.length) { let gw = 0; for (let i = gi[0]; i <= gi[gi.length - 1]; i++) gw += words[i].w + (i > gi[0] ? space : 0); if (gw > maxW) return null; }
          }
          return chooseLineBreaks(words, space, maxW, { texts: tokens.map((t) => t.pieces.map((p) => p.text).join('')) });
        } catch { return null; }
      };
      const search = () => {
        let lo = layout.hookMin, hi = layout.hookMax, b = -1, bb: number[] | null = null;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const br = plan_(mid);
          const ok = br ? br.length * lh * mid <= layout.hookH : (!goldWhole && (el.style.fontSize = mid + 'px', el.scrollHeight <= layout.hookH));
          if (ok) { b = mid; bb = br; lo = mid + 1; } else hi = mid - 1;
        }
        return { b, bb };
      };
      let { b: best, bb: bestBreaks } = search();
      if (best < 0) { goldWhole = false; ({ b: best, bb: bestBreaks } = search()); }
      if (best < 0) best = layout.hookMin;
      setBreaksNow(bestBreaks);
      el.style.fontSize = best + 'px';
      const r = el.getBoundingClientRect(), z = zone.getBoundingClientRect();
      const scale = z.width / zone.offsetWidth || 1;
      const top = (r.top - z.top) / scale + layout.hookTop;
      setFit({ size: best, bandTop: top - 120, bandH: r.height / scale + 240, breaks: bestBreaks });
      continueRender(handle);
    }).catch(() => continueRender(handle));
    return () => { cancelled = true; };
  }, [text, family, st.weight, st.letterSpacing, st.lineHeight, st.transform, layout.hookBg, layout.hookMin, layout.hookMax, layout.hookH, layout.hookTop]);

  if (!text.trim()) return null;
  const said = plan.hook.fadeWhenSaid === false ? null : hookSaidEnd(text, plan.words);
  const hold = said != null && plan.hook.holdS > 0 ? Math.min(plan.hook.holdS, said + 0.5) : plan.hook.holdS;
  const op = hold > 0 ? (t <= hold ? 1 : Math.max(0, 1 - (t - hold) / Math.max(0.05, plan.hook.fadeS))) : 1;
  if (op <= 0) return null;
  const grow = st.grow ? 1 + 0.015 * Math.min(1, t / Math.max(1, plan.duration)) : 1;
  const center = layout.hookAlign === 'center';
  const shadow = !st.shadow ? 'none' : layout.hookBg === 'none' ? '0 2px 6px rgba(0,0,0,.7), 0 0 36px rgba(0,0,0,.6)' : '0 2px 24px rgba(0,0,0,.5)';
  const color = st.color === 'white' ? COLORS.WHITE : COLORS.CREAM;
  const bg = String(layout.hookBg || '');
  const BOX: Record<string, { fill: string; text: string; aha: string }> = {
    'box-white': { fill: '#FFFFFF', text: '#111111', aha: '#111111' },
    'box-black': { fill: 'rgba(0,0,0,.9)', text: '#FFFFFF', aha: COLORS.GOLD },
    'box-gold': { fill: COLORS.GOLD, text: '#15130D', aha: '#15130D' },
    'box-paper': { fill: COLORS.PAPER, text: COLORS.INK, aha: COLORS.GOLD },
  };
  const box = BOX[bg] || null;

  return (
    <>
      {layout.hookBg === 'gradient' && fit ? (
        <div style={{ position: 'absolute', left: 0, width: W, top: fit.bandTop, height: fit.bandH, opacity: op, background: `linear-gradient(180deg, ${alpha(COLORS.INK, 0)} 0%, ${alpha(COLORS.INK, 0.82)} 22%, ${alpha(COLORS.INK, 0.82)} 78%, ${alpha(COLORS.INK, 0)} 100%)` }} />
      ) : null}
      <div ref={zoneRef} style={{
        position: 'absolute', left: layout.hookPad, right: layout.hookPad, top: layout.hookTop, height: layout.hookH,
        display: 'flex', flexDirection: 'column', justifyContent: layout.hookJustify, alignItems: center ? 'center' : 'flex-start',
        opacity: op, scale: String(grow),
      }}>
        <div ref={textRef} style={{
          fontFamily: family, fontWeight: st.weight, color: box ? box.text : color, lineHeight: box ? 1.5 : st.lineHeight, letterSpacing: st.letterSpacing, textTransform: st.transform,
          textAlign: center ? 'center' : 'left', textShadow: box ? 'none' : shadow, width: '100%', fontSize: fit ? fit.size : layout.hookMin,
          visibility: fit ? 'visible' : 'hidden',
        }}>
          <span style={box ? { background: box.fill, padding: '0.1em 0.32em', borderRadius: '0.22em', boxDecorationBreak: 'clone', WebkitBoxDecorationBreak: 'clone' } as React.CSSProperties : undefined}>
          {(() => {
            const toks = tokensOf(parts);
            const brk = (fit?.breaks ?? breaksNow);
            const ends = new Set<number>(); if (brk) { let c = 0; for (const n of brk.slice(0, -1)) { c += n; ends.add(c - 1); } }
            const goldStyle: React.CSSProperties = { display: 'inline-block', color: box ? box.aha : COLORS.GOLD, fontStyle: st.goldItalic ? 'italic' : 'normal', fontWeight: st.goldItalic ? 700 : st.weight };
            return toks.map((t, k) => (
              <React.Fragment key={k}>
                {k > 0 && !ends.has(k - 1) ? ' ' : ''}
                {t.pieces.map((p, q) => <span key={q} style={p.gold ? goldStyle : { display: 'inline-block' }}>{p.text}</span>)}
                {ends.has(k) ? <br /> : null}
              </React.Fragment>
            ));
          })()}
          </span>
        </div>
      </div>
    </>
  );
};

const SIZES: Record<string, { w: number; h: number }> = {
  web: { w: 600, h: 440 },
  image: { w: 520, h: 520 },
  'web-behind': { w: 780, h: 580 },
  'image-behind': { w: 680, h: 680 },
  'web-above': { w: 880, h: 210 },
  'web-above-small': { w: 760, h: 150 },
  'image-above': { w: 760, h: 280 },
  number: { w: 560, h: 260 },
  quote: { w: 640, h: 360 },
  logo: { w: 420, h: 110 },
  name: { w: 620, h: 150 },
};

function proofSize(cue: Cue): { w: number; h: number } {
  const pw = cue.w || 940, ph = cue.h || 260;
  if (cue.proof === 'logo') return { w: 420, h: Math.round(420 * (ph && pw ? ph / pw : 0.5)) || 210 };
  if (cue.proof === 'cutout') { const cw = cue.place ? cue.place.w : 620; return { w: cw, h: Math.round(cw * (ph && pw ? ph / pw : 1)) || cw }; }
  const w = cue.place ? (cue.place.memberW && cue.place.memberW[cue.id]) || cue.place.w : 940;
  const label = cue.proof === 'headline' && !cue.hasMasthead ? (cue.mast ? 84 : (cue.sub ? 54 : 0)) : 0;
  const h = Math.min(620, Math.round(w * ph / pw) + label);
  return { w, h: cue.place ? Math.min(cue.place.h, h) : h };
}

export function placedPos(cue: Cue, plan: EditPlan, t: number): { cx: number; cy: number; s: number } {
  const p = cue.place!;
  if (p.mode === 'room') {
    const r = roomRectAt(p, plan.track, t, p.anchorT);
    return { cx: r.x + r.w / 2, cy: r.y + r.h / 2, s: r.w / p.w };
  }
  let x = p.x, y = p.y;
  if (p.off) { const c = headFollow(plan.track, t, cue.t0); if (c) { x = c[0] + p.off[0]; y = Math.min(c[1] + p.off[1], c[1] - c[2] / 2 - 10 - p.h); } }
  const b = cardBoundsFor(plan);
  x = Math.max(16, Math.min(W - p.w - 16, x));
  y = Math.max(b.y, Math.min(b.y + b.h - p.h, y));
  return { cx: x + p.w / 2, cy: y + p.h / 2, s: 1 };
}

function position(cue: Cue, plan: EditPlan, t: number, size: { w: number; h: number }) {
  const face = faceAt(plan.track, t);
  const f0 = faceAt(plan.track, cue.t0);
  const dead = (d: number) => Math.sign(d) * Math.max(0, Math.abs(d) - 60);
  const drift = face && f0 ? { dx: dead((face[0] + face[2] / 2) - (f0[0] + f0[2] / 2)), dy: dead((face[1] + face[3] / 2) - (f0[1] + f0[3] / 2)) } : { dx: 0, dy: 0 };
  if (cue.anchor === 'track') {
    let hit = tipAt(plan.track, t, cue.t0);
    if (hit && face && hit.tip[0] > face[0] - face[2] * 0.5 && hit.tip[0] < face[0] + face[2] * 1.5 && hit.tip[1] > face[1] - face[3] * 0.4 && hit.tip[1] < face[1] + face[3] * 1.9) hit = null;
    if (hit) {
      const [tx, ty] = hit.tip;
      const faceCx = face ? face[0] + face[2] / 2 : W / 2;
      const toLeft = tx < faceCx;
      const cx = toLeft ? tx - 40 - size.w / 2 : tx + 40 + size.w / 2;
      const cy = ty - size.h * 0.35;
      return { cx: Math.max(size.w / 2 + 24, Math.min(W - size.w / 2 - 24, cx)), cy: Math.max(size.h / 2 + 120, Math.min(SAFE_BOTTOM - 420 - size.h / 2, cy)), side: toLeft ? 'left' : 'right' };
    }
    const s = slotFor(face && face[0] + face[2] / 2 > W / 2 ? 'left' : 'right', size.w, size.h, face);
    return { cx: s.cx, cy: s.cy, side: s.slot };
  }
  const boardNow = boardAt(plan.track, t);
  const boxes: [number, number, number, number][] = [...(plan.avoid || []), ...(boardNow ? [boardNow] : []), ...(plan.look === 'card' ? [[44, 78, 180, 130] as [number, number, number, number]] : [])];
  if (cue.anchor === 'above' && (f0 || face)) {
    const fb = (f0 || face)!;
    const fcx = fb[0] + fb[2] / 2;
    const topSafe = cardBoundsFor(plan).y;
    const hair = hairTop(fb);
    const bottom = cue.placement === 'behind' ? Math.min(hair + 40, Math.max(hair + 10, topSafe + size.h)) : hair - 30;
    let cy = Math.max(topSafe + size.h / 2, bottom - size.h / 2);
    const aside = cue.placement === 'behind' ? (fcx < W / 2 ? 1 : -1) * size.w * 0.28 : 0;
    let cx = Math.max(size.w / 2 + 16, Math.min(W - size.w / 2 - 16, fcx + aside + drift.dx * 0.8));
    const c = clearBoxes(cx, cy, size.w, size.h, boxes);
    cx = Math.max(size.w / 2 + 16, Math.min(W - size.w / 2 - 16, c.cx)); cy = Math.max(topSafe + size.h / 2, c.cy);
    return { cx, cy, side: 'top' };
  }
  if (cue.placement === 'behind' && (f0 || face)) {
    const fb = (f0 || face)!;
    const fcx = fb[0] + fb[2] / 2, fcy = fb[1] + fb[3] / 2;
    const toLeft = cue.anchor === 'left' || (cue.anchor !== 'right' && fcx > W / 2);
    const cx = toLeft ? fcx - fb[2] * 0.35 - size.w * 0.5 : fcx + fb[2] * 0.35 + size.w * 0.5;
    const cy = fcy - fb[3] * 0.15;
    const c = clearBoxes(cx + drift.dx * 0.8, cy + drift.dy * 0.8, size.w, size.h, boxes);
    return { cx: Math.max(size.w / 2 - size.w * 0.25, Math.min(W - size.w / 2 + size.w * 0.25, c.cx)), cy: Math.max(size.h / 2 + 90, Math.min(SAFE_BOTTOM - 380 - size.h / 2, c.cy)), side: toLeft ? 'left' : 'right' };
  }
  const s = slotFor(cue.anchor, size.w, size.h, f0 || face);
  const c = clearBoxes(s.cx + drift.dx * 0.8, s.cy + drift.dy * 0.8, size.w, size.h, boxes);
  return { cx: Math.max(size.w / 2 + 16, Math.min(W - size.w / 2 - 16, c.cx)), cy: Math.max(size.h / 2 + 100, Math.min(SAFE_BOTTOM - 380 - size.h / 2, c.cy)), side: s.slot };
}

function decide(cue: Cue, plan: EditPlan) {
  const fb0 = faceAt(plan.track, cue.t0);
  if (cue.kind === 'proof') {
    const size = proofSize(cue);
    const idx = cue.runIndex || 0;
    const fan: Array<'top' | 'left' | 'right'> = ['top', 'left', 'right'];
    const anchor = fb0 && headroom(fb0, plan) + 40 >= 150 ? 'above' : (fb0 && fb0[0] + fb0[2] / 2 > W / 2 ? 'left' : 'right');
    void fan; void idx;
    const behindOk = cue.placement === 'behind' && cue.proof !== 'logo';
    const placement: 'behind' | 'front' = behindOk ? 'behind' : 'front';
    return { effCue: { ...cue, placement, anchor } as Cue, size, canAbove: anchor === 'above', placement };
  }
  const picture = cue.kind === 'web' || cue.kind === 'image';
  const tuck = cue.placement === 'behind' ? 40 : -30;
  const hr = fb0 ? headroom(fb0, plan) : 0;
  const fullStrip = picture && SIZES[`${cue.kind}-above`] && fb0 && hr + tuck >= SIZES[`${cue.kind}-above`].h && fb0[2] <= SIZES[`${cue.kind}-above`].w - 400;
  const smallStrip = !fullStrip && cue.kind === 'web' && fb0 && hr >= SIZES['web-above-small'].h + 10;
  const canAbove = (fullStrip || smallStrip) && !cue.anchor.startsWith('track');
  const aboveSize = fullStrip ? SIZES[`${cue.kind}-above`] : SIZES['web-above-small'];
  const behindSize = SIZES[`${cue.kind}-behind`] || SIZES[cue.kind];
  const room = fb0 ? Math.max(fb0[0] + fb0[2] * 0.15, W - (fb0[0] + fb0[2]) + fb0[2] * 0.15) : W;
  const placement: 'behind' | 'front' = cue.placement === 'behind' && ((canAbove && fullStrip) || (!canAbove && room >= behindSize.w * 0.5)) ? 'behind' : 'front';
  const effCue: Cue = { ...cue, placement, anchor: canAbove ? 'above' : cue.anchor };
  const size = canAbove ? aboveSize : (SIZES[placement === 'behind' ? `${cue.kind}-behind` : cue.kind] || SIZES[cue.kind]);
  return { effCue, size, canAbove, placement };
}

const PAGE_PROOF = new Set(['headline', 'github', 'homepage']);

const CalloutCard: React.FC<{ cue: Cue; plan: EditPlan }> = ({ cue, plan }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const placed = Boolean(cue.place);
  const timing = runTiming(cue);
  if (t < cue.t0 || t > cue.t1 + (placed ? 0.1 : 0)) return null;
  if (t < timing.enter || t > timing.exit + (placed ? 0.1 : 0)) return null;
  const { effCue, size: size0, canAbove } = decide(cue, plan);
  let size = size0;
  const fbA = faceAt(plan.track, cue.t0);
  if (!placed && effCue.anchor === 'above' && fbA && cue.kind === 'proof') {
    const room = headroom(fbA, plan) + (effCue.placement === 'behind' ? 40 : -30);
    if (size.h > room) { const w = Math.max(700, Math.floor(size.w * room / size.h)); size = { w, h: Math.round(size.h * w / size0.w) }; }
  }
  const pos = placed ? { ...placedPos(cue, plan, t), side: 'top' } : { ...position(effCue, plan, t, size), s: 1 };
  if (placed && cue.place!.mode === 'head') pos.cy = pos.cy + (cue.place!.h - size.h) / 2;
  const inFrame = Math.round(timing.enter * fps), outFrame = Math.round((timing.exit - 0.34) * fps);
  const sfxGain = (plan as any).style?.sfxGain ?? 0.5;
  const lastOfRun = timing.outSwish && !renderableCues(plan).some((o) => o.id !== cue.id && o.run !== cue.run && o.t0 >= timing.exit - 0.5 && o.t0 <= timing.exit + 1.0);
  if ((plan.captions.seamSpans || []).some(([a, b]) => t >= a && t < b)) pos.cy = Math.min(pos.cy, 940 - 30 - size.h / 2);
  let dx: number, dy: number, opacity: number, scale: number, tilt: number;
  if (placed) {
    const enter = spring({ frame: frame - Math.round(timing.enter * fps), fps, config: { damping: 16, stiffness: 140, mass: 0.7 } });
    const exitT = Math.max(timing.enter + 0.3, timing.exit - 0.3);
    const exit = interpolate(t, [exitT, timing.exit], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.cubic) });
    const age = Math.max(0, t - timing.enter);
    dx = 0;
    dy = (1 - enter) * 24 - exit * 16 + 2 * Math.sin((2 * Math.PI * age) / 2.4);
    opacity = Math.min(1, enter * 1.3) * (1 - exit);
    scale = pos.s * (0.94 + 0.06 * enter) * (1 + 0.01 * Math.sin((2 * Math.PI * age) / 3.1)) * (1 - 0.04 * exit);
    tilt = cue.kind === 'web' || cue.kind === 'image' || (cue.kind === 'proof' && PAGE_PROOF.has(cue.proof || '')) ? -1.5 : 0;
  } else {
    const enter = spring({ frame: frame - Math.round(timing.enter * fps), fps, config: { damping: 14, stiffness: 120, mass: 0.8 } });
    const exitT = Math.max(timing.enter + 0.4, timing.exit - 0.35);
    const exit = interpolate(t, [exitT, timing.exit], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.in(Easing.quad) });
    const life = interpolate(t, [timing.enter, timing.exit], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
    const dir = pos.side === 'right' ? 1 : pos.side === 'top' ? 0 : -1;
    dx = dir * (1 - enter) * (size.w + 200) + dir * exit * 90;
    dy = (pos.side === 'top' ? (1 - enter) * -(size.h + 200) : 0) - 10 * life;
    opacity = Math.min(1, enter * 1.4) * (1 - exit);
    scale = (0.92 + 0.08 * enter) * (1 + 0.02 * life) * (1 - 0.04 * exit);
    tilt = cue.kind === 'web' || cue.kind === 'image' || (cue.kind === 'proof' && cue.proof !== 'logo' && cue.proof !== 'cutout') ? (pos.side === 'right' ? 2.5 : pos.side === 'left' ? -2.5 : -1) : 0;
  }
  return (
    <div style={{
      position: 'absolute', left: pos.cx - size.w / 2, top: pos.cy - size.h / 2, width: size.w, height: size.h,
      translate: `${dx}px ${dy}px`, scale: String(scale), rotate: `${tilt}deg`, opacity,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>
      {plan.sfx !== false && cue.kind !== 'name' ? (
        <>
          <Sequence from={inFrame} durationInFrames={Math.round(0.4 * fps)} layout="none"><Audio src={staticFile('sfx/swish-in.wav')} volume={0.6 * sfxGain} /></Sequence>
          {lastOfRun ? <Sequence from={outFrame} durationInFrames={Math.round(0.4 * fps)} layout="none"><Audio src={staticFile('sfx/swish-out.wav')} volume={0.55 * sfxGain} /></Sequence> : null}
        </>
      ) : null}
      {cue.kind === 'proof' ? <ProofCard cue={cue} size={size} /> : null}
      {cue.kind === 'web' && canAbove ? <HeadlineStrip cue={cue} size={size} /> : null}
      {cue.kind === 'web' && !canAbove ? <WebCard cue={cue} size={size} /> : null}
      {cue.kind === 'image' ? <ImageCard cue={cue} size={size} /> : null}
      {cue.kind === 'number' ? <NumberCard cue={cue} size={size} t={t} /> : null}
      {cue.kind === 'quote' ? <QuoteCard cue={cue} size={size} /> : null}
      {cue.kind === 'logo' ? <LogoPill cue={cue} size={size} /> : null}
      {cue.kind === 'name' ? <NameCard cue={cue} size={size} /> : null}
    </div>
  );
};

const ProofCard: React.FC<{ cue: Cue; size: { w: number; h: number } }> = ({ cue, size }) => {
  if (cue.proof === 'logo' || cue.proof === 'cutout') {
    return <Img src={staticFile(cue.src!)} style={{ width: size.w, height: 'auto', filter: 'drop-shadow(0 18px 30px rgba(0,0,0,.55))' }} />;
  }
  const band = cue.proof === 'headline' && !cue.hasMasthead ? (cue.mast ? 84 : (cue.sub ? 54 : 0)) : 0;
  return (
    <div style={{ width: size.w, height: size.h, borderRadius: 22, overflow: 'hidden', background: COLORS.CARD, border: '3px solid rgba(255,255,255,.2)', boxShadow: '0 30px 60px rgba(0,0,0,.55)', position: 'relative' }}>
      {band === 84 ? (
        <div style={{ height: 84, display: 'flex', alignItems: 'center', padding: '0 26px', background: '#fff', borderBottom: '1px solid rgba(0,0,0,.08)' }}>
          <Img src={staticFile(cue.mast!)} style={{ height: 56, maxWidth: size.w - 52, width: 'auto', objectFit: 'contain', objectPosition: 'left center' }} />
        </div>
      ) : null}
      {band === 54 ? <div style={{ height: 54, display: 'flex', alignItems: 'center', padding: '0 22px', background: COLORS.CARD, fontFamily: FONTS.ui, fontWeight: 700, fontSize: 24, letterSpacing: 4, textTransform: 'uppercase', color: COLORS.GOLD }}>{cue.sub}</div> : null}
      <Img src={staticFile(cue.src!)} style={{ width: '100%', height: size.h - band, objectFit: 'cover', objectPosition: 'top left', display: 'block', background: '#fff' }} />
    </div>
  );
};

const HeadlineStrip: React.FC<{ cue: Cue; size: { w: number; h: number } }> = ({ cue, size }) => (
  <div style={{ width: size.w, height: size.h, borderRadius: 24, overflow: 'hidden', background: COLORS.CARD, border: '3px solid rgba(255,255,255,.18)', boxShadow: '0 26px 54px rgba(0,0,0,.55)', display: 'flex', alignItems: 'stretch' }}>
    <Img src={staticFile(cue.src!)} style={{ width: size.h, height: size.h, objectFit: 'cover', flex: 'none' }} />
    <div style={{ flex: 1, padding: '22px 26px', display: 'flex', flexDirection: 'column', justifyContent: 'center', minWidth: 0 }}>
      {cue.sub ? <div style={{ fontFamily: FONTS.ui, fontWeight: 700, fontSize: size.h < 180 ? 18 : 22, letterSpacing: 4, textTransform: 'uppercase', color: COLORS.GOLD }}>{cue.sub}</div> : null}
      <div style={{ fontFamily: FONTS.hook, fontWeight: 600, fontSize: size.h < 180 ? 28 : (cue.text || '').length > 70 ? 30 : 36, lineHeight: 1.12, color: COLORS.CREAM, marginTop: size.h < 180 ? 4 : 8, display: '-webkit-box', WebkitLineClamp: size.h < 180 ? 2 : 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{cue.text}</div>
    </div>
  </div>
);

const WebCard: React.FC<{ cue: Cue; size: { w: number; h: number } }> = ({ cue, size }) => (
  <div style={{ width: size.w, height: size.h, borderRadius: 22, overflow: 'hidden', background: COLORS.CARD, border: '3px solid rgba(255,255,255,.18)', boxShadow: '0 30px 60px rgba(0,0,0,.55)', position: 'relative' }}>
    <Img src={staticFile(cue.src!)} style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top' }} />
    {cue.text || cue.sub ? (
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: '46px 22px 18px', background: 'linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,.82) 55%)' }}>
        {cue.sub ? <div style={{ fontFamily: FONTS.ui, fontWeight: 700, fontSize: 22, letterSpacing: 3, textTransform: 'uppercase', color: COLORS.GOLD }}>{cue.sub}</div> : null}
        {cue.text ? <div style={{ fontFamily: FONTS.hook, fontWeight: 600, fontSize: 30, lineHeight: 1.12, color: COLORS.CREAM, marginTop: 6 }}>{cue.text}</div> : null}
      </div>
    ) : null}
  </div>
);

const ImageCard: React.FC<{ cue: Cue; size: { w: number; h: number } }> = ({ cue, size }) => (
  <div style={{ width: size.w, height: size.h, borderRadius: 26, overflow: 'hidden', background: COLORS.CARD, border: '3px solid rgba(255,255,255,.18)', boxShadow: '0 30px 60px rgba(0,0,0,.55)', position: 'relative' }}>
    <Img src={staticFile(cue.src!)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
    {cue.text ? <div style={{ position: 'absolute', left: 18, bottom: 18, padding: '8px 18px', borderRadius: 999, background: alpha(COLORS.INK, 0.84), fontFamily: FONTS.ui, fontWeight: 700, fontSize: 26, color: COLORS.CREAM }}>{cue.text}</div> : null}
  </div>
);

const NumberCard: React.FC<{ cue: Cue; size: { w: number; h: number }; t: number }> = ({ cue, size, t }) => {
  const fig = parseFigure(cue.text || '');
  const p = interpolate(t, [cue.t0, cue.t0 + 0.9], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) });
  const shown = fig ? formatFigure(fig, fig.value * p) : (cue.text || '');
  const finalText = fig ? formatFigure(fig, fig.value) : (cue.text || '');
  const fontSize = Math.max(56, Math.min(132, Math.floor((size.w - 88) / (Math.max(1, finalText.length) * 0.56))));
  return (
    <div style={{ width: size.w, padding: '26px 44px', borderRadius: 28, background: alpha(COLORS.INK, 0.84), boxShadow: '0 24px 50px rgba(0,0,0,.5)', textAlign: 'center', boxSizing: 'border-box' }}>
      <div style={{ fontFamily: FONTS.hook, fontWeight: 700, fontSize, lineHeight: 1, color: COLORS.GOLD, letterSpacing: '-2px', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{shown}</div>
      {cue.sub ? <div style={{ fontFamily: FONTS.caption, fontWeight: 700, fontSize: 30, letterSpacing: 2, textTransform: 'uppercase', color: COLORS.CREAM, marginTop: 12 }}>{cue.sub}</div> : null}
    </div>
  );
};

const QuoteCard: React.FC<{ cue: Cue; size: { w: number; h: number } }> = ({ cue, size }) => (
  <div style={{ width: size.w, padding: '30px 38px 28px', borderRadius: 28, background: alpha(COLORS.INK, 0.86), boxShadow: '0 24px 50px rgba(0,0,0,.5)' }}>
    <div style={{ fontFamily: FONTS.hook, fontWeight: 700, fontSize: 90, lineHeight: 0.6, color: COLORS.GOLD, marginBottom: 10 }}>&ldquo;</div>
    <div style={{ fontFamily: FONTS.hook, fontStyle: 'italic', fontWeight: 600, fontSize: (cue.text || '').length > 70 ? 40 : 50, lineHeight: 1.15, color: COLORS.CREAM }}>{cue.text}</div>
    {cue.sub ? <div style={{ fontFamily: FONTS.ui, fontWeight: 600, fontSize: 28, color: COLORS.GOLD, marginTop: 18 }}>{cue.sub}</div> : null}
  </div>
);

const LogoPill: React.FC<{ cue: Cue; size: { w: number; h: number } }> = ({ cue, size }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 22, padding: '16px 34px 16px 18px', borderRadius: 999, background: COLORS.WHITE, boxShadow: '0 18px 40px rgba(0,0,0,.45)', maxWidth: size.w + 160 }}>
    <Img src={staticFile(cue.src!)} style={{ width: 76, height: 76, objectFit: 'contain', borderRadius: 18 }} />
    {cue.text ? <div style={{ fontFamily: FONTS.ui, fontWeight: 700, fontSize: 40, color: COLORS.INK, whiteSpace: 'nowrap' }}>{cue.text}</div> : null}
  </div>
);

const NameCard: React.FC<{ cue: Cue; size: { w: number; h: number } }> = ({ cue, size }) => (
  <div style={{ display: 'flex', alignItems: 'stretch', gap: 22, maxWidth: size.w }}>
    <div style={{ width: 8, borderRadius: 4, background: COLORS.GOLD }} />
    <div style={{ padding: '6px 0' }}>
      <div style={{ fontFamily: FONTS.hook, fontWeight: 650, fontSize: 58, lineHeight: 1.05, color: COLORS.CREAM, textShadow: '0 2px 18px rgba(0,0,0,.7)' }}>{cue.text}</div>
      {cue.sub ? <div style={{ fontFamily: FONTS.ui, fontWeight: 600, fontSize: 30, color: alpha(COLORS.CREAM, 0.85), marginTop: 6, textShadow: '0 2px 14px rgba(0,0,0,.7)' }}>{cue.sub}</div> : null}
    </div>
  </div>
);

export const Callouts: React.FC<{ plan: EditPlan; layout: Layout; placement?: 'behind' | 'front' }> = ({ plan, placement = 'front' }) => {
  const cues = renderableCues(plan).filter((c) => (c.place ? (c.place.front ? 'front' : (c.placement || 'front')) : decide(c, plan).placement) === placement);
  if (!cues.length) return null;
  return <>{cues.map((c) => <CalloutCard key={c.id} cue={c} plan={plan} />)}</>;
};

export const Debug: React.FC<{ plan: EditPlan }> = ({ plan }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const face = faceAt(plan.track, t);
  const tf = plan.track?.frames[Math.min(plan.track.frames.length - 1, Math.round(t * plan.track.fps))];
  const tip = tf?.tip;
  const live = renderableCues(plan).filter((c) => { const w = runTiming(c); return t >= w.enter && t <= w.exit; });
  const green = '#39ff6a', gold = '#f2c14e', red = '#ff4d4d';
  const cam = plan.track?.camera;
  const camFrame = cam && cam.frames ? cam.frames[Math.min(cam.frames.length - 1, Math.round(t * (cam.fps || 30)))] : null;
  const camOk = camFrame ? camFrame[3] !== 0 : true;
  return (
    <>
      {face ? <div style={{ position: 'absolute', left: face[0], top: face[1], width: face[2], height: face[3], border: `4px solid ${green}`, borderRadius: 8 }} /> : null}
      {tip ? <div style={{ position: 'absolute', left: tip[0] - 18, top: tip[1] - 18, width: 36, height: 36, borderRadius: 18, border: `4px solid ${green}`, background: tf?.pointing ? green : 'transparent' }} /> : null}
      {live.filter((c) => c.place).map((c) => {
        const p = c.place!;
        const pos = placedPos(c, plan, t);
        const w = p.w * pos.s, h = p.h * pos.s, x = pos.cx - w / 2, y = pos.cy - h / 2;
        const tr = textRectFor(c);
        const rel = p.mode === 'room' ? camRel(plan.track, t, p.anchorT) : null;
        return (
          <React.Fragment key={c.id}>
            <div style={{ position: 'absolute', left: x, top: y, width: w, height: h, border: `3px solid ${gold}`, borderRadius: 12 }} />
            <div style={{ position: 'absolute', left: x + tr.x * w, top: y + tr.y * h, width: tr.w * w, height: tr.h * h, border: `2px dashed ${gold}`, opacity: 0.8 }} />
            <div style={{ position: 'absolute', left: x, top: y + h + 6, padding: '4px 10px', background: 'rgba(0,0,0,.6)', color: gold, fontFamily: FONTS.ui, fontSize: 22, fontWeight: 600, whiteSpace: 'nowrap' }}>
              {`${c.id} ${p.mode} ${p.tag} face ${Math.round(p.head * 100)}% body ${Math.round(p.body * 100)}% text ${Math.round(p.text * 100)}%${rel ? ` cam ${rel.dx.toFixed(0)},${rel.dy.toFixed(0)} x${rel.s.toFixed(3)}` : ''}`}
            </div>
            {rel ? (
              <svg style={{ position: 'absolute', left: 0, top: 0 }} width={1080} height={1920}>
                <line x1={540} y1={960} x2={540 + rel.dx} y2={960 + rel.dy} stroke={camOk ? gold : red} strokeWidth={5} />
                <circle cx={540 + rel.dx} cy={960 + rel.dy} r={10} fill={camOk ? gold : red} />
              </svg>
            ) : null}
          </React.Fragment>
        );
      })}
      <div style={{ position: 'absolute', left: 24, top: 120, padding: '8px 14px', background: 'rgba(0,0,0,.6)', color: green, fontFamily: FONTS.ui, fontSize: 26, fontWeight: 600 }}>
        {`${plan.slug} frame ${frame} t ${t.toFixed(2)} face ${face ? 'yes' : 'no'} point ${tf?.pointing ? 'yes' : 'no'} cam ${cam ? (cam.reliable ? (camOk ? 'ok' : 'held') : 'off') : 'none'} cues ${live.map((c) => c.id).join(',') || 'none'}`}
      </div>
    </>
  );
};

export const STAGE_SFX_GAIN = 0.4;

export const Sfx: React.FC<{ plan: EditPlan }> = ({ plan }) => {
  const { fps } = useVideoConfig();
  const sounds = stageSounds(plan);
  return (
    <>
      {sounds.map((s, i) => (
        <Sequence key={i} from={Math.round(s.t * fps)} durationInFrames={Math.round(1.6 * fps)} layout="none" name={`sfx ${s.name}`}>
          <Audio src={staticFile(`sfx/stage/${s.name}.wav`)} volume={s.vol * STAGE_SFX_GAIN} />
        </Sequence>
      ))}
    </>
  );
};

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const ease = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.cubic) } as const;

type Look = {
  card: string; tile: string; text: string; icon: string; tileGold: string; iconOnGold: string; shadow: string; radius: number;
  font: string; weight: number; spacing: string; upper: boolean; mark: 'block' | 'underline'; lead: number; panel: string; italic?: boolean; edge?: string;
};
const looks = (): Record<string, Look> => ({
  paper: { card: COLORS.PAPER, tile: mix(COLORS.PAPER, COLORS.INK, 0.06), text: COLORS.INK, icon: COLORS.INK, tileGold: COLORS.GOLD, iconOnGold: COLORS.INK, shadow: '0 30px 70px rgba(0,0,0,.5), 0 4px 12px rgba(0,0,0,.3)', radius: 36, font: FONTS.hook, weight: 800, spacing: '-0.022em', upper: false, mark: 'block', lead: 1.0, panel: COLORS.PAPER },
  ink: { card: alpha(COLORS.INK, 0.94), tile: mix(COLORS.INK, '#ffffff', 0.08), text: COLORS.CREAM, icon: COLORS.GOLD, tileGold: COLORS.GOLD, iconOnGold: COLORS.INK, shadow: '0 30px 80px rgba(0,0,0,.7)', radius: 28, font: FONTS.display, weight: 400, spacing: '0.01em', upper: true, mark: 'block', lead: 0.96, panel: COLORS.INK },
  set: { card: alpha(COLORS.PAPER, 0.96), tile: mix(COLORS.PAPER, COLORS.INK, 0.07), text: COLORS.INK, icon: COLORS.INK, tileGold: COLORS.GOLD, iconOnGold: COLORS.INK, shadow: '0 30px 80px rgba(0,0,0,.6), 0 4px 12px rgba(0,0,0,.35)', radius: 34, font: FONTS.hook, weight: 800, spacing: '-0.022em', upper: false, mark: 'block', lead: 1.0, panel: COLORS.YT_INK },
  split: { card: '#ffffff', tile: '#efede7', text: COLORS.INK, icon: COLORS.INK, tileGold: COLORS.GOLD, iconOnGold: COLORS.INK, shadow: '0 18px 44px rgba(20,18,12,.16), 0 2px 6px rgba(20,18,12,.1)', radius: 30, font: FONTS.ui, weight: 800, spacing: '-0.035em', upper: false, mark: 'underline', lead: 1.02, panel: '#f1efe9' },
});

export const DrawnSet: React.FC<{ name?: string | Record<string, string> | null; w: number; h: number; style?: React.CSSProperties }> = ({ name, w, h, style }) => {
  const base: React.CSSProperties = { position: 'absolute', left: 0, top: 0, width: w, height: h, ...style };
  if (name && typeof name === 'object') {
    const wall = name.wall || COLORS.PAPER, floor = name.floor || mix(wall, '#000000', 0.12), light = name.light || COLORS.GOLD2;
    return (
      <div style={{ ...base, background: `linear-gradient(180deg, ${wall} 0%, ${wall} 70%, ${floor} 70%, ${floor} 100%)` }}>
        <div style={{ position: 'absolute', inset: 0, background: `radial-gradient(45% 32% at 70% 30%, ${alpha(light, 0.85)}, transparent 72%), radial-gradient(30% 24% at 22% 40%, ${alpha(light, 0.45)}, transparent 70%)` }} />
        <div style={{ position: 'absolute', left: 0, right: 0, top: h * 0.7 - 2, height: 4, background: alpha(mix(floor, '#000000', 0.3), 0.35) }} />
      </div>
    );
  }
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
  if (st.style === 'set' && (s.set || s.drawn)) {
    const r = 44 / st.bgS;
    const ax = 30 + Math.sin(t * 0.35) * 18, ay = 20 + Math.cos(t * 0.27) * 8;
    return (
      <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: `radial-gradient(70% 35% at ${ax}% ${ay}%, ${alpha(COLORS.GOLD, 0.22)}, transparent 70%), ${COLORS.YT_INK}` }}>
        <div style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, transformOrigin: '50% 64%', scale: String(st.bgS), borderRadius: st.bgS < 0.995 ? r : 0, overflow: 'hidden', boxShadow: st.bgS < 0.995 ? '0 40px 120px rgba(0,0,0,.7)' : 'none' }}>
          {s.set
            ? <Img src={staticFile(s.set)} style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, objectFit: 'cover', objectPosition: (s as { setPos?: string }).setPos || '50% 50%', transformOrigin: '50% 60%', translate: `${-st.x * 0.45}px ${-st.y * 0.1}px`, scale: String(1.1 * (1 + s.push * 0.5 * prog)), filter: `blur(${st.blur}px) brightness(${1 - st.dim})` }} />
            : <DrawnSet name={s.drawn} w={W} h={H} style={{ transformOrigin: '50% 60%', translate: `${-st.x * 0.45}px ${-st.y * 0.1}px`, scale: String(1.1 * (1 + s.push * 0.5 * prog)), filter: `blur(${st.blur}px) brightness(${1 - st.dim})` }} />}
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

export const StageCutout: React.FC<{ plan: EditPlan }> = ({ plan }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const st = stageAt(plan, t);
  const s = plan.stage!;
  if (!plan.matte || !s.plate || !st.beat || st.hidden) return null;
  const prog = clamp01((t - st.beat.t0) / Math.max(0.01, st.beat.t1 - st.beat.t0));
  const sw = s.srcW || W, sx = -(sw - W) / 2;
  const tf: React.CSSProperties = { position: 'absolute', left: sx, top: 0, width: sw, height: H, objectFit: 'cover', transformOrigin: `${s.faceX - sx}px ${s.faceY}px`, translate: `${st.x}px ${st.y}px`, scale: String(st.s * s.zoom * (1 + s.push * prog)) };
  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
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
        const q = clamp01((p * (n + 1.2) - i) / 2.2);
        if (d.startsWith('circle:')) { const [cx, cy, r] = d.slice(7).split(',').map(Number); return <circle key={i} cx={cx} cy={cy} r={r} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - q} opacity={q > 0 ? 1 : 0} />; }
        return <path key={i} d={d} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - q} opacity={q > 0 ? 1 : 0} />;
      })}
    </svg>
  );
};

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
            const inK = settle(t - (plan.beats!.find((bt) => bt.items.includes(it))!.t0 + (it.at || 0)) - i * 0.04, look === 'ink' ? 30 : 26);
            const on = clamp01((t - w.start + 0.04) / 0.08) * (next ? 1 - clamp01((t - next.start + 0.04) / 0.1) : 1);
            const sweep = interpolate(t, [w.start - 0.02, w.start + 0.22], [0, 1], ease);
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

export const Panel: React.FC<{ look: string; h: number; t: number; w?: number }> = ({ look, h, t, w = W }) => {
  const L = looks()[look];
  if (look === 'ink') {
    const ax = 30 + Math.sin(t * 0.35) * 18, ay = 28 + Math.cos(t * 0.27) * 10, bx = 72 + Math.cos(t * 0.31) * 16, by = 70 + Math.sin(t * 0.22) * 12;
    return <div style={{ position: 'absolute', left: 0, top: 0, width: w, height: h, background: `radial-gradient(60% 40% at ${ax}% ${ay}%, ${alpha(COLORS.GOLD, 0.3)}, transparent 70%), radial-gradient(55% 38% at ${bx}% ${by}%, ${alpha(COLORS.GOLD2, 0.16)}, transparent 70%), ${L.panel}` }}><div style={{ position: 'absolute', inset: 0, opacity: 0.09, backgroundImage: NOISE }} /></div>;
  }
  return (
    <div style={{ position: 'absolute', left: 0, top: 0, width: w, height: h, background: L.panel, boxShadow: look === 'split' ? '0 6px 16px rgba(0,0,0,.12)' : 'none', backgroundImage: look === 'paper' ? 'linear-gradient(rgba(21,21,21,.045) 2px, transparent 2px), linear-gradient(90deg, rgba(21,21,21,.045) 2px, transparent 2px)' : 'none', backgroundSize: '108px 108px' }}>
      <div style={{ position: 'absolute', inset: 0, opacity: 0.05, backgroundImage: NOISE, mixBlendMode: 'multiply' }} />
    </div>
  );
};

export const Stage: React.FC<{ plan: EditPlan; layer: 'back' | 'front' }> = ({ plan, layer }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const st = stageAt(plan, t);
  const beat = st.beat;
  if (!beat || layer === 'front') return null;
  const look = st.style === 'set' ? (plan.stage!.cards || 'set') : st.style;
  const a = stageGeom(beat.layout);
  const beatT = t - beat.t0;
  const big = beat.layout === 'out' || beat.layout === 'split';
  const side = beat.layout === 'left' || beat.layout === 'right';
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
