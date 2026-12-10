// logo-check.mjs: is a logo file really a logo? A logo in the brand's logo folder can go on screen with nobody looking
// at it first, so the file is opened and its pixels are read: a real PNG, big enough to draw, a sane shape, not
// empty and not one flat block of colour (what an error page or a missing image comes out as).
import zlib from 'node:zlib';

/** Decode an 8 bit RGB or RGBA PNG that is not interlaced (what Playwright writes). Returns { w, h, ch, data } or null. */
export function decodePng(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 60 || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) return null;
  let pos = 8, w = 0, h = 0, depth = 0, type = 0, lace = 0;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos), kind = buf.toString('latin1', pos + 4, pos + 8);
    if (kind === 'IHDR') { w = buf.readUInt32BE(pos + 8); h = buf.readUInt32BE(pos + 12); depth = buf[pos + 16]; type = buf[pos + 17]; lace = buf[pos + 20]; }
    if (kind === 'IDAT') idat.push(buf.subarray(pos + 8, pos + 8 + len));
    if (kind === 'IEND') break;
    pos += 12 + len;
  }
  const ch = type === 6 ? 4 : type === 2 ? 3 : 0;
  if (!w || !h || depth !== 8 || !ch || lace) return null;
  let raw;
  try { raw = zlib.inflateSync(Buffer.concat(idat)); } catch { return null; }
  const stride = w * ch;
  if (raw.length < (stride + 1) * h) return null;
  const data = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? data[dst + x - ch] : 0, b = y ? data[dst + x - stride] : 0, c = x >= ch && y ? data[dst + x - stride - ch] : 0;
      let v = raw[src + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      data[dst + x] = v & 255;
    }
  }
  return { w, h, ch, data };
}

/** { ok, why?, w, h, ink }: ink is the share of the picture that is drawn on. */
export function pngLooksLikeLogo(buf) {
  const img = decodePng(buf);
  if (!img) return { ok: false, why: 'not a PNG picture (an error page, or a format that cannot be read)' };
  const { w, h, ch, data } = img;
  if (w < 80 || h < 24) return { ok: false, why: `too small to draw (${w}x${h})`, w, h };
  if (w / h > 12 || h / w > 4) return { ok: false, why: `an odd shape for a logo (${w}x${h})`, w, h };
  let ink = 0;
  const colours = new Set();
  const n = w * h, step = Math.max(1, Math.floor(n / 40000));
  let seen = 0;
  for (let p = 0; p < n; p += step) {
    seen++;
    const o = p * ch, alpha = ch === 4 ? data[o + 3] : 255;
    if (alpha < 40) continue;
    ink++;
    colours.add(((data[o] >> 4) << 8) | ((data[o + 1] >> 4) << 4) | (data[o + 2] >> 4));
  }
  const share = ink / seen;
  if (share < 0.01) return { ok: false, why: 'the picture is empty', w, h, ink: share };
  if (colours.size < 2 && share > 0.97) return { ok: false, why: 'the picture is one flat block of colour', w, h, ink: share };
  return { ok: true, w, h, ink: +share.toFixed(3) };
}
