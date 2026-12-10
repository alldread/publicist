// Karaoke captions: Montserrat 900, uppercase, white with the spoken word in gold, a few words per group,
// never a group across a cut. Same geometry as coaching-clip.mjs, now at the clip's full frame rate.
import React, { useMemo } from 'react';
import { Easing, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import type { EditPlan, Layout } from '../types';
import { W, groupAt, groupWords, stageAt } from '../plan-core';
import { COLORS, FONTS } from '../theme';

export const Captions: React.FC<{ plan: EditPlan; layout: Layout }> = ({ plan, layout }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const groups = useMemo(() => groupWords(plan.words, plan.captions.perGroup), [plan.words, plan.captions.perGroup]);
  const g = groupAt(groups, t);
  if (!g) return null;
  // the group pops in over 0.2 s with a touch of overshoot, then sits still until its last word is done
  const pop = interpolate(t, [g.start - 0.05, g.start + 0.17], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.back(1.3)) });
  const fade = interpolate(t, [g.start - 0.05, g.start + 0.1], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  // a split layout (two faces, show card) puts the captions at the seam between the panels
  const atSeam = (plan.captions.seamSpans || []).some(([s, e]) => t >= s && t < e);
  // the stage look (2026-11-18): the captions ride the same settle curve as the paper (on the seam, under a full
  // screen graphic, over his chest). On footage they are the house captions; on the paper they turn to ink and the
  // spoken word sits on the gold block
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
  // the stage look keeps a group on one line (the house rule: three words, one line): a long group shrinks to fit
  const chars = g.words.reduce((n, w) => n + w.word.trim().length, 0) + (g.words.length - 1);
  const fit = st ? Math.min(layout.capSize, Math.floor((W - 2 * layout.capPad) / Math.max(1, chars * 0.84))) : layout.capSize;
  return (
    <div style={{ position: 'absolute', left: layout.capPad, width: W - 2 * layout.capPad, top, height: layout.capH, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{
        display: 'flex', flexWrap: st ? 'nowrap' : 'wrap', justifyContent: 'center', alignItems: 'baseline', gap: '6px 28px',
        fontFamily: (layout as any).capFamily || FONTS.caption, fontWeight: layout.capWeight, fontSize: fit, lineHeight: 1.22, textAlign: 'center', textTransform: layout.capTransform,   // the bars look: regular case, 700; every other look: uppercase 900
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
