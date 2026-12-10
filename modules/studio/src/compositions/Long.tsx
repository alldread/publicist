// Long: the 16:9 video, 1920x1080 at 30 fps, on the stage engine. Bottom to top:
//   the backdrop   a painted set (studio, loft, gallery; drawn in code when the painted file is not there) or the clean
//                  plate of the speaker's room (paper, ink, split), moving a third of the speaker's move the other way;
//                  or the footage itself on the plain looks (fullframe, letterbox, card)
//   the panel      a full screen graphic (out) or the split look's left third
//   the cards      the kit only (the speaker's words as a title, a line icon, a typed line, an icon grid), beside them
//                  in the space a nudge opens, never over the face (plan-core validateLongPlan)
//   the speaker    the cutout with their own desk under their arms, nudged, cut to the back, punched in
//   the frame      the show card's border, logo and topic lower third (look card)
//   the sounds     the stage SFX list, one per change
// NO captions on long form. Punch ins come from plan-core planPunches or the plan's own list.
import React, { useEffect } from 'react';
import { AbsoluteFill, Easing, Html5Audio, Img, OffthreadVideo, Sequence, continueRender, delayRender, staticFile, useCurrentFrame, useVideoConfig, interpolate } from 'remotion';
import { Audio, Video } from '@remotion/media';
import { useBrand } from '../brand';
import type { EditPlan, StageItem } from '../types';
import { CARD16, LETTERBOX, LH, LW, longKind, stageAt16, stageGeom16, faceOnScreen, typeSize16 } from '../plan-core';
import { COLORS, FONTS, alpha, mix } from '../theme';
import { Card, DrawnSet, GridCard, IconCard, Panel, Title, TypeCard } from '../layers/Stage';
import { Sfx } from '../layers/Sfx';
import { LongOverlays, LongOverlaySfx, fullOverlayAt, type Overlay } from './LongOverlays';
import { HEAD_ABOVE, HookCaptions, HookSfx, hookBlur, hookDim } from './HookType';

type St = ReturnType<typeof stageAt16>;
const DESK_Y = 905;   // his counter's top edge in a 16:9 base framed by the the long form pipeline cut (the footage strip under his arms)

/** The painted set (a band of the 1152x2048 painting), dropping back into a dark surround for a big line. */
const SetBackdrop: React.FC<{ plan: EditPlan; st: St; t: number }> = ({ plan, st, t }) => {
  const s = plan.stage!;
  const setW = s.setW || 1152, setH = s.setH || 2048;
  const hs = (setH * LW) / setW;   // the painting's height when it covers the width
  const pos = Math.max(0, Math.min(100, ((s.setY ?? 0.5) * hs - LH / 2) / (hs - LH) * 100));
  const ax = 30 + Math.sin(t * 0.35) * 18, ay = 20 + Math.cos(t * 0.27) * 8;
  const back = st.bgS < 0.995;
  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: `radial-gradient(60% 50% at ${ax}% ${ay}%, ${alpha(COLORS.GOLD, 0.22)}, transparent 70%), ${COLORS.YT_INK}` }}>
      <div style={{ position: 'absolute', left: 0, top: 0, width: LW, height: LH, transformOrigin: '50% 55%', scale: String(st.bgS), borderRadius: back ? 40 / st.bgS : 0, overflow: 'hidden', boxShadow: back ? '0 40px 120px rgba(0,0,0,.7)' : 'none' }}>
        {s.set
          ? <Img src={staticFile(s.set)} style={{ position: 'absolute', left: 0, top: 0, width: LW, height: LH, objectFit: 'cover', objectPosition: `50% ${pos}%`, transformOrigin: '50% 50%', translate: `${-st.x * 0.45}px ${-st.y * 0.1}px`, scale: String(1.08 * (1 + (st.zoom - 1) * 0.6)), filter: `blur(${1.5 + st.blur}px) brightness(${1 - st.dim})` }} />
          : <DrawnSet name={(s as { drawn?: string }).drawn} w={LW} h={LH} style={{ transformOrigin: '50% 50%', translate: `${-st.x * 0.45}px ${-st.y * 0.1}px`, scale: String(1.08 * (1 + (st.zoom - 1) * 0.6)), filter: `blur(${1.5 + st.blur}px) brightness(${1 - st.dim})` }} />}
      </div>
    </div>
  );
};

