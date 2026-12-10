import React from 'react';
import { OffthreadVideo, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import type { EditPlan } from '../types';
import { H, W, behindSpans, insetFor } from '../plan-core';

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
