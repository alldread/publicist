// Callouts: what the speaker is talking about, where he points. A web card (the real article), a number that counts
// up, a quote, a company logo, a name card. Spring in from the side, drift, slide out; never over his face.
import React from 'react';
import { Easing, Img, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { Audio } from '@remotion/media';
import type { Cue, EditPlan, Layout } from '../types';
import { SAFE_BOTTOM, W, boardAt, cardBoundsFor, clearBoxes, faceAt, formatFigure, hairTop, headFollow, headroom, parseFigure, renderableCues, roomRectAt, runTiming, slotFor, tipAt } from '../plan-core';
import { COLORS, FONTS, alpha } from '../theme';

const SIZES: Record<string, { w: number; h: number }> = {
  web: { w: 600, h: 440 },
  image: { w: 520, h: 520 },
  // behind him the card can be bigger: his body overlaps its edge and it reads as part of the room
  'web-behind': { w: 780, h: 580 },
  'image-behind': { w: 680, h: 680 },
  // above his head: a wide, short headline strip (the photo as a thumbnail at the left)
  'web-above': { w: 880, h: 210 },
  'web-above-small': { w: 760, h: 150 },   // a tight headshot: one line over his head, in front, no tuck
  'image-above': { w: 760, h: 280 },
  number: { w: 560, h: 260 },
  quote: { w: 640, h: 360 },
  logo: { w: 420, h: 110 },
  name: { w: 620, h: 150 },
};

// a proof picture's slot: the real picture scaled to the slot width (940, or the measured width), logos and cutouts
// on nothing at their own width
function proofSize(cue: Cue): { w: number; h: number } {
  const pw = cue.w || 940, ph = cue.h || 260;
  if (cue.proof === 'logo') return { w: 420, h: Math.round(420 * (ph && pw ? ph / pw : 0.5)) || 210 };
  if (cue.proof === 'cutout') { const cw = cue.place ? cue.place.w : 620; return { w: cw, h: Math.round(cw * (ph && pw ? ph / pw : 1)) || cw }; }
  const w = cue.place ? (cue.place.memberW && cue.place.memberW[cue.id]) || cue.place.w : 940;   // a run's card may be narrower than the shared rect (its own readability floor)
  const label = cue.proof === 'headline' && !cue.hasMasthead ? (cue.mast ? 84 : (cue.sub ? 54 : 0)) : 0;
  const h = Math.min(620, Math.round(w * ph / pw) + label);
  return { w, h: cue.place ? Math.min(cue.place.h, h) : h };
}

// ---- a MEASURED spot (context-cues.mjs, 2026-10-24), drawn as is, per render frame ----
// room: the card is pinned to the room on the anchor frame and moved by the camera track (30 fps), so it sits on the
// wall and he walks in front of it. head: the card keeps its offset from his face center, followed smoothly
// (interpolated, then an EMA with a dead zone), never into his face, never into the captions. Nothing here reads a
// tracker frame straight: that stepping is what reads as a slideshow.
export function placedPos(cue: Cue, plan: EditPlan, t: number): { cx: number; cy: number; s: number } {
  const p = cue.place!;
  if (p.mode === 'room') {
    const r = roomRectAt(p, plan.track, t, p.anchorT);
    return { cx: r.x + r.w / 2, cy: r.y + r.h / 2, s: r.w / p.w };
  }
  // head mode sits STILL on the screen; the spot was
  // measured to stay clear of his face for its whole window and leaves early when he walks into it. `off` is kept for
  // a plan that asks to follow him (headFollow: interpolated, smoothed, speed capped).
  let x = p.x, y = p.y;
  if (p.off) { const c = headFollow(plan.track, t, cue.t0); if (c) { x = c[0] + p.off[0]; y = Math.min(c[1] + p.off[1], c[1] - c[2] / 2 - 10 - p.h); } }
  const b = cardBoundsFor(plan);   // under the status bar and above the captions; inside the video on the bars look
  x = Math.max(16, Math.min(W - p.w - 16, x));
  y = Math.max(b.y, Math.min(b.y + b.h - p.h, y));
  return { cx: x + p.w / 2, cy: y + p.h / 2, s: 1 };
}

function position(cue: Cue, plan: EditPlan, t: number, size: { w: number; h: number }) {
  const face = faceAt(plan.track, t);
  // a parked card drifts with his face so a handheld pan does not leave it floating in the air
  const f0 = faceAt(plan.track, cue.t0);
  // only a real pan moves the card: a dead zone of 60 px ignores nods and turns, so a parked card never wobbles
  const dead = (d: number) => Math.sign(d) * Math.max(0, Math.abs(d) - 60);
  const drift = face && f0 ? { dx: dead((face[0] + face[2] / 2) - (f0[0] + f0[2] / 2)), dy: dead((face[1] + face[3] / 2) - (f0[1] + f0[3] / 2)) } : { dx: 0, dy: 0 };
  if (cue.anchor === 'track') {
    let hit = tipAt(plan.track, t, cue.t0);
    // a fingertip at his own head (chin, glasses, hair) is not a place to put a picture: park on the empty side instead
    if (hit && face && hit.tip[0] > face[0] - face[2] * 0.5 && hit.tip[0] < face[0] + face[2] * 1.5 && hit.tip[1] > face[1] - face[3] * 0.4 && hit.tip[1] < face[1] + face[3] * 1.9) hit = null;
    if (hit) {
      const [tx, ty] = hit.tip;
      const faceCx = face ? face[0] + face[2] / 2 : W / 2;
      const toLeft = tx < faceCx;                      // the card sits on the far side of the fingertip from his face
      const cx = toLeft ? tx - 40 - size.w / 2 : tx + 40 + size.w / 2;
      const cy = ty - size.h * 0.35;
      return { cx: Math.max(size.w / 2 + 24, Math.min(W - size.w / 2 - 24, cx)), cy: Math.max(size.h / 2 + 120, Math.min(SAFE_BOTTOM - 420 - size.h / 2, cy)), side: toLeft ? 'left' : 'right' };
    }
    // no pointing yet (or the hand dropped before the cue): park on the empty side
    const s = slotFor(face && face[0] + face[2] / 2 > W / 2 ? 'left' : 'right', size.w, size.h, face);
    return { cx: s.cx, cy: s.cy, side: s.slot };
  }
  const boardNow = boardAt(plan.track, t);
  const boxes: [number, number, number, number][] = [...(plan.avoid || []), ...(boardNow ? [boardNow] : []), ...(plan.look === 'card' ? [[44, 78, 180, 130] as [number, number, number, number]] : [])];
  if (cue.anchor === 'above' && (f0 || face)) {
    // above his head, centered on him: the strip's bottom edge 30 px above his hair (front) or tucked 40 px behind it
    const fb = (f0 || face)!;
    const fcx = fb[0] + fb[2] / 2;
    const topSafe = cardBoundsFor(plan).y;
    const hair = hairTop(fb);
    const bottom = cue.placement === 'behind' ? Math.min(hair + 40, Math.max(hair + 10, topSafe + size.h)) : hair - 30;
    let cy = Math.max(topSafe + size.h / 2, bottom - size.h / 2);
    const aside = cue.placement === 'behind' ? (fcx < W / 2 ? 1 : -1) * size.w * 0.28 : 0;   // text block clear of the head when tucked behind it
    let cx = Math.max(size.w / 2 + 16, Math.min(W - size.w / 2 - 16, fcx + aside + drift.dx * 0.8));
    const c = clearBoxes(cx, cy, size.w, size.h, boxes);
    cx = Math.max(size.w / 2 + 16, Math.min(W - size.w / 2 - 16, c.cx)); cy = Math.max(topSafe + size.h / 2, c.cy);
    return { cx, cy, side: 'top' };
  }
  if (cue.placement === 'behind' && (f0 || face)) {
    // behind him: the card sits off to his emptier side at shoulder height, about a quarter of it tucked behind his
    // head and shoulder, the rest readable (a reference look); it may overlap him because he is drawn in front
    const fb = (f0 || face)!;
    const fcx = fb[0] + fb[2] / 2, fcy = fb[1] + fb[3] / 2;
    const toLeft = cue.anchor === 'left' || (cue.anchor !== 'right' && fcx > W / 2);
    const cx = toLeft ? fcx - fb[2] * 0.35 - size.w * 0.5 : fcx + fb[2] * 0.35 + size.w * 0.5;
    const cy = fcy - fb[3] * 0.15;
    const c = clearBoxes(cx + drift.dx * 0.8, cy + drift.dy * 0.8, size.w, size.h, boxes);
    return { cx: Math.max(size.w / 2 - size.w * 0.25, Math.min(W - size.w / 2 + size.w * 0.25, c.cx)), cy: Math.max(size.h / 2 + 90, Math.min(SAFE_BOTTOM - 380 - size.h / 2, c.cy)), side: toLeft ? 'left' : 'right' };
  }
  const s = slotFor(cue.anchor, size.w, size.h, f0 || face);
  const c = clearBoxes(s.cx + drift.dx * 0.8, s.cy + drift.dy * 0.8, size.w, size.h, boxes);
  return { cx: Math.max(size.w / 2 + 16, Math.min(W - size.w / 2 - 16, c.cx)), cy: Math.max(size.h / 2 + 100, Math.min(SAFE_BOTTOM - 380 - size.h / 2, c.cy)), side: s.slot };
}

// where a page or photo goes, in order: ABOVE his head as a headline strip when there is headroom,
// else BEHIND him beside his shoulder when at least half the card fits, else the smaller front card on the empty side
function decide(cue: Cue, plan: EditPlan) {
  const fb0 = faceAt(plan.track, cue.t0);
  if (cue.kind === 'proof') {
    const size = proofSize(cue);
    const idx = cue.runIndex || 0;
    const fan: Array<'top' | 'left' | 'right'> = ['top', 'left', 'right'];   // (kept for a side by side run mode later)
    const anchor = fb0 && headroom(fb0, plan) + 40 >= 150 ? 'above' : (fb0 && fb0[0] + fb0[2] / 2 > W / 2 ? 'left' : 'right');
    void fan; void idx;
    const behindOk = cue.placement === 'behind' && cue.proof !== 'logo';
    const placement: 'behind' | 'front' = behindOk ? 'behind' : 'front';
    return { effCue: { ...cue, placement, anchor } as Cue, size, canAbove: anchor === 'above', placement };
  }
  const picture = cue.kind === 'web' || cue.kind === 'image';
  const tuck = cue.placement === 'behind' ? 40 : -30;   // behind him the strip may sit up to 40 px over his hair; in front it keeps 30 px clear
  const hr = fb0 ? headroom(fb0, plan) : 0;
  // the full strip needs the headroom and a head narrower than the text block (else the head hides the headline);
  // a big head with a little headroom gets the small one line strip, in front
  const fullStrip = picture && SIZES[`${cue.kind}-above`] && fb0 && hr + tuck >= SIZES[`${cue.kind}-above`].h && fb0[2] <= SIZES[`${cue.kind}-above`].w - 400;
  const smallStrip = !fullStrip && cue.kind === 'web' && fb0 && hr >= SIZES['web-above-small'].h + 10;
  const canAbove = (fullStrip || smallStrip) && !cue.anchor.startsWith('track');
  const aboveSize = fullStrip ? SIZES[`${cue.kind}-above`] : SIZES['web-above-small'];
  const behindSize = SIZES[`${cue.kind}-behind`] || SIZES[cue.kind];
  const room = fb0 ? Math.max(fb0[0] + fb0[2] * 0.15, W - (fb0[0] + fb0[2]) + fb0[2] * 0.15) : W;
  const placement: 'behind' | 'front' = cue.placement === 'behind' && ((canAbove && fullStrip) || (!canAbove && room >= behindSize.w * 0.5)) ? 'behind' : 'front';
  const effCue: Cue = { ...cue, placement, anchor: canAbove ? 'above' : cue.anchor };
  const size = canAbove ? aboveSize : (SIZES[placement === 'behind' ? `${cue.kind}-behind` : cue.kind] || SIZES[cue.kind]);
  return { effCue, size, canAbove, placement };
}

const PAGE_PROOF = new Set(['headline', 'github', 'homepage']);

const Card: React.FC<{ cue: Cue; plan: EditPlan }> = ({ cue, plan }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const placed = Boolean(cue.place);
  const timing = runTiming(cue);
  if (t < cue.t0 || t > cue.t1 + (placed ? 0.1 : 0)) return null;
  if (t < timing.enter || t > timing.exit + (placed ? 0.1 : 0)) return null;   // a run member has its own window (a placed card stays mounted a beat so the out swish finishes)
  const { effCue, size: size0, canAbove } = decide(cue, plan);
  // above his head the card shrinks (down to 700 wide) until it fits the headroom (the unmeasured path only)
  let size = size0;
  const fbA = faceAt(plan.track, cue.t0);
  if (!placed && effCue.anchor === 'above' && fbA && cue.kind === 'proof') {
    const room = headroom(fbA, plan) + (effCue.placement === 'behind' ? 40 : -30);
    if (size.h > room) { const w = Math.max(700, Math.floor(size.w * room / size.h)); size = { w, h: Math.round(size.h * w / size0.w) }; }
  }
  const pos = placed ? { ...placedPos(cue, plan, t), side: 'top' } : { ...position(effCue, plan, t, size), s: 1 };
  // a run shares one rect sized for its tallest card: a shorter card sits on that rect's bottom edge above his head
  // (the edge that was measured against his hair), and in the middle of it when the rect is pinned to the room
  if (placed && cue.place!.mode === 'head') pos.cy = pos.cy + (cue.place!.h - size.h) / 2;
  const inFrame = Math.round(timing.enter * fps), outFrame = Math.round((timing.exit - 0.34) * fps);
  const sfxGain = (plan as any).style?.sfxGain ?? 0.5;   // SFX_GAIN_DEFAULT in plan-core ("the sound effects are loud", 2026-12-02)
  // the low swish on every card coming in, the higher swish only once at the end of a run
  // (low, low, low, high): the "out" plays only when no other card starts within a second of this one ending
  const lastOfRun = timing.outSwish && !renderableCues(plan).some((o) => o.id !== cue.id && o.run !== cue.run && o.t0 >= timing.exit - 0.5 && o.t0 <= timing.exit + 1.0);
  // a split layout (show card, two faces): a card beside the top speaker never crosses into the lower panel
  if ((plan.captions.seamSpans || []).some(([a, b]) => t >= a && t < b)) pos.cy = Math.min(pos.cy, 940 - 30 - size.h / 2);
  let dx: number, dy: number, opacity: number, scale: number, tilt: number;
  if (placed) {
    // arrive, sit, breathe, leave. One spring in (a small rise, a little scale), a slow idle (a 2 px float
    // and a 1% breath on two different periods so it never looks mechanical), one short exit; no sliding across the frame.
    const enter = spring({ frame: frame - Math.round(timing.enter * fps), fps, config: { damping: 16, stiffness: 140, mass: 0.7 } });
    const exitT = Math.max(timing.enter + 0.3, timing.exit - 0.3);
    const exit = interpolate(t, [exitT, timing.exit], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.cubic) });
    const age = Math.max(0, t - timing.enter);
    dx = 0;
    dy = (1 - enter) * 24 - exit * 16 + 2 * Math.sin((2 * Math.PI * age) / 2.4);
    opacity = Math.min(1, enter * 1.3) * (1 - exit);
    scale = pos.s * (0.94 + 0.06 * enter) * (1 + 0.01 * Math.sin((2 * Math.PI * age) / 3.1)) * (1 - 0.04 * exit);
    tilt = cue.kind === 'web' || cue.kind === 'image' || (cue.kind === 'proof' && PAGE_PROOF.has(cue.proof || '')) ? -1.5 : 0;   // page cards keep a touch of tilt; YouTube cards sit square
  } else {
    const enter = spring({ frame: frame - Math.round(timing.enter * fps), fps, config: { damping: 14, stiffness: 120, mass: 0.8 } });
    const exitT = Math.max(timing.enter + 0.4, timing.exit - 0.35);
    const exit = interpolate(t, [exitT, timing.exit], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.in(Easing.quad) });
    const life = interpolate(t, [timing.enter, timing.exit], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
    const dir = pos.side === 'right' ? 1 : pos.side === 'top' ? 0 : -1;
    dx = dir * (1 - enter) * (size.w + 200) + dir * exit * 90;
    dy = (pos.side === 'top' ? (1 - enter) * -(size.h + 200) : 0) - 10 * life;
    opacity = Math.min(1, enter * 1.4) * (1 - exit);
    scale = (0.92 + 0.08 * enter) * (1 + 0.02 * life) * (1 - 0.04 * exit);
    tilt = cue.kind === 'web' || cue.kind === 'image' || (cue.kind === 'proof' && cue.proof !== 'logo' && cue.proof !== 'cutout') ? (pos.side === 'right' ? 2.5 : pos.side === 'left' ? -2.5 : -1) : 0;
  }
  return (
    <div style={{
      position: 'absolute', left: pos.cx - size.w / 2, top: pos.cy - size.h / 2, width: size.w, height: size.h,
      translate: `${dx}px ${dy}px`, scale: String(scale), rotate: `${tilt}deg`, opacity,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>
      {plan.sfx !== false && cue.kind !== 'name' ? (
        <>
          {/* Sequence `from` is on the composition's timeline (the card sits straight under the root), so the absolute frames go in */}
          <Sequence from={inFrame} durationInFrames={Math.round(0.4 * fps)} layout="none"><Audio src={staticFile('sfx/swish-in.wav')} volume={0.6 * sfxGain} /></Sequence>
          {lastOfRun ? <Sequence from={outFrame} durationInFrames={Math.round(0.4 * fps)} layout="none"><Audio src={staticFile('sfx/swish-out.wav')} volume={0.55 * sfxGain} /></Sequence> : null}
        </>
      ) : null}
      {cue.kind === 'proof' ? <ProofCard cue={cue} size={size} /> : null}
      {cue.kind === 'web' && canAbove ? <HeadlineStrip cue={cue} size={size} /> : null}
      {cue.kind === 'web' && !canAbove ? <WebCard cue={cue} size={size} /> : null}
      {cue.kind === 'image' ? <ImageCard cue={cue} size={size} /> : null}
      {cue.kind === 'number' ? <NumberCard cue={cue} size={size} t={t} /> : null}
      {cue.kind === 'quote' ? <QuoteCard cue={cue} size={size} /> : null}
      {cue.kind === 'logo' ? <LogoPill cue={cue} size={size} /> : null}
      {cue.kind === 'name' ? <NameCard cue={cue} size={size} /> : null}
    </div>
  );
};

// a real picture from the proof pack: the article's title region, a YouTube result, a repo header, a homepage, or a
// logo or cutout on nothing. Headlines get the outlet's name on a small label when the masthead is not in the shot.
const ProofCard: React.FC<{ cue: Cue; size: { w: number; h: number } }> = ({ cue, size }) => {
  if (cue.proof === 'logo' || cue.proof === 'cutout') {
    return <Img src={staticFile(cue.src!)} style={{ width: size.w, height: 'auto', filter: 'drop-shadow(0 18px 30px rgba(0,0,0,.55))' }} />;
  }
  // the band on top: the publication's real logo, on white
  // like the page's own header, 84 px tall; the outlet's name in small caps only when there is no logo; nothing when
  // the masthead is already in the crop
  const band = cue.proof === 'headline' && !cue.hasMasthead ? (cue.mast ? 84 : (cue.sub ? 54 : 0)) : 0;
  return (
    <div style={{ width: size.w, height: size.h, borderRadius: 22, overflow: 'hidden', background: COLORS.CARD, border: '3px solid rgba(255,255,255,.2)', boxShadow: '0 30px 60px rgba(0,0,0,.55)', position: 'relative' }}>
      {band === 84 ? (
        <div style={{ height: 84, display: 'flex', alignItems: 'center', padding: '0 26px', background: '#fff', borderBottom: '1px solid rgba(0,0,0,.08)' }}>
          <Img src={staticFile(cue.mast!)} style={{ height: 56, maxWidth: size.w - 52, width: 'auto', objectFit: 'contain', objectPosition: 'left center' }} />
        </div>
      ) : null}
      {band === 54 ? <div style={{ height: 54, display: 'flex', alignItems: 'center', padding: '0 22px', background: COLORS.CARD, fontFamily: FONTS.ui, fontWeight: 700, fontSize: 24, letterSpacing: 4, textTransform: 'uppercase', color: COLORS.GOLD }}>{cue.sub}</div> : null}
      <Img src={staticFile(cue.src!)} style={{ width: '100%', height: size.h - band, objectFit: 'cover', objectPosition: 'top left', display: 'block', background: '#fff' }} />
    </div>
  );
};

// the strip above his head: the article photo as a thumbnail, the outlet in gold small caps, the headline in Fraunces
const HeadlineStrip: React.FC<{ cue: Cue; size: { w: number; h: number } }> = ({ cue, size }) => (
  <div style={{ width: size.w, height: size.h, borderRadius: 24, overflow: 'hidden', background: COLORS.CARD, border: '3px solid rgba(255,255,255,.18)', boxShadow: '0 26px 54px rgba(0,0,0,.55)', display: 'flex', alignItems: 'stretch' }}>
    <Img src={staticFile(cue.src!)} style={{ width: size.h, height: size.h, objectFit: 'cover', flex: 'none' }} />
    <div style={{ flex: 1, padding: '22px 26px', display: 'flex', flexDirection: 'column', justifyContent: 'center', minWidth: 0 }}>
      {cue.sub ? <div style={{ fontFamily: FONTS.ui, fontWeight: 700, fontSize: size.h < 180 ? 18 : 22, letterSpacing: 4, textTransform: 'uppercase', color: COLORS.GOLD }}>{cue.sub}</div> : null}
      <div style={{ fontFamily: FONTS.hook, fontWeight: 600, fontSize: size.h < 180 ? 28 : (cue.text || '').length > 70 ? 30 : 36, lineHeight: 1.12, color: COLORS.CREAM, marginTop: size.h < 180 ? 4 : 8, display: '-webkit-box', WebkitLineClamp: size.h < 180 ? 2 : 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{cue.text}</div>
    </div>
  </div>
);

const WebCard: React.FC<{ cue: Cue; size: { w: number; h: number } }> = ({ cue, size }) => (
  <div style={{ width: size.w, height: size.h, borderRadius: 22, overflow: 'hidden', background: COLORS.CARD, border: '3px solid rgba(255,255,255,.18)', boxShadow: '0 30px 60px rgba(0,0,0,.55)', position: 'relative' }}>
    <Img src={staticFile(cue.src!)} style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top' }} />
    {cue.text || cue.sub ? (
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: '46px 22px 18px', background: 'linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,.82) 55%)' }}>
        {cue.sub ? <div style={{ fontFamily: FONTS.ui, fontWeight: 700, fontSize: 22, letterSpacing: 3, textTransform: 'uppercase', color: COLORS.GOLD }}>{cue.sub}</div> : null}
        {cue.text ? <div style={{ fontFamily: FONTS.hook, fontWeight: 600, fontSize: 30, lineHeight: 1.12, color: COLORS.CREAM, marginTop: 6 }}>{cue.text}</div> : null}
      </div>
    ) : null}
  </div>
);

// a real photo of the thing he names (Wikimedia Commons), with its name on a small pill
const ImageCard: React.FC<{ cue: Cue; size: { w: number; h: number } }> = ({ cue, size }) => (
  <div style={{ width: size.w, height: size.h, borderRadius: 26, overflow: 'hidden', background: COLORS.CARD, border: '3px solid rgba(255,255,255,.18)', boxShadow: '0 30px 60px rgba(0,0,0,.55)', position: 'relative' }}>
    <Img src={staticFile(cue.src!)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
    {cue.text ? <div style={{ position: 'absolute', left: 18, bottom: 18, padding: '8px 18px', borderRadius: 999, background: alpha(COLORS.INK, 0.84), fontFamily: FONTS.ui, fontWeight: 700, fontSize: 26, color: COLORS.CREAM }}>{cue.text}</div> : null}
  </div>
);

const NumberCard: React.FC<{ cue: Cue; size: { w: number; h: number }; t: number }> = ({ cue, size, t }) => {
  const fig = parseFigure(cue.text || '');
  const p = interpolate(t, [cue.t0, cue.t0 + 0.9], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) });
  const shown = fig ? formatFigure(fig, fig.value * p) : (cue.text || '');
  // the final figure sets the size (so a count up never jumps): about 0.56 em per character, inside the card's padding
  const finalText = fig ? formatFigure(fig, fig.value) : (cue.text || '');
  const fontSize = Math.max(56, Math.min(132, Math.floor((size.w - 88) / (Math.max(1, finalText.length) * 0.56))));
  return (
    <div style={{ width: size.w, padding: '26px 44px', borderRadius: 28, background: alpha(COLORS.INK, 0.84), boxShadow: '0 24px 50px rgba(0,0,0,.5)', textAlign: 'center', boxSizing: 'border-box' }}>
      <div style={{ fontFamily: FONTS.hook, fontWeight: 700, fontSize, lineHeight: 1, color: COLORS.GOLD, letterSpacing: '-2px', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{shown}</div>
      {cue.sub ? <div style={{ fontFamily: FONTS.caption, fontWeight: 700, fontSize: 30, letterSpacing: 2, textTransform: 'uppercase', color: COLORS.CREAM, marginTop: 12 }}>{cue.sub}</div> : null}
    </div>
  );
};

const QuoteCard: React.FC<{ cue: Cue; size: { w: number; h: number } }> = ({ cue, size }) => (
  <div style={{ width: size.w, padding: '30px 38px 28px', borderRadius: 28, background: alpha(COLORS.INK, 0.86), boxShadow: '0 24px 50px rgba(0,0,0,.5)' }}>
    <div style={{ fontFamily: FONTS.hook, fontWeight: 700, fontSize: 90, lineHeight: 0.6, color: COLORS.GOLD, marginBottom: 10 }}>&ldquo;</div>
    <div style={{ fontFamily: FONTS.hook, fontStyle: 'italic', fontWeight: 600, fontSize: (cue.text || '').length > 70 ? 40 : 50, lineHeight: 1.15, color: COLORS.CREAM }}>{cue.text}</div>
    {cue.sub ? <div style={{ fontFamily: FONTS.ui, fontWeight: 600, fontSize: 28, color: COLORS.GOLD, marginTop: 18 }}>{cue.sub}</div> : null}
  </div>
);

const LogoPill: React.FC<{ cue: Cue; size: { w: number; h: number } }> = ({ cue, size }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 22, padding: '16px 34px 16px 18px', borderRadius: 999, background: COLORS.WHITE, boxShadow: '0 18px 40px rgba(0,0,0,.45)', maxWidth: size.w + 160 }}>
    <Img src={staticFile(cue.src!)} style={{ width: 76, height: 76, objectFit: 'contain', borderRadius: 18 }} />
    {cue.text ? <div style={{ fontFamily: FONTS.ui, fontWeight: 700, fontSize: 40, color: COLORS.INK, whiteSpace: 'nowrap' }}>{cue.text}</div> : null}
  </div>
);

