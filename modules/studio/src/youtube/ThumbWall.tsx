// ThumbWall (2026-11-08): the "everyone says no money down" wall for the YouTube video "What they don't teach you".
// Hundreds of real thumbnails from real videos land behind the speaker's cutout. Three looks to pick from:
//   burst      thumbnails fly out from behind his head toward the camera (the meme explosion)
//   mosaic     a tilted wall slams in tile by tile until the frame is full
//   avalanche  thumbnails rain down and pile up like spilled cards
import React from 'react';
import { AbsoluteFill, Img, interpolate, random, staticFile, useCurrentFrame, Easing } from 'remotion';
import { LOOKS } from './kit/looks';

export type ThumbWallProps = { variant: 'burst' | 'mosaic' | 'avalanche'; count: number; cutout?: string; thumbDir: string; thumbs?: string[]; children?: React.ReactNode };

const L = LOOKS.night;
const W = 1920, H = 1080;
const thumb = (dir: string, i: number, thumbs?: string[]) => staticFile(thumbs?.[i] || `${dir}/${String(i).padStart(3, '0')}.jpg`);

const Tile: React.FC<{ src: string; w: number; style: React.CSSProperties }> = ({ src, w, style }) => (
  <Img src={src} style={{ position: 'absolute', width: w, height: (w * 9) / 16, objectFit: 'cover', borderRadius: w * 0.025,
    boxShadow: '0 10px 30px rgba(0,0,0,0.55)', ...style }} />
);

const Burst: React.FC<{ n: number; dir: string; thumbs?: string[] }> = ({ n, dir, thumbs }) => {
  const f = useCurrentFrame();
  const tiles = [];
  for (let i = 0; i < n; i++) {
    const start = Math.floor(random(`s${i}`) * 40);
    const t = (f - start) / 26;
    if (t <= 0) continue;
    const ang = random(`a${i}`) * Math.PI * 2;
    const dist = Easing.out(Easing.cubic)(Math.min(t, 1)) * (700 + random(`d${i}`) * 900);
    const z = interpolate(Math.min(t, 1.4), [0, 1.4], [0.15, 1.1 + random(`z${i}`) * 0.9]);
    const x = W / 2 + Math.cos(ang) * dist * 1.5 - 160;
    const y = H * 0.42 + Math.sin(ang) * dist - 90;
    const rot = (random(`r${i}`) - 0.5) * 70 * Math.min(t, 1);
    const blur = Math.max(0, 6 - t * 8);
    tiles.push(<Tile key={i} src={thumb(dir, i, thumbs)} w={320} style={{ left: x, top: y, transform: `scale(${z}) rotate(${rot}deg)`,
      filter: `blur(${blur}px) brightness(${0.75 + 0.25 * Math.min(t, 1)})`, zIndex: Math.round(z * 100) }} />);
  }
  const flash = interpolate(f, [0, 3, 10], [0.9, 0.6, 0], { extrapolateRight: 'clamp' });
  return <>{tiles}<AbsoluteFill style={{ background: `radial-gradient(circle at 50% 40%, rgba(255,240,210,${flash}) 0%, transparent 55%)`, zIndex: 400 }} /></>;
};

const Mosaic: React.FC<{ n: number; dir: string; thumbs?: string[] }> = ({ n, dir, thumbs }) => {
  const f = useCurrentFrame();
  const cols = 15, w = 220, gap = 8, rows = Math.ceil(n / cols);
  const tiles = [];
  for (let i = 0; i < Math.min(n, cols * rows); i++) {
    const c = i % cols, r = Math.floor(i / cols);
    const start = Math.floor(random(`m${i}`) * 50);
    const t = Math.min(1, Math.max(0, (f - start) / 5));
    if (t <= 0) continue;
    const s = interpolate(t, [0, 1], [2.2, 1]);
    tiles.push(<Tile key={i} src={thumb(dir, i, thumbs)} w={w} style={{ left: c * (w + gap) - 160, top: r * ((w * 9) / 16 + gap) - 120,
      transform: `scale(${s})`, opacity: t, boxShadow: 'none' }} />);
  }
  return <AbsoluteFill style={{ transform: 'perspective(1800px) rotateX(8deg) rotateZ(-7deg) scale(1.15)', transformOrigin: '50% 45%' }}>{tiles}</AbsoluteFill>;
};

const Avalanche: React.FC<{ n: number; dir: string; thumbs?: string[] }> = ({ n, dir, thumbs }) => {
  const f = useCurrentFrame();
  const tiles = [];
  for (let i = 0; i < n; i++) {
    const start = Math.floor((i / n) * 60 + random(`v${i}`) * 6);
    const t = Math.min(1, Math.max(0, (f - start) / 9));
    if (t <= 0) continue;
    const x = random(`x${i}`) * (W + 200) - 260;
    const yEnd = random(`y${i}`) * (H + 120) - 160;
    const y = interpolate(Easing.in(Easing.quad)(t), [0, 1], [-400, yEnd]);
    const rot = (random(`q${i}`) - 0.5) * 50;
    const sq = t >= 1 ? 1 : 1.08;
    tiles.push(<Tile key={i} src={thumb(dir, i, thumbs)} w={300} style={{ left: x, top: y, transform: `rotate(${rot}deg) scale(${sq})` }} />);
  }
  return <>{tiles}</>;
};

export const ThumbWall: React.FC<ThumbWallProps> = ({ variant, count, cutout, thumbDir, thumbs, children }) => {
  const f = useCurrentFrame();
  const push = interpolate(f, [0, 90], [1.0, 1.08]);
  return (
    <AbsoluteFill style={{ background: L.bg, overflow: 'hidden' }}>
      <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 45%, ${L.glow[0]} 0%, transparent 60%)` }} />
      {variant === 'burst' && <Burst n={count} dir={thumbDir} thumbs={thumbs} />}
      {variant === 'mosaic' && <Mosaic n={count} dir={thumbDir} thumbs={thumbs} />}
      {variant === 'avalanche' && <Avalanche n={count} dir={thumbDir} thumbs={thumbs} />}
      {/* darken the wall right around him so his face reads */}
      <AbsoluteFill style={{ background: 'radial-gradient(ellipse 34% 60% at 50% 62%, rgba(10,10,12,0.72) 0%, rgba(10,10,12,0.25) 60%, transparent 85%)', zIndex: 500 }} />
      <AbsoluteFill style={{ zIndex: 600, transform: `scale(${push})`, transformOrigin: '50% 30%' }}>
        {/* The animatic supplies its current pencil drawing; standalone previews keep the cutout (2026-11-08). */}
        {children ?? (cutout ? <Img src={staticFile(cutout)} style={{ position: 'absolute', height: H * 1.25, left: '50%', bottom: -H * 0.12, transform: 'translateX(-50%)',
          filter: `drop-shadow(0 0 28px ${L.glow[0]}) drop-shadow(0 0 2px rgba(255,220,170,0.6))` }} /> : null)}
      </AbsoluteFill>
      <AbsoluteFill style={{ background: 'radial-gradient(ellipse at center, transparent 55%, rgba(0,0,0,0.55) 100%)', zIndex: 700 }} />
    </AbsoluteFill>
  );
};
