import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  extractNumbers, factLock, restoreNumberForms, houseRules, chatPrompt, trainingText,
  parseScript, rebuildParagraph, requiredPhrases, phrasesPresent, isPassthroughLine, relocateCues, speakable, template,
} from '../lib.mjs';
import { revoiceMarkdown, revoiceChecked } from '../voice.mjs';
import { buildIndex, search, terms, judge, makeLookup, loadCorpus } from '../check.mjs';
import {
  destutter, cleanText, labelledTurns, voiceCheckedTurns, gatedTurns, cutPassages, buildPassages, keepPhrases,
  buildDataset, enoughVerdict, wc,
} from '../corpus.mjs';
import { settingsEnv, layout, detachedCommand } from '../train.mjs';
import { shuffled, styleStats, styleClassifier } from '../blind.mjs';
import { speechText, chunkText, voiceSettings } from '../speak.mjs';

const vals = (t) => extractNumbers(t).map((n) => n.value);

test('numbers: written and spoken forms read to the same value', () => {
  assert.deepEqual(vals('$2M'), [2e6]);
  assert.deepEqual(vals('$2 million'), [2e6]);
  assert.deepEqual(vals('two million dollars'), [2e6]);
  assert.deepEqual(vals('a million five'), [1.5e6]);
  assert.deepEqual(vals('$1.5 million'), [1.5e6]);
  assert.deepEqual(vals('$604,000 a year'), [604000]);
  assert.deepEqual(vals('six hundred and four thousand'), [604000]);
  assert.deepEqual(vals('about 20 percent'), [20]);
  assert.deepEqual(vals('18%'), [18]);
  assert.deepEqual(vals('a multiple of about 3.3'), [3.3]);
  assert.deepEqual(vals('$4K a month'), [4000]);
  assert.deepEqual(vals('two and a half million'), [2.5e6]);
  assert.equal(extractNumbers('thirty percent')[0].kind, 'percent');
  assert.equal(extractNumbers('$600,000')[0].kind, 'money');
  assert.deepEqual(vals('the constructor of the toString'), []);
});

test('numbers: small spoken counts are matched but never required', () => {
  const [n] = extractNumbers('three layers');
  assert.equal(n.value, 3);
  assert.equal(n.significant, false);
  assert.equal(extractNumbers('3 layers')[0].significant, true);
});

test('fact lock passes when only the wording changes', () => {
  const input = 'We priced the mums at $12, sold 1,400 pots in October, and Acme Nursery matched us at $14.';
  const output = "So look, we priced the mums at twelve dollars. We sold 1,400 pots in October. And Acme Nursery? They matched us at fourteen dollars.";
  assert.deepEqual(factLock(input, output), { ok: true, missing: [], added: [] });
});

test('fact lock catches a missing, changed or added number', () => {
  const input = 'Revenue was $2 million with $604,000 of cash flow.';
  assert.deepEqual(factLock(input, 'Revenue was $2 million.').missing, ['number $604,000']);
  const changed = factLock(input, 'Revenue was $2 million with $640,000 of cash flow.');
  assert.equal(changed.ok, false);
  assert.deepEqual(changed.missing, ['number $604,000']);
  assert.deepEqual(changed.added, ['number $640,000']);
  assert.deepEqual(factLock(input, 'Revenue was $2 million with $604,000 of cash flow, about 30 percent margin.').added, ['number 30 percent']);
});

test('fact lock catches a missing or invented name', () => {
  const input = 'My accountant Dana Ortiz says it simply. Cash is the job.';
  assert.deepEqual(factLock(input, 'My accountant says it simply. Cash is the job.').missing, ['name Dana', 'name Ortiz']);
  const added = factLock(input, 'My accountant Dana Ortiz, who also works with Globex, says it simply. Cash is the job.');
  assert.deepEqual(added.added, ['name Globex']);
  assert.equal(factLock('We sold it to Initech last year.', 'Initech bought it last year.').ok, true);
  assert.deepEqual(factLock('Use an SBA loan.', 'Use a bank loan.').missing, ['name SBA']);
});

test('money stays written as in the input', () => {
  const input = 'Asking $2M, with $604,000 a year of cash flow.';
  const output = 'They want two million dollars, and the thing throws off six hundred and four thousand a year.';
  assert.equal(restoreNumberForms(input, output), 'They want $2M, and the thing throws off $604,000 a year.');
});

