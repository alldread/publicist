// The footage. The cut chain already did the cutting and mastering; this layer only places it.
import React from 'react';
import { Video } from '@remotion/media';
import { staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import type { EditPlan, Layout } from '../types';
import { CARD_INSET, H, W, insetFor, punchAt } from '../plan-core';
import { COLORS } from '../theme';

export { CARD_INSET };   // the geometry lives in plan-core (insetFor); CardFrame imports it from here

export const Base: React.FC<{ plan: EditPlan; layout: Layout }> = ({ plan, layout }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (!plan.base) return null;
  const src = staticFile(plan.base);
  // punch ins (plan.style.punches): the footage scales about his face, a hard cut in and out, so a single camera
  // clip changes picture on sentence breaks. The frame around it (bars, the show card card) never moves.
  const z = punchAt((plan as any).style?.punches, frame / fps);
  const punch = z !== 1 ? { scale: String(z), transformOrigin: '50% 36%' } : {};

  if (plan.look === 'bars') {
    // the black bar look (2026-10-29): the footage at its own size, centered, true black above and below; no blurred
    // room, no gradient 
    const i = insetFor(plan)!;
    return (
      <div style={{ position: 'absolute', left: i.x, top: i.y, width: i.w, height: i.h, overflow: 'hidden' }}>
        <Video name="Footage" src={src} objectFit="cover" style={{ width: i.w, height: i.h, ...punch }} />
      </div>
    );
  }

  if (plan.look === 'coaching') {
    // the face crop (1080x1190) on top of a blurred, darkened extension of the same frame: the room, not a gray panel
    return (
      <>
        <Video name="Room (blurred)" src={src} volume={0} objectFit="cover" style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, filter: 'blur(42px) brightness(0.45) saturate(0.9)', scale: '1.18' }} />
        <Video name="Footage" src={src} objectFit="cover" style={{ position: 'absolute', left: 0, top: 0, width: W, height: layout.videoH }} />
      </>
    );
  }

  if (plan.look === 'card') {
    // the show card framed card: a blurred mat, the video inset with rounded corners (podcast-brand.mjs geometry)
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
