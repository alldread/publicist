#!/usr/bin/env node
// voice-video.mjs: a video's full read in the brand's own ElevenLabs voice. Money as words (modules/voice/spoken.mjs),
// chunks under 4,500 characters at paragraph breaks, stitched with previous_request_ids so the delivery carries across
// chunks.
//   node voice-video.mjs <videoDir> --client <slug> [--script <file>] [--voice-id <id>] [--model eleven_v3]
//        [--settings '<json>'] [--dry-run]                                            -> <videoDir>/animatic/voice.mp3
// The voice: --voice-id, else the env variable that brand.yaml voice.elevenlabs.voice_id_env names (a voice id is not a
// secret, but it stays out of brand.yaml like every id). The key: ELEVENLABS_API_KEY. --dry-run prints what would be
// read and its length, and calls nothing (ElevenLabs charges by the character).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { spokenParagraphs } from './yt-animatic.mjs';
import { speakable } from '../../voice/spoken.mjs';
import { requireKey, getKey, tool, wantsHelp, clientSlug, loadProject, projectKey } from '../../../lib/env.mjs';

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
const USAGE = 'usage: voice-video.mjs <videoDir> --client <slug> [--script <file>] [--voice-id <id>] [--model eleven_v3] [--dry-run]';
if (wantsHelp(argv)) { console.log(USAGE); process.exit(0); }
const dir = argv[0] && !argv[0].startsWith('--') ? path.resolve(argv[0]) : null;
if (!dir) { console.error(USAGE); process.exit(2); }

const die = (m) => { console.error(`[voice] ${m}`); process.exit(1); };
const planFile = path.join(dir, 'plan.json');
const script = flag('script') ? path.resolve(flag('script')) : fs.existsSync(planFile) ? path.resolve(dir, JSON.parse(fs.readFileSync(planFile, 'utf8')).script) : null;
if (!script || !fs.existsSync(script)) die('no script: pass --script <file>, or write plan.json {"script": "<path>"} in the video folder');
const paras = spokenParagraphs(fs.readFileSync(script, 'utf8')).map(speakable);
const chunks = []; let cur = '';
for (const p of paras) { if (cur && cur.length + p.length + 2 > 4500) { chunks.push(cur); cur = p; } else cur = cur ? `${cur}\n\n${p}` : p; }
if (cur) chunks.push(cur);
const chars = chunks.join('').length;
if (!chars) die('the script has no spoken words (the read starts at a "## HOOK" heading)');
if (argv.includes('--dry-run')) { console.log(`would read ${chars} characters in ${chunks.length} chunk(s); nothing called`); process.exit(0); }

const slug = clientSlug(argv);
const project = slug ? await loadProject(slug) : null;
const vid = flag('voice-id') || (project ? projectKey(project, 'voice.elevenlabs.voice_id_env') : '') || getKey('ELEVENLABS_VOICE_ID');
if (!vid) die('no voice: pass --voice-id, or set brand.yaml voice.elevenlabs.voice_id_env to the name of the env variable holding the voice id');
const K = requireKey('ELEVENLABS_API_KEY');
const model = flag('model', getKey('ELEVENLABS_MODEL', 'eleven_v3'));
const vs = JSON.parse(flag('settings', '{"stability":0.3,"similarity_boost":0.9,"style":0.2,"use_speaker_boost":true}'));
const A = path.join(dir, 'animatic'); fs.mkdirSync(A, { recursive: true });
const parts = []; const ids = [];
for (const [i, text] of chunks.entries()) {
  const body = { text, model_id: model, voice_settings: vs, previous_request_ids: ids.slice(-3) };
  if (i < chunks.length - 1) body.next_text = chunks[i + 1].slice(0, 300);
  const call = (b) => fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(vid)}?output_format=mp3_44100_128`, { method: 'POST', headers: { 'xi-api-key': K, 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  let r = await call(body);
  // a model that does not take request stitching gets the plain request
  if (r.status === 400) { const { previous_request_ids, next_text, ...plain } = body; r = await call(plain); }
  if (!r.ok) die(`chunk ${i}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  const rid = r.headers.get('request-id'); if (rid) ids.push(rid);
  const f = path.join(A, `el-${String(i).padStart(2, '0')}.mp3`);
  fs.writeFileSync(f, Buffer.from(await r.arrayBuffer())); parts.push(f);
  console.error(`chunk ${i + 1}/${chunks.length}`);
}
const list = path.join(A, 'el-list.txt');
fs.writeFileSync(list, parts.map((p) => `file '${p}'`).join('\n'));
execFileSync(tool('ffmpeg'), ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-ac', '1', '-ar', '44100', '-b:a', '128k', path.join(A, 'voice.mp3')]);
for (const p of [...parts, list]) fs.rmSync(p, { force: true });
console.log(path.join(A, 'voice.mp3'), chunks.length, 'chunks', chars, 'characters');
