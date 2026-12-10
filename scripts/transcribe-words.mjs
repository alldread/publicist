#!/usr/bin/env node
/**
 * transcribe-words.mjs <audio> [--prompt "<context>"] [--language en]
 * Word level transcript through a Whisper API. Prints JSON [{word,start,end}].
 *
 * Reads OPENAI_API_KEY (and optionally GROQ_API_KEY as a fallback) from the social-machine env
 * file. Used for the clip captions: transcribing the exact clip audio guarantees sync.
 * --prompt biases the vocabulary (domain terms it would otherwise mishear); only the last
 * ~224 tokens of the prompt are used. The API refuses files over 25 MB, so a bigger file is
 * squeezed first (16 kHz mono speech, about 100 minutes fits) instead of failing. The times it
 * returns are unchanged: the squeeze keeps the length exactly.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { getKey, ENV_PATH, tool, wantsHelp } from '../lib/env.mjs';

const USAGE = 'usage: transcribe-words.mjs <audio> [--prompt "<context>"] [--language en]';
const args = process.argv.slice(2);
if (wantsHelp(args)) { console.log(USAGE); process.exit(0); }
function take(name) { const i = args.indexOf(`--${name}`); if (i === -1) return null; const v = args[i + 1]; args.splice(i, 2); return v; }
const prompt = take('prompt');
const language = take('language') || 'en';
const audio = args[0];
if (!audio || !fs.existsSync(audio)) { console.error(USAGE); process.exit(1); }

const keys = { OPENAI_API_KEY: getKey('OPENAI_API_KEY'), GROQ_API_KEY: getKey('GROQ_API_KEY') };
if (!keys.OPENAI_API_KEY && !keys.GROQ_API_KEY) { console.error(`no OPENAI_API_KEY or GROQ_API_KEY in ${ENV_PATH}`); process.exit(1); }

// Both Whisper services refuse a file over 25 MB. Anything bigger is re encoded as small speech audio
// (16 kHz mono, 32 kb/s: about 100 minutes in 25 MB) and that copy is sent instead.
const CAP = 25 * 1024 * 1024 - 64 * 1024;
let sendPath = audio, tmpDir = null;
if (fs.statSync(audio).size > CAP) {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-words-'));
  // mp3 first; a build of ffmpeg without the mp3 encoder falls back to AAC in an m4a, which Whisper also reads
  let r = null;
  for (const [name, codec] of [['speech.mp3', 'libmp3lame'], ['speech.m4a', 'aac']]) {
    sendPath = path.join(tmpDir, name);
    r = spawnSync(tool('ffmpeg'), ['-y', '-loglevel', 'error', '-i', audio, '-vn', '-ac', '1', '-ar', '16000', '-c:a', codec, '-b:a', '32k', sendPath], { encoding: 'utf8' });
    if (r.status === 0) break;
  }
  if (r.status !== 0) { console.error(`the audio is ${(fs.statSync(audio).size / 1048576).toFixed(1)} MB, over the 25 MB limit, and ffmpeg could not shrink it: ${(r.stderr || r.error?.message || '').trim().split('\n').pop()}`); process.exit(1); }
  const mb = fs.statSync(sendPath).size / 1048576;
  console.error(`audio was ${(fs.statSync(audio).size / 1048576).toFixed(1)} MB, over the 25 MB limit: sending a ${mb.toFixed(1)} MB speech copy instead`);
  if (fs.statSync(sendPath).size > CAP) { console.error(`even the speech copy is ${mb.toFixed(1)} MB (the recording is longer than about 100 minutes). Cut the range you need with ffmpeg first, then run this on that piece.`); fs.rmSync(tmpDir, { recursive: true, force: true }); process.exit(1); }
}
const buf = fs.readFileSync(sendPath);
if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });

async function transcribe(url, key, model) {
  const fd = new FormData();
  fd.append('file', new Blob([buf]), path.basename(sendPath));
  fd.append('model', model);
  fd.append('response_format', 'verbose_json');
  fd.append('timestamp_granularities[]', 'word');
  fd.append('language', language);
  if (prompt) fd.append('prompt', prompt);
  const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: fd });
  if (!res.ok) throw new Error(`${model} HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const d = await res.json();
  const raw = (d.words || []).map(w => ({ word: w.word, start: w.start, end: w.end }));
  return attachSymbols(raw, d.text || '');
}

// Whisper's word list strips punctuation and splits numbers ("50% of it" -> "50","of","it";
// "$1.1 billion" -> "1","1","billion"), which leaves captions without percent signs or
// decimals. Re attach them from the punctuated `text` by aligning its space separated tokens
// to the word list (a token may span up to four words). Sentence punctuation is dropped,
// symbols and inner number punctuation are kept.
function attachSymbols(words, text) {
  const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const display = t => t.replace(/^["'“”‘’(\[]+|["'“”‘’)\].,;:!?]+$/g, '');
  const toks = String(text).split(/\s+/).filter(Boolean);
  if (!toks.length || !words.length) return words;
  const out = []; let j = 0;
  for (const tok of toks) {
    const core = norm(tok); if (!core) continue;
    let merged = '', k = j, matched = false;
    while (k < words.length && k < j + 4) { merged += norm(words[k].word); k++; if (merged === core) { matched = true; break; } if (!core.startsWith(merged)) break; }
    if (matched) { out.push({ word: display(tok) || tok, start: words[j].start, end: words[k - 1].end }); j = k; }
    else if (j < words.length) { out.push(words[j]); j++; }
  }
  while (j < words.length) out.push(words[j++]);
  // sanity: if the alignment collapsed (far fewer words than whisper gave), keep the raw list
  return out.length >= words.length * 0.6 ? out : words;
}

// OpenAI whisper-1 is first: its word level timestamps are reliable, which is what karaoke
// captions need. Groq's whisper-large-v3 reads text better but its word timing degrades on
// longer audio (multi word blobs, dropped tails), so it is the fallback only.
const blobby = ws => ws.some(w => String(w.word).trim().split(/\s+/).length > 3);
let words = null;
if (keys.OPENAI_API_KEY) {
  try { words = await transcribe('https://api.openai.com/v1/audio/transcriptions', keys.OPENAI_API_KEY, 'whisper-1'); }
  catch (e) { console.error(`openai failed (${e.message.slice(0, 120)})${keys.GROQ_API_KEY ? ', falling back to Groq' : ''}`); }
}
if (!words && keys.GROQ_API_KEY) {
  try {
    words = await transcribe('https://api.groq.com/openai/v1/audio/transcriptions', keys.GROQ_API_KEY, 'whisper-large-v3'); // gitleaks:allow (a model name, not a key)
    if (blobby(words)) console.error('warning: groq word timing is blobby (multi word entries); caption sync may suffer');
  } catch (e) { console.error(e.message); }
}
if (!words) { console.error('no transcription backend succeeded'); process.exit(1); }
console.log(JSON.stringify(words));
