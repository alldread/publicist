#!/usr/bin/env node
/**
 * corpus.mjs: the training data for the writing model, built from the person's OWN words only.
 *
 * Steps (all take --client <slug>; data lives in ~/.cache/social-machine/<slug>/voice/):
 *   collect                 gather every long stretch where the person holds the floor and cut it into passages
 *                           of 120 to 400 words. Sources, all optional:
 *                             1. files you drop in the brand folder's voice corpus folder (paths.voice_corpus,
 *                                default voice-corpus/): .txt or .md of their talks, posts, emails, transcripts
 *                             2. the podcast catalog's speaker labelled transcripts: only the blocks whose speaker
 *                                is voice.speaker_label (default: the brand's name)
 *                             3. the footage library: transcript segments the voice print says are theirs
 *                             4. audio you ran through `audio` or `tracks` below
 *                           Writes passages.jsonl (train and holdout split by whole recording) and stats.json.
 *   audio <file...>         mixed audio (everyone on one track): keep only the person's voice with their voice print
 *                           (speaker.py enroll first), then transcribe what is left. Writes whisper/<id>.json.
 *   tracks --mine <f> [--others a,b]   separate mic tracks: keep the stretches where their mic is clearly the loud one.
 *   pairs [--limit N] [--provider openai|claude] [--cap 15] [--dry-run]
 *                           back translation: for every passage, a plain outline ("skeleton") and a tidy scriptwriter
 *                           draft of the SAME content. The model learns draft -> their real words. OpenAI gpt-4.1-mini
 *                           costs about $1.50 per 2,000 passages; without OPENAI_API_KEY Claude does it (slower).
 *   dataset [--weights footage=1,podcast=0.5,stage=3] [--template chatml-nothink]
 *                           the fine tuning set: train.jsonl, eval.jsonl, ppl-input.jsonl (held out, for perplexity).
 *   stats                   how many words and hours of their speech you have, and whether it is enough.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cacheDir, getKey, loadProject, projectGet, pythonBin, wantsHelp } from '../../lib/env.mjs';
import { houseRules, houseOptions, userPrompt, trainingText, chatPrompt, template } from './lib.mjs';
import { claudeText, settings } from './model.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const MIN_TURN_S = 45;
export const MIN_TURN_WORDS = 120;
const md5 = (t) => crypto.createHash('md5').update(String(t)).digest('hex');
export const wc = (t) => String(t).split(/\s+/).filter(Boolean).length;

// ---------------------------------------------------------------- cleaning (pure)
const AD = /grab your seat|brought to you by|today'?s sponsor|this episode is sponsored|leave us a review|rate and review|subscribe to the (?:show|podcast|channel)|thanks for listening|see you next (?:week|time)|for another episode of|link in the description/i;
const HALLUC = /thank(?:s| you) for watching|subtitles by|please subscribe/i;

/** Spoken restarts ("we we", "the the") and ums read badly on a teleprompter; comma repeats ("no, no, no") are emphasis and stay. */
export function destutter(t) {
  t = t.replace(/\b((?:[A-Za-z']+\s+){0,2}[A-Za-z']+)(?:\s+\1\b)+/gi, (m, g) => (g.toLowerCase() === 'had' ? m : g));
  t = t.replace(/(^|[.!?]\s+)(?:um+|uh+|erm)[,.]?\s+(\w)/gi, (_, a, b) => a + b.toUpperCase());
  t = t.replace(/,?\s+(?:um+|uh+|erm)\b,?/gi, '');
  return t;
}

/** fixes: [[pattern, replacement]] from voice.corpus.fixes (names a transcriber keeps misspelling). */
export function cleanText(t, fixes = []) {
  t = String(t).replace(/⁓/g, ' ').replace(/\s*[—–]\s*/g, ', ');
  t = destutter(t);
  for (const [a, b] of fixes) t = t.replace(new RegExp(a, 'g'), b);
  t = t.replace(/\[(?:music|laughter|inaudible|crosstalk)[^\]]*\]/gi, ' ');
  return t.replace(/\s+/g, ' ').trim();
}

