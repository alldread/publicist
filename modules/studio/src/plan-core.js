export const W = 1080;
export const H = 1920;
export const SAFE_BOTTOM = 1600;

export const LOOKS = ['fullframe', 'coaching', 'card', 'bars', 'stage'];
export const CARD_INSET = { x: 44, y: 78, w: 992, h: 1764, r: 44, border: 12 };
export const HOOK_MAX_WORDS = { bars: 6 };
export const CUE_KINDS = ['proof', 'web', 'logo', 'image', 'number', 'quote', 'name'];
export const ANCHORS = ['left', 'right', 'top', 'track', 'above'];

export const DEFAULTS = {
  fps: 30,
  size: [W, H],
  hook: { text: '', holdS: 4, fadeS: 0.6, shift: 'max', pos: 'center', bg: 'gradient' },
  captions: { fullframe: { size: 72, perGroup: 3 }, coaching: { size: 58, perGroup: 4 }, card: { size: 72, perGroup: 3 }, bars: { size: 48, perGroup: 4 }, stage: { size: 72, perGroup: 3 } },
  cueMinConfidence: 0.7,
  card: { label: '', handle: '', lifeS: 5.6 },
};

export function normalizePlan(input) {
  const p = { ...input };
  if (!p.look) p.look = 'fullframe';
  p.fps = p.fps || DEFAULTS.fps;
  p.size = p.size || DEFAULTS.size;
  const hookIn = typeof p.hook === 'string' ? { text: p.hook } : (p.hook || {});
  const pos = hookIn.pos || (p.look === 'coaching' ? 'bottom' : p.look === 'bars' ? 'top' : 'center');
  p.hook = { ...DEFAULTS.hook, pos, bg: hookIn.bg || (pos === 'center' ? 'gradient' : pos === 'top' ? 'none' : 'band'), ...hookIn, pos };
  if (p.look === 'bars') p.hook = { ...p.hook, holdS: hookIn.holdS ?? 0, fadeWhenSaid: hookIn.fadeWhenSaid ?? false };
  p.video = p.video && p.video.w > 0 && p.video.h > 0 ? { w: Number(p.video.w), h: Number(p.video.h) } : null;
  p.captions = { seamSpans: [], ...DEFAULTS.captions[p.look], ...(p.captions || {}) };
  p.words = (p.words || []).map((w) => ({ word: String(w.word ?? ''), start: Number(w.start), end: Number(w.end), ...(w.br ? { br: true } : {}) }));
  p.matte = p.matte || null;
  p.sfx = p.sfx !== false;
  p.avoid = Array.isArray(p.avoid) ? p.avoid : [];
  p.cues = (p.cues || []).map((c, i) => ({ id: c.id || `cue${i + 1}`, anchor: c.anchor || 'left', confidence: c.confidence ?? 1, ...c,
    placement: c.place ? (c.place.front ? 'front' : 'behind') : (c.placement || ((c.kind === 'web' || c.kind === 'image') && p.matte ? 'behind' : 'front')) }));
  for (const c of p.cues) if (c.run && !c.place) { const lead = p.cues.find((o) => o.run === c.run && o.place); if (lead) { c.place = lead.place; c.placement = lead.place.front ? 'front' : 'behind'; } }
  p.track = p.track || null;
  if (p.look === 'card') p.card = { ...DEFAULTS.card, ...(p.card || {}) };
  if (p.look === 'stage') {
    const preset = p.stage && p.stage.preset ? STAGE_PRESETS[p.stage.preset] : null;
    p.stage = { plate: null, ...STAGE_DEFAULTS, ...(preset || {}), ...(p.stage || {}) };
    p.beats = (p.beats || []).map((b, i) => ({
      id: b.id || `beat${i + 1}`, layout: b.layout || 'split', t0: Number(b.t0), t1: Number(b.t1),
      items: (b.items || []).map((it, j) => ({ id: it.id || `b${i + 1}i${j + 1}`, at: 0, ...it })),
    })).sort((a, b) => a.t0 - b.t0);
    p.sounds = Array.isArray(p.sounds) ? p.sounds : [];
  }
  p.style = p.style && typeof p.style === 'object' ? p.style : {};
  p.debug = Boolean(p.debug);
  return p;
}

export const STAGE_PRESETS = {
  studio: { style: 'set', cards: 'set', set: 'kit/stage/studio.jpg' },
  loft: { style: 'set', cards: 'ink', set: 'kit/stage/loft.jpg' },
  gallery: { style: 'set', cards: 'split', set: 'kit/stage/gallery.jpg' },
};

export const STAGE_LAYOUTS = ['center', 'left', 'right', 'punch', 'split', 'out', 'back'];
export const STAGE_STYLES = ['paper', 'ink', 'split', 'set'];
export const STAGE_ITEMS = ['title', 'icon', 'type', 'grid', 'slide'];
export const STAGE_DEFAULTS = { style: 'paper', faceX: 600, faceY: 850, zoom: 1.0, push: 0.025 };
export const STAGE_SEAM = 900;
export const STAGE_SOUNDS = ['paper', 'marker', 'squeak', 'tick', 'ding', 'whoosh', 'pop', 'click', 'thud'];
const POSE = {
  center: { x: 0, y: 0, s: 1.04, blur: 0, dim: 0 },
  left: { x: -120, y: 10, s: 1.01, blur: 4, dim: 0.18 },
  right: { x: 120, y: 10, s: 1.01, blur: 4, dim: 0.18 },
  punch: { x: 0, y: 60, s: 1.26, blur: 3, dim: 0.12 },
  split: { x: 0, y: 300, s: 0.92, blur: 5, dim: 0.04, roomY: 660 },
  out: { x: 0, y: 0, s: 1.04, blur: 0, dim: 0 },
  back: { x: 0, y: 170, s: 0.94, blur: 7, dim: 0.3, bgS: 0.8 },
};
const GLIDES = new Set(['center', 'left', 'right', 'back']);
const CAP_CY = { center: 1414, left: 1414, right: 1414, punch: 1414, split: 860, out: 1520, back: 1460 };
export function isCut(a, b) { return a !== b && !(GLIDES.has(a) && GLIDES.has(b) && (a === 'center' || b === 'center')); }

export function beatAt(p, t) {
  const beats = p.beats || [];
  let cur = beats[0] || null;
  for (const b of beats) { if (b.t0 <= t + 1e-6) cur = b; else break; }
  return cur;
}

export function settle(u, w = 13) { return u <= 0 ? 0 : 1 - (1 + w * u) * Math.exp(-w * u); }

export function stageAt(p, t) {
  const beats = p.beats || [];
  const b = beatAt(p, t);
  const style = (p.stage && p.stage.style) || 'paper';
  if (!b) return { beat: null, k: 1, x: 0, y: 0, s: 1, blur: 0, dim: 0, capCy: CAP_CY.center, onPaper: false, hidden: false, style };
  const prev = beats[beats.indexOf(b) - 1] || b;
  const k = prev === b || isCut(prev.layout, b.layout) ? 1 : settle(t - b.t0);
  const A = POSE[prev.layout] || POSE.center, B = POSE[b.layout] || POSE.center;
  const mix = (a, c) => a + (c - a) * k;
  return {
    beat: b, prev, k, style,
    x: mix(A.x, B.x), y: mix(A.y, B.y), roomY: mix(A.roomY || 0, B.roomY || 0), bgS: mix(A.bgS || 1, B.bgS || 1), s: mix(A.s, B.s), blur: mix(A.blur, B.blur), dim: mix(A.dim, B.dim),
    capCy: CAP_CY[b.layout] ?? 1414,
    onPaper: b.layout === 'split' || (b.layout === 'out' && style !== 'ink'),
    hidden: b.layout === 'out',
  };
}

export function stageGeom(layoutName) {
  if (layoutName === 'left') return { x: 640, y: 300, w: 400, h: 800 };
  if (layoutName === 'right') return { x: 40, y: 300, w: 400, h: 800 };
  if (layoutName === 'split') return { x: 80, y: 170, w: 920, h: 620 };
  if (layoutName === 'out') return { x: 80, y: 260, w: 920, h: 1100 };
  if (layoutName === 'back') return { x: 60, y: 130, w: 960, h: 560 };
  return { x: 60, y: 150, w: 960, h: 400 };
}

const SFX = {
  paper: { cut: 'paper', glide: 'paper', title: 'tick', icon: 'marker', type: 'tick', grid: 'pop', lit: 'squeak' },
  ink: { cut: 'whoosh', glide: 'whoosh', title: 'thud', icon: 'click', type: 'tick', grid: 'pop', lit: 'click' },
  split: { cut: 'click', glide: 'click', title: 'tick', icon: 'pop', type: 'tick', grid: 'pop', lit: 'squeak' },
  set: { cut: 'whoosh', glide: 'whoosh', title: 'thud', icon: 'pop', type: 'tick', grid: 'pop', lit: 'click' },
};

export function stageSounds(p) {
  const long = p.format === 'long';
  if ((p.look !== 'stage' && !long) || p.sfx === false) return [];
  const st0 = (p.stage && p.stage.style) || 'paper';
  const fx = SFX[long ? p.stage.cards : st0 === 'set' && p.stage.cards ? p.stage.cards : st0] || SFX.paper;
  const cut = long ? isCut16 : isCut;
  const out = [];
  (p.beats || []).forEach((b, i) => {
    const prev = p.beats[i - 1];
    if (prev && prev.layout !== b.layout) out.push(cut(prev.layout, b.layout) ? { t: b.t0, name: fx.cut, vol: 0.55 } : { t: b.t0, name: fx.glide, vol: 0.32 });
    for (const it of b.items) {
      if (it.sound === false) continue;
      const t = b.t0 + (it.at || 0) + 0.12;
      out.push({ t, name: fx[it.kind] || 'pop', vol: 0.45 });
      if (it.kind === 'grid' && it.lit != null) out.push({ t: t + (it.litAt ?? 0.7), name: fx.lit, vol: 0.5 });
    }
  });
  for (const s of p.sounds || []) out.push({ t: Number(s.t), name: s.name, vol: s.vol ?? 0.5 });
  out.sort((a, b) => a.t - b.t);
  const kept = [];
  for (const s of out) { if (s.t < 0 || s.t > p.duration - 0.05) continue; if (kept.length && s.t - kept[kept.length - 1].t < 0.12) continue; kept.push({ ...s, t: +s.t.toFixed(3) }); }
  return kept;
}

