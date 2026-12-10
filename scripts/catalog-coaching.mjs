#!/usr/bin/env node
/**
 * catalog-coaching.mjs: build a searchable catalog of a client's recorded calls on
 * Vimeo (coaching calls, workshops, Q&As), so /social-machine can find clips that match
 * a week's themes across the whole backlog. Sibling of catalog-episodes.mjs
 * (Riverside); same model: one writer, one tag JSON per call.
 *
 * Always run with --client <slug>. The catalog note is written to the project's
 * paths.coaching_catalog, the tag files to <paths.tags>/coaching/, transcripts to
 * the client's cache folder.
 *
 * Coaching specifics:
 *   - Source = Vimeo. Downloads are enabled on every call, so all are clippable
 *     (no deep-archive issue). clip_status comes straight from privacy.download.
 *   - Auto-caption VTT has NO speaker labels and calls can name members, so the
 *     tagging step identifies the host's teaching by content and leaves member
 *     names out. Treat the catalog as private when the calls are (sources.coaching.private).
 *   - Calls with no Vimeo transcript: `whisper-backfill` makes one (chunked
 *     OpenAI whisper-1) so those calls become searchable.
 *
 * Commands:
 *   build [--dry-run] [--no-download] [--limit N]
 *   ready [--limit N] [--json]        # transcript present, not yet tagged
 *   whisper-backfill [--limit N]      # transcribe calls that have no Vimeo VTT
 *   stats
 *
 * Tag JSON (<paths.tags>/coaching/<id>.json), written by the tagging step:
 *   { "topic", "keywords":[], "pillars":[],
 *     "moments":[ {"start":"mm:ss","end":"mm:ss","title","why","pillar"} ] }
 */
import { cacheDir, getKey, tool, loadProject, projectGet, wantsHelp } from '../lib/env.mjs';
import { execFileSync } from 'node:child_process';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF = path.dirname(fileURLToPath(import.meta.url));
const VIMEO = path.join(SELF, 'vimeo.mjs');

const USAGE = 'usage: catalog-coaching.mjs <build|ready|stats|whisper-backfill> --client <slug> [--dry-run|--no-download|--allow-empty|--limit N|--json|--shard i/n]';
if (wantsHelp() || !process.argv[2]) { console.log(USAGE); process.exit(wantsHelp() ? 0 : 1); }
let PROJECT;
try { PROJECT = await loadProject(); } catch (e) { console.error(`error: ${e.message}`); process.exit(1); }
const CALLS = projectGet(PROJECT, 'sources.coaching.name', 'recorded calls');
const HOST = projectGet(PROJECT, 'sources.coaching.host', projectGet(PROJECT, 'name', 'the host'));
const PRIVATE = projectGet(PROJECT, 'sources.coaching.private', true) !== false;
const FFMPEG = tool('ffmpeg');

// The note and the tag files live in the PROJECT folder (the durable record);
// transcripts and the manifest are cache and can always be rebuilt.
const NOTE_PATH = PROJECT.path('coaching_catalog', 'catalogs/coaching.md');
const CAT_DIR = path.join(cacheDir(PROJECT.slug), 'coaching');
const TX_DIR = path.join(CAT_DIR, 'transcripts');
const TAGS_DIR = path.join(PROJECT.path('tags', 'catalogs/tags'), 'coaching');
const AUDIO_DIR = path.join(CAT_DIR, 'audio');
const MANIFEST = path.join(CAT_DIR, 'manifest.json');

const argv = process.argv.slice(2);
const cmd = argv[0];
function flag(name, def) {
  const i = argv.findIndex(x => x === `--${name}` || x.startsWith(`--${name}=`));
  if (i === -1) return def;
  const a = argv[i];
  if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  const next = argv[i + 1];
  if (next != null && !next.startsWith('--')) return next;
  return true;
}
function ensureDir(p) { fs.mkdirSync(p, { recursive: true }); }
function idOf(v) { return (v.uri || '').split('/').pop(); }

