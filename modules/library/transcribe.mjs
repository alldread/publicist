#!/usr/bin/env node
/**
 * transcribe.mjs: a timed transcript of any video or audio file.
 *
 *   node transcribe.mjs <media> [--engine openai|groq|local|sidecar] [--format timed|srt|vtt|json] [--out f]
 *                       [--prompt "names and terms"] [--client <slug>] [--dry-run]
 *
 * Engines:
 *   openai    OpenAI whisper-1 (OPENAI_API_KEY), about $0.006 a minute. The default when the key is set.
 *   groq      Groq whisper-large-v3-turbo (GROQ_API_KEY), about $0.04 an hour. Fast and cheap.
 *   local     whisper.cpp on this computer (WHISPER_CPP_BIN, default whisper-cli; WHISPER_CPP_MODEL = the .bin model
 *             file). Free, slower; runs on a GPU box too if you install it there.
 *   sidecar   a transcript you already have beside the file: same name with .srt, .vtt or .transcript.json. Free.
 * Long files are cut into 10 minute pieces with 5 seconds of overlap on each side and stitched back without doubles.
 * The vocabulary prompt (brand.yaml library.vocabulary) teaches the transcriber the names and terms the person uses.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getKey, tool, wantsHelp, clientSlug, loadProject, projectGet } from '../../lib/env.mjs';

export const ENGINES = {
  openai: { url: 'https://api.openai.com/v1/audio/transcriptions', model: 'whisper-1', key: 'OPENAI_API_KEY', perMin: 0.006 },
  groq: { url: 'https://api.groq.com/openai/v1/audio/transcriptions', model: 'whisper-large-v3-turbo', key: 'GROQ_API_KEY', perMin: 0.04 / 60 },
  local: { perMin: 0 },
  sidecar: { perMin: 0 },
};
export const CHUNK_S = 600, OVERLAP_S = 5;

export function defaultEngine() {
  const e = getKey('LIBRARY_TRANSCRIBE_ENGINE');
  if (e) return e;
  if (getKey('OPENAI_API_KEY')) return 'openai';
  if (getKey('GROQ_API_KEY')) return 'groq';
  return 'local';
}

// ---------------------------------------------------------------- formats (pure)
const pad = (n, w = 2) => String(n).padStart(w, '0');
export function clock(t, sep = '.') {
  const ms = Math.round(t * 1000);
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}${sep}${pad(ms % 1000, 3)}`;
}
const toSecs = (s) => { const m = String(s).trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/); return m ? (+(m[1] || 0)) * 3600 + +m[2] * 60 + +m[3] + (m[4] ? +`0.${m[4].padEnd(3, '0')}` : 0) : null; };

/** SRT or WebVTT text -> [{start, end, text}]. */
export function parseCaptions(text) {
  const out = [];
  for (const block of String(text).replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.split('\n').filter((l) => l.trim() && l.trim() !== 'WEBVTT' && !/^NOTE\b/.test(l));
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->').map((x) => toSecs(x.trim().split(/\s+/)[0]));
    const body = lines.slice(i + 1).join(' ').replace(/<[^>]+>/g, '').trim();
    if (a != null && b != null && body) out.push({ start: a, end: b, text: body });
  }
  return out;
}
export const toSrt = (segs) => segs.map((s, i) => `${i + 1}\n${clock(s.start, ',')} --> ${clock(s.end, ',')}\n${s.text}\n`).join('\n');
export const toVtt = (segs) => `WEBVTT\n\n${segs.map((s, i) => `${i + 1}\n${clock(s.start)} --> ${clock(s.end)}\n${s.text}\n`).join('\n')}`;
export const toTimed = (segs) => segs.map((s) => { const t = Math.floor(s.start); return `[${t >= 3600 ? `${Math.floor(t / 3600)}:${pad(Math.floor(t / 60) % 60)}` : Math.floor(t / 60)}:${pad(t % 60)}] ${s.text}`; }).join('\n');

