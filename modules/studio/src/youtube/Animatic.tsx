// Animatic: a whole desk video assembled from its script before or after the speaker records it (2026-11-06).
// The base is either storyboard sketches of the speaker over a watercolor of his office (a temp voice reads the script)
// or his real take (his own audio).
// Every cue from the script is drawn live with YTGraphic at the second its words are spoken, so swapping the
// sketches for his footage is a change of `base`, nothing else. yt-animatic.mjs builds the props.
import React, { useEffect, useMemo } from 'react';
import { AbsoluteFill, Audio, Easing, Img, OffthreadVideo, Sequence, continueRender, delayRender, interpolate, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { useBrand } from '../brand';
import { COLORS, FONTS } from '../theme.js';
import { YTGraphic, type YTProps } from './YTGraphic';
import { YTKit, type KitProps } from './kit/Kit';
import { ThumbWall } from './ThumbWall';
import { groupAt, groupWords } from '../plan-core';

export type AnimaticPose = { src: string; t0: number; t1: number; flip?: boolean; x?: number; height?: number };
type SketchBase = { kind: 'sketch'; poses: AnimaticPose[]; bg?: string; bgs?: { src: string; t0: number; t1: number }[] };
type AnimaticKitCue = Omit<KitProps, 'kind'> & { kind: KitProps['kind'] | 'wall'; id: string; t0: number };
export type AnimaticProps = {
  fps: number;
  duration: number;
  audio: string;                                   // the read: temp voice or his take's audio
  base: SketchBase | { kind: 'video'; src: string; head?: [number, number]; zoom?: number };
  cues: (YTProps & { id: string; t0: number })[];
  kitCues?: AnimaticKitCue[];   // round 2 (2026-11-07): the kit graphics in place of YTGraphic
  camera?: Camera;                                        // the framing: slide aside for a card, punch ins
  tag?: string;                                    // the corner label, e.g. "SKETCH PREVIEW · TEMP VOICE"
  captions?: CaptionWord[];                        // baked in captions along the bottom (yt-animatic render --captions)
};

const PAPER = '#F4EFE4';

// Baked in captions (2026-11-10). The same karaoke look as
// layers/Captions.tsx on the clips: Montserrat 900, uppercase, white with the spoken word in gold, a dark outline,
// a few words at a time, popping in. One line along the bottom of the wide frame, on top of every graphic.
export type CaptionWord = { word: string; start: number; end: number; br?: boolean };
const AnimaticCaptions: React.FC<{ words: CaptionWord[] }> = ({ words }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const groups = useMemo(() => groupWords(words, 5), [words]);
  const g = groupAt(groups, t);
  if (!g) return null;
  const pop = interpolate(t, [g.start - 0.05, g.start + 0.17], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.back(1.3)) });
  const fade = interpolate(t, [g.start - 0.05, g.start + 0.1], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <div style={{ position: 'absolute', left: 120, right: 120, bottom: 54, height: 96, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ display: 'flex', flexWrap: 'nowrap', justifyContent: 'center', alignItems: 'baseline', gap: 22, whiteSpace: 'nowrap',
        fontFamily: FONTS.caption, fontWeight: 900, fontSize: 56, lineHeight: 1.2, textTransform: 'uppercase', opacity: fade, scale: String(0.92 + 0.08 * pop) }}>
        {g.words.map((w: CaptionWord, i: number) => {
          const on = t >= w.start - 0.03 && t <= w.end + 0.03;
          return (
            <span key={i} style={{ display: 'inline-block', color: on ? COLORS.GOLD2 : COLORS.WHITE, scale: on ? '1.05' : '1',
              WebkitTextStroke: '7px rgba(0,0,0,.85)', paintOrder: 'stroke fill', textShadow: '0 3px 14px rgba(0,0,0,.85)' }}>{w.word.trim().replace(/[<>&]/g, '')}</span>
          );
        })}
      </div>
    </div>
  );
};

// The camera (2026-11-07). center the speaker with his head where it belongs, punch in for emphasis, and slide him
// aside when a card shows so he stays balanced in the room that is left. shift: px his head moves (negative = left,
// eased); zoom: 1 is the wide frame (a hard cut, or a slow push). A 4K take has room to crop all of this sharp.
export type Camera = { shift: { t: number; v: number }[]; zoom: { t: number; v: number; push?: number }[] };
const HEAD = { x: 960, y: 400 };   // where his head sits in the wide frame
function camAt(cam: Camera | undefined, t: number) {
  if (!cam) return { shift: 0, zoom: 1 };
  let shift = 0;
  for (let i = 0; i < cam.shift.length; i++) {
    const k = cam.shift[i]; if (t < k.t) break;
    const prev = i ? cam.shift[i - 1].v : 0;
    shift = prev + (k.v - prev) * interpolate(t, [k.t, k.t + 0.5], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.bezier(0.16, 1, 0.3, 1) });
  }
  let zoom = 1;
  for (let i = 0; i < cam.zoom.length; i++) {
    const k = cam.zoom[i]; if (t < k.t) break;
    const prev = i ? cam.zoom[i - 1].v : 1;
    zoom = k.push ? prev + (k.v - prev) * interpolate(t, [k.t, k.t + k.push], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.quad) }) : k.v;
  }
  return { shift, zoom };
}
const src = (p: string) => (/^(https?:|data:)/.test(p) ? p : staticFile(p));

