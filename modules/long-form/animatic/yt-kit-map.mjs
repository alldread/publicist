/**
 * yt-kit-map.mjs: the kit graphics of a YouTube video. Turns a video's timed cues (the shapes yt-animatic.mjs builds from
 * the script's [EDITOR: ...] lines) into kit pieces (the studio's src/youtube/kit), picks a look for each, and plans the
 * camera (punch ins, sliding the speaker aside for a card).
 *
 * The defaults (the method in rules/youtube-visuals.md):
 *  - the lower third is always glass
 *  - two looks alternate by chapter "to break it up", for cards beside the speaker and full screen cuts alike
 *    (kit.json "looks": ["night", "paper"] by default; "look" pins one look for the whole video)
 *  - every chart is an option, chosen by what is being said
 *  - every video gets the lower third and punch ins
 *  - the speaker framed centered with the head where it belongs; when a card shows they slide over and stay balanced
 *  - the swish sound only on the screenshot swoosh
 * Per video changes live in <videoDir>/kit.json: { "override": { "G02": {kit cue fields} }, "waterfall": {...} }.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cacheDir, tool } from '../../../lib/env.mjs';

// line icons by what a list item says (one drawing style, kit/icons.ts)
const ICON_WORDS = [
  [/financ|loan|bank|lend|debt|note|factor/i, 'bank'], [/price|negotiab|haggle|offer|tag/i, 'tag'], [/asset|inventor|equipment|box|stock/i, 'box'],
  [/staff|employee|team|people|family|customer|tenure|partner/i, 'people'], [/contract|agreement|document|tax|return|paper|listing/i, 'doc'],
  [/year|month|day|time|clock|wait|tenure/i, 'clock'], [/profit|cash|money|\$|pay|revenue|retire/i, 'coins'], [/supplier|vendor|ship|truck/i, 'truck'],
  [/grow|scale|multiple|x\b|ebitda/i, 'chart'], [/deal|seller|buyer|trade|commit/i, 'handshake'], [/house|home|key|own/i, 'key'],
];
export function iconFor(text) {
  for (const [re, name] of ICON_WORDS) if (re.test(text)) return name;
  return 'check';
}

// icons made by yt-icons.mjs: <videoDir>/icons.json maps each list item to an icon in <cache>/yt-icons
export const ICON_CACHE = () => path.join(cacheDir(null), 'yt-icons');
export function customIcon(icons, text) {
  const hit = (icons || []).find((x) => x.item === text);
  if (!hit) return undefined;
  const f = path.join(ICON_CACHE(), `${hit.name}.json`);
  if (!fs.existsSync(f)) return undefined;
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  return { transform: j.transform, paths: j.paths, viewBox: j.viewBox };
}

export function imageSize(f) {
  try { const [w, h] = execFileSync(tool('ffprobe'), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f]).toString().trim().split(',').map(Number); return w && h ? [w, h] : null; } catch { return null; }
}
const ALL_ICONS = ['bank', 'tag', 'box', 'people', 'doc', 'clock', 'coins', 'truck', 'chart', 'handshake', 'key', 'check'];
const SHIFT = -420;          // the head moves this far left while a card sits on the right (centers the speaker in the room left)
const BESIDE_KINDS = new Set(['number', 'deal', 'iconlist', 'photo', 'progress', 'swoosh-beside']);

/** cues: timed round 1 cues; opts.kit: the video's kit.json; opts.duration: the read's length. */
export function toKit(cues, opts = {}) {
  const kit = opts.kit || {};
  const ov = kit.override || {};
  const sorted = [...cues].sort((a, b) => a.t0 - b.t0);
  let chapter = 0;
  const out = [];
  for (const c of sorted) {
    // the intro map lists every part ("there's three steps to this...") and comes before the real Part 1 card: it is
    // the roadmap, drawn as the whole list, and it does not start a chapter (a chapter card on the roadmap line read as
    // a random graphic)
    const overview = c.kind === 'map' && (c.tiles || []).length > 1 && sorted.some((o) => o !== c && o.kind === 'map' && o.t0 > c.t0 && (o.active || 1) === (c.active || 1));
    if (c.kind === 'map' && !overview) chapter = c.active || chapter + 1;
    const looks = Array.isArray(kit.looks) && kit.looks.length ? kit.looks : ['night', 'paper'];
    const fullLook = looks[chapter % looks.length];   // chapters alternate: before chapter 1 and even ones the first look, odd ones the second
    let k;
    switch (c.kind) {
      case 'wall': k = { kind: 'wall', placement: 'full', data: { variant: c.variant || 'burst', count: c.count || 349, thumbDir: 'assets/wall-thumbs' } }; break;
      case 'number': k = { kind: 'number', data: { value: c.value, label: c.label } }; break;
      case 'list': {
        // no icon twice in one list: a repeat takes the next built in icon nobody in the list uses yet
        const used = new Set();
        const items = (c.items || []).map((it) => {
          let icon = iconFor(it.text);
          if (used.has(icon)) icon = ALL_ICONS.find((x) => !used.has(x)) || icon;
          used.add(icon);
          return { text: it.text, at: it.at, icon, custom: customIcon(opts.icons, it.text) };
        });
        k = { kind: 'iconlist', data: { title: c.title, eyebrow: c.placement === 'full' ? 'The list' : undefined, items } }; break;
      }
      case 'deal': k = { kind: 'deal', data: { title: c.title, rows: c.rows } }; break;
      case 'math': k = { kind: 'math', data: { items: c.items } }; break;
      case 'keyline': k = { kind: 'keyline', data: { text: c.text } }; break;
      case 'compare': k = { kind: 'compare', data: { left: c.left, right: c.right, rightAt: c.rightAt } }; break;
      case 'map': k = overview ? { kind: 'chapter', data: { overview: true, tiles: c.tiles } } : { kind: 'chapter', data: { n: c.active, title: (c.tiles || [])[(c.active || 1) - 1] || '', tiles: c.tiles } }; break;
      case 'story': k = { kind: 'photo', data: { src: c.src, label: c.label } }; break;
      case 'proof': {
        // a real page: the window shows a band of the screenshot around the circled line, which the highlighter marks
        const size = imageSize(opts.dir ? path.join(opts.dir, c.src) : c.src);
        if (!size) { k = { kind: 'photo', data: { src: c.src, label: c.label } }; break; }
        const [w, h] = size;
        // the highlight: the exact box of the words being read when page-shot.mjs --quote recorded them (its .json sidecar),
        // none for circle=none, else the cue's circle (fractions of the picture). A marker covers words only.
        let hl = null;
        const sidecar = (opts.dir ? path.join(opts.dir, c.src) : c.src).replace(/\.(png|jpe?g)$/i, '.json');
        if (c.circle !== 'none' && fs.existsSync(sidecar)) {
          const j = JSON.parse(fs.readFileSync(sidecar, 'utf8')); const q = j.quote || (j.meta && j.meta.quote);
          if (q && q.words && q.words.length) {
            // one stroke per line of words (a heading that wraps gets two strokes, not one block over the gap)
            const lines = [];
            for (const b of q.words.map((x) => x.box)) {
              const ln = lines.find((l) => Math.abs(l[1] - b[1]) < b[3] * 0.5);
              if (ln) { const x1 = Math.max(ln[0] + ln[2], b[0] + b[2]), y1 = Math.max(ln[1] + ln[3], b[1] + b[3]); ln[0] = Math.min(ln[0], b[0]); ln[1] = Math.min(ln[1], b[1]); ln[2] = x1 - ln[0]; ln[3] = y1 - ln[1]; }
              else lines.push([...b]);
            }
            hl = lines;
          }
        }
        if (!hl && Array.isArray(c.circle)) { const [fx, fy, fw, fh] = c.circle; hl = [[fx * w, fy * h, fw * w, fh * h].map(Math.round)]; }
        const bandH = Math.min(h, Math.round(w * 0.55)), cy = hl ? (Math.min(...hl.map((b) => b[1])) + Math.max(...hl.map((b) => b[1] + b[3]))) / 2 : bandH / 2;
        const top = Math.max(0, Math.min(h - bandH, Math.round(cy - bandH * 0.45)));
        k = { kind: 'swoosh', data: { src: c.src, imgW: w, crop: [0, top, w, bandH], highlight: hl, url: c.label, chip: c.label } };
        break;
      }
      case 'lowerthird': k = { kind: 'lowerthird', data: { name: c.name, line: c.line } }; break;
      case 'terminal': k = { kind: 'terminal', data: { lines: c.lines } }; break;
      case 'pipeline': k = { kind: 'pipeline', data: { items: c.items } }; break;
      case 'strip': k = { kind: 'strip', data: { items: c.items } }; break;
      default: continue;
    }
    let cue = { id: c.id, t0: c.t0, duration: c.duration, placement: c.placement, ...k };
    // the waterfall: a deal card whose title starts "Layer N" becomes the same chart, built one layer further
    const layer = kit.waterfall && /^Layer\s+(\d+)/i.exec(c.title || '');
    if (layer && c.kind === 'deal') {
      const n = Number(layer[1]);
      cue = { ...cue, kind: 'waterfall', placement: 'full', duration: Math.max(c.duration, 4.2), data: { ...kit.waterfall, upto: n } };
    }
    if (ov[c.id]) cue = { ...cue, ...ov[c.id], data: { ...cue.data, ...(ov[c.id].data || {}) } };
    // glass is only for the lower third; everything else, beside the speaker or full screen, takes its chapter's look.
    // kit.json "look" pins one look for a whole video
    cue.look = kit.look ? (cue.look || kit.look) : cue.kind === 'lowerthird' ? 'glass' : (cue.look || fullLook);
    cue.sfx = cue.kind === 'swoosh';
    cue.fps = 30;
    out.push(cue);
  }
  return out;
}

