// plan-rules.mjs: what the planner is told, and everything that checks its answer (pure; tests/plan-rules.test.mjs).
// The planner (one headless claude -p call in plan.mjs) picks WHAT to keep and which kit cards to show, by word
// index. Code does every number: the tight cut (segments.mjs), the clip clock, the beats, the gates.
// Brand settings (lib/settings.mjs) decide the topics never kept, the dash rule and the short length.
import fs from 'node:fs';
import path from 'node:path';
import { MODULES } from './job.mjs';
import { cutFromWindows, sourceToOut, RULE_LONG, longWindows } from './segments.mjs';
import { longFormSettings, houseRules } from './settings.mjs';

// ---- the kit: icon names straight from the studio's kit (never a drawn or generated picture) ----
// The studio module draws them; when it is not there (a test, a partial install) the list it shipped with is used.
export const KIT_ICONS = ['store', 'cart', 'receipt', 'bank', 'tag', 'box', 'people', 'doc', 'clock', 'coins', 'truck', 'chart', 'handshake', 'key', 'check', 'mic', 'message', 'messages', 'mail', 'wrench', 'monitor', 'nodes', 'search', 'megaphone', 'scissors', 'browser', 'bars', 'funnel', 'pen', 'refresh', 'bot', 'layers', 'idcard'];
export function kitIcons(file = path.join(MODULES, 'studio', 'src', 'youtube', 'kit', 'icons.ts')) {
  if (!fs.existsSync(file)) return KIT_ICONS;
  const src = fs.readFileSync(file, 'utf8');
  const body = src.slice(src.indexOf('ICONS'));
  const found = [...body.matchAll(/^\s{2}([a-z][a-z0-9]*)\s*:\s*\[/gm)].map((m) => m[1]);
  return found.length ? found : KIT_ICONS;
}

export const SHORT_MIN = 18, SHORT_MAX = 32, SHORT_CEILING = 40;
export const GATE = { c: 4, u: 4, e: 4, conf: 75 };
const settingsOf = (project) => project?.settings || longFormSettings({});

/** Hook stars balanced, words are the speaker's own (most of them appear in the clip), the letterbox hook 6 words at most. */
export function hookProblems(hook, clipText, look, settings = longFormSettings({})) {
  const errs = [];
  const h = String(hook || '').trim();
  if (!h) return ['hook is empty'];
  if ((h.split('*').length - 1) % 2) errs.push('hook has an unclosed *star*');
  const words = h.replace(/\*/g, ' ').toLowerCase().replace(/[^a-z0-9$%' ]/g, ' ').split(/\s+/).filter(Boolean);
  if (look === 'letterbox' && words.length > 6) errs.push(`hook is ${words.length} words; the letterbox look allows 6`);
  if (words.length > 12) errs.push(`hook is ${words.length} words; keep it under 12`);
  const said = new Set(String(clipText).toLowerCase().replace(/[^a-z0-9$%' ]/g, ' ').split(/\s+/));
  const own = words.filter((w) => said.has(w) || /^\d/.test(w) || w.startsWith('$')).length;
  if (words.length && own / words.length < 0.6) errs.push(`hook "${h}" is not in the speaker's own words (use the words said in the clip)`);
  if (settings.dashRe.test(h)) errs.push('hook has a hyphen or dash (the brand rule: none in written copy)');
  return errs;
}

/** The transcript the planner reads: one line per thought, a [index] marker every 6 words, times in seconds. */
export function formatTranscript(words, { marks = {} } = {}) {
  const lines = [];
  let cur = null;
  const flush = () => { if (cur) lines.push(cur); cur = null; };
  words.forEach((w, i) => {
    const prev = words[i - 1];
    const gap = prev && prev.file === w.file ? w.start - prev.end : Infinity;
    const endsSentence = prev && /[.?!]$/.test(prev.word);
    if (!cur || prev.file !== w.file || gap > 0.7 || (endsSentence && cur.n >= 6) || cur.n >= 40) {
      flush();
      cur = { file: w.file, t: w.start, first: i, n: 0, text: '' };
    }
    cur.text += `${cur.n % 6 === 0 ? `[${i}] ` : ''}${w.word} `;
    cur.n++; cur.last = i; cur.end = w.end;
  });
  flush();
  const out = [];
  let file = null;
  for (const l of lines) {
    if (l.file !== file) { file = l.file; out.push(`\n## file: ${file}`); }
    const um = (marks[l.file]?.fillers || []).filter((f) => f.start >= l.t - 0.3 && f.end <= l.end + 0.3).length;
    out.push(`${l.t.toFixed(1)}-${l.end.toFixed(1)}s  ${l.text.trim()}${um ? `  (${um} um)` : ''}  [..${l.last}]`);
  }
  return out.join('\n').trim();
}

export function buildPrompt({ project, words, marks, icons, prevPlan, notes }) {
  const n = project.shorts;
  const st = settingsOf(project);
  const [smin, smax] = st.shortSeconds || [SHORT_MIN, SHORT_MAX];
  const lookNote = {
    letterbox: 'The shorts use the letterbox look: the hook sits in a black bar for the whole clip, so it must be 6 words or fewer, ALL the speaker\'s words.',
    fullframe: 'The shorts show the hook mid frame for 4 seconds on a soft band.',
  }[project.look] || 'The shorts use the stage look: the speaker cut out on a set, kit cards beside or over them, karaoke captions; the hook is their first spoken line and also shows as a title card.';
  const redo = notes && Object.keys(notes).length ? `\n# REDO\nThe owner watched the last cut and asked for changes. The notes (in their words):\n${Object.entries(notes).map(([k, v]) => `- ${k}: ${v}`).join('\n')}\nThe last plan was:\n${JSON.stringify(prevPlan)}\nChange what the notes ask for. Keep every video a note does not name exactly as it was (same keep ranges, hook, cards).\n` : '';
  const who = [st.speaker && st.speaker !== 'the speaker' ? st.speaker : 'the speaker', st.about ? `(${st.about})` : ''].filter(Boolean).join(' ');
  return `You are the editor for a YouTube video and ${n} vertical short${n === 1 ? '' : 's'} cut from raw footage of ${who} talking${st.audience ? `, for an audience of ${st.audience}` : ''}. Read the transcript, then answer with ONE JSON object and nothing else.

# The footage
Words are numbered. [N] marks the index of the word after it; every line ends with [..M], the index of its last word. Times are seconds in that file. "(k um)" means the um finder heard ums there; code removes ums, "you know", "I mean", stutters and pauses over 0.3 s by itself, so you only choose sentences.
${formatTranscript(words, { marks })}

# Rules for every video (never broken)
- Keep whole thoughts. Never start or end mid sentence. A keep range is {"from": first word index, "to": last word index}, inside one file.
- False starts and repeated takes: when a line is said twice, keep only the best take (usually the last complete one) and drop the others.
- Only load bearing sentences: drop wind ups, restated points, side examples, hedges and housekeeping ("can you hear me", "let me share my screen").
${houseRules(st).map((r) => `- ${r}`).join('\n')}

# The YouTube video ("long")
- The whole talk with the dead weight removed, in the original order (no reordering). No captions.
- chapters: [{"at": word index where the chapter starts, "title": "2 to 6 words"}]; the first chapter starts at the first kept word. Only when the kept video is over 2 minutes: at least 3 chapters, each over 10 seconds; otherwise one chapter.
- title: under 70 characters, says what happens; description: 2 to 4 short sentences in the speaker's plain voice, then nothing else (no hashtags, no links).
- cards: kit cards at the moments a picture helps (about one every 20 to 40 seconds, never two within 6 seconds).

# Spelling (captions and titles)
- spell: [{"from": i, "to": j, "text": "ExampleCo"}] where the transcript split or misspelled a name, brand or number ("example, co" is ExampleCo, "S B A" is SBA). Words i..j show as that one text. Only real fixes.

# The shorts (${n})
Each short is ONE sharp beat: hook inside two seconds, the one proof or turn, then a landing line. ${smin} to ${smax} seconds AFTER the tight cut (count roughly 2.6 words a second of kept speech), never padded.
- keep: ranges in PLAYBACK order. The strongest line goes first (a cold open: you may put a later sentence first when it stands alone), then the rest in order. The first kept word is the hook being spoken.
- hook: the on screen hook, the speaker's own words from the clip, the reveal wrapped in *stars* (e.g. "There's a *better way to price*"). ${lookNote}
- landing: the clip's closing sentence, quoted; it must read as an ending.
- beat: the one idea in 12 words or fewer.
- score: completeness c, understandability u (a cold viewer gets it from second 1: no dangling "that" or "it"), editing e (splices read as natural speech), each 1 to 5, and conf 0 to 100. Be honest; only shorts with c, u, e of ${st.gate.c} or more and conf ${st.gate.conf} or more ship, so pick moments that pass.
- Shorts may share material with each other when the footage is short, but each must be a different cut (a different first line or a different ending).
- cards: 3 to 6 kit cards per short, timed to the words they show.

# Kit cards (the only graphics there are; never invent others)
- {"kind": "title", "from": i, "to": j}: the speaker's own words i..j (2 to 7 words) set big as they are said. Use it for the hook line and the punch line.
- {"kind": "icon", "at": i, "icon": name, "label": "1 to 3 words", "gold": false}: a line icon that draws itself when word i is said. gold true only for the payoff.
- {"kind": "type", "at": i, "text": "short text"}: a typed line, for a site name, a number or a search ("example.com"). 18 characters at most: a number is the figure and one word ("20 to 40%", "$12M exit").
- {"kind": "grid", "at": i, "icons": [4 or 6 names], "lit": index of the one that lights up}: a grid of icons for "any of these" moments.
Icon names (ONLY these): ${icons.join(', ')}.
${redo}${project.note && !(notes && Object.keys(notes).length) ? `\n# The owner's note for this video\n${project.note}\n` : ''}
# Answer (JSON only, no markdown fence, no comments)
{"spell": [],
 "long": {"keep": [{"from": 0, "to": 0, "why": "few words"}], "chapters": [{"at": 0, "title": ""}], "title": "", "description": "", "cards": []},
 "shorts": [{"hook": "", "beat": "", "landing": "", "keep": [{"from": 0, "to": 0}], "score": {"c": 5, "u": 5, "e": 5, "conf": 90}, "cards": []}]}
The "shorts" array has exactly ${n} entr${n === 1 ? 'y' : 'ies'}.`;
}

/** Pull the first JSON object out of a model answer. */
export function parseAnswer(text) {
  const s = String(text);
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('the planner did not answer with JSON');
  return JSON.parse(s.slice(a, b + 1));
}

function rangeCheck(r, words, where, errs) {
  if (!r || !Number.isInteger(r.from) || !Number.isInteger(r.to)) { errs.push(`${where}: keep ranges need whole number from and to`); return false; }
  if (r.from < 0 || r.to >= words.length || r.to < r.from) { errs.push(`${where}: range ${r.from} to ${r.to} is outside the transcript (0 to ${words.length - 1})`); return false; }
  if (words[r.from].file !== words[r.to].file) { errs.push(`${where}: range ${r.from} to ${r.to} crosses from one file into another`); return false; }
  return true;
}
const windowsOf = (keep, words) => keep.map((r) => ({ file: words[r.from].file, src0: words[r.from].start, src1: words[r.to].end, from: r.from, to: r.to }));

function cardCheck(c, where, icons, inClip, errs, dashRe) {
  const ok = (i) => Number.isInteger(i) && inClip(i);
  if (!c || !['title', 'icon', 'type', 'grid'].includes(c.kind)) { errs.push(`${where}: card kind must be title, icon, type or grid`); return; }
  if (c.kind === 'title') {
    if (!ok(c.from) || !ok(c.to) || c.to < c.from) errs.push(`${where}: title needs from and to inside the kept words`);
    else if (c.to - c.from > 7) errs.push(`${where}: title ${c.from} to ${c.to} is ${c.to - c.from + 1} words; 7 at most`);
  } else if (!ok(c.at)) errs.push(`${where}: ${c.kind} card "at" ${c.at} is not a kept word`);
  if (c.kind === 'icon') {
    if (!icons.includes(c.icon)) errs.push(`${where}: icon "${c.icon}" is not in the kit`);
    if (c.label && (String(c.label).split(/\s+/).length > 3 || dashRe.test(c.label))) errs.push(`${where}: label "${c.label}" must be 1 to 3 words${dashRe.source === '(?!)' ? '' : ', no dashes'}`);
  }
  if (c.kind === 'type' && !String(c.text || '').trim()) errs.push(`${where}: type card needs text`);
  // the long video's side card is 700 px wide at 50 px type (plan-core typeSize16): 18 characters, or the render drops it
  if (c.kind === 'type' && String(c.text || '').trim().length > 18) errs.push(`${where}: type text "${c.text}" is over 18 characters`);
  if (c.kind === 'grid') {
    const bad = (c.icons || []).filter((x) => !icons.includes(x));
    if (!Array.isArray(c.icons) || c.icons.length < 2 || c.icons.length > 9) errs.push(`${where}: grid needs 2 to 9 icons`);
    if (bad.length) errs.push(`${where}: grid icons not in the kit: ${bad.join(', ')}`);
  }
}

/**
 * Check the planner's answer and do the cut math. Returns {errors, soft, long, shorts}:
 * errors = must fix (the call is retried once with them), soft = would like fixed (accepted after the retry).
 */
export function checkPlan(ans, { words, marks = {}, project, icons }) {
  const errors = [], soft = [];
  const st = settingsOf(project);
  const [smin, smax] = st.shortSeconds || [SHORT_MIN, SHORT_MAX];
  const ceiling = st.shortCeiling || SHORT_CEILING;
  const gate = st.gate || GATE;
  const banned = (t) => Boolean(st.avoidRe && st.avoidRe.test(t));
  const byFile = {}, fillers = {};
  words.forEach((w, i) => { (byFile[w.file] ||= []).push({ ...w, gi: i }); });
  for (const [f, m] of Object.entries(marks)) fillers[f] = m.fillers || [];
  const cut = (keep, long = false) => cutFromWindows(long ? longWindows(keep, words) : windowsOf(keep, words), byFile, fillers, long ? { rule: RULE_LONG } : {});
  const text = (keep) => keep.map((r) => words.slice(r.from, r.to + 1).map((w) => w.word).join(' ')).join(' ');
  if (!ans || typeof ans !== 'object') return { errors: ['the answer is not a JSON object'], soft, long: null, shorts: [] };

  // ---- long ----
  let long = null;
  const L = ans.long || {};
  if (!Array.isArray(L.keep) || !L.keep.length) errors.push('long: keep is empty');
  else if (L.keep.every((r, k) => rangeCheck(r, words, `long keep ${k + 1}`, errors))) {
    for (let k = 1; k < L.keep.length; k++) {
      const a = L.keep[k - 1], b = L.keep[k];
      if (words[a.from].file === words[b.from].file && b.from <= a.to) errors.push(`long keep ${k + 1}: starts at ${b.from}, inside or before the range before it (no reordering in the long video)`);
    }
    if (banned(text(L.keep))) errors.push(`long: a kept range talks about a topic the brand never keeps (${st.avoidTopics.join(', ')}); drop that story`);
    const c = cut(L.keep, true);
    const inKeep = (i) => L.keep.some((r) => i >= r.from && i <= r.to);
    const chapters = [];
    (Array.isArray(L.chapters) ? L.chapters : []).forEach((ch, k) => {
      if (!Number.isInteger(ch.at) || ch.at < 0 || ch.at >= words.length) { errors.push(`long chapter ${k + 1}: "at" must be a word index`); return; }
      if (!String(ch.title || '').trim() || st.dashRe.test(ch.title)) errors.push(`long chapter ${k + 1}: needs a title${st.noDashes ? ' with no dashes' : ''}`);
      const t = sourceToOut(c.segments, words[ch.at].file, words[ch.at].start);
      if (t != null) chapters.push({ t: chapters.length ? +t.toFixed(1) : 0, title: String(ch.title || '').trim(), at: ch.at });
    });
    if (chapters.length) chapters[0].t = 0;
    if (c.duration > 120) {
      if (chapters.length < 3) soft.push(`long: a ${Math.round(c.duration)} s video needs at least 3 chapters`);
      for (let k = 1; k < chapters.length; k++) if (chapters[k].t - chapters[k - 1].t < 10) soft.push(`long: chapter "${chapters[k - 1].title}" is under 10 seconds`);
    }
    const title = String(L.title || '').trim(), desc = String(L.description || '').trim();
    if (!title) errors.push('long: title missing');
    if (title.length > 100) errors.push('long: title over 100 characters');
    if (st.dashRe.test(title) || st.dashRe.test(desc)) errors.push('long: title and description must have no hyphens or dashes');
    if (!desc) soft.push('long: description missing');
    (L.cards || []).forEach((cd, k) => cardCheck(cd, `long card ${k + 1}`, icons, inKeep, errors, st.dashRe));
    long = { keep: L.keep, windows: windowsOf(L.keep, words), cut: c, chapters, title, description: desc, cards: L.cards || [] };
  }

  // ---- shorts ----
  const shorts = [];
  const S = Array.isArray(ans.shorts) ? ans.shorts : [];
  if (S.length !== project.shorts) errors.push(`shorts: asked for ${project.shorts}, got ${S.length}`);
  S.forEach((s, k) => {
    const where = `short ${k + 1}`;
    if (!Array.isArray(s.keep) || !s.keep.length) { errors.push(`${where}: keep is empty`); return; }
    if (!s.keep.every((r, j) => rangeCheck(r, words, `${where} keep ${j + 1}`, errors))) return;
    const c = cut(s.keep);
    const t = text(s.keep);
    if (c.duration < smin || c.duration > smax) (c.duration < smin - 3 || c.duration > ceiling ? errors : soft).push(`${where}: ${c.duration.toFixed(1)} s after the tight cut; it must be ${smin} to ${smax} s (add or drop a sentence)`);
    if (banned(t)) errors.push(`${where}: talks about a topic the brand never keeps; pick another moment`);
    const sc = s.score || {};
    for (const key of ['c', 'u', 'e']) if (!(Number(sc[key]) >= gate[key])) errors.push(`${where}: score ${key} is ${sc[key]}; a short ships only at ${gate[key]} or more (pick or recut a moment that passes)`);
    if (!(Number(sc.conf) >= gate.conf)) errors.push(`${where}: confidence ${sc.conf}; a short ships only at ${gate.conf} or more`);
    for (const p of hookProblems(s.hook, t, project.look, st)) errors.push(`${where}: ${p}`);
    if (!String(s.landing || '').trim()) soft.push(`${where}: landing line missing`);
    const inKeep = (i) => s.keep.some((r) => i >= r.from && i <= r.to);
    (s.cards || []).forEach((cd, j) => cardCheck(cd, `${where} card ${j + 1}`, icons, inKeep, errors, st.dashRe));
    if ((s.cards || []).length < 2) soft.push(`${where}: give it 3 to 6 cards`);
    shorts.push({ hook: String(s.hook || '').trim(), beat: s.beat || '', landing: s.landing || '', keep: s.keep, windows: windowsOf(s.keep, words), cut: c, score: { c: +sc.c, u: +sc.u, e: +sc.e, conf: +sc.conf }, cards: s.cards || [] });
  });
  // two shorts must not be the same cut
  for (let a = 0; a < shorts.length; a++) for (let b = a + 1; b < shorts.length; b++) {
    if (JSON.stringify(shorts[a].keep) === JSON.stringify(shorts[b].keep)) errors.push(`short ${b + 1} is the same cut as short ${a + 1}`);
  }
  const spell = [];
  (Array.isArray(ans.spell) ? ans.spell : []).forEach((f, k) => {
    if (!Number.isInteger(f.from) || !Number.isInteger(f.to) || f.to < f.from || f.to - f.from > 5 || f.to >= words.length || !String(f.text || '').trim()) soft.push(`spell ${k + 1}: needs from, to (6 words at most) and text`);
    else spell.push({ from: f.from, to: f.to, text: String(f.text).trim() });
  });
  return { errors, soft, long, shorts, spell };
}

/** Caption spelling fixes: transcript words from..to show as one word with the given text (pure). */
export function applySpell(clipWords, spell = []) {
  const out = [];
  for (let k = 0; k < clipWords.length; k++) {
    const w = clipWords[k];
    const f = spell.find((s) => w.gi === s.from);
    if (!f) { out.push(w); continue; }
    let end = w.end, j = k;
    while (clipWords[j + 1] && clipWords[j + 1].gi > w.gi && clipWords[j + 1].gi <= f.to && !clipWords[j + 1].br) { j++; end = clipWords[j].end; }
    const trail = /[.,?!]$/.test(clipWords[j].word) ? clipWords[j].word.slice(-1) : '';
    out.push({ ...w, word: f.text + trail, end });
    k = j;
  }
  return out;
}