/** The clean plate of his room. At rest it lines up with the footage exactly; a nudge moves it the other way, scaled just enough to hide its edges. */
const RoomBackdrop: React.FC<{ plan: EditPlan; st: St }> = ({ plan, st }) => {
  const shift = -st.x * 0.45;
  const sc = 1 + Math.abs(shift) / (LW / 2) + (st.zoom - 1) * 0.6 + Math.max(0, (Math.abs(st.y) * 0.1) / (LH / 2));
  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: COLORS.YT_INK }}>
      <Img src={staticFile(plan.stage!.plate!)} style={{ position: 'absolute', left: 0, top: 0, width: LW, height: LH, objectFit: 'cover', transformOrigin: '50% 50%', translate: `${shift}px ${-st.y * 0.1}px`, scale: String(sc), filter: `blur(${st.blur}px) brightness(${1 - st.dim})` }} />
    </div>
  );
};

// ---- the intro (2026-12-04, then the parallax on his real room) ----
const INTRO = { zoom: 1.55, out: 0.9, hold: 1.5, fade: 0.7 };
const introOf = (plan: EditPlan) => (plan.intro && plan.matte && kindNeedsCutout(plan) ? { ...INTRO, ...plan.intro } : null);
function kindNeedsCutout(plan: EditPlan) { return longKind(plan.look) !== 'plain'; }
/** The pull back: 1 after the intro. The camera eases out fast and settles (no bounce), like a zoom lens racked out. */
export function introZoom(plan: EditPlan, t: number) {
  const it = introOf(plan);
  if (!it || t >= it.out) return 1;
  return interpolate(t, [0, it.out], [it.zoom, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.bezier(0.22, 1, 0.36, 1) });
}
/** How much of the stage still shows: 1 until hold, 0 after hold + fade. */
export function introStage(plan: EditPlan, t: number) {
  const it = introOf(plan);
  if (!it) return 0;
  return interpolate(t, [it.hold, it.hold + it.fade], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.cubic) });
}

/** The intro's stage: a dark stage, a dark room with warm gold light behind him, a slow sweep of light and film grain. */
const IntroStage: React.FC<{ plan: EditPlan; t: number; a: number }> = ({ plan, t, a }) => {
  if (a <= 0) return null;
  const s = plan.stage!;
  const fx = (s.faceX / LW) * 100, fy = (s.faceY / LH) * 100;
  const sweep = -30 + t * 26;   // the light sweeps left to right behind him
  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', opacity: a, background: COLORS.YT_INK }}>
      <div style={{ position: 'absolute', inset: 0, background: `radial-gradient(38% 58% at ${fx}% ${fy + 14}%, ${alpha(COLORS.GOLD, 0.55)}, ${alpha(COLORS.GOLD, 0.12)} 55%, transparent 75%)` }} />
      <div style={{ position: 'absolute', inset: 0, background: `radial-gradient(70% 90% at ${fx}% 105%, ${alpha(COLORS.GOLD_DEEP, 0.45)}, transparent 70%)` }} />
      <div style={{ position: 'absolute', inset: '-20%', background: `linear-gradient(${100 + sweep * 0.2}deg, transparent ${sweep + 20}%, ${alpha(COLORS.GOLD2, 0.16)} ${sweep + 34}%, transparent ${sweep + 48}%)` }} />
      <div style={{ position: 'absolute', inset: 0, background: 'radial-gradient(120% 90% at 50% 45%, transparent 55%, rgba(0,0,0,.75))' }} />
      <svg width={LW} height={LH} style={{ position: 'absolute', inset: 0, opacity: 0.16, mixBlendMode: 'overlay' }}>
        <filter id="introGrain"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves={2} seed={Math.floor(t * 24) % 9} /></filter>
        <rect width={LW} height={LH} filter="url(#introGrain)" />
      </svg>
    </div>
  );
};

