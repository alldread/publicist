#!/usr/bin/env node
/**
 * speak.mjs: the person's spoken voice through ElevenLabs text to speech.
 *
 *   node speak.mjs --client <slug> --text "..." --out voice.mp3 [--dry-run]
 *   node speak.mjs --client <slug> --file script.txt --out voice.mp3 [--dry-run]
 *
 * The voice is the one named in brand.yaml (voice.elevenlabs.voice_id_env holds the NAME of the env variable with
 * the ElevenLabs voice id; the key is ELEVENLABS_API_KEY). Long text is cut at sentence ends into pieces of about
 * 2,500 characters and stitched with ElevenLabs request stitching (previous_request_ids), so the read flows as one.
 * Money and multiples are said as words first ("$2M" -> "two million dollars"; spoken.mjs).
 *
 * --dry-run needs no key and touches no network: it prints the pieces and the character count (ElevenLabs bills by
 * characters) and writes nothing. Markdown headings and [CUE: ...] lines are dropped before speaking.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getKey, requireKey, loadProject, projectGet, projectKey, tool, wantsHelp } from '../../lib/env.mjs';
import { speakable } from './spoken.mjs';

const API = 'https://api.elevenlabs.io/v1/text-to-speech';

/** Only the words to be said: no headings, cue lines, list markers, bold or links. */
export function speechText(md) {
  return String(md)
    .split('\n')
    .filter((l) => !/^\s*#/.test(l) && !/^\s*\[[^\]]*\]\s*$/.test(l) && !/^\s*\[[A-Z][A-Z0-9 _-]{1,30}:/.test(l) && !/^\s*(>|\||```|<!--|-{3,})/.test(l))
    .map((l) => l.replace(/^\s*([-*+]|\d+[.)])\s+/, '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Pieces of at most `max` characters, cut at paragraph ends, then sentence ends, never inside a word. */
export function chunkText(text, max = 2500) {
  const out = [];
  let cur = '';
  const push = () => { if (cur.trim()) out.push(cur.trim()); cur = ''; };
  const sentences = String(text).split(/(?<=[.!?]["”’)]?)\s+|\n{2,}/).filter((s) => s.trim());
  for (let s of sentences) {
    while (s.length > max) {                                  // one very long sentence: cut at the last space
      const cut = s.lastIndexOf(' ', max);
      push(); out.push(s.slice(0, cut > 0 ? cut : max).trim()); s = s.slice(cut > 0 ? cut + 1 : max);
    }
    if (cur && (cur.length + 1 + s.length) > max) push();
    cur += (cur ? ' ' : '') + s.trim();
  }
  push();
  return out;
}

export function voiceSettings(project) {
  const e = projectGet(project, 'voice.elevenlabs', {}) || {};
  return {
    voiceIdEnv: e.voice_id_env || null,
    model: e.model || 'eleven_multilingual_v2',
    format: e.output_format || 'mp3_44100_128',
    settings: {
      stability: e.stability ?? 0.45,
      similarity_boost: e.similarity_boost ?? 0.9,
      style: e.style ?? 0.15,
      use_speaker_boost: e.speaker_boost !== false,
    },
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const val = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null; };
  if (wantsHelp()) { console.log('usage: speak.mjs --client <slug> (--text "..." | --file f) --out voice.mp3 [--dry-run]'); return; }
  const dry = argv.includes('--dry-run');
  const project = await loadProject();
  const vs = voiceSettings(project);
  const raw = val('text') || (val('file') ? fs.readFileSync(val('file'), 'utf8') : '');
  if (!raw.trim()) throw new Error('give the words with --text "..." or --file <file>');
  const text = speakable(speechText(raw));
  const pieces = chunkText(text);
  const chars = pieces.reduce((n, p) => n + p.length, 0);
  console.error(`[speak] ${pieces.length} piece${pieces.length > 1 ? 's' : ''}, ${chars} characters, model ${vs.model}, voice from ${vs.voiceIdEnv || '(voice.elevenlabs.voice_id_env is not set)'}`);
  if (dry) {
    pieces.forEach((p, i) => console.log(`--- piece ${i + 1} (${p.length} characters)\n${p}`));
    console.log(`dry run: nothing sent. A real run uses about ${chars} ElevenLabs characters from your plan.`);
    return;
  }
  const out = val('out');
  if (!out) throw new Error('name the audio file to write with --out <file.mp3>');
  if (!vs.voiceIdEnv) throw new Error('brand.yaml has no voice.elevenlabs.voice_id_env (the NAME of the env variable that holds the ElevenLabs voice id)');
  const voiceId = projectKey(project, 'voice.elevenlabs.voice_id_env');
  if (!voiceId) throw new Error(`${vs.voiceIdEnv} is not set in the env file (the ElevenLabs voice id for this brand)`);
  const key = requireKey('ELEVENLABS_API_KEY');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-speak-'));
  const ids = [], files = [];
  try {
    for (const [i, piece] of pieces.entries()) {
      const res = await fetch(`${API}/${encodeURIComponent(voiceId)}?output_format=${encodeURIComponent(vs.format)}`, {
        method: 'POST',
        headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
        body: JSON.stringify({ text: piece, model_id: vs.model, voice_settings: vs.settings, previous_request_ids: ids.slice(-3) }),
        signal: AbortSignal.timeout(180000),
      });
      if (!res.ok) throw new Error(`ElevenLabs answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const rid = res.headers.get('request-id');
      if (rid) ids.push(rid);
      const f = path.join(tmp, `piece-${String(i).padStart(3, '0')}.mp3`);
      fs.writeFileSync(f, Buffer.from(await res.arrayBuffer()));
      files.push(f);
      console.error(`[speak] piece ${i + 1}/${pieces.length} done`);
    }
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    if (files.length === 1) fs.copyFileSync(files[0], out);
    else {
      const list = path.join(tmp, 'list.txt');
      fs.writeFileSync(list, files.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'));
      const r = spawnSync(tool('ffmpeg'), ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', out], { encoding: 'utf8' });
      if (r.status !== 0) fs.writeFileSync(out, Buffer.concat(files.map((f) => fs.readFileSync(f))));   // mp3 frames join cleanly without ffmpeg too
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  console.log(path.resolve(out));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main().catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
