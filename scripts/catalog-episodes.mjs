#!/usr/bin/env node
import { requireKey, cacheDir, loadProject, projectGet, wantsHelp } from '../lib/env.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF = path.dirname(fileURLToPath(import.meta.url));
const RIVERSIDE = path.join(SELF, 'riverside.mjs');
const USAGE = 'usage: catalog-episodes.mjs <build|ready|stats> --client <slug> [--dry-run|--no-download|--no-probe|--allow-empty|--limit N|--json]';
if (wantsHelp() || !process.argv[2]) { console.log(USAGE); process.exit(wantsHelp() ? 0 : 1); }
let PROJECT;
try { PROJECT = await loadProject(); } catch (e) { console.error(`error: ${e.message}`); process.exit(1); }
const SHOW = projectGet(PROJECT, 'sources.podcast.name', 'the podcast');
const HOST = projectGet(PROJECT, 'sources.podcast.host', projectGet(PROJECT, 'name', 'the host'));
const KEY = requireKey('RIVERSIDE_API_KEY');
const AUTH = { Authorization: `Bearer ${KEY}` };

const NOTE_PATH = PROJECT.path('podcast_catalog', 'catalogs/podcast.md');
const CAT_DIR = path.join(cacheDir(PROJECT.slug), 'podcast');
const TX_DIR = path.join(CAT_DIR, 'transcripts');
const TAGS_DIR = path.join(PROJECT.path('tags', 'catalogs/tags'), 'podcast');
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

const VIDEO_FILE = new Set(['raw_video', 'cloud_recording']);
const hasVideo = r => (r.tracks || []).some(t => (t.files || []).some(f => VIDEO_FILE.has(f.type)));
const txDone = r => r.transcription && r.transcription.status === 'done';

const JUNK_RE = /^\s*(trash|test|untitled|delete|tmp|temp)\b|\bsnack(able)?\b|\bsnippet\b|\bteaser\b|\bbumper\b|\bsting\b|^\s*intro\b/i;
const isJunk = name => JUNK_RE.test(name || '');

