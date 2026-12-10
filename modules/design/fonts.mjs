#!/usr/bin/env node
/**
 * fonts.mjs: the brand's fonts, from Google Fonts (all open licence: OFL or Apache).
 *
 * A designed post must never render in a fallback face. Two ways to get the real one:
 *   1. fetched once to this computer (best: renders work offline and never wait on the network);
 *   2. loaded by URL from Google Fonts while the page renders (works when you are online).
 *
 *   fonts.mjs fetch --client <slug>          download every face the brand names into the cache
 *   fonts.mjs fetch "Fraunces" "Inter"       download these families
 *   fonts.mjs css --client <slug>            print the CSS the build would use (local when fetched)
 *   fonts.mjs status --client <slug>         which families are on this computer
 *
 * Files land in <cache>/fonts/<family-slug>/ (cache: SOCIAL_MACHINE_CACHE_DIR, default ~/.cache/social-machine).
 * Only the latin subset is kept. The build embeds fetched fonts into the batch page, so the page
 * and the zip of it travel with their fonts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cacheDir, clientSlug, loadProject, wantsHelp } from '../../lib/env.mjs';
import { designOf, fontRoles } from './brand.mjs';

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const OTHER_SUBSETS = /^(latin-ext|cyrillic|cyrillic-ext|greek|greek-ext|vietnamese|math|symbols|hebrew|arabic|devanagari|thai|khmer|korean|japanese|chinese-[a-z]+|tamil|bengali|gujarati|telugu|kannada|malayalam|gurmukhi|sinhala|oriya|lao|tibetan|ethiopic|armenian|georgian|emoji|music)$/;

export const fontSlug = (family) => String(family).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const fontDir = () => path.join(cacheDir(null), 'fonts');
const sheetPath = (family) => path.join(fontDir(), `${fontSlug(family)}.css`);
const SYSTEM = new Set(['system-ui', 'serif', 'sans-serif', 'monospace', 'georgia', 'arial', 'helvetica', 'times new roman', '-apple-system']);
export const isSystemFont = (f) => SYSTEM.has(String(f).toLowerCase());

/** The families a brand uses, unique, system faces left out. */
export function brandFamilies(d) {
  const r = fontRoles(d.fonts);
  return [...new Set([r.display, r.label, r.text].filter(Boolean).map(String))].filter((f) => !isSystemFont(f));
}

/** The Google Fonts css2 URL that loads these families (every weight a variable face offers, plus italics). */
export function googleCssUrl(families) {
  const q = families.map((f) => `family=${encodeURIComponent(f).replace(/%20/g, '+')}:ital,wght@0,400;0,500;0,600;0,700;0,800;1,400`).join('&');
  return `https://fonts.googleapis.com/css2?${q}&display=block`;
}

// Google answers 400 when a family lacks a weight we asked for, so try the richest spec first, then simpler ones.
const SPECS = ['ital,wght@0,100..900;1,100..900', 'wght@100..900', 'ital,wght@0,400;0,500;0,600;0,700;0,800;0,900;1,400', 'wght@400;500;600;700;800;900', 'wght@400;700', 'wght@400;500;600;700', 'wght@400', ''];

