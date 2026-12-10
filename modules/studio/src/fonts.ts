import { staticFile } from 'remotion';
import { FONT_FAMILIES } from './theme';

const KIT_FAMILIES = ['Bricolage Grotesque', 'Geist', 'Geist Mono', 'Space Mono'];
const loaded = new Set<string>();
let pending: Promise<unknown> = Promise.resolve();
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

const AXES = [':ital,wght@0,100..900;1,100..900', ':wght@100..900', ':ital,wght@0,400;0,700;1,400;1,700', ':wght@400;700', ''];
async function google(family: string): Promise<boolean> {
  const fam = encodeURIComponent(family).replace(/%20/g, '+');
  for (const ax of AXES) {
    try {
      const r = await fetch(`https://fonts.googleapis.com/css2?family=${fam}${ax}&display=block`);
      if (!r.ok) continue;
      inject(await r.text(), `sm-font-${family.replace(/\W+/g, '-')}`);
      return true;
    } catch { continue; }
  }
  return false;
}

const timeout = <T,>(p: Promise<T>, ms: number, v: T) => Promise.race([p, new Promise<T>((res) => setTimeout(() => res(v), ms))]);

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
    await Promise.all(want.flatMap((f) => ['400', '700', '900', 'italic 700'].map((w) => document.fonts.load(`${w} 40px '${f}'`).catch(() => null))));
  };
  pending = Promise.all([pending, timeout(run(), 25000, undefined)]);
  return pending;
}
