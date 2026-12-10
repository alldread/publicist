// frame.mjs: framing math for the bases (pure; test/frame.test.mjs).
// Every base is cut from the source with one crop and one scale, centred on the speaker's face where the shape allows.

/** The size of each output's base for a look. Long form is always 1920x1080. */
export function baseSize(look, kind) {
  if (kind === 'long') return { w: 1920, h: 1080 };
  if (['studio', 'loft', 'gallery', 'paper', 'ink', 'split'].includes(look)) return { w: 1620, h: 1920, srcW: 1620 };   // the stage look's wide source (stage.srcW)
  if (look === 'letterbox') return { w: 1080, h: 810 };   // the bars look: a 4:3 face centred crop between black bars
  return { w: 1080, h: 1920 };   // fullframe
}

const even = (n) => Math.max(2, Math.round(n / 2) * 2);

/**
 * Crop of a W x H source to fill w x h, centred on the face (fx, fy in source pixels; null = the middle).
 * A vertical source going into a wide frame is fitted over a blurred copy of itself instead (no 3x zoom).
 * Returns {mode, cw, ch, cx, cy, vf} where vf is the ffmpeg filter chain (no fps / format).
 */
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
  // when height is cut, keep the face about 40 percent down the frame
  const cy = Math.round(Math.max(0, Math.min(H - ch, fy - ch * 0.4)));
  const vf = `${cw === W && ch === H ? '' : `crop=${cw}:${ch}:${cx}:${cy},`}scale=${w}:${h}:flags=lanczos`;
  return { mode: 'crop', cw, ch, cx, cy, vf };
}

/**
 * Where the face lands in the output frame: its centre (the stage look's faceX / faceY; a wide vertical base is drawn
 * centred in the 1080 frame, so frameW shifts it) and, when the face size is known, their head box with the hair
 * [x, y, w, h] (YuNet's face box grown 20 percent each side, 80 percent of a face up for the hair, 65 down).
 */
export function faceInFrame(crop, out, face, frameW = out.w) {
  if (!face || crop.mode !== 'crop') return null;
  const s = out.w / crop.cw, shift = (out.w - frameW) / 2;
  const x = (face.x - crop.cx) * s - shift, y = (face.y - crop.cy) * s;
  const r = { x: Math.round(x), y: Math.round(y) };
  if (face.w > 0 && face.h > 0) r.box = [Math.round(x - face.w * s * 0.6), Math.round(y - face.h * s * 0.8), Math.round(face.w * s * 1.2), Math.round(face.h * s * 1.45)];
  return r;
}
