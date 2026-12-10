import fs from 'node:fs';
import path from 'node:path';
import { cacheDir, getKey } from '../../../lib/env.mjs';

export const DEFAULT_FONTS = { display: 'Anton', marker: 'Permanent Marker', sans: 'Figtree' };

export const fontDir = () => getKey('THUMB_FONT_DIR', path.join(cacheDir(null), 'fonts'));

export function cssUrl(family, weight = 400) {
  const fam = String(family).trim().replace(/\s+/g, '+');
  return `https://fonts.googleapis.com/css2?family=${fam}${weight === 400 ? '' : `:wght@${weight}`}&display=swap`;
}

export function ttfFrom(css) {
  const m = String(css).match(/url\((https:[^)]+\.(?:ttf|otf))\)/i);
  return m ? m[1] : null;
}

const fileName = (family, weight) => `${String(family).replace(/[^A-Za-z0-9]+/g, '')}-${weight}.ttf`;

export async function ensureFont(family, weight = 400) {
  const file = path.join(fontDir(), fileName(family, weight));
  if (fs.existsSync(file) && fs.statSync(file).size > 1000) return file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const r = await fetch(cssUrl(family, weight), { headers: { 'User-Agent': 'publicist-fonts' }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`Google Fonts does not know "${family}" at weight ${weight} (HTTP ${r.status}); fix thumbnails.fonts in brand.yaml`);
  const url = ttfFrom(await r.text());
  if (!url) throw new Error(`Google Fonts sent no TTF for "${family}"; put a TTF at ${file} by hand`);
  const f = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!f.ok) throw new Error(`could not download the font "${family}" (HTTP ${f.status})`);
  fs.writeFileSync(`${file}.part`, Buffer.from(await f.arrayBuffer()));
  fs.renameSync(`${file}.part`, file);
  return file;
}

export async function thumbFonts(names = {}) {
  const n = { ...DEFAULT_FONTS, ...names };
  return {
    display: await ensureFont(n.display, 400),
    marker: await ensureFont(n.marker, 400),
    sans: await ensureFont(n.sans, 700),
    sans_bold: await ensureFont(n.sans, 800),
  };
}