// parse a YYYY-MM-DD from the title (bracketed or trailing MM.DD.YYYY), else created_time
function parseDate(title, createdTime) {
  const m = (title || '').match(/(\d{1,2})[.\/](\d{1,2})[.\/](\d{4})/);
  if (m) {
    const mm = m[1].padStart(2, '0'), dd = m[2].padStart(2, '0');
    return `${m[3]}-${mm}-${dd}`;
  }
  return (createdTime || '').slice(0, 10);
}

function enumerate() {
  const out = execFileSync(process.execPath, [VIMEO, 'list', '--client', PROJECT.slug, '--json'],
    { maxBuffer: 256 * 1024 * 1024, encoding: 'utf8' });
  return JSON.parse(out);
}

function classify(records) {
  return records.map(v => {
    const id = idOf(v);
    const hasTx = (v.metadata?.connections?.texttracks?.total || 0) > 0;
    return {
      video_id: id,
      date: parseDate(v.name, v.created_time),
      title: v.name || '(untitled)',
      duration_min: Math.round((v.duration || 0) / 60),
      transcript_source: hasTx ? 'vimeo' : 'none',
      clip_status: v.privacy?.download ? 'live' : 'restricted',
    };
  }).sort((a, b) => b.date.localeCompare(a.date));
}

