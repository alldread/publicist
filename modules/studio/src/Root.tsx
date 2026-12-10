import React from 'react';
import { CalculateMetadataFunction, Composition, staticFile } from 'remotion';
import { Reel } from './compositions/Reel';
import { Long } from './compositions/Long';
import { LongVert, clipDuration } from './compositions/LongVert';
import { GuestClip, type GuestClipProps } from './compositions/GuestClip';
import { YTGraphic, type YTProps } from './youtube/YTGraphic';
import { Animatic, type AnimaticProps } from './youtube/Animatic';
import { YTKit, type KitProps } from './youtube/kit/Kit';
import { ThumbWall } from './youtube/ThumbWall';
import type { EditPlan } from './types';
import { normalizeLong, normalizePlan } from './plan-core';

// Studio opens on the last plan render.mjs staged (jobs/last.json in the cache's public folder, paths.mjs); a render passes its plan as input props.
const SAMPLE: EditPlan = normalizePlan({
  slug: '__last__', base: '', duration: 12, look: 'fullframe',
  hook: { text: 'Why your lawn dies *every August*' },
  words: [
    { word: ' Why', start: 0.06, end: 0.2 }, { word: ' does', start: 0.24, end: 0.4 }, { word: ' your', start: 0.44, end: 0.6 },
    { word: ' lawn', start: 0.66, end: 0.98 }, { word: ' die', start: 1.04, end: 1.3 }, { word: ' every', start: 1.38, end: 1.66 },
    { word: ' August?', start: 1.72, end: 2.18 },
  ],
  cues: [],
});

const calculateMetadata: CalculateMetadataFunction<EditPlan> = async ({ props }) => {
  let plan = props;
  if (props.slug === '__last__') {
    try {
      const res = await fetch(staticFile('jobs/last.json'));
      if (res.ok) { const j = await res.json(); if (j.format !== 'long') plan = j; }   // a long plan opens in the Long composition
    } catch { /* no last job yet: the sample stays */ }
  }
  plan = normalizePlan(plan);
  return {
    props: plan,
    fps: plan.fps,
    width: plan.size[0],
    height: plan.size[1],
    durationInFrames: Math.max(1, Math.ceil(plan.duration * plan.fps)),
  };
};

// Long : the 16:9 YouTube video on the stage engine; render.mjs --composition Long passes the plan
const LONG_SAMPLE: EditPlan = normalizeLong({ slug: '__last__', base: '', duration: 6, look: 'fullframe', words: [], beats: [{ layout: 'center', t0: 0, t1: 6 }] });
const longMetadata: CalculateMetadataFunction<EditPlan> = async ({ props }) => {
  let plan: EditPlan = props;
  if (props.slug === '__last__') {
    try { const res = await fetch(staticFile('jobs/last.json')); if (res.ok) { const j = await res.json(); if (j.format === 'long') plan = j; } } catch { /* the sample stays */ }
  }
  plan = normalizeLong(plan as unknown as Record<string, unknown>);
  return { props: plan, fps: plan.fps, width: 1920, height: 1080, durationInFrames: Math.max(1, Math.ceil(plan.duration * plan.fps)) };
};

// LongVert (2026-12-09): a vertical clip cut from a Long plan; its length is the sum of plan.clip.segs
const longVertMetadata: CalculateMetadataFunction<EditPlan> = async ({ props }) => {
  const plan = normalizeLong(props as unknown as Record<string, unknown>) as EditPlan & { clip?: { segs: [number, number][] } };
  return { props: plan, fps: plan.fps, width: 1080, height: 1920, durationInFrames: Math.max(1, Math.ceil((clipDuration(plan.clip) || 6) * plan.fps)) };
};

// GuestClip (2026-11-04): a guest share kit clip; render.mjs --props passes every prop
const GC_SAMPLE: GuestClipProps = { slug: 'sample', fps: 30, width: 1080, height: 1350, duration: 4, audio: '', cover: '', show: 'Sample Show', guest: 'A Guest', bg: '#101216', ink: '#ffffff', accent: '#e23d28', words: [] };
const gcMetadata: CalculateMetadataFunction<GuestClipProps> = async ({ props }) => ({
  props, fps: props.fps || 30, width: props.width || 1080, height: props.height || 1350,
  durationInFrames: Math.max(1, Math.ceil((props.duration || 4) * (props.fps || 30))),
});

// YTGraphic (2026-11-06): the 16:9 graphics for 16:9 videos; render.mjs --props passes every prop
const YT_SAMPLE: YTProps = { kind: 'keyline', placement: 'full', duration: 3, text: 'Water *before* breakfast' };
const ytMetadata: CalculateMetadataFunction<YTProps> = async ({ props }) => ({
  props, fps: props.fps || 30, width: 1920, height: 1080,
  durationInFrames: Math.max(1, Math.ceil((props.duration || 3) * (props.fps || 30))),
});

// Animatic (2026-11-06): a whole 16:9 video from its script, sketches plus a temp voice or the real take; render.mjs --props passes every prop
const AN_SAMPLE: AnimaticProps = { fps: 30, duration: 3, audio: '', base: { kind: 'sketch', poses: [] }, cues: [] };
const anMetadata: CalculateMetadataFunction<AnimaticProps> = async ({ props }) => ({
  props, fps: props.fps || 30, width: 1920, height: 1080,
  durationInFrames: Math.max(1, Math.ceil((props.duration || 3) * (props.fps || 30))),
});

// YTKit (2026-11-07): round 2 of the YouTube graphics, in three looks built from the brand (charts, swoosh screenshots, icons, intro, punch ins)
const KIT_SAMPLE: KitProps = { look: 'night', kind: 'number', placement: 'full', duration: 3, data: { value: '40%', label: 'Less water with drip lines' } };
const kitMetadata: CalculateMetadataFunction<KitProps> = async ({ props }) => ({
  props, fps: props.fps || 30, width: 1920, height: 1080,
  durationInFrames: Math.max(1, Math.ceil((props.duration || 3) * (props.fps || 30))),
});

export const RemotionRoot: React.FC = () => (
  <>
    <Composition id="LongVert" component={LongVert} durationInFrames={180} fps={30} width={1080} height={1920} defaultProps={LONG_SAMPLE} calculateMetadata={longVertMetadata} />
    <Composition id="Long" component={Long} durationInFrames={180} fps={30} width={1920} height={1080} defaultProps={LONG_SAMPLE} calculateMetadata={longMetadata} />
    <Composition id="Reel" component={Reel} durationInFrames={360} fps={30} width={1080} height={1920} defaultProps={SAMPLE} calculateMetadata={calculateMetadata} />
    <Composition id="Animatic" component={Animatic} durationInFrames={90} fps={30} width={1920} height={1080} defaultProps={AN_SAMPLE} calculateMetadata={anMetadata} />
    <Composition id="YTGraphic" component={YTGraphic} durationInFrames={90} fps={30} width={1920} height={1080} defaultProps={YT_SAMPLE} calculateMetadata={ytMetadata} />
    <Composition id="ThumbWall" component={ThumbWall} durationInFrames={90} fps={30} width={1920} height={1080} defaultProps={{ variant: 'burst' as const, count: 120, cutout: '', thumbDir: 'thumbs' }} />
    <Composition id="YTKit" component={YTKit} durationInFrames={90} fps={30} width={1920} height={1080} defaultProps={KIT_SAMPLE} calculateMetadata={kitMetadata} />
    <Composition id="GuestClip" component={GuestClip} durationInFrames={120} fps={30} width={1080} height={1350} defaultProps={GC_SAMPLE} calculateMetadata={gcMetadata} />
  </>
);
