import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const STARTERS_DIR = path.join(HERE, 'starters');
export const LOOK_FILE = 'look.yaml';

export const LOOK_DEFAULTS = {
  starter: null,
  type: { hook: 104, big: 200, second: 44, item: 46, weight: 800, tracking: -0.02, case: 'none' },
  radius: 0,
  posts: { looks: ['poster', 'sheet', 'quiet'], css: null, ground: 'dark', emphasis: null, templates: {} },
  captions: { font: null, weight: null, case: null, per_group: null },
  hook: { font: null, weight: null, case: null, bg: null, pos: null, accent_italic: null },
  stages: {},
  frames: {},
  thumbnails: { fonts: {}, bar: null, styles: {} },
};

export const BUILT_IN = {
  posts: { poster: 'Blunt and modern: one heavy display face, the payoff on a solid bar, a big real picture.', sheet: 'A printed sheet: a short tab, hairlines, figures set like a ledger, the payoff under a marker.', quiet: 'Editorial: large type at a normal weight, wide margins, only the payoff in the accent.' },
  stages: { studio: 'A warm wood panelled studio with two soft lights; cards on the set.', loft: 'A window wall at dusk; dark ink cards.', gallery: 'A pale gallery wall with a ledge; split paper cards.' },
  frames: { fullframe: 'Vertical footage edge to edge, the hook mid frame over a soft gradient, big captions.', bars: 'Wide footage between black bars, the hook above, captions below.', coaching: 'The face cropped on top, a panel with the hook below.', card: 'The framed podcast card with the show label.' },
  thumbnails: { scene: 'Huge words left, a dramatic scene behind, the speaker large on the right with a glow.', board: 'The lesson on a whiteboard, two or three lowercase words on a coloured bar, the speaker over the bar.', proof: 'One surprising sum on a white card.', list: 'A numbered list where only the first line can be read.' },
};

