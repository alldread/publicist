// The hook: Fraunces cream with the *starred* aha in gold italic, auto fitted to its zone, fully visible from
// frame 0, holding `holdS` seconds then fading with its soft gray band (the full frame look since 2026-10-08).
// The bars look (2026-10-29) sets it in plain white Montserrat with the aha in gold, no italic, no shadow, no grow,
// centered in the top black bar for the whole clip: layout.hookStyle carries the difference, nothing else branches.
import React, { useEffect, useRef, useState } from 'react';
import { continueRender, delayRender, useCurrentFrame, useVideoConfig } from 'remotion';
import type { EditPlan, Layout } from '../types';
import { W, hookParts, hookSaidEnd, chooseLineBreaks } from '../plan-core';
import { prepareWithSegments } from '@chenglou/pretext';
import { COLORS, FONTS, alpha } from '../theme';
import { ensureFonts } from '../fonts';

type Fit = { size: number; bandTop: number; bandH: number; breaks: number[] | null };

// The hook as tokens: a word plus any punctuation glued to it from the next starred part ("money" + "."), each piece
// keeping its gold flag. Line breaks happen between tokens only.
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
  const family = (st as any).family || (st.font === 'caption' ? FONTS.caption : FONTS.hook);   // a plan's style block can name any installed font

  // fit once the fonts are in: binary search the largest size whose wrapped height fits the zone
  useEffect(() => {
    if (!text.trim()) return;
    const handle = delayRender('fit the hook');
    let cancelled = false;
    ensureFonts().then(() => document.fonts.ready).then(() => {
      if (cancelled) return;
      const el = textRef.current, zone = zoneRef.current;
      if (!el || !zone) { continueRender(handle); return; }
      // Pretext (chenglou/pretext, 2026-12-03) measures every word in the real font at each candidate size, and
      // chooseLineBreaks picks where the lines break: the gold aha kept whole, no orphan, even lines. The size search
      // then asks whether that layout fits the zone's height. The browser's own wrap is the fallback.
      const tokens = tokensOf(parts);
      const upper = st.transform === 'uppercase';
      const boxPad = box ? 0.64 : 0;   // the label box adds 0.32em each side
      const zoneW = zone.offsetWidth || (W - 2 * layout.hookPad);
      const lh = box ? 1.5 : Number(st.lineHeight) || 1.1;
      let goldWhole = true;   // second pass: allow splitting the aha when it cannot fit on one line even at the smallest size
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
          if (goldWhole) {   // the gold phrase on one line is worth a smaller size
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
      const scale = z.width / zone.offsetWidth || 1;   // Studio previews are scaled; measure in canvas pixels
      const top = (r.top - z.top) / scale + layout.hookTop;
      setFit({ size: best, bandTop: top - 120, bandH: r.height / scale + 240, breaks: bestBreaks });
      continueRender(handle);
    }).catch(() => continueRender(handle));
    return () => { cancelled = true; };
  }, [text, family, st.weight, st.letterSpacing, st.lineHeight, st.transform, layout.hookBg, layout.hookMin, layout.hookMax, layout.hookH, layout.hookTop]);

  if (!text.trim()) return null;
  // the hook fades once he has finished saying it (plus a beat), never later than holdS
  const said = plan.hook.fadeWhenSaid === false ? null : hookSaidEnd(text, plan.words);
  const hold = said != null && plan.hook.holdS > 0 ? Math.min(plan.hook.holdS, said + 0.5) : plan.hook.holdS;
  const op = hold > 0 ? (t <= hold ? 1 : Math.max(0, 1 - (t - hold) / Math.max(0.05, plan.hook.fadeS))) : 1;
  if (op <= 0) return null;
  const grow = st.grow ? 1 + 0.015 * Math.min(1, t / Math.max(1, plan.duration)) : 1;
  const center = layout.hookAlign === 'center';
  const shadow = !st.shadow ? 'none' : layout.hookBg === 'none' ? '0 2px 6px rgba(0,0,0,.7), 0 0 36px rgba(0,0,0,.6)' : '0 2px 24px rgba(0,0,0,.5)';
  const color = st.color === 'white' ? COLORS.WHITE : COLORS.CREAM;
  // what sits behind the words (plan.style.hookBg, 2026-12-02): the soft gradient band, nothing, or a label box that
  // hugs each line the way Instagram's own text tool does (white, black or gold)
  const bg = String(layout.hookBg || '');
  const BOX: Record<string, { fill: string; text: string; aha: string }> = {
    'box-white': { fill: '#FFFFFF', text: '#111111', aha: '#111111' },
    'box-black': { fill: 'rgba(0,0,0,.9)', text: '#FFFFFF', aha: COLORS.GOLD },
    'box-gold': { fill: COLORS.GOLD, text: '#15130D', aha: '#15130D' },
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
