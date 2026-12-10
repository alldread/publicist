#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { PLUGIN_ROOT, tool, wantsHelp } from '../../lib/env.mjs';
import { readStarter, starterNames } from './look.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const USAGE = `usage: look-demo.mjs [--starter ${starterNames().join('|')}] [--out <dir>] [--skip-clip]
Renders one designed post, one carousel slide, one reel frame, one clip frame and one thumbnail in a starter look,
for a throwaway brand made from the example brand, all outside the repository.`;
const argv = process.argv.slice(2);
if (wantsHelp(argv)) { console.log(USAGE); process.exit(0); }
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const starter = opt('starter', 'bright');
const out = path.resolve(opt('out', fs.mkdtempSync(path.join(os.tmpdir(), `look-demo-${starter}-`))));
if (path.resolve(out).startsWith(PLUGIN_ROOT + path.sep)) { console.error('error: keep demo output out of the repository'); process.exit(2); }
const SLUG = `look-demo-${starter}`;
const home = path.join(out, 'home');
const brandDir = path.join(home, 'projects', SLUG);
fs.mkdirSync(path.join(brandDir, 'look'), { recursive: true });

const s = readStarter(starter);
const data = YAML.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'projects', 'example', 'brand.yaml'), 'utf8'));
const sug = s.data.suggest || {};
data.slug = SLUG;
data.brand = { ...data.brand, look: 'look', colors: { ...data.brand.colors, ...(sug.brand?.colors || {}) }, fonts: { ...data.brand.fonts, ...(sug.brand?.fonts || {}) } };
data.design = { ...data.design, reels: { ...data.design.reels, ...(sug.design?.reels || {}) } };
data.thumbnails = { ...data.thumbnails, ...(sug.thumbnails || {}) };
if (s.data.frames) data.clips = { ...data.clips, frame_vertical: Object.keys(s.data.frames)[0] };
fs.writeFileSync(path.join(brandDir, 'brand.yaml'), YAML.stringify(data));
fs.writeFileSync(path.join(brandDir, 'look', 'look.yaml'), `starter: ${starter}\n`);
fs.copyFileSync(path.join(PLUGIN_ROOT, 'projects', 'example', 'voice.md'), path.join(brandDir, 'voice.md'));
const env = { ...process.env, PUBLICIST_HOME: home };
const run = (args, opts = {}) => execFileSync(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', ...opts });
const shown = [];

const posts = path.join(out, 'posts');
fs.mkdirSync(path.join(posts, 'art'), { recursive: true });
run([path.join(HERE, 'examples', 'art.mjs'), posts]);
const templates = Object.keys(s.data.posts?.templates || {});
const look = (s.data.posts?.looks || ['poster'])[0];
const pieces = [
  { id: 'p-price', format: 'portrait', look, label: 'still', aha: 'Pricing by feel cost us $3,500 in one May.',
    units: [{ kicker: 'Spring pricing', text: 'We priced by feel / and lost $3,500 / in one May.', payoff: 'lost $3,500', picture: { src: 'art/seedling.svg', place: 'bottom', alt: 'A seedling in a clay pot' } }] },
  { id: 'k-margin', format: 'carousel', look, label: 'carousel', aha: 'A 20% discount on a $20 flat cuts the profit from $9 to $5.',
    units: [
      { text: 'A 20% sale / looks like a small cut.', payoff: 'a small cut', ...(templates[0] ? { template: templates[0] } : {}) },
      { text: 'The profit on a $20 flat / fell from $9 to $5.', layout: 'band', band: { label: 'Profit on each flat', figure: '$9 to $5' }, payoff: '$9 to $5' },
    ] },
  { id: 'r-may', format: 'reel', look, label: 'reel', aha: 'The busiest May made the least money.',
    units: [
      { text: '# My busiest May / made the least money.', payoff: 'made the least money.', graphic: { kind: 'count', label: 'May profit', from: 9000, to: 5500 }, hold: 1500 },
      { text: 'We sold 100 more flats / and kept $3,500 less.', payoff: '$3,500 less.', graphic: { kind: 'bar', label: 'Profit kept', to: 61, goal: 100, goalLabel: 'last May' }, hold: 1500 },
    ] },
];
fs.writeFileSync(path.join(posts, 'concepts.json'), JSON.stringify({ pieces }, null, 1));
run([path.join(HERE, 'fonts.mjs'), 'fetch', '--client', SLUG]);
run([path.join(HERE, 'build.mjs'), posts, '--client', SLUG]);
run([path.join(PLUGIN_ROOT, 'scripts', 'ig-render.mjs'), path.join(posts, 'index.html'), '--client', SLUG]);
for (const f of fs.readdirSync(path.join(posts, 'render')).filter((f) => /\.(png)$/i.test(f))) shown.push(path.join(posts, 'render', f));
for (const f of fs.readdirSync(path.join(posts, 'render')).filter((f) => /\.mp4$/i.test(f))) {
  const still = path.join(posts, 'render', f.replace(/\.mp4$/, '-frame.png'));
  execFileSync(tool('ffmpeg'), ['-y', '-v', 'error', '-ss', '2.4', '-i', path.join(posts, 'render', f), '-frames:v', '1', still]);
  shown.push(still);
}

const { chromium } = await import('playwright');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
const figure = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1080" viewBox="0 0 900 1080"><g fill="#3A4150"><circle cx="450" cy="330" r="150"/><path d="M130 1080c0-260 140-430 320-430s320 170 320 430z"/></g><path d="M330 300q120-120 240 0" fill="none" stroke="#2A2F3A" stroke-width="40"/></svg>`;
await page.setViewportSize({ width: 900, height: 1080 });
await page.setContent(`<html><body style="margin:0;background:transparent">${figure}</body></html>`);
const cut = path.join(out, 'stand-in-cutout.png');
await page.screenshot({ path: cut, omitBackground: true });

