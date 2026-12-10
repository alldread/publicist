#!/usr/bin/env node
/**
 * voice.mjs: write in the person's own spoken voice, checked.
 *
 * Commands (all take --client <slug>):
 *   revoice <in.md> [--out <file>] [--unchecked] [--writer model|claude]
 *        Rewrite the spoken paragraphs of a script (hook, sections, close; a file with no such headings is spoken
 *        throughout). Headings, [EDITOR: ...] style cue lines, notes and every other non spoken line pass through
 *        byte for byte, and cues land again right before the words they cue. Default out: <in>.voice.md, plus
 *        <out>.check.json listing every paragraph: rewritten, fixed in round N, or kept as written, with reasons.
 *        Checked by default: the fact lock on every try, then Claude reads every paragraph (check.mjs), failures are
 *        repaired and judged again (four rounds), and a paragraph that never passes keeps the input.
 *   say [--skeleton] <text | --file f>     one passage, printed (notes with --skeleton, else a draft). Fact locked.
 *   status                                 which writer would be used, and is the model up
 *
 * The writer: the trained writing model when VOICE_MODEL_URL answers (see docs/voice.md for serving it), else Claude
 * with the brand's voice.md. Both go through the same fact lock and checker.
 *
 * Fact lock: numbers, money, percentages, names and proper nouns are compared with the input after every try.
 * Anything missing, changed or added means a retry (up to 3), then the input paragraph is kept and flagged.
 * Money stays written as in the input ($2M stays $2M).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProject, wantsHelp } from '../../lib/env.mjs';
import {
  parseScript, paragraphParts, requiredPhrases, phrasesPresent, rebuildParagraph, relocateCues,
  factLock, restoreNumberForms, houseRules, houseOptions,
} from './lib.mjs';
import { writer, settings, health } from './model.mjs';
import { judge, repair, corpusFor, makeLookup, brandHouseRules, claudeJSON } from './check.mjs';

const wc = (s) => String(s).split(/\s+/).filter(Boolean).length;

// ------------------------------------------------------------------ the core (pure, testable)
/**
 * Rewrite every spoken paragraph of a script. generate({ text, mode, keep, attempt }) returns the writer's text.
 * Returns { output, report }.
 */