// a sketch pose: the watercolor office behind (a slow drift), the pencil cutout of the speaker in front, on the left,
// with the right third clear for beside graphics; his lines "boil" (a new wobble every 4 frames) like hand animation
const SketchPose: React.FC<{ pose: AnimaticPose; i: number; bg?: string; cam?: Camera; t0: number }> = ({ pose, i, bg, cam, t0 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const len = Math.max(1, (pose.t1 - pose.t0) * fps);
  const k = interpolate(frame, [0, len], [1.0, 1.02]);
  const boil = Math.floor(frame / 4) % 3;
  const c = camAt(cam, t0 + frame / fps);
  return (
    <AbsoluteFill style={{ background: PAPER, overflow: 'hidden' }}>
      {/* the room moves less than he does (parallax), and has room to move */}
      {bg ? <Img src={src(bg)} style={{ position: 'absolute', inset: 0, width: 1920, height: 1080, objectFit: 'cover', transformOrigin: `${HEAD.x}px ${HEAD.y}px`,
        transform: `translateX(${c.shift * 0.35}px) scale(${1.3 + (c.zoom - 1) * 0.6})` }} /> : null}
      <AbsoluteFill style={{ transformOrigin: `${HEAD.x}px ${HEAD.y}px`, transform: `translateX(${c.shift}px) scale(${c.zoom})` }}>
        <div style={{ position: 'absolute', left: HEAD.x - 806, bottom: -40, width: 1520, height: 1000, transform: `scale(${1.17 * k}) ${pose.flip ? 'scaleX(-1)' : ''}`, transformOrigin: '50% 100%',
          filter: `url(#boil${boil}) drop-shadow(0 6px 18px rgba(40,25,10,0.25))` }}>
          <Img src={src(pose.src)} style={{ width: '100%', height: '100%', objectFit: 'contain', objectPosition: 'center bottom' }} />
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const poseAt = (base: SketchBase, frame: number, fps: number) => base.poses.find((p) => frame >= Math.round(p.t0 * fps) && frame < Math.round(p.t1 * fps));

// Sketches breathe and sway a little, continuous across drawing cuts.
const SketchFigure: React.FC<{ pose: AnimaticPose; t: number; cam?: Camera }> = ({ pose, t, cam }) => {
  const c = camAt(cam, t);
  const breathe = 1 + 0.006 * Math.sin((2 * Math.PI * t) / 3.6);
  const sway = 0.4 * Math.sin((2 * Math.PI * t) / 7.3) + (c.shift < -10 ? 0.6 : 0);
  const height = pose.height != null ? pose.height * 1080 : 1170;
  const width = height * 1520 / 1000;
  const x = pose.x != null ? pose.x * 1920 : HEAD.x - 46;
  return (
    <AbsoluteFill style={{ transformOrigin: `${HEAD.x}px ${HEAD.y}px`, transform: `translateX(${c.shift}px) scale(${c.zoom})` }}>
      <div style={{ position: 'absolute', left: x - width / 2, bottom: pose.height != null ? 0 : -40, width, height,
        transform: `rotate(${sway}deg) scaleY(${breathe}) ${pose.flip ? 'scaleX(-1)' : ''}`, transformOrigin: '50% 100%', filter: 'drop-shadow(0 6px 18px rgba(40,25,10,0.25))' }}>
        <Img src={src(pose.src)} style={{ width: '100%', height: '100%', objectFit: 'contain', objectPosition: 'center bottom' }} />
      </div>
    </AbsoluteFill>
  );
};

const SketchRooms: React.FC<{ base: SketchBase; cam?: Camera }> = ({ base, cam }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps, c = camAt(cam, t), bgs = base.bgs || [];
  const i = bgs.findIndex((b) => frame >= Math.round(b.t0 * fps) && frame < Math.round(b.t1 * fps));
  const bg = bgs[i], previous = bgs[i - 1];
  const fade = bg ? Math.min(1, Math.max(0, (frame - Math.round(bg.t0 * fps)) / 6)) : 1;
  const pose = poseAt(base, frame, fps);
  const room = (p: string, opacity: number) => <Img key={p} src={src(p)} style={{ position: 'absolute', inset: 0, width: 1920, height: 1080, objectFit: 'cover', opacity,
    transformOrigin: `${HEAD.x}px ${HEAD.y}px`, transform: `translateX(${c.shift * 0.35}px) scale(${1.3 + (c.zoom - 1) * 0.6})` }} />;
  return (
    <AbsoluteFill style={{ background: PAPER, overflow: 'hidden' }}>
      {previous && fade < 1 ? room(previous.src, 1) : null}
      {bg ? room(bg.src, previous ? fade : 1) : null}
      {pose ? <SketchFigure pose={pose} t={t} cam={cam} /> : null}
    </AbsoluteFill>
  );
};

const SketchWall: React.FC<{ cue: AnimaticKitCue; base: AnimaticProps['base']; cam?: Camera }> = ({ cue, base, cam }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const globalFrame = Math.round(cue.t0 * fps) + frame;
  const pose = base.kind === 'sketch' ? poseAt(base, globalFrame, fps) : undefined;
  return <ThumbWall variant={cue.data.variant} count={cue.data.count} thumbDir={cue.data.thumbDir} thumbs={cue.data.thumbs}>
    {pose ? <SketchFigure pose={pose} t={globalFrame / fps} cam={cam} /> : null}
  </ThumbWall>;
};

// his real take under the same camera: his head (as a fraction of the frame) is moved to HEAD, then the camera applies
const TakeBase: React.FC<{ base: { src: string; head?: [number, number]; zoom?: number }; cam?: Camera }> = ({ base, cam }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const c = camAt(cam, frame / fps);
  const [hx, hy] = base.head || [0.5, 0.37];
  const z = (base.zoom || 1) * c.zoom;
  return (
    <AbsoluteFill style={{ background: '#000', overflow: 'hidden' }}>
      <AbsoluteFill style={{ transformOrigin: `${HEAD.x}px ${HEAD.y}px`, transform: `translateX(${c.shift}px) scale(${z}) translate(${HEAD.x - hx * 1920}px, ${HEAD.y - hy * 1080}px)` }}>
        <OffthreadVideo src={src(base.src)} muted style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

export const Animatic: React.FC<AnimaticProps> = (p) => {
  useBrand(p as any);
  const { fps } = p;
  return (
    <AbsoluteFill style={{ background: PAPER }}>
      <svg width={0} height={0} style={{ position: 'absolute' }}>
        {[0, 1, 2].map((n) => (
          <filter key={n} id={`boil${n}`}>
            <feTurbulence type="fractalNoise" baseFrequency="0.02" numOctaves={2} seed={n * 7 + 3} />
            <feDisplacementMap in="SourceGraphic" scale={4} />
          </filter>
        ))}
      </svg>
      {p.base.kind === 'sketch'
        ? p.base.bgs ? <SketchRooms base={p.base} cam={p.camera} /> : p.base.poses.map((pose, i) => (
            <Sequence key={i} from={Math.round(pose.t0 * fps)} durationInFrames={Math.max(1, Math.round(pose.t1 * fps) - Math.round(pose.t0 * fps))}>
              <SketchPose pose={pose} i={i} bg={p.base.kind === 'sketch' ? p.base.bg : undefined} cam={p.camera} t0={pose.t0} />
            </Sequence>
          ))
        : <TakeBase base={p.base} cam={p.camera} />}
      {(p.kitCues || []).map((c) => (
        <Sequence key={c.id} from={Math.round(c.t0 * fps)} durationInFrames={Math.max(1, Math.round(c.duration * fps))}>
          {c.kind === 'wall' ? <SketchWall cue={c} base={p.base} cam={p.camera} /> : <YTKit {...c} kind={c.kind} />}
        </Sequence>
      ))}
      {p.cues.map((c) => (
        <Sequence key={c.id} from={Math.round(c.t0 * fps)} durationInFrames={Math.max(1, Math.round(c.duration * fps))}>
          <YTGraphic {...c} />
        </Sequence>
      ))}
      {p.captions && p.captions.length ? <AnimaticCaptions words={p.captions} /> : null}
      {p.audio ? <Audio src={src(p.audio)} /> : null}
      {p.tag ? (
        <div style={{ position: 'absolute', right: 34, top: 28, padding: '8px 16px', borderRadius: 999, background: 'rgba(14,13,11,0.78)', color: COLORS.CREAM,
          fontFamily: FONTS.ui, fontWeight: 700, fontSize: 22, letterSpacing: '0.08em' }}>{p.tag}</div>
      ) : null}
    </AbsoluteFill>
  );
};