const clipDir = path.join(out, 'clip');
fs.mkdirSync(clipDir, { recursive: true });
if (!argv.includes('--skip-clip')) {
  const bg = path.join(clipDir, 'bg.png');
  await page.setViewportSize({ width: 1080, height: 1920 });
  await page.setContent(`<html><body style="margin:0;width:1080px;height:1920px;background:linear-gradient(180deg,#8FA6B8,#C9B79C);display:flex;align-items:flex-end;justify-content:center">${figure.replace('width="900" height="1080"', 'width="1080" height="1296"')}</body></html>`);
  await page.screenshot({ path: bg });
  const base = path.join(clipDir, 'base.mp4');
  execFileSync(tool('ffmpeg'), ['-y', '-v', 'error', '-loop', '1', '-i', bg, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '4', '-r', '30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', base]);
  const said = 'We priced by feel and lost money every May'.split(' ');
  const words = said.map((w, i) => ({ word: w, start: +(0.2 + i * 0.32).toFixed(2), end: +(0.48 + i * 0.32).toFixed(2) }));
  const plan = { slug: `${SLUG}-clip`, base, duration: 4, fps: 30, look: 'fullframe', hook: { text: 'We priced by *feel*', holdS: 4, pos: 'center', bg: 'gradient' }, words, captions: { size: 72, perGroup: 3 }, cues: [], track: null };
  fs.writeFileSync(path.join(clipDir, 'plan.edit.json'), JSON.stringify(plan));
  const frame = path.join(clipDir, 'clip-frame.png');
  run([path.join(PLUGIN_ROOT, 'modules', 'studio', 'render.mjs'), path.join(clipDir, 'plan.edit.json'), '--still', '1.4', '--out', frame, '--client', SLUG], { env: { ...env, PUBLICIST_FRAME: data.clips.frame_vertical } });
  shown.push(frame);
}

const thumbStyle = (data.thumbnails.styles || []).find((x) => !['scene', 'board', 'proof', 'list'].includes(x));
if (thumbStyle) {
  const thumb = path.join(out, 'thumb.jpg');
  run([path.join(PLUGIN_ROOT, 'modules', 'thumbnails', 'template.mjs'), '--client', SLUG, '--style', thumbStyle, '--person', cut, '--words', 'STOP PRICING|BY *FEEL*', '--out', thumb]);
  shown.push(thumb);
}
await browser.close();
console.log(`brand: ${brandDir}\n${shown.join('\n')}`);
