// sync.mjs: line up two cameras by their sound (pure functions, tested in test/sync.test.mjs).
// Both cameras hear the same room, so the same claps, words and laughs show up in both audio tracks. A coarse pass
// correlates the loudness envelopes (100 samples a second, robust to two different microphones), then a fine pass
// correlates the raw audio within 60 ms of that answer. Offset convention: a sound at time t in B is heard at
// t + offset in A (so B's frame for A time T is at T - offset).

/** In place iterative radix 2 FFT on separate real and imaginary arrays (length a power of two). */
export function fft(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (2 * Math.PI / len) * (inverse ? 1 : -1);
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

/** Full cross correlation c[k] = sum_n a[n + k] * b[n] for k in [-(len b - 1), len a - 1], via FFT. Returns {c, zero}. */
export function xcorr(a, b) {
  let n = 1; while (n < a.length + b.length) n <<= 1;
  const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
  ar.set(a); br.set(b);
  fft(ar, ai); fft(br, bi);
  // A * conj(B)
  for (let i = 0; i < n; i++) { const r = ar[i] * br[i] + ai[i] * bi[i]; const im = ai[i] * br[i] - ar[i] * bi[i]; ar[i] = r; ai[i] = im; }
  fft(ar, ai, true);
  // lags 0..len a-1 sit at 0.., negative lags wrap to the end
  const zero = b.length - 1;
  const c = new Float64Array(a.length + b.length - 1);
  for (let k = -(b.length - 1); k < a.length; k++) c[k + zero] = ar[(k + n) % n];
  return { c, zero };
}

function zeroMean(x) {
  let m = 0; for (const v of x) m += v; m /= x.length || 1;
  const y = new Float64Array(x.length); for (let i = 0; i < x.length; i++) y[i] = x[i] - m;
  return y;
}

/** Loudness envelope: mean absolute amplitude per block (sr / rate samples), then the first difference (onsets). */
export function envelope(x, sr, rate = 100) {
  const step = Math.max(1, Math.round(sr / rate));
  const n = Math.floor(x.length / step);
  const e = new Float64Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let j = i * step; j < (i + 1) * step; j++) s += Math.abs(x[j]); e[i] = s / step; }
  const d = new Float64Array(n);
  for (let i = 1; i < n; i++) d[i] = Math.max(0, e[i] - e[i - 1]);
  return d;
}

/** Peak of a correlation inside [lo, hi] lags, with its sharpness (peak over the spread of every other lag). */
function peak(c, zero, lo, hi) {
  let best = -Infinity, at = 0;
  for (let k = Math.max(lo, -zero); k <= Math.min(hi, c.length - 1 - zero); k++) if (c[k + zero] > best) { best = c[k + zero]; at = k; }
  let s = 0, s2 = 0, n = 0;
  for (let k = Math.max(lo, -zero); k <= Math.min(hi, c.length - 1 - zero); k++) { if (Math.abs(k - at) < 5) continue; s += c[k + zero]; s2 += c[k + zero] ** 2; n++; }
  const mean = n ? s / n : 0, sd = n ? Math.sqrt(Math.max(1e-12, s2 / n - mean * mean)) : 1;
  return { at, value: best, z: (best - mean) / sd };
}

/**
 * Offset of B against A in seconds (a sound at t in B is at t + offset in A), plus a confidence (z score of the
 * envelope peak; above about 8 is a sure match, under 5 means the two files do not share a sound, e.g. two takes).
 * a, b: mono samples at `sr`. maxLag: seconds to search either way.
 */
export function findOffset(a, b, sr, { maxLag = 600, envRate = 100 } = {}) {
  const ea = envelope(a, sr, envRate), eb = envelope(b, sr, envRate);
  const { c, zero } = xcorr(zeroMean(ea), zeroMean(eb));
  const L = Math.round(maxLag * envRate);
  const coarse = peak(c, zero, -L, L);
  // fine pass on the raw audio, +-60 ms around the coarse answer
  const center = Math.round((coarse.at / envRate) * sr), win = Math.round(0.06 * sr);
  const za = zeroMean(a), zb = zeroMean(b);
  let best = -Infinity, at = center;
  // direct sums over a limited window (the overlap of the two, capped at 20 s of audio) keep this cheap
  const span = Math.min(za.length, zb.length, 20 * sr);
  for (let k = center - win; k <= center + win; k++) {
    let s = 0;
    const n0 = Math.max(0, -k), n1 = Math.min(zb.length, za.length - k, n0 + span);
    for (let n = n0; n < n1; n += 2) s += za[n + k] * zb[n];
    if (s > best) { best = s; at = k; }
  }
  return { offset: +(at / sr).toFixed(4), coarse: +(coarse.at / envRate).toFixed(3), confidence: +coarse.z.toFixed(2), synced: coarse.z >= 6 };
}

/** Decode little endian 16 bit PCM (a Buffer) into Float32 samples in -1..1. */
export function pcm16(buf) {
  const n = Math.floor(buf.length / 2), x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = buf.readInt16LE(i * 2) / 32768;
  return x;
}
