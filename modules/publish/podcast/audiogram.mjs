#!/usr/bin/env node
/**
 * audiogram.mjs: turn an audio only episode into a YouTube video: a still card (the episode's thumbnail or
 * any 1920x1080 image), an animated waveform, and, when you give it who spoke when, a soft glow on the side
 * of the card where that host's face is. For episodes with no video (an old episode, an audio only show).
 *
 *   audiogram.mjs --audio EP.flac --card card.png [--client <slug>] [--turns speakers.json] [--config audiogram.json]
 *                 [--color "#E0A526"] [--limit SECONDS] [--out PATH]
 *
 * --card     the picture the whole video sits on (make one with the thumbnails module, or drop in your own).
 *            The waveform is drawn over it, so leave a clear band for it (by default the middle of the frame).
 * --turns    { ok: true, turns: [{ speaker, start, end }] } from any speaker separation tool. A wrong glow is
 *            worse than none: with no turns, or ok: false, the same render runs without the glow.
 * --config   the layout as JSON, laid over the defaults below: where the waveform goes and, for the glow,
 *            where each host's face is on the card and which speaker label is which side.
 * --color    the waveform and glow colour; default the brand's accent colour (brand.colors.accent).
 * --limit    render only the first N seconds, to check a sample before the full render.
 *
 * ffmpeg notes: overlay "enable" expressions break past about 150 flat "+" terms, so each side's turns are a
 * balanced tree passed through a filter file (-/filter_complex, ffmpeg 7 or newer). showwaves draws on a
 * transparent background, so it overlays directly. The still loops at 30 fps and the length is set to the exact
 * audio length, so the end is clean. Prints the path of the video.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { cacheDir, tool, wantsHelp, clientSlug, loadProject, projectGet } from '../../../lib/env.mjs';

const USAGE = 'usage: audiogram.mjs --audio EP.mp3 --card card.png [--client <slug>] [--turns speakers.json] [--config layout.json] [--color "#RRGGBB"] [--limit SEC] [--out PATH]';
const WORK_DIR = path.join(cacheDir(), 'audiogram');
const argv = process.argv.slice(2);
function flag(name, def) {
  const i = argv.findIndex(x => x === `--${name}` || x.startsWith(`--${name}=`));
  if (i === -1) return def;
  const a = argv[i];
  if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  const next = argv[i + 1];
  return next != null && !next.startsWith('--') ? next : true;
}
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });

export const DEFAULT_LAYOUT = {
  wave: { x: 510, y: 440, w: 900, h: 200 },
  glow: {
    left: { cx: 300, cy: 500, rx: 400, ry: 440 },
    right: { cx: 1620, cy: 500, rx: 400, ry: 440 },
    ringStart: 32, ringPeak: 50, ringEnd: 74, ringAlpha: 0.5, fillAlpha: 0.14, blurPx: 26,
  },
  speakers: { left: 'host_a', right: 'host_b' },
};

/** "#E0A526" -> { hex: "0xE0A526", rgb: "224,165,38" } */
export function colorOf(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) throw new Error(`--color "${hex}" must look like #E0A526`);
  const n = parseInt(m[1], 16);
  return { hex: `0x${m[1].toUpperCase()}`, rgb: `${n >> 16},${(n >> 8) & 255},${n & 255}` };
}
export function balancedSum(terms) {
  if (terms.length === 1) return terms[0];
  const mid = Math.ceil(terms.length / 2);
  return `(${balancedSum(terms.slice(0, mid))}+${balancedSum(terms.slice(mid))})`;
}
export function enableExpr(turns, speaker, limit) {
  const terms = turns.filter(t => t.speaker === speaker && (!limit || t.start < limit)).map(t => `between(t,${t.start},${limit ? Math.min(t.end, limit) : t.end})`);
  return terms.length ? balancedSum(terms) : null;
}

async function glowImages(layout, rgb) {
  const dir = path.join(WORK_DIR, 'glow');
  const tag = Buffer.from(JSON.stringify([layout.glow, rgb])).toString('base64url').slice(0, 24);
  const left = path.join(dir, `left-${tag}.png`), right = path.join(dir, `right-${tag}.png`);
  if (fs.existsSync(left) && fs.existsSync(right)) return { left, right };
  fs.mkdirSync(dir, { recursive: true });
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const g = layout.glow;
  for (const [side, out] of [['left', left], ['right', right]]) {
    const s = g[side];
    await page.setContent(`<body style="margin:0;width:1920px;height:1080px;background:transparent">
      <div style="position:absolute;left:${s.cx - s.rx}px;top:${s.cy - s.ry}px;width:${s.rx * 2}px;height:${s.ry * 2}px;
        background:radial-gradient(ellipse at center, rgba(${rgb},${g.fillAlpha}) 0%, rgba(${rgb},${g.fillAlpha}) ${g.ringStart}%,
          rgba(${rgb},${g.ringAlpha}) ${g.ringPeak}%, rgba(${rgb},0) ${g.ringEnd}%); filter:blur(${g.blurPx}px)"></div></body>`);
    await page.screenshot({ path: out, omitBackground: true });
  }
  await browser.close();
  return { left, right };
}