// Make titles that name an individual member generic (private one to one sessions).
// Group calls are named after the program and are safe. A title is treated as private when
// it reads "<Host name> : <Someone> ..." or "<First Last> consultation" for anyone but the host.
const HOST_WORDS = String(HOST).toLowerCase().split(/\s+/).filter(w => w.length > 2);
const isHost = s => HOST_WORDS.some(w => String(s).toLowerCase().includes(w));
function sanitizeTitle(title) {
  const t = title || '';
  if (!PRIVATE) return t;
  const lead = t.match(/^([^:]{3,40})\s:\s/);                                          // "<Host> : <Name> Consultation"
  if (lead && isHost(lead[1])) return 'Private one to one session';
  const m = t.match(/^([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)\s+(consultation|session|1:1|one on one)/i);   // "<Name> Consultation"
  if (m && !isHost(m[1])) return 'Private one to one session';
  return t;
}

function readTag(id) {
  const p = path.join(TAGS_DIR, `${id}.json`);
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}
// a transcript exists if Vimeo had one (downloaded to .vtt) or whisper wrote one
function transcriptPath(id) {
  for (const ext of ['vtt', 'txt']) {
    const p = path.join(TX_DIR, `${id}.${ext}`);
    if (fs.existsSync(p) && fs.statSync(p).size > 0) return p;
  }
  return null;
}

function renderNote(manifest) {
  const eps = manifest.episodes;
  const ready = eps.filter(e => e.has_transcript);
  const tagged = eps.filter(e => e.tag);
  const L = [];
  L.push(`# ${CALLS}: call catalog`);
  L.push('');
  L.push(`Searchable index of **${CALLS}** (Vimeo), so the weekly run can find teaching clips that match a week's themes across the whole backlog. Search this note for a theme to surface calls and ${HOST}'s moments, then clip by \`video_id\`.`);
  L.push('');
  L.push(PRIVATE
    ? `> **Private calls: handle with care.** This catalog records ${HOST}'s teaching that applies to anyone; member NAMES and plainly personal details (exact money figures, health, legal trouble) are kept OUT. A clip may use a member's question or face as the setup only when your release covers it, with ${HOST}'s lesson as the payoff. Keep captions generic and never add a member's name. Built by \`catalog-coaching.mjs build\`; change tags in the tag files, never by hand here.`
    : '> Built by `catalog-coaching.mjs build`. Generated: change tags in the tag files (one JSON per call), never by hand here.');
  L.push('');
  L.push(`**Inventory:** ${manifest.totals.total} calls · ${manifest.totals.withTranscript} with transcript (${manifest.totals.fromVimeo} native + ${manifest.totals.fromWhisper} Whisper) · ${manifest.totals.needWhisper} awaiting Whisper · ${tagged.length} tagged. ✂️ marks a call that can be cut (downloads enabled on Vimeo).`);
  L.push('');

  L.push('## Call index');
  L.push('**Clip** ✂️ can be cut / 🔒 restricted. **Keywords** is the search target. Clip by `video_id`.');
  L.push('');
  L.push('| Clip | Date | video_id | Title | Dur | Pillars | Keywords |');
  L.push('|------|------|----------|-------|-----|---------|----------|');
  for (const e of eps) {
    const t = e.tag;
    const clip = e.clip_status === 'live' ? '✂️' : '🔒';
    const pillars = t?.pillars?.join(', ') || '—';
    const kw = t?.keywords?.join(', ') || (e.has_transcript ? '⏳ untagged' : '⏳ transcript pending (whisper)');
    const title = sanitizeTitle(e.title).replace(/\|/g, '\\|');
    L.push(`| ${clip} | ${e.date} | \`${e.video_id}\` | ${title} | ${e.duration_min}m | ${pillars} | ${kw} |`);
  }
  L.push('');

  L.push('## Call details: teaching moments');
  L.push(`Timestamps target **${HOST}'s** teaching (a member's question is setup only). No member names. Format: \`@mm:ss–mm:ss — lesson — why — *pillar*\`.`);
  L.push('');
  for (const e of ready) {
    L.push(`### ${e.date} — ${sanitizeTitle(e.title)}`);
    L.push(`<!-- id:${e.video_id} -->`);
    const meta = [`**video_id:** \`${e.video_id}\``, `**~${e.duration_min} min**`, e.clip_status === 'live' ? '**✂️ cuttable**' : '**🔒 restricted**'];
    L.push(meta.join('  ·  '));
    const t = e.tag;
    if (t) {
      if (t.topic) L.push(`**Topic:** ${t.topic}`);
      if (t.keywords?.length) L.push(`**Keywords:** ${t.keywords.join(', ')}`);
      if (t.moments?.length) {
        L.push('**Moments:**');
        for (const m of t.moments) {
          const range = m.end ? `${m.start}–${m.end}` : m.start;
          const why = m.why ? ` — ${m.why}` : '';
          const pillar = m.pillar ? ` — *${m.pillar}*` : '';
          L.push(`- \`@${range}\` — ${m.title}${why}${pillar}`);
        }
      }
    } else {
      L.push(`_Untagged — transcript ready (\`${transcriptPath(e.video_id)}\`). Run the tagging step._`);
    }
    L.push('');
  }
  return L.join('\n');
}

async function downloadVtt(id) {
  const dest = path.join(TX_DIR, `${id}.vtt`);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) return dest;
  ensureDir(TX_DIR);
  try {
    execFileSync(process.execPath, [VIMEO, 'transcript', id, '--client', PROJECT.slug, '--type', 'vtt', '--out', dest], { encoding: 'utf8' });
    return fs.existsSync(dest) ? dest : null;
  } catch { return null; }
}

