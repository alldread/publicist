// The training data, the GPU plumbing, the blind test and the spoken voice, all offline (no keys, no network, no GPU).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  destutter, cleanText, labelledTurns, voiceCheckedTurns, gatedTurns, cutPassages, buildPassages, keepPhrases,
  buildDataset, enoughVerdict, wc,
} from '../corpus.mjs';
import { settingsEnv, layout, detachedCommand } from '../train.mjs';
import { shuffled, styleStats, styleClassifier } from '../blind.mjs';
import { speechText, chunkText, voiceSettings } from '../speak.mjs';
import { template } from '../lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const fakeProject = (data = {}) => ({ slug: 'example', dir: '/tmp/x', data: { name: 'Alex Sample', ...data }, path: (n, fb) => path.join('/tmp/x', fb || n) });

// A sentence of ~13 words in their voice; `n` of them make a long turn.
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
  docs.push({ source: 'footage', doc: 'dup', turns: [{ text: talk(25, 0), dur: 90 }] }); // the same talk filmed twice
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
  const w = layout(p, { box: true, os: 'windows', workdir: 'D:\\SocialMachine\\' });
  assert.equal(w.root, 'D:/SocialMachine/voice/example');
  assert.match(detachedCommand(w, 'run-train.ps1'), /Win32_Process -MethodName Create .*D:\\SocialMachine\\voice\\example\\run-train\.ps1/);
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
  const env = { PATH: process.env.PATH, HOME: tmp, SOCIAL_MACHINE_ENV: path.join(tmp, 'none.env'), SOCIAL_MACHINE_HOME: tmp, SOCIAL_MACHINE_CACHE_DIR: tmp };
  const r = spawnSync(process.execPath, [path.join(ROOT, 'modules/voice/speak.mjs'), '--client', 'example', '--text', 'We sold $2M of plants. Price the bundle.', '--dry-run'], { env, encoding: 'utf8' });
  fs.rmSync(tmp, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /two million dollars/);
  assert.match(r.stdout, /dry run: nothing sent/);
});

import crypto from 'node:crypto';
function require_md5(t) { return crypto.createHash('md5').update(String(t)).digest('hex'); }
