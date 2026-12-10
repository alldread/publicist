#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';
import { PLUGIN_ROOT, cacheDir, tool, pythonBin, getKey, wantsHelp, clientSlug, loadProject } from '../../lib/env.mjs';
import { credibleList as credibleFor, isCredible, normalizeLook, speakerLine, extractPrompt as buildExtractPrompt, jsonOf, fixPackPath, packCuesFrom, mapTrackToInset } from './cues-core.mjs';

const SELF = path.dirname(fileURLToPath(import.meta.url));
const PLAN_CORE = pathToFileURL(path.join(PLUGIN_ROOT, 'modules', 'studio', 'src', 'plan-core.js')).href;
const VENV_PY = pythonBin();
const FFMPEG = tool('ffmpeg'), FFPROBE = tool('ffprobe');
const argv = process.argv.slice(2);
const USAGE = 'usage: context-cues.mjs --words <words.clip.json> --out <cues.json> [--base <base.mp4>] [--client <slug>] [--look fullframe|card|bars] [--track <json>|--no-track] [--urls <json>] [--pack <pack.json>] [--assets <dir>] [--max 6] [--text-cards] [--no-behind] [--no-support] [--no-camera] [--no-shoulder] [--matte-engine auto|sam|local] [--gemini-video]';
if (wantsHelp(argv)) { console.log(USAGE); process.exit(0); }
const CLIENT = clientSlug(argv);
const project = CLIENT ? await loadProject(CLIENT) : null;
const flag = (n, d) => { const i = argv.findIndex((x) => x === `--${n}` || x.startsWith(`--${n}=`)); if (i < 0) return d; const a = argv[i]; return a.includes('=') ? a.slice(n.length + 3) : (argv[i + 1] != null && !argv[i + 1].startsWith('--') ? argv[i + 1] : true); };
const has = (n) => argv.some((x) => x === `--${n}` || x.startsWith(`--${n}=`));
const log = (m) => process.stderr.write(`[cues] ${m}\n`);

const wordsFile = flag('words'), base = flag('base'), out = flag('out');
const PACK = flag('pack') ? String(flag('pack')) : null;
if (!wordsFile || !out) { console.error(USAGE); process.exit(1); }
const words = JSON.parse(fs.readFileSync(wordsFile, 'utf8')).filter((w) => Number.isFinite(w.start));
const MAX = Number(flag('max', 6));
const MIN_CONF = Number(flag('min-conf', 0.7));
const MODEL = String(flag('model', getKey('REEL_GEMINI_MODEL', 'gemini-3.8-flash')));
const assetsDir = String(flag('assets', path.join(cacheDir(CLIENT), 'cues', path.basename(out).replace(/\.cues\.json$/, ''))));
fs.mkdirSync(assetsDir, { recursive: true });
const urlMap = flag('urls') ? (fs.existsSync(String(flag('urls'))) ? JSON.parse(fs.readFileSync(String(flag('urls')), 'utf8')) : JSON.parse(String(flag('urls')))) : {};
const KEY = getKey('GEMINI_API_KEY');
const duration = words.length ? words[words.length - 1].end : 0;