async function cmdBuild() {
  const dry = !!flag('dry-run');
  const noDownload = !!flag('no-download');
  const limit = flag('limit') ? Number(flag('limit')) : null;

  process.stderr.write('listing the Vimeo folder…\n');
  const records = enumerate();
  let episodes = classify(records);

  const fromVimeo = episodes.filter(e => e.transcript_source === 'vimeo').length;
  const needWhisper = episodes.filter(e => e.transcript_source === 'none').length;

  if (dry) {
    console.log('=== coaching build --dry-run ===');
    console.log(`total calls:        ${episodes.length}`);
    console.log(`native transcript:  ${fromVimeo}`);
    console.log(`need Whisper:        ${needWhisper}`);
    console.log(`clippable (✂️):      ${episodes.filter(e => e.clip_status === 'live').length}`);
    console.log('\nmost-recent calls:');
    episodes.slice(0, 12).forEach(e => console.log(`  ${e.date}  ${e.video_id}  [${e.transcript_source}]  ${e.title}`));
    return;
  }

  ensureDir(CAT_DIR); ensureDir(TX_DIR); ensureDir(TAGS_DIR);
  let work = episodes.filter(e => e.transcript_source === 'vimeo');
  if (limit) work = work.slice(0, limit);
  let got = 0;
  if (!noDownload) {
    process.stderr.write(`downloading ${work.length} native transcripts…\n`);
    for (const e of work) { if (await downloadVtt(e.video_id)) got++; }
  }

  // attach transcript presence (vimeo OR whisper) + tags
  let withTranscript = 0, fromWhisper = 0;
  for (const e of episodes) {
    const tp = transcriptPath(e.video_id);
    e.has_transcript = !!tp;
    if (tp) { withTranscript++; if (e.transcript_source === 'none') { fromWhisper++; e.transcript_source = 'whisper'; } }
    e.tag = readTag(e.video_id);
  }

  const manifest = {
    generated_at: new Date().toISOString(),
    calls: CALLS,
    totals: {
      total: episodes.length,
      withTranscript,
      fromVimeo,
      fromWhisper,
      needWhisper: episodes.length - withTranscript,
    },
    episodes: episodes.map(e => ({
      video_id: e.video_id, date: e.date, title: e.title, duration_min: e.duration_min,
      transcript_source: e.transcript_source, clip_status: e.clip_status,
      has_transcript: e.has_transcript,
      transcript: transcriptPath(e.video_id),
      tag: e.tag || null,
    })),
  };
  await fsp.writeFile(MANIFEST, JSON.stringify(manifest, null, 2));

  // Guard: never let a build with an empty tag folder erase the catalog's tags.
  const untagged = episodes.filter(e => e.has_transcript && !e.tag).length;
  if (withTranscript - untagged === 0 && withTranscript > 0 && fs.existsSync(NOTE_PATH) && !flag('allow-empty')) {
    console.error(`REFUSING to overwrite ${NOTE_PATH}: 0/${withTranscript} calls tagged (tag store empty at ${TAGS_DIR}). This would erase all tags — restore the tag store or pass --allow-empty.`);
    process.exit(1);
  }

  ensureDir(path.dirname(NOTE_PATH));
  await fsp.writeFile(NOTE_PATH, renderNote(manifest));
  console.log(`wrote ${NOTE_PATH}`);
  console.log(`manifest: ${MANIFEST}`);
  console.log(`transcripts: ${withTranscript}/${episodes.length} (downloaded ${got} this run) · ${manifest.totals.needWhisper} await whisper-backfill`);
  console.log(`tagged ${withTranscript - untagged}/${withTranscript} ready calls — ${untagged} await tagging (\`catalog-coaching.mjs ready\`).`);
}

function cmdReady() {
  if (!fs.existsSync(MANIFEST)) { console.error('no manifest — run `build` first'); process.exit(1); }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  let ready = manifest.episodes.filter(e => e.has_transcript && !readTag(e.video_id));
  const limit = flag('limit') ? Number(flag('limit')) : null;
  if (limit) ready = ready.slice(0, limit);
  if (flag('json')) { console.log(JSON.stringify(ready.map(e => ({ video_id: e.video_id, date: e.date, title: e.title, transcript: e.transcript })), null, 2)); return; }
  for (const e of ready) console.log(`${e.video_id}\t${e.date}\t${e.title}`);
  console.error(`\n${ready.length} calls ready to tag.`);
}

function cmdStats() {
  const records = enumerate();
  const eps = classify(records);
  const fromVimeo = eps.filter(e => e.transcript_source === 'vimeo').length;
  console.log(`total: ${eps.length} | native transcript: ${fromVimeo} | need whisper: ${eps.length - fromVimeo} | clippable: ${eps.filter(e => e.clip_status === 'live').length}`);
}

// ---- whisper backfill (chunked OpenAI whisper-1) ----
function openaiKey() { return getKey('OPENAI_API_KEY'); }
function ffmpegOk() { return spawnSync(FFMPEG, ['-version'], { encoding: 'utf8' }).status === 0; }

