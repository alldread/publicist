#!/usr/bin/env node
/**
 * fetch-fonts.mjs: download the brand's Google Fonts once into the cache's public folder (paths.mjs), so a
 * render needs no network. No font file ever lands in the repo.
 *
 *   node fetch-fonts.mjs [--client <slug>] [--family "Name"]...
 *
 * Takes every family brand.fonts names (hook, caption, body, display, mono, slides), the studio's defaults and the
 * kit's own faces, asks Google Fonts (free, open licence) for each, saves the woff2 files and writes
 * fonts/fonts.css with FONTDIR/ in place of the folder (src/fonts.ts swaps it for the served path).
 * Only Google Fonts: a face Google does not serve is reported and left to the browser's fallback.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { wantsHelp, clientSlug, loadProject, projectGet } from '../../lib/env.mjs';
import { publicRoot } from './paths.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(publicRoot(), 'fonts');
const argv = process.argv.slice(2);
if (wantsHelp(argv)) { console.log('usage: fetch-fonts.mjs [--client <slug>] [--family "Name"]...'); process.exit(0); }

const { DEFAULT_FONTS } = await import(pathToFileURL(path.join(HERE, 'src', 'theme.js')).href);
const families = new Set([...Object.values(DEFAULT_FONTS), 'Bricolage Grotesque', 'Geist', 'Geist Mono', 'Space Mono']);
const slug = clientSlug(argv);
if (slug) {
  const pj = await loadProject(slug);
  for (const v of Object.values(projectGet(pj, 'brand.fonts', {}) || {})) if (typeof v === 'string' && /^[A-Za-z0-9 ]+$/.test(v)) families.add(v.trim());
}
argv.forEach((a, i) => { if (a === '--family' && argv[i + 1]) families.add(argv[i + 1]); });

// a current desktop browser's user agent gets woff2 back
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const AXES = [':ital,wght@0,100..900;1,100..900', ':wght@100..900', ':ital,wght@0,400;0,700;1,400;1,700', ':wght@400;700', ''];
fs.mkdirSync(OUT, { recursive: true });
const blocks = [];
const missing = [];
for (const fam of families) {
  let css = '';
  for (const ax of AXES) {
    const r = await fetch(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(fam).replace(/%20/g, '+')}${ax}&display=block`, { headers: { 'user-agent': UA } }).catch(() => null);
    if (r && r.ok) { css = await r.text(); break; }
  }
  if (!css) { missing.push(fam); continue; }
  const urls = [...new Set([...css.matchAll(/url\((https:[^)]+)\)/g)].map((m) => m[1]))];
  for (const u of urls) {
    const name = `${fam.replace(/\W+/g, '-').toLowerCase()}-${crypto.createHash('sha1').update(u).digest('hex').slice(0, 10)}.woff2`;
    const file = path.join(OUT, name);
    if (!fs.existsSync(file)) {
      const r = await fetch(u, { headers: { 'user-agent': UA } });
      if (!r.ok) throw new Error(`font download failed (${r.status}): ${fam}`);
      fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    }
    css = css.split(u).join(`FONTDIR/${name}`);
  }
  blocks.push(`/* ${fam} */\n${css}`);
}
fs.writeFileSync(path.join(OUT, 'fonts.css'), blocks.join('\n'));
console.log(`fonts: ${families.size - missing.length} families saved to ${OUT}${missing.length ? `; not on Google Fonts: ${missing.join(', ')}` : ''}`);