const MODELS = [...new Set([MODEL, 'gemini-3.6-flash', 'gemini-2.5-flash'])];
let modelUsed = MODEL;
async function gemini(body, attempt = 1, mi = 0) {
  if (!KEY) throw new Error('no GEMINI_API_KEY in the env file (callouts need it; a proof pack does not)');
  const model = MODELS[mi];
  let res;
  try { res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) }); }
  catch (e) { if (attempt <= 2) { log(`${model} did not answer in 90 s; trying again`); return gemini(body, attempt + 1, mi); } if (mi + 1 < MODELS.length) { log(`${model} keeps timing out; trying ${MODELS[mi + 1]}`); return gemini(body, 1, mi + 1); } throw e; }
  if ((res.status === 429 || res.status >= 500) && attempt <= 2) { await new Promise((r) => setTimeout(r, (res.status === 429 ? 20000 : 4000) * attempt)); return gemini(body, attempt + 1, mi); }
  if (res.status >= 500 && mi + 1 < MODELS.length) { log(`${model} keeps answering ${res.status}; trying ${MODELS[mi + 1]}`); return gemini(body, 1, mi + 1); }
  modelUsed = model;
  if (!res.ok) throw new Error(`gemini ${model} HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  return (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, '');
}

const packCues = [];
if (PACK && fs.existsSync(PACK)) {
  const pack = JSON.parse(fs.readFileSync(PACK, 'utf8'));
  const packDir = path.dirname(path.resolve(PACK));
  const fix = (f) => fixPackPath(f, packDir);
  for (const a of pack.assets || []) { a.src = fix(a.src); if (a.mast) a.mast = fix(a.mast); for (const v of a.variants || []) v.src = fix(v.src); }
  const { readSeconds } = await import(PLAN_CORE);
  packCues.push(...packCuesFrom(pack, duration, readSeconds));
  for (const c of packCues) log(`  ${c.id} ${c.readS}s from ${c.t0}s (reading time)`);
  log(`${packCues.length} proof card(s) from ${path.basename(PACK)}${pack.draft ? ' (brief was a Gemini draft)' : ''}`);
}

const TEXT_CARDS = has('text-cards');
const extractPrompt = buildExtractPrompt(words, { max: MAX, textCards: TEXT_CARDS, speaker: speakerLine(project) });
let refs = [];
if (packCues.length) log('a proof pack is in: the word scan and the supporting article search are off');
else try {
  refs = jsonOf(await gemini({ contents: [{ parts: [{ text: extractPrompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.2 } }));
  if (!Array.isArray(refs)) refs = [];
} catch (e) { log(`reference pass failed: ${e.message}`); }
const KINDS = TEXT_CARDS ? ['web', 'logo', 'image', 'number', 'quote', 'name'] : ['web', 'logo', 'image'];
refs = refs.filter((r) => KINDS.includes(r.kind) && Number.isInteger(r.wordStart) && words[r.wordStart]).slice(0, MAX);
log(`${refs.length} reference(s) from ${modelUsed}`);
for (const [key, url] of Object.entries(urlMap)) {
  if (refs.some((r) => r.kind === 'web' && (r.url === url || (r.query || '').toLowerCase().includes(key.toLowerCase())))) continue;
  const stem = (t) => t.toLowerCase().replace(/[^a-z0-9$]/g, '').replace(/(s|es|'s)$/, '');
  const toks = key.split(/[^a-zA-Z0-9$']+/).map(stem).filter((t) => t.length >= 4);
  const i = words.findIndex((w) => toks.includes(stem(w.word)));
  if (i >= 0) { refs.push({ kind: 'web', wordStart: i, wordEnd: i, text: key, query: key, url, confidence: 0.85, given: true }); log(`web cue placed from --urls at word ${i} ("${words[i].word.trim()}") for "${key}"`); }
  else log(`--urls "${key}": no matching word in the clip, not placed`);
}

let track = null;
const trackArg = flag('track');
if (typeof trackArg === 'string' && fs.existsSync(trackArg)) track = JSON.parse(fs.readFileSync(trackArg, 'utf8'));
else if (!has('no-track') && base && fs.existsSync(base)) {
  const tf = base.replace(/\.mp4$/i, '') + '.track.json';
  try {
    const args = [path.join(SELF, 'tools.py'), 'pointing', '--video', base, '--out', tf];
    if (flag('debug')) args.push('--debug', String(flag('debug')));
    execFileSync(VENV_PY, args, { stdio: ['ignore', 'ignore', 'inherit'] });
    track = JSON.parse(fs.readFileSync(tf, 'utf8'));
  } catch (e) { log(`tracking failed (${e.message.split('\n')[0]}); cues take the empty side`); }
}
const faceMean = (t0, t1) => {
  if (!track) return null;
  const fs_ = track.frames.filter((f) => f.t >= t0 && f.t <= t1 && f.face);
  if (!fs_.length) return null;
  const m = [0, 0, 0, 0]; for (const f of fs_) for (let i = 0; i < 4; i++) m[i] += f.face[i] / fs_.length;
  return m;
};

let gestures = [];
if (has('gemini-video') && base && fs.existsSync(base)) {
  try {
    const bytes = fs.readFileSync(base);
    const start = await fetch(`https://generativelanguage.googleapis.com/upload/v1beta/files?key=${KEY}`, { method: 'POST', headers: { 'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start', 'X-Goog-Upload-Header-Content-Length': String(bytes.length), 'X-Goog-Upload-Header-Content-Type': 'video/mp4', 'Content-Type': 'application/json' }, body: JSON.stringify({ file: { display_name: path.basename(base) } }) });
    const uploadUrl = start.headers.get('x-goog-upload-url');
    const fin = await fetch(uploadUrl, { method: 'POST', headers: { 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize', 'Content-Length': String(bytes.length) }, body: bytes });
    let file = (await fin.json()).file;
    for (let i = 0; i < 30 && file.state !== 'ACTIVE'; i++) { await new Promise((r) => setTimeout(r, 2000)); file = await (await fetch(`https://generativelanguage.googleapis.com/v1beta/${file.name}?key=${KEY}`)).json(); }
    const text = await gemini({ contents: [{ parts: [{ file_data: { mime_type: 'video/mp4', file_uri: file.uri }, video_metadata: { fps: 2 } }, { text: 'List every moment the speaker points or gestures at something beside them, with the direction from the VIEWER\'s side of the screen. JSON only: [{"t":"MM:SS","side":"left|right|up"}]' }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0 } });
    gestures = jsonOf(text).map((g) => ({ t: String(g.t).split(':').reduce((a, p) => a * 60 + Number(p), 0), side: g.side })).filter((g) => Number.isFinite(g.t));
    log(`gemini saw ${gestures.length} gesture(s): ${gestures.map((g) => `${g.t}s ${g.side}`).join(', ') || 'none'}`);
    fetch(`https://generativelanguage.googleapis.com/v1beta/${file.name}?key=${KEY}`, { method: 'DELETE' }).catch(() => {});
  } catch (e) { log(`gemini video pass skipped: ${e.message.split('\n')[0]}`); }
}

const cues = [];
let n = 0;
for (const r of refs) {
  n++;
  const id = `c${n}-${r.kind}`;
  const w0 = words[Math.max(0, Math.min(words.length - 1, r.wordStart))], w1 = words[Math.max(0, Math.min(words.length - 1, r.wordEnd ?? r.wordStart))];
  const t0 = Math.max(0, +(w0.start - 0.1).toFixed(2));
  const life = r.kind === 'web' ? 5 : r.kind === 'quote' ? 5 : 4;
  const t1 = Math.min(duration - 0.1, Math.max(w1.end + 1.5, t0 + life));
  let confidence = Number(r.confidence) || 0.5;
  const cue = { id, kind: r.kind, t0, t1: +t1.toFixed(2), anchor: 'left', text: r.text || '', sub: r.sub || '', confidence, words: [r.wordStart, r.wordEnd ?? r.wordStart], ...(r.given ? { given: true } : {}) };
  const span = track?.spans?.find((s) => s.t1 >= t0 - 1.5 && s.t0 <= t1);
  const face = faceMean(t0, t1);
  if (span) { cue.anchor = 'track'; cue.span = { t0: span.t0, t1: span.t1, side: span.side }; }
  else {
    const g = gestures.find((g) => Math.abs(g.t - t0) <= 1.5);
    if (g && g.side !== 'up') cue.anchor = g.side === 'left' ? 'left' : 'right';
    else cue.anchor = face ? (face[0] + face[2] / 2 > 540 ? 'left' : 'right') : (r.kind === 'name' ? 'left' : 'right');
    if (g) cue.gesture = g;
  }
  if (r.kind === 'web') {
    let url = r.url || urlMap[r.query] || urlMap[r.text] || Object.entries(urlMap).find(([k]) => k && (r.query || '').toLowerCase().includes(k.toLowerCase()))?.[1];
    if (!url && r.query) {
      try {
        const txt = await gemini({ contents: [{ parts: [{ text: `Find the URL of the real article or page for: "${r.query}". Prefer the original outlet. Reply with only the URL.` }] }], tools: [{ google_search: {} }] });
        url = (txt.match(/https?:\/\/[^\s)\]"']+/) || [])[0];
      } catch (e) { log(`${id}: search failed (${e.message.split('\n')[0]})`); }
    }
    if (url) {
      const png = path.join(assetsDir, `${id}.png`);
      try {
        const res = JSON.parse(execFileSync(process.execPath, [path.join(SELF, 'page-shot.mjs'), url, '--out', png], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));
        cue.src = png; cue.url = res.meta.url; cue.sub = res.meta.site || cue.sub; cue.text = (res.meta.title || cue.text).slice(0, 90);
      } catch { confidence = Math.min(confidence, 0.3); log(`${id}: could not capture ${url}`); }
    } else { confidence = Math.min(confidence, 0.3); log(`${id}: no url for "${r.query}"`); }
    cue.query = r.query;
  }
  if (r.kind === 'logo') {
    const domain = (r.domain || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    const png = path.join(assetsDir, `${id}.png`);
    let got = false;
    if (r.wikiFile && /^File:/i.test(r.wikiFile)) {
      try { execFileSync(process.execPath, [path.join(SELF, 'logo-fetch.mjs'), r.wikiFile, `--out=${png}`, '--size=512'], { stdio: ['ignore', 'ignore', 'ignore'], timeout: 60000 }); got = fs.existsSync(png) && fs.statSync(png).size > 1500; }
      catch { got = false; }
    }
    if (!got && domain) {
      try {
        const res = await fetch(`https://www.google.com/s2/favicons?sz=256&domain=${encodeURIComponent(domain)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length < 800) throw new Error('placeholder icon');
        fs.writeFileSync(png, buf); got = true;
      } catch (e) { log(`${id}: no icon for ${domain} (${e.message})`); }
    }
    if (got) { cue.src = png; cue.domain = domain; cue.wikiFile = r.wikiFile || null; } else confidence = Math.min(confidence, 0.3);
  }
  if (r.kind === 'image') {
    const png = path.join(assetsDir, `${id}${'.jpg'}`);
    try {
      const q = encodeURIComponent(r.query || r.text || '');
      const res = await fetch(`https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${q}&gsrnamespace=6&gsrlimit=8&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=1000&format=json`, { headers: { 'User-Agent': 'publicist/1.0 (clip callouts)' } });
      const data = await res.json();
      const pages = Object.values(data.query?.pages || {}).map((p) => p.imageinfo?.[0]).filter((i) => i && /^image\/(jpeg|png)$/.test(i.mime) && i.width >= 600);
      if (!pages.length) throw new Error('no photo found');
      const img = await fetch(pages[0].thumburl || pages[0].url, { headers: { 'User-Agent': 'publicist/1.0 (clip callouts)' } });
      if (!img.ok) throw new Error(`HTTP ${img.status}`);
      fs.writeFileSync(png, Buffer.from(await img.arrayBuffer()));
      cue.src = png; cue.imageUrl = pages[0].url; cue.query = r.query;
    } catch (e) { confidence = Math.min(confidence, 0.3); log(`${id}: no photo for "${r.query || r.text}" (${e.message})`); }
  }
  if (r.kind === 'number' && !/\d/.test(cue.text)) confidence = Math.min(confidence, 0.4);
  cue.confidence = +confidence.toFixed(2);
  cue.render = cue.confidence >= MIN_CONF;
  cues.push(cue);
}
for (const g of cues.filter((c) => c.given && c.render)) for (const c of cues) if (c !== g && c.kind === 'web' && !c.given && Math.abs(c.t0 - g.t0) < 8) { c.render = false; c.losesTo = g.id; }
cues.sort((a, b) => a.t0 - b.t0);
for (let i = 0; i < cues.length; i++) {
  const c = cues[i];
  if (c.kind !== 'number' || !c.render) continue;
  const earlier = cues.slice(0, i).find((p) => p.kind === 'number' && p.render && p.text === c.text && c.t0 - p.t0 < 20);
  if (earlier) { c.render = false; c.repeatOf = earlier.id; }
}
for (let i = 1; i < cues.length; i++) {
  const prev = cues[i - 1];
  if (cues[i].render && prev.render && cues[i].t0 < prev.t1 - 0.3 && cues[i].anchor === prev.anchor) prev.t1 = +Math.max(prev.t0 + 1.5, cues[i].t0 - 0.2).toFixed(2);
}
const credibleList = () => credibleFor(project);
if (!packCues.length && !has('no-support') && !cues.some((c) => c.kind === 'web' && c.render) && words.length) {
  const list = credibleList();
  try {
    const point = (await gemini({ contents: [{ parts: [{ text: `In one plain sentence, what is the point ${speakerLine(project)} makes in this transcript? No preamble.\n\n${words.map((w) => w.word.trim()).join(' ')}` }] }], generationConfig: { temperature: 0.2 } })).trim().slice(0, 300);
    log(`point: ${point}`);
    const ask = `Find ONE real, recent article whose HEADLINE supports this point: "${point}". It must be from one of these outlets only: ${list.join(', ')}. Prefer a report with numbers. Reply with JSON only, no markdown: {"url":"<the article url, plain>","title":"<its headline>","outlet":"<the outlet name>"}`;
    let pick = null;
    for (let attempt = 1; attempt <= 2 && !pick; attempt++) {
      const txt = await gemini({ contents: [{ parts: [{ text: attempt === 1 ? ask : ask + ' The previous answer was not from the list; pick another outlet from the list.' }] }], tools: [{ google_search: {} }] });
      let j = null; try { j = jsonOf(txt); } catch { j = null; }
      const found = [j?.url, ...(txt.match(/https?:\/\/[^\s)\]"'>]+/g) || [])].filter(Boolean).map((u) => String(u).replace(/[.,;]+$/, ''));
      const url = found.find((u) => isCredible(u, list)) || null;
      if (url) pick = { url, title: j?.title || '', outlet: j?.outlet || '' };
      else if (found.length) log(`support: ${found[0]} is not on the credible list`);
    }
    if (pick) {
      n++;
      const id = `c${n}-web`;
      const png = path.join(assetsDir, `${id}.png`);
      let meta = null;
      try { meta = JSON.parse(execFileSync(process.execPath, [path.join(SELF, 'page-shot.mjs'), pick.url, '--out', png], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })).meta; }
      catch (e) {
        log(`support: ${pick.url} could not be captured (${String(e.stderr || e.message).split('\n').filter(Boolean).pop()?.slice(0, 90)}); drawing the card from the headline`);
        const domain = new URL(pick.url).hostname.replace(/^www\./, '');
        try { meta = JSON.parse(execFileSync(process.execPath, [path.join(SELF, 'page-shot.mjs'), pick.url, '--out', png, '--card-only', '--title', pick.title || domain, '--site', pick.outlet || domain], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })).meta; } catch (e2) { log(`support: card failed too (${e2.message.split('\n')[0].slice(0, 80)})`); }
      }
      if (meta) {
        const t0 = Math.min(1.2, Math.max(0.3, duration - 6));
        const cue = { id, kind: 'web', t0, t1: +Math.min(duration - 0.1, t0 + 5).toFixed(2), anchor: 'top', text: (meta.title || pick.title || '').slice(0, 90), sub: meta.site || pick.outlet || '', confidence: 0.8, render: true, support: true, point, url: meta.url || pick.url, src: png };
        const face = faceMean(t0, cue.t1);
        if (face) cue.anchor = face[0] + face[2] / 2 > 540 ? 'left' : 'right';
        cues.push(cue);
        log(`support: ${cue.sub} "${cue.text}" at ${t0}s (${cue.url})`);
      }
    } else log('support: no credible article found; the clip carries none');
  } catch (e) { log(`support skipped: ${e.message.split('\n')[0].slice(0, 120)}`); }
}

for (const c of packCues) cues.push(c);
let matte = null;
const wantsBehind = !has('no-behind') && base && fs.existsSync(base) && cues.some((c) => c.render && (c.kind === 'web' || c.kind === 'image' || (c.kind === 'proof' && c.proof !== 'logo')));
if (wantsBehind) {
  const alpha = base.replace(/\.mp4$/i, '') + '.alpha.mp4';
  const webm = base.replace(/\.mp4$/i, '') + '.person.webm';
  const MATTE_WEBM = path.join(PLUGIN_ROOT, 'modules', 'cutout', 'cutout-video.mjs');
  const CUTOUT_MATTE = path.join(PLUGIN_ROOT, 'modules', 'cutout', 'matte.mjs');
  if (fs.existsSync(alpha)) log(`matte: using ${path.basename(alpha)} as given`);
  else if (fs.existsSync(CUTOUT_MATTE)) {
    try { execFileSync(process.execPath, [CUTOUT_MATTE, base, '--out', alpha, '--engine', String(flag('matte-engine', 'auto')), ...(CLIENT ? ['--client', CLIENT] : [])], { stdio: ['ignore', 'ignore', 'inherit'], timeout: 30 * 60000 }); log(`matte: the cutout module -> ${path.basename(alpha)}`); }
    catch (e) { fs.rmSync(alpha, { force: true }); log(`cutout module matte failed (${String(e.message).split('\n')[0].slice(0, 100)}); trying MediaPipe here`); }
  }
  if (!fs.existsSync(alpha)) {
    try { execFileSync(VENV_PY, [path.join(SELF, 'tools.py'), 'pointing', '--video', base, '--matte', alpha], { stdio: ['ignore', 'ignore', 'inherit'] }); log(`matte: MediaPipe selfie segmenter -> ${path.basename(alpha)}`); }
    catch (e) { log(`matte failed (${String(e.message).split('\n')[0].slice(0, 100)}); the picture stays in front of the speaker`); }
  }
  if (fs.existsSync(alpha)) {
    try { execFileSync(process.execPath, [MATTE_WEBM, '--check', alpha], { stdio: ['ignore', 'pipe', 'ignore'] }); }
    catch (e) { log(`the matte loses the speaker (${String(e.stdout || '').trim()}); no cutout, picture cards are held`); fs.renameSync(alpha, alpha.replace(/\.mp4$/, '.gaps.mp4')); }
  }
  if (fs.existsSync(alpha)) {
    if (!fs.existsSync(webm)) {
      try { execFileSync(process.execPath, [MATTE_WEBM, base, alpha, '--out', webm], { stdio: ['ignore', 'ignore', 'inherit'] }); }
      catch (e) { log(`cutout failed (${e.message.split('\n')[0].slice(0, 100)})`); }
    }
    if (fs.existsSync(webm)) { matte = webm; for (const c of cues) if (c.kind === 'web' || c.kind === 'image' || (c.kind === 'proof' && c.proof !== 'logo')) c.placement = 'behind'; }
  }
  if (!matte) for (const c of cues) if (c.kind === 'proof' && c.proof !== 'logo' && c.render) { c.render = false; c.hold = 'no proven cutout of the speaker, so it cannot sit behind them'; }
}
const LOOK = normalizeLook(has('look') ? String(flag('look')) : 'fullframe');
const trackFile = typeof trackArg === 'string' && fs.existsSync(trackArg) ? trackArg : (base ? base.replace(/\.mp4$/i, '') + '.track.json' : null);
if (track && base && fs.existsSync(base) && !has('no-camera')) {
  const alpha = base.replace(/\.mp4$/i, '') + '.alpha.mp4';
  try {
    execFileSync(VENV_PY, [path.join(SELF, 'tools.py'), 'camera-track', '--video', base, '--track', trackFile, ...(fs.existsSync(alpha) ? ['--alpha', alpha] : [])], { stdio: ['ignore', 'ignore', 'inherit'], timeout: 10 * 60000 });
    track = JSON.parse(fs.readFileSync(trackFile, 'utf8'));
    const cam = track.camera;
    if (cam) log(`camera: ${Math.round(cam.okFrac * 100)}% good frames, moved up to ${cam.maxMove}px${cam.reliable ? '' : ' (NOT reliable: cards sit still on the screen instead of the room)'}`);
  } catch (e) { log(`camera track failed (${String(e.message).split('\n')[0].slice(0, 100)}); cards sit still on the screen`); }
}
let trackOut = trackFile;
const { insetFor, cardBoundsFor } = await import(PLAN_CORE);
const baseDims = (() => { try { if (!base || !fs.existsSync(base)) return null; const [w, h] = execFileSync(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', base], { encoding: 'utf8' }).trim().split(',').map(Number); return w > 0 && h > 0 ? { w, h } : null; } catch { return null; } })();
const planLike = { look: LOOK, video: LOOK === 'bars' ? (baseDims || { w: 1080, h: 810 }) : null };
const INSETF = insetFor(planLike);
const INSET = INSETF ? { x: INSETF.x, y: INSETF.y, w: INSETF.w, h: INSETF.h } : null;
const insetS = INSETF ? INSETF.s : 1;
if (track && INSET && !track.canvas) {
  track = mapTrackToInset(track, INSET, insetS, LOOK);
  trackOut = trackFile.replace(/\.json$/, '') + '.canvas.json';
  fs.writeFileSync(trackOut, JSON.stringify(track));
  log(`track mapped into the ${LOOK === 'card' ? 'show card' : 'bars'} inset -> ${path.basename(trackOut)}`);
}
const shoulderPlaced = new Set();
{
  const alphaPath = base ? base.replace(/\.mp4$/i, '') + '.alpha.mp4' : null;
  const proofs = cues.filter((c) => c.render && c.kind === 'proof' && !['logo', 'cutout'].includes(c.proof) && c.anchor !== 'track');
  if (!has('no-shoulder') && matte && proofs.length && alphaPath && fs.existsSync(alphaPath) && track) {
    const { shotsFromWords, fitWindows, shoulderTarget, readSeconds } = await import(PLAN_CORE);
    const bd = baseDims || { w: 1080, h: 1920 };
    const vid = INSET || { x: 0, y: 0, w: 1080, h: 1920 };
    const bounds = cardBoundsFor(planLike);
    const SW = 270, SH = Math.round(bd.h * SW / bd.w), FPS_IN = 30;
    const raw = execFileSync(FFMPEG, ['-v', 'error', '-i', alphaPath, '-vf', `scale=${SW}:${SH},format=gray`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 30 });
    const nF = Math.floor(raw.length / (SW * SH));
    const sx = SW / bd.w;
    const person = (f, cx, cy) => {
      const x = Math.floor(((cx - (INSET ? INSET.x : 0)) / insetS) * sx), y = Math.floor(((cy - (INSET ? INSET.y : 0)) / insetS) * sx);
      if (x < 0 || y < 0 || x >= SW || y >= SH) return 0;
      return raw[f * SW * SH + y * SW + x] > 128 ? 1 : 0;
    };
    const measure = (t0, t1, r, tr) => {
      let n = 0, out = 0, cov = 0, worst = 0, behind = 0;
      for (let f = Math.ceil(t0 * FPS_IN); f < Math.floor(t1 * FPS_IN) && f < nF; f += 3) {
        const tx = r.x + tr.x * r.w, ty = r.y + tr.y * r.h, tw = tr.w * r.w, th = tr.h * r.h;
        let tot = 0, o = 0, c = 0;
        for (let i = 0; i < 24; i++) for (let j = 0; j < 10; j++) {
          const px = tx + (i + 0.5) * tw / 24, py = ty + (j + 0.5) * th / 10; tot++;
          if (px < vid.x || px > vid.x + vid.w || py < vid.y || py > vid.y + vid.h) o++; else c += person(f, px, py);
        }
        let b = 0; for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) b += person(f, r.x + (i + 0.5) * r.w / 10, r.y + (j + 0.5) * r.h / 10);
        n++; out += o / tot; cov += c / tot; worst = Math.max(worst, c / tot); behind += b / 100;
      }
      return n ? { out: out / n, cover: cov / n, worst, behind: behind / n } : null;
    };
    const faceOver = (t0, t1) => {
      const fs_ = track.frames.filter((f) => f.face && f.t >= t0 && f.t <= t1).map((f) => f.face);
      return fs_.length ? [0, 1, 2, 3].map((k) => fs_.reduce((a, b) => a + b[k], 0) / fs_.length) : null;
    };
    const typePx = (v, w) => (v.fontPx && (v.cropWidth || v.w) ? v.fontPx * w / (v.cropWidth || v.w) : v.shape === 'wide' ? 40 * w / 940 : v.shape === 'tall' ? 34 * w / 400 : 40);
    const shots = shotsFromWords(words, duration);
    const avoid = LOOK === 'card' && INSET ? [{ x: INSET.x + 22 - 12, y: INSET.y + 22 - 12, w: 132 + 24, h: Math.round(132 * 1200 / 1260) + 24 }] : [];
    const hitsAvoid = (x, y, w, h) => avoid.some((a) => x < a.x + a.w && x + w > a.x && y < a.y + a.h && y + h > a.y);
    let notBefore = 0, lastSide = null;
    const order = proofs.slice().sort((a, b) => (a.t0 + (a.runStarts ? a.runStarts[a.runIndex || 0] : 0)) - (b.t0 + (b.runStarts ? b.runStarts[b.runIndex || 0] : 0)));
    for (const c of order) {
      const want = c.t0 + (Array.isArray(c.runStarts) ? c.runStarts[c.runIndex || 0] : 0);
      const variants = (Array.isArray(c.variants) && c.variants.length ? c.variants : [{ shape: 'primary', src: c.src, w: c.w, h: c.h, textRect: c.textRect, fontPx: c.fontPx, cropWidth: c.cropWidth }]);
      let best = null;
      const why = { type: 0, zone: 0, logo: 0, out: 0, cover: 0, worst: 0, tried: 0 };
      const need = c.readS || readSeconds(c.text, c.sub);
      for (const win of fitWindows(want, need, shots, 5, notBefore).slice(0, 10)) {
      if (best) break;
      const face = faceOver(win[0], win[1]);
      if (!face) continue;
      for (const v of variants) {
        const widths = ['landscape', 'wide'].includes(v.shape) ? [520, 480] : [400, 380, 340];
        for (const w of widths) {
          if (typePx(v, w) < 26) { why.type++; why['type_' + v.shape] = Math.round(typePx(v, w)); continue; }
          const h = Math.round(w * (v.h || c.h) / (v.w || c.w));
          const tr = v.textRect || c.textRect || { x: 0, y: 0, w: 1, h: 1 };
          for (const side of [...(lastSide === 'right' ? ['left', 'right'] : ['right', 'left']), 'above']) {
            if (side === 'above' && best && best.side !== 'above') continue;
            const tgt = shoulderTarget(face, w, h, side);
            for (let y = bounds.y; y <= bounds.y + bounds.h - h; y += 12) for (let x = Math.max(16, vid.x + 8); x <= Math.min(1080 - 16, vid.x + vid.w - 8) - w; x += 12) {
              if (Math.abs(y + h / 2 - tgt.cy) > 90 || Math.abs(x + w / 2 - tgt.cx) > 200) { why.zone++; continue; }
              if (hitsAvoid(x, y, w, h)) { why.logo++; continue; }
              const d0 = Math.hypot(x + w / 2 - tgt.cx, y + h / 2 - tgt.cy);
              const m = measure(win[0], win[1], { x, y, w, h }, tr);
              why.tried++;
              if (!m || m.out > 0.02 || m.cover > (side === 'above' ? 0.005 : 0.08) || m.worst > (side === 'above' ? 0.02 : 0.2)) {
                if (m) { if (m.out > 0.02) why.out++; else if (m.cover > 0.08) why.cover++; else why.worst++; const k = 'near_' + side; if (m.out <= 0.02 && (!why[k] || m.cover < why[k].cover)) why[k] = { shape: v.shape, w, x, y, cover: +m.cover.toFixed(3), worst: +m.worst.toFixed(2) }; }
                continue;
              }
              const score = d0 - 900 * Math.min(m.behind, 0.15) - 4 * typePx(v, w) + (side === lastSide ? 40 : 0) + (side === 'above' ? 2000 : 0);
              if (!best || score < best.score) best = { score, v, w, h, x, y, side, win, m, tr };
            }
          }
        }
      }
      }
      if (!best) { c.render = false; c.hold = 'no spot beside the head inside one shot'; shoulderPlaced.add(c.id); log(`${c.id}: no spot beside the head inside one shot near ${want.toFixed(1)}s; held (the clip ships plain rather than a card over the speaker or the words); refused: ${JSON.stringify(why)}`); continue; }
      const { v, w, h, x, y, side, win, m, tr } = best;
      Object.assign(c, { src: v.src || c.src, w: v.w || c.w, h: v.h || c.h, textRect: tr, ...(v.shape !== 'primary' ? { shape: v.shape } : {}),
        ...(['phone', 'landscape'].includes(v.shape) ? { hasMasthead: true } : {}),
        t0: win[0], t1: win[1], run: null, runIndex: 0, runSize: 1, runStarts: undefined, readS: +(win[1] - win[0]).toFixed(2), placement: 'behind',
        place: { mode: 'head', x, y, w, h, tag: `shoulder-${side}`, head: 0, body: +m.behind.toFixed(3), block: 0, text: +m.cover.toFixed(3), front: false, anchorT: win[0], off: null, clearUntil: win[1] } });
      shoulderPlaced.add(c.id); notBefore = win[1] + 0.3; lastSide = side;
      log(`${c.id}: ${v.shape} ${w}x${h} beside the head (${side}) at ${x},${y}, ${win[0]}-${win[1]}s, ${Math.round(m.behind * 100)}% of it behind the speaker, headline hidden ${(m.cover * 100).toFixed(1)}% avg ${Math.round(m.worst * 100)}% worst, type ${Math.round(typePx(v, w))}px`);
    }
  }
}
{
  const { placeCard, runTiming, minWidthFor, textRectFor, faceMeanRoom, layoutFor } = await import(PLAN_CORE);
  const alpha = base ? base.replace(/\.mp4$/i, '') + '.alpha.mp4' : null;
  const look = LOOK;
  const GW = 54, GH = 96, OFPS = 6, N = Math.max(1, Math.ceil(duration * OFPS) + 1);
  const blank = () => new Uint8Array(GW * GH);
  const fill = (f, x, y, w, h) => { const x0 = Math.max(0, Math.floor(x / 1080 * GW)), x1 = Math.min(GW, Math.ceil((x + w) / 1080 * GW)), y0 = Math.max(0, Math.floor(y / 1920 * GH)), y1 = Math.min(GH, Math.ceil((y + h) / 1920 * GH)); for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) f[yy * GW + xx] = 255; };
  let occ = null;
  if (track || (alpha && fs.existsSync(alpha))) {
    let matteFrames = null;
    if (alpha && fs.existsSync(alpha)) {
      const bd = baseDims || { w: 1080, h: 1920 };
      const place = INSET ? `scale=${Math.round(bd.w * insetS)}:${Math.round(bd.h * insetS)},crop=${INSET.w}:${INSET.h},pad=1080:1920:${INSET.x}:${INSET.y}:black,` : '';
      const raw = execFileSync(FFMPEG, ['-v', 'error', '-i', alpha, '-vf', `${place}fps=${OFPS},scale=${GW}:${GH}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 28 });
      matteFrames = []; for (let i = 0; i + GW * GH <= raw.length; i += GW * GH) matteFrames.push(new Uint8Array(raw.buffer, raw.byteOffset + i, GW * GH));
    }
    const hookLay = layoutFor({ look, video: planLike.video, hook: { shift: flag('hook-shift', 'max') }, captions: { size: 72 } });
    const hookUntil = Number(flag('hook-until', look === 'card' ? 0 : look === 'bars' ? duration : 4.6));
    const head = [], body = [], block = [];
    for (let i = 0; i < N; i++) {
      const tf = track ? track.frames[Math.min(track.frames.length - 1, Math.round(i / OFPS * track.fps))] : null;
      const hd = blank(), bd = blank(), bk = blank();
      if (INSET && look === 'bars') { fill(bk, 0, 0, 1080, INSET.y); fill(bk, 0, INSET.y + INSET.h, 1080, 1920 - INSET.y - INSET.h); }
      if (INSET && look === 'card') fill(bk, INSET.x + 10, INSET.y + 10, 156, 150);
      if (tf && tf.face) { const [x, y, w, h] = tf.face; fill(hd, x, y, w, h); }
      if (matteFrames && matteFrames[i]) { const m = matteFrames[i]; for (let k = 0; k < GW * GH; k++) if (m[k] > 127 && !hd[k]) bd[k] = 255; }
      else if (tf && tf.face) { const [x, y, w, h] = tf.face; fill(bd, x - w * 0.3, y - h * 0.35, w * 1.6, h * 2.55); for (let k = 0; k < GW * GH; k++) if (hd[k]) bd[k] = 0; }
      if (tf && tf.board) fill(bk, ...tf.board);
      if (i / OFPS < hookUntil) fill(bk, 0, hookLay.hookTop + hookLay.hookH * 0.4, 1080, hookLay.hookH * 0.6);
      head.push(hd); body.push(bd); block.push(bk);
    }
    occ = { w: GW, h: GH, fps: OFPS, head, body, block };
  }
  const limits = has('max-cover') ? { head: Number(flag('max-cover')) } : {};
  const isPicture = (c) => c.render && ['proof', 'web', 'image'].includes(c.kind) && !(c.kind === 'proof' && c.proof === 'logo');
  const groups = new Map();
  for (const c of cues) if (isPicture(c) && !shoulderPlaced.has(c.id)) { const k = c.run || c.id; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(c); }
  const pct = (v) => `${Math.round((v || 0) * 100)}%`;
  for (const [key, members] of groups) {
    const t0 = Math.min(...members.map((m) => runTiming(m).enter)), t1 = Math.max(...members.map((m) => runTiming(m).exit));
    const hOfAt = (c, w) => { const pw = c.w || 940, ph = c.h || 260; return Math.min(620, Math.round(w * ph / pw) + (c.kind === 'proof' && c.proof === 'headline' && !c.hasMasthead ? (c.mast ? 84 : (c.sub ? 54 : 0)) : 0)); };
    const hOf = (c) => hOfAt(c, 940);
    const isCutout = members.every((m) => m.kind === 'proof' && m.proof === 'cutout');
    const baseW = isCutout ? 620 : 940;
    const size = { w: baseW, h: Math.max(...members.map((m) => hOfAt(m, baseW))) };
    const minW = isCutout ? 520 : Math.max(...members.map((m) => minWidthFor(m)));
    const cards = isCutout ? null : members.map((m) => ({ id: m.id, minW: minWidthFor(m), h: (w) => hOfAt(m, w) }));
    const textRect = isCutout ? { x: 0, y: 0, w: 0, h: 0 } : members.some((m) => m.proof === 'youtube') ? textRectFor({ proof: 'youtube' }) : { x: 0, y: 0, w: 1, h: 1 };
    const kindLimits = isCutout ? { head: 0.35, body: 0.6, text: 1 } : {};
    const face = faceMeanRoom(track, t0, t1, t0);
    const boards = track ? track.frames.filter((f) => f.board && f.t >= t0 && f.t <= t1).map((f) => f.board) : [];
    const boxes = boards.length ? [[0, 1, 2, 3].map((k) => Math.round(boards.reduce((a, b) => a + b[k], 0) / boards.length))] : [];
    const place = placeCard(size, { face, occ, t0, t1, look, bounds: cardBoundsFor(planLike), textRect, minW, track, anchorT: t0, hasMatte: Boolean(matte), limits: { ...kindLimits, ...limits }, boxes, cards, explain: has('explain') });
    const { tried, roomOk, ...stored } = place;
    if (stored.tag !== 'none' && stored.front && members.some((m) => m.kind === 'proof') && ((stored.head || 0) > 0 || (stored.body || 0) > 0.02)) {
      for (const m of members) { m.place = stored; m.placement = 'front'; m.render = false; m.hold = 'the only spot is in front of the speaker, over the body'; }
      log(`${key}: held, the only spot (${stored.tag}) is in front of the speaker over ${pct(stored.head)} of the face and ${pct(stored.body)} of the body`);
      continue;
    }
    if (stored.tag === 'none') {
      for (const m of members) { m.place = stored; m.placement = 'front'; m.render = false; m.hold = 'no spot: the face or the hook would be covered'; }
      log(`${key}: NO SPOT over ${t0.toFixed(1)}-${t1.toFixed(1)}s (a ${size.h}px tall card at ${stored.w}px has no spot clear of the face and the hook for 2 s); held`);
    } else {
      const cu = stored.clearUntil ?? t1;
      const early = cu < t1 - 0.05 ? +(cu - 0.25).toFixed(2) : null;
      const kept = early == null ? members : members.filter((m) => runTiming(m).enter + 0.6 <= early);
      for (const m of members) {
        m.place = stored; m.placement = stored.front ? 'front' : 'behind';
        if (!kept.includes(m)) { m.render = false; m.hold = `the speaker walks into the spot at ${cu}s`; continue; }
        if (early != null) { m.t1 = Math.min(m.t1, early); m.runSize = kept.length; }
      }
      log(`${key}: ${place.mode} ${place.tag} ${place.w}px, face ${pct(place.head)} body ${pct(place.body)} text ${pct(place.text)} blocked ${pct(place.block)}${place.front ? ' (in front)' : ' (behind the speaker)'} over ${t0.toFixed(1)}-${t1.toFixed(1)}s${early != null ? `, leaves at ${early}s before the speaker walks into it (${kept.length} of ${members.length} cards shown)` : ''}${face ? '' : ', no face in the window'}${size.h > 300 ? ` (card ${size.h}px tall)` : ''}`);
    }
    if (tried) { log(`  room ${roomOk ? 'tried' : 'skipped (camera unusable)'}; nearest misses (limits face 10% body 25% text 10% blocked 10% card out of frame 15% words out 2%):`); for (const r of tried) log(`    ${r.mode.padEnd(4)} ${r.tag.padEnd(14)} ${r.w}px at ${r.x},${r.y}: clear ${r.clearFor}s, face ${pct(r.head)} body ${pct(r.body)} text ${pct(r.text)} blocked ${pct(r.block)} out ${pct(r.out)} words out ${pct(r.textOut)}`); }
  }
}
fs.writeFileSync(out, JSON.stringify({ generated: new Date().toISOString(), model: modelUsed, base: base || null, track: track ? trackOut : null, matte, cues }, null, 1));
for (const c of cues) log(`${c.render ? 'SHOW' : 'hold'} ${c.id.padEnd(10)} ${c.t0.toFixed(1)}-${c.t1.toFixed(1)}s ${c.anchor.padEnd(5)}${c.place ? ` ${c.place.mode} ${c.place.tag} ${c.place.w}px face ${Math.round(c.place.head * 100)}% body ${Math.round(c.place.body * 100)}%${c.place.front ? ' (in front)' : ' behind'}` : (c.placement === 'behind' ? ' behind' : '')}${c.support ? ' SUPPORT' : ''} conf ${c.confidence} ${JSON.stringify(c.text).slice(0, 60)}${c.sub ? ' / ' + c.sub : ''}${c.url ? ' ' + c.url : ''}`);
console.log(out);