/**
 * the speaker with his own counter under his arms: the footage's own bottom strip (it lines up with his cutout exactly, so
 * his forearms and the mic base sit where they really are), moving with him, its sides fading out so a nudge or the
 * back never shows a hard end of the desk.
 */
const LongCutout: React.FC<{ plan: EditPlan; st: St; stageA?: number; hookDim?: number }> = ({ plan, st, stageA = 0, hookDim = 0 }) => {
  const s = plan.stage!;
  if (!plan.matte || st.hidden) return null;
  const sides = 'linear-gradient(90deg, transparent 0, #000 220px, #000 1700px, transparent 1920px)';
  // the desk strip only under his hands and the mic, never the room either side of him (2026-12-04: a full width strip carried the orange pillow and the couch arm along with him, so a
  // nudge or a push showed them twice with hard edges). His forearms come from the cutout itself.
  const fx = s.faceX ?? LW / 2, dl = fx - 260, dr = fx + 360;
  const under = `linear-gradient(90deg, transparent 0, transparent ${dl - 120}px, #000 ${dl}px, #000 ${dr}px, transparent ${dr + 120}px, transparent ${LW}px)`;
  const deskMask = `linear-gradient(180deg, transparent 0, transparent ${DESK_Y - 22}px, #000 ${DESK_Y + 14}px), ${under}`;
  const masked = (m: string): React.CSSProperties => ({ WebkitMaskImage: m, maskImage: m, WebkitMaskComposite: 'source-in', maskComposite: 'intersect' } as React.CSSProperties);
  // the split look's panel owns the left third: nothing of his (the counter strip, a wide hand) crosses onto it
  const clip = st.beat && st.beat.layout === 'split' ? 'inset(0 0 0 640px)' : undefined;
  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', clipPath: clip }}>
      <div style={{ position: 'absolute', left: 0, top: 0, width: LW, height: LH, transformOrigin: `${s.faceX}px ${s.faceY}px`, translate: `${st.x}px ${st.y}px`, scale: String(st.s) }}>
        {/* the intro's dark stage has no desk: the strip comes in as the stage fades (2026-12-04: a band of the room showed under the stage) */}
        {plan.base && stageA < 1 ? <OffthreadVideo src={staticFile(plan.base)} muted style={{ position: 'absolute', left: 0, top: 0, width: LW, height: LH, opacity: 1 - stageA, ...(hookDim > 0 ? { filter: `brightness(${1 - hookDim})` } : {}), ...masked(deskMask) }} /> : null}
        {/* the far left and right of the cutout fade out too (the mic arm runs off the frame; nudged, its cut end would show) */}
        <OffthreadVideo src={staticFile(plan.matte)} transparent muted style={{ position: 'absolute', left: 0, top: 0, width: LW, height: LH, ...masked(sides), filter: 'drop-shadow(0 18px 40px rgba(0,0,0,.45))' }} />
      </div>
    </div>
  );
};