/**
 * The camera: slide aside while a card sits beside the speaker, and punch in on emphasis about 1.5 times a minute (the
 * outlier videos measured 1.7 a minute): only on the face (no graphic up or about to come), at a breath, held 4 to
 * 7 s, alternating a tight cut (1.3x) and a closer one (1.45x), with a slow push on the longer stretches.
 */
export function planCamera(kitCues, heard, duration) {
  const shift = [], zoom = [];
  const busy = kitCues.map((c) => [c.t0, c.t0 + c.duration, c.placement]);
  const beside = busy.filter(([, , p]) => p === 'beside').sort((a, b) => a[0] - b[0]);
  // merge beside cards that overlap or sit within 1.2 s of each other into one stretch, so the speaker slides aside once
  // and never back to the middle under a card (two back to back cards once put the second over the face)
  const spans = [];
  for (const [a, b] of beside) {
    const s0 = Math.max(0, a - 0.15), last = spans[spans.length - 1];
    if (last && s0 - last[1] < 1.2) last[1] = Math.max(last[1], b); else spans.push([s0, b]);
  }
  for (const [a, b] of spans) { shift.push({ t: a, v: SHIFT }); shift.push({ t: b, v: 0 }); }
  const sh = shift;
  const freeAt = (t0, t1) => !busy.some(([a, b, p]) => p !== 'lower' && a < t1 + 0.6 && b > t0 - 0.3);
  let last = -20, n = 0;
  for (let i = 0; i < heard.length - 1; i++) {
    const t = heard[i + 1].start;
    if (t - last < 30 || t < 12 || t > duration - 10) continue;
    if (heard[i + 1].start - heard[i].end < 0.25) continue;            // a breath
    // hold to the next breath after 4 s, at most 7 s
    let j = i + 1; while (j < heard.length - 1 && (heard[j].end - t < 4 || heard[j + 1].start - heard[j].end < 0.25) && heard[j].end - t < 7) j++;
    const end = heard[j].end + 0.1;
    if (!freeAt(t, end)) continue;
    const push = n % 3 === 2;
    zoom.push(push ? { t, v: 1.18, push: end - t } : { t, v: n % 2 ? 1.45 : 1.3 });
    zoom.push({ t: end, v: 1 });
    last = end; n++;
  }
  return { shift: sh, zoom };
}
