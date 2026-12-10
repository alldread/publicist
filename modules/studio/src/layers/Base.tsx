import React from 'react';
import { Video } from '@remotion/media';
import { staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import type { EditPlan, Layout } from '../types';
import { CARD_INSET, H, W, insetFor, punchAt } from '../plan-core';
import { COLORS } from '../theme';

export { CARD_INSET };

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