/** Download one family (latin subset) and write <cache>/fonts/<slug>.css with file:// sources. */
export async function fetchFamily(family, { log = () => {} } = {}) {
  let css = null, used = null;
  for (const spec of SPECS) {
    const url = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, '+')}${spec ? `:${spec}` : ''}&display=block`;
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (res.ok) { css = await res.text(); used = spec; break; }
  }
  if (!css) throw new Error(`Google Fonts has no family called "${family}" (check the spelling on fonts.google.com)`);
  const dir = path.join(fontDir(), fontSlug(family));
  fs.mkdirSync(dir, { recursive: true });
  const blocks = [...css.matchAll(/(?:\/\*\s*([\w-]+)\s*\*\/\s*)?@font-face\s*{([^}]*)}/g)].map((m) => ({ subset: m[1] || null, body: m[2] }));
  const out = [];
  for (const b of blocks.filter((x) => !x.subset || !OTHER_SUBSETS.test(x.subset))) {
    const weight = /font-weight:\s*([^;]+)/.exec(b.body)?.[1]?.trim() || '400';
    const style = /font-style:\s*([^;]+)/.exec(b.body)?.[1]?.trim() || 'normal';
    const stretch = /font-stretch:\s*([^;]+)/.exec(b.body)?.[1]?.trim();
    const src = /url\(([^)]+)\)\s*format\(['"]?([\w-]+)['"]?\)/.exec(b.body);
    if (!src) continue;
    const url = src[1].replace(/['"]/g, ''), fmt = src[2];
    const file = path.join(dir, `${fontSlug(family)}-${weight.replace(/\s+/g, '_')}-${style}.${fmt === 'truetype' ? 'ttf' : fmt}`);
    if (!fs.existsSync(file)) {
      const f = await fetch(url.startsWith('//') ? `https:${url}` : url, { headers: { 'User-Agent': UA } });
      if (!f.ok) throw new Error(`font file ${f.status} for ${family}`);
      fs.writeFileSync(file, Buffer.from(await f.arrayBuffer()));
    }
    out.push(`@font-face{font-family:"${family}";font-style:${style};font-weight:${weight};${stretch ? `font-stretch:${stretch};` : ''}font-display:block;src:url("${path.basename(file)}") format("${fmt}")}`);
  }
  if (!out.length) throw new Error(`no latin faces came back for "${family}"`);
  fs.writeFileSync(sheetPath(family), `/* Google Fonts (open licence): ${family} ${used || ''} */\n${out.join('\n')}\n`);
  log(`${family}: ${out.length} face(s) saved`);
  return sheetPath(family);
}

/** True when every family is on this computer. */
export const haveLocal = (families) => families.every((f) => fs.existsSync(sheetPath(f)));

/**
 * The CSS that loads the families. With embed: the fetched faces as data: URLs (the page carries
 * its own fonts). Families that are not fetched come from Google Fonts by URL.
 * Returns { css, links: [url], local: [family], remote: [family] }.
 */
export function fontCss(families, { embed = true } = {}) {
  const local = [], remote = [], parts = [];
  for (const fam of families) {
    const sheet = sheetPath(fam);
    if (!fs.existsSync(sheet)) { remote.push(fam); continue; }
    local.push(fam);
    const dir = path.join(fontDir(), fontSlug(fam));
    let css = fs.readFileSync(sheet, 'utf8');
    css = css.replace(/url\("([^"]+)"\)/g, (m, f) => {
      const p = path.join(dir, f);
      if (!fs.existsSync(p)) return m;
      if (!embed) return `url("file://${p}")`;
      const mime = p.endsWith('.woff2') ? 'font/woff2' : p.endsWith('.woff') ? 'font/woff' : 'font/ttf';
      return `url("data:${mime};base64,${fs.readFileSync(p).toString('base64')}")`;
    });
    parts.push(css);
  }
  return { css: parts.join('\n'), links: remote.length ? [googleCssUrl(remote)] : [], local, remote };
}

async function main() {
  const argv = process.argv.slice(2);
  const USAGE = 'usage: fonts.mjs fetch|css|status [--client <slug>] ["Family" ...]';
  if (wantsHelp(argv) || !argv[0]) { console.log(USAGE); process.exit(argv[0] ? 0 : 2); }
  const cmd = argv[0];
  const named = argv.slice(1).filter((a, i, all) => !a.startsWith('--') && all[i - 1] !== '--client');
  let families = named;
  if (!families.length) {
    const slug = clientSlug(argv);
    if (!slug) { console.error('name the families, or pass --client <slug>'); process.exit(2); }
    families = brandFamilies(designOf(await loadProject(slug)));
  }
  if (cmd === 'fetch') {
    let bad = 0;
    for (const f of families) { try { await fetchFamily(f, { log: (m) => console.log(m) }); } catch (e) { bad++; console.error(`${f}: ${e.message}`); } }
    console.log(bad ? `${bad} famil${bad === 1 ? 'y' : 'ies'} failed` : `fonts ready in ${fontDir()}`);
    process.exit(bad ? 1 : 0);
  }
  if (cmd === 'status') { for (const f of families) console.log(`${fs.existsSync(sheetPath(f)) ? 'on this computer' : 'not fetched     '}  ${f}`); return; }
  if (cmd === 'css') { const r = fontCss(families, { embed: false }); console.log(r.css); for (const l of r.links) console.log(`/* by URL: ${l} */`); return; }
  console.error(USAGE); process.exit(2);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(`[fonts] ${e.message}`); process.exit(1); });