/** The plain looks: the footage itself, punched in about his face; letterbox clips it to 2.25:1, card insets it in the framed show card. */
const PlainFootage: React.FC<{ plan: EditPlan; st: St }> = ({ plan, st }) => {
  const s = plan.stage!;
  const vid = (extra: React.CSSProperties = {}, mute = false) => <Video name="Footage" src={staticFile(plan.base)} objectFit="cover" volume={mute ? 0 : 1} style={{ position: 'absolute', left: 0, top: 0, width: LW, height: LH, transformOrigin: `${s.faceX}px ${s.faceY}px`, scale: String(st.s), ...extra }} />;
  if (plan.look === 'letterbox') {
    return <div style={{ position: 'absolute', left: 0, top: LETTERBOX.y, width: LW, height: LETTERBOX.h, overflow: 'hidden' }}><div style={{ position: 'absolute', left: 0, top: -LETTERBOX.y, width: LW, height: LH }}>{vid()}</div></div>;
  }
  if (plan.look === 'card') {
    const k = CARD16.w / LW;
    return (
      <>
        <Video name="Mat (blurred)" src={staticFile(plan.base)} volume={0} objectFit="cover" style={{ position: 'absolute', left: 0, top: 0, width: LW, height: LH, filter: 'blur(28px) brightness(0.9) saturate(0.92)', scale: '1.1' }} />
        <div style={{ position: 'absolute', left: CARD16.x, top: CARD16.y, width: CARD16.w, height: CARD16.h, borderRadius: CARD16.r, overflow: 'hidden', background: COLORS.CARD }}>
          <div style={{ position: 'absolute', left: 0, top: (CARD16.h - LH * k) / 2, width: LW, height: LH, transformOrigin: '0 0', scale: String(k) }}>{vid()}</div>
        </div>
      </>
    );
  }
  return vid();
};

/** The show card at 16:9: the accent border, the logo (a file the user drops in), the topic lower third that swipes away, the handle. */
const CardFrame16: React.FC<{ plan: EditPlan; t: number }> = ({ plan, t }) => {
  const card = (plan as EditPlan & { card?: { label?: string; handle?: string; logo?: string | null; topic?: string; lifeS: number } }).card!;
  const p = interpolate(t, [card.lifeS - 0.6, card.lifeS], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const { x, y, w, h, r, border } = CARD16;
  return (
    <>
      {card.topic && t < card.lifeS ? (
        <div style={{ position: 'absolute', left: x, top: y, width: w, height: h, borderRadius: r, overflow: 'hidden', opacity: 1 - p, translate: `0px ${90 * p}px` }}>
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 360, background: `linear-gradient(to top, ${alpha(COLORS.YT_INK, 0.9)} 16%, ${alpha(COLORS.YT_INK, 0)})` }} />
          <div style={{ position: 'absolute', left: 60, bottom: 56, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 14, maxWidth: 1100 }}>
            {card.label ? <div style={{ fontFamily: FONTS.ui, fontWeight: 700, fontSize: 28, letterSpacing: 5, textTransform: 'uppercase', color: COLORS.GOLD }}>{card.label}</div> : null}
            <div style={{ fontFamily: FONTS.hook, fontWeight: 600, fontSize: 60, lineHeight: 1.08, color: COLORS.WHITE, textShadow: '0 2px 14px rgba(0,0,0,.5)' }}>{card.topic}</div>
          </div>
        </div>
      ) : null}
      {card.logo ? <Img src={staticFile(card.logo)} style={{ position: 'absolute', left: x + 26, top: y + 22, width: 120, height: 'auto', filter: 'drop-shadow(0 2px 6px rgba(0,0,0,.55))' }} /> : null}
      {card.handle ? <div style={{ position: 'absolute', right: LW - x - w + 34, bottom: LH - y - h + 30, fontFamily: FONTS.ui, fontWeight: 600, fontSize: 26, color: mix(COLORS.GOLD, '#000000', 0.85), background: COLORS.GOLD, padding: '9px 20px', borderRadius: 999 }}>{card.handle}</div> : null}
      <div style={{ position: 'absolute', left: x, top: y, width: w, height: h, boxSizing: 'border-box', border: `${border}px solid ${COLORS.GOLD}`, borderRadius: r, boxShadow: '0 10px 34px rgba(0,0,0,.34)', pointerEvents: 'none' }} />
    </>
  );
};