async function main() {
  const audio = flag('audio'), card = flag('card');
  if (!audio || audio === true || !card || card === true) throw new Error(USAGE);
  for (const f of [audio, card]) if (!fs.existsSync(f)) throw new Error(`file not found: ${f}`);
  fs.mkdirSync(WORK_DIR, { recursive: true });
  const user = flag('config') && flag('config') !== true ? JSON.parse(fs.readFileSync(flag('config'), 'utf8')) : {};
  const layout = { wave: { ...DEFAULT_LAYOUT.wave, ...(user.wave || {}) }, glow: { ...DEFAULT_LAYOUT.glow, ...(user.glow || {}) }, speakers: { ...DEFAULT_LAYOUT.speakers, ...(user.speakers || {}) } };
  let colorHex = flag('color');
  if (!colorHex || colorHex === true) { const slug = clientSlug(argv); colorHex = slug ? projectGet(await loadProject(slug), 'brand.colors.accent', '#FFFFFF') : '#FFFFFF'; }
  const color = colorOf(colorHex);
  const limit = flag('limit') && flag('limit') !== true ? Number(flag('limit')) : null;
  const duration = Number(run(tool('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', audio]).trim());
  const renderDur = limit ? Math.min(limit, duration) : duration;

  let leftExpr = null, rightExpr = null;
  const turnsFile = flag('turns');
  if (turnsFile && turnsFile !== true) {
    try {
      const report = JSON.parse(fs.readFileSync(turnsFile, 'utf8'));
      if (report.ok && Array.isArray(report.turns)) { leftExpr = enableExpr(report.turns, layout.speakers.left, limit); rightExpr = enableExpr(report.turns, layout.speakers.right, limit); }
      else process.stderr.write('rendering WITHOUT the glow: the speaker report says ok: false\n');
      if (report.ok && !leftExpr && !rightExpr) process.stderr.write(`rendering WITHOUT the glow: no turns are labelled "${layout.speakers.left}" or "${layout.speakers.right}" (set speakers in --config)\n`);
    } catch (e) { process.stderr.write(`rendering WITHOUT the glow: ${e.message.split('\n')[0]}\n`); }
  }
  const glow = (leftExpr || rightExpr) ? await glowImages(layout, color.rgb) : null;

  const w = layout.wave;
  const lines = [`[1:a]asplit[a1][aout];`, `[a1]showwaves=s=${w.w}x${w.h}:mode=cline:rate=30:scale=sqrt:colors=${color.hex}:draw=full,format=rgba[wave];`, `[0:v]scale=1920:1080,setsar=1[base];`];
  let cur = 'base';
  if (glow && leftExpr) { lines.push(`[${cur}][2:v]overlay=0:0:format=auto:enable='${leftExpr}'[g1];`); cur = 'g1'; }
  if (glow && rightExpr) { lines.push(`[${cur}][3:v]overlay=0:0:format=auto:enable='${rightExpr}'[g2];`); cur = 'g2'; }
  lines.push(`[${cur}][wave]overlay=x=${w.x}:y=${w.y}:format=auto[v]`);
  const base = path.basename(audio).replace(/\.[a-z0-9]+$/i, '');
  const graph = path.join(WORK_DIR, `${base}-graph.txt`);
  fs.writeFileSync(graph, lines.join('\n'));
  const out = flag('out') && flag('out') !== true ? flag('out') : path.join(path.dirname(path.resolve(audio)), `${base}-audiogram${limit ? '-sample' : ''}.mp4`);
  const inputs = ['-framerate', '30', '-loop', '1', '-i', card, '-i', audio, ...(glow ? ['-i', glow.left, '-i', glow.right] : [])];
  process.stderr.write(`rendering ${renderDur.toFixed(0)} s${glow ? ' with the speaker glow' : ' (waveform only)'}...\n`);
  run(tool('ffmpeg'), ['-y', '-v', 'error', ...inputs, '-/filter_complex', graph, '-map', '[v]', '-map', '[aout]',
    '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'stillimage', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', '-t', String(renderDur), out], { stdio: ['ignore', 'inherit', 'inherit'] });
  const meta = JSON.parse(run(tool('ffprobe'), ['-v', 'error', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', out]));
  const outDur = Number(meta.format.duration);
  if (Math.abs(outDur - renderDur) > 1) throw new Error(`the video is ${outDur.toFixed(1)} s, expected ${renderDur.toFixed(1)} s`);
  process.stderr.write(`ok: ${meta.streams[0].width}x${meta.streams[0].height}, ${outDur.toFixed(1)} s, ${(fs.statSync(out).size / 1e6).toFixed(0)} MB\n`);
  console.log(out);
}

if (wantsHelp(argv)) console.log(USAGE);
else if (process.argv[1] && process.argv[1].endsWith('audiogram.mjs')) main().catch(e => { console.error(`error: ${e.message}`); process.exit(1); });
