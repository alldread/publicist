import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { getKey, projectGet } from '../../lib/env.mjs';

const SMALL = Object.assign(Object.create(null), {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
});
const TENS = Object.assign(Object.create(null), { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 });
const SCALE = Object.assign(Object.create(null), { hundred: 100, thousand: 1e3, grand: 1e3, million: 1e6, mil: 1e6, billion: 1e9, trillion: 1e12 });
const SUFFIX = Object.assign(Object.create(null), { k: 1e3, m: 1e6, mm: 1e6, b: 1e9, bn: 1e9 });

function tokenize(text) {
  const re = /\$?\d[\d,]*(?:\.\d+)?(?:[kKmMbB][mMnN]?)?\b(?:\+)?%?|[A-Za-z]+(?:['’][A-Za-z]+)?|\$|%|\S/g;
  const out = [];
  let m;
  while ((m = re.exec(text))) out.push({ t: m[0], s: m.index, e: m.index + m[0].length });
  return out;
}

const isWordNum = (w) => w in SMALL || w in TENS || w in SCALE;

export function extractNumbers(text) {
  const toks = tokenize(text);
  const out = [];
  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i];
    const lw = tk.t.toLowerCase();
    let value = null, j = i, digits = false, money = false, pct = false;
    if (/^\$?\d/.test(tk.t)) {
      digits = true;
      money = tk.t.startsWith('$') || (i > 0 && toks[i - 1].t === '$' && toks[i - 1].e === tk.s);
      let core = tk.t.replace(/^\$/, '').replace(/\+$/, '');
      if (core.endsWith('%')) { pct = true; core = core.slice(0, -1); }
      const mm = core.match(/^([\d,]*\d(?:\.\d+)?)([a-zA-Z]*)$/);
      if (!mm) continue;
      value = Number(mm[1].replace(/,/g, ''));
      const suf = mm[2].toLowerCase();
      if (suf && SUFFIX[suf]) value *= SUFFIX[suf];
      else if (suf === 'x') { } else if (suf) continue;
      while (j + 1 < toks.length && toks[j + 1].t.toLowerCase() in SCALE && toks[j + 1].t.toLowerCase() !== 'hundred') {
        const sw = toks[j + 1].t.toLowerCase();
        value *= SCALE[sw];
        if (sw === 'grand') money = true;
        j++;
      }
    } else if (isWordNum(lw) || (lw === 'a' && i + 1 < toks.length && toks[i + 1].t.toLowerCase() in SCALE)) {
      let total = 0, cur = 0, k = i, lastScale = 0, used = false;
      if (lw === 'a') { cur = 1; k = i + 1; }
      for (; k < toks.length; k++) {
        const w = toks[k].t.toLowerCase();
        if (w in SMALL) { cur += SMALL[w]; used = true; }
        else if (w in TENS) { cur += TENS[w]; used = true; }
        else if (w === 'hundred') { cur = (cur || 1) * 100; used = true; }
        else if (w in SCALE) { total += (cur || 1) * SCALE[w]; cur = 0; lastScale = SCALE[w]; used = true; if (w === 'grand') money = true; }
        else if (w === 'and' && toks[k + 1]?.t.toLowerCase() === 'a' && toks[k + 2]?.t.toLowerCase() === 'half' && used) {
          if (cur > 0) cur += 0.5; else if (lastScale) total += lastScale / 2;
          k += 2;
        } else if (w === 'and' && k + 1 < toks.length && isWordNum(toks[k + 1].t.toLowerCase()) && used) continue;
        else if (w === 'point' && k + 1 < toks.length && toks[k + 1].t.toLowerCase() in SMALL) {
          let dec = '', q = k + 1;
          while (q < toks.length && toks[q].t.toLowerCase() in SMALL && SMALL[toks[q].t.toLowerCase()] < 10) { dec += SMALL[toks[q].t.toLowerCase()]; q++; }
          cur = Number(`${cur}.${dec}`); k = q - 1; used = true;
        } else break;
      }
      if (!used) continue;
      j = k - 1;
      if (lastScale >= 1e6 && cur > 0 && cur < 10 && Number.isInteger(cur)) {
        const prevTok = toks[j - 1]?.t.toLowerCase();
        if (prevTok in SCALE) { total += cur * (lastScale / 10); cur = 0; }
      }
      value = total + cur;
    } else continue;
    const next = toks[j + 1]?.t.toLowerCase();
    if (next === 'percent' || next === '%' || next === 'percentage') { pct = true; j++; }
    else if (next === 'dollars' || next === 'dollar' || next === 'bucks') { money = true; j++; }
    else if (next === 'cents' || next === 'cent') { money = true; value = value / 100; j++; }
    const raw = text.slice(toks[i].s, toks[j].e);
    const kind = pct ? 'percent' : money ? 'money' : 'num';
    const significant = digits || value >= 11 || kind !== 'num' || value !== Math.round(value);
    out.push({ raw, s: toks[i].s, e: toks[j].e, value, kind, digits, significant });
    i = j;
  }
  return out;
}

