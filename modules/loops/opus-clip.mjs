#!/usr/bin/env node
/**
 * opus-clip.mjs: OPTIONAL. Machine picked clips from a long recording through the OpusClip API, as a second opinion
 * next to the house cutter (a candidate list, never a post). The clip loop does not need it; every command refuses
 * cleanly (exit 2) when OPUS_CLIP_API_KEY is not set. Cost: OpusClip credits from your own plan, per processed minute.
 *
 *   opus-clip.mjs create --url <videoUrl> [--title T] [--model ClipAnything|ClipBasic] [--aspect portrait|square|landscape]
 *                        [--range <startSec>-<endSec>] [--prompt "..."] [--no-filler] [--dry-run]
 *                                    create a project; prints its id (--dry-run prints the request and sends nothing)
 *   opus-clip.mjs poll <projectId>   the stage (UPLOADING, CURATING, RENDERING, COMPLETE, FAILED)
 *   opus-clip.mjs clips <projectId> [--json] [--min-score N] [--max-dur 60]
 *   opus-clip.mjs download <projectId> <outDir> [--min-score 70] [--max 6] [--max-dur 60]
 *                                    the top clips by score as mp4 plus a .txt sidecar (title, description, range, score)
 *   opus-clip.mjs run --url <videoUrl> --out <dir> [create options] [--min-score 70] [--max 6] [--max-dur 60]
 *
 * OpusClip imports from public URLs. A signed recording link that expires quickly must be resolved right before create.
 * Everything downloaded is a candidate: it goes through the review page like any other clip before it is posted.
 * Exit codes: 0 ok · 1 error · 2 not set up.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { getKey } from '../../lib/env.mjs';

const API = 'https://api.opus.pro/api';

/** The create request for a project. Pure (exported for tests). */
export function createBody({ url, title = null, model = 'ClipAnything', aspect = 'portrait', range = null, prompt = null, noFiller = false }) {
  if (!url) throw new Error('create needs --url <videoUrl>');
  const body = { videoUrl: url, curationPref: { model, genre: 'Auto' }, renderPref: { layoutAspectRatio: aspect, quickstartConfig: { enableRemoveFillerWords: Boolean(noFiller) } } };
  if (title) body.uploadedVideoAttr = { title };
  if (prompt) body.curationPref.customPrompt = prompt;
  if (range && /^\d+-\d+$/.test(String(range))) { const [s, e] = String(range).split('-').map(Number); body.curationPref.range = { startSec: s, endSec: e }; }
  return body;
}

/** The clips worth downloading: at least minScore, at most maxDur seconds (0 = any length), best first, at most max. */
export function pickClips(clips, { minScore = 70, maxDur = 60, max = 6 } = {}) {
  const fits = (c) => !maxDur || (c.durationMs || 0) / 1000 <= maxDur;
  return clips.filter((c) => (c.score ?? 0) >= minScore && fits(c)).sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, max);
}

export function sidecar(c) {
  const tr = (c.timeRanges && c.timeRanges[0]) || {};
  return [
    c.title || '(untitled)', `score: ${c.score}`, `duration: ${c.durationMs ? `${(c.durationMs / 1000).toFixed(1)}s` : '?'}`,
    `source range: ${tr.startMs != null ? `${(tr.startMs / 1000).toFixed(1)}s to ${(tr.endMs / 1000).toFixed(1)}s` : '?'}`,
    '', (c.description || '').trim(), '', Array.isArray(c.hashtags) ? c.hashtags.join(' ') : (c.hashtags || ''),
  ].join('\n');
}

