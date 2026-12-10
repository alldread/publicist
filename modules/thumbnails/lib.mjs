import fs from 'node:fs';
import path from 'node:path';
import { cacheDir, getKey } from '../../lib/env.mjs';
import { longFormSettings } from '../long-form/lib/core.mjs';
import { lookOf, colorOf, thumbStyles } from '../design/look.mjs';

export const DEFAULT_FONTS = { display: 'Anton', marker: 'Permanent Marker', sans: 'Figtree' };

const fontDir = () => getKey('THUMB_FONT_DIR', path.join(cacheDir(null), 'fonts'));

export function cssUrl(family, weight = 400) {
  const fam = String(family).trim().replace(/\s+/g, '+');
  return `https://fonts.googleapis.com/css2?family=${fam}${weight === 400 ? '' : `:wght@${weight}`}&display=swap`;
}

export function ttfFrom(css) {
  const m = String(css).match(/url\((https:[^)]+\.(?:ttf|otf))\)/i);
  return m ? m[1] : null;
}

const fileName = (family, weight) => `${String(family).replace(/[^A-Za-z0-9]+/g, '')}-${weight}.ttf`;

async function ensureFont(family, weight = 400) {
  const file = path.join(fontDir(), fileName(family, weight));
  if (fs.existsSync(file) && fs.statSync(file).size > 1000) return file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const r = await fetch(cssUrl(family, weight), { headers: { 'User-Agent': 'publicist-fonts' }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`Google Fonts does not know "${family}" at weight ${weight} (HTTP ${r.status}); fix thumbnails.fonts in brand.yaml`);
  const url = ttfFrom(await r.text());
  if (!url) throw new Error(`Google Fonts sent no TTF for "${family}"; put a TTF at ${file} by hand`);
  const f = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!f.ok) throw new Error(`could not download the font "${family}" (HTTP ${f.status})`);
  fs.writeFileSync(`${file}.part`, Buffer.from(await f.arrayBuffer()));
  fs.renameSync(`${file}.part`, file);
  return file;
}

export async function thumbFonts(names = {}) {
  const n = { ...DEFAULT_FONTS, ...names };
  return {
    display: await ensureFont(n.display, 400),
    marker: await ensureFont(n.marker, 400),
    sans: await ensureFont(n.sans, 700),
    sans_bold: await ensureFont(n.sans, 800),
  };
}

const DEFAULT_WHAT_WINS = 'show the claim people believe and then contradict it, or say what it means for the viewer; the title says what happens, the thumbnail says what it means or shows the most shocking fact; a number reads biggest; never repeat the title.';
const DEFAULT_RESEARCH = 'On teaching channels the packaging that tends to hold up is the framework itself: the lesson on a whiteboard behind the speaker with two or three blunt lowercase words, one surprising sum on a card, or a numbered list where only the first item can be read. Glossy stock money pictures tend to do worst.';