test('house rules follow the brand settings', () => {
  assert.equal(houseRules('It works — mostly. A zero-down deal - really.'), 'It works, mostly. A zero-down deal, really.');
  assert.equal(houseRules('It works — mostly. A zero-down deal - really.', { unhyphenate: true }), 'It works, mostly. A zero down deal, really.');
  assert.equal(houseRules('It works — mostly.', { stripDashes: false }), 'It works — mostly.');
  assert.ok(!/[—–]/.test(houseRules('a–b — c')));
});

test('the prompt format: the persona is the brand person, and training text matches serving text', () => {
  const p = chatPrompt('Say this script draft in your own words:\n\nHello.', { persona: 'Alex Sample' });
  assert.match(p, /You are Alex Sample\./);
  assert.ok(p.endsWith('<|im_start|>assistant\n<think>\n\n</think>\n\n'));
  const t = trainingText('Say this script draft in your own words:\n\nHello.', 'Hi there.', { persona: 'Alex Sample' });
  assert.equal(t, `${p}Hi there.<|im_end|>\n`);
  assert.ok(chatPrompt('x', { templateName: 'chatml' }).endsWith('<|im_start|>assistant\n'));
  assert.throws(() => chatPrompt('x', { templateName: 'nope' }), /unknown chat template/);
});

const SCRIPT = `# Title

> YouTube talking head script
> Target query: something

## Format
Full read first: the hook is written word for word.

## HOOK / INTRO (read as written)

[EDITOR: G01 · number · on "$2 million garden center" · $2,000,000 | the asking price]
Can I buy a $2 million garden center without my own cash? Here's a real one.
[EDITOR: G02 · story · on "a listing I" · assets/listing.png | The listing]
This is a listing I pulled off GreenMarket, asking $2 million,
[EDITOR: G03 · keyline · One line is the most important *question*]
with $604,000 a year of cash flow coming in.

## SECTION 1: READ THE LISTING

Let me start with why a listing at all.

---

## SKELETON (riff this)
- Layer 1: carve out about 20 percent

## Status
- [x] Written
`;

test('script parsing: only spoken paragraphs are rewritten, everything else is raw', () => {
  const blocks = parseScript(SCRIPT);
  const paras = blocks.filter((b) => b.kind === 'para');
  assert.equal(paras.length, 2);
  assert.ok(paras[0].lines.some((l) => l.startsWith('[EDITOR: G01')));
  assert.equal(blocks.map((b) => b.lines.join('\n')).join('\n'), SCRIPT);
  assert.ok(isPassthroughLine('[EDITOR: G01 · number · $2M]'));
  assert.ok(isPassthroughLine('[HOST: smile here]'));
  assert.ok(isPassthroughLine('- Layer 1: carve out'));
  assert.ok(!isPassthroughLine('Can I buy a $2 million garden center?'));
});

test('a text with no spoken headings (a caption, a post) is spoken throughout', () => {
  const md = 'First paragraph of a caption.\n\nSecond one, with $40 in it.\n';
  assert.equal(parseScript(md).filter((b) => b.kind === 'para').length, 2);
});

test('cue lines come back byte for byte, before the words they land on', () => {
  const para = parseScript(SCRIPT).find((b) => b.kind === 'para');
  assert.deepEqual(requiredPhrases(para), ['$2 million garden center', 'a listing I']);
  const rewritten = "So can I buy a $2 million garden center without my own cash? I'll tell you, here's a real one. This is a listing I pulled off GreenMarket, asking $2 million, and it has $604,000 a year of cash flow coming in.";
  assert.deepEqual(phrasesPresent(rewritten, requiredPhrases(para)), []);
  const { lines, ok } = rebuildParagraph(para, rewritten);
  assert.ok(ok);
  const cueLines = para.lines.filter((l) => l.startsWith('[EDITOR'));
  assert.deepEqual(lines.filter((l) => l.startsWith('[EDITOR')), cueLines);
  assert.match(lines[lines.indexOf(cueLines[0]) + 1], /\$2 million garden center/);
  assert.match(lines[lines.indexOf(cueLines[1]) + 1], /^This is a listing I/);
});