/** The transcript already beside a media file, if any. */
export function sidecarFor(media) {
  const stem = media.replace(/\.[^./\\]+$/, '');
  for (const ext of ['.transcript.json', '.srt', '.vtt']) if (fs.existsSync(stem + ext)) return stem + ext;
  return null;
}
export function readSidecar(file) {
  if (file.endsWith('.json')) { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return (Array.isArray(j) ? j : j.segments || []).map((s) => ({ start: +s.start, end: +s.end, text: String(s.text).trim() })); }
  return parseCaptions(fs.readFileSync(file, 'utf8'));
}

/** API pieces: [0, 605) then [i*600-5, i*600+605): every seam has 5 s of context on both sides. */
export function chunkPlan(duration) {
  const n = Math.max(1, Math.ceil((duration - 2 * OVERLAP_S) / CHUNK_S));
  return Array.from({ length: n }, (_, i) => {
    const start = i === 0 ? 0 : i * CHUNK_S - OVERLAP_S;
    const end = Math.min(duration, (i + 1) * CHUNK_S + OVERLAP_S);
    return { i, start, len: end - start, owns: [i * CHUNK_S, i === n - 1 ? Infinity : (i + 1) * CHUNK_S] };
  });
}
/** Each piece owns [B_i, B_i+1); a line belongs to the piece that owns its start, so the overlap never doubles. */
export function stitchChunks(results) {
  const segs = [];
  for (const r of results) for (const s of r.segments || []) {
    const start = +(s.start + r.start).toFixed(3), end = +(s.end + r.start).toFixed(3);
    const text = String(s.text || '').trim();
    if (!text || start < r.owns[0] - 1e-6 || start >= r.owns[1] - 1e-6) continue;
    segs.push({ start, end: Math.max(end, start + 0.2), text });
  }
  return segs.sort((a, b) => a.start - b.start);
}