const hex = (v, d) => (/^#?[0-9a-f]{6}$/i.test(String(v || '')) ? `#${String(v).replace('#', '')}` : d);

export const RESEARCH_STYLES = ['board', 'proof', 'list'];
export const DEFAULT_STYLES = ['scene', 'scene', 'scene', 'board', 'proof', 'list'];

export function thumbSlots(styles = DEFAULT_STYLES, count = null) {
  const list = Array.isArray(styles) && styles.length ? styles.map(String) : DEFAULT_STYLES;
  const n = Number.isInteger(Number(count)) && Number(count) > 0 ? Math.min(12, Number(count)) : list.length;
  return Array.from({ length: n }, (_, i) => list[i % list.length]);
}

export function thumbSettings(data = {}, look = null) {
  const lf = longFormSettings(data);
  const t = data.thumbnails || {};
  const colors = lf.colors || {};
  const lk = look || lookOf({ dir: null, data });
  const slots = thumbSlots(t.styles, t.count);
  const keep = (Array.isArray(t.keep_styles) && t.keep_styles.length ? t.keep_styles : RESEARCH_STYLES).filter((s) => slots.includes(s));
  return {
    speaker: lf.speaker,
    about: lf.about,
    audience: lf.audience,
    noDashes: lf.noDashes,
    dashRe: lf.dashRe,
    avoidRe: lf.avoidRe,
    whatWins: t.what_wins || DEFAULT_WHAT_WINS,
    research: t.research || DEFAULT_RESEARCH,
    sceneTopic: t.scene_topic || 'the subject of the video',
    introSeconds: Number(t.intro_seconds) || 45,
    payoffCheck: t.payoff_check !== false,
    launchSwap: t.launch_swap !== false,
    launchMinutes: Number(t.launch_minutes) || Number(data.publish?.youtube?.launch_swap_minutes) || 60,
    slots,
    count: slots.length,
    ideas: slots.filter((s) => !RESEARCH_STYLES.includes(s)).length,
    keepStyles: keep,
    styleDefs: thumbStyles(lk),
    colors: {
      accent: hex(t.accent, hex(colors.accent, '#FFC828')),
      bar: hex(colorOf(lk, lk.thumbnails.bar), '#C8683C'),
    },
    fonts: { ...DEFAULT_FONTS, ...(data.brand?.fonts?.display ? { display: data.brand.fonts.display } : {}), ...(lk.thumbnails.fonts || {}) },
    subject: t.subject || 'person',
  };
}

export function slotProblems(st) {
  const out = [];
  for (const s of new Set(st.slots)) if (!st.styleDefs[s]) out.push(`thumbnails.styles: "${s}" is neither a built in style (scene, board, proof, list) nor one in the brand look (look.yaml thumbnails.styles)`);
  return out;
}

export function keepThumb(slots, style) {
  const i = slots.indexOf(style);
  return i < 0 ? null : i + 1;
}

const GLOWS = ['gold', 'orange', 'green', 'red', 'blue'];
const INTRO_SECONDS = 45;
const PEOPLE = /\b(man|men|woman|women|person|people|face|faces|hand|hands|crowd|businessman|boy|girl|he|she|portrait)\b/i;
export const norm = (s) => String(s || '').toLowerCase().replace(/[$,]/g, '').replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();

function introText(words, seconds = INTRO_SECONDS) {
  return (words || []).filter((w) => w.start < seconds).map((w) => w.word).join(' ');
}

export function paidAt(quote, words, seconds = INTRO_SECONDS) {
  const q = norm(quote).split(' ').filter(Boolean);
  if (q.length < 3) return null;
  const w = (words || []).filter((x) => x.start < seconds).map((x) => ({ t: x.start, n: norm(x.word) })).filter((x) => x.n);
  for (let i = 0; i + q.length <= w.length; i++) if (q.every((x, k) => w[i + k].n === x)) return w[i].t;
  return null;
}

const who = (st) => (st && st.speaker && st.speaker !== 'the speaker' ? st.speaker : 'the speaker');
const dashRule = (st) => (st?.noDashes === false ? '' : 'no hyphens or dashes, ');

export function buildPrompt({ title, description, chapters, words, emotions, logos }, st = {}) {
  const sec = st.introSeconds || INTRO_SECONDS;
  const n = st.ideas || 3;
  return `${n} YouTube thumbnail idea${n === 1 ? '' : 's'} for this video by ${who(st)}. Answer ONLY a JSON array of ${n} object${n === 1 ? '' : 's'}.

Video title: ${title}
What it is about: ${description}
Chapters: ${(chapters || []).map((c) => c.title).join('; ')}
The speaker's first ${sec} seconds, word for word: "${introText(words, sec)}"

The thumbnail and the title together open ONE question in the viewer's head, and the first ${sec} seconds of the video must answer or directly pick up that question, or the viewer leaves. So each idea must be paid off by a line the speaker really says in those first seconds.
What wins: ${st.whatWins || 'show the claim people believe and then contradict it; a number reads biggest; never repeat the title.'}

The picture is built from: the speaker's real cutout from the video (large, on the right), a dramatic background scene with no people, 2 to 5 huge words on the left, and at most one real company logo.
Faces of the speaker we have: ${emotions.join(', ')}.
Logos we have: ${logos.join(', ') || 'none'}.

Each object:
{"lines": [[["WORD","white"],["WORD","white"]], [["WORD","gold"]]],   2 to 5 words in all, ALL CAPS, at most 3 lines, at most 12 letters a line, one line or number in "gold" (the payoff, drawn in the brand's highlight colour), balanced line lengths
 "emotion": one of the faces above, the one that fits the words,
 "scene": "the background, one vivid physical scene a camera could shoot, about ${st.sceneTopic || 'the subject of the video'}, lit dramatically, the main object on the left half. No people, no text, no logos in it.",
 "glow": one of ${GLOWS.join(', ')} (the light around the speaker, matched to the scene),
 "logo": one of the logos above or null (only a company named in the first ${sec} seconds),
 "payoff": "the exact words said in the first ${sec} seconds that pay this thumbnail off, copied from the text above, 4 to 14 words",
 "why": "one plain sentence: the question this opens with the title"}
Rules: a stranger who reads ONLY the words, with no title beside them, must get a clear and surprising thought ("SAID NO TO $6 BILLION" works, "SAME NO OPPOSITE END" does not); prefer a concrete number, a named stake or a blunt command; ${dashRule(st)}the speaker's own plain words, never a promise the video does not keep${n > 1 ? `, ${n} different ideas with ${n} different scenes` : ''}.`;
}

export function problemsOf(arr, { title, words, emotions, logos, noDashes = true, introSeconds = INTRO_SECONDS, count = 3, payoffCheck = true }) {
  const out = [];
  if (!Array.isArray(arr) || arr.length !== count) return [`answer with a JSON array of exactly ${count} idea${count === 1 ? '' : 's'}`];
  const titleWords = new Set(norm(title).split(' ').filter((w) => w.length > 3));
  arr.forEach((c, i) => {
    const who = `idea ${i + 1}`;
    const lines = Array.isArray(c?.lines) ? c.lines : [];
    const flat = lines.flat();
    if (!lines.length || lines.length > 3) out.push(`${who}: 1 to 3 lines`);
    if (flat.length < 2 || flat.length > 5) out.push(`${who}: ${flat.length} words, it must be 2 to 5`);
    if (flat.some((w) => !Array.isArray(w) || typeof w[0] !== 'string' || !['white', 'gold'].includes(w[1]))) out.push(`${who}: every word is ["WORD","white"] or ["WORD","gold"]`);
    else {
      if (flat.some((w) => w[0] !== w[0].toUpperCase())) out.push(`${who}: ALL CAPS`);
      if (noDashes && flat.some((w) => /[-–—]/.test(w[0]))) out.push(`${who}: no hyphens or dashes`);
      if (!flat.some((w) => w[1] === 'gold')) out.push(`${who}: one line or number in gold`);
      for (const l of lines) if (l.map((w) => w[0]).join(' ').length > 14) out.push(`${who}: the line "${l.map((w) => w[0]).join(' ')}" is over 12 letters`);
      const big = flat.map((w) => norm(w[0])).filter((w) => w.length > 3);
      if (big.length >= 2 && big.every((w) => titleWords.has(w))) out.push(`${who}: it repeats the title; say what it means or show the shocking fact`);
    }
    if (!emotions.includes(c?.emotion)) out.push(`${who}: emotion must be one of ${emotions.join(', ')}`);
    if (typeof c?.scene !== 'string' || c.scene.length < 30 || c.scene.length > 420) out.push(`${who}: scene is one sentence or two describing the background`);
    else if (PEOPLE.test(c.scene)) out.push(`${who}: the scene has a person in it; scenes have no people`);
    if (!GLOWS.includes(c?.glow)) out.push(`${who}: glow must be one of ${GLOWS.join(', ')}`);
    if (c?.logo != null && !logos.includes(c.logo)) out.push(`${who}: logo "${c.logo}" is not on file`);
    if (payoffCheck && paidAt(c?.payoff, words, introSeconds) === null) out.push(`${who}: the payoff "${String(c?.payoff).slice(0, 60)}" is not something the speaker says, word for word, in the first ${introSeconds} seconds`);
  });
  const scenes = arr.map((c) => norm(c?.scene).split(' ').slice(0, 4).join(' '));
  if (new Set(scenes).size < scenes.length) out.push('two ideas share a scene; make three different scenes');
  return out;
}

export function assignFaces(concepts, picks) {
  const used = [];
  return concepts.map((c) => {
    const list = [...(picks[c.emotion] || []), ...Object.values(picks).flat().sort((a, b) => b.score - a.score)];
    const f = list.find((x) => used.every((u) => Math.abs(u - x.t) >= 4));
    if (!f) return null;
    used.push(f.t); return f;
  });
}

export function emotionsOnOffer(picks, floor = 0.3) {
  return Object.entries(picks).filter(([, l]) => l[0] && l[0].score >= floor).map(([e]) => e);
}

const TITLE_MAX = 70;
const numbersIn = (s) => (String(s).match(/\d[\d,.]*/g) || []).map((n) => n.replace(/[,.]$/, '').replace(/,/g, ''));

export function buildLessonPrompt({ title, description, chapters, words, transcript }, st = {}) {
  const sec = st.introSeconds || INTRO_SECONDS;
  return `Packaging for this YouTube video by ${who(st)}: two titles and three thumbnail boards. Answer ONLY one JSON object.

Working title: ${title}
What it is about: ${description}
Chapters: ${(chapters || []).map((c) => c.title).join('; ')}
The speaker's first ${sec} seconds, word for word: "${introText(words, sec)}"
The whole video, the speaker's words: "${transcript}"

What performs: ${st.research || 'the framework itself on a whiteboard, one surprising sum on a card, a numbered list where only the first item can be read.'}

{"titles": {
   "launch": "the most clickable honest title, for the first hour: a named company or a hard number and a stake, ${TITLE_MAX} characters at most",
   "launch_payoff": "the exact words in the first ${sec} seconds that pay the launch title off, copied from the text above, 4 to 14 words",
   "settle": "the title it keeps afterwards: still strong, plainer, a clear promise of the lesson, ${TITLE_MAX} characters at most"},
 "board": {"words": "2 or 3 lowercase words, a blunt command or verdict to the viewer, like fire yourself",
   "left_title": "the name of the framework taught, 2 words, 13 characters at most",
   "left": ["3 very short lines, the framework's steps or questions, 15 characters at most each: it must be readable on a phone"],
   "right_title": "a heading for the other side, 2 words, 13 characters at most",
   "right": [["a very short line, 15 characters at most", "red or green or ink"], "exactly 3 of these: examples, outcomes or options from the video"]},
 "proof": {"words": "2 lowercase words", "card_title": "2 or 3 words",
   "steps": [["a number", "ONE WORD"], ["a number", "ONE WORD"], ["the result, a number", "ONE WORD"]]   the single most surprising sum in the video, three numbers said in it},
 "list": {"first": "the first item of the video's main list, 18 characters at most", "count": how many items the list has (3 to 6),
   "caption": ["2 or 3 words in caps", "the number and a noun, like 4 JOBS"]}}
Rules: every number, company and claim is something said in this video; ${dashRule(st)}plain words the audience uses; never a promise the video does not keep; the two titles are clearly different from each other.`;
}

export function lessonProblems(o, { words, transcript, noDashes = true, introSeconds = INTRO_SECONDS, payoffCheck = true }) {
  const out = []; const said = new Set(numbersIn(norm(transcript).replace(/ /g, ' ')).concat(numbersIn(transcript)));
  const dash = (s) => /[-–—]/.test(String(s));
  const strings = [];
  const need = (cond, msg) => { if (!cond) out.push(msg); };
  const t = o?.titles || {};
  for (const k of ['launch', 'settle']) { need(typeof t[k] === 'string' && t[k].length >= 20 && t[k].length <= TITLE_MAX, `titles.${k}: 20 to ${TITLE_MAX} characters`); strings.push(t[k]); }
  need(t.launch !== t.settle, 'the two titles are the same');
  need(!payoffCheck || paidAt(t.launch_payoff, words, introSeconds) !== null, `titles.launch_payoff is not something the speaker says, word for word, in the first ${introSeconds} seconds`);
  const b = o?.board || {};
  need(typeof b.words === 'string' && b.words.trim().split(/\s+/).length >= 2 && b.words.trim().split(/\s+/).length <= 3 && b.words.length <= 18, 'board.words: 2 or 3 words, 18 characters at most');
  need(typeof b.left_title === 'string' && b.left_title.length <= 14, 'board.left_title: 13 characters at most');
  need(Array.isArray(b.left) && b.left.length === 3 && b.left.every((l) => typeof l === 'string' && l.length <= 16), 'board.left: exactly 3 lines of 15 characters at most');
  need(typeof b.right_title === 'string' && b.right_title.length <= 14, 'board.right_title: 13 characters at most');
  need(Array.isArray(b.right) && b.right.length === 3 && b.right.every((r) => Array.isArray(r) && typeof r[0] === 'string' && r[0].length <= 16 && ['red', 'green', 'ink'].includes(r[1])), 'board.right: exactly 3 of ["line of 15 characters at most", "red|green|ink"]');
  strings.push(b.words, b.left_title, ...(b.left || []), b.right_title, ...(b.right || []).map((r) => r?.[0]));
  const p = o?.proof || {};
  need(typeof p.words === 'string' && p.words.length <= 16, 'proof.words: 2 words, 16 characters at most');
  need(typeof p.card_title === 'string' && p.card_title.length <= 18, 'proof.card_title: 18 characters at most');
  need(Array.isArray(p.steps) && p.steps.length === 3 && p.steps.every((s) => Array.isArray(s) && String(s[0]).length <= 7 && /\d/.test(String(s[0])) && String(s[1]).length <= 10), 'proof.steps: exactly 3 of ["a number of 7 characters at most", "ONE WORD of 10 letters at most"]');
  strings.push(p.words, p.card_title, ...(p.steps || []).flat());
  const l = o?.list || {};
  need(typeof l.first === 'string' && l.first.length <= 19, 'list.first: 18 characters at most');
  need(Number.isInteger(l.count) && l.count >= 3 && l.count <= 6, 'list.count: 3 to 6');
  need(Array.isArray(l.caption) && l.caption.length === 2 && l.caption.every((c) => typeof c === 'string' && c.length <= 16), 'list.caption: two parts of 16 characters at most');
  strings.push(l.first, ...(l.caption || []));
  if (noDashes && strings.some((s) => dash(s))) out.push('no hyphens or dashes anywhere');
  const shown = strings.filter((s) => typeof s === 'string').flatMap(numbersIn).filter((n) => n.length > 0);
  const allowed = new Set([...said, String(l.count), '0', '1', '2', '3']);
  const invented = [...new Set(shown)].filter((n) => !allowed.has(n) && ![...said].some((x) => x.replace(/\.0+$/, '') === n.replace(/\.0+$/, '')));
  if (invented.length) out.push(`these numbers are not in the video: ${invented.join(', ')}`);
  return out;
}

export const KEEP_STYLES = ['board', 'list', 'proof'];
export function nextKeepStyle(recent = [], styles = KEEP_STYLES) {
  const age = (st) => { const i = recent.indexOf(st); return i < 0 ? Infinity : i; };
  return [...styles].sort((a, b) => age(b) - age(a))[0];
}

export const REACH = 2.8;
export function calmProblem(best) {
  if (!best) return 'no face';
  if (best.jaw > 0.15 || best.gap > 0.03) return 'mid word';
  if (Math.abs(best.yaw) > 15 || best.away > 0.6) return 'looking away';
  return null;
}
export function faceProblem(best, info, { calm = false, reach = REACH } = {}) {
  if (calm) { const c = calmProblem(best); if (c) return c; }
  const faceTop = best.box[1], hair = best.box[3] * 0.10;
  if (info.hair_top > faceTop - hair) return 'the cutout lost the hair';
  if (calm && info.hand > 0.03) return 'a hand is up';
  if (info.reach > reach) return 'an arm is held out';
  return null;
}

export function wordsFit(lines, { maxLines = 3, maxChars = 14 } = {}) {
  if (!Array.isArray(lines) || !lines.length || lines.length > maxLines) return false;
  return lines.every((l) => Array.isArray(l) && l.length && l.map((w) => w[0]).join(' ').length <= maxChars);
}
