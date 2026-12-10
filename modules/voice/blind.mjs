#!/usr/bin/env node
/**
 * blind.mjs: does the writing model actually sound like them? A blind test on words it never saw.
 *
 *   select [--n 12]   pick held out passages (never trained on) that have a draft from corpus.mjs pairs
 *   gen               write each draft three ways: the trained model, Claude with voice.md, and keep their REAL words
 *   quiz              a Markdown quiz: each item shows the three versions shuffled as A, B, C, with the answer key in a
 *                     separate file. Give it to the person (or someone who knows how they talk): which one is really them?
 *                     If they cannot pick their real words out more than about a third of the time, the model sounds
 *                     like them. If they always spot the model's version, it does not yet.
 *   metrics           automatic numbers for the same sets: sentence length, short sentence share, signature phrases per
 *                     1,000 words (voice.markers in brand.yaml), and a small style classifier trained on their TRAIN
 *                     passages against the tidy drafts (higher = more like them).
 * Files: ~/.cache/social-machine/<client>/voice/blind/
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProject, projectGet, wantsHelp } from '../../lib/env.mjs';
import { dirs, sentences } from './corpus.mjs';
import { writer } from './model.mjs';

const readJSON = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const readJSONL = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)) : []);
const words = (t) => String(t).match(/[A-Za-z0-9$%']+/g) || [];

/** Deterministic shuffle so the quiz and its key always agree. */
export function shuffled(arr, seed) {
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export function styleStats(texts, markers = []) {
  const sl = [];
  let short = 0, nw = 0;
  const mk = {};
  for (const t of texts) {
    for (const s of sentences(t)) { const n = words(s).length; sl.push(n); if (n <= 6) short++; }
    nw += words(t).length;
    const low = ` ${String(t).toLowerCase().replace(/’/g, "'")} `;
    for (const m of markers) { const c = low.split(m.toLowerCase()).length - 1; if (c) mk[m] = (mk[m] || 0) + c; }
  }
  const total = Object.values(mk).reduce((a, b) => a + b, 0);
  return {
    texts: texts.length, words: nw,
    avg_sentence_words: sl.length ? +(sl.reduce((a, b) => a + b, 0) / sl.length).toFixed(1) : null,
    short_sentence_share: +(short / Math.max(1, sl.length)).toFixed(3),
    markers_per_1k_words: +((1000 * total) / Math.max(1, nw)).toFixed(1),
  };
}

const grams = (t) => { const w = (String(t).toLowerCase().match(/[a-z']+|[.,!?]/g) || []); return [...w, ...w.slice(1).map((x, i) => `${w[i]} ${x}`)]; };
/** Naive Bayes on word 1 and 2 grams: P(them) for a text. Trained on their train passages (1) vs tidy drafts (0). */
export function styleClassifier(pos, neg) {
  const count = (texts) => { const c = new Map(); let n = 0; for (const t of texts) for (const g of grams(t)) { c.set(g, (c.get(g) || 0) + 1); n++; } return { c, n }; };
  const P = count(pos), N = count(neg);
  const V = new Set([...P.c.keys(), ...N.c.keys()]).size;
  return (text) => {
    let lp = 0, ln = 0;
    for (const g of grams(text)) { lp += Math.log(((P.c.get(g) || 0) + 1) / (P.n + V)); ln += Math.log(((N.c.get(g) || 0) + 1) / (N.n + V)); }
    const d = Math.max(-50, Math.min(50, (lp - ln) / Math.max(1, grams(text).length) * 20));
    return 1 / (1 + Math.exp(-d));
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  if (wantsHelp() || !cmd) { console.log('usage: blind.mjs <select [--n 12]|gen|quiz|metrics> --client <slug>'); process.exit(wantsHelp() ? 0 : 1); }
  const project = await loadProject();
  const D = dirs(project);
  const B = path.join(D.root, 'blind');
  fs.mkdirSync(B, { recursive: true });
  const rows = readJSONL(D.passages);
  const pair = (pid) => readJSON(path.join(D.raw, `${pid}.json`));

  if (cmd === 'select') {
    const i = argv.indexOf('--n');
    const n = i >= 0 ? Number(argv[i + 1]) : 12;
    const pool = rows.filter((r) => r.split === 'holdout' && pair(r.pid) && r.words >= 150 && r.words <= 320);
    const pick = shuffled(pool, 7).slice(0, n).map((r, k) => ({ id: k + 1, pid: r.pid, real: r.text, draft: pair(r.pid).draft }));
    if (!pick.length) throw new Error('no held out passages with drafts yet: run corpus.mjs collect and pairs first');
    fs.writeFileSync(path.join(B, 'items.json'), JSON.stringify(pick, null, 1));
    console.log(`${pick.length} items -> ${B}/items.json`);
    return;
  }
  const items = readJSON(path.join(B, 'items.json'), []);
  if (!items.length) throw new Error('run blind.mjs select first');
  if (cmd === 'gen') {
    for (const kind of ['model', 'claude']) {
      const f = path.join(B, `${kind}.json`);
      const done = readJSON(f, {});
      const w = await writer(project, { force: kind, log: (m) => console.error(m) });
      for (const it of items) {
        if (done[it.id]) continue;
        done[it.id] = await w.generate({ text: it.draft, mode: 'draft' });
        fs.writeFileSync(f, JSON.stringify(done, null, 1));
        console.error(`${kind} ${it.id}/${items.length}`);
      }
    }
    console.log('done. Next: blind.mjs quiz and blind.mjs metrics');
    return;
  }
  const model = readJSON(path.join(B, 'model.json'), {}), claude = readJSON(path.join(B, 'claude.json'), {});
  if (cmd === 'quiz') {
    const persona = projectGet(project, 'voice.writing_model.persona', projectGet(project, 'name', 'the speaker'));
    let quiz = `# Which one is really ${persona}?\n\nEach item has three versions of the same few points. One is word for word what ${persona} said. Pick the one you think is real, and note the one that sounds least like them.\n`;
    const key = ['# Answer key', ''];
    for (const it of items) {
      if (!model[it.id] || !claude[it.id]) continue;
      const opts = shuffled([['real', it.real], ['model', model[it.id]], ['claude', claude[it.id]]], 1000 + it.id);
      quiz += `\n## Item ${it.id}\n\n${opts.map(([, t], k) => `**${'ABC'[k]}.** ${t}`).join('\n\n')}\n\nReal one: ___   Least like them: ___\n`;
      key.push(`- Item ${it.id}: ${opts.map(([k], j) => `${'ABC'[j]} = ${k}`).join(', ')}`);
    }
    fs.writeFileSync(path.join(B, 'quiz.md'), quiz);
    fs.writeFileSync(path.join(B, 'answer-key.md'), key.join('\n') + '\n');
    console.log(`quiz -> ${B}/quiz.md (answer key in answer-key.md, keep it hidden)`);
    return;
  }
  if (cmd === 'metrics') {
    const markers = projectGet(project, 'voice.markers', []) || [];
    const held = new Set(items.map((i) => i.pid));
    const train = rows.filter((r) => r.split === 'train' && !held.has(r.pid));
    const pos = train.map((r) => r.text);
    const neg = train.map((r) => pair(r.pid)?.draft).filter(Boolean);
    const p = neg.length >= 20 ? styleClassifier(pos, neg) : null;
    const sets = { real: items.map((i) => i.real), model: items.map((i) => model[i.id]).filter(Boolean), claude: items.map((i) => claude[i.id]).filter(Boolean), draft: items.map((i) => i.draft) };
    const out = {};
    for (const [k, texts] of Object.entries(sets)) out[k] = { ...styleStats(texts, markers), p_them: p && texts.length ? +(texts.reduce((a, t) => a + p(t), 0) / texts.length).toFixed(3) : null };
    fs.writeFileSync(path.join(B, 'metrics.json'), JSON.stringify(out, null, 1));
    console.table(out);
    console.log('Read it: the model row should sit near the real row (sentence length, markers, p_them), and well away from the draft row.');
    return;
  }
  throw new Error(`unknown command "${cmd}"`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main().catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