const sameValue = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

const NOT_NAMES = new Set(['I', "I'm", "I've", "I'll", "I'd", 'OK', 'Okay', 'Mr', 'Mrs', 'Ms', 'Dr', 'TV', 'A', 'Oh', 'Yes', 'No']);

export function extractNames(text, { includeSentenceStart = false } = {}) {
  const out = [];
  const re = /(?<![A-Za-z0-9$])(?:[A-Za-z][A-Za-z'’.&-]*[A-Za-z]|[A-Z])(?![A-Za-z0-9])/g;
  let m;
  while ((m = re.exec(text))) {
    let w = m[0].replace(/['’]s$/, '').replace(/\.$/, '');
    if (!/^[A-Z]/.test(w) || NOT_NAMES.has(w)) continue;
    const acronym = /^[A-Z]{2,}s?$/.test(w) || /[a-z][A-Z]/.test(w);
    const before = text.slice(0, m.index).replace(/[\s"“”'‘’(\[]+$/, '');
    const sentenceStart = before === '' || /[.!?:;\n]$/.test(before) || /(^|\n)\s*([-*•]|\d+[.)])$/.test(before);
    if (sentenceStart && !acronym && !includeSentenceStart) continue;
    out.push(w);
  }
  return out;
}

const hasWord = (text, w, ci = false) => new RegExp(`(^|[^A-Za-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[^A-Za-z0-9])`, ci ? 'i' : '').test(text);

export function factLock(input, output) {
  const inN = extractNumbers(input), outN = extractNumbers(output);
  const missing = [], added = [];
  for (const n of inN) {
    if (!n.significant) continue;
    if (!outN.some((o) => sameValue(o.value, n.value))) missing.push(`number ${n.raw}`);
  }
  for (const o of outN) {
    if (!o.significant) continue;
    if (!inN.some((n) => sameValue(o.value, n.value))) added.push(`number ${o.raw}`);
  }
  for (const w of new Set(extractNames(input, { includeSentenceStart: false }))) {
    if (!hasWord(output, w)) missing.push(`name ${w}`);
  }
  for (const w of new Set(extractNames(output))) {
    if (!hasWord(input, w, true)) added.push(`name ${w}`);
  }
  return { ok: missing.length === 0 && added.length === 0, missing, added };
}

export function restoreNumberForms(input, output) {
  const inN = extractNumbers(input).filter((n) => n.significant || n.digits);
  const outN = extractNumbers(output);
  let res = '', last = 0;
  for (const o of outN) {
    if (inN.some((n) => n.raw === o.raw)) continue;
    const same = inN.filter((n) => sameValue(n.value, o.value));
    const match = same.find((n) => n.kind === o.kind) || same.find((n) => o.kind === 'num' || n.kind === 'num');
    if (!match || match.raw === o.raw) continue;
    if (!o.significant && !match.digits) continue;
    res += output.slice(last, o.s) + match.raw;
    last = o.e;
  }
  return res + output.slice(last);
}

export function houseRules(text, { stripDashes = true, unhyphenate = false } = {}) {
  let t = String(text);
  if (stripDashes) t = t.replace(/\s*[—–]\s*/g, ', ').replace(/\s+-{1,2}\s+/g, ', ');
  if (unhyphenate) t = t.replace(/([A-Za-z])-(?=[A-Za-z])/g, '$1 ');
  return t
    .replace(/,\s*,/g, ',')
    .replace(/,\s*([.!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function houseOptions(project) {
  const v = (project && project.data && project.data.voice) || {}, wm = v.writing_model || {};
  return { stripDashes: (v.no_dashes ?? wm.strip_dashes) !== false, unhyphenate: (v.no_hyphens ?? wm.unhyphenate) === true };
}

const SPOKEN_START = /^##\s+(HOOK|INTRO|SECTION\b|CLOSE|OUTRO)/i;
const SPOKEN_END = /^##\s+(SKELETON|DESCRIPTION|Editor Notes|Status|Platform|Format)/i;

export function isPassthroughLine(line) {
  const t = line.trim();
  return t === '' || /^\[.*\]$/.test(t) || /^\[(EDITOR|HOST|TALENT|NOTE|B-?ROLL|VO|SFX|CUE|GFX)\b/i.test(t) || /^\[[A-Z][A-Z0-9 _-]{1,30}:/.test(t) || /^#/.test(t) || /^(-{3,}|\*{3,}|_{3,})$/.test(t)
    || /^>/.test(t) || /^([-*+]|\d+[.)])\s/.test(t) || /^\|/.test(t) || /^```/.test(t) || /^<!--/.test(t) || /^\*\*[^*]+:\*\*\s*$/.test(t);
}

export function parseScript(md) {
  const lines = md.split('\n');
  const blocks = [];
  const hasSpokenHeads = lines.some((l) => SPOKEN_START.test(l.trim()));
  let spoken = !hasSpokenHeads, cur = null;
  const flush = () => { if (cur) { blocks.push(cur); cur = null; } };
  for (const line of lines) {
    const t = line.trim();
    if (/^##\s/.test(t) && !/^###/.test(t)) {
      if (SPOKEN_END.test(t)) spoken = false;
      else if (SPOKEN_START.test(t)) spoken = true;
      else if (!hasSpokenHeads) spoken = true;
    }
    if (!spoken || t === '' || /^#/.test(t) || /^(-{3,})$/.test(t)) {
      flush();
      blocks.push({ kind: 'raw', lines: [line] });
      continue;
    }
    if (!cur) cur = { kind: 'para', lines: [] };
    cur.lines.push(line);
  }
  flush();
  return blocks.map((b) => (b.kind === 'para' && !b.lines.some((l) => !isPassthroughLine(l)) ? { kind: 'raw', lines: b.lines } : b));
}

const normWord = (w) => String(w).toLowerCase().replace(/[^a-z0-9$%]/g, '');
export const normWords = (s) => String(s).split(/\s+/).map(normWord).filter(Boolean);

export function cueAnchors(line) {
  const t = line.trim();
  const out = [];
  const on = t.match(/·\s*on\s+"([^"]+)"/i);
  if (on) out.push({ phrase: on[1], main: true });
  for (const m of t.matchAll(/~"([^"]+)"/g)) out.push({ phrase: m[1], main: false });
  return out;
}

export function paragraphParts(block) {
  const spokenLines = [], cues = [];
  let words = 0;
  for (const line of block.lines) {
    if (isPassthroughLine(line)) { cues.push({ line, at: words }); continue; }
    for (const c of cues) if (c.next === undefined) c.next = normWords(line).slice(0, 3).join(' ');
    spokenLines.push(line.trim());
    words += normWords(line).length;
  }
  const text = spokenLines.join(' ').replace(/\s+/g, ' ').trim();
  return { text, cues, totalWords: words };
}

function findPhraseIdx(ws, phrase, from = 0) {
  const p = normWords(phrase);
  if (!p.length) return -1;
  for (let i = from; i <= ws.length - p.length; i++) if (p.every((w, k) => ws[i + k] === w)) return i;
  return -1;
}

export function requiredPhrases(block) {
  const { text, cues } = paragraphParts(block);
  const ws = normWords(text);
  const req = [];
  for (const c of cues) for (const a of cueAnchors(c.line)) if (findPhraseIdx(ws, a.phrase, 0) >= 0) req.push(a.phrase);
  return [...new Set(req)];
}

export function phrasesPresent(text, phrases) {
  const ws = normWords(text);
  return phrases.filter((p) => findPhraseIdx(ws, p, 0) < 0);
}

export function rebuildParagraph(block, newText) {
  const { cues, totalWords } = paragraphParts(block);
  const toks = newText.split(/\s+/).filter(Boolean);
  const ws = toks.map(normWord);
  const sentStart = toks.map((t, i) => i === 0 || /[.!?]["”’)]?$/.test(toks[i - 1]));
  const problems = [];
  let floor = 0;
  const placed = [];
  for (const c of cues) {
    const anchors = cueAnchors(c.line);
    let pos = -1;
    const firstAnchor = anchors.find((a) => findPhraseIdx(ws, a.phrase, floor) >= 0);
    if (anchors.length && anchors.some((a) => a.main) && findPhraseIdx(normWords(paragraphParts(block).text), anchors.find((a) => a.main).phrase) >= 0) {
      const a = anchors.find((x) => x.main);
      const ows = normWords(paragraphParts(block).text);
      const oHit = findPhraseIdx(ows, a.phrase, c.at);
      let occ = 0;
      for (let q = findPhraseIdx(ows, a.phrase, 0); q >= 0 && q < oHit; q = findPhraseIdx(ows, a.phrase, q + 1)) occ++;
      let hit = findPhraseIdx(ws, a.phrase, 0);
      for (let k = 0; k < occ && hit >= 0; k++) { const nx = findPhraseIdx(ws, a.phrase, hit + 1); if (nx < 0) break; hit = nx; }
      if (hit < floor) hit = findPhraseIdx(ws, a.phrase, floor);
      if (hit < 0) { problems.push(`anchor "${a.phrase}" lost`); pos = floor; }
      else {
        let s = hit;
        while (s > floor && !sentStart[s]) s--;
        pos = sentStart[s] ? s : hit;
      }
    } else if (firstAnchor && !anchors.some((a) => a.main)) {
      const hit = findPhraseIdx(ws, firstAnchor.phrase, floor);
      let s = hit;
      while (s > floor && !sentStart[s]) s--;
      pos = sentStart[s] ? s : hit;
    } else if (c.next && findPhraseIdx(ws, c.next, floor) >= 0 && findPhraseIdx(ws, c.next, floor) - floor < 60) {
      pos = findPhraseIdx(ws, c.next, floor);
    } else {
      const target = totalWords ? Math.round((c.at / totalWords) * toks.length) : 0;
      let best = Math.max(floor, Math.min(toks.length, target));
      for (let d = 0; d <= 6; d++) {
        if (best + d < toks.length && sentStart[best + d]) { best += d; break; }
        if (best - d > floor && sentStart[best - d]) { best -= d; break; }
      }
      pos = c.at >= totalWords ? toks.length : Math.max(floor, best);
    }
    pos = Math.max(pos, floor);
    placed.push({ line: c.line, pos });
    floor = pos;
  }
  const lines = [];
  let last = 0;
  for (const p of placed) {
    if (p.pos > last) lines.push(toks.slice(last, p.pos).join(' '));
    lines.push(p.line);
    last = Math.max(last, p.pos);
  }
  if (last < toks.length) lines.push(toks.slice(last).join(' '));
  return { lines, ok: problems.length === 0, problems };
}

export function systemPrompt(persona = 'the speaker') {
  return `You are ${persona}. Turn the notes or the script draft into exactly what you would say on camera, in your own words and rhythm. Keep every fact, number, amount and name exactly as given. Never add a fact, a number, a name or a story that is not in the input.`;
}

export function userPrompt({ text, mode = 'draft', keep = [] }) {
  const head = mode === 'skeleton' ? 'Say this in your own words, from these notes:' : 'Say this script draft in your own words:';
  const keepLine = keep.length ? `\n\nKeep these exact phrases: ${keep.map((k) => `"${k}"`).join(' | ')}` : '';
  return `${head}\n\n${text}${keepLine}`;
}

export const TEMPLATES = {
  'chatml-nothink': { head: (sys, user) => `<|im_start|>system\n${sys}<|im_end|>\n<|im_start|>user\n${user}<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n`, end: '<|im_end|>', stop: ['<|im_end|>', '<|im_start|>'], user: '<|im_start|>user\n', answer: '<|im_start|>assistant\n<think>\n\n</think>\n\n' },
  chatml: { head: (sys, user) => `<|im_start|>system\n${sys}<|im_end|>\n<|im_start|>user\n${user}<|im_end|>\n<|im_start|>assistant\n`, end: '<|im_end|>', stop: ['<|im_end|>', '<|im_start|>'], user: '<|im_start|>user\n', answer: '<|im_start|>assistant\n' },
};
export function template(name = 'chatml-nothink') {
  const t = TEMPLATES[name];
  if (!t) throw new Error(`unknown chat template "${name}" (use one of: ${Object.keys(TEMPLATES).join(', ')})`);
  return t;
}
export function chatPrompt(user, { persona, templateName = 'chatml-nothink' } = {}) {
  return template(templateName).head(systemPrompt(persona), user);
}
export function trainingText(user, answer, { persona, templateName = 'chatml-nothink' } = {}) {
  const t = template(templateName);
  return `${t.head(systemPrompt(persona), user)}${answer}${t.end}\n`;
}

export function relocateCues(block, newText, lost) {
  const { text } = paragraphParts(block);
  const sentences = (s) => {
    const toks = s.split(/\s+/).filter(Boolean), out = [];
    let cur = [];
    toks.forEach((t, i) => { cur.push(t); if (/[.!?]["”’)]?$/.test(t) || i === toks.length - 1) { out.push(cur); cur = []; } });
    return out;
  };
  const content = (toks) => new Set(toks.map(normWord).filter((w) => w.length > 3));
  const oS = sentences(text), nS = sentences(newText);
  const nws = normWords(newText);
  const moved = new Map();
  for (const p of lost) {
    const pw = normWords(p);
    const oi = oS.findIndex((s) => { const w = s.map(normWord); return w.some((_, i) => pw.every((x, k) => w[i + k] === x)); });
    if (oi < 0 || !nS.length) continue;
    const oc = content(oS[oi]);
    let best = 0, bestScore = -1;
    nS.forEach((s, j) => {
      const nc = content(s);
      const shared = [...oc].filter((w) => nc.has(w)).length / Math.max(1, oc.size);
      const near = 1 - Math.abs(j / Math.max(1, nS.length - 1) - oi / Math.max(1, oS.length - 1));
      const score = shared + 0.35 * near;
      if (score > bestScore) { bestScore = score; best = j; }
    });
    const s = nS[best];
    let anchor = null;
    for (let k = Math.min(3, s.length); k <= Math.min(8, s.length); k++) {
      const cand = s.slice(0, k).map((t) => t.replace(/[.,!?;:"”“’)(]+$/g, '').replace(/^["“(]+/, '')).join(' ');
      const cw = normWords(cand);
      let hits = 0;
      for (let i = 0; i <= nws.length - cw.length; i++) if (cw.every((x, q) => nws[i + q] === x)) hits++;
      if (hits === 1) { anchor = cand; break; }
    }
    if (anchor) moved.set(p, anchor);
  }
  if (moved.size < lost.length) return null;
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const lines = block.lines.map((line) => {
    if (!isPassthroughLine(line)) return line;
    let l = line;
    for (const [from, to] of moved) l = l.replace(new RegExp(`(·\\s*on\\s+|~)"${esc(from)}"`, 'gi'), `$1"${to}"`);
    return l;
  });
  return { ...block, lines, moved: [...moved].map(([a, b]) => `${a} -> ${b}`) };
}

export const wc = (s) => String(s).split(/\s+/).filter(Boolean).length;

export function settings(project) {
  const wm = projectGet(project, 'voice.writing_model', {}) || {};
  const urlEnv = wm.url_env || 'VOICE_MODEL_URL';
  return {
    persona: wm.persona || projectGet(project, 'name', 'the speaker'),
    urlEnv,
    url: (getKey(urlEnv) || '').replace(/\/$/, ''),
    api: (getKey('VOICE_MODEL_API') || wm.api || 'completion').toLowerCase(),
    chatModel: getKey('VOICE_MODEL_NAME') || wm.served_name || 'voice',
    templateName: wm.template || 'chatml-nothink',
    baseModel: wm.base_model || 'unsloth/Qwen3-14B-unsloth-bnb-4bit',
    voiceFile: project ? project.path('voice_file', projectGet(project, 'voice.file', 'voice.md')) : null,
    claudeModel: getKey('PUBLICIST_MODEL', 'opus'),
    temperatures: wm.temperatures || [0.7, 0.6, 0.5],
  };
}

export async function health(cfg) {
  if (!cfg.url) return false;
  const route = cfg.api === 'chat' ? '/v1/models' : '/health';
  try {
    const r = await fetch(cfg.url + route, { signal: AbortSignal.timeout(4000) });
    return r.status === 200;
  } catch { return false; }
}

export async function generateRemote(cfg, { text, mode = 'draft', keep = [], attempt = 1 }) {
  const temperature = cfg.temperatures[Math.min(cfg.temperatures.length - 1, attempt - 1)];
  const nPredict = Math.min(2048, Math.round(wc(text) * 3.2) + 120);
  const user = userPrompt({ text, mode, keep });
  let body, route;
  if (cfg.api === 'chat') {
    route = '/v1/chat/completions';
    body = { model: cfg.chatModel, messages: [{ role: 'system', content: systemPrompt(cfg.persona) }, { role: 'user', content: user }], temperature, top_p: 0.9, max_tokens: nPredict };
  } else {
    route = '/completion';
    body = { prompt: chatPrompt(user, { persona: cfg.persona, templateName: cfg.templateName }), n_predict: nPredict, temperature, top_p: 0.9, min_p: 0.05, repeat_penalty: 1.05, stop: template(cfg.templateName).stop, cache_prompt: true };
  }
  const res = await fetch(cfg.url + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20 * 60000) });
  const raw = await res.text();
  if (res.status !== 200) throw new Error(`model server ${res.status}: ${raw.slice(0, 200)}`);
  const j = JSON.parse(raw);
  const out = cfg.api === 'chat' ? j.choices?.[0]?.message?.content : j.content;
  return String(out || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

export function claudeText(prompt, { model = getKey('PUBLICIST_MODEL', 'opus'), timeoutMs = 300000 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn('claude', ['-p', '--model', model, '--output-format', 'text'], { cwd: os.tmpdir(), stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => { p.kill(); reject(new Error('Claude took too long')); }, timeoutMs);
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => { clearTimeout(timer); reject(new Error(`could not start claude (${e.message}). Is Claude Code installed?`)); });
    p.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve(out.trim()) : reject(new Error(`claude exited ${code}: ${(err || out).slice(0, 200)}`)); });
    p.stdin.end(prompt);
  });
}

export function claudePrompt(cfg, voiceNotes, { text, mode = 'draft', keep = [] }) {
  return `You are rewriting one paragraph so it sounds exactly like ${cfg.persona} talking on camera.

HOW ${cfg.persona.toUpperCase()} TALKS (the brand's voice notes, with real sentences of theirs):
<<<
${voiceNotes || '(no voice notes were found; keep the wording plain and spoken)'}
>>>

Rules:
- ${mode === 'skeleton' ? 'The input is a list of notes. Say it the way they would, in one or two spoken paragraphs.' : 'The input is a script draft. Say the same thing the way they would.'}
- Keep every fact, number, amount, percentage and name exactly as given. Write numbers and money exactly as the input writes them.
- Never add a fact, a number, a name, a quote, a story detail or a promise that is not in the input.
- Use their real moves from the notes above (their openers, their turns of phrase, their rhythm). No generic expert voice, no hype.
- Similar length to the input. No headings, no lists, no quotation marks around the answer.${keep.length ? `\n- Keep these exact phrases: ${keep.map((k) => `"${k}"`).join(' | ')}` : ''}

INPUT:
${text}

Answer with the rewritten paragraph only.`;
}

export function readVoiceNotes(cfg) {
  try { return cfg.voiceFile && fs.existsSync(cfg.voiceFile) ? fs.readFileSync(cfg.voiceFile, 'utf8').replace(/^---[\s\S]*?\n---\n/, '').slice(0, 24000) : ''; } catch { return ''; }
}

export async function writer(project, { force = null, ask = claudeText, log = () => {} } = {}) {
  const cfg = settings(project);
  const up = force === 'claude' ? false : await health(cfg);
  if (force === 'model' && !up) throw new Error(cfg.url ? `no writing model answering at ${cfg.url}` : `${cfg.urlEnv} is not set, so there is no trained writing model to use`);
  if (up) {
    log(`writer: the trained writing model at ${cfg.url}`);
    return { kind: 'model', cfg, generate: (a) => generateRemote(cfg, a) };
  }
  log(cfg.url
    ? `writer: nothing answers at ${cfg.url}, so Claude writes from ${path.basename(cfg.voiceFile || 'voice.md')} (the checker still runs)`
    : `writer: no trained writing model is served (${cfg.urlEnv} is not set), so Claude writes from ${path.basename(cfg.voiceFile || 'voice.md')} (the checker still runs)`);
  const notes = readVoiceNotes(cfg);
  return { kind: 'claude', cfg, generate: async (a) => String(await ask(claudePrompt(cfg, notes, a), { model: cfg.claudeModel })).trim().replace(/^["“]|["”]$/g, '') };
}

const ONE_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TEN_WORDS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES = [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']];

function under1000(n) {
  const out = [];
  if (n >= 100) { out.push(ONE_WORDS[Math.floor(n / 100)], 'hundred'); n %= 100; }
  if (n >= 20) { out.push(TEN_WORDS[Math.floor(n / 10)]); n %= 10; if (n) out.push(ONE_WORDS[n]); }
  else if (n || !out.length) out.push(ONE_WORDS[n]);
  return out.join(' ');
}

export function intWords(n) {
  n = Math.round(Number(n));
  if (n === 0) return 'zero';
  if (n < 0) return `minus ${intWords(-n)}`;
  const out = [];
  for (const [v, name] of SCALES) if (n >= v) { out.push(`${under1000(Math.floor(n / v))} ${name}`); n %= v; }
  if (n) out.push(under1000(n));
  return out.join(' ');
}

export function numWords(s) {
  const [i, d] = String(s).replace(/,/g, '').split('.');
  const head = intWords(Number(i || 0));
  return d ? `${head} point ${d.split('').map((c) => ONE_WORDS[Number(c)]).join(' ')}` : head;
}

const NOT_NOUN = new Set('is was are were in of to for and or out a an the at on by with instead that back down up from per each plus times then i we you he she they it into over under as if but so than'.split(' '));
const MAG = { k: 'thousand', thousand: 'thousand', m: 'million', mm: 'million', million: 'million', b: 'billion', bn: 'billion', billion: 'billion', t: 'trillion', trillion: 'trillion' };

export function speakable(text) {
  let s = String(text);
  s = s.replace(/\$(\d[\d,]*(?:\.\d+)?)(?:\s?(k|mm|m|bn|b|t|thousand|million|billion|trillion)\b)?(\+)?/gi, (all, num, mag, plus, at, whole) => {
    const n = num.replace(/,/g, '');
    const before = whole.slice(Math.max(0, at - 6), at), next = (whole.slice(at + all.length).match(/^\s([a-z]+)/i) || [])[1];
    const unit = /\b(a|an|this|that|the|my|your|our)\s$/i.test(before) && next && !NOT_NOUN.has(next.toLowerCase()) ? 'dollar' : 'dollars';
    let words;
    if (mag) words = `${numWords(n)} ${MAG[mag.toLowerCase()]} ${unit}`;
    else if (/\.\d{2}$/.test(n) && !/\.\d{3}/.test(n)) {
      const [d, c] = n.split('.');
      words = `${intWords(d)} ${Number(d) === 1 ? 'dollar' : 'dollars'}${Number(c) ? ` and ${intWords(c)} cents` : ''}`;
    } else words = `${numWords(n)} ${n === '1' ? 'dollar' : 'dollars'}`;
    return plus ? `more than ${words}` : words;
  });
  s = s.replace(/\b(\d+(?:\.\d+)?)x\b/gi, (_, n) => `${numWords(n)} times`);
  s = s.replace(/(\d[\d,]*(?:\.\d+)?)\s?%/g, (_, n) => `${numWords(n)} percent`);
  s = s.replace(/\b(\d[\d,]*)\+/g, (_, n) => `more than ${intWords(n.replace(/,/g, ''))}`);
  s = s.replace(/\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b/g, (n) => numWords(n));
  return s;
}