/** The beat's cards, in the space the beat opens. A full screen panel or the split panel carries its title bare. */
const LongCards: React.FC<{ plan: EditPlan; st: St; t: number }> = ({ plan, st, t }) => {
  const b = st.beat;
  if (!b || !b.items.length) return null;
  // the speaker's own slide (2026-12-04): the whole frame, in with a quick settle (scale 1.035 to 1 over 0.35 s, the house
  // ease) and a slow push while it is up; the last 0.2 s fade so the cut back to him is soft
  const slide = b.items.find((it) => it.kind === 'slide');
  if (slide && slide.src) {
    const lt = t - b.t0, dur = b.t1 - b.t0;
    const inA = interpolate(lt, [0, 0.35], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.bezier(0.16, 1, 0.3, 1) });
    const outA = interpolate(lt, [dur - 0.2, dur], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
    const sc = 1.035 - 0.035 * inA + 0.018 * Math.min(1, lt / Math.max(1, dur));
    return (
      <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: COLORS.YT_INK, opacity: Math.min(1, 0.25 + 0.75 * inA) * outA }}>
        <Img src={staticFile(slide.src)} style={{ position: 'absolute', left: 0, top: 0, width: LW, height: LH, objectFit: 'cover', scale: String(sc), transformOrigin: '50% 50%' }} />
      </div>
    );
  }
  const fam = plan.stage!.cards || 'set';
  const g = stageGeom16(b.layout, plan);
  const panel = b.layout === 'out' || b.layout === 'split';
  const bare = panel && fam !== 'set';   // the set family's ink words need their cream card even on a dark panel
  const beatT = t - b.t0;
  return (
    <div style={{ position: 'absolute', left: g.x, top: g.y, width: g.w, height: g.h, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 36 }}>
      {b.items.map((it, i) => {
        const lt = beatT - (it.at || 0);
        if (lt < 0) return null;
        if (it.kind === 'title') return <Card key={it.id} look={fam} lt={lt} t={t} seed={i} bare={bare} pad="34px 48px 40px"><Title plan={plan} it={it} t={t} look={fam} /></Card>;
        if (it.kind === 'icon') return <Card key={it.id} look={fam} lt={lt} t={t} seed={i + 1} pad="28px 30px 24px"><IconCard it={it} lt={lt} look={fam} big={b.layout === 'out'} small={b.layout === 'center'} /></Card>;
        if (it.kind === 'type') return <Card key={it.id} look={fam} lt={lt} t={t} seed={i + 2} pad="28px 38px"><TypeCard it={it} lt={lt} look={fam} size={typeSize16(b.layout, g.w)} /></Card>;
        if (it.kind === 'grid') return <Card key={it.id} look={fam} lt={lt} t={t} seed={i + 3} pad="26px"><GridCard it={it} lt={lt} look={fam} /></Card>;
        return null;
      })}
    </div>
  );
};

const Debug16: React.FC<{ plan: EditPlan; st: St }> = ({ plan, st }) => {
  if (!st.beat) return null;
  const f = faceOnScreen(plan, st), g = stageGeom16(st.beat.layout, plan);
  return (
    <>
      <div style={{ position: 'absolute', left: f.x, top: f.y, width: f.w, height: f.h, border: '3px solid #2f2', pointerEvents: 'none' }} />
      {st.beat.items.length ? <div style={{ position: 'absolute', left: g.x, top: g.y, width: g.w, height: g.h, border: '3px dashed #2af', pointerEvents: 'none' }} /> : null}
      <div style={{ position: 'absolute', left: 20, bottom: 16, fontFamily: FONTS.mono, fontSize: 26, color: '#2f2', background: 'rgba(0,0,0,.6)', padding: '4px 10px' }}>{`${st.beat.id} ${st.beat.layout} zoom ${st.zoom.toFixed(2)} x ${Math.round(st.x)}`}</div>
    </>
  );
};