function validateStage(p, errs) {
  if (!p.beats || !p.beats.length) { errs.push('stage look needs beats'); return; }
  if (p.stage.preset && !STAGE_PRESETS[p.stage.preset]) errs.push(`stage.preset must be one of ${Object.keys(STAGE_PRESETS).join('|')}`);
  if (!STAGE_STYLES.includes(p.stage.style)) errs.push(`stage.style must be one of ${STAGE_STYLES.join('|')}`);
  if (Math.abs(p.beats[0].t0) > 0.05) errs.push('the first beat must start at 0');
  p.beats.forEach((b, i) => {
    if (!STAGE_LAYOUTS.includes(b.layout)) errs.push(`${b.id}: layout must be one of ${STAGE_LAYOUTS.join('|')}`);
    if (!(b.t1 > b.t0)) errs.push(`${b.id}: needs t0 < t1`);
    const next = p.beats[i + 1];
    if (next && Math.abs(next.t0 - b.t1) > 0.05) errs.push(`${b.id}: ends at ${b.t1}s but the next beat starts at ${next.t0}s (beats must touch)`);
    if (!next && Math.abs(b.t1 - p.duration) > 0.1) errs.push(`${b.id}: the last beat must end with the clip (${p.duration}s)`);
    if (b.t1 - b.t0 > 6) errs.push(`${b.id}: ${(b.t1 - b.t0).toFixed(1)}s with nothing changing; the fast edit changes every 2 to 4 s`);
    if (!['center', 'punch'].includes(b.layout) && !b.items.length) errs.push(`${b.id}: a ${b.layout} beat needs a card`);
    if (p.stage.style === 'set' && (b.layout === 'out' || b.layout === 'split')) errs.push(`${b.id}: the set style keeps him in frame (no ${b.layout} beats)`);
    if (b.layout === 'back' && p.stage.style !== 'set') errs.push(`${b.id}: the back layout belongs to the set style`);
    if (b.layout === 'split' && p.stage.style !== 'split') errs.push(`${b.id}: the split layout belongs to the split style`);
    for (const it of b.items) {
      if (!STAGE_ITEMS.includes(it.kind)) errs.push(`${it.id}: kind must be one of ${STAGE_ITEMS.join('|')}`);
      if (it.at < 0 || it.at >= b.t1 - b.t0) errs.push(`${it.id}: enters ${it.at}s into a ${(b.t1 - b.t0).toFixed(1)}s beat`);
      if (it.kind === 'title' && Number.isInteger(it.from) && Number.isInteger(it.to)) {
        const text = p.words.slice(it.from, it.to + 1).map((w) => w.word).join(' ');
        const need = readSeconds(text), have = b.t1 - b.t0 - (it.at || 0);
        if (have < need - 0.05) errs.push(`${it.id}: "${text.trim()}" is on screen ${have.toFixed(2)}s, a viewer needs ${need}s to read it`);
      }
      if (it.kind === 'title' && !(Number.isInteger(it.from) && Number.isInteger(it.to) && it.to >= it.from && it.to < p.words.length)) errs.push(`${it.id}: title needs from and to (word indexes in the clip)`);
      if (it.kind === 'icon' && !it.icon) errs.push(`${it.id}: icon needs an icon name`);
      if (it.kind === 'type' && !it.text) errs.push(`${it.id}: type needs text`);
      if (it.kind === 'grid' && !(it.icons && it.icons.length)) errs.push(`${it.id}: grid needs icons`);
    }
  });
  for (const s of p.sounds) if (!STAGE_SOUNDS.includes(s.name)) errs.push(`sound "${s.name}" is not in the set (${STAGE_SOUNDS.join('|')})`);
}

export function validatePlan(p) {
  const errs = [];
  if (!p.slug) errs.push('slug missing');
  if (!p.base) errs.push('base video missing');
  if (!(p.duration > 0)) errs.push('duration must be > 0');
  if (!LOOKS.includes(p.look)) errs.push(`look must be one of ${LOOKS.join('|')}`);
  if (!p.hook || typeof p.hook.text !== 'string') errs.push('hook.text missing');
  errs.push(...styleErrors(p));
  if (p.hook && (p.hook.text.split('*').length - 1) % 2) errs.push('hook has an unclosed *star*');
  if (p.look === 'bars' && p.hook && typeof p.hook.text === 'string' && p.hook.text.trim()) {
    const n = hookWordCount(p.hook.text);
    if (n > HOOK_MAX_WORDS.bars) errs.push(`hook is ${n} words; the bars look allows ${HOOK_MAX_WORDS.bars}`);
  }
  if (p.look === 'bars' && !p.video) errs.push('bars look needs video {w, h} (the base size; reel-render.mjs probes it when missing)');
  if (!Array.isArray(p.words)) errs.push('words must be an array');
  else {
    for (let i = 1; i < p.words.length; i++) if (p.words[i].start < p.words[i - 1].start - 0.001) { errs.push(`words not sorted at index ${i}`); break; }
    const last = p.words[p.words.length - 1];
    if (last && last.end > p.duration + 0.5) errs.push(`last word ends at ${last.end}s, past the ${p.duration}s clip`);
  }
  for (const c of p.cues || []) {
    if (!CUE_KINDS.includes(c.kind)) errs.push(`cue ${c.id}: kind must be one of ${CUE_KINDS.join('|')}`);
    if (!ANCHORS.includes(c.anchor)) errs.push(`cue ${c.id}: anchor must be one of ${ANCHORS.join('|')}`);
    if (!(c.t0 >= 0) || !(c.t1 > c.t0)) errs.push(`cue ${c.id}: needs t0 < t1`);
    if (c.t1 > p.duration + 0.01) errs.push(`cue ${c.id}: ends after the clip`);
    if ((c.kind === 'web' || c.kind === 'logo' || c.kind === 'image' || c.kind === 'proof') && !c.src) errs.push(`cue ${c.id}: ${c.kind} needs src`);
    if (c.kind === 'proof' && !(c.w > 0 && c.h > 0)) errs.push(`cue ${c.id}: proof needs w and h`);
    if ((c.kind === 'number' || c.kind === 'quote' || c.kind === 'name') && !c.text) errs.push(`cue ${c.id}: ${c.kind} needs text`);
    if (c.anchor === 'track' && !p.track) errs.push(`cue ${c.id}: anchor "track" needs a track`);
    if (c.placement === 'behind' && !p.matte) errs.push(`cue ${c.id}: placement "behind" needs a matte`);
    if (c.kind === 'proof' && c.render !== false) {
      if (c.readS != null) {
        const { enter, exit } = runTiming(c, c.runEach);
        if (exit - enter < c.readS - 0.25) errs.push(`cue ${c.id}: on screen ${(exit - enter).toFixed(1)}s, a viewer needs ${c.readS}s to read "${String(c.text).slice(0, 40)}"`);
      }
      if (c.place && c.proof !== 'cutout' && c.proof !== 'logo') {
        const tr = c.textRect || { x: 0, w: 1 };
        const tx0 = c.place.x + tr.x * c.place.w, tx1 = c.place.x + (tr.x + tr.w) * c.place.w, slack = 0.02 * tr.w * c.place.w;
        if (tx0 < -slack || tx1 > W + slack) errs.push(`cue ${c.id}: the headline runs off the side of the frame (text ${Math.round(tx0)} to ${Math.round(tx1)} px of ${W})`);
      }
      if (p.sfx === false) errs.push(`cue ${c.id}: proof cards come in with the swish; sfx is off`);
      if (c.readS != null && c.place && c.proof !== 'logo' && c.proof !== 'cutout' && c.w > 0 && c.h > 0) {
        const band = c.proof === 'headline' && !c.hasMasthead ? (c.mast ? 84 : (c.sub ? 54 : 0)) : 0;
        const pw = (c.place.memberW && c.place.memberW[c.id]) || c.place.w, need = Math.min(620, Math.round(pw * c.h / c.w) + band);
        if (c.place.h < need - 2) errs.push(`cue ${c.id}: the spot is ${c.place.h} px tall but the card needs ${need}, its bottom would be cut off`);
      }
    }
  }
  if (p.look === 'card' && !(p.card && p.card.topic)) errs.push('card look needs card.topic');
  if (p.look === 'stage') validateStage(p, errs);
  return errs;
}

export function renderableCues(p, minConf = DEFAULTS.cueMinConfidence) {
  const live = (p.cues || []).filter((c) => c.render !== false && (c.confidence ?? 1) >= minConf).sort((a, b) => a.t0 - b.t0);
  const out = [];
  for (const c of live) {
    const overlapping = out.filter((o) => o.t1 > c.t0 && o.t0 < c.t1 && !(c.run && o.run === c.run));
    if (new Set(overlapping.map((o) => o.run || o.id)).size >= 2) continue;
    out.push(c);
  }
  return out;
}

