#!/usr/bin/env node
/**
 * check.mjs: the lookup and the smart checker for the writing model. Everything the writer produces is verified.
 *
 *  lookup(text): the person's real words on the same topic, from their own transcripts (the passages built by
 *    corpus.mjs, held out ones left out) plus the brand's voice.md and any extra method notes, ranked by BM25. No GPU,
 *    no API: plain word statistics, fast enough to run per paragraph.
 *  judge(items): Claude (headless) reads each rewritten paragraph against its input and the person's real words on
 *    that topic, and answers per paragraph: ok, or what is wrong. It checks what the fact lock cannot: an added claim
 *    or story detail, a line the person would not say, a broken join, the brand's house rules.
 *  repair(items): Claude's smallest fix of a failed paragraph, keeping the writer's wording. The fix is judged again.
 *
 * CLI:
 *   node check.mjs lookup "<text>" --client <slug>
 *   node check.mjs judge <in.md> <out.md> --client <slug>
 * A checker that fails (Claude down, no answer) marks a paragraph "not checked", never "ok".
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cacheDir, loadProject, projectGet, wantsHelp, getKey } from '../../lib/env.mjs';
import { buildIndex, search, terms } from '../library/bm25.mjs';
import { claudeText, settings } from './model.mjs';
import { parseScript, paragraphParts } from './lib.mjs';

export { terms, buildIndex, search };

export function voiceDir(project) { return path.join(cacheDir(project.slug), 'voice'); }

/** The corpus: the person's passages (train split only; the held out ones are the blind test) and the method notes cut into paragraphs. */
export function loadCorpus({ passages, notes = [] } = {}) {
  const docs = [];
  if (passages && fs.existsSync(passages)) for (const line of fs.readFileSync(passages, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let p; try { p = JSON.parse(line); } catch { continue; }
    if (p.split && p.split !== 'train') continue;
    docs.push({ id: p.pid, kind: 'their words', source: `${p.title || p.source || ''} ${p.date || ''}`.trim(), text: p.text });
  }
  for (const f of notes) {
    if (!f || !fs.existsSync(f)) continue;
    const body = fs.readFileSync(f, 'utf8').replace(/^---[\s\S]*?\n---\n/, '');
    body.split(/\n\s*\n/).map((x) => x.trim()).filter((x) => x.length > 120).forEach((t, i) => docs.push({ id: `${path.basename(f)}#${i}`, kind: 'method', source: path.basename(f, '.md'), text: t }));
  }
  return docs;
}

export function corpusFor(project) {
  const cfg = settings(project);
  const extra = (projectGet(project, 'voice.method_notes', []) || []).map((n) => project.path('_', n));
  const method = fileURLToPath(new URL('./rules/method.md', import.meta.url));
  return loadCorpus({ passages: path.join(voiceDir(project), 'passages.jsonl'), notes: [cfg.voiceFile, method, ...extra] });
}

export function makeLookup(docs) {
  const index = buildIndex(docs);
  return (text, k = 3) => ({ words: search(index, text, k, 'their words'), method: search(index, text, 2, 'method') });
}

// ------------------------------------------------------------------ the checker
export function rules(persona, houseRules = []) {
  return `You are checking a script for ${persona}'s videos. A writer (a model trained on their transcripts, or Claude using their voice notes)
rewrote each paragraph of a draft so it sounds like ${persona} talking. Your job is to verify every rewritten paragraph against its input.
Fail a paragraph if ANY of these is true:
1. It adds a fact, claim, number, name, story detail, opinion or promise that is not in the input (embellishment).
2. It drops or changes a point the input makes, or flips its meaning.
3. ${persona} would not say it: compare with their real words on the topic given below and the voice notes. Fail lines that sound
   like generic AI writing, overpromise, or are out of character. Rambling, fillers and plain talk are fine when that is how they talk.
4. House rules: ${houseRules.length ? houseRules.join(' ') : 'none beyond the above.'} Nothing that names or could identify a private person (a member, a customer, an employee).
5. It reads badly next to the paragraphs around it (repeats the previous paragraph, breaks the thread).
Be strict on 1 and 2, fair on 3. Answer ONLY a JSON array, one object per paragraph, in order:
[{"n": <number>, "ok": true|false, "problems": ["short plain reason", ...], "fix": "one line telling the writer what to change, or empty"}]`;
}

export function repairRules(persona) {
  return `You are fixing paragraphs of a script for ${persona}'s videos. A writer rewrote each INPUT paragraph so it sounds like ${persona}
talking, and a checker found the PROBLEMS listed. Fix ONLY those problems in the REWRITE with the smallest possible edits: put back a
dropped or flipped point using the input's facts, delete an added claim or invented dialogue, cut filler that answers nobody at the
start, finish a broken sentence. Keep every other word of the REWRITE exactly as it is: their phrasing, their rhythm, their run ons.
Do not polish, do not tidy grammar that is merely spoken, do not add anything new. Write numbers, names and dollar amounts exactly as
the INPUT writes them. Answer ONLY a JSON array: [{"n": <number>, "text": "<the fixed paragraph>"}]`;
}

/** Claude, answering JSON. */
export async function claudeJSON(prompt, opts = {}) {
  const out = await claudeText(prompt, { timeoutMs: 240000, ...opts });
  const m = out.match(/\[[\s\S]*\]/);
  if (!m) throw new Error(`checker answer had no JSON: ${out.slice(0, 160)}`);
  return JSON.parse(m[0]);
}

async function batched(items, size, parallel, fn) {
  const groups = [];
  for (let i = 0; i < items.length; i += size) groups.push(items.slice(i, i + size));
  let next = 0;
  const worker = async () => { while (next < groups.length) await fn(groups[next++]); };
  await Promise.all(Array.from({ length: Math.min(parallel, groups.length) }, worker));
}

/** items: [{n, input, output, before?}] -> [{n, ok, problems, fix}] (batches of 10, three at a time). */
export async function judge(items, { persona = 'the speaker', houseRules = [], lookup = () => ({ words: [], method: [] }), batch = 10, parallel = 3, ask = claudeJSON } = {}) {
  const results = [];
  await batched(items, batch, parallel, async (g) => {
    const blocks = g.map((it) => {
      const refs = lookup(`${it.input} ${it.output}`, 2);
      return `### Paragraph ${it.n}
INPUT (the facts and points to keep):
${it.input}
REWRITE (check this):
${it.output}
${it.before ? `PREVIOUS PARAGRAPH (for the join): ${String(it.before).slice(-300)}\n` : ''}${persona.toUpperCase()}'S REAL WORDS ON THIS TOPIC (for the voice, not for facts):
${refs.words.map((r) => `- (${r.source}) ${r.text.slice(0, 600)}`).join('\n') || '- none found'}
${refs.method.length ? `VOICE NOTES:\n${refs.method.map((r) => `- ${r.text.slice(0, 400)}`).join('\n')}` : ''}`;
    }).join('\n\n');
    let ans;
    try { ans = await ask(`${rules(persona, houseRules)}\n\n${blocks}`); } catch (e) { ans = g.map((it) => ({ n: it.n, ok: null, problems: [`not checked: ${e.message}`], fix: '' })); }
    for (const it of g) {
      const a = (Array.isArray(ans) ? ans : []).find((x) => Number(x.n) === it.n);
      results.push(a ? { n: it.n, ok: a.ok === true ? true : a.ok === false ? false : null, problems: a.problems || [], fix: a.fix || '' } : { n: it.n, ok: null, problems: ['the checker gave no answer for this paragraph'], fix: '' });
    }
  });
  return results.sort((a, b) => a.n - b.n);
}

/** items: [{n, input, output, problems}] -> [{n, text}] */
export async function repair(items, { persona = 'the speaker', batch = 8, parallel = 3, ask = claudeJSON } = {}) {
  const results = [];
  await batched(items, batch, parallel, async (g) => {
    const blocks = g.map((it) => `### Paragraph ${it.n}\nINPUT:\n${it.input}\nREWRITE:\n${it.output}\nPROBLEMS:\n${(it.problems || []).map((p) => '- ' + p).join('\n')}`).join('\n\n');
    let ans = [];
    try { ans = await ask(`${repairRules(persona)}\n\n${blocks}`); } catch { ans = []; }
    for (const it of g) { const a = (Array.isArray(ans) ? ans : []).find((x) => Number(x.n) === it.n); if (a?.text) results.push({ n: it.n, text: String(a.text).trim() }); }
  });
  return results;
}

/** The brand's written house rules as one list for the checker. */
export function brandHouseRules(project) {
  const r = projectGet(project, 'voice.house_rules', []) || [];
  const banned = projectGet(project, 'voice.banned_phrases', []) || [];
  return [...r, ...(banned.length ? [`Never use these phrases: ${banned.map((b) => `"${b}"`).join(', ')}.`] : [])];
}

// ------------------------------------------------------------------ CLI
async function main() {
  const argv = process.argv.slice(2).filter((a, i, all) => !(a === '--client' || all[i - 1] === '--client' || a.startsWith('--client=')));
  const [cmd, a, b] = argv;
  if (wantsHelp() || !cmd) {
    console.log('usage: check.mjs lookup "<text>" --client <slug> | judge <in.md> <out.md> --client <slug>');
    process.exit(wantsHelp() ? 0 : 1);
  }
  const project = await loadProject();
  const docs = corpusFor(project);
  const lookup = makeLookup(docs);
  if (cmd === 'lookup') {
    if (!a) throw new Error('give the text to look up');
    const r = lookup(a, 3);
    if (!docs.length) console.error('the corpus is empty: build it with corpus.mjs (see docs/voice.md); voice.md is used when it exists');
    for (const x of [...r.words, ...r.method]) console.log(`[${x.kind} · ${x.source} · ${x.score.toFixed(1)}] ${x.text.slice(0, 240)}\n`);
    return;
  }
  if (cmd === 'judge') {
    if (!a || !b) throw new Error('usage: check.mjs judge <in.md> <out.md> --client <slug>');
    const ins = parseScript(fs.readFileSync(a, 'utf8')).filter((x) => x.kind === 'para').map((x) => paragraphParts(x).text);
    const outs = parseScript(fs.readFileSync(b, 'utf8')).filter((x) => x.kind === 'para').map((x) => paragraphParts(x).text);
    const items = ins.map((input, i) => ({ n: i + 1, input, output: outs[i] || '', before: i ? outs[i - 1] : '' })).filter((x) => x.input !== x.output);
    const persona = settings(project).persona;
    const model = getKey('SOCIAL_MACHINE_MODEL', 'opus');
    const res = await judge(items, { persona, houseRules: brandHouseRules(project), lookup, ask: (p) => claudeJSON(p, { model }) });
    const bad = res.filter((r) => r.ok === false), un = res.filter((r) => r.ok == null);
    for (const r of res) if (r.ok !== true) console.log(`paragraph ${r.n}: ${r.ok === false ? 'FAIL' : 'NOT CHECKED'} ${r.problems.join('; ')}${r.fix ? ` -> ${r.fix}` : ''}`);
    console.log(`${res.length} checked: ${res.length - bad.length - un.length} ok, ${bad.length} failed, ${un.length} not checked`);
    process.exit(bad.length || un.length ? 2 : 0);
  }
  throw new Error(`unknown command "${cmd}"`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main().catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
