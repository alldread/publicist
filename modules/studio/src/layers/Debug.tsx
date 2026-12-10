// --debug: the tracker's view drawn on top (green face box, fingertip, a status line), like a reference clip, plus the
// measured cards (2026-10-24): each live card's rect in gold, its must read region dashed, its mode and shares, and
// the camera's move since the card's anchor frame (red while the camera track is on a held frame).
import React from 'react';
import { useCurrentFrame, useVideoConfig } from 'remotion';
import type { EditPlan } from '../types';
import { camRel, faceAt, renderableCues, runTiming, textRectFor } from '../plan-core';
import { FONTS } from '../theme';
import { placedPos } from './Callouts';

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
