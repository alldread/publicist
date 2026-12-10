// Fonts: every family the brand names (brand.fonts), the plan's style block, and the few the kit uses itself.
// All of them are Google Fonts (open licence). Two ways in, tried in this order:
//   1. fonts/fonts.css in the served public folder, written by `node fetch-fonts.mjs --client <slug>` (the files are downloaded once, so a
//      render needs no network). Its urls start with FONTDIR/, replaced here with the public fonts folder.
//   2. Google's own css2 address, fetched by the render browser (needs the network).
// When neither works the browser's fallback face is used and the render still finishes (and says so in the log).
import { staticFile } from 'remotion';
import { FONT_FAMILIES } from './theme';

const KIT_FAMILIES = ['Bricolage Grotesque', 'Geist', 'Geist Mono', 'Space Mono'];   // the slide face and the typed lines
const loaded = new Set<string>();
let pending: Promise<unknown> = Promise.resolve();   // every load so far: a later caller waits for the earlier ones too
let localCss: Promise<string> | null = null;

function inject(css: string, id: string) {
  if (typeof document === 'undefined' || document.getElementById(id)) return;
  const el = document.createElement('style');
  el.id = id;
  el.textContent = css;
  document.head.appendChild(el);
}

async function local(): Promise<string> {
  if (!localCss) {
    localCss = fetch(staticFile('fonts/fonts.css'))
      .then((r) => (r.ok ? r.text() : ''))
      .then((t) => { const css = t.split('FONTDIR/').join(staticFile('fonts/')); if (css) inject(css, 'sm-fonts-local'); return css; })
      .catch(() => '');
  }
  return localCss;
}

// Google answers 400 when a family lacks an axis or a weight asked for, so ask from the richest to the plainest
const AXES = [':ital,wght@0,100..900;1,100..900', ':wght@100..900', ':ital,wght@0,400;0,700;1,400;1,700', ':wght@400;700', ''];
async function google(family: string): Promise<boolean> {
  const fam = encodeURIComponent(family).replace(/%20/g, '+');
  for (const ax of AXES) {
    try {
      const r = await fetch(`https://fonts.googleapis.com/css2?family=${fam}${ax}&display=block`);
      if (!r.ok) continue;
      inject(await r.text(), `sm-font-${family.replace(/\W+/g, '-')}`);
      return true;
    } catch { continue; }   // a 400 has no CORS header, so the browser reports it as a network error: try the next axes
  }
  return false;
}

const timeout = <T,>(p: Promise<T>, ms: number, v: T) => Promise.race([p, new Promise<T>((res) => setTimeout(() => res(v), ms))]);

/** Load every family the render needs. extra: more family names (a plan's style block). Never rejects. */
export function ensureFonts(extra: (string | null | undefined)[] = []): Promise<unknown> {
  const want = [...new Set([...Object.values(FONT_FAMILIES), ...KIT_FAMILIES, ...extra].filter((x): x is string => Boolean(x)))].filter((f) => !loaded.has(f));
  if (!want.length) return pending;
  want.forEach((f) => loaded.add(f));
  const run = async () => {
    const css = await local();
    const missing = want.filter((f) => !css.includes(`'${f}'`) && !css.includes(`"${f}"`) && !css.includes(`family: ${f};`));
    const got = await Promise.all(missing.map((f) => google(f)));
    const failed = missing.filter((_, i) => !got[i]);
    if (failed.length) console.warn(`[fonts] not loaded (fallback face used): ${failed.join(', ')}. Run fetch-fonts.mjs for an offline copy.`);
    // ask the browser to actually fetch each face at the weights the layers use
    await Promise.all(want.flatMap((f) => ['400', '700', '900', 'italic 700'].map((w) => document.fonts.load(`${w} 40px '${f}'`).catch(() => null))));
  };
  pending = Promise.all([pending, timeout(run(), 25000, undefined)]);
  return pending;
}
