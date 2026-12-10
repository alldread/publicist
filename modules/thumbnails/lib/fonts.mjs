// fonts.mjs: the thumbnail fonts, fetched from Google Fonts (all SIL Open Font License) into the cache the first time.
// Nothing is bundled in the repo. The css2 API answers a plain (non browser) client with TTF links, which PIL reads.
// Defaults: Anton for the big scene words, Permanent Marker for the board handwriting, Figtree 700 and 800 for the
// cards and lists. A brand changes them in brand.yaml (thumbnails.fonts); any Google Fonts family name works.
import fs from 'node:fs';
import path from 'node:path';
import { cacheDir, getKey } from '../../../lib/env.mjs';

export const DEFAULT_FONTS = { display: 'Anton', marker: 'Permanent Marker', sans: 'Figtree' };

export const fontDir = () => getKey('THUMB_FONT_DIR', path.join(cacheDir(null), 'fonts'));

/** The css2 address for one family at one weight. */
export function cssUrl(family, weight = 400) {
  const fam = String(family).trim().replace(/\s+/g, '+');
  return `https://fonts.googleapis.com/css2?family=${fam}${weight === 400 ? '' : `:wght@${weight}`}&display=swap`;
}

/** The first TTF/OTF link in a css2 answer (null when the answer only has woff2). */
export function ttfFrom(css) {
  const m = String(css).match(/url\((https:[^)]+\.(?:ttf|otf))\)/i);
  return m ? m[1] : null;
}

const fileName = (family, weight) => `${String(family).replace(/[^A-Za-z0-9]+/g, '')}-${weight}.ttf`;

/** One family at one weight as a local TTF path, downloaded once. */
export async function ensureFont(family, weight = 400) {
  const file = path.join(fontDir(), fileName(family, weight));
  if (fs.existsSync(file) && fs.statSync(file).size > 1000) return file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const r = await fetch(cssUrl(family, weight), { headers: { 'User-Agent': 'social-machine-fonts' }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`Google Fonts does not know "${family}" at weight ${weight} (HTTP ${r.status}); fix thumbnails.fonts in brand.yaml`);
  const url = ttfFrom(await r.text());
  if (!url) throw new Error(`Google Fonts sent no TTF for "${family}"; put a TTF at ${file} by hand`);
  const f = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!f.ok) throw new Error(`could not download the font "${family}" (HTTP ${f.status})`);
  fs.writeFileSync(`${file}.part`, Buffer.from(await f.arrayBuffer()));
  fs.renameSync(`${file}.part`, file);
  return file;
}

/** Every font the thumbnail tools need: {display, marker, sans, sans_bold} as TTF paths (THUMB_FONTS for the python tools). */
export async function thumbFonts(names = {}) {
  const n = { ...DEFAULT_FONTS, ...names };
  return {
    display: await ensureFont(n.display, 400),
    marker: await ensureFont(n.marker, 400),
    sans: await ensureFont(n.sans, 700),
    sans_bold: await ensureFont(n.sans, 800),
  };
}