export function runTiming(cue, each = 1.6) {
  const idx = cue.runIndex || 0, size = cue.runSize || 1;
  if (!cue.run || size <= 1) return { enter: cue.t0, exit: cue.t1, outSwish: true };
  if (Array.isArray(cue.runStarts) && cue.runStarts.length === size) {
    const enter = cue.t0 + cue.runStarts[idx];
    const exit = idx === size - 1 ? cue.t1 : cue.t0 + cue.runStarts[idx + 1];
    return { enter, exit, outSwish: idx === size - 1 };
  }
  const step = cue.runEach || each;
  const enter = cue.t0 + idx * step;
  const exit = idx === size - 1 ? cue.t1 : Math.min(cue.t1, enter + step);
  return { enter, exit, outSwish: idx === size - 1 };
}

export function behindSpans(p) {
  return renderableCues(p).filter((c) => (c.place ? !c.place.front : c.placement === 'behind')).map((c) => [c.t0, c.t1]);
}

export function readSeconds(text, sub = '') {
  const words = `${text || ''} ${sub || ''}`.trim().split(/\s+/).filter(Boolean).length;
  return Math.min(5, Math.max(2, +(0.5 + words / 4).toFixed(2)));
}

export function shotsFromWords(words, duration) {
  const cuts = [...new Set((words || []).filter((w) => w.br && w.start > 0.05 && w.start < duration - 0.05).map((w) => +w.start.toFixed(3)))].sort((a, b) => a - b);
  const edges = [0, ...cuts, duration];
  const shots = [];
  for (let i = 0; i < edges.length - 1; i++) if (edges[i + 1] - edges[i] > 0.01) shots.push([edges[i], edges[i + 1]]);
  return shots;
}

export function fitWindow(want, need, shots, maxShift = 3, notBefore = 0) {
  return fitWindows(want, need, shots, maxShift, notBefore)[0] || null;
}

export function fitWindows(want, need, shots, maxShift = 3, notBefore = 0, step = 0.5) {
  const out = [];
  for (const [s0, s1] of shots) {
    const lo = Math.max(s0, notBefore, want - maxShift), hi = Math.min(s1 - need, want + maxShift);
    if (hi < lo - 1e-6) continue;
    const starts = new Set([lo, hi, Math.min(Math.max(want, lo), hi)]);
    for (let t = lo; t <= hi + 1e-6; t += step) starts.add(t);
    for (const t0 of starts) out.push([+t0.toFixed(2), +(t0 + need).toFixed(2)]);
  }
  return out.sort((a, b) => Math.abs(a[0] - want) - Math.abs(b[0] - want));
}

export function shoulderTarget(face, w, h, side) {
  const [fx, fy, fw, fh] = face;
  if (side === 'above') return { cx: fx + fw / 2, cy: fy - (fh || fw) * 0.45 - h / 2 };
  const cx = side === 'left' ? fx + fw * 0.15 - w / 2 : fx + fw * 0.85 + w / 2;
  return { cx, cy: fy - 20 + h / 2 };
}

export function hookWordCount(text) { return String(text || '').replace(/\*/g, ' ').trim().split(/\s+/).filter(Boolean).length; }

export function insetFor(p) {
  const look = typeof p === 'string' ? p : (p && p.look);
  if (look === 'card') return { ...CARD_INSET, s: Math.max(CARD_INSET.w / W, CARD_INSET.h / H) };
  if (look === 'bars') {
    const v = p && typeof p === 'object' && p.video;
    const h = Math.min(H, (v && v.h) || 608), w = (v && v.w) || W;
    return { x: Math.round((W - w) / 2), y: Math.round((H - h) / 2), w, h, r: 0, border: 0, s: 1 };
  }
  return null;
}

export function topSafeFor(look) { return look === 'card' ? 100 : 110; }

export function cardBoundsFor(p) {
  const look = typeof p === 'string' ? p : (p && p.look);
  if (look === 'bars') { const i = insetFor(p); return { x: 0, y: i.y + 8, w: W, h: i.h - 16 }; }
  const top = topSafeFor(look);
  return { x: 0, y: top, w: W, h: SAFE_BOTTOM - 420 - top };
}

const HOUSE_HOOK = { font: 'hook', weight: 650, color: 'cream', goldItalic: true, shadow: true, grow: true, letterSpacing: '-1.5px', lineHeight: 1.08, transform: 'none' };
const BARS_HOOK = { font: 'caption', weight: 800, color: 'white', goldItalic: false, shadow: false, grow: false, letterSpacing: '0px', lineHeight: 1.12, transform: 'uppercase' };

function layoutForLook(p) {
  const look = p.look;
  const hook = p.hook;
  if (look === 'coaching') {
    const TOPH = 1190;
    return {
      look, videoH: TOPH, videoTop: 0, capTop: 950, capH: 240, capSize: p.captions.size, capPad: 90, capTransform: 'uppercase', capWeight: 900,
      hookTop: 1240, hookH: 520, hookPad: 96, hookAlign: 'left', hookJustify: 'center', hookMin: 56, hookMax: 96,
      featherY: 920, featherH: TOPH - 920, panelY: TOPH, hookBg: 'band', hookShift: 0, hookStyle: HOUSE_HOOK,
    };
  }
  if (look === 'bars') {
    const inset = insetFor(p);
    const hookMax = 84, hookH0 = Math.round(2 * hookMax * BARS_HOOK.lineHeight) + 4;
    const hookTop = Math.max(240, inset.y - 24 - hookH0);
    return {
      look, videoH: inset.h, videoTop: inset.y, capTop: inset.y + inset.h + 4, capH: 130, capSize: p.captions.size, capPad: 90, capTransform: 'none', capWeight: 700,
      hookTop, hookH: inset.y - 24 - hookTop, hookPad: 72, hookAlign: 'center', hookJustify: 'flex-end', hookMin: 52, hookMax,
      featherY: null, featherH: 0, panelY: null, hookBg: 'none', hookShift: 0, hookStyle: BARS_HOOK,
    };
  }
  const CAP_TOP = look === 'card' ? 1230 : 1130, CAP_H = 240;
  const SHIFT_MAX = SAFE_BOTTOM - (CAP_TOP + CAP_H + 30 + 36);
  const shiftRaw = hook.shift;
  const shift = look === 'card' ? 0 : (shiftRaw === 'max' || shiftRaw === true || shiftRaw == null ? SHIFT_MAX : Math.max(0, Math.min(Number(shiftRaw) || 0, SHIFT_MAX)));
  const capTop = CAP_TOP + shift;
  const hookH = 520;
  return {
    look, videoH: H, videoTop: 0, capTop, capH: CAP_H, capSize: p.captions.size, capPad: look === 'card' ? 120 : 90, capTransform: 'uppercase', capWeight: 900,
    hookTop: capTop - 40 - hookH, hookH, hookPad: look === 'card' ? 110 : 72, hookAlign: 'center', hookJustify: 'flex-end', hookMin: 76, hookMax: 136,
    featherY: 1300, featherH: H - 1300, panelY: null, hookBg: hook.bg, hookShift: shift, hookStyle: HOUSE_HOOK,
  };
}

export const STYLE_FONTS = {
  Fraunces: "'Fraunces', Georgia, serif", Montserrat: "'Montserrat', Helvetica, Arial, sans-serif", Anton: "'Anton', Impact, sans-serif",
  'Space Grotesk': "'Space Grotesk', Helvetica, Arial, sans-serif", Geist: "'Geist', Helvetica, Arial, sans-serif",
  Figtree: "'Figtree', Helvetica, Arial, sans-serif", Inter: "'Inter', Helvetica, Arial, sans-serif",
  'Bricolage Grotesque': "'Bricolage Grotesque', Helvetica, Arial, sans-serif", 'DM Serif Display': "'DM Serif Display', Georgia, serif",
  'Playfair Display': "'Playfair Display', Georgia, serif", Poppins: "'Poppins', Helvetica, Arial, sans-serif", Oswald: "'Oswald', Impact, sans-serif",
  'Bebas Neue': "'Bebas Neue', Impact, sans-serif", Lora: "'Lora', Georgia, serif", Manrope: "'Manrope', Helvetica, Arial, sans-serif",
};
const SERIFISH = /serif|display|fraunces|playfair|lora|garamond|merriweather|bodoni/i;
export function fontStack(name) {
  if (!name) return null;
  if (STYLE_FONTS[name]) return STYLE_FONTS[name];
  return `'${String(name).replace(/'/g, '')}', ${SERIFISH.test(name) && !/sans/i.test(name) ? 'Georgia, serif' : 'Helvetica, Arial, sans-serif'}`;
}
const okFontName = (n) => typeof n === 'string' && /^[A-Za-z0-9 ]{2,40}$/.test(n);
export const HOOK_POSITIONS = ['top', 'mid', 'center'];
export const HOOK_BGS = ['gradient', 'none', 'band', 'box-white', 'box-black', 'box-gold', 'box-paper'];
export const SFX_GAIN_DEFAULT = 0.5;
export const CARD_TITLE_SCALE_DEFAULT = 1.2;

export function layoutFor(p) {
  const L = layoutForLook(p);
  const s = p.style || {};
  const hookStyle = { ...L.hookStyle };
  if (okFontName(s.hookFont)) { hookStyle.family = fontStack(s.hookFont); if (!SERIFISH.test(s.hookFont)) hookStyle.goldItalic = false; }
  if (s.hookWeight) hookStyle.weight = Number(s.hookWeight);
  if (s.hookCase) hookStyle.transform = s.hookCase === 'upper' ? 'uppercase' : 'none';
  if (typeof s.hookGoldItalic === 'boolean') hookStyle.goldItalic = s.hookGoldItalic;
  if (s.hookFont === 'Anton') { hookStyle.letterSpacing = '0.5px'; hookStyle.lineHeight = 1.04; }
  const out = { ...L, hookStyle };
  if (okFontName(s.capFont)) out.capFamily = fontStack(s.capFont);
  if (s.capWeight) out.capWeight = Number(s.capWeight);
  if (s.capCase) out.capTransform = s.capCase === 'upper' ? 'uppercase' : 'none';
  if (Number.isFinite(s.capTop)) out.capTop = Number(s.capTop);
  if (s.hookBg && HOOK_BGS.includes(s.hookBg)) out.hookBg = s.hookBg;
  if (Number.isFinite(s.hookMax)) out.hookMax = Math.max(out.hookMin, Number(s.hookMax));
  if (s.hookPos && (p.look === 'fullframe' || p.look === 'card')) {
    if (s.hookPos === 'top') { out.hookTop = 250; out.hookH = 420; out.hookJustify = 'flex-start'; }
    if (s.hookPos === 'center') { out.hookH = 420; out.hookTop = Math.round(H / 2 - out.hookH / 2) - 60; out.hookJustify = 'center'; if (!Number.isFinite(s.capTop)) out.capTop = Math.min(out.capTop, out.hookTop + out.hookH + 30); }
  }
  return out;
}