export async function revoiceMarkdown(md, { generate, tries = 3, log = () => {}, house = {} }) {
  const blocks = parseScript(md);
  const report = { paragraphs: [] };
  const outBlocks = [];
  let n = 0;
  const total = blocks.filter((b) => b.kind === 'para').length;
  for (const b of blocks) {
    if (b.kind !== 'para') { outBlocks.push(b.lines); continue; }
    n++;
    const { text } = paragraphParts(b);
    const keep = requiredPhrases(b);
    const reasons = [];
    let done = null;
    for (let attempt = 1; attempt <= tries && !done; attempt++) {
      let out;
      // the person's words are never held to the graphics' cue phrases (keep: []); the cues move to their words below
      try { out = await generate({ text, mode: 'draft', keep: [], attempt }); } catch (e) { reasons.push(`writer error: ${e.message}`); continue; }
      out = restoreNumberForms(text, houseRules(String(out || '').replace(/\s+/g, ' ').trim(), house));
      const ratio = wc(out) / Math.max(1, wc(text));
      if (!out || ratio < 0.5 || ratio > 2.6) { reasons.push(`try ${attempt}: length ${wc(out)} words vs ${wc(text)}`); continue; }
      const lock = factLock(text, out);
      if (!lock.ok) { reasons.push(`try ${attempt}: ${[...lock.missing.map((m) => `missing ${m}`), ...lock.added.map((a) => `added ${a}`)].join(', ')}`); continue; }
      const lost = phrasesPresent(out, keep);
      let bb = b;
      if (lost.length) {
        bb = relocateCues(b, out, lost);
        if (!bb) { reasons.push(`try ${attempt}: no sentence to move the graphic to for ${lost.map((p) => `"${p}"`).join(', ')}`); continue; }
        reasons.push(`graphics moved to the new words: ${bb.moved.join('; ')}`);
      }
      const rb = rebuildParagraph(bb, out);
      if (!rb.ok) { reasons.push(`try ${attempt}: ${rb.problems.join(', ')}`); continue; }
      done = { lines: rb.lines, attempt };
    }
    if (done) {
      outBlocks.push(done.lines);
      report.paragraphs.push({ n, status: 'rewritten', tries: done.attempt, words_in: wc(text), words_out: wc(done.lines.filter((l) => !/^\s*\[/.test(l)).join(' ')), notes: reasons });
      log(`paragraph ${n}/${total}: rewritten${done.attempt > 1 ? ` on try ${done.attempt}` : ''}`);
    } else {
      outBlocks.push(b.lines);
      report.paragraphs.push({ n, status: 'fallback', words_in: wc(text), input: text.slice(0, 160), notes: reasons });
      log(`paragraph ${n}/${total}: KEPT AS WRITTEN (${reasons[reasons.length - 1] || 'no answer'})`);
    }
  }
  return { output: outBlocks.flat().join('\n'), report };
}

const paras = (text) => parseScript(text).filter((b) => b.kind === 'para').map((b) => paragraphParts(b).text);

/**
 * The checked rewrite: the writer, the fact lock, then the judge on every paragraph; failures are repaired by the
 * smallest edit and judged again, up to `rounds` rounds. A paragraph that never passes keeps the input.
 * judgeFn(items) -> [{n, ok, problems, fix}], repairFn(items) -> [{n, text}]. Returns { output, report }.
 */
export async function revoiceChecked(md, { generate, judgeFn, repairFn, rounds = 4, keepPhrases = [], log = () => {}, house = {} }) {
  const inputs = paras(md);
  const keepFor = (text) => keepPhrases.filter((k) => String(text).toLowerCase().includes(k.toLowerCase()));
  const accepted = new Map();   // input paragraph -> the accepted rewrite (or the input itself once it falls back)
  const status = new Map();     // paragraph number -> {status, notes}
  const repaired = new Map();   // input paragraph -> the repaired text, tried first next round
  for (let round = 0; round < rounds; round++) {
    const gen = async (a) => {
      if (accepted.has(a.text)) return accepted.get(a.text);
      if (repaired.has(a.text) && a.attempt === 1) return repaired.get(a.text);
      const keep = keepFor(a.text);
      const out = await generate({ ...a, keep, attempt: a.attempt + round * 3 });
      const lost = keep.filter((p) => !String(out).toLowerCase().includes(p.toLowerCase()));
      if (lost.length) throw new Error(`dropped "${lost.join('", "')}"`);
      return out;
    };
    const res = await revoiceMarkdown(md, { generate: gen, tries: round === 0 ? 3 : 2, log: (m) => log(`round ${round + 1}: ${m}`), house });
    const outs = paras(res.output);
    const open = [];
    inputs.forEach((input, i) => {
      if (accepted.has(input)) return;
      // a paragraph the writer could not rewrite this round goes back next round; only the last round settles on the input
      if (outs[i] === input && res.report.paragraphs[i]?.status === 'fallback' && round < rounds - 1) return;
      if (outs[i] === input) { accepted.set(input, input); status.set(i + 1, { status: 'kept as written', notes: res.report.paragraphs[i]?.notes || [] }); return; }
      open.push({ n: i + 1, input, output: outs[i], before: i ? outs[i - 1] : '' });
    });
    if (!open.length) break;
    log(`round ${round + 1}: checking ${open.length} paragraphs`);
    const verdicts = await judgeFn(open);
    for (const v of verdicts) {
      const it = open.find((o) => o.n === v.n);
      if (!it) continue;
      if (v.ok === true) { accepted.set(it.input, it.output); status.set(v.n, { status: round ? `fixed in round ${round + 1}` : 'rewritten', repaired: repaired.get(it.input) === it.output, notes: [] }); }
      else status.set(v.n, { status: v.ok === false ? 'failed check' : 'not checked', notes: v.problems, fix: v.fix });
    }
    const failed = verdicts.filter((v) => v.ok !== true).map((v) => ({ ...open.find((o) => o.n === v.n), problems: v.problems })).filter((x) => x.input);
    if (failed.length && round < rounds - 1) {
      const fixes = await repairFn(failed);
      for (const f of fixes) { const x = failed.find((y) => y.n === f.n); if (x) repaired.set(x.input, f.text); }
      log(`round ${round + 1}: repaired ${fixes.length} of ${failed.length}`);
    }
    log(`round ${round + 1}: ${verdicts.filter((v) => v.ok === true).length} passed, ${verdicts.filter((v) => v.ok !== true).length} to redo`);
  }
  inputs.forEach((input, i) => { if (!accepted.has(input)) { accepted.set(input, input); status.set(i + 1, { ...(status.get(i + 1) || {}), status: 'fell back to the input' }); } });
  const final = await revoiceMarkdown(md, { generate: async (a) => accepted.get(a.text) ?? a.text, tries: 1, house });
  const report = { paragraphs: [...status.entries()].sort((a, b) => a[0] - b[0]).map(([n, s]) => ({ n, ...s })) };
  const count = (s) => report.paragraphs.filter((p) => p.status.startsWith(s)).length;
  report.summary = { rewritten: count('rewritten') + count('fixed'), fell_back: count('fell back'), kept: count('kept') };
  return { output: final.output, report };
}

// ------------------------------------------------------------------ CLI
function flags(argv) {
  const pos = [], f = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      if (v !== undefined) f[k] = v;
      else if (argv[i + 1] && !argv[i + 1].startsWith('--') && ['out', 'file', 'writer', 'client', 'keep'].includes(k)) f[k] = argv[++i];
      else f[k] = true;
    } else pos.push(a);
  }
  return { pos, f };
}

