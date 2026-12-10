import zlib from 'node:zlib';

export const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9$% ]/g, '').replace(/\s+/g, ' ').trim();

export const normWords = (words) => words.map((w) => norm(w.word));

export function findPhrase(W, phrase, from = 0) {
  const p = norm(phrase).split(' ');
  for (let i = from; i <= W.length - p.length; i++) if (p.every((x, k) => W[i + k] === x)) return i;
  throw new Error(`not found in the video's words: "${phrase}"`);
}

export function rangeSeg(words, i, j, first, duration) {
  const next = words[j + 1];
  const t0 = Math.max(0, words[i].start - (first ? 0.04 : 0.1)), t1 = Math.min(words[j].end + 0.22, next ? next.start - 0.02 : duration);
  return { t0, t1, seg: [+t0.toFixed(3), +Math.max(t1, words[j].end + 0.04).toFixed(3)] };
}

export const visualWordCount = (v) => [v.text, v.sub, v.label, v.kicker, v.value, v.title, ...(v.items || []), ...(v.bars || []).flatMap((b) => [b.label, b.show]), v.left?.label, v.left?.value, v.right?.label, v.right?.value].filter(Boolean).join(' ').split(/\s+/).length;

export const readNeed = (wordCount) => Math.max(2.6, 1 + 0.3 * wordCount);

export const BUSY_PER_MIN = 13;
const HOLD_DEFAULT = 3;

function clipFinder(words, segs) {
  const W = normWords(words);
  const inClip = (i) => segs.some(([a, b]) => words[i].start >= a - 0.001 && words[i].start < b);
  const findIn = (phrase, from) => { let i = findPhrase(W, phrase, from); while (!inClip(i)) i = findPhrase(W, phrase, i + 1); return i; };
  return { W, inClip, findIn };
}

export function placeVisuals(words, segs, list) {
  const { findIn } = clipFinder(words, segs);
  let cursor = 0;
  const short = [];
  const visuals = list.map((v) => {
    const { at, end, hold, ats, ...rest } = v;
    const i = findIn(at, cursor); cursor = i;
    const seg = segs.find(([a, b]) => words[i].start >= a - 0.001 && words[i].start < b);
    const t0 = Math.max(seg[0], words[i].start - 0.08);
    const t1 = Math.min(seg[1], end ? words[findIn(end, i + 1)].start - 0.1 : t0 + (hold || HOLD_DEFAULT));
    const said = visualWordCount(rest);
    const need = readNeed(said);
    if (t1 - t0 < need) short.push(`"${at}" is up ${(t1 - t0).toFixed(1)} s, needs ${need.toFixed(1)} s (${said} words)`);
    const out = { ...rest, t0: +t0.toFixed(3), t1: +t1.toFixed(3) };
    if (ats) out.at = rest.kind === 'versus' ? +(words[findIn(ats[0], i)].start - 0.08 - t0).toFixed(2) : ats.map((ph) => +Math.max(0, words[findIn(ph, i)].start - 0.08 - t0).toFixed(2));
    return out;
  });
  const total = segs.reduce((n, [a, b]) => n + (b - a), 0);
  return { visuals, short, total, perMin: total > 0 ? visuals.length / (total / 60) : 0 };
}

export const LEN = { min: 35, max: 60 };
export const GATE = { hook: 4, completeness: 4, understandability: 4, editing: 4, confidence: 75 };
export const GRAPHICS = { min: 5, max: 7 };
export const STYLES = ['stack', 'letterbox', 'room', 'push', 'cutout'];
export const KINDS = ['number', 'stamp', 'line', 'list', 'versus', 'bars'];
const TONES = ['navy', 'cream', 'rust'];
const MAX_PIECES = 2;
const BARE_MAX = 14;
const DENSE_SLIDE = 12;
const OPEN_PULL = 3;
const FLASH = 1.5;