export function styleErrors(p) {
  const s = p.style; const errs = [];
  if (!s) return errs;
  for (const k of ['hookFont', 'capFont']) if (s[k] && !okFontName(s[k])) errs.push(`style.${k} "${s[k]}" is not a font family name (letters, digits and spaces, as Google Fonts names it)`);
  if (s.hookBg && !HOOK_BGS.includes(s.hookBg)) errs.push(`style.hookBg must be one of ${HOOK_BGS.join(', ')}`);
  if (s.hookPos && !HOOK_POSITIONS.includes(s.hookPos)) errs.push(`style.hookPos must be one of ${HOOK_POSITIONS.join(', ')}`);
  if (s.sfxGain != null && !(s.sfxGain >= 0 && s.sfxGain <= 1)) errs.push('style.sfxGain must be 0 to 1');
  if (s.titleScale != null && !(s.titleScale >= 0.8 && s.titleScale <= 1.6)) errs.push('style.titleScale must be 0.8 to 1.6');
  const cues = (p.cues || []).filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end));
  (s.punches || []).forEach((x, i) => {
    if (!(x.t0 >= 0 && x.t1 > x.t0 && x.t1 <= (p.duration || 1e9) + 0.05)) errs.push(`style.punches[${i}]: needs 0 <= t0 < t1 <= duration`);
    if (!(x.z >= 1.04 && x.z <= 1.5)) errs.push(`style.punches[${i}]: zoom ${x.z} (1.04 to 1.5)`);
    if (cues.some((c) => x.t0 < c.end + 0.2 && x.t1 > c.start - 0.2)) errs.push(`style.punches[${i}]: ${x.t0}s to ${x.t1}s overlaps a card; a punch in is on his face only`);
    const nx = (s.punches || [])[i + 1]; if (nx && nx.t0 < x.t1) errs.push(`style.punches[${i}]: overlaps the next punch`);
  });
  return errs;
}