const IS_MAIN = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (IS_MAIN) {
  const argv = process.argv.slice(2);
  const USAGE = 'usage: opus-clip.mjs <create|poll|clips|download|run> ... [--dry-run] (see the top of this file)';
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) { console.log(USAGE); process.exit(0); }
  const cmd = argv[0];
  const VALUE = ['url', 'title', 'model', 'aspect', 'range', 'prompt', 'min-score', 'max-dur', 'max', 'out', 'client'];
  const positionals = [];
  const flags = {};
  for (let i = 1; i < argv.length; i++) {
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(argv[i]);
    if (!m) { positionals.push(argv[i]); continue; }
    flags[m[1]] = m[2] !== undefined ? m[2] : VALUE.includes(m[1]) ? argv[++i] : true;
  }
  const num = (k, d) => (flags[k] === undefined ? d : Number(flags[k]));
  const die = (msg, code = 1) => { console.error(`[opus-clip] ${msg}`); process.exit(code); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const body = () => createBody({ url: flags.url, title: flags.title, model: flags.model || 'ClipAnything', aspect: flags.aspect || 'portrait', range: flags.range, prompt: flags.prompt, noFiller: flags['no-filler'] });

  if (flags['dry-run']) {
    if (cmd !== 'create' && cmd !== 'run') die('--dry-run works with create and run');
    try { console.log(JSON.stringify({ POST: `${API}/clip-projects`, body: body() }, null, 2)); console.error('[opus-clip] dry run: nothing sent'); process.exit(0); }
    catch (e) { die(e.message); }
  }
  const KEY = getKey('OPUS_CLIP_API_KEY');
  if (!KEY) die('OPUS_CLIP_API_KEY is not set in the env file. OpusClip is optional; the clip loop runs without it.', 2);
  const http = async (method, p, b) => {
    const res = await fetch(p.startsWith('http') ? p : `${API}${p}`, { method, headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    if (!res.ok) throw new Error(`HTTP ${res.status} ${method} ${p}: ${(typeof json === 'string' ? json : JSON.stringify(json)).slice(0, 400)}`);
    return json;
  };
  const stageOf = async (id) => { const d = await http('GET', `/clip-projects/${encodeURIComponent(id)}`); return { stage: d.stage, error: d.error }; };
  const listClips = async (id) => { const d = await http('GET', `/exportable-clips?projectId=${encodeURIComponent(id)}`); return d.data || d.list || []; };
  async function download(id, outDir) {
    const clips = pickClips(await listClips(id), { minScore: num('min-score', 70), maxDur: num('max-dur', 60), max: num('max', 6) });
    if (!clips.length) { console.error('[opus-clip] no clips pass the score and length filters'); return []; }
    fs.mkdirSync(outDir, { recursive: true });
    const saved = [];
    for (let i = 0; i < clips.length; i++) {
      const c = clips[i];
      const url = c.uriForExport || c.uriForExport4K || c.uriForPreview;
      if (!url) continue;
      const base = `opus_${String(i + 1).padStart(2, '0')}_score${c.score}`;
      const res = await fetch(url);
      if (!res.ok) { console.error(`[opus-clip] skip ${base}: HTTP ${res.status}`); continue; }
      const mp4 = path.join(outDir, `${base}.mp4`);
      await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(mp4));
      fs.writeFileSync(path.join(outDir, `${base}.txt`), sidecar(c));
      console.error(`[opus-clip] saved ${base}.mp4 (score ${c.score})`);
      saved.push(mp4);
    }
    return saved;
  }
  try {
    if (cmd === 'create') {
      const d = await http('POST', '/clip-projects', body());
      const id = d.projectId || d.id || d.data?.projectId;
      if (!id) throw new Error(`create returned no projectId: ${JSON.stringify(d).slice(0, 300)}`);
      console.log(id);
    } else if (cmd === 'poll') {
      if (!positionals[0]) throw new Error('usage: poll <projectId>');
      const s = await stageOf(positionals[0]);
      console.log(s.stage + (s.error ? ` (error: ${JSON.stringify(s.error)})` : ''));
    } else if (cmd === 'clips') {
      if (!positionals[0]) throw new Error('usage: clips <projectId>');
      const clips = pickClips(await listClips(positionals[0]), { minScore: num('min-score', 0), maxDur: num('max-dur', 60), max: 1e6 });
      if (flags.json) console.log(JSON.stringify(clips, null, 2));
      else { console.log(`${clips.length} clips:`); for (const c of clips) console.log(`  [${c.score}] ${c.title}  (${((c.durationMs || 0) / 1000).toFixed(0)}s)`); }
    } else if (cmd === 'download') {
      if (!positionals[0] || !positionals[1]) throw new Error('usage: download <projectId> <outDir>');
      await download(positionals[0], positionals[1]);
    } else if (cmd === 'run') {
      if (!flags.out) throw new Error('run needs --out <dir>');
      const d = await http('POST', '/clip-projects', body());
      const id = d.projectId || d.id;
      if (!id) throw new Error(`create returned no projectId: ${JSON.stringify(d).slice(0, 300)}`);
      console.error(`[opus-clip] project ${id}; waiting (this can take several minutes)`);
      const deadline = Date.now() + 30 * 60000;
      let stage = '';
      while (Date.now() < deadline) {
        await sleep(15000);
        const s = await stageOf(id);
        if (s.stage !== stage) { stage = s.stage; console.error(`[opus-clip] stage: ${stage}`); }
        if (stage === 'COMPLETE') break;
        if (stage === 'FAILED') throw new Error(`the project failed: ${JSON.stringify(s.error)}`);
      }
      if (stage !== 'COMPLETE') throw new Error('timed out waiting for OpusClip');
      console.log(JSON.stringify({ projectId: id, clips: await download(id, flags.out) }, null, 2));
    } else die(USAGE);
  } catch (e) { die(e.message); }
}
