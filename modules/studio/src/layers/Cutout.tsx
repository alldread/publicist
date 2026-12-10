// the speaker cut out of the footage (a VP9 WebM with alpha from cutout-video.mjs), drawn above the "behind" callouts
// so a web page or a photo sits behind him with his shoulder over it. Only shown while a behind cue is on screen.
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
    // a look that draws the footage inside an inset (the show card card, the bars look) draws the cutout in the same
    // inset (2026-10-24: drawn full frame it did not line up with him and a card showed over his hair)
    return (
      <div style={{ position: 'absolute', left: inset.x, top: inset.y, width: inset.w, height: inset.h, borderRadius: inset.r, overflow: 'hidden' }}>
        <OffthreadVideo src={staticFile(plan.matte)} transparent muted style={{ width: inset.w, height: inset.h, objectFit: 'cover' }} />
      </div>
    );
  }
  return <OffthreadVideo src={staticFile(plan.matte)} transparent muted style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, objectFit: 'cover' }} />;
};
