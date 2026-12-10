// The framed show card (look `card`): one rounded border in the accent colour, the show's logo top left (a file the
// user drops in, brand.yaml show_card.logo), a topic lower third that is on from frame 0 and swipes away after `lifeS`,
// and the handle pill. Label, handle and logo come from brand.yaml show_card; the topic comes from the plan.
import React from 'react';
import { Img, interpolate, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import type { EditPlan } from '../types';
import { COLORS, FONTS, alpha, mix } from '../theme';
import { CARD_INSET } from './Base';
import { CARD_TITLE_SCALE_DEFAULT } from '../plan-core';

export const CardFrame: React.FC<{ plan: EditPlan }> = ({ plan }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const card = plan.card!;
  const OUT = 0.6;
  const p = interpolate(t, [card.lifeS - OUT, card.lifeS], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const { x, y, w, h, r, border } = CARD_INSET;
  const k = (plan as { style?: { titleScale?: number } }).style?.titleScale ?? CARD_TITLE_SCALE_DEFAULT;   // the title must read on a phone: 84 px by default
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