export const sentences = (t) => String(t).split(/(?<=[.!?])\s+(?=[A-Z0-9"'$])/).map((s) => s.trim()).filter(Boolean);
const trigrams = (t) => { const w = String(t).toLowerCase().match(/[a-z']+/g) || []; const s = new Set(); for (let i = 0; i + 2 < w.length; i++) s.add(`${w[i]} ${w[i + 1]} ${w[i + 2]}`); return s; };

/**
 * A speaker labelled transcript ("Name (m:ss.ms)" lines, then that speaker's text) -> the person's turns.
 * A block that repeats a neighbouring speaker's words is mic bleed and dropped; a short backchannel ("Yeah") from
 * someone else does not end the person's turn.
 */
export function labelledTurns(raw, isPerson, fixes = []) {
  const head = /^(.{2,60}?) \((\d+):(\d+)(?:\.(\d+))?\)\s*$/;
  const blocks = [];
  let cur = null;
  for (const line of String(raw).split('\n')) {
    const m = line.replace(/\r$/, '').match(head);
    if (m) { cur = { spk: m[1], t: +m[2] * 60 + +m[3] + (m[4] ? +`0.${m[4]}` : 0), text: '' }; blocks.push(cur); }
    else if (cur) cur.text += ' ' + line.trim();
  }
  for (const b of blocks) { b.text = cleanText(b.text, fixes); b.me = isPerson(b.spk); }
  blocks.forEach((b, i) => {
    if (!b.me) return;
    const tg = trigrams(b.text); if (!tg.size) return;
    for (let j = Math.max(0, i - 3); j < Math.min(blocks.length, i + 4); j++) {
      const o = blocks[j]; if (o.me || !o.text) continue;
      const ot = trigrams(o.text); let n = 0; for (const x of tg) if (ot.has(x)) n++;
      if (n / tg.size > 0.3) b.bleed = true;
    }
  });
  const turns = [];
  let t = null;
  for (const b of blocks) {
    if (b.me && !b.bleed) { if (!t) t = { start: b.t, parts: [] }; t.parts.push(b.text); continue; }
    if (!b.me && wc(b.text) <= 4 && t) continue;
    if (t) { t.end = b.t; turns.push(t); t = null; }
  }
  if (t) { t.end = t.start + wc(t.parts.join(' ')) / 2.9; turns.push(t); }
  return turns.map((x) => ({ text: x.parts.join(' '), dur: x.end - x.start }));
}

/**
 * Transcript segments + voice print windows (speaker.py score) -> the person's turns. A segment is theirs when the
 * windows over it average 0.45 or more and few of them say "other"; someone else holding the floor 3 s ends a turn.
 */
export function voiceCheckedTurns(segments, windows, fixes = [], minSim = 0.45) {
  const turns = [];
  let cur = null, lastEnd = null, otherRun = 0;
  for (const s of segments) {
    const ov = windows.filter((w) => w.end > s.start && w.start < s.end);
    const sim = ov.length ? ov.reduce((n, w) => n + w.sim, 0) / ov.length : 0;
    const mine = ov.length > 0 && sim >= minSim && ov.filter((w) => w.label === 'other').length <= ov.length / 3;
    if (!mine) { otherRun += s.end - s.start; if (cur && otherRun >= 3) { turns.push(cur); cur = null; } continue; }
    otherRun = 0;
    if (cur && lastEnd != null && s.start - lastEnd > 6) { turns.push(cur); cur = null; }
    if (!cur) cur = { text: [], start: s.start, dur: 0 };
    cur.text.push(cleanText(s.text, fixes)); cur.dur = s.end - cur.start; lastEnd = s.end;
  }
  if (cur) turns.push(cur);
  return turns.map((x) => ({ text: x.text.join(' '), dur: x.dur }));
}

/** A gated transcript (audio / tracks below): pieces under 3.5 s apart in the original audio are one turn. */
export function gatedTurns(d, fixes = []) {
  const byChunk = new Map(), all = [];
  for (const ch of d.map || []) for (const p of ch.pieces) { if (!byChunk.has(ch.file)) byChunk.set(ch.file, []); byChunk.get(ch.file).push(p); all.push(p); }
  all.sort((a, b) => a.s - b.s);
  let g = 0, prev = null;
  for (const p of all) { if (prev && p.s - prev.e > 3.5) g++; p.grp = g; prev = p; }
  const span = new Map(), text = new Map();
  for (const p of all) { const s = span.get(p.grp) || [1e9, 0]; span.set(p.grp, [Math.min(s[0], p.s), Math.max(s[1], p.e)]); }
  for (const s of d.segments || []) {
    if (s.no_speech > 0.6 || HALLUC.test(s.text)) continue;
    const mid = (s.start + s.end) / 2, ps = byChunk.get(s.chunk) || [];
    let best = ps.find((p) => p.cs - 0.4 <= mid && mid <= p.ce + 0.4);
    if (!best && ps.length) best = ps.reduce((a, p) => (Math.min(Math.abs(p.cs - mid), Math.abs(p.ce - mid)) < Math.min(Math.abs(a.cs - mid), Math.abs(a.ce - mid)) ? p : a));
    if (!best) continue;
    if (!text.has(best.grp)) text.set(best.grp, []);
    text.get(best.grp).push(cleanText(s.text, fixes));
  }
  return [...text.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => ({ text: v.join(' '), dur: span.get(k)[1] - span.get(k)[0] }));
}

/** A long turn -> passages of `lo` to `hi` words, cut at sentence ends near `target`. */
export function cutPassages(text, lo = 120, hi = 400, target = 260) {
  const out = [];
  let cur = [];
  for (const s of sentences(text)) {
    cur.push(s);
    if (wc(cur.join(' ')) >= target) { out.push(cur.join(' ')); cur = []; }
  }
  if (cur.length) {
    const rest = cur.join(' ');
    if (out.length && wc(rest) < lo) { const merged = `${out[out.length - 1]} ${rest}`; if (wc(merged) <= hi + 60) out[out.length - 1] = merged; }
    else if (wc(rest) >= lo) out.push(rest);
  }
  return out.filter((o) => wc(o) >= lo && wc(o) <= hi + 60);
}

/**
 * docs: [{source, doc, date, title, turns:[{text, dur}]}] -> { rows, stats }. Only turns of 45 s and 120 words or more
 * (the person holding the floor) count. Near duplicates (the same talk filmed twice) are dropped. A few whole
 * recordings are held out (never trained on): they are the blind test and the perplexity check.
 */
export function buildPassages(docs, { holdout = null, holdoutShare = 0.05, minTurnS = MIN_TURN_S, minTurnWords = MIN_TURN_WORDS } = {}) {
  const long = (t) => t.dur >= minTurnS && wc(t.text) >= minTurnWords;
  let hold = new Set(holdout || []);
  if (!holdout) {
    const eligible = docs.filter((d) => d.turns.filter(long).length >= 2).sort((a, b) => md5(a.doc).localeCompare(md5(b.doc)));
    const n = eligible.length >= 3 ? Math.max(1, Math.round(eligible.length * holdoutShare)) : 0;
    hold = new Set(eligible.slice(0, n).map((d) => d.doc));
  }
  const seen = [];
  const rows = [];
  const stats = {};
  let dups = 0;
  for (const d of docs) {
    const st = stats[d.source] || (stats[d.source] = { docs: 0, turn_s_all: 0, mono_s: 0, passages: 0, words: 0 });
    st.docs++;
    const split = hold.has(d.doc) ? 'holdout' : 'train';
    d.turns.forEach((t, ti) => {
      st.turn_s_all += Math.max(0, t.dur);
      if (!long(t)) return;
      st.mono_s += t.dur;
      cutPassages(t.text).forEach((p, k) => {
        if (AD.test(p)) return;
        const sh = trigrams(p);
        if (seen.some((o) => { let n = 0; for (const x of sh) if (o.has(x)) n++; return n / Math.max(1, Math.min(sh.size, o.size)) > 0.6; })) { dups++; return; }
        seen.push(sh);
        rows.push({ pid: md5(`${d.doc}|${ti}|${k}`).slice(0, 12), source: d.source, doc: d.doc, date: d.date || '', title: d.title || '', split, words: wc(p), turn_s: Math.round(t.dur * 10) / 10, text: p });
        st.passages++; st.words += wc(p);
      });
    });
  }
  const summary = Object.fromEntries(Object.entries(stats).map(([k, v]) => [k, { ...v, turn_h_all: +(v.turn_s_all / 3600).toFixed(1), mono_h: +(v.mono_s / 3600).toFixed(1), passage_h_est: +(v.words / 175 / 60).toFixed(1) }]));
  summary._holdout_docs = [...hold];
  summary._dups_dropped = dups;
  summary._split = { train: rows.filter((r) => r.split === 'train').length, holdout: rows.filter((r) => r.split === 'holdout').length };
  return { rows, stats: summary };
}

// ---------------------------------------------------------------- the dataset (pure)
function rngFrom(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const STOP = new Set('the a an and or but so to of in on at for with is was it that this i you we they he she be are were as by'.split(' '));
const normW = (s) => String(s).split(/\s+/).map((w) => w.toLowerCase().replace(/[^a-z0-9$%']/g, ''));

/** 1 to 4 short phrases found in both the draft and the real words: teaches the model to keep the words a graphic lands on. */
export function keepPhrases(draft, target, rng = Math.random) {
  const dw = String(draft).split(/\s+/);
  const tn = ` ${normW(target).join(' ')} `;
  const cands = [];
  for (const n of [2, 3, 4]) for (let i = 0; i + n <= dw.length; i++) {
    const words = dw.slice(i, i + n), nw = normW(words.join(' '));
    if (!nw.every(Boolean) || nw.every((w) => STOP.has(w))) continue;
    if (tn.includes(` ${nw.join(' ')} `)) { const ph = words.join(' ').replace(/^[^\w$]+|[^\w%]+$/g, ''); if (ph.length > 3) cands.push(ph); }
  }
  const uniq = [...new Set(cands)];
  for (let i = uniq.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [uniq[i], uniq[j]] = [uniq[j], uniq[i]]; }
  const want = 1 + Math.floor(rng() * 4), out = [];
  for (const c of uniq) {
    if (out.some((o) => o.toLowerCase().includes(c.toLowerCase()) || c.toLowerCase().includes(o.toLowerCase()))) continue;
    out.push(c);
    if (out.length >= want) break;
  }
  return out;
}

/**
 * rows (passages) + pairs ({pid -> {skeleton, draft, text_md5}}) -> { train, eval, ppl, stats }.
 * Every training passage becomes a DRAFT example (draft -> real words; half of them with "Keep these exact phrases"),
 * solo material and 40% of the rest also a SKELETON example (outline -> real words). weights: {source: n} repeats a
 * source (n may be fractional: 0.5 keeps about half). The text format is exactly the serving format (lib.mjs).
 */
export function buildDataset(rows, pairs, { persona, templateName = 'chatml-nothink', weights = {}, solo = ['footage', 'stage', 'corpus'], house = {}, seed = 11 } = {}) {
  const rng = rngFrom(seed);
  const train = [], evalSet = [], ppl = [];
  const stats = { draft: 0, draft_keep: 0, skeleton: 0, no_pair: 0, stale_pair: 0 };
  for (const r of rows) {
    const pr = pairs[r.pid];
    if (!pr) { if (r.split === 'train') stats.no_pair++; continue; }
    if (pr.text_md5 !== md5(r.text)) { stats.stale_pair++; continue; }
    const target = houseRules(r.text, house), draft = houseRules(pr.draft, house), skel = houseRules(pr.skeleton, house);
    if (r.split === 'holdout') {
      const full = chatPrompt(userPrompt({ text: skel, mode: 'skeleton' }), { persona, templateName });
      ppl.push({ pid: r.pid, prompt: full, target });
      continue;
    }
    const w = weights[r.source] ?? 1;
    const reps = Math.floor(w) + (rng() < w - Math.floor(w) ? 1 : 0);
    if (reps === 0) continue;
    const bucket = rng() < 0.03 ? evalSet : train;
    for (let i = 0; i < reps - 1; i++) {
      const m = rng() < 0.5 ? 'skeleton' : 'draft';
      train.push({ text: trainingText(userPrompt({ text: m === 'skeleton' ? skel : draft, mode: m }), target, { persona, templateName }) });
    }
    const keep = rng() < 0.5 ? keepPhrases(draft, target, rng) : [];
    bucket.push({ text: trainingText(userPrompt({ text: draft, mode: 'draft', keep }), target, { persona, templateName }) });
    stats.draft++; if (keep.length) stats.draft_keep++;
    if (solo.includes(r.source) || rng() < 0.4) { bucket.push({ text: trainingText(userPrompt({ text: skel, mode: 'skeleton' }), target, { persona, templateName }) }); stats.skeleton++; }
    stats[`src_${r.source}`] = (stats[`src_${r.source}`] || 0) + 1;
  }
  for (let i = train.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [train[i], train[j]] = [train[j], train[i]]; }
  stats.train_examples = train.length; stats.eval_examples = evalSet.length; stats.ppl_items = ppl.length;
  stats.approx_tokens = Math.round(train.reduce((n, e) => n + e.text.length, 0) / 3.9);
  return { train, eval: evalSet, ppl, stats };
}

// ---------------------------------------------------------------- back translation prompt
const DRAFT_STYLE = `Here's the thing. A discount looks like a small thing when the lot is full. It is not a small thing.
When we cut the price of our hanging baskets in May, we sold out by Friday. But we trained every customer to wait for the sale.

One owner laid it out for me. Three locations, and they'd matched the big box price on every flat of annuals, so they lost money on every one.
So I asked. What does a flat cost you? About eleven dollars. What do you sell it for? Twelve.

The fix is the bundle. Pair the flat with the soil and the fertilizer, and price the bundle, not the flat.
To me, the margin is worth more than the headline price, as long as the customer sees the value.`;

export function pairsPrompt(persona, oneLine) {
  return `You prepare training data for a model that turns script drafts into one specific speaker's natural spoken voice.
You get a PASSAGE: a verbatim transcript of the speaker (${persona}${oneLine ? `: ${oneLine}` : ''}) talking.
Return JSON with two string fields:

"skeleton": ONE string holding the passage's content as 3 to 10 terse bullet lines, each starting with "- ", separated by newlines. Keep EVERY fact, number, amount, percentage, name, company, place, date, example and story beat, in the same order. Copy numbers, money and percentages character for character exactly as they are written in the passage: never add a $ sign, a % sign or digits that are not there. No style at all: no filler, no rhetorical questions, no catchphrases, no jokes, telegraphic notes only. First person facts stay first person in note form ("- my first shop: ...").

"draft": the same content rewritten the way a professional scriptwriter drafts a YouTube teleprompter script for this speaker: first person as the speaker, spoken but tidy, short clean sentences, talks to the viewer as "you", teaches the one idea of the passage, no filler words, no stutters, no repetition, no em dashes, no headings, one or two paragraphs. Same facts and story beats in the same order, nothing added, nothing invented, numbers copied character for character as written in the passage. Roughly 60 to 90 percent of the passage's length.
Here is an excerpt of the house draft style to match (style only, not content):
<<<
${DRAFT_STYLE}
>>>
Return only the JSON object.`;
}

async function pairOpenAI(system, passage, key) {
  for (let i = 0; i < 5; i++) {
    let res;
    try {
      res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gpt-4.1-mini', temperature: 0.4, max_tokens: 1400, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: `PASSAGE:\n${passage}` }] }),
        signal: AbortSignal.timeout(90000),
      });
    } catch { await new Promise((r) => setTimeout(r, 4000 * (i + 1))); continue; }
    if (res.status === 429 || res.status >= 500) { await new Promise((r) => setTimeout(r, 4000 * (i + 1))); continue; }
    if (!res.ok) throw new Error(`openai ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j = await res.json();
    return { out: JSON.parse(j.choices[0].message.content), usage: j.usage };
  }
  throw new Error('openai gave up after 5 tries');
}
async function pairClaude(system, passage, model) {
  const out = await claudeText(`${system}\n\nPASSAGE:\n${passage}`, { model, timeoutMs: 240000 });
  const m = out.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('no JSON in the answer');
  return { out: JSON.parse(m[0]), usage: null };
}

// ---------------------------------------------------------------- IO
export function dirs(project) {
  const root = path.join(cacheDir(project.slug), 'voice');
  return { root, passages: path.join(root, 'passages.jsonl'), stats: path.join(root, 'stats.json'), whisper: path.join(root, 'whisper'), pairs: path.join(root, 'pairs'), raw: path.join(root, 'pairs', 'raw'), data: path.join(root, 'data'), print: path.join(root, 'voiceprint.json') };
}
const readJSON = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const readJSONL = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)) : []);
const writeJSONL = (f, rows) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : '')); };

/** Every source the brand has, as docs of turns. */
export function collectDocs(project, { log = () => {} } = {}) {
  const D = dirs(project);
  const fixes = (projectGet(project, 'voice.corpus.fixes', []) || []).map((x) => (Array.isArray(x) ? x : [x.from, x.to]));
  const label = String(projectGet(project, 'voice.speaker_label', projectGet(project, 'name', ''))).toLowerCase();
  const labelWords = label.split(/\s+/).filter((w) => w.length > 2);
  const isPerson = (spk) => labelWords.length > 0 && labelWords.every((w) => String(spk).toLowerCase().includes(w));
  const docs = [];
  // 1. dropped in files
  const drop = project.path('voice_corpus', 'voice-corpus');
  if (fs.existsSync(drop)) for (const f of fs.readdirSync(drop).filter((x) => /\.(txt|md)$/i.test(x)).sort()) {
    const body = fs.readFileSync(path.join(drop, f), 'utf8').replace(/^---[\s\S]*?\n---\n/, '');
    // a dropped in file is their words throughout: each run of paragraphs up to ~600 words is one long turn
    const turns = [];
    let cur = [];
    for (const p of body.split(/\n\s*\n/).map((x) => cleanText(x.replace(/^#+\s.*$/gm, ''), fixes)).filter(Boolean)) {
      cur.push(p);
      if (wc(cur.join(' ')) >= 600) { turns.push(cur.join(' ')); cur = []; }
    }
    if (cur.length) turns.push(cur.join(' '));
    docs.push({ source: 'corpus', doc: `file:${f}`, date: '', title: f, turns: turns.map((t) => ({ text: t, dur: wc(t) / 2.9 })) });
  }
  // 2. the podcast catalog (speaker labelled transcripts)
  const pod = readJSON(path.join(cacheDir(project.slug), 'podcast', 'manifest.json'));
  if (pod && labelWords.length) for (const e of pod.episodes || []) {
    if (!e.txt || !fs.existsSync(e.txt)) continue;
    const turns = labelledTurns(fs.readFileSync(e.txt, 'utf8'), isPerson, fixes);
    if (turns.length) docs.push({ source: 'podcast', doc: e.recording_id, date: e.date, title: e.title, turns });
  }
  // 3. the footage library (voice checked segments)
  const fdir = path.join(cacheDir(project.slug), 'footage', 'transcripts');
  if (fs.existsSync(fdir)) for (const f of fs.readdirSync(fdir).filter((x) => x.endsWith('.speaker.json'))) {
    const id = f.replace(/\.speaker\.json$/, '');
    const segs = readJSON(path.join(fdir, `${id}.json`)), sp = readJSON(path.join(fdir, f));
    if (!segs?.segments || !sp?.windows) continue;
    const turns = voiceCheckedTurns(segs.segments, sp.windows, fixes);
    if (turns.length) docs.push({ source: 'footage', doc: id, date: '', title: id, turns });
  }
  // 4. gated audio
  if (fs.existsSync(D.whisper)) for (const f of fs.readdirSync(D.whisper).filter((x) => x.endsWith('.json'))) {
    const d = readJSON(path.join(D.whisper, f));
    if (d) docs.push({ source: d.source || 'audio', doc: d.id || f, date: d.date || '', title: d.name || f, turns: gatedTurns(d, fixes) });
  }
  log(`sources: ${Object.entries(docs.reduce((a, d) => ((a[d.source] = (a[d.source] || 0) + 1), a), {})).map(([k, v]) => `${k} ${v}`).join(', ') || 'none found'}`);
  return docs;
}

/** Plain English: is this enough to train on? (The original model trained well on about 38 hours, ~575,000 words.) */
export function enoughVerdict(trainWords) {
  if (trainWords >= 300000) return `${trainWords.toLocaleString()} words of their speech: plenty. Train.`;
  if (trainWords >= 100000) return `${trainWords.toLocaleString()} words: enough for a good model. More (300,000+) makes it sound more like them.`;
  if (trainWords >= 40000) return `${trainWords.toLocaleString()} words: enough to try, expect it to sound like them some of the time. Aim for 100,000+.`;
  return `${trainWords.toLocaleString()} words: too little to train well. Use the Claude writer with voice.md and the checker until you have 40,000+ (about 4 hours of them talking).`;
}

// ---------------------------------------------------------------- CLI
async function main() {
  const argv = process.argv.slice(2);
  const val = (n, d) => { const a = argv.find((x) => x.startsWith(`--${n}=`)); if (a) return a.slice(n.length + 3); const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
  const has = (n) => argv.includes(`--${n}`);
  const cmd = argv[0];
  if (wantsHelp() || !cmd) { console.log('usage: corpus.mjs <collect|audio <file...>|tracks --mine f [--others a,b]|pairs [--limit N] [--provider openai|claude] [--cap 15] [--dry-run]|dataset [--weights a=1,b=0.5]|stats> --client <slug>'); process.exit(wantsHelp() ? 0 : 1); }
  const project = await loadProject();
  const D = dirs(project);
  const log = (m) => console.error(`[corpus] ${m}`);
  fs.mkdirSync(D.root, { recursive: true });

  if (cmd === 'collect') {
    const docs = collectDocs(project, { log });
    const holdout = val('holdout') ? val('holdout').split(',') : null;
    const { rows, stats } = buildPassages(docs, { holdout });
    writeJSONL(D.passages, rows);
    fs.writeFileSync(D.stats, JSON.stringify(stats, null, 1));
    const trainWords = rows.filter((r) => r.split === 'train').reduce((n, r) => n + r.words, 0);
    console.log(`${rows.length} passages (${stats._split.train} train, ${stats._split.holdout} held out), ${stats._dups_dropped} near duplicates dropped -> ${D.passages}`);
    console.log(enoughVerdict(trainWords));
    return;
  }
  if (cmd === 'stats') {
    const rows = readJSONL(D.passages);
    const trainWords = rows.filter((r) => r.split === 'train').reduce((n, r) => n + r.words, 0);
    const pairs = fs.existsSync(D.raw) ? fs.readdirSync(D.raw).length : 0;
    console.log(`passages ${rows.length} (${rows.filter((r) => r.split === 'holdout').length} held out) · about ${(trainWords / 175 / 60).toFixed(1)} hours of them talking · pairs made ${pairs}`);
    console.log(enoughVerdict(trainWords));
    return;
  }
  if (cmd === 'audio' || cmd === 'tracks') {
    const { transcribeFile } = await import('../library/transcribe.mjs');
    const py = pythonBin();
    const files = cmd === 'audio' ? argv.slice(1).filter((a) => !a.startsWith('--') && fs.existsSync(a)) : [val('mine')].filter(Boolean);
    if (!files.length) throw new Error(cmd === 'audio' ? 'name one or more audio or video files' : 'name their own mic track with --mine <file>');
    if (cmd === 'audio' && !fs.existsSync(D.print)) throw new Error(`no voice print yet. Make one from a few clean clips of them alone: ${py} "${path.join(HERE, 'speaker.py')}" enroll --wav a.wav --wav b.wav --out "${D.print}"`);
    fs.mkdirSync(D.whisper, { recursive: true });
    for (const file of files) {
      const id = `${cmd}-${md5(path.resolve(file)).slice(0, 10)}`;
      const outFile = path.join(D.whisper, `${id}.json`);
      if (fs.existsSync(outFile)) { log(`${path.basename(file)}: already done`); continue; }
      const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-gate-'));
      try {
        const args = cmd === 'audio' ? [path.join(HERE, 'spkgate.py'), work, file, D.print] : [path.join(HERE, 'gate.py'), work, file, ...(val('others') ? val('others').split(',') : [])];
        const g = spawnSync(py, args, { encoding: 'utf8', maxBuffer: 1e8 });
        if (g.status !== 0) throw new Error(`the voice gate stopped: ${(g.stderr || '').trim().split('\n').slice(-2).join(' ')}`);
        const map = JSON.parse(fs.readFileSync(path.join(work, 'map.json'), 'utf8'));
        const result = { id, source: cmd === 'audio' ? 'audio' : 'tracks', name: path.basename(file), gate: map.stats, segments: [], map: map.chunks.map((c) => ({ file: c.file, pieces: c.pieces })) };
        for (const ch of map.chunks) {
          if (ch.dur < 2) continue;
          const segs = await transcribeFile(path.join(work, ch.file), { engine: val('engine', getKey('LIBRARY_TRANSCRIBE_ENGINE', 'openai')), prompt: projectGet(project, 'library.vocabulary', '') });
          for (const s of segs) result.segments.push({ chunk: ch.file, ...s });
        }
        fs.writeFileSync(outFile, JSON.stringify(result));
        log(`${path.basename(file)}: kept ${Math.round((map.stats.self_s || 0) / 60)} min of their voice -> ${outFile}`);
      } finally { fs.rmSync(work, { recursive: true, force: true }); }
    }
    return;
  }
  if (cmd === 'pairs') {
    const rows = readJSONL(D.passages);
    if (!rows.length) throw new Error('no passages yet: run collect first');
    fs.mkdirSync(D.raw, { recursive: true });
    const todo = rows.filter((r) => { const p = readJSON(path.join(D.raw, `${r.pid}.json`)); return !p || p.text_md5 !== md5(r.text); }).slice(0, Number(val('limit', 1e9)));
    const key = getKey('OPENAI_API_KEY');
    const provider = val('provider', key ? 'openai' : 'claude');
    const words = todo.reduce((n, r) => n + r.words, 0);
    const estUsd = provider === 'openai' ? (todo.length * 900 * 0.4 + todo.length * 700 * 1.6) / 1e6 : 0;
    console.log(`${rows.length} passages, ${todo.length} to do (${words.toLocaleString()} words) with ${provider}${provider === 'openai' ? `, about $${estUsd.toFixed(2)}` : ' (uses your Claude plan, about 30 s each)'}`);
    if (has('dry-run') || !todo.length) return;
    if (provider === 'openai' && !key) throw new Error('OPENAI_API_KEY is not set (or pass --provider claude)');
    const cfg = settings(project);
    const system = pairsPrompt(cfg.persona, projectGet(project, 'one_line', ''));
    const spendF = path.join(D.pairs, 'spend.json');
    const spend = readJSON(spendF, { in: 0, out: 0, usd: 0, calls: 0 });
    const cap = Number(val('cap', 15));
    let idx = 0, fails = 0;
    const worker = async () => {
      while (idx < todo.length) {
        const r = todo[idx++];
        try {
          const { out, usage } = provider === 'openai' ? await pairOpenAI(system, r.text, key) : await pairClaude(system, r.text, cfg.claudeModel);
          if (!out.skeleton || !out.draft) throw new Error('missing field');
          const skeleton = Array.isArray(out.skeleton) ? out.skeleton.map((x) => (String(x).startsWith('- ') ? x : `- ${x}`)).join('\n') : String(out.skeleton);
          fs.writeFileSync(path.join(D.raw, `${r.pid}.json`), JSON.stringify({ pid: r.pid, text_md5: md5(r.text), skeleton, draft: Array.isArray(out.draft) ? out.draft.join('\n\n') : String(out.draft) }));
          if (usage) { spend.in += usage.prompt_tokens; spend.out += usage.completion_tokens; spend.usd = spend.in * 0.4 / 1e6 + spend.out * 1.6 / 1e6; }
          spend.calls++;
          if (spend.calls % 50 === 0) { fs.writeFileSync(spendF, JSON.stringify(spend)); log(`${spend.calls} done, $${spend.usd.toFixed(2)}`); }
          if (spend.usd > cap) { log(`spend cap $${cap} reached, stopping (raise it with --cap)`); idx = todo.length; }
        } catch (e) { fails++; log(`passage ${r.pid}: ${e.message}`); }
      }
    };
    await Promise.all(Array.from({ length: Number(val('concurrency', provider === 'openai' ? 8 : 2)) }, worker));
    fs.writeFileSync(spendF, JSON.stringify(spend));
    console.log(`done: ${spend.calls} pairs in all, ${fails} failed, spend so far $${spend.usd.toFixed(2)}`);
    return;
  }
  if (cmd === 'dataset') {
    const rows = readJSONL(D.passages);
    const pairs = {};
    if (fs.existsSync(D.raw)) for (const f of fs.readdirSync(D.raw)) { const p = readJSON(path.join(D.raw, f)); if (p?.pid) pairs[p.pid] = p; }
    const weights = Object.fromEntries((val('weights', '') || '').split(',').filter(Boolean).map((x) => { const [k, v] = x.split('='); return [k, Number(v)]; }));
    const cfg = settings(project);
    const templateName = val('template', cfg.templateName);
    template(templateName);
    const ds = buildDataset(rows, pairs, { persona: cfg.persona, templateName, weights, house: houseOptions(project) });
    writeJSONL(path.join(D.data, 'train.jsonl'), ds.train);
    writeJSONL(path.join(D.data, 'eval.jsonl'), ds.eval);
    writeJSONL(path.join(D.data, 'ppl-input.jsonl'), ds.ppl);
    fs.writeFileSync(path.join(D.data, 'dataset-stats.json'), JSON.stringify({ ...ds.stats, template: templateName, persona: cfg.persona }, null, 1));
    console.log(JSON.stringify(ds.stats, null, 1));
    console.log(`-> ${D.data}. Next: train.mjs push, then train.mjs start (docs/voice.md)`);
    return;
  }
  throw new Error(`unknown command "${cmd}"`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main().catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