export const Long: React.FC<EditPlan> = (plan) => {
  useBrand(plan);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const st0 = stageAt16(plan, t);
  // the intro's pull back: he and the room both rack out, the room by 0.6 of his move (the parallax the punch ins use)
  const iz = introZoom(plan, t);
  const stageA = introStage(plan, t);
  // the second layer (2026-12-05): definitions, key lines, the phone, the section map, rings on slides (LongOverlays.tsx)
  const overlays = (plan as EditPlan & { overlays?: Overlay[] }).overlays;
  // the hook typed out behind him (HookType.tsx): the room goes down and softens while it runs
  const hd = hookDim(overlays, t);
  const st1 = iz === 1 ? st0 : { ...st0, s: st0.s * iz, zoom: st0.zoom * (1 + (iz - 1) * 0.6) };
  const st = hd > 0 ? { ...st1, dim: Math.max(st1.dim, hd), blur: Math.max(st1.blur, hookBlur(overlays, t)) } : st1;
  const outAt = (x: number) => (plan.beats || []).some((b) => b.layout === 'out' && x >= b.t0 && x < b.t1);
  const kind = longKind(plan.look);
  const fam = plan.stage!.cards || 'set';
  const layout = st.beat ? st.beat.layout : 'center';
  // the picture: backdrop, panel, cards, the person
  const picture = (
    <>
      {kind === 'plain' ? <PlainFootage plan={plan} st={st} /> : kind === 'set' ? <SetBackdrop plan={plan} st={st} t={t} /> : <RoomBackdrop plan={plan} st={st} />}
      {stageA > 0 ? <IntroStage plan={plan} t={t} a={stageA} /> : null}
      {/* his voice: the whole base track, read by ffmpeg straight from the file (Html5Audio). The @remotion/media Audio
          decodes it in the browser frame by frame, and on Video 2 (2026-12-05) it pulled pieces from 1 to 3.5 s off
          under every full screen slide: the voice came out doubled and offset. render.mjs checks the result. */}
      {kind !== 'plain' && plan.base ? <Html5Audio src={staticFile(plan.base)} /> : null}
      {layout === 'out' ? <Panel look={fam === 'set' ? 'ink' : fam} w={LW} h={LH} t={t} /> : null}
      {layout === 'split' ? <Panel look={fam} w={640} h={LH} t={t} /> : null}
      {fullOverlayAt(overlays, t) ? null : <LongCards plan={plan} st={st} t={t} />}
      {kind !== 'plain' && plan.matte ? <HookCaptions list={overlays} t={t} hidden={layout === 'out'} headTop={plan.stage!.faceY + st.y - HEAD_ABOVE * st.s} /> : null}
      {kind !== 'plain' ? <LongCutout plan={plan} st={st} stageA={stageA} hookDim={hd} /> : null}
      <LongOverlays list={overlays} t={t} slideUp={layout === 'out'} />
    </>
  );
  return (
    <AbsoluteFill style={{ background: plan.look === 'letterbox' ? COLORS.BLACK : COLORS.YT_INK }}>
      {picture}
      {plan.look === 'card' && (plan as EditPlan & { card?: unknown }).card ? <CardFrame16 plan={plan} t={t} /> : null}
      <Sfx plan={plan} />
      <LongOverlaySfx list={overlays} />
      {kind !== 'plain' && plan.matte ? <HookSfx list={overlays} hiddenAt={outAt} /> : null}
      {introOf(plan) ? (
        <>
          <Sequence from={0} durationInFrames={Math.round(2.6 * fps)} layout="none" name="intro shimmer"><Audio src={staticFile('sfx/shimmer.wav')} volume={0.5} /></Sequence>
          <Sequence from={0} durationInFrames={Math.round(0.6 * fps)} layout="none" name="intro whoosh"><Audio src={staticFile('sfx/stage/whoosh.wav')} volume={0.55} /></Sequence>
        </>
      ) : null}
      {plan.debug ? <Debug16 plan={plan} st={st} /> : null}
    </AbsoluteFill>
  );
};