// ---------------------------------------------------------------- engines
function ff(args) { return spawnSync(tool('ffmpeg'), ['-nostdin', '-y', '-v', 'error', ...args], { encoding: 'utf8', maxBuffer: 1e8 }); }
export function probeDuration(file) {
  const r = spawnSync(tool('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  return parseFloat(r.stdout) || 0;
}

async function apiOnce(file, engine, { prompt, key }) {
  const E = ENGINES[engine];
  let last = null;
  for (let attempt = 1; attempt <= 5; attempt++) {
    const fd = new FormData();
    fd.append('file', new Blob([fs.readFileSync(file)]), path.basename(file));
    fd.append('model', E.model);
    fd.append('response_format', 'verbose_json');
    fd.append('language', getKey('LIBRARY_LANGUAGE', 'en'));
    if (prompt) fd.append('prompt', String(prompt).slice(0, 800));
    try {
      const res = await fetch(E.url, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: fd, signal: AbortSignal.timeout(10 * 60000) });
      if (res.ok) return ((await res.json()).segments || []).map((s) => ({ start: s.start, end: s.end, text: String(s.text).trim(), no_speech: s.no_speech_prob }));
      const body = (await res.text()).slice(0, 200);
      if ([400, 401, 403, 413].includes(res.status)) throw Object.assign(new Error(`${engine} HTTP ${res.status}: ${body}`), { final: true });
      last = new Error(`${engine} HTTP ${res.status}: ${body}`);
    } catch (e) { if (e.final) throw e; last = e; }
    await new Promise((r) => setTimeout(r, 2000 * 2 ** (attempt - 1)));
  }
  throw last || new Error('transcription failed');
}

function localOnce(wav, { prompt }) {
  const bin = getKey('WHISPER_CPP_BIN', 'whisper-cli');
  const model = getKey('WHISPER_CPP_MODEL');
  if (!model) throw new Error('the local engine needs WHISPER_CPP_MODEL (the path of a whisper.cpp .bin model) in the env file');
  const base = wav.replace(/\.wav$/, '');
  const args = ['-m', model, '-f', wav, '-oj', '-of', base, '-l', getKey('LIBRARY_LANGUAGE', 'en')];
  if (prompt) args.push('--prompt', String(prompt).slice(0, 800));
  const r = spawnSync(bin, args, { encoding: 'utf8', maxBuffer: 1e8 });
  if (r.status !== 0) throw new Error(`whisper.cpp stopped: ${(r.stderr || r.error?.message || '').trim().split('\n').slice(-2).join(' ')}`);
  const j = JSON.parse(fs.readFileSync(`${base}.json`, 'utf8'));
  return (j.transcription || []).map((s) => ({ start: s.offsets.from / 1000, end: s.offsets.to / 1000, text: String(s.text).trim() })).filter((s) => s.text);
}

/**
 * One file of any length -> [{start, end, text}]. Audio is taken out as 16 kHz mono first (wav16 may hand in a ready
 * one). API engines get 10 minute mp3 pieces; local gets the whole wav.
 */
export async function transcribeFile(media, { engine = defaultEngine(), prompt = '', wav16 = null, duration = null } = {}) {
  if (engine === 'sidecar') {
    const sc = sidecarFor(media);
    if (!sc) throw new Error(`no transcript beside ${path.basename(media)} (.srt, .vtt or .transcript.json)`);
    return readSidecar(sc);
  }
  if (!ENGINES[engine]) throw new Error(`unknown engine "${engine}" (openai, groq, local, sidecar)`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-tx-'));
  try {
    let wav = wav16;
    if (!wav) {
      wav = path.join(tmp, 'audio.wav');
      const r = ff(['-i', media, '-map', '0:a:0', '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav]);
      if (r.status !== 0) throw new Error(`ffmpeg could not read the audio: ${(r.stderr || '').trim().slice(0, 200)}`);
    }
    if (engine === 'local') return localOnce(wav, { prompt });
    const key = getKey(ENGINES[engine].key);
    if (!key) throw new Error(`${ENGINES[engine].key} is not set (or use --engine local or sidecar)`);
    const dur = duration || probeDuration(wav);
    const plan = chunkPlan(dur);
    const results = [];
    for (const c of plan) {
      const piece = path.join(tmp, `piece-${pad(c.i, 3)}.mp3`);
      const r = ff(['-ss', String(c.start), '-t', String(c.len), '-i', wav, '-c:a', 'libmp3lame', '-b:a', '48k', '-ar', '16000', '-ac', '1', piece]);
      if (r.status !== 0) throw new Error(`ffmpeg piece ${c.i}: ${(r.stderr || '').trim().slice(0, 200)}`);
      results.push({ ...c, segments: await apiOnce(piece, engine, { prompt, key }) });
    }
    return stitchChunks(results);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

async function main() {
  const argv = process.argv.slice(2);
  const val = (n, d) => { const a = argv.find((x) => x.startsWith(`--${n}=`)); if (a) return a.slice(n.length + 3); const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
  const media = argv.find((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--') && !argv[i - 1].includes('=')));
  if (wantsHelp() || !media) { console.log('usage: transcribe.mjs <media> [--engine openai|groq|local|sidecar] [--format timed|srt|vtt|json] [--out f] [--prompt "..."] [--client slug] [--dry-run]'); process.exit(wantsHelp() ? 0 : 1); }
  if (!fs.existsSync(media)) throw new Error(`no such file: ${media}`);
  const engine = val('engine', defaultEngine());
  let prompt = val('prompt', '');
  if (!prompt && clientSlug()) prompt = projectGet(await loadProject(), 'library.vocabulary', '');
  if (argv.includes('--dry-run')) {
    const d = engine === 'sidecar' ? 0 : probeDuration(media);
    console.log(`${path.basename(media)}: ${Math.round(d / 60)} min with ${engine}, about $${((d / 60) * (ENGINES[engine]?.perMin || 0)).toFixed(3)}`);
    return;
  }
  const segs = await transcribeFile(media, { engine, prompt });
  const fmt = val('format', 'timed');
  const text = fmt === 'json' ? JSON.stringify(segs) : fmt === 'srt' ? toSrt(segs) : fmt === 'vtt' ? toVtt(segs) : toTimed(segs);
  const out = val('out');
  if (out) { fs.writeFileSync(out, text); console.log(out); } else console.log(text);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main().catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