const NameCard: React.FC<{ cue: Cue; size: { w: number; h: number } }> = ({ cue, size }) => (
  <div style={{ display: 'flex', alignItems: 'stretch', gap: 22, maxWidth: size.w }}>
    <div style={{ width: 8, borderRadius: 4, background: COLORS.GOLD }} />
    <div style={{ padding: '6px 0' }}>
      <div style={{ fontFamily: FONTS.hook, fontWeight: 650, fontSize: 58, lineHeight: 1.05, color: COLORS.CREAM, textShadow: '0 2px 18px rgba(0,0,0,.7)' }}>{cue.text}</div>
      {cue.sub ? <div style={{ fontFamily: FONTS.ui, fontWeight: 600, fontSize: 30, color: alpha(COLORS.CREAM, 0.85), marginTop: 6, textShadow: '0 2px 14px rgba(0,0,0,.7)' }}>{cue.sub}</div> : null}
    </div>
  </div>
);

export const Callouts: React.FC<{ plan: EditPlan; layout: Layout; placement?: 'behind' | 'front' }> = ({ plan, placement = 'front' }) => {
  const cues = renderableCues(plan).filter((c) => (c.place ? (c.place.front ? 'front' : (c.placement || 'front')) : decide(c, plan).placement) === placement);
  if (!cues.length) return null;
  return <>{cues.map((c) => <Card key={c.id} cue={c} plan={plan} />)}</>;
};