export function autoPunches(words, duration, { cues = [], zooms = [1.14, 1.22], minS = 1.2, maxS = 5 } = {}) {
  const starts = [0];
  (words || []).forEach((w, i) => {
    if (i === 0) return;
    const prev = words[i - 1], word = String(w.word).trim(), gap = w.start - prev.end;
    const afterStop = /[.!?]["”']?$/.test(String(prev.word).trim());
    const capital = /^[A-Z]/.test(word) && word !== 'I' && !/^I['’]/.test(word) && gap >= 0.15;
    if (w.br === true || afterStop || capital) starts.push(w.start);
  });
  const spans = starts.map((t, i) => [t, i + 1 < starts.length ? starts[i + 1] : duration]);
  const out = []; let on = false, k = 0;
  for (const [a, b] of spans) {
    if (b - a < minS) continue;
    on = !on;
    if (a < 1) { on = false; continue; }
    if (!on) continue;
    const t1 = Math.min(b, a + maxS);
    if (cues.some((c) => a < (c.end ?? 0) + 0.2 && t1 > (c.start ?? 0) - 0.2)) { on = false; continue; }
    out.push({ t0: Number(a.toFixed(3)), t1: Number(t1.toFixed(3)), z: zooms[k++ % zooms.length] });
  }
  return out;
}

const ABBREV = /^(mr|mrs|ms|dr|st|jr|sr|vs|inc|co|corp|ltd|llc|no|approx)\.$/i;
export function endsSentence(word) {
  const t = String(word || '').trim().replace(/["'“”‘’)\]]+$/, '');
  if (!/[.?!]$/.test(t)) return false;
  if (/[?!]$/.test(t)) return true;
  if (ABBREV.test(t) || /^([a-z]\.){2,}$/i.test(t)) return false;
  return true;
}

export function groupWords(words, perGroup) {
  const groups = [];
  let cur = null;
  for (const w of words) {
    const prev = cur && cur.words[cur.words.length - 1];
    const brk = !cur || cur.words.length >= perGroup || w.br === true || (w.start - prev.end > 0.6) || endsSentence(prev.word);
    if (brk) { cur = { words: [w], start: w.start, end: w.end }; groups.push(cur); }
    else { cur.words.push(w); cur.end = w.end; }
  }
  return groups;
}

export function groupAt(groups, t) {
  let g = null;
  for (const x of groups) { if (x.start <= t + 0.05) g = x; else break; }
  if (!g || t > g.end + 1.0) return null;
  return g;
}

export function hookSaidEnd(hookText, words) {
  const norm = (s) => String(s || '').toLowerCase().replace(/\*/g, '').replace(/[^a-z0-9$%'\s]/g, ' ').split(/\s+/).filter(Boolean);
  const want = norm(hookText);
  if (!want.length || !words || !words.length) return null;
  let wi = 0, matched = 0, lastEnd = null, skips = 0;
  for (const w of words) {
    if (w.start > 12) break;
    const tok = norm(w.word)[0];
    if (!tok) continue;
    if (wi < want.length && tok === want[wi]) { matched++; lastEnd = w.end; wi++; skips = 0; continue; }
    if (wi + 1 < want.length && tok === want[wi + 1]) { matched++; lastEnd = w.end; wi += 2; skips = 0; continue; }
    if (matched && ++skips > 3) { skips = 0; }
  }
  return matched >= Math.ceil(want.length * 0.7) && lastEnd != null ? lastEnd : null;
}

export function hookParts(text) {
  const parts = String(text || '').split('*');
  const out = [];
  parts.forEach((part, i) => {
    const words = part.trim().split(/\s+/).filter(Boolean);
    if (!words.length) return;
    out.push({ gold: i % 2 === 1, words });
  });
  return out;
}

export const SMALL_WORDS = new Set(['a', 'an', 'the', 'of', 'to', 'in', 'on', 'at', 'for', 'and', 'or', 'but', 'is', 'by', 'my', 'your', 'i']);
export function chooseLineBreaks(words, space, maxW, { texts = [], maxLines = 4 } = {}) {
  const n = words.length;
  if (!n) return [];
  if (words.some((x) => x.w > maxW + 0.5)) return null;
  const goldIdx = words.map((x, i) => (x.gold ? i : -1)).filter((i) => i >= 0);
  const g0 = goldIdx.length ? goldIdx[0] : -1, g1 = goldIdx.length ? goldIdx[goldIdx.length - 1] : -1;
  let goldW = 0; for (let i = g0; i >= 0 && i <= g1; i++) goldW += words[i].w + (i > g0 ? space : 0);
  const goldFits = g0 >= 0 && goldW <= maxW + 0.5;
  let best = null;
  for (let mask = 0; mask < 1 << (n - 1); mask++) {
    const lines = []; let start = 0;
    for (let i = 0; i < n - 1; i++) if (mask & (1 << i)) { lines.push([start, i]); start = i + 1; }
    lines.push([start, n - 1]);
    if (lines.length > maxLines) continue;
    const widths = lines.map(([a, b]) => { let w = 0; for (let i = a; i <= b; i++) w += words[i].w + (i > a ? space : 0); return w; });
    if (widths.some((w) => w > maxW + 0.5)) continue;
    const widest = Math.max(...widths);
    let cost = widths.reduce((c, w) => c + ((widest - w) / maxW) ** 2, 0) * 100;
    cost += (lines.length - 1) * 18;
    if (goldFits) {
      const split = lines.some(([a, b]) => a > g0 && a <= g1);
      if (split) cost += 400;
      else if (!lines.some(([a]) => a === g0) && g0 > 0) cost += 10;
    }
    const [la, lb] = lines[lines.length - 1];
    if (lines.length > 1 && la === lb && String(texts[la] || '').replace(/[^\p{L}\p{N}]/gu, '').length <= 4) cost += 120;
    for (const [, b] of lines.slice(0, -1)) if (SMALL_WORDS.has(String(texts[b] || '').toLowerCase().replace(/[^a-z]/g, ''))) cost += 60;
    if (!best || cost < best.cost) best = { cost, sizes: lines.map(([a, b]) => b - a + 1) };
  }
  return best ? best.sizes : null;
}

export function parseFigure(text) {
  const m = String(text || '').match(/^(.*?)(-?\d[\d,]*(?:\.\d+)?)(.*)$/s);
  if (!m) return null;
  const value = Number(m[2].replace(/,/g, ''));
  if (!Number.isFinite(value)) return null;
  const decimals = (m[2].split('.')[1] || '').length;
  const grouped = /,/.test(m[2]) || Math.abs(value) >= 1000;
  return { prefix: m[1], value, suffix: m[3], decimals, grouped };
}

export function formatFigure(fig, v) {
  const n = fig.decimals ? v.toFixed(fig.decimals) : String(Math.round(v));
  const [int, frac] = n.split('.');
  const withGroups = fig.grouped ? int.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : int;
  return `${fig.prefix}${withGroups}${frac != null ? '.' + frac : ''}${fig.suffix}`;
}

export function faceAt(track, t) {
  if (!track || !track.frames || !track.frames.length) return null;
  const i = Math.max(0, Math.min(track.frames.length - 1, Math.round(t * track.fps)));
  for (let d = 0; d < 8; d++) {
    const a = track.frames[i - d], b = track.frames[i + d];
    if (a && a.face) return a.face;
    if (b && b.face) return b.face;
  }
  return null;
}

export function boardAt(track, t) {
  if (!track || !track.frames || !track.frames.length) return null;
  const i = Math.max(0, Math.min(track.frames.length - 1, Math.round(t * track.fps)));
  for (let d = 0; d < 8; d++) {
    const a = track.frames[i - d], b = track.frames[i + d];
    if (a && a.board) return a.board;
    if (b && b.board) return b.board;
  }
  return null;
}

export function hairTop(face) { return face[1] - face[3] * 0.3; }

export function headroom(face, lookOrPlan) {
  if (!face) return 0;
  return hairTop(face) - cardBoundsFor(lookOrPlan).y;
}

export function clearBoxes(cx, cy, w, h, boxes, pad = 20) {
  let x = cx, y = cy;
  for (let pass = 0; pass < 3; pass++) {
    const hit = boxes.find((b) => x - w / 2 < b[0] + b[2] + pad && x + w / 2 > b[0] - pad && y - h / 2 < b[1] + b[3] + pad && y + h / 2 > b[1] - pad);
    if (!hit) break;
    const bcx = hit[0] + hit[2] / 2;
    x = x <= bcx ? hit[0] - pad - w / 2 : hit[0] + hit[2] + pad + w / 2;
    if (x - w / 2 < 0 || x + w / 2 > W) { x = cx; y = hit[1] - pad - h / 2; }
  }
  return { cx: x, cy: y };
}

export function tipAt(track, t, t0) {
  if (!track || !track.frames) return null;
  const i0 = Math.max(0, Math.floor(t0 * track.fps));
  const i1 = Math.min(track.frames.length - 1, Math.floor(t * track.fps));
  for (let i = i1; i >= i0; i--) { const f = track.frames[i]; if (f && f.pointing && f.tip) return { tip: f.tip, live: i === i1 || i >= i1 - 2 }; }
  return null;
}

export function camAt(track, t) {
  const cam = track && track.camera;
  if (!cam || !Array.isArray(cam.frames) || !cam.frames.length || cam.reliable === false) return null;
  const x = Math.max(0, t * (cam.fps || 30));
  const i = Math.min(cam.frames.length - 1, Math.floor(x)), j = Math.min(cam.frames.length - 1, i + 1), f = Math.min(1, Math.max(0, x - i));
  const a = cam.frames[i], b = cam.frames[j];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, (a[2] ?? 1) + ((b[2] ?? 1) - (a[2] ?? 1)) * f];
}

export function camRel(track, t, anchorT) {
  const a = camAt(track, anchorT), b = camAt(track, t);
  if (!a || !b) return { dx: 0, dy: 0, s: 1 };
  const s = b[2] / (a[2] || 1);
  return { dx: b[0] - s * a[0], dy: b[1] - s * a[1], s };
}

export function roomRectAt(rect, track, t, anchorT) {
  const r = camRel(track, t, anchorT);
  return { x: r.s * rect.x + r.dx, y: r.s * rect.y + r.dy, w: r.s * rect.w, h: r.s * rect.h };
}

export function cameraUsable(track, t0, t1) {
  const cam = track && track.camera;
  if (!cam) return true;
  if (cam.reliable === false) return false;
  return !(cam.badSpans || []).some(([a, b]) => Math.min(b, t1) - Math.max(a, t0) > 0.5);
}

export function faceLerp(track, t) {
  if (!track || !track.frames || !track.frames.length) return null;
  const x = Math.max(0, t * track.fps);
  const i = Math.min(track.frames.length - 1, Math.floor(x));
  let a = null, b = null, ia = i, ib = i + 1;
  for (let d = 0; d < 8 && !a; d++) { const fr = track.frames[i - d]; if (fr && fr.face) { a = fr.face; ia = i - d; } }
  for (let d = 0; d < 8 && !b; d++) { const fr = track.frames[i + 1 + d]; if (fr && fr.face) { b = fr.face; ib = i + 1 + d; } }
  if (!a && !b) return null;
  if (!a) return b.slice();
  if (!b) return a.slice();
  const u = ib === ia ? 0 : Math.min(1, Math.max(0, (x - ia) / (ib - ia)));
  return a.map((v, k) => v + (b[k] - v) * u);
}

const deadZone = (d, z) => Math.sign(d) * Math.max(0, Math.abs(d) - z);

export function headFollow(track, t, t0, fps = 30, maxStep = 8) {
  const f0 = faceLerp(track, t0);
  if (!f0) return null;
  let cx = f0[0] + f0[2] / 2, cy = f0[1] + f0[3] / 2, fh = f0[3];
  const n = Math.max(0, Math.floor((t - t0) * fps + 1e-6));
  for (let k = 1; k <= n; k++) {
    const fb = faceLerp(track, t0 + k / fps);
    if (!fb) continue;
    let dx = deadZone(fb[0] + fb[2] / 2 - cx, 20) * 0.4, dy = deadZone(fb[1] + fb[3] / 2 - cy, 20) * 0.4;
    const d = Math.hypot(dx, dy);
    if (d > maxStep) { dx *= maxStep / d; dy *= maxStep / d; }
    cx += dx; cy += dy;
    fh += Math.max(-maxStep, Math.min(maxStep, (fb[3] - fh) * 0.2));
  }
  return [cx, cy, fh];
}

export function faceMeanRoom(track, t0, t1, anchorT = t0) {
  if (!track || !track.frames) return null;
  const m = [0, 0, 0, 0]; let n = 0;
  for (const f of track.frames) {
    if (!f.face || f.t < t0 || f.t > t1) continue;
    const r = camRel(track, f.t, anchorT);
    m[0] += (f.face[0] - r.dx) / r.s; m[1] += (f.face[1] - r.dy) / r.s; m[2] += f.face[2] / r.s; m[3] += f.face[3] / r.s; n++;
  }
  return n ? m.map((v) => Math.round(v / n)) : null;
}

export function textRectFor(cue) {
  if (cue.textRect) return cue.textRect;
  return cue.proof === 'youtube' ? { x: 0.4, y: 0, w: 0.6, h: 1 } : { x: 0, y: 0, w: 1, h: 1 };
}

export function minWidthFor(cue) {
  if (cue.proof === 'youtube') return 940;
  if (cue.proof === 'headline' && cue.fontPx > 0 && cue.w > 0) return Math.min(940, Math.max(700, Math.ceil(40 * cue.w / cue.fontPx)));
  return 700;
}

const rectsOverlap = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

export function slotFor(anchor, cardW, cardH, face) {
  const slots = {
    left: { cx: 300, cy: 640 },
    right: { cx: 780, cy: 640 },
    top: { cx: 540, cy: 330 },
  };
  const order = anchor === 'right' ? ['right', 'left', 'top'] : anchor === 'top' ? ['top', 'left', 'right'] : ['left', 'right', 'top'];
  if (!face) return { ...slots[order[0]], slot: order[0] };
  const fr = { x: face[0] - 30, y: face[1] - 30, w: face[2] + 60, h: face[3] + 60 };
  for (const s of order) {
    const c = slots[s];
    const r = { x: c.cx - cardW / 2, y: c.cy - cardH / 2, w: cardW, h: cardH };
    if (!rectsOverlap(r, fr)) return { ...c, slot: s };
  }
  const c = slots[order[0]];
  const above = fr.y - 20 - cardH / 2, below = fr.y + fr.h + 20 + cardH / 2;
  const cy = above - cardH / 2 >= 60 ? above : below + cardH / 2 <= 1270 ? below : Math.max(cardH / 2 + 60, above);
  return { cx: c.cx, cy, slot: order[0] };
}

export const HUE_NAMES = { red: [[345, 360], [0, 12]], orange: [[12, 40]], yellow: [[40, 70]], green: [[70, 165]], teal: [[165, 195]], cyan: [[180, 200]], blue: [[195, 255]], purple: [[255, 300]], violet: [[255, 290]], magenta: [[290, 330]], pink: [[300, 345]] };
export function lintPalette(colors, never = []) {
  const ranges = (never || []).flatMap((n) => HUE_NAMES[String(n).toLowerCase()] || []);
  if (!ranges.length) return [];
  const bad = [];
  for (const [name, hex] of Object.entries(colors)) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex));
    if (!m) continue;
    const r = parseInt(m[1].slice(0, 2), 16) / 255, g = parseInt(m[1].slice(2, 4), 16) / 255, b = parseInt(m[1].slice(4, 6), 16) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (d < 0.08) continue;
    let h = 0;
    if (max === r) h = ((g - b) / d) % 6; else if (max === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
    if (ranges.some(([a, b]) => h >= a && h <= b)) bad.push(`${name} ${hex} (hue ${Math.round(h)})`);
  }
  return bad;
}

export function coverOf(occ, rect, t0, t1, opts = {}) {
  const zero = { head: 0, body: 0, block: 0, text: 0, any: 0, off: 0, textOff: 0 };
  if (!occ || !occ.fps) return zero;
  const bounds = opts.bounds || { x: 0, y: 0, w: W, h: H };
  const offOf = (r) => { const ix = Math.max(0, Math.min(r.x + r.w, bounds.x + bounds.w) - Math.max(r.x, bounds.x)), iy = Math.max(0, Math.min(r.y + r.h, bounds.y + bounds.h) - Math.max(r.y, bounds.y)); return 1 - (ix * iy) / Math.max(1, r.w * r.h); };
  const head = occ.head || [], body = occ.body || occ.frames || [], block = occ.block || [];
  const n = Math.max(head.length, body.length, block.length);
  if (!n) return zero;
  const tr = opts.textRect || { x: 0, y: 0, w: 1, h: 1 };
  const sx = occ.w / W, sy = occ.h / H;
  const cellsOf = (r) => ({ x0: Math.max(0, Math.floor(r.x * sx)), x1: Math.min(occ.w, Math.ceil((r.x + r.w) * sx)), y0: Math.max(0, Math.floor(r.y * sy)), y1: Math.min(occ.h, Math.ceil((r.y + r.h) * sy)) });
  const share = (frames, c) => {
    const cells = Math.max(1, (c.x1 - c.x0) * (c.y1 - c.y0));
    let hit = 0;
    for (const f of frames) { if (!f) continue; for (let y = c.y0; y < c.y1; y++) for (let x = c.x0; x < c.x1; x++) if (f[y * occ.w + x] > 127) hit++; }
    return Math.min(1, hit / cells);
  };
  const out = { ...zero };
  if (opts.series) out.series = [];
  const i0 = Math.max(0, Math.floor(t0 * occ.fps)), i1 = Math.min(n - 1, Math.ceil(t1 * occ.fps));
  for (let i = i0; i <= i1; i++) {
    const r = opts.track && opts.anchorT != null ? roomRectAt(rect, opts.track, i / occ.fps, opts.anchorT) : rect;
    const c = cellsOf(r);
    const trect = { x: r.x + tr.x * r.w, y: r.y + tr.y * r.h, w: tr.w * r.w, h: tr.h * r.h };
    const noText = !(trect.w > 0 && trect.h > 0);
    const ct = cellsOf(trect);
    const s = { t: i / occ.fps, head: share([head[i]], c), body: share([body[i]], c), block: share([block[i]], c), text: noText ? 0 : share([head[i], body[i]], ct), off: offOf(r), textOff: noText ? 0 : offOf(trect) };
    out.head = Math.max(out.head, s.head);
    out.body = Math.max(out.body, s.body);
    out.block = Math.max(out.block, s.block);
    out.text = Math.max(out.text, s.text);
    out.any = Math.max(out.any, share([head[i], body[i], block[i]], c));
    out.off = Math.max(out.off, s.off);
    out.textOff = Math.max(out.textOff, s.textOff);
    if (out.series) out.series.push(s);
  }
  return out;
}

export function candidateSpots(size, face, look, widths, bounds) {
  const b = bounds || cardBoundsFor(look);
  const topSafe = b.y, bottomSafe = b.y + b.h;
  const spots = [];
  const ws = (widths && widths.length ? widths : [size.w, Math.round(size.w * 0.85), Math.max(700, Math.round(size.w * 0.74))]).filter((w, i, a) => a.indexOf(w) === i);
  for (const w of ws) {
    const h = Math.round(size.h * w / size.w);
    const pushRect = (cx, cy, tag, over = 0) => {
      const x = Math.max(16 - over * w, Math.min(W - w - 16 + over * w, cx - w / 2)), y = Math.max(topSafe, Math.min(bottomSafe - h, cy - h / 2));
      spots.push({ x, y, w, h, tag });
    };
    if (face) {
      const hair = hairTop(face), fcx = face[0] + face[2] / 2, chin = face[1] + face[3];
      const shoulderL = fcx - face[2] * 0.9, shoulderR = fcx + face[2] * 0.9, chestY = chin + face[3] * 0.6;
      pushRect(shoulderL + w * 0.25 - w / 2, chestY, 'shoulder-left', 0.25);
      pushRect(shoulderR - w * 0.25 + w / 2, chestY, 'shoulder-right', 0.25);
      pushRect(fcx, hair + h * 0.3 - h / 2, 'behind-head');
      const aboveY = hair - 30 - h / 2;
      pushRect(fcx, aboveY, 'above');
      pushRect(fcx - w * 0.3, aboveY, 'above-left');
      pushRect(fcx + w * 0.3, aboveY, 'above-right');
      pushRect(fcx - face[2] * 0.6 - w / 2, face[1] + face[3] * 0.2, 'left');
      pushRect(fcx + face[2] * 0.6 + w / 2, face[1] + face[3] * 0.2, 'right');
    }
    pushRect(W / 2, topSafe + h / 2, 'top');
    pushRect(w / 2 + 16, topSafe + h / 2, 'top-left');
    pushRect(W - w / 2 - 16, topSafe + h / 2, 'top-right');
  }
  return spots;
}

const LIMITS = { head: 0.10, body: 0.25, text: 0.10, block: 0.10, off: 0.15, textOff: 0.02 };

export function placeCard(size, ctx) {
  const { face, occ, t0, t1, look = 'fullframe', track = null, hasMatte = false } = ctx;
  const anchorT = ctx.anchorT ?? t0;
  const limits = { ...LIMITS, ...(ctx.limits || {}) };
  const minClear = ctx.minClear ?? 2.0;
  const textRect = ctx.textRect || { x: 0, y: 0, w: 1, h: 1 };
  const minW = Math.min(size.w, Math.max(size.w < 940 ? 400 : 700, ctx.minW || 700));
  const widths = [940, 880, 820, 760, 700].map((w) => Math.round(w * size.w / 940)).filter((w) => w >= minW);
  if (!widths.length) widths.push(size.w);
  const bounds = ctx.bounds || cardBoundsFor(look);
  const topSafe = bounds.y, bottomSafe = bounds.y + bounds.h;
  const roomOk = cameraUsable(track, t0, t1);
  const measure = (sp, pinned) => coverOf(occ, sp, t0, t1, pinned ? { textRect, track, anchorT, bounds, series: true } : { textRect, bounds, series: true });
  const offLimitFor = (sp) => (sp.tag.startsWith('shoulder') ? 0.25 + limits.off : limits.off);
  const sampleOk = (s, offLimit, mode) => s.head <= limits.head && s.block <= limits.block && s.off <= offLimit && s.textOff <= limits.textOff && (mode === 'head' || (s.body <= limits.body && s.text <= limits.text));
  const clearUntilOf = (c, offLimit, mode) => { for (const s of c.series || []) if (!sampleOk(s, offLimit, mode)) return Math.max(t0, s.t); return t1; };
  const tried = [];
  const shape = (sp, mode, c, clearUntil, extra = {}) => ({ mode, x: Math.round(sp.x), y: Math.round(sp.y), w: sp.w, h: sp.h, tag: sp.tag, head: +c.head.toFixed(3), body: +c.body.toFixed(3), block: +c.block.toFixed(3), text: +c.text.toFixed(3), front: mode === 'room' ? !hasMatte : true, anchorT, off: null, clearUntil: +clearUntil.toFixed(2), ...extra });
  let best = null;
  const consider = (sp, mode, c, extra) => {
    const cu = clearUntilOf(c, offLimitFor(sp), mode);
    if (cu >= t1 - 1e-6) return shape(sp, mode, c, t1, extra);
    if (cu - t0 >= minClear && (!best || cu > best.clearUntil + 1e-6)) best = shape(sp, mode, c, cu, extra);
    if (ctx.explain) tried.push({ tag: sp.tag, mode, w: sp.w, x: Math.round(sp.x), y: Math.round(sp.y), head: +c.head.toFixed(2), body: +c.body.toFixed(2), text: +c.text.toFixed(2), block: +c.block.toFixed(2), out: +c.off.toFixed(2), textOut: +c.textOff.toFixed(2), clearFor: +(cu - t0).toFixed(1), excess: +Math.max(c.head - limits.head, c.body - limits.body, c.text - limits.text, c.block - limits.block, c.off - offLimitFor(sp), c.textOff - limits.textOff).toFixed(2) });
    return null;
  };
  if (roomOk) {
    for (const sp of candidateSpots(size, face, look, widths, bounds)) { const hit = consider(sp, 'room', measure(sp, true)); if (hit) return { ...hit, ...explainOf() }; }
  }
  function explainOf() { return ctx.explain ? { tried: tried.sort((a, b) => a.excess - b.excess).slice(0, 6), roomOk } : {}; }
  if (!face) {
    const w = widths[0], h = Math.round(size.h * w / size.w);
    const sp = { x: Math.round(W / 2 - w / 2), y: topSafe, w, h, tag: 'top' };
    const hit = consider(sp, roomOk ? 'room' : 'head', measure(sp, roomOk));
    if (hit) return { ...hit, ...explainOf() };
  } else {
    const fcx = face[0] + face[2] / 2, brow = face[1] - 10, chin = face[1] + face[3];
    const xFor = (w, h, cy) => { let cx = fcx; if (ctx.boxes && ctx.boxes.length) cx = clearBoxes(cx, cy, w, h, ctx.boxes).cx; return Math.round(Math.max(16, Math.min(W - w - 16, cx - w / 2))); };
    const headSpot = (tag, y, w, h) => ({ x: xFor(w, h, y + h / 2), y: Math.round(y), w, h, tag });
    const passes = [
      (w, h) => { const y = Math.max(topSafe, hairTop(face) - 30 - h); return y + h <= brow ? headSpot('above', y, w, h) : null; },
      (w, h) => { const y = chin + 20; return y + h <= bottomSafe ? headSpot('below', y, w, h) : null; },
      (w, h) => { const y = Math.max(topSafe, brow - h); return y + h <= brow ? headSpot('above', y, w, h) : null; },
    ];
    const variants = widths.map((w) => ({ w, h: Math.round(size.h * w / size.w), memberW: null }));
    if (ctx.cards && ctx.cards.length) {
      const memberW = Object.fromEntries(ctx.cards.map((c) => [c.id, Math.min(widths[0], c.minW)]));
      variants.push({ w: widths[0], h: Math.max(...ctx.cards.map((c) => c.h(memberW[c.id]))), memberW });
    }
    for (const pass of passes) for (const v of variants) {
      const sp = pass(v.w, v.h); if (!sp) continue;
      const hit = consider(sp, 'head', measure(sp, false), v.memberW ? { memberW: v.memberW } : {});
      if (hit) return { ...hit, ...explainOf() };
    }
    for (const v of variants) for (const [cx, tag] of [[W / 2, 'top'], [v.w / 2 + 16, 'top-left'], [W - v.w / 2 - 16, 'top-right']]) {
      const sp = { x: Math.round(cx - v.w / 2), y: topSafe, w: v.w, h: v.h, tag };
      const hit = consider(sp, 'head', measure(sp, false), v.memberW ? { memberW: v.memberW } : {});
      if (hit) return { ...hit, ...explainOf() };
    }
  }
  if (best) return { ...best, ...explainOf() };
  const w = widths[widths.length - 1], h = Math.round(size.h * w / size.w);
  return { mode: 'head', x: Math.round(W / 2 - w / 2), y: topSafe, w, h, tag: 'none', head: 1, body: 0, block: 0, text: 1, front: true, anchorT, off: null, clearUntil: t0, ...explainOf() };
}

export const LW = 1920;
export const LH = 1080;
export const LONG_LOOKS = ['studio', 'loft', 'gallery', 'paper', 'ink', 'split', 'fullframe', 'letterbox', 'card'];
export const LONG_LAYOUTS = ['center', 'left', 'right', 'punch', 'back', 'out', 'split'];
const LONG_KIND = { studio: 'set', loft: 'set', gallery: 'set', paper: 'room', ink: 'room', split: 'split', fullframe: 'plain', letterbox: 'plain', card: 'plain' };
const LONG_ALLOWED = { set: ['center', 'left', 'right', 'punch', 'back'], room: ['center', 'left', 'right', 'punch', 'out'], split: ['center', 'punch', 'split'], plain: ['center', 'left', 'right', 'punch', 'out'] };
export const LONG_CARDS = { studio: 'set', loft: 'ink', gallery: 'split', paper: 'paper', ink: 'ink', split: 'split', fullframe: 'set', letterbox: 'ink', card: 'set' };
export const LONG_SETS = { studio: { set: 'kit/stage/studio.jpg', y: 0.42 }, loft: { set: 'kit/stage/loft.jpg', y: 0.47 }, gallery: { set: 'kit/stage/gallery.jpg', y: 0.55 } };
export const LONG_DEFAULTS = { faceX: 960, faceY: 330, nudge: 220, setW: 1152, setH: 2048 };
export const NUDGE_MAX = 260;
export const LETTERBOX = { y: 113, h: 854 };
export const CARD16 = { x: 36, y: 36, w: 1848, h: 1008, r: 40, border: 10 };
export const longKind = (look) => LONG_KIND[look] || 'plain';

export function registerStages(presets = {}) {
  for (const [name, s] of Object.entries(presets || {})) {
    if (!s || !STAGE_STYLES.includes(s.style)) continue;
    STAGE_PRESETS[name] = { style: s.style, cards: s.cards || 'ink', ...(s.set ? { set: s.set } : {}), ...(s.drawn ? { drawn: s.drawn } : {}) };
    LONG_KIND[name] = s.style === 'set' ? 'set' : s.style === 'split' ? 'split' : 'room';
    LONG_CARDS[name] = s.cards || (s.style === 'set' ? 'ink' : s.style);
    if (s.style === 'set') LONG_SETS[name] = { set: s.set || null, drawn: s.drawn || null, y: Number.isFinite(s.y) ? s.y : 0.45 };
    if (!LONG_LOOKS.includes(name)) LONG_LOOKS.push(name);
  }
  return Object.keys(presets || {});
}
export const hasCutout = (look) => ['set', 'room', 'split'].includes(longKind(look));

export function normalizeLong(input) {
  const p = { ...input };
  p.format = 'long';
  p.look = p.look || 'fullframe';
  p.fps = p.fps || 30;
  p.size = [LW, LH];
  p.words = (p.words || []).map((w) => ({ word: String(w.word ?? ''), start: Number(w.start), end: Number(w.end), ...(w.br ? { br: true } : {}) }));
  p.matte = p.matte || null;
  p.sfx = p.sfx !== false;
  p.hook = { text: '' };
  p.cues = [];
  p.captions = { size: 0, perGroup: 3, none: true };
  const set = LONG_SETS[p.look] || null;
  const st = { ...LONG_DEFAULTS, plate: null, set: set ? set.set : null, ...(set && set.drawn ? { drawn: set.drawn } : {}), setY: set ? set.y : 0.5, setW: (set && set.w) || 1152, setH: (set && set.h) || 2048, ...(p.stage || {}) };
  st.style = longKind(p.look);
  if (st.style === 'plain') st.plate = null;
  st.cards = LONG_CARDS[p.look] || 'set';
  st.face = Array.isArray(st.face) && st.face.length === 4 ? st.face.map(Number) : [st.faceX - 120, st.faceY - 160, 240, 310];
  p.stage = st;
  p.beats = (p.beats || []).map((b, i) => ({
    id: b.id || `beat${i + 1}`, layout: b.layout || 'center', t0: Number(b.t0), t1: Number(b.t1),
    items: (b.items || []).map((it, j) => ({ id: it.id || `b${i + 1}i${j + 1}`, at: 0, ...(it.kind === 'title' ? { size: TITLE_SIZE16 } : {}), ...it })),
  })).sort((a, b) => a.t0 - b.t0);
  p.sounds = Array.isArray(p.sounds) ? p.sounds : [];
  if (Array.isArray(p.punches)) p.punches = p.punches.map((x) => ({ t0: Number(x.t0), t1: Number(x.t1), z: Number(x.z) || 1.3, push: Boolean(x.push) }));
  else p.punches = p.punches === false || p.punches === 'none' ? [] : planPunches(p.words, Number(p.duration) || 0, busySpans(p.beats));
  if (p.look === 'card') p.card = { label: '', handle: '', lifeS: 5.6, logo: null, topic: '', ...(p.card || {}) };
  p.debug = Boolean(p.debug);
  return p;
}

export function busySpans(beats) {
  return (beats || []).filter((b) => b.items.length || !['center', 'punch'].includes(b.layout)).map((b) => [b.t0, b.t1]);
}

export function planPunches(words, duration, busy = []) {
  const out = [];
  const heard = words || [];
  const free = (t0, t1) => !busy.some(([a, b]) => a < t1 + 0.6 && b > t0 - 0.3);
  let last = -20, n = 0;
  for (let i = 0; i < heard.length - 1; i++) {
    const t = heard[i + 1].start;
    if (t - last < 30 || t < 12 || t > duration - 10) continue;
    if (heard[i + 1].start - heard[i].end < 0.25) continue;
    let j = i + 1;
    while (j < heard.length - 1 && (heard[j].end - t < 4 || heard[j + 1].start - heard[j].end < 0.25) && heard[j].end - t < 7) j++;
    const end = Math.min(duration, heard[j].end + 0.1);
    if (!free(t, end)) continue;
    const push = n % 3 === 2;
    out.push({ t0: +t.toFixed(3), t1: +end.toFixed(3), z: push ? 1.18 : n % 2 ? 1.45 : 1.3, push });
    last = end; n++;
  }
  return out;
}

export function punchAt(punches, t) {
  for (const x of punches || []) {
    if (t < x.t0 || t >= x.t1) continue;
    if (!x.push) return x.z;
    const u = Math.min(1, Math.max(0, (t - x.t0) / Math.max(0.01, x.t1 - x.t0)));
    return 1 + (x.z - 1) * (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2);
  }
  return 1;
}

function pose16(layout, p) {
  const n = (p.stage && p.stage.nudge) || LONG_DEFAULTS.nudge;
  const plain = longKind(p.look) === 'plain';
  const P = {
    center: { x: 0, y: 0, s: 1, blur: 0, dim: 0 },
    left: { x: plain ? 0 : -n, y: 0, s: 1, blur: 3, dim: 0.12 },
    right: { x: plain ? 0 : n, y: 0, s: 1, blur: 3, dim: 0.12 },
    punch: { x: 0, y: 0, s: 1.3, blur: 2, dim: 0.06 },
    back: { x: 420, y: 80, s: 0.92, blur: 7, dim: 0.3, bgS: 0.8 },
    split: { x: 320, y: 0, s: 1, blur: 4, dim: 0.1 },
    out: { x: 0, y: 0, s: 1, blur: 0, dim: 0 },
  };
  return P[layout] || P.center;
}
const GLIDES16 = new Set(['center', 'left', 'right']);
export function isCut16(a, b) { return a !== b && !(GLIDES16.has(a) && GLIDES16.has(b) && (a === 'center' || b === 'center')); }

export function stageAt16(p, t) {
  const beats = p.beats || [];
  const b = beatAt(p, t);
  const zoom = punchAt(p.punches, t);
  if (!b) return { beat: null, prev: null, k: 1, x: 0, y: 0, s: zoom, zoom, blur: 0, dim: 0, bgS: 1, hidden: false };
  const prev = beats[beats.indexOf(b) - 1] || b;
  const k = prev === b || isCut16(prev.layout, b.layout) ? 1 : settle(t - b.t0);
  const A = pose16(prev.layout, p), B = pose16(b.layout, p);
  const mix = (a, c) => a + (c - a) * k;
  return { beat: b, prev, k, x: mix(A.x, B.x), y: mix(A.y, B.y), s: mix(A.s, B.s) * zoom, zoom, blur: mix(A.blur, B.blur), dim: mix(A.dim, B.dim), bgS: mix(A.bgS || 1, B.bgS || 1), hidden: b.layout === 'out' };
}

export function stageGeom16(layout, p) {
  const kind = longKind(p.look);
  const fx = (p.stage && p.stage.faceX) || LONG_DEFAULTS.faceX;
  const n = kind === 'plain' ? 0 : ((p.stage && p.stage.nudge) || LONG_DEFAULTS.nudge);
  let y = 120, h = 840;
  if (p.look === 'letterbox') { y = LETTERBOX.y + 30; h = LETTERBOX.h - 60; }
  if (p.look === 'card') { y = CARD16.y + 70; h = CARD16.h - 140; }
  const SHOULDER = 400;
  if (layout === 'left') { const x = fx - n + SHOULDER + 20; return { x, y, w: Math.min(760, 1860 - x), h }; }
  if (layout === 'right') { const x1 = fx + n - SHOULDER - 20, w = Math.min(760, x1 - 60); return { x: x1 - w, y, w, h }; }
  if (layout === 'back') return { x: 60, y, w: fx + 420 - 370 - 40 - 60, h };
  if (layout === 'split') return { x: 50, y: 150, w: 540, h: 780 };
  if (layout === 'out') return { x: 160, y, w: 1600, h };
  const x = fx + SHOULDER + 40;
  return { x, y, w: Math.min(520, 1880 - x), h };
}

export function faceOnScreen(p, pose) {
  const [fx, fy, fw, fh] = p.stage.face;
  const cx = fx + fw / 2 + pose.x, cy = fy + fh / 2 + pose.y;
  return { x: cx - (fw * pose.s) / 2, y: cy - (fh * pose.s) / 2, w: fw * pose.s, h: fh * pose.s };
}

const EM = { set: 0.56, paper: 0.56, split: 0.55, ink: 0.47 };
const TITLE_SIZE16 = 84;
export function typeSize16(layout, w) { return layout === 'out' ? 64 : w < 560 ? 40 : 50; }
export function titleLines(p, it) {
  const words = p.words.slice(it.from, it.to + 1).map((w) => String(w.word).trim());
  const breaks = new Set(it.breaks || []);
  const lines = [[]];
  words.forEach((w, k) => { lines[lines.length - 1].push(w); if (breaks.has(it.from + k) && k < words.length - 1) lines.push([]); });
  return lines.map((l) => l.join(' '));
}

function validateLong(p, errs) {
  const kind = longKind(p.look);
  if (!LONG_LOOKS.includes(p.look)) { errs.push(`look must be one of ${LONG_LOOKS.join('|')}`); return; }
  if (hasCutout(p.look) && !p.matte) errs.push(`the ${p.look} look needs his cutout (matte)`);
  if (kind === 'set' && !p.stage.set && !p.stage.drawn) errs.push(`the ${p.look} look needs stage.set`);
  if ((kind === 'room' || kind === 'split') && !p.stage.plate) errs.push(`the ${p.look} look needs the clean plate of his room (stage.plate)`);
  const n = p.stage.nudge;
  if (!(n >= 120 && n <= NUDGE_MAX)) errs.push(`stage.nudge is ${n} px; a nudge is small (120 to ${NUDGE_MAX} px of 1920)`);
  if (!p.beats.length) { errs.push('long form needs beats (center beats for the plain stretches)'); return; }
  if (Math.abs(p.beats[0].t0) > 0.05) errs.push('the first beat must start at 0');
  const allowed = LONG_ALLOWED[kind];
  const pad = 24;
  p.beats.forEach((b, i) => {
    if (!LONG_LAYOUTS.includes(b.layout)) errs.push(`${b.id}: layout must be one of ${LONG_LAYOUTS.join('|')}`);
    else if (!allowed.includes(b.layout)) errs.push(`${b.id}: the ${p.look} look uses ${allowed.join('|')} (not ${b.layout})`);
    if (!(b.t1 > b.t0)) errs.push(`${b.id}: needs t0 < t1`);
    const next = p.beats[i + 1];
    if (next && Math.abs(next.t0 - b.t1) > 0.05) errs.push(`${b.id}: ends at ${b.t1}s but the next beat starts at ${next.t0}s (beats must touch)`);
    if (!next && Math.abs(b.t1 - p.duration) > 0.1) errs.push(`${b.id}: the last beat must end with the video (${p.duration}s)`);
    if (b.items.length && b.t1 - b.t0 > 12) errs.push(`${b.id}: a card held ${(b.t1 - b.t0).toFixed(1)}s; change it within 12 s`);
    if (['left', 'right', 'back', 'out', 'split'].includes(b.layout) && !b.items.length) errs.push(`${b.id}: a ${b.layout} beat needs a card`);
    if (b.layout === 'punch' && b.items.length) errs.push(`${b.id}: a punch in is on his face only (no cards)`);
    const prev = p.beats[i - 1];
    if (prev && prev.layout !== b.layout && !isCut16(prev.layout, b.layout)) {
      const A = pose16(prev.layout, p), B = pose16(b.layout, p);
      if (Math.abs(A.x - B.x) > NUDGE_MAX || Math.abs(A.s - B.s) > 0.05) errs.push(`${b.id}: ${prev.layout} to ${b.layout} would slide him ${Math.abs(A.x - B.x)} px; only a small nudge glides`);
    }
    const g = stageGeom16(b.layout, p);
    const pose = pose16(b.layout, p);
    if (b.items.length && b.layout !== 'out') {
      const f = faceOnScreen(p, pose);
      if (g.x < f.x + f.w + pad && g.x + g.w > f.x - pad && g.y < f.y + f.h + pad && g.y + g.h > f.y - pad) errs.push(`${b.id}: the ${b.layout} card area (${Math.round(g.x)}..${Math.round(g.x + g.w)} px) runs over his face (${Math.round(f.x)}..${Math.round(f.x + f.w)} px)`);
    }
    if (g.x < 0 || g.x + g.w > LW || g.w < 360) errs.push(`${b.id}: the ${b.layout} card area does not fit the frame (x ${Math.round(g.x)}, w ${Math.round(g.w)})`);
    for (const it of b.items) {
      if (!STAGE_ITEMS.includes(it.kind)) errs.push(`${it.id}: kind must be one of ${STAGE_ITEMS.join('|')}`);
      if (it.at < 0 || it.at >= b.t1 - b.t0) errs.push(`${it.id}: enters ${it.at}s into a ${(b.t1 - b.t0).toFixed(1)}s beat`);
      const have = b.t1 - b.t0 - (it.at || 0);
      if (it.kind === 'title') {
        if (!(Number.isInteger(it.from) && Number.isInteger(it.to) && it.to >= it.from && it.to < p.words.length)) { errs.push(`${it.id}: title needs from and to (word indexes in the video)`); continue; }
        const text = p.words.slice(it.from, it.to + 1).map((w) => w.word).join(' ');
        const need = readSeconds(text);
        if (have < need - 0.05) errs.push(`${it.id}: "${text.trim()}" is on screen ${have.toFixed(2)}s, a viewer needs ${need}s to read it`);
        const size = it.size || TITLE_SIZE16, em = EM[p.stage.cards] || 0.56, room = g.w - 100;
        for (const line of titleLines(p, it)) if (line.length * size * em > room) errs.push(`${it.id}: the line "${line}" runs about ${Math.round(line.length * size * em)} px in a ${Math.round(room)} px card (add a break or a smaller size)`);
        if (size < 56) errs.push(`${it.id}: a ${size} px title is too small to read on a phone (56 px or more)`);
      }
      if (it.kind === 'type') {
        if (!it.text) errs.push(`${it.id}: type needs text`);
        else if (have < readSeconds(it.text) - 0.05) errs.push(`${it.id}: "${it.text}" is on screen ${have.toFixed(2)}s, a viewer needs ${readSeconds(it.text)}s`);
        const tsz = typeSize16(b.layout, g.w);
        if (it.text && it.text.length * tsz * 0.6 + tsz * 1.6 + 80 > g.w) errs.push(`${it.id}: "${it.text}" is too long for the ${Math.round(g.w)} px card`);
      }
      if ((it.kind === 'icon' || it.kind === 'grid') && have < 1.2) errs.push(`${it.id}: on screen ${have.toFixed(2)}s, at least 1.2 s`);
      if (it.kind === 'icon' && !it.icon) errs.push(`${it.id}: icon needs an icon name`);
      if (it.kind === 'grid' && !(it.icons && it.icons.length)) errs.push(`${it.id}: grid needs icons`);
    }
  });
  const busy = busySpans(p.beats);
  p.punches.forEach((x, i) => {
    if (!(x.t1 > x.t0) || x.t0 < 0 || x.t1 > p.duration + 0.05) errs.push(`punch ${i + 1}: needs 0 <= t0 < t1 <= duration`);
    if (!(x.z >= 1.1 && x.z <= 1.5)) errs.push(`punch ${i + 1}: zoom ${x.z} (1.1 to 1.5)`);
    if (busy.some(([a, b]) => a < x.t1 && b > x.t0)) errs.push(`punch ${i + 1}: ${x.t0}s to ${x.t1}s overlaps a card; a punch in is on his face only`);
    const nx = p.punches[i + 1];
    if (nx && nx.t0 < x.t1) errs.push(`punch ${i + 1}: overlaps the next one`);
  });
  for (const s of p.sounds) if (!STAGE_SOUNDS.includes(s.name)) errs.push(`sound "${s.name}" is not in the set (${STAGE_SOUNDS.join('|')})`);
}

export function validateLongPlan(p) {
  const errs = [];
  if (!p.slug) errs.push('slug missing');
  if (!p.base) errs.push('base video missing');
  if (!(p.duration > 0)) errs.push('duration must be > 0');
  if (!Array.isArray(p.words)) errs.push('words must be an array');
  else for (let i = 1; i < p.words.length; i++) if (p.words[i].start < p.words[i - 1].start - 0.001) { errs.push(`words not sorted at index ${i}`); break; }
  validateLong(p, errs);
  return errs;
}