async function main() {
  const { pos, f } = flags(process.argv.slice(2));
  const cmd = pos[0];
  const USAGE = 'usage: voice.mjs revoice <in.md> [--out <file>] [--unchecked] [--writer model|claude] [--keep "phrase|phrase"] --client <slug>\n       voice.mjs say [--skeleton] <text | --file f> --client <slug>\n       voice.mjs status --client <slug>';
  if (wantsHelp() || !cmd) { console.log(USAGE); process.exit(wantsHelp() ? 0 : 1); }
  const project = await loadProject();
  const house = houseOptions(project);
  const log = (m) => console.error(`[voice] ${m}`);
  if (cmd === 'status') {
    const cfg = settings(project);
    const up = await health(cfg);
    console.log(up ? `writer: the trained writing model, up at ${cfg.url}` : cfg.url ? `writer: Claude with voice.md (nothing answers at ${cfg.url})` : `writer: Claude with voice.md (${cfg.urlEnv} is not set; no trained model is served)`);
    return;
  }
  const w = await writer(project, { force: f.writer || null, log });
  if (cmd === 'say') {
    const text = (typeof f.file === 'string' ? fs.readFileSync(f.file, 'utf8') : pos.slice(1).join(' ')).trim();
    if (!text) throw new Error('usage: voice.mjs say [--skeleton] <text | --file f> --client <slug>');
    for (let attempt = 1; attempt <= 3; attempt++) {
      const out = restoreNumberForms(text, houseRules(await w.generate({ text, mode: f.skeleton ? 'skeleton' : 'draft', attempt }), house));
      const lock = factLock(text, out);
      if (lock.ok) { console.log(out); return; }
      log(`try ${attempt} broke the fact lock (${[...lock.missing, ...lock.added].join(', ')})`);
    }
    throw new Error('three tries and every one changed a fact; the input stands as written');
  }
  if (cmd === 'revoice') {
    const inPath = pos[1];
    if (!inPath || !fs.existsSync(inPath)) throw new Error('usage: voice.mjs revoice <in.md> [--out <file>] --client <slug>');
    const outPath = typeof f.out === 'string' ? f.out : inPath.replace(/\.md$/i, '') + '.voice.md';
    if (path.resolve(outPath) === path.resolve(inPath)) throw new Error('--out must be a different file than the input');
    const md = fs.readFileSync(inPath, 'utf8');
    const t0 = Date.now();
    let result;
    if (f.unchecked) {
      result = await revoiceMarkdown(md, { generate: w.generate, tries: 3, log, house });
    } else {
      const lookup = makeLookup(corpusFor(project));
      const persona = w.cfg.persona;
      const opts = { persona, houseRules: brandHouseRules(project), lookup, ask: (p) => claudeJSON(p, { model: w.cfg.claudeModel }) };
      result = await revoiceChecked(md, {
        generate: w.generate,
        judgeFn: (items) => judge(items, opts),
        repairFn: (items) => repair(items, { persona, ask: opts.ask }),
        keepPhrases: typeof f.keep === 'string' ? f.keep.split('|').map((s) => s.trim()).filter(Boolean) : [],
        log, house,
      });
    }
    fs.writeFileSync(outPath, result.output);
    const report = { input: path.resolve(inPath), output: path.resolve(outPath), writer: w.kind, checked: !f.unchecked, seconds: Math.round((Date.now() - t0) / 1000), ...result.report };
    fs.writeFileSync(outPath.replace(/\.md$/i, '') + '.check.json', JSON.stringify(report, null, 1));
    const s = report.summary || { rewritten: report.paragraphs.filter((p) => p.status === 'rewritten').length, fell_back: report.paragraphs.filter((p) => p.status === 'fallback').length };
    log(`done: ${s.rewritten} paragraphs in the person's words${f.unchecked ? '' : ' and checked'}, ${(s.fell_back || 0) + (s.kept || 0)} kept as written (see the report)`);
    console.log(outPath);
    return;
  }
  throw new Error(`unknown command "${cmd}"\n${USAGE}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
}