export const POST_GROUNDS = ['dark', 'light', 'accent'];
export const EMPHASES = ['bar', 'marker', 'color', 'underline'];
export const HOOK_BGS = ['gradient', 'none', 'band', 'box-white', 'box-black', 'box-gold', 'box-paper'];
export const HOOK_POSITIONS = ['top', 'mid', 'center'];
export const STAGE_KINDS = ['set', 'paper', 'ink', 'split'];
export const FRAME_BASES = ['fullframe', 'bars', 'coaching', 'card'];
export const THUMB_BUILT_IN = ['scene', 'board', 'proof', 'list'];
export const FONT_ROLES = ['hook', 'caption', 'body', 'display', 'mono', 'slides'];
export const COLOR_ROLES = ['ink', 'paper', 'light', 'accent', 'accent_soft', 'card', 'alert'];

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function merge(base, over) {
  if (!isObj(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = isObj(v) && isObj(base[k]) ? merge(base[k], v) : v;
  return out;
}

export function starterNames() {
  if (!fs.existsSync(STARTERS_DIR)) return [];
  return fs.readdirSync(STARTERS_DIR).filter((n) => fs.existsSync(path.join(STARTERS_DIR, n, LOOK_FILE))).sort();
}

const readYaml = (file) => YAML.parse(fs.readFileSync(file, 'utf8')) || {};

export function readStarter(name) {
  const dir = path.join(STARTERS_DIR, String(name));
  if (!/^[a-z0-9-]+$/.test(String(name)) || !fs.existsSync(path.join(dir, LOOK_FILE))) throw new Error(`no starter look "${name}" (one of ${starterNames().join(', ')})`);
  return { dir, data: readYaml(path.join(dir, LOOK_FILE)) };
}

const home = (p) => String(p).replace(/^~(?=\/|$)/, os.homedir());

export function lookDirOf(project) {
  const dir = project && project.dir;
  const ref = project && project.data && project.data.brand && project.data.brand.look;
  if (!dir && !ref) return null;
  if (typeof ref === 'string' && ref.startsWith('starter:')) return readStarter(ref.slice(8)).dir;
  const p = home(ref || 'look');
  return path.isAbsolute(p) ? p : dir ? path.join(dir, p) : null;
}

function anchor(obj, dir, keys) {
  const out = { ...obj };
  for (const k of keys) if (typeof out[k] === 'string' && out[k] && !/^(kit|jobs|fonts|sfx)\//.test(out[k]) && !/^(https?:|data:)/.test(out[k])) {
    const p = home(out[k]);
    out[k] = path.isAbsolute(p) ? p : path.join(dir, p);
  }
  return out;
}

function anchorAll(data, dir) {
  const out = { ...data };
  if (isObj(out.posts)) {
    out.posts = anchor(out.posts, dir, ['css']);
    if (isObj(out.posts.templates)) out.posts.templates = Object.fromEntries(Object.entries(out.posts.templates).map(([k, v]) => [k, anchor({ v }, dir, ['v']).v]));
  }
  if (isObj(out.stages)) out.stages = Object.fromEntries(Object.entries(out.stages).map(([k, v]) => [k, anchor(v || {}, dir, ['set'])]));
  if (isObj(out.thumbnails) && isObj(out.thumbnails.styles)) out.thumbnails = { ...out.thumbnails, styles: Object.fromEntries(Object.entries(out.thumbnails.styles).map(([k, v]) => [k, anchor(v || {}, dir, ['css', 'template', 'background'])])) };
  return out;
}

export function readLook(dir) {
  if (!dir || !fs.existsSync(path.join(dir, LOOK_FILE))) return null;
  const own = anchorAll(readYaml(path.join(dir, LOOK_FILE)), dir);
  let base = {};
  if (own.starter) {
    const s = readStarter(own.starter);
    if (s.dir !== dir) base = anchorAll(s.data, s.dir);
  }
  const data = merge(base, own);
  delete data.suggest;
  return { dir, data };
}

export function lookOf(project) {
  const dir = lookDirOf(project);
  const found = readLook(dir);
  const data = (project && project.data) || {};
  const design = data.design || {};
  const legacy = {
    posts: {
      ...(Array.isArray(design.looks) && design.looks.length ? { looks: design.looks } : {}),
      ...(design.custom_look ? { css: path.resolve((project && project.dir) || '.', home(design.custom_look)) } : {}),
      ...(design.emphasis ? { emphasis: design.emphasis } : {}),
    },
    thumbnails: {
      ...(isObj(data.thumbnails?.fonts) ? { fonts: data.thumbnails.fonts } : {}),
      ...(data.thumbnails?.bar_color ? { bar: data.thumbnails.bar_color } : {}),
    },
  };
  const look = merge(merge(LOOK_DEFAULTS, legacy), (found && found.data) || {});
  if (look.posts.css && !look.posts.looks.includes('brand')) look.posts.looks = [...look.posts.looks, 'brand'];
  look.dir = found ? found.dir : null;
  look.brand = { colors: (data.brand && data.brand.colors) || {}, fonts: (data.brand && data.brand.fonts) || {} };
  return look;
}

export function fontFamily(look, ref) {
  if (!ref) return null;
  const fonts = (look && look.brand && look.brand.fonts) || {};
  if (FONT_ROLES.includes(ref)) return fonts[ref] || null;
  return String(ref);
}

export function colorOf(look, ref, fallback = null) {
  if (!ref) return fallback;
  const colors = (look && look.brand && look.brand.colors) || {};
  if (COLOR_ROLES.includes(ref)) return colors[ref] || fallback;
  return /^#?[0-9a-f]{6}$/i.test(String(ref)) ? `#${String(ref).replace('#', '')}` : fallback;
}

export function typeTokens(look) {
  const t = look.type || {};
  const px = (v, d) => (Number.isFinite(Number(v)) ? `${Number(v)}px` : d);
  return `--type-hook:${px(t.hook, '104px')};--type-big:${px(t.big, '200px')};--type-second:${px(t.second, '44px')};--type-item:${px(t.item, '46px')};` +
    `--type-weight:${Number(t.weight) || 800};--type-tracking:${Number.isFinite(Number(t.tracking)) ? Number(t.tracking) : -0.02}em;--type-case:${t.case === 'upper' ? 'uppercase' : 'none'};--radius:${px(look.radius, '0px')}`;
}

export function studioStyle(look, baseLook = null, frameName = null) {
  if (!look) return {};
  const frame = frameName && look.frames[frameName] && (!baseLook || frameBase(look, frameName) === baseLook) ? look.frames[frameName] : {};
  const floating = !baseLook || ['fullframe', 'card', 'stage'].includes(baseLook);
  const globalHook = floating ? (look.hook || {}) : { ...(look.hook || {}), bg: null, pos: null };
  const c = merge(look.captions || {}, frame.captions || {}), h = merge(globalHook, frame.hook || {});
  const out = {};
  const cf = fontFamily(look, c.font), hf = fontFamily(look, h.font);
  if (cf) out.capFont = cf;
  if (c.weight) out.capWeight = Number(c.weight);
  if (c.case) out.capCase = c.case;
  if (hf) out.hookFont = hf;
  if (h.weight) out.hookWeight = Number(h.weight);
  if (h.case) out.hookCase = h.case;
  if (h.bg) out.hookBg = h.bg;
  if (h.pos) out.hookPos = h.pos;
  if (typeof h.accent_italic === 'boolean') out.hookGoldItalic = h.accent_italic;
  return out;
}

export function frameBase(look, name) {
  if (FRAME_BASES.includes(name) || name === 'bars169') return name;
  const f = look && look.frames && look.frames[name];
  return f ? f.base : null;
}

export function stagePresets(look) {
  const out = {};
  for (const [name, s] of Object.entries((look && look.stages) || {})) {
    const kind = s.kind || 'set';
    const drawn = isObj(s.drawn) ? Object.fromEntries(Object.entries(s.drawn).map(([k, v]) => [k, colorOf(look, v, v)])) : null;
    out[name] = { style: kind, cards: s.cards || (kind === 'set' ? 'ink' : kind), ...(s.set ? { set: s.set } : {}), ...(drawn ? { drawn } : {}), ...(Number.isFinite(Number(s.y)) ? { y: Number(s.y) } : {}) };
  }
  return out;
}

export function thumbStyles(look) {
  return { ...Object.fromEntries(THUMB_BUILT_IN.map((n) => [n, { builtIn: true }])), ...((look && look.thumbnails && look.thumbnails.styles) || {}) };
}

export function lookProblems(look) {
  const out = [];
  const t = look.type || {};
  for (const k of ['hook', 'big', 'second', 'item']) if (t[k] != null && !(Number(t[k]) >= 28 && Number(t[k]) <= 400)) out.push(`type.${k} is ${t[k]}; 28 to 400 px on a 1080 wide canvas`);
  if (!(Number(look.radius) >= 0 && Number(look.radius) <= 120)) out.push('radius is 0 to 120 px');
  const known = new Set([...Object.keys(BUILT_IN.posts), 'brand']);
  for (const l of look.posts.looks || []) if (!known.has(l)) out.push(`posts.looks: "${l}" is not a post look (${[...known].join(', ')})`);
  if (look.posts.looks.includes('brand') && !look.posts.css) out.push('posts.looks has "brand" but posts.css names no file');
  if (look.posts.css && !fs.existsSync(look.posts.css)) out.push(`posts.css: no file at ${look.posts.css}`);
  if (look.posts.ground && !POST_GROUNDS.includes(look.posts.ground)) out.push(`posts.ground is one of ${POST_GROUNDS.join(', ')}`);
  if (look.posts.emphasis && !EMPHASES.includes(look.posts.emphasis)) out.push(`posts.emphasis is one of ${EMPHASES.join(', ')}`);
  for (const [k, f] of Object.entries(look.posts.templates || {})) if (!fs.existsSync(f)) out.push(`posts.templates.${k}: no file at ${f}`);
  for (const [where, h] of [['hook', look.hook], ...Object.entries(look.frames || {}).map(([k, f]) => [`frames.${k}.hook`, f.hook || {}])]) {
    if (h.bg && !HOOK_BGS.includes(h.bg)) out.push(`${where}.bg is one of ${HOOK_BGS.join(', ')}`);
    if (h.pos && !HOOK_POSITIONS.includes(h.pos)) out.push(`${where}.pos is one of ${HOOK_POSITIONS.join(', ')}`);
  }
  for (const [where, c] of [['captions', look.captions], ['hook', look.hook]]) {
    if (c.case && !['upper', 'none'].includes(c.case)) out.push(`${where}.case is upper or none`);
    if (c.weight && !(Number(c.weight) >= 100 && Number(c.weight) <= 900)) out.push(`${where}.weight is 100 to 900`);
  }
  if (look.captions.per_group != null && !(Number(look.captions.per_group) >= 1 && Number(look.captions.per_group) <= 6)) out.push('captions.per_group is 1 to 6 words');
  for (const [k, f] of Object.entries(look.frames || {})) {
    if (!FRAME_BASES.includes(f.base)) out.push(`frames.${k}.base is one of ${FRAME_BASES.join(', ')}`);
    if (FRAME_BASES.includes(k)) out.push(`frames.${k}: a built in frame has that name; pick another`);
  }
  for (const [k, s] of Object.entries(look.stages || {})) {
    if (BUILT_IN.stages[k] || ['paper', 'ink', 'split', 'fullframe', 'letterbox', 'card'].includes(k)) out.push(`stages.${k}: a built in look has that name; pick another`);
    if (s.kind && !STAGE_KINDS.includes(s.kind)) out.push(`stages.${k}.kind is one of ${STAGE_KINDS.join(', ')}`);
    if ((s.kind || 'set') === 'set' && !s.set && !s.drawn) out.push(`stages.${k} needs set (a picture) or drawn (colours)`);
    if (s.set && !/^kit\//.test(s.set) && !fs.existsSync(s.set)) out.push(`stages.${k}.set: no file at ${s.set}`);
  }
  for (const [k, s] of Object.entries(look.thumbnails.styles || {})) {
    if (THUMB_BUILT_IN.includes(k)) out.push(`thumbnails.styles.${k}: a built in style has that name; pick another`);
    if (!s.css && !s.template) out.push(`thumbnails.styles.${k} needs css or template`);
    for (const f of [s.css, s.template]) if (f && !fs.existsSync(f)) out.push(`thumbnails.styles.${k}: no file at ${f}`);
  }
  return out;
}

export function describeStarters() {
  return starterNames().map((n) => ({ name: n, about: String(readStarter(n).data.about || '').trim() }));
}