function secToVtt(s) {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = (s % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${sec.toFixed(3).padStart(6, '0')}`;
}

async function whisperChunk(file, key) {
  const buf = fs.readFileSync(file);
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type: 'audio/mpeg' }), path.basename(file));
  fd.append('model', 'whisper-1');
  fd.append('response_format', 'verbose_json');
  const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: fd,
  });
  if (!res.ok) throw new Error(`whisper HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

async function cmdWhisperBackfill() {
  const key = openaiKey();
  if (!key) { console.error('no OPENAI_API_KEY in the social-machine env file'); process.exit(1); }
  if (!ffmpegOk()) { console.error('ffmpeg not found'); process.exit(1); }
  if (!fs.existsSync(MANIFEST)) { console.error('run `build` first'); process.exit(1); }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  let targets = manifest.episodes.filter(e => !e.has_transcript);
  // --shard=i/n splits the work across parallel workers with no collisions
  const shard = flag('shard');
  if (shard && /^\d+\/\d+$/.test(shard)) {
    const [i, n] = shard.split('/').map(Number);
    targets = targets.filter((_, idx) => idx % n === i);
  }
  const limit = flag('limit') ? Number(flag('limit')) : null;
  if (limit) targets = targets.slice(0, limit);
  ensureDir(AUDIO_DIR); ensureDir(TX_DIR);
  console.error(`whisper-backfill: ${targets.length} calls`);

  for (const e of targets) {
    const id = e.video_id;
    const outVtt = path.join(TX_DIR, `${id}.vtt`);
    if (fs.existsSync(outVtt) && fs.statSync(outVtt).size > 0) { console.log(`${id} already has transcript`); continue; }
    try {
      // 1. download smallest progressive file
      process.stderr.write(`[${id}] downloading audio source…\n`);
      const mp4 = path.join(AUDIO_DIR, `${id}.mp4`);
      if (!fs.existsSync(mp4)) execFileSync(process.execPath, [VIMEO, 'download', id, '--client', PROJECT.slug, '--quality', 'smallest', '--out', mp4], { stdio: 'ignore' });
      // 2. segment audio into ~10-min mono mp3 chunks (<25MB each, Whisper limit)
      const chunkDir = path.join(AUDIO_DIR, id); ensureDir(chunkDir);
      spawnSync(FFMPEG, ['-y', '-i', mp4, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '64k',
        '-f', 'segment', '-segment_time', '600', path.join(chunkDir, 'chunk_%03d.mp3')], { stdio: 'ignore' });
      const chunks = fs.readdirSync(chunkDir).filter(f => f.endsWith('.mp3')).sort();
      // 3. whisper each chunk, offset-stitch into one VTT
      let cues = [], n = 1;
      for (let i = 0; i < chunks.length; i++) {
        process.stderr.write(`[${id}] whisper chunk ${i + 1}/${chunks.length}\n`);
        const r = await whisperChunk(path.join(chunkDir, chunks[i]), key);
        const offset = i * 600;
        for (const seg of r.segments || []) {
          cues.push(`${n++}\n${secToVtt(seg.start + offset)} --> ${secToVtt(seg.end + offset)}\n${(seg.text || '').trim()}\n`);
        }
      }
      await fsp.writeFile(outVtt, 'WEBVTT\n\n' + cues.join('\n'));
      console.log(`${id} -> ${outVtt} (${chunks.length} chunks)`);
      // cleanup heavy audio
      fs.rmSync(mp4, { force: true }); fs.rmSync(chunkDir, { recursive: true, force: true });
    } catch (err) {
      console.error(`[${id}] FAILED: ${err.message}`);
    }
  }
  console.error('done — re-run `build` to fold transcripts in.');
}

const commands = { build: cmdBuild, ready: cmdReady, stats: cmdStats, 'whisper-backfill': cmdWhisperBackfill };
(async () => {
  const fn = commands[cmd];
  if (!fn) { console.error(USAGE); process.exit(1); }
  try { await fn(); }
  catch (e) { console.error(`error: ${e.message}`); process.exit(1); }
})();