test('relocateCues moves a graphic to the sentence that now carries the idea', () => {
  const md = '## SECTION 1\n\n[EDITOR: G03 · map · on "Let me start" · 1 | Earn or eliminate]\nLet me start with the first move. Earn it or eliminate it, every line of the P and L.\n';
  const b = parseScript(md).find((x) => x.kind === 'para');
  const out = "So here's the first move, and it's simple. Every line of the P and L has to earn it or you eliminate it.";
  const bb = relocateCues(b, out, ['Let me start']);
  assert.ok(bb, 'relocated');
  assert.match(bb.lines[0], /on "So here's the"/);
  const rb = rebuildParagraph(bb, out);
  assert.ok(rb.ok);
  assert.equal(rb.lines[0], bb.lines[0]);
});

test('revoice keeps every non spoken line byte for byte and falls back when the facts break', async () => {
  let calls = 0;
  const fake = async ({ text }) => {
    calls++;
    if (text.includes('$604,000') && calls === 1) return 'Can I buy a $2 million garden center without my own cash? Here is one. This is a listing I pulled off GreenMarket, asking $2 million.';
    return `Look, ${text[0].toLowerCase()}${text.slice(1)}`;
  };
  const { output, report } = await revoiceMarkdown(SCRIPT, { generate: fake, tries: 3 });
  const outLines = output.split('\n');
  for (const l of SCRIPT.split('\n').filter((x) => isPassthroughLine(x) || /^(#|>|##)/.test(x))) assert.ok(outLines.includes(l), `lost: ${l}`);
  assert.ok(output.includes('## SKELETON (riff this)\n- Layer 1: carve out about 20 percent'));
  assert.equal(report.paragraphs.length, 2);
  assert.ok(report.paragraphs.every((p) => p.status === 'rewritten'));
  const liar = async ({ text }) => `${text} It made $9 million.`;
  const r2 = await revoiceMarkdown(SCRIPT, { generate: liar, tries: 2 });
  assert.ok(r2.report.paragraphs.every((p) => p.status === 'fallback'));
  assert.equal(r2.output, SCRIPT);
});

test('the checked rewrite: a failed paragraph is repaired, judged again, and one that never passes keeps the input', async () => {
  const md = 'We raised prices by 8 percent in March.\n\nThe big box store down the road did not follow.\n';
  const generate = async ({ text }) => `So here's the thing, ${text[0].toLowerCase()}${text.slice(1)}`;
  let judged = 0;
  const judgeFn = async (items) => {
    judged++;
    return items.map((it) => {
      if (it.n === 1) return { n: 1, ok: it.output.startsWith('Honestly') , problems: it.output.startsWith('Honestly') ? [] : ['opener is generic'], fix: '' };
      return { n: 2, ok: false, problems: ['adds a claim'], fix: '' };
    });
  };
  const repairFn = async (items) => items.filter((x) => x.n === 1).map((x) => ({ n: 1, text: x.input.replace(/^We/, 'Honestly, we') }));
  const { output, report } = await revoiceChecked(md, { generate, judgeFn, repairFn, rounds: 3 });
  assert.ok(output.startsWith('Honestly, we raised prices by 8 percent in March.'), output);
  assert.ok(output.includes('The big box store down the road did not follow.'));
  assert.equal(report.paragraphs.find((p) => p.n === 1).status, 'fixed in round 2');
  assert.equal(report.paragraphs.find((p) => p.n === 2).status, 'fell back to the input');
  assert.ok(judged >= 2);
});

test('a checker that is down never passes a paragraph', async () => {
  const md = 'We raised prices by 8 percent.\n';
  const { output, report } = await revoiceChecked(md, {
    generate: async ({ text }) => `Look, ${text}`,
    judgeFn: (items) => judge(items, { ask: async () => { throw new Error('down'); } }),
    repairFn: async () => [], rounds: 2,
  });
  assert.equal(output, md);
  assert.equal(report.paragraphs[0].status, 'fell back to the input');
  const res = await judge([{ n: 1, input: 'a', output: 'b' }], { ask: async () => { throw new Error('down'); } });
  assert.equal(res[0].ok, null);
});

test('the checker batches paragraphs and keeps their numbers', async () => {
  const items = Array.from({ length: 23 }, (_, i) => ({ n: i + 1, input: `in ${i}`, output: `out ${i}` }));
  let calls = 0;
  const ask = async (prompt) => { calls++; const ns = [...prompt.matchAll(/### Paragraph (\d+)/g)].map((m) => Number(m[1])); return ns.map((n) => ({ n, ok: n !== 7, problems: n === 7 ? ['adds a claim'] : [], fix: '' })); };
  const res = await judge(items, { ask, persona: 'Alex Sample' });
  assert.equal(calls, 3);
  assert.equal(res.length, 23);
  assert.deepEqual(res.filter((r) => !r.ok).map((r) => r.n), [7]);
});

test('lookup finds the person\'s words on the same topic, and never the held out ones', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-voice-'));
  const passages = path.join(dir, 'passages.jsonl');
  fs.writeFileSync(passages, [
    { pid: 'a', split: 'train', text: 'pricing the spring perennials is where the margin lives, we never discount the first flush' },
    { pid: 'b', split: 'train', text: 'trail running on a cold morning clears my head before the shop opens' },
    { pid: 'c', split: 'holdout', text: 'pricing perennials and margin and discount, held out for the blind test' },
  ].map((x) => JSON.stringify(x)).join('\n'));
  const notes = path.join(dir, 'voice.md');
  fs.writeFileSync(notes, '# Voice\n\nAlex talks about margin plainly, with real numbers from the shop floor, never a discount pitch, always the actual price and the actual cost of the plant.\n');
  const docs = loadCorpus({ passages, notes: [notes] });
  assert.equal(docs.filter((d) => d.kind === 'their words').length, 2);
  const lookup = makeLookup(docs);
  const r = lookup('how do I price perennials for margin', 1);
  assert.equal(r.words[0].id, 'a');
  assert.equal(r.method.length, 1);
  const idx = buildIndex([{ id: 'x', kind: 'k', text: 'seller note financing' }, { id: 'y', kind: 'k', text: 'beach summer' }]);
  assert.equal(search(idx, 'seller financing', 1)[0].id, 'x');
  assert.ok(!terms('the and you know').length);
});

test('spoken numbers for the voice', () => {
  assert.equal(speakable('a $2M listing'), 'a two million dollar listing');
  assert.equal(speakable('margins of 18%'), 'margins of eighteen percent');
  assert.equal(speakable('$4K a month'), 'four thousand dollars a month');
  assert.equal(speakable('3.3x'), 'three point three times');
});

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const fakeProject = (data = {}) => ({ slug: 'example', dir: '/tmp/x', data: { name: 'Alex Sample', ...data }, path: (n, fb) => path.join('/tmp/x', fb || n) });

const S = (i) => `Here's the thing about plot ${i}, you price the bundle and not the flat.`;
const talk = (n, off = 0) => Array.from({ length: n }, (_, i) => S(i + off)).join(' ');

test('cleaning: restarts and ums go, emphasis and fixes stay', () => {
  assert.equal(destutter('we we sold the the flats'), 'we sold the flats');
  assert.equal(destutter('Um, so we sold out.'), 'So we sold out.');
  assert.equal(cleanText('no, no, no — not that [laughter] one', [['Acmee', 'Acme']]), 'no, no, no, not that one');
  assert.equal(cleanText('Acmee Nursery', [['Acmee', 'Acme']]), 'Acme Nursery');
});

test('labelled transcript: their turns only, bleed dropped, a short "yeah" does not end a turn', () => {
  const raw = [
    'Alex Sample (0:00.0)', talk(6),
    'Guest Person (0:30.0)', 'Yeah.',
    'Alex Sample (0:31.0)', talk(6, 10),
    'Guest Person (1:20.0)', 'So what about hiring in the spring when everyone is busy and short handed?',
    'Alex Sample (1:30.0)', 'So what about hiring in the spring when everyone is busy and short handed?',
    'Guest Person (1:35.0)', 'Right, that is the question I keep asking myself every single season here.',
  ].join('\n');
  const isMe = (s) => /alex/i.test(s);
  const turns = labelledTurns(raw, isMe);
  assert.equal(turns.length, 1, 'the echo of the guest is bleed, and the backchannel joined the two blocks');
  assert.ok(turns[0].dur >= 75);
  assert.ok(wc(turns[0].text) > 140);
});

test('voice checked segments: only windows that sound like them count', () => {
  const segs = [{ start: 0, end: 10, text: 'One two three.' }, { start: 10, end: 20, text: 'Someone else talks.' }, { start: 20, end: 30, text: 'Back to me.' }];
  const windows = [{ start: 0, end: 10, sim: 0.62, label: 'self' }, { start: 10, end: 20, sim: 0.1, label: 'other' }, { start: 20, end: 30, sim: 0.6, label: 'self' }];
  const turns = voiceCheckedTurns(segs, windows);
  assert.deepEqual(turns.map((t) => t.text), ['One two three.', 'Back to me.']);
});

test('gated transcript: words map back to their turns in the original audio', () => {
  const d = {
    map: [{ file: 'chunk-00.wav', pieces: [{ s: 0, e: 10, cs: 0, ce: 10 }, { s: 11, e: 20, cs: 10.6, ce: 19.6 }, { s: 60, e: 70, cs: 20.2, ce: 30.2 }] }],
    segments: [{ chunk: 'chunk-00.wav', start: 1, end: 5, text: 'First.' }, { chunk: 'chunk-00.wav', start: 12, end: 15, text: 'Still first.' }, { chunk: 'chunk-00.wav', start: 22, end: 28, text: 'Second.' }],
  };
  assert.deepEqual(gatedTurns(d).map((t) => t.text), ['First. Still first.', 'Second.']);
});

test('passages: 120 to 400 words, cut at sentence ends', () => {
  const ps = cutPassages(talk(60));
  assert.ok(ps.length >= 2);
  for (const p of ps) { assert.ok(wc(p) >= 120 && wc(p) <= 460, `passage of ${wc(p)} words`); assert.match(p, /\.$/); }
  assert.deepEqual(cutPassages('Too short to keep.'), []);
});

test('passages: short turns skipped, duplicates dropped, whole recordings held out', () => {
  const docs = Array.from({ length: 8 }, (_, d) => ({ source: 'podcast', doc: `ep${d}`, turns: [{ text: talk(25, d * 100), dur: 90 }, { text: talk(25, d * 100 + 50), dur: 90 }, { text: 'Short answer.', dur: 3 }] }));
  docs.push({ source: 'footage', doc: 'dup', turns: [{ text: talk(25, 0), dur: 90 }] });
  const { rows, stats } = buildPassages(docs);
  assert.ok(stats._dups_dropped >= 1);
  assert.equal(stats._holdout_docs.length, 1);
  const held = rows.filter((r) => r.split === 'holdout');
  assert.ok(held.length > 0 && held.every((r) => r.doc === stats._holdout_docs[0]));
  assert.ok(rows.every((r) => r.words >= 120));
  assert.equal(new Set(rows.map((r) => r.pid)).size, rows.length);
});

test('dataset: the training text is exactly the serving format, held out passages only feed the perplexity check', () => {
  const rows = [
    { pid: 'a1', source: 'footage', split: 'train', text: talk(12) },
    { pid: 'b2', source: 'podcast', split: 'holdout', text: talk(12, 40) },
    { pid: 'c3', source: 'podcast', split: 'train', text: talk(12, 80) },
  ];
  const md5 = (t) => require_md5(t);
  const pairs = {
    a1: { skeleton: '- plot pricing', draft: 'You price the bundle, not the flat. Here is why.', text_md5: md5(rows[0].text) },
    b2: { skeleton: '- held out', draft: 'Held out draft.', text_md5: md5(rows[1].text) },
    c3: { skeleton: '- stale', draft: 'Stale.', text_md5: 'not-the-same' },
  };
  const ds = buildDataset(rows, pairs, { persona: 'Alex Sample', seed: 3 });
  const all = [...ds.train, ...ds.eval];
  assert.ok(all.length >= 2, 'footage passage gives a draft and a skeleton example');
  const t = template('chatml-nothink');
  for (const e of all) {
    assert.ok(e.text.startsWith('<|im_start|>system\n'));
    assert.ok(e.text.includes('<|im_start|>assistant\n<think>\n\n</think>\n\n'), 'answer starts where train.py masks the loss');
    assert.ok(e.text.trimEnd().endsWith(t.end));
    assert.ok(!e.text.includes('Held out draft.'));
  }
  assert.equal(ds.ppl.length, 1);
  assert.ok(!ds.ppl[0].prompt.includes(rows[1].text.slice(0, 40)), 'the target is not in the prompt');
  assert.equal(ds.stats.stale_pair, 1);
});

test('keep phrases come from words the draft and their real words share', () => {
  const k = keepPhrases('Price the bundle, not the flat, every spring.', 'So you price the bundle, not the flat. Every spring.', () => 0.99);
  assert.ok(k.length >= 1);
  for (const p of k) assert.ok('so you price the bundle, not the flat. every spring.'.includes(p.toLowerCase().replace(/[.,]/g, '').split(' ')[0]));
});

test('enough data: plain verdicts', () => {
  assert.match(enoughVerdict(500000), /plenty/);
  assert.match(enoughVerdict(10000), /too little/);
});

test('training settings carry model names and numbers, never a key', () => {
  const env = settingsEnv(fakeProject({ voice: { writing_model: { base_model: 'unsloth/Llama-3.1-8B-bnb-4bit', epochs: 3, gguf_arch: 'llama' } } }));
  assert.match(env, /VOICE_BASE_MODEL=unsloth\/Llama-3.1-8B-bnb-4bit/);
  assert.match(env, /VOICE_EPOCHS=3/);
  assert.match(env, /VOICE_GGUF_ARCH=llama/);
  assert.doesNotMatch(env, /KEY|TOKEN/);
});

test('the GPU box layout and the detached start, Windows and Linux', () => {
  const p = fakeProject();
  const w = layout(p, { box: true, os: 'windows', workdir: 'D:\\Publicist\\' });
  assert.equal(w.root, 'D:/Publicist/voice/example');
  assert.match(detachedCommand(w, 'run-train.ps1'), /Win32_Process -MethodName Create .*D:\\Publicist\\voice\\example\\run-train\.ps1/);
  const l = layout(p, { box: true, os: 'linux', workdir: '/srv/sm' });
  assert.match(detachedCommand(l, 'run-train.sh'), /nohup setsid sh '\/srv\/sm\/voice\/example\/run-train\.sh'/);
  assert.throws(() => layout(p, { box: true, os: 'linux', workdir: '' }), /GPU_WORKDIR/);
});

test('blind test: the quiz order is stable, the style numbers and classifier make sense', () => {
  assert.deepEqual(shuffled([1, 2, 3, 4], 9), shuffled([1, 2, 3, 4], 9));
  const st = styleStats(["Here's the thing. Short. Then a much longer sentence that keeps going for a while."], ["here's the thing"]);
  assert.equal(st.markers_per_1k_words, +(1000 / 15).toFixed(1));
  assert.ok(st.short_sentence_share > 0.6);
  const them = Array.from({ length: 30 }, (_, i) => `Look, here's the thing, you know, price ${i} is insane, right?`);
  const tidy = Array.from({ length: 30 }, (_, i) => `Pricing strategy ${i} should reflect the value delivered to customers.`);
  const p = styleClassifier(them, tidy);
  assert.ok(p("Look, here's the thing, it's insane, right?") > 0.5);
  assert.ok(p('The strategy should reflect value delivered.') < 0.5);
});

test('speak: only the spoken words, cut into pieces at sentence ends', () => {
  const md = '# HOOK\n[B-ROLL: greenhouse]\n**Price** the [bundle](https://example.com).\n\n- Not the flat.';
  assert.equal(speechText(md), 'Price the bundle.\n\nNot the flat.');
  const long = Array.from({ length: 80 }, (_, i) => `Sentence number ${i} is here.`).join(' ');
  const pieces = chunkText(long, 300);
  assert.ok(pieces.length > 1);
  for (const p of pieces) { assert.ok(p.length <= 300); assert.match(p, /\.$/); }
  assert.equal(pieces.join(' '), long);
  const vs = voiceSettings(fakeProject({ voice: { elevenlabs: { voice_id_env: 'ELEVENLABS_VOICE_ID_EXAMPLE', stability: 0.3 } } }));
  assert.equal(vs.voiceIdEnv, 'ELEVENLABS_VOICE_ID_EXAMPLE');
  assert.equal(vs.settings.stability, 0.3);
  assert.equal(vs.model, 'eleven_multilingual_v2');
});

test('speak --dry-run needs no key and sends nothing', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-speak-test-'));
  const env = { PATH: process.env.PATH, HOME: tmp, PUBLICIST_ENV: path.join(tmp, 'none.env'), PUBLICIST_HOME: tmp, PUBLICIST_CACHE_DIR: tmp };
  const r = spawnSync(process.execPath, [path.join(ROOT, 'modules/voice/speak.mjs'), '--client', 'example', '--text', 'We sold $2M of plants. Price the bundle.', '--dry-run'], { env, encoding: 'utf8' });
  fs.rmSync(tmp, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /two million dollars/);
  assert.match(r.stdout, /dry run: nothing sent/);
});

function require_md5(t) { return crypto.createHash('md5').update(String(t)).digest('hex'); }
