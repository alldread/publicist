import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cacheDir, tool } from '../../../lib/env.mjs';

export const WPS = 155 / 60;
const TOOLS = ['map', 'list', 'number', 'deal', 'math', 'keyline', 'proof', 'story', 'compare', 'lowerthird', 'terminal', 'pipeline', 'strip', 'wall'];
const PLACEMENTS = ['full', 'beside', 'lower'];
const FULL_TOOLS = new Set(['map', 'math', 'keyline', 'proof', 'story', 'compare', 'terminal', 'pipeline', 'strip', 'wall']);

const norm = (w) => String(w).toLowerCase().replace(/[^a-z0-9$%]/g, '');
export const words = (s) => String(s).split(/\s+/).map(norm).filter(Boolean);

function readScript(md) {
  const lines = String(md).split('\n');
  let on = false;
  const spoken = [];
  const cues = [];
  const sections = [];
  const scenes = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (/^##\s+HOOK/i.test(line)) { on = true; sections.push({ title: 'Hook', at: spoken.length }); continue; }
    if (/^##\s+(SKELETON|DESCRIPTION|Editor Notes)/i.test(line)) { on = false; continue; }
    if (!on) continue;
    let m;
    if ((m = line.match(/^\[EDITOR:\s*SCENE\s+(\d+)\b/i))) { scenes.push({ n: Number(m[1]), at: spoken.length }); continue; }
    if ((m = line.match(/^##\s+(?:SECTION\s+\d+:\s*)?(.*)/i))) { sections.push({ title: m[1].replace(/\(.*?\)/g, '').trim(), at: spoken.length }); continue; }
    if ((m = line.match(/^\[EDITOR:\s*(G\d+\s*·.*)\]\s*$/i))) { cues.push({ raw: m[1], at: spoken.length }); continue; }
    if (/^\[(EDITOR|SPEAKER|NOTE)/i.test(line) || /^>/.test(line) || /^#/.test(line) || !line) continue;
    spoken.push(...words(line.replace(/\*\*[^*]+:\*\*/g, '')));
  }
  return { spoken, cues, sections, scenes };
}

export function planScenes(md) { return readScript(md).scenes; }

function findPhrase(spoken, phrase, from, span = 140) {
  const p = words(phrase);
  if (!p.length) return -1;
  for (let i = from; i < Math.min(spoken.length, from + span); i++) {
    if (p.every((w, k) => spoken[i + k] === w)) return i;
  }
  return -1;
}

export function parseCue(raw) {
  const f = String(raw).split(/\s+·\s+/).map((s) => s.trim());
  const id = (f.shift() || '').toUpperCase();
  if (!/^G\d+$/.test(id)) throw new Error(`bad cue id in "${raw}"`);
  const [tool, place] = (f.shift() || '').toLowerCase().split(/\s+/);
  if (!TOOLS.includes(tool)) throw new Error(`${id}: unknown tool "${tool}"`);
  if (place && !PLACEMENTS.includes(place)) throw new Error(`${id}: unknown placement "${place}"`);
  let anchor = null;
  if (f[0] && /^on\s+"/i.test(f[0])) anchor = f.shift().replace(/^on\s+"|"$/gi, '');
  const payload = f.join(' · ');
  const parts = payload.split(/\s+\|\s+/).map((s) => s.trim()).filter((s) => s.length);
  return { id, tool, placement: place || null, anchor, parts };
}

const itemAnchor = (s) => { const m = s.match(/\s*~"([^"]+)"\s*$/); return m ? { text: s.slice(0, m.index).trim(), anchor: m[1] } : { text: s, anchor: null }; };

export function planScript(md, opts = {}) {
  const wps = opts.wps || WPS;
  const { spoken, cues: rawCues, sections } = readScript(md);
  const errors = [];
  const out = [];
  let mapTiles = null;
  for (const rc of rawCues) {
    let c;
    try { c = parseCue(rc.raw); } catch (e) { errors.push(e.message); continue; }
    let w0 = rc.at;
    if (c.anchor) {
      let hit = findPhrase(spoken, c.anchor, rc.at);
      const before = rc.at - words(c.anchor).length;
      if (c.tool === 'wall' && before >= 0 && findPhrase(spoken.slice(0, rc.at), c.anchor, before, 1) === before) hit = before;
      if (hit < 0) errors.push(`${c.id}: anchor "${c.anchor}" not found in the next lines`); else w0 = hit;
    }
    const t0 = w0 / wps;
    const timed = (list, step = 1.6) => list.map((s, i) => {
      const { text, anchor } = itemAnchor(s);
      let at = 0.4 + i * step;
      let w = null;
      if (anchor) {
        const hit = findPhrase(spoken, anchor, w0, 220);
        if (hit < 0) errors.push(`${c.id}: item anchor "${anchor}" not found`); else { at = Math.max(0.25, (hit - w0) / wps); w = hit; }
      }
      return w == null ? { text, at: +at.toFixed(2) } : { text, at: +at.toFixed(2), w };
    });
    const p = { id: c.id, kind: c.tool, t0: +t0.toFixed(2), anchor: c.anchor, w0 };
    switch (c.tool) {
      case 'wall': {
        const variant = c.parts[0] || 'burst', count = Number(c.parts[1] || 349);
        if (!['burst', 'mosaic', 'avalanche'].includes(variant)) errors.push(`${c.id}: wall variant must be burst, mosaic or avalanche`);
        if (!Number.isSafeInteger(count) || count < 1) errors.push(`${c.id}: wall count must be a positive integer`);
        Object.assign(p, { variant, count, duration: 2.5 });
        break;
      }
      case 'keyline': Object.assign(p, { text: c.parts.join(' '), duration: 2.6 }); break;
      case 'number': Object.assign(p, { value: c.parts[0], label: c.parts[1] || '', duration: 3.6 }); break;
      case 'story': Object.assign(p, { src: c.parts[0], label: c.parts[1] || '', duration: 3.0 }); break;
      case 'proof': {
        const circ = c.parts.find((x) => /^circle=/.test(x));
        const nums = circ ? circ.slice(7).split(',').map(Number) : null;
        Object.assign(p, { src: c.parts[0], label: c.parts.filter((x, i) => i > 0 && !/^circle=/.test(x))[0] || '', circle: circ === 'circle=none' ? 'none' : nums && nums.length === 4 ? nums : null, circleAt: 0.9, duration: 5.0 });
        break;
      }
      case 'compare': Object.assign(p, { left: { title: c.parts[0], line: c.parts[2] || '' }, right: { title: c.parts[1], line: c.parts[3] || '' }, rightAt: 1.4, duration: 4.5 }); break;
      case 'lowerthird': Object.assign(p, { name: c.parts[0], line: c.parts[1] || '', duration: 4.5 }); break;
      case 'map': {
        const n = Number(c.parts[0]);
        if (c.parts.length > 1) mapTiles = c.parts.slice(1);
        if (!mapTiles) errors.push(`${c.id}: the first map cue must list its tiles`);
        Object.assign(p, { active: n || 1, tiles: mapTiles || [], duration: out.some((x) => x.kind === 'map') ? 2.6 : 3.2 });
        break;
      }
      case 'list': {
        const [title, ...items] = c.parts;
        p.title = title; p.items = timed(items, 1.6);
        p.duration = +(Math.max(...p.items.map((x) => x.at), 0) + 1.8).toFixed(2);
        break;
      }
      case 'math': {
        const items = c.parts.filter((x) => !/^title=/.test(x));
        const title = c.parts.find((x) => /^title=/.test(x));
        if (title) p.title = title.slice(6);
        p.items = timed(items, 1.8);
        p.duration = +(Math.max(...p.items.map((x) => x.at), 0) + 2.2).toFixed(2);
        break;
      }
      case 'terminal': {
        p.lines = c.parts;
        const typing = c.parts.reduce((a, l) => a + (l.startsWith('$ ') ? (l.length - 2) / 38 + 0.35 : 0.3), 0.45);
        p.duration = +Math.max(4, typing + 1.8).toFixed(2);
        break;
      }
      case 'pipeline': {
        p.items = timed(c.parts, 1.0);
        p.duration = +(Math.max(...p.items.map((x) => x.at), 0) + 2.0).toFixed(2);
        break;
      }
      case 'strip': {
        p.items = timed(c.parts, 1.2).map((x) => { const [label, ...rest] = x.text.split('='); return { label: label.trim(), src: rest.join('=').trim(), at: x.at, ...(x.w != null ? { w: x.w } : {}) }; });
        if (p.items.some((x) => !x.src)) errors.push(`${c.id}: strip items are Label=path`);
        p.duration = +(Math.max(...p.items.map((x) => x.at), 0) + 2.4).toFixed(2);
        break;
      }
      case 'deal': {
        const [title, ...rows] = c.parts;
        p.title = title;
        const tr = timed(rows, 1.3);
        p.rows = tr.map((r) => { const [k, ...v] = r.text.split('='); return { k: k.trim(), v: v.join('=').trim(), at: r.at, ...(r.w != null ? { w: r.w } : {}) }; });
        if (p.rows.some((r) => !r.v)) errors.push(`${c.id}: deal rows are Label=Value`);
        p.duration = +(Math.max(...p.rows.map((x) => x.at), 0) + 2.0).toFixed(2);
        break;
      }
    }
    let placement = c.placement;
    if (!placement) {
      if (c.tool === 'lowerthird') placement = 'lower';
      else if (c.tool === 'number') placement = 'beside';
      else if (c.tool === 'list') placement = (p.items.length <= 4 && p.items.every((x) => x.text.split(/\s+/).length <= 4)) ? 'beside' : 'full';
      else placement = 'full';
    }
    if (FULL_TOOLS.has(c.tool) && placement !== 'full') errors.push(`${c.id}: ${c.tool} is a full screen tool`);
    p.placement = placement;
    p.t1 = +(p.t0 + p.duration).toFixed(2);
    out.push(p);
  }
  const ids = out.map((c) => c.id);
  if (new Set(ids).size !== ids.length) errors.push('cue ids repeat');
  return { cues: out, words: spoken, total: +(spoken.length / wps).toFixed(1), spokenWords: spoken.length, sections: sections.map((s) => ({ title: s.title, t: +(s.at / wps).toFixed(1) })), errors };
}

const NUMBER_RE = /(\$\s?\d|\d+(\.\d+)?\s?(%|x\b|k\b|m\b)|\b\d{2,}\b|\b(million|thousand|billion|percent)\b)/i;

export function checkPlan(plan, md) {
  const problems = [...plan.errors];
  const { cues, total, sections } = plan;
  const full = cues.filter((c) => c.placement === 'full');
  const fullTime = full.reduce((a, c) => a + c.duration, 0);
  const face = total ? 1 - fullTime / total : 1;
  const first = cues.filter((c) => c.t0 < 60).length;
  const bodyMin = Math.max(0.1, (total - 60) / 60);
  const bodyRate = cues.filter((c) => c.t0 >= 60).length / bodyMin;
  const maps = cues.filter((c) => c.kind === 'map');
  const sentences = [];
  {
    const { spoken } = readScript(md);
    const text = [];
    let on = false;
    for (const raw of String(md).split('\n')) {
      const line = raw.trim();
      if (/^##\s+HOOK/i.test(line)) { on = true; continue; }
      if (/^##\s+(SKELETON|DESCRIPTION|Editor Notes)/i.test(line)) on = false;
      if (!on || !line || /^(#|>|\[)/.test(line)) continue;
      text.push(line);
    }
    let w = 0;
    for (const s of text.join(' ').split(/(?<=[.?!])\s+/)) {
      const n = words(s).length;
      if (NUMBER_RE.test(s)) sentences.push({ t: w / WPS, s });
      w += n;
    }
    void spoken;
  }
  const numberCues = cues.filter((c) => ['number', 'deal', 'math', 'proof'].includes(c.kind));
  const covered = sentences.filter((x) => numberCues.some((c) => Math.abs(c.t0 - x.t) <= 6 || (x.t >= c.t0 && x.t <= c.t1 + 1))).length;
  const numCover = sentences.length ? covered / sentences.length : 1;
  let backToBack = 0;
  const fs = [...full].sort((a, b) => a.t0 - b.t0);
  for (let i = 1; i < fs.length; i++) if (fs[i].t0 - fs[i - 1].t1 < 4) { backToBack++; problems.push(`${fs[i - 1].id} and ${fs[i].id} are full screen with under 4 s of the speaker between`); }
  const all = [...cues].sort((a, b) => a.t0 - b.t0);
  for (let i = 1; i < all.length; i++) if (all[i].t0 < all[i - 1].t1 - 0.05 && (all[i].placement === all[i - 1].placement || all[i].placement === 'full' || all[i - 1].placement === 'full')) problems.push(`${all[i - 1].id} overlaps ${all[i].id}`);
  if (first < 7) problems.push(`first minute has ${first} visuals, target 8 to 12`);
  if (first > 14) problems.push(`first minute has ${first} visuals, more than 14 is clutter`);
  if (bodyRate < 4) problems.push(`body has ${bodyRate.toFixed(1)} visuals a minute, target 4 to 7`);
  if (bodyRate > 9) problems.push(`body has ${bodyRate.toFixed(1)} visuals a minute, more than the 6 to 7 target`);
  for (const c of cues) {
    if (c.kind === 'list' && (c.items || []).length < 3) problems.push(`${c.id} is a list of ${(c.items || []).length}; a list needs 3 or more spoken items (use a number, keyline or nothing)`);
    if (c.kind === 'number' && /^(19|20)\d\d$/.test(String(c.value).trim())) problems.push(`${c.id} pops a year (${c.value}); numbers are for money, multiples and results`);
  }
  const side = cues.filter((c) => c.placement !== 'full').sort((a, b) => a.t0 - b.t0);
  for (let i = 1; i < side.length; i++) if (side[i].t0 < side[i - 1].t1 + 0.5) problems.push(`${side[i - 1].id} and ${side[i].id} stack on screen; give the speaker a beat between beside graphics`);
  if (face < 0.55) problems.push(`the speaker on screen ${(face * 100).toFixed(0)}%, target 55 to 85%`);
  if (face > 0.88) problems.push(`the speaker on screen ${(face * 100).toFixed(0)}%, the graphics are too thin (target 55 to 85%)`);
  if (!maps.length || maps[0].t0 > 25) problems.push(`no map by 0:20 (first map at ${maps[0] ? maps[0].t0.toFixed(0) + ' s' : 'never'})`);
  const secs = sections.filter((s) => s.title !== 'Hook' && !/^close/i.test(s.title));
  const unmapped = secs.filter((s) => !maps.some((m) => Math.abs(m.t0 - s.t) <= 12));
  if (unmapped.length) problems.push(`sections without the map: ${unmapped.map((s) => s.title).join(', ')}`);
  if (numCover < 0.6) problems.push(`numbers on screen ${(numCover * 100).toFixed(0)}%, target 60% or more`);
  return {
    stats: { minutes: +(total / 60).toFixed(1), cues: cues.length, firstMinute: first, bodyPerMin: +bodyRate.toFixed(1), facePct: +(face * 100).toFixed(0), numberSentences: sentences.length, numbersCoveredPct: +(numCover * 100).toFixed(0), maps: maps.length, backToBack },
    problems,
  };
}

export function cueSheet(plan, title) {
  const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const rows = plan.cues.map((c) => {
    const what = c.text || (c.kind === 'wall' && `${c.variant}, ${c.count} thumbnails`) || (c.value && `${c.value} ${c.label || ''}`) || (c.items && `${c.title ? c.title + ': ' : ''}${c.items.map((x) => x.text).join(' / ')}`) || (c.rows && `${c.title}: ${c.rows.map((r) => `${r.k} ${r.v}`).join(', ')}`) || (c.left && `${c.left.title} vs ${c.right.title}`) || c.label || c.name || (c.tiles ? `map, section ${c.active}` : '') || '';
    const file = `${c.id}-${c.kind}.${c.placement === 'full' ? 'mp4' : 'mov'}`;
    return `| ${c.id} | ~${mmss(c.t0)} | ${c.anchor ? `"${c.anchor}"` : 'line start'} | ${c.kind} | ${c.placement} | ${c.duration.toFixed(1)} s | \`${file}\` | ${String(what).replace(/\*/g, '').replace(/\|/g, '/').trim()} |`;
  });
  return [`# ${title}: graphics cue sheet`, '',
    'Each graphic lands on the quoted words. Times are estimates at a 155 word a minute read; slide each one to the words in the take.',
    'Full screen files (.mp4) cut in over the speaker. Beside and lower third graphics go on a track above the speaker, who is framed left. Every graphic holds its last frame, so freeze it to make it longer.', '',
    '| Cue | About | Lands on | Tool | Where | Length | File | What it shows |', '|---|---|---|---|---|---|---|---|', ...rows, ''].join('\n');
}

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

export const ICON_CACHE = () => path.join(cacheDir(null), 'yt-icons');
function customIcon(icons, text) {
  const hit = (icons || []).find((x) => x.item === text);
  if (!hit) return undefined;
  const f = path.join(ICON_CACHE(), `${hit.name}.json`);
  if (!fs.existsSync(f)) return undefined;
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  return { transform: j.transform, paths: j.paths, viewBox: j.viewBox };
}

function imageSize(f) {
  try { const [w, h] = execFileSync(tool('ffprobe'), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f]).toString().trim().split(',').map(Number); return w && h ? [w, h] : null; } catch { return null; }
}
const ALL_ICONS = ['bank', 'tag', 'box', 'people', 'doc', 'clock', 'coins', 'truck', 'chart', 'handshake', 'key', 'check'];
const SHIFT = -420;

export function toKit(cues, opts = {}) {
  const kit = opts.kit || {};
  const ov = kit.override || {};
  const sorted = [...cues].sort((a, b) => a.t0 - b.t0);
  let chapter = 0;
  const out = [];
  for (const c of sorted) {
    const overview = c.kind === 'map' && (c.tiles || []).length > 1 && sorted.some((o) => o !== c && o.kind === 'map' && o.t0 > c.t0 && (o.active || 1) === (c.active || 1));
    if (c.kind === 'map' && !overview) chapter = c.active || chapter + 1;
    const looks = Array.isArray(kit.looks) && kit.looks.length ? kit.looks : ['night', 'paper'];
    const fullLook = looks[chapter % looks.length];
    let k;
    switch (c.kind) {
      case 'wall': k = { kind: 'wall', placement: 'full', data: { variant: c.variant || 'burst', count: c.count || 349, thumbDir: 'assets/wall-thumbs' } }; break;
      case 'number': k = { kind: 'number', data: { value: c.value, label: c.label } }; break;
      case 'list': {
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
        const size = imageSize(opts.dir ? path.join(opts.dir, c.src) : c.src);
        if (!size) { k = { kind: 'photo', data: { src: c.src, label: c.label } }; break; }
        const [w, h] = size;
        let hl = null;
        const sidecar = (opts.dir ? path.join(opts.dir, c.src) : c.src).replace(/\.(png|jpe?g)$/i, '.json');
        if (c.circle !== 'none' && fs.existsSync(sidecar)) {
          const j = JSON.parse(fs.readFileSync(sidecar, 'utf8')); const q = j.quote || (j.meta && j.meta.quote);
          if (q && q.words && q.words.length) {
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
    const layer = kit.waterfall && /^Layer\s+(\d+)/i.exec(c.title || '');
    if (layer && c.kind === 'deal') {
      const n = Number(layer[1]);
      cue = { ...cue, kind: 'waterfall', placement: 'full', duration: Math.max(c.duration, 4.2), data: { ...kit.waterfall, upto: n } };
    }
    if (ov[c.id]) cue = { ...cue, ...ov[c.id], data: { ...cue.data, ...(ov[c.id].data || {}) } };
    cue.look = kit.look ? (cue.look || kit.look) : cue.kind === 'lowerthird' ? 'glass' : (cue.look || fullLook);
    cue.sfx = cue.kind === 'swoosh';
    cue.fps = 30;
    out.push(cue);
  }
  return out;
}

export function planCamera(kitCues, heard, duration) {
  const shift = [], zoom = [];
  const busy = kitCues.map((c) => [c.t0, c.t0 + c.duration, c.placement]);
  const beside = busy.filter(([, , p]) => p === 'beside').sort((a, b) => a[0] - b[0]);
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
    if (heard[i + 1].start - heard[i].end < 0.25) continue;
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