function normTitle(s) {
  return (s || '')
    .toLowerCase()
    .replace(/take\s*0*\d+/g, '')
    .replace(/\bv\d+\b/g, '')
    .replace(/\(\s*\d+\s*p\s*\)/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
function shortId(id) { return (id || '').split('-')[0]; }

function srtDurationMin(srtText) {
  const stamps = [...srtText.matchAll(/(\d{2}):(\d{2}):(\d{2})[,.]\d{3}\s*-->/g)];
  if (!stamps.length) return null;
  const last = stamps[stamps.length - 1];
  const mins = (+last[1]) * 60 + (+last[2]) + (+last[3]) / 60;
  return Math.round(mins);
}

function enumerate() {
  const out = execFileSync(process.execPath,
    [RIVERSIDE, 'list', '--client', PROJECT.slug, '--days', '4000', '--limit', '2000', '--json'],
    { maxBuffer: 256 * 1024 * 1024, encoding: 'utf8' });
  return JSON.parse(out);
}

function classify(records) {
  const video = [], audioOnly = [], junk = [];
  for (const r of records) {
    if (!hasVideo(r)) { audioOnly.push(r); continue; }
    if (isJunk(r.name)) { junk.push(r); continue; }
    video.push(r);
  }
  const groups = new Map();
  for (const r of video) {
    const date = (r.created_date || '').slice(0, 10);
    const k = `${date}|${normTitle(r.name)}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const episodes = [];
  for (const grp of groups.values()) {
    grp.sort((a, b) => {
      const ad = txDone(a) ? 1 : 0, bd = txDone(b) ? 1 : 0;
      if (ad !== bd) return bd - ad;
      return (b.created_date || '').localeCompare(a.created_date || '');
    });
    const keeper = grp[0];
    const dupIds = grp.slice(1).map(r => r.recording_id);
    const rawVideo = (keeper.tracks || [])
      .flatMap(t => t.files || [])
      .find(f => f.type === 'raw_video' || f.type === 'cloud_recording');
    episodes.push({
      recording_id: keeper.recording_id,
      date: (keeper.created_date || '').slice(0, 10),
      title: keeper.name || '(untitled)',
      guest: '',
      transcription_done: txDone(keeper),
      transcription: keeper.transcription || null,
      raw_video_url: rawVideo?.download_url || null,
      dup_ids: dupIds,
    });
  }
  episodes.sort((a, b) => b.date.localeCompare(a.date));
  return { episodes, audioOnly, junk };
}

async function downloadTranscript(ep, type) {
  const file = (ep.transcription?.files || []).find(f => f.type === type);
  if (!file) return null;
  const dest = path.join(TX_DIR, `${ep.recording_id}.${type}`);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) return dest;
  const res = await fetch(file.download_url, { headers: AUTH });
  if (!res.ok) { process.stderr.write(`  ! ${type} HTTP ${res.status} for ${shortId(ep.recording_id)}\n`); return null; }
  await fsp.writeFile(dest, await res.text());
  return dest;
}

async function probeClip(url) {
  if (!url) return 'unknown';
  try {
    const res = await fetch(url, { headers: AUTH, redirect: 'manual' });
    if (res.status >= 300 && res.status < 400) return 'live';
    if (res.status === 422) return 'archived';
    if (res.ok) return 'live';
    return 'unknown';
  } catch { return 'unknown'; }
}

function readTag(recId) {
  const p = path.join(TAGS_DIR, `${recId}.json`);
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}

function renderNote(manifest) {
  const eps = manifest.episodes;
  const tagged = eps.filter(e => e.tag);
  const lines = [];
  lines.push(`# ${SHOW}: episode catalog`);
  lines.push('');
  lines.push(`Searchable index of past **${SHOW}** VIDEO episodes (the ones clips can be cut from), so the weekly run can find clips that match a week's themes across the WHOLE backlog. Search this note for a theme to surface matching episodes and ${HOST}'s moments, then clip by \`recording_id\`.`);
  lines.push('');
  lines.push('> Built and refreshed by `catalog-episodes.mjs build`. Generated: change tags in the tag files (one JSON per episode), never by hand here.');
  lines.push('');
  const liveCount = eps.filter(e => e.clip_status === 'live').length;
  lines.push(`**Inventory:** ${manifest.totals.video} video episodes (${manifest.totals.videoDone} transcript-ready, ${manifest.totals.videoPending} still transcribing) · ${manifest.totals.audioOnly} audio-only skipped · ${tagged.length} tagged.`);
  lines.push('');
  lines.push(`> **Clip availability.** Riverside deep archives raw recordings after a rolling window (about 3 months). **${liveCount} episodes can be cut right now** (✂️: the signed url to ffmpeg path works); the rest are **archived** (🗄️: searchable by transcript and keywords, but the video is in cold storage and returns HTTP 422). For an archived match: use the moment for a script or a quote, find the video where the episode was published, or pick the strongest live match. Run \`build\` again to refresh these marks.`);
  lines.push('');

  lines.push('## Episode index (video, transcript ready)');
  lines.push('One row per episode. **Clip** = ✂️ cuttable now / 🗄️ archived (video cold-stored). **Keywords** is the grep target. Clip by `recording_id`.');
  lines.push('');
  lines.push('| Clip | Recorded | recording_id | Title / guest | Dur | Pillars | Keywords |');
  lines.push('|------|----------|--------------|---------------|-----|---------|----------|');
  for (const e of eps.filter(x => x.transcription_done)) {
    const t = e.tag;
    const pillars = t?.pillars?.join(', ') || '—';
    const kw = t?.keywords?.join(', ') || '⏳ untagged';
    const dur = e.duration_min ? `${e.duration_min}m` : '—';
    const title = e.title.replace(/\|/g, '\\|');
    const clip = e.clip_status === 'live' ? '✂️' : e.clip_status === 'archived' ? '🗄️' : '·';
    lines.push(`| ${clip} | ${e.date} | \`${shortId(e.recording_id)}\` | ${title} | ${dur} | ${pillars} | ${kw} |`);
  }
  lines.push('');
  if (manifest.totals.videoPending) {
    lines.push(`> ${manifest.totals.videoPending} more video episodes are still transcribing on Riverside; they are added as their transcripts finish (run \`build\` again).`);
    lines.push('');
  }

  lines.push('## Episode details: clippable moments');
  lines.push(`Timestamps target what **${HOST}** says (not a co-host or a guest). Format: \`@mm:ss–mm:ss — moment — why — *pillar*\`.`);
  lines.push('');
  for (const e of eps.filter(x => x.transcription_done)) {
    lines.push(`### ${e.date} — ${e.title}`);
    lines.push(`<!-- id:${e.recording_id} -->`);
    const meta = [`**recording_id:** \`${e.recording_id}\``];
    if (e.guest) meta.push(`**guest:** ${e.guest}`);
    if (e.duration_min) meta.push(`**~${e.duration_min} min**`);
    meta.push(e.clip_status === 'live' ? '**✂️ cuttable now**' : e.clip_status === 'archived' ? '**🗄️ archived (re-source video)**' : '');
    lines.push(meta.filter(Boolean).join('  ·  '));
    const t = e.tag;
    if (t) {
      if (t.topic) lines.push(`**Topic:** ${t.topic}`);
      if (t.keywords?.length) lines.push(`**Keywords:** ${t.keywords.join(', ')}`);
      if (t.moments?.length) {
        lines.push('**Moments:**');
        for (const m of t.moments) {
          const range = m.end ? `${m.start}–${m.end}` : m.start;
          const why = m.why ? ` — ${m.why}` : '';
          const pillar = m.pillar ? ` — *${m.pillar}*` : '';
          lines.push(`- \`@${range}\` — ${m.title}${why}${pillar}`);
        }
      }
    } else {
      lines.push(`_Untagged — transcript ready (\`${path.join(TX_DIR, e.recording_id + '.txt')}\`). Run the tagging step._`);
    }
    lines.push('');
  }

  lines.push('## Skipped (not clippable)');
  lines.push(`Seen and intentionally excluded by \`build\`: **${manifest.totals.audioOnly} audio-only** recordings (old pre-video / rerun uploads — no video track) and **${manifest.skipped.junk.length} junk/derivative** recordings (test sessions, snackables, intros).`);
  lines.push('');
  if (manifest.skipped.junk.length) {
    lines.push('<details><summary>Junk / derivative recordings skipped</summary>');
    lines.push('');
    for (const j of manifest.skipped.junk) lines.push(`- ${j.date} — ${j.title} (\`${shortId(j.id)}\`)`);
    lines.push('');
    lines.push('</details>');
    lines.push('');
  }
  return lines.join('\n');
}

async function cmdBuild() {
  const dry = !!flag('dry-run');
  const noDownload = !!flag('no-download');
  const limit = flag('limit') ? Number(flag('limit')) : null;

  process.stderr.write('enumerating Riverside backlog…\n');
  const records = enumerate();
  const { episodes, audioOnly, junk } = classify(records);

  const videoDone = episodes.filter(e => e.transcription_done).length;
  const videoPending = episodes.length - videoDone;

  if (dry) {
    console.log('=== catalog build --dry-run ===');
    console.log(`total recordings:   ${records.length}`);
    console.log(`video episodes:     ${episodes.length}  (transcript done: ${videoDone}, pending: ${videoPending})`);
    console.log(`audio-only skipped: ${audioOnly.length}`);
    console.log(`junk skipped:       ${junk.length}`);
    const collapsed = episodes.reduce((n, e) => n + e.dup_ids.length, 0);
    console.log(`same-day takes collapsed into keepers: ${collapsed}`);
    console.log('\nmost-recent video+done episodes:');
    episodes.filter(e => e.transcription_done).slice(0, 15)
      .forEach(e => console.log(`  ${e.date}  ${shortId(e.recording_id)}  ${e.title}`));
    return;
  }

  ensureDir(CAT_DIR); ensureDir(TX_DIR); ensureDir(TAGS_DIR);

  let work = episodes.filter(e => e.transcription_done);
  if (limit) work = work.slice(0, limit);
  let got = 0;
  for (const e of work) {
    if (!noDownload) {
      const txt = await downloadTranscript(e, 'txt');
      await downloadTranscript(e, 'srt');
      if (txt) got++;
    }
    const srtPath = path.join(TX_DIR, `${e.recording_id}.srt`);
    if (fs.existsSync(srtPath)) e.duration_min = srtDurationMin(fs.readFileSync(srtPath, 'utf8'));
    e.tag = readTag(e.recording_id);
  }
  process.stderr.write(`transcripts present for ${work.length} episodes (${got} downloaded this run)\n`);

  const noProbe = !!flag('no-probe');
  let live = 0;
  if (!noProbe) {
    process.stderr.write('probing clip availability…\n');
    for (const e of work) { e.clip_status = await probeClip(e.raw_video_url); if (e.clip_status === 'live') live++; }
    process.stderr.write(`clippable now: ${live}/${work.length} (rest deep-archived on Riverside)\n`);
  }

  const manifest = {
    generated_at: new Date().toISOString(),
    show: SHOW,
    totals: {
      total: records.length,
      video: episodes.length,
      videoDone,
      videoPending,
      audioOnly: audioOnly.length,
      junk: junk.length,
    },
    episodes: episodes.map(e => ({
      recording_id: e.recording_id,
      date: e.date,
      title: e.title,
      guest: e.guest,
      transcription_done: e.transcription_done,
      duration_min: e.duration_min || null,
      clip_status: e.clip_status || 'unknown',
      dup_ids: e.dup_ids,
      txt: e.transcription_done ? path.join(TX_DIR, `${e.recording_id}.txt`) : null,
      srt: e.transcription_done ? path.join(TX_DIR, `${e.recording_id}.srt`) : null,
      tag: e.tag || null,
    })),
    skipped: {
      audioOnlySample: audioOnly.slice(0, 10).map(r => ({ date: (r.created_date || '').slice(0, 10), title: r.name, id: r.recording_id })),
      junk: junk.map(r => ({ date: (r.created_date || '').slice(0, 10), title: r.name, id: r.recording_id })),
    },
  };
  await fsp.writeFile(MANIFEST, JSON.stringify(manifest, null, 2));

  const untagged = work.filter(e => !e.tag).length;
  if (work.length - untagged === 0 && work.length > 0 && fs.existsSync(NOTE_PATH) && !flag('allow-empty')) {
    console.error(`REFUSING to overwrite ${NOTE_PATH}: 0/${work.length} episodes tagged (tag store empty at ${TAGS_DIR}). This would erase all tags — restore the tag store or pass --allow-empty.`);
    process.exit(1);
  }

  ensureDir(path.dirname(NOTE_PATH));
  await fsp.writeFile(NOTE_PATH, renderNote(manifest));
  console.log(`wrote ${NOTE_PATH}`);
  console.log(`manifest: ${MANIFEST}`);
  console.log(`tagged ${work.length - untagged}/${work.length} ready episodes — ${untagged} await tagging (\`catalog-episodes.mjs ready\`).`);
}

function cmdReady() {
  if (!fs.existsSync(MANIFEST)) { console.error('no manifest — run `build` first'); process.exit(1); }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  let ready = manifest.episodes.filter(e => e.transcription_done && !readTag(e.recording_id));
  const limit = flag('limit') ? Number(flag('limit')) : null;
  if (limit) ready = ready.slice(0, limit);
  if (flag('json')) { console.log(JSON.stringify(ready.map(e => ({ recording_id: e.recording_id, date: e.date, title: e.title, txt: e.txt, srt: e.srt })), null, 2)); return; }
  for (const e of ready) console.log(`${e.recording_id}\t${e.date}\t${e.title}`);
  console.error(`\n${ready.length} episodes ready to tag.`);
}

function cmdStats() {
  const records = enumerate();
  const { episodes, audioOnly, junk } = classify(records);
  const videoDone = episodes.filter(e => e.transcription_done).length;
  console.log(`total: ${records.length} | video: ${episodes.length} (done ${videoDone}, pending ${episodes.length - videoDone}) | audio-only: ${audioOnly.length} | junk: ${junk.length}`);
}

const commands = { build: cmdBuild, ready: cmdReady, stats: cmdStats };
(async () => {
  const fn = commands[cmd];
  if (!fn) { console.error(USAGE); process.exit(1); }
  try { await fn(); }
  catch (e) { console.error(`error: ${e.message}`); process.exit(1); }
})();
