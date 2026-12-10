#!/usr/bin/env node
/**
 * bundle.mjs: turn a rendered batch into something a person can hand over or post by hand, and into
 * the cards the review gate shows.
 *
 *   node bundle.mjs <batchDir> [--render <batchDir>/render] [--out <batchDir>/bundle] [--zip] [--gate <gateDir>]
 *
 * Writes, from concepts.json and the render folder ig-render.mjs made:
 *   bundle/README.txt                       what is in here and the order to post it
 *   bundle/01-<id>/                         one folder per post: image.png, slide-01.png.., or video.mp4 + cover.png
 *   bundle/01-<id>/caption.txt              the caption, the keyword sentence, the hashtag line
 *   bundle/01-<id>/alt.txt                  alt text: the words on each image, then each picture's alt
 *   bundle/gate-items.json                  creatives[] entries for the gate's data.json (kind ig-image,
 *                                           ig-carousel or reel; assets named as copied by --gate)
 *   bundle.zip                              with --zip (the system zip command)
 * With --gate, the assets are copied into the gate folder too, so `gate.mjs check` finds them.
 * Nothing is posted or uploaded.
 */
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { join, resolve, basename } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { wantsHelp } from '../../lib/env.mjs';
import { parseLines, KIND_OF, GATE_KIND } from './words.mjs';
import { loadBatch } from './build.mjs';

const arg = (name, def) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : def; };
const pad = (n) => String(n).padStart(2, '0');

/** The caption file: the caption, then the keyword sentence, then the hashtags on one line. */
export function captionText(p) {
  const kw = p.keyword ? (p.keywordLine || `Comment ${String(p.keyword).toUpperCase()} and I will send it to you.`) : '';
  const tags = (p.hashtags || []).map((t) => (String(t).startsWith('#') ? t : `#${t}`)).join(' ');
  return [String(p.caption || '').trim(), kw, tags].filter(Boolean).join('\n\n') + '\n';
}

/** Alt text per image: the words a viewer reads, then what the picture shows. */
export function altText(p) {
  return (p.units || []).map((u, i) => {
    const words = parseLines(u.text).map((l) => l.text).join(' ');
    const band = u.band ? ` ${u.band.label || ''}: ${u.band.figure || ''}.` : '';
    const pic = u.picture && u.picture.alt ? ` Picture: ${u.picture.alt}.` : '';
    return `${p.units.length > 1 ? `${p.format === 'reel' ? 'Scene' : 'Slide'} ${i + 1}: ` : ''}${words}${band}${pic}`.trim();
  }).join('\n') + '\n';
}

export function bundle(batchDir, { render = join(batchDir, 'render'), out = join(batchDir, 'bundle'), zip = false, gate = null } = {}) {
  const pieces = loadBatch(batchDir);
  const manifest = JSON.parse(readFileSync(join(render, 'manifest.json'), 'utf8'));
  mkdirSync(out, { recursive: true });
  if (gate) mkdirSync(gate, { recursive: true });
  const items = [], readme = [`Designed posts (${pieces.length})`, '', 'One folder per post, in posting order. Each has the files, caption.txt and alt.txt.', ''];
  pieces.forEach((p, n) => {
    const m = manifest.find((x) => x.id === p.id);
    if (!m) throw new Error(`${p.id} is not in ${join(render, 'manifest.json')} (render it first: scripts/ig-render.mjs)`);
    const kind = KIND_OF[p.format], folder = join(out, `${pad(n + 1)}-${p.id}`);
    mkdirSync(folder, { recursive: true });
    const names = kind === 'reel' ? ['video.mp4'] : m.files.length > 1 ? m.files.map((_, i) => `slide-${pad(i + 1)}.png`) : ['image.png'];
    m.files.forEach((f, i) => copyFileSync(join(render, f), join(folder, names[i])));
    if (m.cover) copyFileSync(join(render, m.cover), join(folder, 'cover.png'));
    writeFileSync(join(folder, 'caption.txt'), captionText(p));
    writeFileSync(join(folder, 'alt.txt'), altText(p));
    const assets = m.files.map((f) => f);
    if (gate) for (const f of [...m.files, ...(m.cover ? [m.cover] : [])]) copyFileSync(join(render, f), join(gate, basename(f)));
    items.push({
      id: p.id, kind: GATE_KIND[kind], assets, ...(m.cover ? { cover: m.cover } : {}), ...(m.duration ? { duration: m.duration } : {}),
      label: p.label || p.id, caption: captionText(p).trim(), captionShape: p.captionShape || null,
      ...(p.keyword ? { keyword: p.keyword } : {}), alt: altText(p).trim(), aha: p.aha || '',
    });
    readme.push(`${pad(n + 1)}  ${p.id}  (${kind}${m.files.length > 1 ? `, ${m.files.length} slides` : ''}${m.duration ? `, ${m.duration} s` : ''})  ${p.label || ''}`);
  });
  readme.push('', 'Reels: upload video.mp4 and choose cover.png as the cover. Carousels: keep the slide order.', 'Paste caption.txt as the caption and alt.txt into the advanced alt text field.');
  writeFileSync(join(out, 'README.txt'), readme.join('\n') + '\n');
  writeFileSync(join(out, 'gate-items.json'), JSON.stringify(items, null, 2) + '\n');
  let zipPath = null;
  if (zip) { zipPath = resolve(out) + '.zip'; execFileSync('zip', ['-qr', zipPath, basename(out)], { cwd: resolve(out, '..') }); }
  return { out, items, zip: zipPath };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2];
  if (wantsHelp() || !dir || !existsSync(dir)) { console.log('usage: node bundle.mjs <batchDir> [--render dir] [--out dir] [--zip] [--gate gateDir]'); process.exit(dir ? 1 : 0); }
  const r = bundle(dir, { render: arg('--render', join(dir, 'render')), out: arg('--out', join(dir, 'bundle')), zip: process.argv.includes('--zip'), gate: arg('--gate', null) });
  console.log(`${r.items.length} post(s) in ${r.out}${r.zip ? `\n${r.zip}` : ''}\ngate cards: ${join(r.out, 'gate-items.json')}`);
}
