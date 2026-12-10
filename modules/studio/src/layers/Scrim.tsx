// The static darkening that lets text read: a light bottom gradient (never a flat gray panel) plus film grain.
import React from 'react';
import type { EditPlan, Layout } from '../types';
import { H, W } from '../plan-core';
import { COLORS, NOISE, alpha } from '../theme';

export const Scrim: React.FC<{ plan: EditPlan; layout: Layout }> = ({ plan, layout }) => {
  if (plan.look === 'card') return null;   // the framed card draws its own lower gradient
  if (plan.look === 'bars' || layout.featherY == null) return null;   // the bars look has no scrim at all: the black bars are the contrast (2026-10-29)
  const ink = (a: number) => alpha(COLORS.INK, a);
  const fy = layout.featherY;
  if (plan.look === 'coaching') {
    // the footage feathers into the blurred room below it; the room stays faintly visible (no solid gray bottom)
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
