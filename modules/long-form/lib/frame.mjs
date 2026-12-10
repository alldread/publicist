export function baseSize(look, kind) {
  if (kind === 'long') return { w: 1920, h: 1080 };
  if (['studio', 'loft', 'gallery', 'paper', 'ink', 'split'].includes(look)) return { w: 1620, h: 1920, srcW: 1620 };
  if (look === 'letterbox') return { w: 1080, h: 810 };
  return { w: 1080, h: 1920 };
}

const even = (n) => Math.max(2, Math.round(n / 2) * 2);

export function cropFor(src, out, face = null) {
  const { w: W, h: H } = src, { w, h } = out;
  const fx = face && Number.isFinite(face.x) ? face.x : W / 2, fy = face && Number.isFinite(face.y) ? face.y : H * 0.4;
  if (H > W * 1.05 && w / h > 1.5) {
    const vf = `split[a][b];[a]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},gblur=sigma=40,eq=brightness=-0.08[bg];[b]scale=${w}:${h}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2`;
    return { mode: 'fit', cw: W, ch: H, cx: 0, cy: 0, vf };
  }
  let cw, ch;
  if (W / H > w / h) { ch = H; cw = Math.min(W, even((H * w) / h)); } else { cw = W; ch = Math.min(H, even((W * h) / w)); }
  const cx = Math.round(Math.max(0, Math.min(W - cw, fx - cw / 2)));
  const cy = Math.round(Math.max(0, Math.min(H - ch, fy - ch * 0.4)));
  const vf = `${cw === W && ch === H ? '' : `crop=${cw}:${ch}:${cx}:${cy},`}scale=${w}:${h}:flags=lanczos`;
  return { mode: 'crop', cw, ch, cx, cy, vf };
}

export function faceInFrame(crop, out, face, frameW = out.w) {
  if (!face || crop.mode !== 'crop') return null;
  const s = out.w / crop.cw, shift = (out.w - frameW) / 2;
  const x = (face.x - crop.cx) * s - shift, y = (face.y - crop.cy) * s;
  const r = { x: Math.round(x), y: Math.round(y) };
  if (face.w > 0 && face.h > 0) r.box = [Math.round(x - face.w * s * 0.6), Math.round(y - face.h * s * 0.8), Math.round(face.w * s * 1.2), Math.round(face.h * s * 1.45)];
  return r;
}