const SENT_END = /[.?!]["')\]]?$/;
const LEAD_INS = new Set(['so', 'and', 'but', 'now', 'well', 'okay', 'ok', 'right', 'look', 'because', 'then', 'or']);
const DANGLERS = new Set(['a', 'an', 'the', 'to', 'of', 'and', 'or', 'but', 'so', 'then', 'that', 'if', 'is', 'are', 'was', 'were', 'be', 'for', 'in', 'on', 'at', 'with', 'from', 'by', 'as', 'than', 'your', 'our', 'their', 'my', 'his', 'its', 'we', 'i', 'you', 'they', 'it', 'he', 'more', 'very', 'because', 'which', 'who', 'when', 'while', 'into', 'about', "it's", "that's", "we're", "they're", "i'm", "you're", 'not', 'can', 'will', 'would', 'could', 'should', 'have', 'has', 'had', 'just', 'like']);
const bare = (w) => String(w).toLowerCase().replace(/[^a-z0-9$%']/g, '');

export function sentenceMap(lw) {
  const end = lw.map((w) => SENT_END.test(w.word));
  const blind = new Array(lw.length).fill(false);
  let from = 0;
  for (let i = 0; i <= lw.length; i++) {
    if (i === lw.length || end[i]) {
      const last = Math.min(i, lw.length - 1);
      if (last - from + 1 > 30) for (let k = from; k <= last; k++) blind[k] = true;
      from = i + 1;
    }
  }
  return { end, blind, isStart: (i) => i === 0 || end[i - 1] };
}

export function fixEdges(lw, map, start, end) {
  const moved = [];
  let unverified = false, s = start, e = end;
  const startOk = (i) => {
    if (map.isStart(i)) return true;
    for (let b = i - 1; b >= Math.max(0, i - 3); b--) {
      if (!LEAD_INS.has(bare(lw[b].word))) return false;
      if (map.isStart(b)) return true;
    }
    return false;
  };
  if (!startOk(s)) {
    let b = s - 1;
    while (b > 0 && s - b < 3 && LEAD_INS.has(bare(lw[b].word))) b--;
    if (map.blind[s] && map.blind[b] && (map.end[b] || !DANGLERS.has(bare(lw[b].word)))) unverified = true;
    else {
      const near = [1, -1, 2, -2, 3, -3, 4, -4].map((d) => s + d).find((i) => i >= 0 && i < e && map.isStart(i));
      if (near == null) return { error: `word ${start} ("${lw[start].word}") is not the start of a sentence` };
      moved.push(`start moved from word ${s} to ${near}, the start of the sentence`);
      s = near;
    }
  }
  if (!map.end[e]) {
    if (map.blind[e] && e + 1 < lw.length && map.blind[e + 1] && !DANGLERS.has(bare(lw[e].word))) unverified = true;
    else {
      const near = [1, 2, 3, 4, 5, 6, -1, -2, -3, -4].map((d) => e + d).find((i) => i > s && i < lw.length && map.end[i]);
      if (near == null) return { error: `word ${end} ("${lw[end].word}") is not the end of a sentence` };
      moved.push(`end moved from word ${e} to ${near}, the end of the sentence`);
      e = near;
    }
  }
  return { start: s, end: e, moved, unverified };
}

const firstAt = (W, phrase, from) => { try { return findPhrase(W, phrase, from); } catch { return -1; } };
const say = (words, i, n) => words.slice(i, i + n).map((w) => w.word).join(' ');

export function rangePhrases(words, i, j) {
  const W = normWords(words);
  let first = null, last = null;
  for (let n = Math.min(3, j - i + 1); n <= Math.min(12, j - i + 1); n++) {
    const p = say(words, i, n);
    if (norm(p).split(' ').length === n && firstAt(W, p, 0) === i) { first = p; break; }
  }
  for (let n = Math.min(3, j - i + 1); n <= Math.min(12, j - i + 1); n++) {
    const p = say(words, j - n + 1, n);
    if (norm(p).split(' ').length === n && firstAt(W, p, i) === j - n + 1) { last = p; break; }
  }
  return first && last ? { first, last } : null;
}

const NUM_WORDS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000, million: 1e6, billion: 1e9, half: 0.5, twice: 2, double: 2, first: 1, second: 2, third: 3, fourth: 4, fifth: 5, once: 1 };
const UNITS = { k: 'thousand', m: 'million', mm: 'million', b: 'billion', bn: 'billion', x: 'times' };
const MULT = { k: 1e3, m: 1e6, mm: 1e6, b: 1e9, bn: 1e9 };
const STOP = new Set(['a', 'an', 'the', 'of', 'to', 'in', 'on', 'at', 'for', 'from', 'by', 'with', 'without', 'and', 'or', 'but', 'if', 'it', 'its', "it's", 'is', 'are', 'was', 'were', 'be', 'been', 'as', 'that', 'this', 'these', 'those', 'you', 'your', 'we', 'our', 'us', 'they', 'their', 'them', 'he', 'his', 'i', 'my', 'me', 'not', 'no', 'yes', 'do', 'does', 'did', "don't", 'than', 'then', 'so', 'up', 'down', 'out', 'over', 'under', 'into', 'per', 'vs', 'more', 'less', 'most', 'what', 'which', 'who', 'how', 'why', 'when', 'where', 'can', 'will', 'would', 'could', 'should', 'have', 'has', 'had', 'just', 'only', 'each', 'every', 'all', 'any', 'still', 'after', 'before', 'about', 'now', 'here', 'there', 'too', 'very']);
const stem = (w) => {
  let s = String(w).toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const suf of ['ing', 'ed', 'es', 'ly', 's']) if (s.length - suf.length >= 3 && s.endsWith(suf)) { s = s.slice(0, -suf.length); break; }
  return s;
};
const sameStem = (a, b) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)));
const numsIn = (s) => (String(s).match(/\d[\d,]*(?:\.\d+)?/g) || []).map((x) => Number(x.replace(/,/g, '')));

