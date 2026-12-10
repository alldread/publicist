#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { planScript, planScenes, words as normWords } from './yt-graphics-core.mjs';
import { speakable } from '../../voice/spoken.mjs';
import { toKit, planCamera } from './yt-kit-map.mjs';
import { getKey, requireKey, tool, PLUGIN_ROOT, wantsHelp } from '../../../lib/env.mjs';
import { studioRender, STUDIO } from '../lib/studio.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0];
const dir = path.resolve(argv[1] || '.');
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i < 0 ? d : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true); };
const take = flag('take') && flag('take') !== true ? path.resolve(flag('take')) : null;
const A = path.join(dir, 'animatic');
const ART = path.join(dir, 'art');
const CUT = path.join(ART, 'cut');
const BG = path.join(ART, 'bg', 'room.png');
const say = (m) => process.stderr.write(`[animatic] ${m}\n`);

export function spokenParagraphs(md) {
  const out = [];
  let on = false;
  for (const raw of String(md).split('\n')) {
    const line = raw.trim();
    if (/^##\s+HOOK/i.test(line)) { on = true; continue; }
    if (/^##\s+(SKELETON|DESCRIPTION|Editor Notes)/i.test(line)) { on = false; continue; }
    if (!on || !line || /^(#|>|\[|---)/.test(line)) continue;
    out.push(line.replace(/\*\*[^*]+:\*\*\s*/g, '').replace(/\*\*/g, '').replace(/\*/g, ''));
  }
  return out;
}

export function align(scriptWords, heard) {
  const H = heard.map((h) => ({ w: normWords(h.word)[0] || '', t: h.start }));
  const T = new Array(scriptWords.length).fill(null);
  let j = 0;
  for (let i = 0; i < scriptWords.length && j < H.length; i++) {
    if (scriptWords[i] === H[j].w) { T[i] = H[j].t; j++; continue; }
    let found = -1;
    for (let k = 1; k <= 8 && j + k < H.length; k++) if (H[j + k].w === scriptWords[i]) { found = j + k; break; }
    if (found >= 0) { T[i] = H[found].t; j = found + 1; continue; }
    let skip = -1;
    for (let k = 1; k <= 6 && i + k < scriptWords.length; k++) if (scriptWords[i + k] === H[j].w) { skip = k; break; }
    if (skip >= 0) { i += skip - 1; continue; }
    T[i] = H[j].t; j++;
  }
  const endT = heard.length ? heard[heard.length - 1].end : 0;
  let last = -1;
  for (let i = 0; i < T.length; i++) {
    if (T[i] != null) { last = i; continue; }
    let n = i; while (n < T.length && T[n] == null) n++;
    const t0 = last >= 0 ? T[last] : 0, t1 = n < T.length ? T[n] : endT;
    for (let m = i; m < n; m++) T[m] = t0 + (t1 - t0) * ((m - last) / Math.max(1, n - last));
    i = n - 1;
  }
  return T;
}

export function poseList(cut = CUT) {
  return fs.existsSync(cut) ? fs.readdirSync(cut).filter((f) => /\.png$/i.test(f)).map((f) => f.replace(/\.png$/i, '')).sort() : [];
}
export function poseFor(text, prev, n, set = poseList()) {
  const opts = set.filter((p) => p !== prev);
  const pool = opts.length ? opts : set;
  if (!pool.length) throw new Error(`no poses in ${CUT}: make them with art.mjs sketch, or put cut out PNGs of the speaker there`);
  return pool[n % pool.length];
}

export function sceneSketch(starts, scenes, heard, end, dir) {
  const resolve = (n, seen = []) => {
    if (seen.includes(String(n))) throw new Error(`scenes.json: same cycle ${[...seen, n].join(' -> ')}`);
    const s = scenes[n];
    if (!s) throw new Error(`scenes.json: missing scene ${n}`);
    const out = s.same != null ? { ...resolve(s.same, [...seen, String(n)]), ...s } : s;
    if (!out.bg || !Array.isArray(out.poses)) throw new Error(`scenes.json: scene ${n} needs bg and poses`);
    return out;
  };
  if (!starts.length) throw new Error('scenes.json exists but the read has no SCENE lines');
  const asset = (p) => path.resolve(dir, p);
  const bgs = [], poses = [];
  for (const [i, s] of starts.entries()) {
    const scene = resolve(s.n);
    const t0 = i ? s.t0 : 0, t1 = starts[i + 1]?.t0 ?? end;
    bgs.push({ src: asset(scene.bg), t0, t1 });
    if (!scene.poses.length || t1 <= t0) continue;
    let start = t0, n = 0;
    const cut = (stop) => {
      const src = asset(scene.poses[n++ % scene.poses.length]);
      poses.push({ src, t0: +start.toFixed(2), t1: +stop.toFixed(2), flip: false, ...scene.pose });
      start = stop;
    };
    for (const [j, h] of heard.entries()) {
      if (h.end <= start || h.start >= t1) continue;
      const next = heard[j + 1];
      if (!next || next.start >= t1) break;
      const held = h.end - start;
      if ((next.start - h.end >= 0.3 && held >= 3.5) || held >= 7) cut(next.start);
    }
    if (start < t1) cut(t1);
  }
  return { kind: 'sketch', bgs, poses };
}

async function voice() {
  const md = fs.readFileSync(scriptOf(), 'utf8');
  const paras = spokenParagraphs(md).map(speakable);
  const chunks = [];
  let cur = '';
  for (const p of paras) { if (cur && (cur + '\n\n' + p).length > 2800) { chunks.push(cur); cur = p; } else cur = cur ? `${cur}\n\n${p}` : p; }
  if (cur) chunks.push(cur);
  const chars = chunks.join('').length;
  if (argv.includes('--dry-run')) { console.log(`would read ${chars} characters in ${chunks.length} part(s) with the OpenAI voice "${flag('voice', 'ash')}"; nothing called`); return; }
  const k = requireKey('OPENAI_API_KEY');
  fs.mkdirSync(A, { recursive: true });
  const parts = [];
  for (const [i, text] of chunks.entries()) {
    const f = path.join(A, `voice-${String(i).padStart(2, '0')}.mp3`);
    if (!fs.existsSync(f)) {
      const r = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST', headers: { Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: getKey('ANIMATIC_TTS_MODEL', 'gpt-4o-mini-tts'), voice: flag('voice', 'ash'), response_format: 'mp3', input: text,
          instructions: getKey('ANIMATIC_TTS_STYLE', 'A confident storyteller talking to one person across a desk. Warm, conversational, real energy on the numbers and the punchlines, natural pauses between thoughts.') }),
      });
      if (!r.ok) throw new Error(`TTS ${r.status}: ${(await r.text()).slice(0, 300)}`);
      fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
    }
    parts.push(f);
    say(`voice part ${i + 1}/${chunks.length}`);
  }
  const list = path.join(A, 'voice-list.txt');
  fs.writeFileSync(list, parts.map((p) => `file '${p}'`).join('\n'));
  execFileSync(tool('ffmpeg'), ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-ac', '1', '-ar', '44100', '-b:a', '96k', path.join(A, 'voice.mp3')]);
  for (const p of parts) fs.rmSync(p);
  fs.rmSync(list);
  console.log(`voice: ${path.join(A, 'voice.mp3')}`);
}

function plan() {
  const f = path.join(dir, 'plan.json');
  if (!fs.existsSync(f)) throw new Error(`no ${f}: write {"script": "<path to the script>"} there, or pass --script <file>`);
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}
function scriptOf() { return flag('script') && flag('script') !== true ? path.resolve(flag('script')) : path.resolve(dir, plan().script); }

function words() {
  let audio = path.join(A, 'voice.mp3');
  if (take) { audio = path.join(A, 'take-audio.mp3'); execFileSync(tool('ffmpeg'), ['-v', 'error', '-y', '-i', take, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '48k', audio]); }
  if (!fs.existsSync(audio)) throw new Error(`no ${path.basename(audio)} yet: run the voice step (or voice-video.mjs) first`);
  const terms = [...new Set((fs.readFileSync(scriptOf(), 'utf8').match(/\b[A-Z][A-Za-z0-9]{2,}\b/g) || []))].slice(0, 40).join(', ');
  const out = execFileSync(process.execPath, [path.join(PLUGIN_ROOT, 'scripts', 'transcribe-words.mjs'), audio, '--prompt', terms], { maxBuffer: 64 << 20 }).toString();
  const w = JSON.parse(out.slice(out.indexOf('[')));
  fs.writeFileSync(path.join(A, take ? 'take-words.json' : 'words.json'), JSON.stringify(w));
  console.log(`words: ${w.length}`);
}

function build() {
  const md = fs.readFileSync(scriptOf(), 'utf8');
  const p = planScript(md);
  const heard = JSON.parse(fs.readFileSync(path.join(A, take ? 'take-words.json' : 'words.json'), 'utf8'));
  const T = align(p.words, heard);
  const end = heard.length ? heard[heard.length - 1].end + 1.5 : p.total;
  const at = (w) => T[Math.min(Math.max(0, w), T.length - 1)];
  const cues = p.cues.map((c) => {
    const t0 = +at(c.w0).toFixed(2);
    const fix = (list) => list && list.map((it) => (it.w != null ? { ...it, at: +Math.max(0.2, at(it.w) - t0).toFixed(2) } : it));
    const out = { ...c, t0, items: fix(c.items), rows: fix(c.rows) };
    const last = Math.max(0, ...(out.items || out.rows || []).map((x) => x.at));
    if (out.items || out.rows) out.duration = +Math.max(c.duration, last + 1.8).toFixed(2);
    return out;
  });
  const order = [...cues].sort((a, b) => a.t0 - b.t0);
  for (let i = 0; i < order.length; i++) {
    const a = order[i], b = order.slice(i + 1).find((x) => x.placement === a.placement || x.placement === 'full' || a.placement === 'full');
    if (b && a.t0 + a.duration > b.t0 - 0.1) a.duration = +Math.max(1.0, b.t0 - a.t0 - 0.1).toFixed(2);
  }
  const poses = [];
  const sf = path.join(dir, 'scenes.json');
  const scenes = !take && fs.existsSync(sf) ? JSON.parse(fs.readFileSync(sf, 'utf8')) : null;
  if (!take && !scenes) {
    let start = 0, prev = null, n = 0, text = '';
    for (const [i, h] of heard.entries()) {
      text += ` ${h.word}`;
      const lastWord = i === heard.length - 1;
      const pause = lastWord ? 0 : heard[i + 1].start - h.end;
      const held = h.end - start;
      if ((pause >= 0.3 && held >= 3.5) || held >= 7 || lastWord) {
        const t1 = lastWord ? end : heard[i + 1].start;
        const pose = poseFor(text, prev, n++);
        poses.push({ pose, t0: +start.toFixed(2), t1: +t1.toFixed(2) });
        prev = pose; start = t1; text = '';
      }
    }
  }
  const tag = String(flag('tag', 'TEMP VOICE'));
  const props = { fps: 30, duration: +end.toFixed(2), cues, poses, tag: take ? '' : tag.startsWith('SKETCH PREVIEW') ? tag : `SKETCH PREVIEW · ${tag}` };
  if (scenes) props.base = sceneSketch(planScenes(md).map((s) => ({ n: s.n, t0: +at(s.at).toFixed(2) })), scenes.scenes || scenes, heard, props.duration, dir);
  if (argv.includes('--kit')) {
    const kf = path.join(dir, 'kit.json');
    const icf = path.join(dir, 'icons.json');
    props.kitCues = toKit(cues, { dir, kit: fs.existsSync(kf) ? JSON.parse(fs.readFileSync(kf, 'utf8')) : {}, icons: fs.existsSync(icf) ? JSON.parse(fs.readFileSync(icf, 'utf8')) : [] });
    props.camera = planCamera(props.kitCues, heard, end);
    props.cues = [];
    console.log(`kit: ${props.kitCues.length} pieces, ${props.camera.zoom.length / 2} punch ins, ${props.camera.shift.filter((k) => k.v).length} slides aside`);
  }
  fs.writeFileSync(path.join(A, take ? 'take-props.json' : 'props.json'), JSON.stringify(props, null, 1));
  console.log(`timeline: ${(end / 60).toFixed(1)} min, ${cues.length} cues, ${(props.base?.poses || poses).length} drawing changes, ${heard.length} words heard`);
}

async function render() {
  const props = JSON.parse(fs.readFileSync(path.join(A, take ? 'take-props.json' : 'props.json'), 'utf8'));
  const file = (p) => (path.isAbsolute(p) || /^(kit|sfx|fonts)\//.test(p) ? p : path.join(dir, p));
  const seconds = Number(flag('seconds', 0)) || 0;
  const duration = seconds ? Math.min(seconds, props.duration) : props.duration;
  const inputProps = {
    slug: `animatic-${path.basename(dir)}`.replace(/[^a-z0-9_-]+/gi, '-'),
    fps: props.fps, duration, tag: props.tag,
    audio: take ? '' : path.join(A, 'voice.mp3'),
    base: take ? { kind: 'video', src: take } : props.base?.kind === 'sketch' ? {
      ...props.base, bgs: props.base.bgs.filter((q) => q.t0 < duration),
      poses: props.base.poses.filter((q) => q.t0 < duration),
    } : { kind: 'sketch', bg: BG, poses: props.poses.filter((q) => q.t0 < duration).map((q) => ({ src: path.join(CUT, `${q.pose}.png`), t0: q.t0, t1: q.t1 })) },
    cues: props.cues.filter((c) => c.t0 < duration).map((c) => ({ ...c, fps: 30, src: c.src ? file(c.src) : undefined })),
    kitCues: (props.kitCues || []).filter((c) => c.t0 < duration).map((c) => {
      if (!c.data) return c;
      const data = { ...c.data };
      for (const k of ['src', 'crt', 'crtPage']) if (data[k]) data[k] = file(data[k]);
      if (c.kind === 'wall' && data.thumbDir) data.thumbDir = file(data.thumbDir);
      if (Array.isArray(data.items)) data.items = data.items.map((it) => (it && it.src ? { ...it, src: file(it.src) } : it));
      return { ...c, data };
    }),
    camera: props.camera,
  };
  if (!take && !inputProps.base.bgs && !fs.existsSync(BG)) throw new Error(`no painted room at ${BG}: make one with art.mjs room <photo>, or put any 16:9 picture there`);
  if (argv.includes('--captions')) {
    const cf = [path.join(A, 'captions.json'), path.join(A, 'words.json')].find((x) => fs.existsSync(x));
    if (!cf) throw new Error('--captions needs animatic/captions.json or words.json');
    inputProps.captions = JSON.parse(fs.readFileSync(cf, 'utf8')).filter((w) => w.start < duration);
  }
  const over = flag('over') && flag('over') !== true ? path.resolve(flag('over')) : null;
  if (argv.includes('--base-only')) { inputProps.kitCues = []; inputProps.cues = []; }
  if (over) { inputProps.base = { kind: 'video', src: over, head: [0.5, 400 / 1080] }; inputProps.camera = { shift: [], zoom: [] }; }
  const name = path.basename(dir);
  const out = path.join(A, `${name}-${take ? 'assembled' : 'animatic'}${argv.includes('--base-only') ? '-base' : over ? '-final' : ''}${seconds ? `-first${seconds}s` : ''}.mp4`);
  const propsFile = path.join(A, 'render-props.json');
  fs.writeFileSync(propsFile, JSON.stringify(inputProps, null, 1));
  say(`rendering ${(duration / 60).toFixed(1)} min with the studio (${STUDIO})`);
  await studioRender(propsFile, { props: true, composition: 'Animatic', out, args: process.env.STUDIO_RENDER_GPU === '1' ? ['--gpu'] : [], onLine: (l) => { if (/^\[studio\]/.test(l)) say(l); } });
  if (take) muxTake(out);
  console.log(`rendered: ${out}`);
}

function muxTake(out) {
  const tmp = out.replace(/\.mp4$/, '.mux.mp4');
  execFileSync(tool('ffmpeg'), ['-v', 'error', '-y', '-i', out, '-i', take, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', tmp]);
  fs.renameSync(tmp, out);
}

const USAGE = 'usage: yt-animatic.mjs voice|words|build|render|all <videoDir> [--take <video>] [--script f] [--kit] --client <slug>';
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (wantsHelp(argv) || !['voice', 'words', 'build', 'render', 'all'].includes(cmd)) { console.log(USAGE); process.exit(wantsHelp(argv) ? 0 : 2); }
  try {
    fs.mkdirSync(A, { recursive: true });
    if (cmd === 'voice' || (cmd === 'all' && !take && !fs.existsSync(path.join(A, 'voice.mp3')))) await voice();
    if (cmd === 'words' || cmd === 'all') words();
    if (cmd === 'build' || cmd === 'all') build();
    if (cmd === 'render' || cmd === 'all') await render();
  } catch (e) { console.error(`[animatic] ${e.message}`); process.exit(1); }
}
