import React, { useEffect } from 'react';
import { AbsoluteFill, continueRender, delayRender, useCurrentFrame, useVideoConfig } from 'remotion';
import { useBrand } from '../brand';
import type { EditPlan } from '../types';
import { layoutFor } from '../plan-core';
import { COLORS } from '../theme';
import { Base } from '../layers/Base';
import { Scrim } from '../layers/Scrim';
import { Callouts } from '../layers/Callouts';
import { Captions } from '../layers/Captions';
import { Hook } from '../layers/Hook';
import { CardFrame } from '../layers/CardFrame';
import { Debug } from '../layers/Debug';
import { Cutout } from '../layers/Cutout';
import { Stage, StageBase, StageCutout } from '../layers/Stage';
import { Sfx } from '../layers/Sfx';
import { H, W } from '../plan-core';

const CycleText: React.FC<{ plan: EditPlan }> = ({ plan }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const cyc = (plan as any).styleCycle as { seg: number; variants: { style?: Record<string, unknown>; hookText?: string }[] };
  const k = Math.floor(frame / fps / Math.max(0.05, cyc.seg)) % cyc.variants.length;
  return (
    <>
      {cyc.variants.map((v, i) => {
        const vp = { ...plan, style: { ...(v.style || {}) }, hook: { ...plan.hook, text: v.hookText ?? plan.hook.text } } as EditPlan;
        const vl = layoutFor(vp);
        return (
          <AbsoluteFill key={i} style={{ opacity: i === k ? 1 : 0 }}>
            <Captions plan={vp} layout={vl} />
            <Hook plan={vp} layout={vl} />
          </AbsoluteFill>
        );
      })}
    </>
  );
};

export const Reel: React.FC<EditPlan> = (plan) => {
  const layout = layoutFor(plan);
  const cycling = Boolean((plan as any).styleCycle?.variants?.length);
  useBrand(plan);
  if (plan.look === 'stage') {
    return (
      <AbsoluteFill style={{ background: COLORS.YT_INK }}>
        <StageBase plan={plan} /><Stage plan={plan} layer="back" /><StageCutout plan={plan} />
        <Stage plan={plan} layer="front" />
        <Captions plan={plan} layout={layout} />
        <Sfx plan={plan} />
        {plan.debug ? <Debug plan={plan} /> : null}
      </AbsoluteFill>
    );
  }
  return (
    <AbsoluteFill style={{ background: plan.look === 'bars' ? COLORS.BLACK : COLORS.INK }}>
      <Base plan={plan} layout={layout} />
      <Callouts plan={plan} layout={layout} placement="behind" />
      <Cutout plan={plan} />
      <Scrim plan={plan} layout={layout} />
      <Callouts plan={plan} layout={layout} placement="front" />
      {cycling ? <CycleText plan={plan} /> : <><Captions plan={plan} layout={layout} /><Hook plan={plan} layout={layout} /></>}
      {plan.look === 'card' && plan.card ? <CardFrame plan={plan} /> : null}
      {plan.debug ? <Debug plan={plan} /> : null}
    </AbsoluteFill>
  );
};