export function spokenIn(clipWords) {
  const raw = clipWords.map((w) => String(w.word));
  const low = raw.map(bare);
  const stems = new Set(low.map(stem).filter(Boolean));
  const plain = new Set(low);
  const nums = new Set();
  raw.forEach((w, i) => {
    for (const n of numsIn(w)) {
      nums.add(n);
      const m = MULT[{ thousand: 'k', million: 'm', billion: 'b' }[low[i + 1]]];
      if (m) nums.add(n * m);
    }
    const v = NUM_WORDS[low[i].replace(/'s$/, '')];
    if (v != null) {
      nums.add(v);
      if (low[i + 1] === 'and' && low[i + 2] === 'a' && low[i + 3] === 'half') nums.add(v + 0.5);
    }
    if ((low[i] === 'a' || low[i] === 'one') && MULT[{ thousand: 'k', million: 'm', billion: 'b' }[low[i + 1]]]) nums.add(1);
  });
  const joined = new Set(low);
  for (let i = 0; i + 1 < low.length; i++) joined.add(low[i] + low[i + 1]);
  return { stems, plain, nums, joined, text: low.join(' ') };
}

export const textFields = (g) => [g.text, g.sub, g.label, g.kicker, g.value, g.title, ...(g.items || []), ...(g.bars || []).flatMap((b) => [b.label, b.show]), g.left?.label, g.left?.value, g.right?.label, g.right?.value].filter((x) => typeof x === 'string' && x.trim());

export function groundText(fields, spoken) {
  const problems = [];
  let total = 0, missed = [];
  for (const field of fields) {
    if (/[—–]|\s-\s/.test(field)) problems.push(`"${field}" uses a dash; write it without one`);
    for (const n of numsIn(field)) if (!spoken.nums.has(n)) problems.push(`the number ${n} in "${field}" is not something the speaker says in this clip`);
    for (const m of field.matchAll(/\d[\d,]*(?:\.\d+)?\s?(k|m|mm|b|bn|x)\b/gi)) {
      const unit = UNITS[m[1].toLowerCase()];
      if (!spoken.plain.has(unit) && !spoken.plain.has(unit + 's')) problems.push(`"${m[0]}" in "${field}": the speaker never says "${unit}" in this clip`);
    }
    const tokens = [...field.matchAll(/[A-Za-z][A-Za-z']*/g)];
    tokens.forEach((m, k) => {
      const w = m[0], lw = w.toLowerCase().replace(/'s$/, '');
      if (m.index > 0 && /\d/.test(field[m.index - 1])) return;
      if (lw.length < 3 || STOP.has(lw) || NUM_WORDS[lw] != null) return;
      const said = [...spoken.stems].some((s) => sameStem(s, stem(lw))) || spoken.joined.has(lw.replace(/[^a-z0-9]/g, ''));
      const before = field.slice(0, m.index).trimEnd();
      const isName = /^[A-Z]/.test(w) && k > 0 && !/[.?!:]$/.test(before) && field !== field.toUpperCase();
      if (isName && !said) { problems.push(`the name "${w}" in "${field}" is not something the speaker says in this clip`); return; }
      total++;
      if (!said) missed.push(w);
    });
  }
  if (missed.length > 2 || (total > 0 && missed.length / total > 0.4)) problems.push(`these words are not the speaker's: ${missed.join(', ')}. Use the words the speaker says`);
  return problems;
}

function transcriptLines(lw, from = 0, to = lw.length - 1) {
  const lines = [];
  let cur = [];
  for (let i = from; i <= to; i++) {
    if (!cur.length) cur.push(`[${lw[i].start.toFixed(1)}s]`);
    cur.push(`${i}:${lw[i].word}`);
    if (cur.length > 16 || SENT_END.test(lw[i].word)) { lines.push(cur.join(' ')); cur = []; }
  }
  if (cur.length) lines.push(cur.join(' '));
  return lines.join('\n');
}

function aboutLine(st = {}) {
  const bits = [st.speaker && st.speaker !== 'the speaker' ? `The speaker is ${st.speaker}` : '', st.about ? `(${st.about})` : '', st.audience ? `talking to ${st.audience}` : ''].filter(Boolean);
  return bits.length ? ` ${bits.join(' ')}.` : '';
}

export function buildPickPrompt({ lw, title, count, settings = {} }) {
  const about = aboutLine(settings);
  const want = Math.max(count + 2, Math.round(count * 1.7));
  return `The speaker recorded a long YouTube video talking to camera: "${title}".${about} It is already edited. Pick the stretches of it that will make the best vertical clips (Reels, TikTok, Shorts). Each clip is cut straight out of the finished video, so it is the speaker's own words, in order, with nothing added.

Find ${want} candidates so the best ${count} can be kept.

# What makes a clip (all of these are checked by code after you answer)
- ${LEN.min} to ${LEN.max} seconds. Use the times at the start of each line to measure.
- It opens on a strong first line, and the FIRST SENTENCE SAID is the hook: a number, a named company, a surprising turn, a direct question to the viewer. It has to land inside the first two seconds. Start the clip on that sentence, not on the explanation before it. Never open on a line that needs the sentence before it ("That", "It", "This one", "And then" with nothing to point at), on a definition, or on words about the video itself ("I want to start with", "Here's a good example", "The next number is", "So here it is").
- It stands alone. A viewer who never saw the rest of the video must follow it from the first second: no pronoun without its noun, no "as I said", no reference to a slide, a list or a promise made earlier.
- ONE sharp idea, and it ends on a landing line: a sentence that reads as an ending. Never end in the middle of a list, or right after a framework is named and before it is delivered. Never end on a promise of what comes later.
- It starts on the first word of a sentence and ends on the last word of a sentence. A lead in word such as "So" or "And" may be skipped at the start.
- A clip is one piece, or two pieces when that makes it stronger (for example a question, then the story that answers it later). At most ${MAX_PIECES} pieces, in the video's order. Read the joined words back: the join must sound like the speaker simply kept talking.
- Clips must not overlap each other.
- Skip: the channel intro ("I'm ... and this is ..."), calls to action (the assessment, the website address, "in the next video"), the legal disclaimer, and any stretch that only makes sense with a slide on screen.
- Stories with a named company and real numbers, the speaker's own experience, a clean test or rule the viewer can use today: these are the best clips.

# Score each one honestly (the gates: hook ${GATE.hook}+, completeness ${GATE.completeness}+, understandability ${GATE.understandability}+, editing ${GATE.editing}+, confidence ${GATE.confidence}+)
- hook 1 to 5: read ONLY the clip's first sentence. 5 = a stranger stops scrolling for it; 3 = a setup line that only pays off later; 1 = it means nothing alone.
- completeness 1 to 5: 5 = ends on a clean landing line; 3 = trails off or promises something it never delivers.
- understandability 1 to 5: the cold viewer test from second one.
- editing 1 to 5: how the cut flows. One piece that starts and ends clean is a 5; a join that is felt is a 3.
- confidence 0 to 100: how sure you are this is worth posting.

# Answer with JSON only
{"clips": [{
  "name": "one or two lower case words, letters only, for the file name",
  "pieces": [{"start": <word number of the first word>, "end": <word number of the last word>}],
  "hook": "a headline of up to 7 words for the clip, built from the speaker's own words and numbers; no new claim; no dashes",
  "landing_line": "the clip's closing sentence, word for word",
  "why": "one sentence: why it stands alone",
  "scores": {"hook": 5, "completeness": 5, "understandability": 5, "editing": 5},
  "confidence": 90
}]}

# The video (word number:word; the time is where the line starts; some stretches have no full stops because the transcriber dropped them, so read those for sense)
${transcriptLines(lw)}`;
}

const overlap = (a, b) => a.pieces.some(([i, j]) => b.pieces.some(([p, q]) => i <= q && p <= j));

export function checkPicks(ans, { words, lw, duration, count = 6, taken = [] }) {
  const errors = [], ok = [];
  const map = sentenceMap(lw);
  const names = new Set(taken);
  const list = Array.isArray(ans?.clips) ? ans.clips : [];
  if (!list.length) errors.push('the answer has no clips');
  list.forEach((c, n) => {
    const who = `clip ${n + 1}${c?.name ? ` (${c.name})` : ''}`;
    const bad = (why) => { errors.push(`${who}: ${why}`); };
    const raw = Array.isArray(c?.pieces) ? c.pieces : [];
    if (!raw.length || raw.length > MAX_PIECES) return bad(`a clip is 1 to ${MAX_PIECES} pieces`);
    const pieces = [], notes = [];
    let unverified = false;
    for (const p of raw) {
      const s = Number(p?.start), e = Number(p?.end);
      if (!Number.isInteger(s) || !Number.isInteger(e) || s < 0 || e >= lw.length || e <= s) return bad(`piece ${JSON.stringify(p)} is not a range of word numbers in the video`);
      const fx = fixEdges(lw, map, s, e);
      if (fx.error) return bad(fx.error);
      notes.push(...fx.moved); unverified = unverified || fx.unverified;
      pieces.push([fx.start, fx.end]);
    }
    for (let k = 1; k < pieces.length; k++) {
      if (pieces[k][0] <= pieces[k - 1][1]) return bad('the pieces must be in the video\'s order and must not overlap');
      if (pieces[k][0] === pieces[k - 1][1] + 1) { pieces[k - 1][1] = pieces[k][1]; pieces.splice(k, 1); k--; }
    }
    const segs = pieces.map(([i, j], k) => rangeSeg(words, i, j, k === 0, duration).seg);
    const seconds = segs.reduce((t, [a, b]) => t + (b - a), 0);
    if (seconds < LEN.min || seconds > LEN.max) return bad(`it runs ${seconds.toFixed(1)} s; a clip is ${LEN.min} to ${LEN.max} s`);
    const ranges = [];
    for (const [i, j] of pieces) {
      const ph = rangePhrases(words, i, j);
      if (!ph) return bad(`no first and last words that vert.mjs could find it by (words ${i} to ${j})`);
      ranges.push(`${ph.first} >> ${ph.last}`);
    }
    const sc = c.scores || {}, conf = Number(c.confidence);
    for (const k of ['hook', 'completeness', 'understandability', 'editing']) if (!(Number(sc[k]) >= GATE[k])) return bad(`${k} ${sc[k] ?? 'missing'} is under the gate of ${GATE[k]}`);
    if (!(conf >= GATE.confidence)) return bad(`confidence ${c.confidence ?? 'missing'} is under the gate of ${GATE.confidence}`);
    const clipWords = pieces.flatMap(([i, j]) => lw.slice(i, j + 1));
    const hook = String(c.hook || '').replace(/\s+/g, ' ').trim();
    if (!hook || hook.split(' ').length > 8) return bad('the hook is a headline of up to 7 words');
    const hp = groundText([hook], spokenIn(clipWords));
    if (hp.length) return bad(`the hook: ${hp[0]}`);
    let name = String(c.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || `clip${n + 1}`;
    while (names.has(name)) name += 'b';
    names.add(name);
    ok.push({
      name, pieces, segs, seconds: +seconds.toFixed(1), ranges, hook,
      first_line: firstSentence(lw, map, pieces[0]), landing_line: lastSentence(lw, map, pieces[pieces.length - 1]),
      why: String(c.why || '').trim(), scores: { hook: Number(sc.hook), completeness: Number(sc.completeness), understandability: Number(sc.understandability), editing: Number(sc.editing) }, confidence: conf,
      edges: unverified ? 'not proven: the transcript has no full stops here' : 'checked', notes,
    });
  });
  const rank = (c) => c.confidence * 100 + c.scores.hook * 2 + c.scores.completeness + c.scores.understandability + c.scores.editing;
  ok.sort((a, b) => rank(b) - rank(a));
  const kept = [];
  for (const c of ok) {
    const hit = kept.find((k) => overlap(k, c));
    if (hit) errors.push(`${c.name}: overlaps ${hit.name}, which scored higher`);
    else kept.push(c);
  }
  return { clips: kept.slice(0, count), reserve: kept.slice(count), errors };
}
function firstSentence(lw, map, [i, j]) { let e = i; while (e < j && !map.end[e] && e - i < 24) e++; return lw.slice(i, e + 1).map((w) => w.word).join(' '); }
function lastSentence(lw, map, [i, j]) { let s = j; while (s > i && !map.end[s - 1] && j - s < 24) s--; return lw.slice(s, j + 1).map((w) => w.word).join(' '); }

export function boardEvents(plan, segs, slideTexts = []) {
  const ev = [];
  const texts = new Map(slideTexts.map((t) => [Number(t.slide), String(t.text || '').replace(/&amp;/g, '&')]));
  const put = (t0, t1, what, dense = false) => { for (const [a, b] of segs) { const p0 = Math.max(t0, a), p1 = Math.min(t1, b); if (p1 - p0 > 0.3) ev.push({ t0: p0, t1: p1, what, dense }); } };
  for (const b of plan.beats || []) {
    const sl = (b.items || []).find((it) => it.kind === 'slide' && it.src);
    if (!sl) continue;
    const text = texts.get(Number((String(sl.src).match(/g-(\d+)\.jpg$/) || [])[1])) || '';
    put(b.t0, b.t1, text ? `slide: ${text.slice(0, 160)}` : 'slide', text.split(/[\s|]+/).filter(Boolean).length > DENSE_SLIDE);
  }
  for (const o of plan.overlays || []) if (o.kind === 'define' || o.kind === 'line') put(o.t0, o.t1, o.kind === 'define' ? `definition card: ${o.term || ''} ${o.text || ''}`.trim() : `key line card: ${o.text || ''}`);
  return ev.sort((a, b) => a.t0 - b.t0);
}

export function buildGraphicsPrompt({ clip, lw, events = [], logos = [], title, settings = {} }) {
  const about = aboutLine(settings);
  const text = clip.pieces.map(([i, j], k) => `${clip.pieces.length > 1 ? `Piece ${k + 1}:\n` : ''}${transcriptLines(lw, i, j)}`).join('\n\n');
  const wordAt = (t) => { const i = lw.findIndex((w) => w.start >= t - 0.05); return i < 0 ? lw.length - 1 : i; };
  return `The speaker's long YouTube video "${title}" is being cut into vertical clips. This is one clip, ${clip.seconds} seconds, headline "${clip.hook}".${about} Write the graphics that play on the board above the speaker while they talk. The words run as captions the whole time, so a graphic never repeats a whole sentence: it shows the number, the name, the short phrase.

# The rules (code checks every one)
- CALM. ${GRAPHICS.min} to ${GRAPHICS.max} graphics for the whole clip, never more. Too many graphics and the viewer has no time to read any of them.
- But not bare either: no stretch longer than ${BARE_MAX} seconds with nothing on the board.
- Time to read: every graphic stays up at least 2.6 seconds, and at least 1 second plus 0.3 seconds for every word on it. Fewer words is always better. Let a graphic stay until the next one starts when the idea is still the one being talked about.
- Every number, name and phrase on a graphic is something the speaker says IN THIS CLIP. Never a new claim, never a number the speaker does not say. Shorten the speaker's words; do not reword them. Write "$3.35B" for "$3.35 billion" and "2.5x" for "two and a half times" if you like.
- Every big company the speaker names gets its real logo: put "logo": "<name in lower case letters, no spaces>" on the graphic about it. Logos already on file: ${logos.length ? logos.join(', ') : 'none'}. For any other company the speaker names, use a new name and list it under "companies" with the company's full name, so the logo can be added to the kit.
- A label must be true of the logo or the figure it sits with: if one company made an offer and another turned it down, each label says which did what. A small joining word of your own ("offered", "paid") is allowed when the speaker's own words would say the wrong thing under that logo.
- No dashes in any text. Sentence case, except a stamp (drawn in capitals).
- A graphic lands on the word where the speaker starts saying what it shows (for a number, the word just before the number, so it lands with the voice).

# The kinds (the board is small: stay inside the limits)
- number: one big figure that counts up. {"kind":"number","value":"66%","label":"of sales came from repeat orders","kicker":"optional small line above","logo":"optional"} value up to 8 characters; label up to 44; kicker up to 16.
- stamp: two or three words hit in hard, in capitals. {"kind":"stamp","text":"We passed","sub":"optional small line","logo":"optional"} text up to 3 words and 16 characters, no word over 8 letters; sub up to 32.
- line: one short sentence with one phrase underlined. {"kind":"line","text":"Their price didn't pay for the plan.","mark":"the plan"} text up to 12 words and 70 characters; mark must be an exact part of text.
- list: rows that arrive one by one as they are said. {"kind":"list","title":"optional","items":["...","..."],"ats":[<word number where the speaker starts each row>]} 2 to 4 items, each up to 30 characters; title up to 24; one "ats" number per item.
- versus: two blocks side by side, the second arriving later. {"kind":"versus","left":{"label":"offered","value":"$6B","logo":"acme"},"right":{"label":"10 years later","value":"Under $1B","logo":"examplecorp"},"ats":[<word number where the right block arrives>]} label up to 22; value up to 12 characters, no single word over 7.
- bars: two or three bars drawn to scale. {"kind":"bars","bars":[{"label":"bought it for","value":3.35,"show":"$3.35B","logo":"acme"},{"label":"IPO, two years later","value":8.8,"show":"$8.8B","logo":"examplecorp"}],"ats":[<word number where each bar arrives>]} value is the plain number in ONE shared unit; show up to 6 characters; label up to 24.
- Any graphic may carry "tone": "navy", "cream" or "rust" (rust for a warning or a no). Leave it out for the default.

# When each one shows
- "at": the word number it appears on. They must go up through the clip.
- then EITHER "end": the word number it leaves on (usually the next graphic's "at"), OR "hold": seconds to stay up.
- The first graphic carries the hook: it should belong to the opening line and come inside the first 3 seconds (it is then shown from the very first frame).
${events.length ? `
# Already on the board in this clip (the long video's own slides and cards show by themselves when no graphic of yours is up)
${events.map((e) => `- ${e.what}, from word ${wordAt(e.t0)} to word ${wordAt(e.t1)}${e.dense ? '  (SMALL TYPE: cover it)' : ''}`).join('\n')}
A graphic of yours covers one of these while it is up. The slides were drawn for a wide screen: one marked SMALL TYPE cannot be read on a phone, so a graphic of yours must be up for the whole of it (say the same thing in a few big words). Any other may stay if it says it well: then leave it at least 2 seconds to itself. Never let one flash between two graphics. Each one left showing counts as something on the board, so use fewer graphics around it.
` : ''}
# Answer with JSON only
{"graphics": [ ... in the clip's order ... ], "companies": {"<logo name>": "<the company's full name>"}}

# The clip (word number:word; the time is where the line starts)
${text}`;
}

const LIMITS = {
  number: (g, e) => { req(g, 'value', 8, e); opt(g, 'label', 44, e); opt(g, 'kicker', 16, e); },
  stamp: (g, e) => {
    req(g, 'text', 16, e); opt(g, 'sub', 32, e);
    const ws = String(g.text || '').split(/\s+/).filter(Boolean);
    if (ws.length > 3) e.push('a stamp is up to 3 words');
    if (ws.some((w) => w.length > 8)) e.push('no word on a stamp may be over 8 letters (it would not fit the board)');
  },
  line: (g, e) => {
    req(g, 'text', 70, e);
    if (String(g.text || '').split(/\s+/).length > 12) e.push('a line is up to 12 words');
    if (g.mark != null && !String(g.text || '').includes(g.mark)) e.push(`the mark "${g.mark}" is not an exact part of the text`);
  },
  list: (g, e) => {
    opt(g, 'title', 24, e);
    if (!Array.isArray(g.items) || g.items.length < 2 || g.items.length > 4) return e.push('a list has 2 to 4 items (a fifth row is too small to read and sits behind the speaker)');
    g.items.forEach((it, k) => { if (typeof it !== 'string' || !it.trim()) e.push(`list item ${k + 1} is empty`); else if (it.length > 30) e.push(`list item "${it}" is over 30 characters`); });
  },
  versus: (g, e) => {
    for (const side of ['left', 'right']) {
      const x = g[side];
      if (!x || typeof x !== 'object') { e.push(`a versus needs "${side}"`); continue; }
      req(x, 'label', 22, e, side); req(x, 'value', 12, e, side);
      if (String(x.value || '').split(/\s+/).some((w) => w.length > 7)) e.push(`the ${side} value "${x.value}" has a word over 7 characters (it would not fit its block)`);
    }
  },
  bars: (g, e) => {
    if (!Array.isArray(g.bars) || g.bars.length < 2 || g.bars.length > 3) return e.push('bars are 2 or 3 bars');
    g.bars.forEach((b, k) => {
      req(b, 'label', 24, e, `bar ${k + 1}`); req(b, 'show', 6, e, `bar ${k + 1}`);
      if (!(Number(b.value) > 0)) e.push(`bar ${k + 1} needs a value above 0`);
    });
    const real = g.bars.map((b) => { const n = numsIn(b.show || '')[0]; const u = (String(b.show || '').match(/\d\s?(k|mm|m|bn|b)\b/i) || [])[1]; return n == null ? null : n * (u ? MULT[u.toLowerCase()] : 1); });
    if (real.every((r) => r != null && r > 0) && g.bars.every((b) => Number(b.value) > 0)) {
      const k0 = Number(g.bars[0].value) / real[0];
      if (g.bars.some((b, k) => Math.abs(Number(b.value) / real[k] / k0 - 1) > 0.03)) e.push('the bars are not to scale: each value must be the shown figure in one shared unit');
    }
  },
};
function req(o, k, max, e, where = '') { const v = o[k]; if (typeof v !== 'string' || !v.trim()) e.push(`${where ? `${where}: ` : ''}"${k}" is missing`); else if (v.length > max) e.push(`${where ? `${where}: ` : ''}"${v}" is over ${max} characters`); }
function opt(o, k, max, e, where = '') { const v = o[k]; if (v == null || v === '') return; if (typeof v !== 'string') e.push(`"${k}" must be text`); else if (v.length > max) e.push(`${where ? `${where}: ` : ''}"${v}" is over ${max} characters`); }

const logoName = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const logosOf = (g) => [g.logo, g.left?.logo, g.right?.logo, ...(g.bars || []).map((b) => b.logo)].filter(Boolean);
const saysCompany = (spoken, name) => [...spoken.joined].some((w) => w.replace(/[^a-z0-9]/g, '') === name || (w.length >= 4 && (w.replace(/[^a-z0-9]/g, '').startsWith(name) || name.startsWith(w.replace(/[^a-z0-9]/g, '')))));
const labelOf = (g) => `${g.kind} "${String(g.value || g.text || g.title || g.left?.value || g.bars?.[0]?.show || '').slice(0, 30)}"`;

function tidy(g) {
  const s = (x) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : x);
  const side = (x) => (x && typeof x === 'object' ? { ...(x.logo ? { logo: logoName(x.logo) } : {}), label: s(x.label), value: s(x.value) } : x);
  const out = { kind: g.kind };
  if (g.logo && (g.kind === 'number' || g.kind === 'stamp')) out.logo = logoName(g.logo);
  for (const k of { number: ['kicker', 'value', 'label'], stamp: ['text', 'sub'], line: ['text', 'mark'], list: ['title'], versus: [], bars: [] }[g.kind] || []) if (g[k] != null && g[k] !== '') out[k] = s(g[k]);
  if (g.kind === 'list') out.items = Array.isArray(g.items) ? g.items.map(s) : g.items;
  if (g.kind === 'versus') { out.left = side(g.left); out.right = side(g.right); }
  if (g.kind === 'bars') out.bars = Array.isArray(g.bars) ? g.bars.map((b) => ({ ...(b?.logo ? { logo: logoName(b.logo) } : {}), label: s(b?.label), value: Number(b?.value), show: s(b?.show) })) : g.bars;
  if (TONES.includes(g.tone)) out.tone = g.tone;
  return out;
}

export function toFile(items, words, segs) {
  const { findIn } = clipFinder(words, segs);
  const phrase = (target, from) => {
    for (let n = 2; n <= 9 && target + n <= words.length; n++) {
      const p = say(words, target, n);
      if (norm(p).split(' ').length !== n) continue;
      try { if (findIn(p, from) === target) return p; } catch { }
    }
    throw new Error(`no words to find word ${target} by`);
  };
  let cursor = 0;
  return items.map((it) => {
    const { at, end, hold, ats } = it;
    const f = { at: phrase(at, cursor) };
    cursor = at;
    if (end != null) f.end = phrase(end, at + 1); else f.hold = hold;
    Object.assign(f, it.g);
    if (ats) f.ats = ats.map((a) => phrase(a, at));
    return f;
  });
}

export function checkGraphics(ans, { clip, words, lw, logos = new Set(), events = [] }) {
  const pieceOf = (i) => clip.pieces.findIndex(([a, b]) => i >= a && i <= b);
  const spoken = spokenIn(clip.pieces.flatMap(([i, j]) => lw.slice(i, j + 1)));
  const companies = Object.fromEntries(Object.entries(ans?.companies && typeof ans.companies === 'object' ? ans.companies : {}).map(([k, v]) => [logoName(k), String(v)]).filter(([k]) => k));
  const items = [], soft = [], needLogos = new Set();
  let prevAt = -1;
  for (const raw of Array.isArray(ans?.graphics) ? ans.graphics : []) {
    const errors = [];
    if (!raw || !KINDS.includes(raw.kind)) { items.push({ g: { kind: String(raw?.kind) }, errors: [`kind must be one of ${KINDS.join(', ')}`], dead: true }); continue; }
    const g = tidy(raw);
    LIMITS[g.kind](g, errors);
    const at = Number(raw.at), p = Number.isInteger(at) ? pieceOf(at) : -1;
    const it = { at, g, errors };
    if (p < 0) { errors.push(`"at" ${raw.at} is not a word of this clip`); it.dead = true; items.push(it); continue; }
    if (at <= prevAt) { errors.push('"at" must be later than the graphic before it'); it.dead = true; items.push(it); continue; }
    prevAt = at;
    const pEnd = clip.pieces[p][1];
    if (raw.end != null) {
      const end = Number(raw.end);
      if (!Number.isInteger(end) || end <= at) errors.push(`"end" ${raw.end} must be a later word in the same piece (words ${clip.pieces[p][0]} to ${pEnd})`);
      else if (end > pEnd) it.hold = +(words[pEnd].end - words[at].start + 0.5).toFixed(1);
      else it.end = end;
    }
    if (it.end == null && it.hold == null) {
      const hold = Number(raw.hold);
      it.hold = hold > 0 ? Math.min(15, +hold.toFixed(1)) : +Math.ceil(readNeed(visualWordCount(g)) + 0.4).toFixed(1);
    }
    if (g.kind === 'list' || g.kind === 'bars' || g.kind === 'versus') {
      const want = g.kind === 'versus' ? 1 : (g.items || g.bars || []).length;
      const ats = Array.isArray(raw.ats) ? raw.ats.map(Number) : null;
      const lim = it.end != null ? it.end - 1 : pEnd;
      if (ats) {
        if (ats.length !== want || ats.some((a) => !Number.isInteger(a) || a < at || a > lim) || ats.some((a, k) => k && a < ats[k - 1])) errors.push(`"ats" must be ${want} word number(s), in order, while the graphic is up (words ${at} to ${lim})`);
        else it.ats = ats;
      }
    }
    errors.push(...groundText(textFields(g), spoken));
    for (const name of logosOf(g)) {
      if (!saysCompany(spoken, name) && !(companies[name] && saysCompany(spoken, logoName(companies[name])))) errors.push(`the logo "${name}": the speaker does not name that company in this clip`);
      else if (!logos.has(name)) needLogos.add(name);
    }
    items.push(it);
  }
  const live = items.filter((it) => !it.dead);
  live.forEach((it, k) => {
    const next = live[k + 1];
    if (!next || pieceOf(next.at) !== pieceOf(it.at)) return;
    if (it.end != null ? it.end > next.at : words[it.at].start + it.hold > words[next.at].start - 0.05) { delete it.hold; it.end = next.at; if (it.ats) { it.ats = it.ats.filter((a) => a < next.at); if (!it.ats.length) delete it.ats; } }
  });
  if (live[0] && pieceOf(live[0].at) === 0 && words[live[0].at].start - words[clip.pieces[0][0]].start <= OPEN_PULL) live[0].at = clip.pieces[0][0];
  place(live, { clip, words, events, soft });
  const used = new Set(live.flatMap((it) => logosOf(it.g)));
  for (const name of new Set([...logos, ...Object.keys(companies)])) if (!used.has(name) && saysCompany(spoken, name)) soft.push(`the speaker names ${companies[name] || name} in this clip but no graphic carries its logo ("logo": "${name}")`);
  if (live.length < GRAPHICS.min) soft.push(`only ${live.length} graphics; a clip needs ${GRAPHICS.min} to ${GRAPHICS.max}`);
  if (live.length > GRAPHICS.max) soft.push(`${live.length} graphics; a clip takes ${GRAPHICS.max} at most. Keep the strongest`);
  return { items, soft, needLogos: [...needLogos], companies };
}

function place(live, { clip, words, events, soft }) {
  if (!live.length) return;
  let placed;
  const time = () => { placed = placeVisuals(words, clip.segs, toFile(live, words, clip.segs)); placed.visuals.forEach((v, k) => { live[k].t0 = v.t0; live[k].t1 = v.t1; }); };
  try {
    time();
    for (let pass = 0; pass < 4; pass++) if (healFlashes(live, clip, words, boardState(live, clip, events).flashes)) time(); else break;
  } catch (e) { soft.push(`the graphics could not be timed: ${e.message}`); return; }
  placed.visuals.forEach((v, k) => {
    const it = live[k], need = readNeed(visualWordCount(it.g));
    if (v.t1 - v.t0 < need) it.errors.push(`it is up ${(v.t1 - v.t0).toFixed(1)} s and needs ${need.toFixed(1)} s to read (${visualWordCount(it.g)} words): end it later or use fewer words`);
  });
  const board = boardState(live, clip, events);
  for (const f of board.flashes) soft.push(`the long video's ${f.what.split(':')[0]} shows for only ${(f.t1 - f.t0).toFixed(1)} s around ${clipTime(clip, f.t0).toFixed(0)} s into the clip: cover it fully or leave it 2 s`);
  for (const d of board.small) soft.push(`the long video's slide with small type shows for ${(d.t1 - d.t0).toFixed(1)} s from ${clipTime(clip, d.t0).toFixed(0)} s into the clip, and it cannot be read on a phone: keep a graphic of yours up over the whole of it`);
  if (board.perMin > BUSY_PER_MIN) soft.push(`too busy: ${live.length} graphics plus ${board.shown} of the long video's own slides in ${board.total.toFixed(0)} s. Use fewer graphics or cover the slides`);
  if (board.bare > BARE_MAX) soft.push(`nothing is on the board for ${board.bare.toFixed(0)} s (from ${clipTime(clip, board.bareAt).toFixed(0)} s into the clip): put a graphic there`);
}
function healFlashes(live, clip, words, flashes) {
  let moved = false;
  const pieceOf = (i) => clip.pieces.find(([a, b]) => i >= a && i <= b);
  for (const f of flashes) {
    const k = live.findIndex((it) => Math.abs(it.t0 - f.t1) < 0.25), kb = live.findIndex((it) => Math.abs(it.t1 - f.t0) < 0.25);
    if (k >= 0) {
      const it = live[k], prev = live[k - 1], [p0] = pieceOf(it.at);
      const floor = Math.max(p0, prev ? (prev.end != null ? prev.end : words.findIndex((w) => w.start >= prev.t1)) : p0);
      let w = it.at;
      while (w - 1 >= floor && words[w].start - 0.08 > f.t0 + 0.02) w--;
      if (w < it.at && floor >= 0 && it.at - w <= 4 && (words[w].start - 0.08 <= f.t0 + 0.02 || w === p0)) { it.at = w; moved = true; continue; }
    }
    if (kb >= 0) {
      const it = live[kb], next = live[kb + 1], [, p1] = pieceOf(it.at);
      const cap = next && pieceOf(next.at)[0] === pieceOf(it.at)[0] ? next.at : p1 + 1;
      let w = (it.end != null ? it.end : it.at) + 1;
      while (w <= cap && w <= p1 && words[w].start - 0.1 < f.t1) w++;
      if (w <= Math.min(cap, p1) && w - (it.end ?? w) <= 4) { delete it.hold; it.end = w; moved = true; }
      else if (cap > p1 && f.t1 - it.t1 < 1.6) { delete it.end; it.hold = +(f.t1 - it.t0 + 0.15).toFixed(2); moved = true; }
    }
  }
  return moved;
}
function coverSmall(live, clip, words, small) {
  let moved = false;
  for (const d of small) {
    const k = live.findLastIndex((it) => it.t1 <= d.t0 + 0.25 && d.t0 - it.t1 < 2);
    if (k < 0) continue;
    const it = live[k], next = live[k + 1], piece = clip.pieces.find(([a, b]) => it.at >= a && it.at <= b);
    let w = words.findIndex((x) => x.start - 0.1 >= d.t1);
    if (w < 0 || w > piece[1]) w = piece[1] + 1;
    if (next && next.at >= piece[0] && next.at <= piece[1]) w = Math.min(w, next.at);
    if (w > piece[1]) { delete it.end; it.hold = +(Math.min(d.t1, words[piece[1]].end + 0.2) - it.t0 + 0.1).toFixed(2); moved = true; }
    else if (it.end == null || w > it.end) { delete it.hold; it.end = w; moved = true; }
  }
  return moved;
}
const clipTime = (clip, t) => { let off = 0; for (const [a, b] of clip.segs) { if (t >= a - 0.001 && t <= b + 0.001) return off + t - a; off += b - a; } return off; };

function boardState(live, clip, events) {
  const total = clip.segs.reduce((n, [a, b]) => n + (b - a), 0);
  const vis = live.filter((it) => it.t0 != null).map((it) => [it.t0, it.t1]);
  const flashes = [], small = [];
  let shown = 0;
  const open = [];
  for (const e of events) {
    let parts = [[e.t0, e.t1]];
    for (const [a, b] of vis) parts = parts.flatMap(([p, q]) => (b <= p || a >= q ? [[p, q]] : [[p, Math.min(q, a)], [Math.max(p, b), q]].filter(([x, y]) => y - x > 0.05)));
    for (const [p, q] of parts) { if (q - p < FLASH) flashes.push({ t0: p, t1: q, what: e.what }); else if (e.dense) small.push({ t0: p, t1: q, what: e.what }); open.push([p, q]); }
    if (parts.some(([p, q]) => q - p >= FLASH)) shown++;
  }
  const spans = [...vis, ...open].map(([a, b]) => [clipTime(clip, a), clipTime(clip, b)]).sort((x, y) => x[0] - y[0]);
  let bare = 0, bareAt = clip.segs[0][0], edge = 0, at = 0;
  for (const [a, b] of [...spans, [total, total]]) { if (a - edge > bare) { bare = a - edge; at = edge; } edge = Math.max(edge, b); }
  let off = 0;
  for (const [a, b] of clip.segs) { if (at >= off && at <= off + (b - a)) { bareAt = a + at - off; break; } off += b - a; }
  return { total, shown, flashes, small, bare, bareAt, perMin: (live.length + shown) / (total / 60) };
}

export function problemsOf(res) {
  return [...res.items.flatMap((it, k) => it.errors.map((e) => `graphic ${k + 1} (${labelOf(it.g)}): ${e}`)), ...res.soft];
}

export function finalize(res, { clip, words, logos = new Set(), events = [] }) {
  const dropped = [], notes = [];
  let live = res.items.filter((it) => { if (it.dead || it.errors.length) { dropped.push(`${labelOf(it.g)}: ${it.errors[0]}`); return false; } return true; });
  for (const it of live) {
    const strip = (o) => { if (o?.logo && !logos.has(o.logo)) { notes.push(`no logo on file for "${o.logo}"; the graphic runs without it`); delete o.logo; } };
    strip(it.g); strip(it.g.left); strip(it.g.right); (it.g.bars || []).forEach(strip);
  }
  const check = () => { const soft = []; for (const it of live) { it.errors = []; } place(live, { clip, words, events, soft }); return soft; };
  let soft = check();
  for (let pass = 0; pass < 3; pass++) {
    const small = boardState(live, clip, events).small;
    if (!small.length || !coverSmall(live, clip, words, small)) break;
    soft = check();
  }
  for (let guard = 0; guard < 12; guard++) {
    const bad = live.find((it) => it.errors.length);
    const board = boardState(live, clip, events);
    if (bad) { dropped.push(`${labelOf(bad.g)}: ${bad.errors[0]}`); live = live.filter((it) => it !== bad); }
    else if (live.length > GRAPHICS.max || (board.perMin > BUSY_PER_MIN && live.length > GRAPHICS.min)) {
      const least = [...live].sort((a, b) => (a.t1 - a.t0) - (b.t1 - b.t0))[0];
      dropped.push(`${labelOf(least.g)}: over the limit of ${GRAPHICS.max} graphics or 13 things a minute on the board`);
      live = live.filter((it) => it !== least);
    } else break;
    soft = check();
  }
  notes.push(...soft.filter((s) => !/^only \d/.test(s)));
  if (live.length < GRAPHICS.min) return { ok: false, why: `only ${live.length} graphics passed the checks (a clip needs ${GRAPHICS.min})`, dropped, notes, count: live.length };
  const file = toFile(live, words, clip.segs);
  const final = placeVisuals(words, clip.segs, file);
  if (final.short.length) return { ok: false, why: `not enough time to read: ${final.short[0]}`, dropped, notes, count: live.length };
  if (final.perMin > BUSY_PER_MIN) return { ok: false, why: 'too busy', dropped, notes, count: live.length };
  return { ok: true, file, dropped, notes, count: live.length, perMin: +final.perMin.toFixed(1), onScreen: +final.visuals.reduce((n, v) => n + v.t1 - v.t0, 0).toFixed(1), logos: [...new Set(live.flatMap((it) => logosOf(it.g)))] };
}

export const styleFor = (k, forced) => (forced && STYLES.includes(forced) ? forced : STYLES[k % STYLES.length]);

export function decodePng(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 60 || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) return null;
  let pos = 8, w = 0, h = 0, depth = 0, type = 0, lace = 0;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos), kind = buf.toString('latin1', pos + 4, pos + 8);
    if (kind === 'IHDR') { w = buf.readUInt32BE(pos + 8); h = buf.readUInt32BE(pos + 12); depth = buf[pos + 16]; type = buf[pos + 17]; lace = buf[pos + 20]; }
    if (kind === 'IDAT') idat.push(buf.subarray(pos + 8, pos + 8 + len));
    if (kind === 'IEND') break;
    pos += 12 + len;
  }
  const ch = type === 6 ? 4 : type === 2 ? 3 : 0;
  if (!w || !h || depth !== 8 || !ch || lace) return null;
  let raw;
  try { raw = zlib.inflateSync(Buffer.concat(idat)); } catch { return null; }
  const stride = w * ch;
  if (raw.length < (stride + 1) * h) return null;
  const data = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? data[dst + x - ch] : 0, b = y ? data[dst + x - stride] : 0, c = x >= ch && y ? data[dst + x - stride - ch] : 0;
      let v = raw[src + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      data[dst + x] = v & 255;
    }
  }
  return { w, h, ch, data };
}

export function pngLooksLikeLogo(buf) {
  const img = decodePng(buf);
  if (!img) return { ok: false, why: 'not a PNG picture (an error page, or a format that cannot be read)' };
  const { w, h, ch, data } = img;
  if (w < 80 || h < 24) return { ok: false, why: `too small to draw (${w}x${h})`, w, h };
  if (w / h > 12 || h / w > 4) return { ok: false, why: `an odd shape for a logo (${w}x${h})`, w, h };
  let ink = 0;
  const colours = new Set();
  const n = w * h, step = Math.max(1, Math.floor(n / 40000));
  let seen = 0;
  for (let p = 0; p < n; p += step) {
    seen++;
    const o = p * ch, alpha = ch === 4 ? data[o + 3] : 255;
    if (alpha < 40) continue;
    ink++;
    colours.add(((data[o] >> 4) << 8) | ((data[o + 1] >> 4) << 4) | (data[o + 2] >> 4));
  }
  const share = ink / seen;
  if (share < 0.01) return { ok: false, why: 'the picture is empty', w, h, ink: share };
  if (colours.size < 2 && share > 0.97) return { ok: false, why: 'the picture is one flat block of colour', w, h, ink: share };
  return { ok: true, w, h, ink: +share.toFixed(3) };
}
