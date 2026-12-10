#!/usr/bin/env node
/**
 * footage.mjs: the tagged media library. Every video and audio file under the brand's footage folders, transcribed,
 * checked for whose voice it is, tagged with topics and clip-ready moments, and written into one searchable catalog.
 *
 * Commands (all take --client <slug>):
 *   scan [--dry-run] [--json]  walk library.roots, probe every file, drop duplicates, group into sessions. Ids are frozen:
 *                              a file keeps its id forever, new files get the next number.
 *   transcribe [--engine openai|groq|local|sidecar] [--dry-run] [--limit N] [--id x] [--force] [--retry-failed]
 *                              timed transcripts (transcribe.mjs). --dry-run prints hours and cost and sends nothing.
 *   tagtxt [--id x]            rewrite the 12 to 15 second stamped lines the tagger reads
 *   speaker [--calibrate]      is it actually them talking? Scores every transcript against the voice print
 *                              (../voice/speaker.py; voice print at ~/.cache/social-machine/<client>/voice/voiceprint.json)
 *   ready [--json]             items with a transcript and no valid tag
 *   shards [--json]            cut the untagged items into tagging batches (one source per batch)
 *   validate [--id x] [--strict] [--json]   check tag files: stamps copied from real lines, pillars from the brand's list
 *   build [--dry-run] [--allow-empty]       write the catalog note (paths.footage_catalog) and the manifest
 *   stats [--audit]            counts; --audit flags weak transcripts (holes, loops, low coverage, prompt echo)
 *   failed [--clear id|all]    transcription failures
 * Tagging itself: tag.mjs footage (a plain node batch that asks Claude, validates and repairs).
 *
 * Brand settings (brand.yaml):
 *   library.roots: [{path: ~/Footage, name: footage}]   folders on any drive; name is how the catalog refers to it
 *   library.sources: [{match: "Events/", slug: events, label: "Live events", kind: event, order: time}]
 *       kind decides the privacy rule (event and qa have audience members on camera, never named) and the tagging
 *       style (course, takes, misc). match is a path prefix inside a root, or /a regex/. Unmatched files are grouped
 *       by their top folder.
 *   library.exclude: ["Old Projects/"]   prefixes or /regex/ to leave out
 *   library.vocabulary: "names and terms"   teaches the transcriber how to spell them
 *   library.min_seconds (20), library.take_seconds (60), library.public_names: [names allowed in event tags]
 *   content.pillars: the fixed pillar list tags must use
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cacheDir, loadProject, projectGet, pythonBin, tool, wantsHelp } from '../../lib/env.mjs';
import { ENGINES, chunkPlan, transcribeFile, toVtt as vttOf, defaultEngine } from './transcribe.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SKIP_REASONS = ['b-roll', 'silent', 'ad', 'music', 'slate', 'housekeeping', 'not-them', 'duplicate'];
export const KINDS = ['event', 'course', 'qa', 'takes', 'misc'];
const MEDIA_EXT = new Set(['mp4', 'mov', 'm4v', 'mkv', 'webm', 'wav', 'm4a', 'mp3']);
const VIDEO_EXT = new Set(['mp4', 'mov', 'm4v', 'mkv', 'webm']);
const SKIP_PATH_RE = /(^|\/)\._|(^|\/)\.[^/]+\/|\.fcpproj\/|\.fcpbundle\/|\.(?:prproj|drp)\//;
const SESSION_GAP_MIN = 90;

// ---------------------------------------------------------------- context (brand -> settings)
const rx = (s) => { const m = String(s).match(/^\/(.+)\/([a-z]*)$/); return m ? new RegExp(m[1], m[2]) : null; };
const matcher = (s) => { const r = rx(s); return r ? (p) => r.test(p) : (p) => p.startsWith(String(s)); };

export function context(project) {
  const home = (p) => String(p).replace(/^~(?=\/|$)/, os.homedir());
  const roots = (projectGet(project, 'library.roots', []) || []).map((r, i) => {
    const p = typeof r === 'string' ? r : r.path;
    const abs = path.isAbsolute(home(p)) ? home(p) : path.join(project.dir, p);
    return { path: abs, name: (typeof r === 'object' && r.name) || path.basename(abs) || `root${i + 1}` };
  });
  const cat = path.join(cacheDir(project.slug), 'footage');
  const tagsRoot = project.path('tags', 'catalogs/tags');
  return {
    slug: project.slug,
    persona: projectGet(project, 'voice.writing_model.persona', projectGet(project, 'name', 'the speaker')),
    roots,
    sources: (projectGet(project, 'library.sources', []) || []).map((s) => ({ ...s, test: matcher(s.match), kind: KINDS.includes(s.kind) ? s.kind : 'misc', order: s.order === 'number' ? 'number' : 'time' })),
    exclude: (projectGet(project, 'library.exclude', []) || []).map(matcher),
    rawDirs: new RegExp(`(^|/)(${(projectGet(project, 'library.raw_folders', ['raw', 'unremuxed', 'Recovered']) || []).map((x) => String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(/|$)`, 'i'),
    localTimeCameras: projectGet(project, 'library.local_time_cameras', ['NINJVP_']) || [],
    timezone: projectGet(project, 'posting.timezone', Intl.DateTimeFormat().resolvedOptions().timeZone),
    vocabulary: projectGet(project, 'library.vocabulary', '') || '',
    minSeconds: Number(projectGet(project, 'library.min_seconds', 20)),
    takeSeconds: Number(projectGet(project, 'library.take_seconds', 60)),
    publicNames: [projectGet(project, 'name', ''), ...(projectGet(project, 'library.public_names', []) || [])].filter(Boolean),
    pillars: (projectGet(project, 'content.pillars', []) || []).map(String),
    dir: cat,
    inventory: path.join(cat, 'inventory.json'),
    manifest: path.join(cat, 'manifest.json'),
    failed: path.join(cat, 'failed.json'),
    silent: path.join(cat, 'silent.json'),
    tx: path.join(cat, 'transcripts'),
    tagtxt: path.join(cat, 'tagtxt'),
    shards: path.join(cat, 'shards'),
    tags: path.join(tagsRoot, 'footage'),
    note: project.path('footage_catalog', 'catalogs/footage.md'),
    voiceprint: path.join(cacheDir(project.slug), 'voice', 'voiceprint.json'),
  };
}

// ---------------------------------------------------------------- small helpers (pure)
const pad2 = (n) => String(n).padStart(2, '0');
export function slugify(s, max = 48) { return String(s || '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max) || 'x'; }
export function mmss(sec) { const s = Math.max(0, Math.round(sec)); return `${pad2(Math.floor(s / 60))}:${pad2(s % 60)}`; }
export function toSec(stamp) { const m = String(stamp || '').match(/^(\d{1,3}):(\d{2})(?::(\d{2}))?$/); if (!m) return null; return m[3] != null ? +m[1] * 3600 + +m[2] * 60 + +m[3] : +m[1] * 60 + +m[2]; }
const fmtDur = (sec) => (sec < 60 ? `${Math.round(sec)}s` : `${Math.round(sec / 60)}m`);
const hours = (sec) => (sec / 3600).toFixed(1);
const readJson = (p, def) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return def; } };
const ensureDir = (p) => fs.mkdirSync(p, { recursive: true });
function writeAtomic(p, text) { ensureDir(path.dirname(p)); fs.writeFileSync(`${p}.part`, text); fs.renameSync(`${p}.part`, p); }
const writeJson = (p, obj) => writeAtomic(p, JSON.stringify(obj, null, 2) + '\n');
const cmpKeys = (a, b) => { for (let i = 0; i < a.length; i++) { if (a[i] < b[i]) return -1; if (a[i] > b[i]) return 1; } return 0; };

// ---------------------------------------------------------------- dates
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
export function folderDate(rel) {
  for (const seg of rel.split('/').slice(0, -1)) {
    let m = seg.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?\s+(\d{4}|\d{2})\b/i);
    if (m) { const y = m[2].length === 2 ? `20${m[2]}` : m[2]; return { date: `${y}-${pad2(MONTHS[m[1].toLowerCase()])}`, year: y }; }
    m = seg.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
    if (m) return { date: `${m[1]}-${m[2]}-${m[3]}`, year: m[1] };
    m = seg.match(/\b(20\d{2})\b/);
    if (m) return { date: m[1], year: m[1] };
  }
  return null;
}
export function inZone(iso, timeZone) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}:${p.second}` };
}
/** The date a file was recorded: from its name (camera and screen recorder patterns), its container, its folder, or its file time. */
export function parseDate(rel, creationTime, mtimeMs, { timezone = 'UTC', localTimeCameras = ['NINJVP_'] } = {}) {
  const base = path.basename(rel);
  let m;
  if ((m = base.match(/DJI_(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})_/))) return { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}:${m[6]}`, source: 'filename' };
  if ((m = base.match(/(\d{4})-(\d{2})-(\d{2})[ _](\d{2})-(\d{2})-(\d{2})/))) return { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}:${m[6]}`, source: 'filename' };
  if ((m = base.match(/Screen Recording (\d{4})-(\d{2})-(\d{2}) at (\d{1,2})\.(\d{2})\.(\d{2})\s?(AM|PM)/))) {
    const h = (+m[4] % 12) + (m[7] === 'PM' ? 12 : 0);
    return { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${pad2(h)}:${m[5]}:${m[6]}`, source: 'filename' };
  }
  const folder = folderDate(rel);
  let ct = null;
  if (creationTime) {
    // some recorders write local wall time with a fake "Z"; read those as they are
    if (localTimeCameras.some((p) => base.toUpperCase().startsWith(String(p).toUpperCase()))) { const mm = String(creationTime).match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})/); if (mm) ct = { date: mm[1], time: mm[2] }; }
    else ct = inZone(creationTime, timezone);
  }
  if (ct && (!folder || ct.date.startsWith(folder.year))) return { ...ct, source: 'container' };
  if (folder) return { date: folder.date, time: null, source: 'folder' };
  if (mtimeMs) return { date: inZone(new Date(mtimeMs).toISOString(), timezone).date, time: null, source: 'mtime' };
  return { date: null, time: null, source: 'none' };
}

// ---------------------------------------------------------------- naming
export function sourceOf(where, ctx) {
  const rel = where.slice(where.indexOf('/') + 1);
  for (const s of ctx.sources) if (s.test(rel) || s.test(where)) return { slug: s.slug || slugify(s.label), label: s.label || s.slug, kind: s.kind, order: s.order };
  const parts = rel.split('/');
  const top = parts.length > 1 ? parts[0] : where.split('/')[0];
  return { slug: slugify(top), label: top, kind: 'misc', order: 'time' };
}
export function titleOf(rel) {
  const stem = path.basename(rel).replace(/\.[^.]+$/, '');
  let m;
  if ((m = stem.match(/^NINJVP_S\d+_S\d+_T(\d+)$/i))) return `Take ${+m[1]}`;
  if ((m = stem.match(/^DJI_\d{8}(\d{2})(\d{2})\d{2}_(\d{4})_D$/i))) return `Drone clip ${m[3]} (${m[1]}:${m[2]})`;
  if ((m = stem.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2})-(\d{2})-(\d{2})$/))) return `Recording ${m[4]}:${m[5]}`;
  if ((m = stem.match(/^C(\d{4})$/i))) return `Take C${m[1]}`;
  return stem;
}
export function normStem(name) { return path.basename(name).replace(/\.[^.]+$/, '').toLowerCase().replace(/\s*-\s*(face|screen)$/, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
const takeNumber = (rel) => { const s = path.basename(rel).replace(/\.[^.]+$/, ''); let m; if ((m = s.match(/_T(\d+)$/i))) return +m[1]; if ((m = s.match(/_(\d{4})_D$/i))) return +m[1]; if ((m = s.match(/^C(\d{4})$/i))) return +m[1]; return null; };
const lessonNumber = (rel) => { const m = path.basename(rel).match(/^(\d+)\b/); return m ? +m[1] : null; };
export function sortKey(f) {
  if (f.order === 'number') return [f.leaf || '', lessonNumber(f.rel_path) ?? 9999, f.rel_path];
  return [f.date || '9999', f.time || '99', takeNumber(f.rel_path) ?? 999999, f.rel_path];
}

// ---------------------------------------------------------------- scan
function probe(abs) {
  const r = spawnSync(tool('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration,size:format_tags=creation_time:stream=index,codec_type,codec_name,channels,width,height', '-of', 'json', abs], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) return null;
  try { return JSON.parse(r.stdout); } catch { return null; }
}
function fingerprint(abs, bytes) {
  const h = crypto.createHash('sha1');
  const fd = fs.openSync(abs, 'r');
  try {
    const n = Math.min(1 << 20, bytes);
    const head = Buffer.alloc(n); fs.readSync(fd, head, 0, n, 0); h.update(head);
    if (bytes > n) { const tail = Buffer.alloc(n); fs.readSync(fd, tail, 0, n, bytes - n); h.update(tail); }
  } finally { fs.closeSync(fd); }
  h.update(String(bytes));
  return h.digest('hex').slice(0, 16);
}
export function listMedia(root) {
  const out = [];
  const walk = (dir) => {
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const abs = path.join(dir, e.name);
      const rel = path.relative(root.path, abs).split(path.sep).join('/');
      if (SKIP_PATH_RE.test(rel + (e.isDirectory() ? '/' : ''))) continue;
      if (e.isDirectory()) { walk(abs); continue; }
      const ext = e.name.split('.').pop().toLowerCase();
      if (MEDIA_EXT.has(ext)) out.push({ where: `${root.name}/${rel}`.normalize('NFC'), rel_path: rel.normalize('NFC'), root: root.name, abs, ext });
    }
  };
  walk(root.path);
  return out.sort((a, b) => a.where.localeCompare(b.where));
}

/**
 * Duplicates, in tiers; each file gets at most one rule (mutates files):
 *   1. sidecar: a wav or m4a beside a video of the same name is that video's audio, never a row of its own
 *   2. same name and length within half a second (also folds "- Face" and "- Screen" pairs)
 *   3. same byte size confirmed by a head and tail fingerprint (renamed copies)
 *   4. a raw recording (library.raw_folders) as long as a finished file from the same source
 * The kept copy: not raw, not named copy or backup, not a screen recording, the higher bitrate.
 */
export function dedupe(files, { rawDirs = /(^|\/)(raw)(\/|$)/i } = {}) {
  const byDir = new Map();
  for (const f of files) { const d = path.dirname(f.where); if (!byDir.has(d)) byDir.set(d, []); byDir.get(d).push(f); }
  for (const f of files) {
    if (!['wav', 'm4a'].includes(f.ext)) continue;
    const stem = path.basename(f.where).replace(/\.[^.]+$/, '').toLowerCase();
    const vid = (byDir.get(path.dirname(f.where)) || []).find((g) => VIDEO_EXT.has(g.ext) && path.basename(g.where).replace(/\.[^.]+$/, '').toLowerCase() === stem);
    if (vid) { f.skip = 'sidecar'; f.sidecar_of = vid.where; if (!vid.audio_sidecar || f.ext === 'wav') vid.audio_sidecar = f.where; }
  }
  const live = () => files.filter((f) => !f.skip && !f.dupe_of && f.duration_s > 0 && f.audio);
  const prio = (f) => (rawDirs.test(f.where) ? 1 : 5);
  const bitrate = (f) => (f.duration_s ? f.bytes / f.duration_s : 0);
  const isScreen = (f) => /\s-\s*screen\.[^.]+$/i.test(f.where);
  const isCopy = (f) => /(^|[\s/_-])(copy|backup|duplicate)([\s/._-]|$)/i.test(f.where);
  const keeperOf = (g) => [...g].sort((a, b) => prio(b) - prio(a) || (isCopy(a) - isCopy(b)) || (isScreen(a) - isScreen(b)) || bitrate(b) - bitrate(a) || a.where.localeCompare(b.where))[0];
  const mark = (group, rule) => {
    if (group.length < 2) return;
    const k = keeperOf(group);
    k.also_at = k.also_at || [];
    for (const g of group) if (g !== k) { g.dupe_of = k.where; g.dupe_rule = rule; k.also_at.push(g.where); }
  };
  const byStem = new Map();
  for (const f of live()) { const k = normStem(f.where); if (!byStem.has(k)) byStem.set(k, []); byStem.get(k).push(f); }
  for (const group of byStem.values()) {
    if (group.length < 2) continue;
    const sorted = [...group].sort((a, b) => a.duration_s - b.duration_s);
    let cluster = [sorted[0]];
    for (let i = 1; i <= sorted.length; i++) {
      if (i < sorted.length && sorted[i].duration_s - cluster[cluster.length - 1].duration_s <= 0.5) { cluster.push(sorted[i]); continue; }
      mark(cluster, 'name+length');
      if (i < sorted.length) cluster = [sorted[i]];
    }
  }
  const bySize = new Map();
  for (const f of live()) { if (!bySize.has(f.bytes)) bySize.set(f.bytes, []); bySize.get(f.bytes).push(f); }
  for (const group of bySize.values()) {
    if (group.length < 2) continue;
    const byFp = new Map();
    for (const f of group) { f.fingerprint = f.fingerprint || (f.abs ? fingerprint(f.abs, f.bytes) : null); if (!f.fingerprint) continue; if (!byFp.has(f.fingerprint)) byFp.set(f.fingerprint, []); byFp.get(f.fingerprint).push(f); }
    for (const g of byFp.values()) mark(g, 'fingerprint');
  }
  const normal = live().filter((f) => !rawDirs.test(f.where));
  for (const f of live()) {
    if (!rawDirs.test(f.where)) continue;
    const twin = normal.find((g) => g.source === f.source && Math.abs(g.duration_s - f.duration_s) <= 0.5);
    if (twin) mark([twin, f], 'raw-copy');
  }
}

/** Sessions: one event day or one course folder. By time: a new day or a gap over 90 minutes starts a new session. */
export function groupSessions(items) {
  const bySource = new Map();
  for (const it of items) { if (!bySource.has(it.source)) bySource.set(it.source, []); bySource.get(it.source).push(it); }
  const sessions = [];
  for (const [slug, list] of bySource) {
    list.sort((a, b) => cmpKeys(sortKey(a), sortKey(b)));
    const src = list[0];
    let cur = null, prevEnd = null;
    const dayCount = new Map();
    for (const it of list) {
      let key, label;
      if (src.order === 'number') { key = `${slug}/${slugify(it.leaf || 'main')}`; label = `${src.source_label} (${it.leaf || 'main'})`; }
      else {
        const day = it.date || 'undated';
        const ts = it.date && it.time ? Date.parse(`${it.date}T${it.time}`) : null;
        const gap = cur && ts != null && prevEnd != null ? (ts - prevEnd) / 60000 : 0;
        if (cur && cur.day === day && gap <= SESSION_GAP_MIN) { key = cur.id; label = cur.label; }
        else {
          const n = (dayCount.get(day) || 0) + 1; dayCount.set(day, n);
          key = `${slug}/${day}${n > 1 ? `-${n}` : ''}`;
          label = `${src.source_label}, ${day}${it.leaf ? ` (${it.leaf})` : ''}${n > 1 ? ` part ${n}` : ''}`;
        }
        prevEnd = ts != null ? ts + (it.duration_s || 0) * 1000 : prevEnd;
        cur = { id: key, label, day };
      }
      let s = sessions.find((x) => x.id === key);
      if (!s) { s = { id: key, source: slug, label, kind: src.kind, date: it.date || null, items: [], seconds: 0 }; sessions.push(s); }
      it.session = key; it.session_label = label; it.seq = s.items.length + 1;
      s.items.push(it.id); s.seconds += it.duration_s || 0;
    }
  }
  return sessions;
}

/** Frozen ids: old ids stay; new files get the next number after the highest one their source ever had. */
export function assignIds(files, prevIds = []) {
  const next = new Map();
  const bump = (id) => { const m = String(id || '').match(/^(.*)-(\d{3,})$/); if (m) next.set(m[1], Math.max(next.get(m[1]) || 1, +m[2] + 1)); };
  for (const id of prevIds) bump(id);
  for (const f of files) if (f.id) bump(f.id);
  const assign = (f) => { const s = f.source || 'misc'; const n = next.get(s) || 1; next.set(s, n + 1); f.id = `${s}-${String(n).padStart(3, '0')}`; };
  const keep = files.filter((f) => !f.skip && !f.dupe_of);
  const per = new Map();
  for (const it of keep) { if (!per.has(it.source)) per.set(it.source, []); per.get(it.source).push(it); }
  for (const list of per.values()) { list.sort((a, b) => cmpKeys(sortKey(a), sortKey(b))); for (const it of list) if (!it.id) assign(it); }
  for (const f of files) if (!f.id && f.skip !== 'excluded') assign(f);
}

export function scan(ctx, { log = () => {}, probeFn = probe } = {}) {
  if (!ctx.roots.length) throw new Error('brand.yaml has no library.roots (the folders your footage lives in)');
  const prev = readJson(ctx.inventory, { files: [] });
  const prevBy = new Map(prev.files.map((f) => [f.where, f]));
  const files = [];
  const found = [];
  let probed = 0;
  for (const root of ctx.roots) {
    if (!fs.existsSync(root.path)) { log(`not found (drive not connected?): ${root.path}`); continue; }
    found.push(...listMedia(root));
  }
  for (const f of found) {
    const st = fs.statSync(f.abs);
    const old = prevBy.get(f.where);
    let rec = { where: f.where, root: f.root, rel_path: f.rel_path, ext: f.ext, bytes: st.size, mtime_ms: Math.round(st.mtimeMs) };
    if (ctx.exclude.some((t) => t(f.rel_path) || t(f.where))) { rec.skip = 'excluded'; files.push(rec); continue; }
    if (old && old.bytes === st.size && old.mtime_ms === rec.mtime_ms && old.duration_s != null) {
      rec = { ...old, skip: undefined, dupe_of: undefined, dupe_rule: undefined, also_at: undefined, audio_sidecar: undefined, sidecar_of: undefined };
    } else {
      const p = probeFn(f.abs); probed++;
      if (!p) { rec.probe_error = true; rec.duration_s = 0; }
      else {
        rec.duration_s = +(p.format?.duration || 0);
        rec.creation_time = p.format?.tags?.creation_time || null;
        const a = (p.streams || []).filter((s) => s.codec_type === 'audio');
        const v = (p.streams || []).find((s) => s.codec_type === 'video');
        rec.audio = a.length ? { codec: a[0].codec_name, channels: a[0].channels || 1, streams: a.length } : null;
        rec.video = v ? `${v.codec_name} ${v.width}x${v.height}` : null;
      }
      if (old?.id) rec.id = old.id;
      if (old?.fingerprint && old.bytes === st.size) rec.fingerprint = old.fingerprint;
    }
    rec.abs = f.abs;
    const src = sourceOf(rec.where, ctx);
    rec.source = src.slug; rec.source_label = src.label; rec.kind = src.kind; rec.order = src.order;
    const dir = path.dirname(rec.rel_path);
    rec.leaf = dir === '.' ? null : dir.split('/').pop();
    const d = parseDate(rec.rel_path, rec.creation_time, rec.mtime_ms, ctx);
    rec.date = d.date; rec.time = d.time; rec.date_source = d.source;
    rec.title = titleOf(rec.rel_path);
    if (!rec.audio) rec.skip = 'no-audio';
    files.push(rec);
  }
  dedupe(files, ctx);
  assignIds(files, prev.files.map((f) => f.id).filter(Boolean));
  const items = files.filter((f) => !f.skip && !f.dupe_of);
  const sessions = groupSessions(items);
  const foundSet = new Set(found.map((g) => g.where));
  const missing = prev.files.filter((f) => f.id && !f.skip && !f.dupe_of && !foundSet.has(f.where)).map((f) => ({ id: f.id, where: f.where }));
  const totals = {
    files: files.length, excluded: files.filter((f) => f.skip === 'excluded').length, sidecars: files.filter((f) => f.skip === 'sidecar').length,
    no_audio: files.filter((f) => f.skip === 'no-audio').length, dupes: files.filter((f) => f.dupe_of).length, items: items.length,
    short: items.filter((f) => f.duration_s < ctx.minSeconds).length,
    hours: +hours(items.reduce((n, f) => n + (f.duration_s || 0), 0)), probed, missing: missing.length,
  };
  return {
    scanned_at: new Date().toISOString(), roots: ctx.roots.map((r) => ({ name: r.name, path: r.path })), totals, sessions,
    files: files.map((f) => { const { abs, ...rest } = f; return rest; }), missing,
  };
}

// ---------------------------------------------------------------- inventory access
export function loadInventory(ctx) { const inv = readJson(ctx.inventory, null); if (!inv) throw new Error('no inventory yet: run footage.mjs scan first'); return inv; }
export const itemsOf = (inv) => inv.files.filter((f) => !f.skip && !f.dupe_of);
export function absOf(ctx, where) { const name = where.split('/')[0]; const root = ctx.roots.find((r) => r.name === name); return root ? path.join(root.path, where.slice(name.length + 1)) : null; }
const P = (ctx) => ({
  vtt: (id) => path.join(ctx.tx, `${id}.vtt`), segs: (id) => path.join(ctx.tx, `${id}.json`), spk: (id) => path.join(ctx.tx, `${id}.speaker.json`),
  tagtxt: (id) => path.join(ctx.tagtxt, `${id}.txt`), tag: (id) => path.join(ctx.tags, `${id}.json`),
});
export function hasTranscript(ctx, id) { const p = P(ctx).vtt(id); return fs.existsSync(p) && fs.statSync(p).size > 0; }
export function readTag(ctx, id) { const p = P(ctx).tag(id); if (!fs.existsSync(p)) return null; try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return { _unparseable: true }; } }
export const itemKind = (f, ctx) => (f.duration_s < (ctx?.takeSeconds ?? 60) ? 'take' : 'long');

// ---------------------------------------------------------------- audio
export function parseAstats(stderr) {
  const out = [];
  let ch = null;
  for (const line of String(stderr).split('\n')) {
    let m;
    if ((m = line.match(/Channel:\s*(\d+)/))) ch = +m[1];
    else if (ch != null && (m = line.match(/RMS level dB:\s*(-?[\d.]+|-inf)/))) { out.push({ ch, rms: m[1] === '-inf' ? -120 : +m[1] }); ch = null; }
  }
  return out;
}
/** Live channels are above -50 dB; take the loudest and any within 1.5 dB (a stereo pair). Mixing a lav and a room mic would comb filter. */
export function pickChannels(levels) {
  const live = levels.filter((l) => l.rms > -50);
  if (!live.length) return null;
  const top = Math.max(...live.map((l) => l.rms));
  return live.filter((l) => l.rms >= top - 1.5).map((l) => l.ch - 1);
}
const parseVolume = (s) => { const m = String(s).match(/mean_volume:\s*(-?[\d.]+)/); return m ? +m[1] : null; };
function runAsync(cmd, args) {
  return new Promise((resolve) => {
    const c = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => resolve({ code, stdout: out, stderr: err }));
    c.on('error', (e) => resolve({ code: -1, stdout: out, stderr: String(e) }));
  });
}
const ffmpeg = (args) => runAsync(tool('ffmpeg'), ['-nostdin', '-y', '-v', 'error', ...args]);

/** 16 kHz mono wav of an item: the loudest audio stream, or the live channels of a multichannel recorder. */
export async function extractWav(ctx, f, tmpDir) {
  const src = absOf(ctx, f.audio_sidecar || f.where);
  const wav = path.join(tmpDir, `${f.id}.wav`);
  const channels = f.audio_sidecar ? 2 : (f.audio?.channels || 1);
  const streams = f.audio_sidecar ? 1 : (f.audio?.streams || 1);
  let pick = 'mono';
  if (streams > 1) {
    const outs = [], args = ['-i', src, '-vn'];
    for (let i = 0; i < streams; i++) { const o = path.join(tmpDir, `${f.id}.s${i}.wav`); outs.push(o); args.push('-map', `0:a:${i}`, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', o); }
    const r = await ffmpeg(args);
    if (r.code !== 0) throw new Error(`ffmpeg streams: ${r.stderr.trim().slice(0, 200)}`);
    let best = null;
    for (let i = 0; i < outs.length; i++) {
      const a = await runAsync(tool('ffmpeg'), ['-nostdin', '-nostats', '-v', 'info', '-i', outs[i], '-af', 'volumedetect', '-f', 'null', '-']);
      const v = parseVolume(a.stderr) ?? -120;
      if (!best || v > best.v) best = { i, v };
    }
    fs.renameSync(outs[best.i], wav);
    for (const o of outs) fs.rmSync(o, { force: true });
    pick = `stream${best.i}`;
  } else if (channels >= 3) {
    const multi = path.join(tmpDir, `${f.id}.multi.wav`);
    let r = await ffmpeg(['-i', src, '-map', '0:a:0', '-vn', '-ar', '16000', '-c:a', 'pcm_s16le', multi]);
    if (r.code !== 0) throw new Error(`ffmpeg multi: ${r.stderr.trim().slice(0, 200)}`);
    r = await runAsync(tool('ffmpeg'), ['-nostdin', '-nostats', '-v', 'info', '-i', multi, '-af', 'astats=measure_overall=none:measure_perchannel=RMS_level', '-f', 'null', '-']);
    const chans = pickChannels(parseAstats(r.stderr));
    if (!chans) { fs.rmSync(multi, { force: true }); return { wav: null, pick: 'silent' }; }
    const w = (1 / chans.length).toFixed(3);
    r = await ffmpeg(['-i', multi, '-af', `pan=mono|c0=${chans.map((c) => `${w}*c${c}`).join('+')}`, '-c:a', 'pcm_s16le', wav]);
    fs.rmSync(multi, { force: true });
    if (r.code !== 0) throw new Error(`ffmpeg pan: ${r.stderr.trim().slice(0, 200)}`);
    pick = chans.map((c) => `c${c}`).join('+');
  } else {
    const r = await ffmpeg(['-i', src, '-map', '0:a:0', '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav]);
    if (r.code !== 0) throw new Error(`ffmpeg: ${r.stderr.trim().slice(0, 200)}`);
  }
  const v = await runAsync(tool('ffmpeg'), ['-nostdin', '-nostats', '-v', 'info', '-i', wav, '-af', 'volumedetect', '-f', 'null', '-']);
  const mean = parseVolume(v.stderr);
  if (mean != null && mean < -55) { fs.rmSync(wav, { force: true }); return { wav: null, pick: 'silent', mean }; }
  return { wav, pick, mean };
}

// ---------------------------------------------------------------- transcripts
/** One line per 12 to 15 seconds, each starting with its own MM:SS stamp. The tagger copies stamps from here. */
export function toTagtxt(segments) {
  const lines = [];
  let cur = null, lastEnd = null;
  const close = () => { if (cur) { lines.push(`${mmss(cur.start)}  ${cur.text.trim()}`); cur = null; } };
  for (const s of segments) {
    if (cur && lastEnd != null && s.start - lastEnd > 15) close();
    if (!cur) cur = { start: s.start, text: '' };
    const span = s.end - cur.start;
    cur.text += (cur.text ? ' ' : '') + s.text.trim();
    lastEnd = s.end;
    if (span >= 15 || cur.text.length >= 280 || (span >= 12 && /[.!?]["')\]]?$/.test(cur.text))) close();
  }
  close();
  return lines.join('\n') + (lines.length ? '\n' : '');
}
export function writeTranscript(ctx, id, segments, meta) {
  const p = P(ctx);
  writeJson(p.segs(id), { id, ...meta, segments });
  writeAtomic(p.tagtxt(id), toTagtxt(segments));
  writeAtomic(p.vtt(id), vttOf(segments)); // last: the vtt is the "done" marker
}
export function tagtxtStamps(ctx, id) {
  const p = P(ctx).tagtxt(id);
  if (!fs.existsSync(p)) return null;
  const stamps = [];
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) { const m = line.match(/^(\d{1,3}:\d{2})\s/); if (m) stamps.push(m[1]); }
  return stamps;
}

export async function transcribeItem(ctx, f, { engine, tmpRoot }) {
  if (engine === 'sidecar') {
    const segs = await transcribeFile(absOf(ctx, f.where), { engine });
    writeTranscript(ctx, f.id, segs, { where: f.where, engine, created_at: new Date().toISOString() });
    return { segments: segs.length };
  }
  const tmpDir = path.join(tmpRoot, f.id);
  ensureDir(tmpDir);
  try {
    const { wav, pick, mean } = await extractWav(ctx, f, tmpDir);
    if (!wav) return { silent: true, mean };
    const segs = await transcribeFile(absOf(ctx, f.where), { engine, prompt: ctx.vocabulary, wav16: wav, duration: f.duration_s });
    writeTranscript(ctx, f.id, segs, { where: f.where, engine, model: ENGINES[engine]?.model || engine, audio_pick: pick, mean_db: mean, duration_s: f.duration_s, created_at: new Date().toISOString() });
    return { segments: segs.length };
  } finally { fs.rmSync(tmpDir, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------- the voice check
/** Share of their voice inside [a, b] seconds; null when under minSec of decided speech. */
export function voiceShare(speaker, a, b, minSec = 8) {
  if (!speaker?.windows) return null;
  let r = 0, o = 0;
  for (const w of speaker.windows) {
    const ov = Math.min(w.end, b) - Math.max(w.start, a);
    if (ov <= 0) continue;
    if (w.label === 'self') r += ov; else if (w.label === 'other') o += ov;
  }
  return r + o >= minSec ? { share: r / (r + o), decided: r + o } : null;
}
export function voiceCheck(tag, speaker, persona = 'them') {
  const errors = [], warns = [];
  if (!speaker || !tag || tag.skip === true) return { errors, warns };
  const pct = (x) => `${Math.round(x * 100)}%`;
  if (speaker.spoken_s >= 20) {
    if (tag.speaker === 'self' && speaker.self_share < 0.5) warns.push(`voice print: only ${pct(speaker.self_share)} of the speech is ${persona} but the tag says speaker self`);
    if (tag.speaker === 'other' && speaker.self_share > 0.7) warns.push(`voice print: ${pct(speaker.self_share)} of the speech is ${persona} but the tag says speaker other`);
  }
  for (const [i, m] of (tag.moments || []).entries()) {
    const s = toSec(m.start), e = toSec(m.end);
    if (s == null || e == null) continue;
    const v = voiceShare(speaker, s, e);
    if (!v) continue;
    if (v.share < 0.5) errors.push(`moment ${i + 1} (${m.start} to ${m.end}): the voice there is not ${persona} (${pct(v.share)} by voice print); move it onto their lines or drop it`);
    else if (v.share < 0.7) warns.push(`moment ${i + 1} (${m.start} to ${m.end}): mixed voices (${pct(v.share)} ${persona})`);
  }
  return { errors, warns };
}

// ---------------------------------------------------------------- validate
/** Names in an event or qa tag that are not on the brand's public list: audience members are never named. */
export function suspectNames(text, allowed = []) {
  const names = [];
  for (const m of String(text).matchAll(/(^|[.!?:]\s+|\s)((?:[A-Z][a-z]{2,}\s+)+[A-Z][a-z]{2,})\b/g)) {
    let words = m[2].split(/\s+/);
    if (m[1] !== ' ') words = words.slice(1);
    if (words.length >= 2) names.push(words.join(' '));
  }
  const ok = new Set(allowed.map((a) => a.toLowerCase()));
  return [...new Set(names.filter((n) => !ok.has(n.toLowerCase())))];
}

export function validateTag(tag, item, stamps, { pillars = [], takeSeconds = 60, publicNames = [], speaker = null, persona = 'them' } = {}) {
  const errors = [], warns = [];
  if (!tag || tag._unparseable) return { ok: false, errors: ['tag file is not valid JSON'], warns };
  const vc = voiceCheck(tag, speaker, persona);
  errors.push(...vc.errors); warns.push(...vc.warns);
  if (tag.id !== item.id) errors.push(`id "${tag.id}" does not match the file name "${item.id}"`);
  const kind = item.duration_s < takeSeconds ? 'take' : 'long';
  if (tag.kind !== kind) errors.push(`kind must be "${kind}" for this ${Math.round(item.duration_s)} s file`);
  if (!stamps) errors.push('no tagtxt for this id (transcript missing)');
  const last = stamps?.length ? stamps[stamps.length - 1] : null;
  if (last && tag.read_to !== last) errors.push(`read_to "${tag.read_to}" is not the last line stamp "${last}" (read the whole file)`);
  if (typeof tag.topic !== 'string' || !tag.topic.trim()) errors.push('topic is empty');
  else if (tag.topic.length > 240) warns.push('topic over 240 characters');
  const kws = Array.isArray(tag.keywords) ? tag.keywords : null;
  if (!kws) errors.push('keywords must be an array');
  else {
    if (kws.some((k) => typeof k !== 'string' || !k.trim())) errors.push('keywords contain an empty entry');
    if (kws.some((k) => typeof k === 'string' && k !== k.toLowerCase())) errors.push('keywords must be lowercase');
    if (new Set(kws).size !== kws.length) errors.push('keywords contain duplicates');
  }
  const pl = Array.isArray(tag.pillars) ? tag.pillars : null;
  if (!pl) errors.push('pillars must be an array');
  else if (pillars.length) for (const p of pl) if (!pillars.includes(p)) errors.push(`pillar "${p}" is not one of: ${pillars.join(' · ')}`);
  const moments = Array.isArray(tag.moments) ? tag.moments : null;
  if (!moments) errors.push('moments must be an array');
  if (tag.skip === true) {
    if (!SKIP_REASONS.includes(tag.reason)) errors.push(`skip reason "${tag.reason}" is not one of: ${SKIP_REASONS.join(', ')}`);
    if (moments && moments.length) errors.push('a skipped file has no moments');
    return { ok: !errors.length, errors, warns };
  }
  if (!['self', 'mixed', 'other'].includes(tag.speaker)) errors.push('speaker must be self, mixed or other');
  if (kws) {
    const [lo, hi] = kind === 'take' ? [5, 10] : [10, 20];
    if (kws.length < 3) errors.push(`only ${kws.length} keywords (need at least 3)`);
    else if (kws.length < lo || kws.length > hi) warns.push(`${kws.length} keywords (aim for ${lo} to ${hi})`);
  }
  if (pl && (pl.length < 1 || pl.length > 3)) errors.push('pillars needs 1 to 3 values');
  if (tag.speaker === 'other') { if (moments && moments.length) errors.push('speaker "other" means no moments'); }
  else if (moments) {
    if (moments.length < 1) errors.push('no moments (use skip:true with a reason, or speaker "other")');
    if (moments.length > 10) errors.push(`${moments.length} moments (max 10)`);
    else if (kind === 'long' && (moments.length < 4 || moments.length > 8)) warns.push(`${moments.length} moments (aim for 4 to 8)`);
  }
  const set = new Set(stamps || []);
  for (const [i, m] of (moments || []).entries()) {
    const n = `moment ${i + 1}`;
    for (const k of ['start', 'end']) {
      if (!/^\d{1,3}:\d{2}$/.test(String(m[k]))) { errors.push(`${n} ${k} "${m[k]}" is not MM:SS`); continue; }
      if (stamps && !set.has(m[k])) errors.push(`${n} ${k} "${m[k]}" is not the stamp of any transcript line (copy it from the line start, never compute)`);
    }
    const s = toSec(m.start), e = toSec(m.end);
    if (s != null && e != null) {
      if (kind === 'take' ? e < s : e <= s) errors.push(`${n} end ${m.end} is not after start ${m.start}`);
      else if (kind === 'long' && (e - s < 20 || e - s > 360)) errors.push(`${n} is ${e - s} s long (20 s to 6 min)`);
      if (e > item.duration_s + 15) errors.push(`${n} end ${m.end} is past the end of a ${Math.round(item.duration_s)} s file`);
    }
    if (typeof m.title !== 'string' || !m.title.trim()) errors.push(`${n} has no title`);
    if (typeof m.why !== 'string' || !m.why.trim()) errors.push(`${n} has no why`);
    if (pillars.length && !pillars.includes(m.pillar)) errors.push(`${n} pillar "${m.pillar}" is not one of the brand's pillars`);
  }
  if (['event', 'qa'].includes(item.kind)) {
    const sus = suspectNames([tag.topic, ...(moments || []).flatMap((m) => [m.title, m.why])].join(' '), publicNames);
    if (sus.length) warns.push(`possible person names in an event tag: ${sus.join(', ')} (audience members are never named; add public people to library.public_names)`);
  }
  return { ok: !errors.length, errors, warns };
}
export function tagStatus(ctx, f) {
  const tag = readTag(ctx, f.id);
  if (!tag) return { tag: null, valid: false, errors: [] };
  const r = validateTag(tag, f, tagtxtStamps(ctx, f.id), { ...ctx, speaker: readJson(P(ctx).spk(f.id), null) });
  return { tag, valid: r.ok, errors: r.errors, warns: r.warns };
}

// ---------------------------------------------------------------- shards
/** A batch is an in order slice of ONE source (the privacy rule is per source): up to 90 min or 40 items. */
export function cutShards(items, { maxSec = 90 * 60, maxItems = 40, foldSec = 20 * 60, foldItems = 10, takeSeconds = 60 } = {}) {
  const shards = [];
  const bySource = new Map();
  for (const f of items) { const k = f.source || String(f.session || '').split('/')[0]; if (!bySource.has(k)) bySource.set(k, []); bySource.get(k).push(f); }
  for (const [source, list] of bySource) {
    list.sort((a, b) => String(a.session).localeCompare(String(b.session)) || (a.seq || 0) - (b.seq || 0));
    const packs = [];
    let cur = [], sec = 0;
    for (const f of list) {
      if (cur.length && (sec + f.duration_s > maxSec || cur.length >= maxItems)) { packs.push(cur); cur = []; sec = 0; }
      cur.push(f); sec += f.duration_s;
    }
    if (cur.length) {
      const prev = packs[packs.length - 1];
      const prevSec = prev ? prev.reduce((n, f) => n + f.duration_s, 0) : 0;
      if (prev && sec < foldSec && cur.length <= foldItems && prevSec + sec <= maxSec + foldSec && prev.length + cur.length <= maxItems + foldItems) prev.push(...cur);
      else packs.push(cur);
    }
    packs.forEach((p, i) => {
      const kinds = new Set(p.map((f) => (f.duration_s < takeSeconds ? 'take' : 'long')));
      shards.push({ shard_id: `${slugify(source, 60)}-${pad2(i + 1)}`, source, sessions: [...new Set(p.map((f) => f.session))], kind: kinds.size === 1 ? [...kinds][0] : 'mixed', items: p });
    });
  }
  return shards;
}

/** What the tagger needs for each untagged item (tag.mjs reads this). */
export function readyItems(ctx, inv) {
  const p = P(ctx);
  const silent = readJson(ctx.silent, {});
  return itemsOf(inv).filter((f) => f.duration_s >= ctx.minSeconds && !silent[f.id] && hasTranscript(ctx, f.id) && !tagStatus(ctx, f).valid).map((f) => ({
    id: f.id, source: f.source, source_label: f.source_label, session: f.session, session_label: f.session_label, seq: f.seq, kind: f.kind, date: f.date, title: f.title,
    duration_s: Math.round(f.duration_s), item_kind: itemKind(f, ctx), where: f.where, tagtxt: p.tagtxt(f.id), speaker: fs.existsSync(p.spk(f.id)) ? p.spk(f.id) : null, out: p.tag(f.id),
  }));
}

// ---------------------------------------------------------------- build
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
export function renderNote(man, ctx) {
  const eps = man.items;
  const voice = (e) => (e.self_share == null ? 'not checked' : e.self_share >= 0.7 ? `${ctx.persona} ${Math.round(e.self_share * 100)}%` : e.self_share >= 0.4 ? `mixed ${Math.round(e.self_share * 100)}%` : `other (${Math.round(e.self_share * 100)}%)`);
  const t = man.totals;
  const L = [];
  L.push(`# Footage library: ${ctx.persona}`, '');
  L.push(`Every recording in the footage folders, transcribed and tagged so a topic search finds the exact minute. Search it with \`search.mjs "topic"\` or grep this file, then cut a clip from the file in **Where** at the moment's times. Built by \`footage.mjs build\`; change tags in the tag files (\`${path.relative(path.dirname(ctx.note), ctx.tags) || ctx.tags}\`), never here.`, '');
  L.push(`**Inventory:** ${t.files} files · ${t.items} unique (${t.dupes} duplicate copies, ${t.sidecars} audio sidecars) · ${t.hours} h · ${t.withTranscript} transcribed · ${t.tagged} tagged${t.invalidTags ? ` · ${t.invalidTags} tags failing validation` : ''}.`, '');
  L.push('## Index', '');
  L.push('| Source | Session | Date | id | Title | Length | Voice | Pillars | Keywords | Where |');
  L.push('|---|---|---|---|---|---|---|---|---|---|');
  for (const e of eps) {
    const tg = e.tag;
    let kw;
    if (tg?.skip) kw = `skip (${tg.reason})`;
    else if (tg) kw = tg.keywords.join(', ');
    else if (e.tag_invalid) kw = 'tag fails validation';
    else if (e.has_transcript) kw = 'untagged';
    else if (e.skip) kw = `(${e.skip})`;
    else kw = 'transcript pending';
    L.push(`| ${cell(e.source_label)} | \`${e.session}\` | ${e.date || ''} | \`${e.id}\` | ${cell(e.title)} | ${fmtDur(e.duration_s)} | ${voice(e)} | ${cell(tg?.pillars?.join(', ') || '')} | ${cell(kw)} | \`${cell(e.where)}\` |`);
  }
  L.push('', '## Moments', '', `Format: \`@MM:SS to MM:SS\`, the lesson, why it works as a clip, *pillar*. Refer to one as \`footage:<id>@MM:SS\`.`, '');
  for (const s of man.sessions) {
    const ready = eps.filter((e) => e.session === s.id && e.has_transcript);
    if (!ready.length) continue;
    L.push(`### ${s.label} · ${s.items.length} items · ${Math.round(s.seconds / 60)} min`, `<!-- session:${s.id} -->`, '');
    for (const e of ready) {
      L.push(`#### ${e.date || 'undated'}: ${e.title}`, `<!-- id:${e.id} -->`);
      L.push(`**id:** \`${e.id}\` · **${fmtDur(e.duration_s)}** · **voice:** ${voice(e)} · **where:** \`${e.where}\``);
      const tg = e.tag;
      if (tg?.skip) L.push(`_Skipped: ${tg.reason}. ${tg.topic || ''}_`);
      else if (tg) {
        if (tg.topic) L.push(`**Topic:** ${tg.topic}`);
        if (tg.keywords?.length) L.push(`**Keywords:** ${tg.keywords.join(', ')}`);
        if (tg.speaker === 'other') L.push(`_Someone other than ${ctx.persona} talks here; searchable, no moments._`);
        for (const m of tg.moments || []) L.push(`- \`@${m.start} to ${m.end}\` ${m.title}${m.why ? `. ${m.why}` : ''}${m.pillar ? ` *${m.pillar}*` : ''}`);
      } else if (e.tag_invalid) L.push(`_The tag fails validation: \`footage.mjs validate --id ${e.id}\`._`);
      else L.push('_Untagged: run `tag.mjs footage`._');
      L.push('');
    }
  }
  if (man.skipped.dupes.length || man.skipped.no_audio.length) {
    L.push('## Left out', '');
    for (const d of man.skipped.dupes) L.push(`- \`${cell(d.where)}\` is a copy of \`${d.dupe_of}\` (${d.rule})`);
    for (const d of man.skipped.no_audio) L.push(`- \`${cell(d.where)}\` has no audio`);
    L.push('');
  }
  return L.join('\n');
}

export function buildManifest(ctx, inv) {
  const p = P(ctx);
  const silent = readJson(ctx.silent, {});
  const failed = readJson(ctx.failed, {});
  let withTranscript = 0, invalidTags = 0, tagged = 0;
  const items = itemsOf(inv).sort((a, b) => a.source.localeCompare(b.source) || a.session.localeCompare(b.session) || (a.seq || 0) - (b.seq || 0)).map((f) => {
    const tx = hasTranscript(ctx, f.id);
    const st = tx ? tagStatus(ctx, f) : { tag: readTag(ctx, f.id), valid: false };
    if (tx) withTranscript++;
    if (st.tag && !st.valid) invalidTags++;
    if (st.tag && st.valid) tagged++;
    const sp = tx ? readJson(p.spk(f.id), null) : null;
    return {
      id: f.id, source: f.source, source_label: f.source_label, kind: f.kind, item_kind: itemKind(f, ctx), session: f.session, session_label: f.session_label, seq: f.seq,
      date: f.date, time: f.time, title: f.title, where: f.where, path: absOf(ctx, f.where), duration_s: +Number(f.duration_s).toFixed(2), video: f.video, also_at: f.also_at || [],
      skip: silent[f.id] ? 'silent' : f.duration_s < ctx.minSeconds ? 'short' : null, has_transcript: tx, transcript: tx ? p.segs(f.id) : null, tagtxt: tx ? p.tagtxt(f.id) : null,
      self_share: sp ? sp.self_share : null, tag: st.valid ? st.tag : null, tag_invalid: !!(st.tag && !st.valid), failed: failed[f.id] || null,
    };
  });
  const byWhere = new Map(inv.files.map((f) => [f.where, f]));
  return {
    generated_at: new Date().toISOString(), roots: inv.roots, scanned_at: inv.scanned_at,
    totals: { ...inv.totals, withTranscript, tagged, invalidTags, silent: Object.keys(silent).length, failed: Object.keys(failed).length },
    sessions: inv.sessions, items,
    skipped: { dupes: inv.files.filter((f) => f.dupe_of).map((f) => ({ id: f.id, where: f.where, dupe_of: byWhere.get(f.dupe_of)?.id || f.dupe_of, rule: f.dupe_rule })), no_audio: inv.files.filter((f) => f.skip === 'no-audio').map((f) => ({ id: f.id, where: f.where })) },
  };
}

/** The transcriber sometimes repeats its vocabulary prompt over silence or music. */
export function promptEcho(text, vocabulary) {
  const terms = String(vocabulary || '').replace(/\.$/, '').split(/[.,]\s*/).map((x) => x.trim().toLowerCase()).filter((x) => x.length > 3);
  const t = String(text || '').toLowerCase();
  let run = 0, best = 0, last = -1;
  for (const term of terms) { const i = t.indexOf(term, last + 1); if (i >= 0) { run++; last = i; best = Math.max(best, run); } else run = 0; }
  return best >= 4;
}

// ---------------------------------------------------------------- CLI
async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const flag = (n, d) => { const a = argv.find((x) => x.startsWith(`--${n}=`)); if (a) return a.slice(n.length + 3); const i = argv.indexOf(`--${n}`); if (i < 0) return d; const nx = argv[i + 1]; return nx != null && !nx.startsWith('--') ? nx : true; };
  if (wantsHelp() || !cmd) { console.log('usage: footage.mjs <scan|transcribe|tagtxt|speaker|ready|shards|validate|build|stats|failed> --client <slug> [...]  (see the header of this file)'); process.exit(wantsHelp() ? 0 : 1); }
  const project = await loadProject();
  const ctx = context(project);
  const p = P(ctx);
  const log = (m) => console.error(`[footage] ${m}`);

  if (cmd === 'scan') {
    const inv = scan(ctx, { log });
    const t = inv.totals;
    console.log(`scan: ${t.files} files · ${t.excluded} excluded · ${t.sidecars} sidecars · ${t.no_audio} without audio · ${t.dupes} duplicates -> ${t.items} items, ${t.hours} h · ${inv.sessions.length} sessions · probed ${t.probed}${t.missing ? ` · ${t.missing} missing since last scan` : ''}`);
    if (flag('json')) console.log(JSON.stringify(inv.totals, null, 2));
    if (flag('dry-run')) { console.log('(dry run: inventory not written)'); return; }
    writeJson(ctx.inventory, inv);
    console.log(`wrote ${ctx.inventory}`);
    return;
  }
  const inv = loadInventory(ctx);
  const items = itemsOf(inv);
  const byId = new Map(items.map((f) => [f.id, f]));

  if (cmd === 'transcribe') {
    const engine = String(flag('engine', defaultEngine()));
    if (!ENGINES[engine]) throw new Error(`unknown engine "${engine}" (openai, groq, local, sidecar)`);
    const failed = readJson(ctx.failed, {}), silent = readJson(ctx.silent, {});
    const force = !!flag('force');
    let todo = items.filter((f) => f.duration_s >= Number(flag('min-seconds', ctx.minSeconds)) && (force || !hasTranscript(ctx, f.id)) && (force || !silent[f.id]) && (flag('retry-failed') || force || !failed[f.id]));
    if (flag('id')) todo = todo.filter((f) => f.id === flag('id'));
    if (flag('source')) todo = todo.filter((f) => f.source === flag('source'));
    if (flag('session')) todo = todo.filter((f) => f.session === flag('session'));
    if (flag('limit')) todo = todo.slice(0, Number(flag('limit')));
    const sec = todo.reduce((n, f) => n + f.duration_s, 0);
    console.log(`transcribe with ${engine}: ${todo.length} files, ${hours(sec)} h, ${todo.reduce((n, f) => n + chunkPlan(f.duration_s).length, 0)} requests, about $${((sec / 60) * ENGINES[engine].perMin).toFixed(2)}`);
    if (flag('dry-run') || !todo.length) return;
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-footage-'));
    let i = 0, done = 0, nFail = 0;
    const worker = async () => {
      while (i < todo.length) {
        const f = todo[i++];
        try {
          const r = await transcribeItem(ctx, f, { engine, tmpRoot });
          if (r.silent) { silent[f.id] = { mean_db: r.mean }; writeJson(ctx.silent, silent); log(`${f.id} silent`); continue; }
          delete failed[f.id]; writeJson(ctx.failed, failed); done++;
          log(`[${done}/${todo.length}] ${f.id} ${f.title} ${fmtDur(f.duration_s)}: ${r.segments} lines`);
        } catch (e) {
          nFail++;
          failed[f.id] = { engine, error: String(e.message).slice(0, 300), tries: (failed[f.id]?.tries || 0) + 1, where: f.where, at: new Date().toISOString() };
          writeJson(ctx.failed, failed);
          log(`${f.id} FAILED: ${failed[f.id].error}`);
        }
      }
    };
    try { await Promise.all(Array.from({ length: Math.min(Number(flag('jobs', 3)), todo.length) }, worker)); }
    finally { fs.rmSync(tmpRoot, { recursive: true, force: true }); }
    console.log(`done: ${done} transcribed, ${nFail} failed. Next: footage.mjs speaker (optional), then tag.mjs footage`);
    return;
  }
  if (cmd === 'tagtxt') {
    const ids = flag('id') ? [flag('id')] : fs.existsSync(ctx.tx) ? fs.readdirSync(ctx.tx).filter((f) => /^[^.]+\.json$/.test(f)).map((f) => f.slice(0, -5)) : [];
    let n = 0;
    for (const id of ids) { const j = readJson(p.segs(id), null); if (j?.segments) { writeAtomic(p.tagtxt(id), toTagtxt(j.segments)); n++; } }
    console.log(`rewrote ${n} tagtxt files`);
    return;
  }
  if (cmd === 'speaker') {
    if (!fs.existsSync(ctx.voiceprint)) throw new Error(`no voice print at ${ctx.voiceprint}. Make one from two or more clean clips of them alone: python modules/voice/speaker.py enroll --wav a.wav --wav b.wav --out "${ctx.voiceprint}"`);
    const calibrate = !!flag('calibrate');
    let todo = items.filter((f) => hasTranscript(ctx, f.id) && (flag('force') || calibrate || !fs.existsSync(p.spk(f.id))));
    if (flag('limit')) todo = todo.slice(0, Number(flag('limit')));
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-spk-'));
    try {
      const jobs = [];
      for (const f of todo) { const d = path.join(tmpRoot, f.id); ensureDir(d); try { const { wav } = await extractWav(ctx, f, d); if (wav) jobs.push({ id: f.id, wav, segments: p.segs(f.id), out: p.spk(f.id) }); } catch (e) { log(`${f.id}: ${e.message}`); } }
      if (!jobs.length) { console.log('nothing to score'); return; }
      const jf = path.join(tmpRoot, 'jobs.json');
      fs.writeFileSync(jf, JSON.stringify(jobs));
      const r = spawnSync(pythonBin(), [path.join(HERE, '..', 'voice', 'speaker.py'), calibrate ? 'calibrate' : 'score', '--jobs', jf, '--centroid', ctx.voiceprint], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, PYTHONWARNINGS: 'ignore', SM_FFMPEG: tool('ffmpeg') } });
      process.stdout.write(r.stdout || '');
      if (r.status !== 0) throw new Error(`speaker.py stopped: ${(r.stderr || '').trim().split('\n').slice(-3).join(' ')}`);
    } finally { fs.rmSync(tmpRoot, { recursive: true, force: true }); }
    return;
  }
  if (cmd === 'ready') {
    const r = readyItems(ctx, inv);
    if (flag('json')) { console.log(JSON.stringify(r, null, 2)); return; }
    for (const f of r) console.log(`${f.id}\t${f.session}\t${f.date || ''}\t${f.title}`);
    console.error(`${r.length} items ready to tag (tag.mjs footage)`);
    return;
  }
  if (cmd === 'shards') {
    const ready = readyItems(ctx, inv).map((r) => ({ ...byId.get(r.id), ...r }));
    const shards = cutShards(ready, ctx);
    ensureDir(ctx.shards);
    for (const f of fs.readdirSync(ctx.shards)) if (f.endsWith('.json')) fs.rmSync(path.join(ctx.shards, f));
    for (const s of shards) writeJson(path.join(ctx.shards, `${s.shard_id}.json`), { ...s, session_kind: s.items[0].kind, items: s.items.map((f) => ({ id: f.id, title: f.title, seq: f.seq, duration_s: f.duration_s, item_kind: f.item_kind, where: f.where, tagtxt: f.tagtxt, speaker: f.speaker, out: f.out })) });
    if (flag('json')) console.log(JSON.stringify(shards.map((s) => ({ shard_id: s.shard_id, items: s.items.length })), null, 2));
    else for (const s of shards) console.log(`${s.shard_id.padEnd(30)} ${s.kind.padEnd(5)} ${String(s.items.length).padStart(3)} items`);
    console.error(`${shards.length} shards in ${ctx.shards}`);
    return;
  }
  if (cmd === 'validate') {
    const targets = flag('id') ? [flag('id')] : fs.existsSync(ctx.tags) ? fs.readdirSync(ctx.tags).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)) : [];
    const out = targets.map((id) => {
      const f = byId.get(id);
      if (!f) return { id, ok: false, errors: [`"${id}" is not an item in the inventory`], warns: [] };
      const st = tagStatus(ctx, f);
      return st.tag ? { id, ok: st.valid, errors: st.errors, warns: st.warns || [] } : { id, ok: false, errors: ['no tag file'], warns: [] };
    });
    if (flag('json')) console.log(JSON.stringify(out, null, 2));
    else { for (const r of out) console.log(r.ok ? `PASS ${r.id}${r.warns.length ? `  (warn: ${r.warns.join('; ')})` : ''}` : `FAIL ${r.id}: ${r.errors.join('; ')}`); console.log(`${out.filter((r) => r.ok).length} pass, ${out.filter((r) => !r.ok).length} fail`); }
    if (flag('strict') && out.some((r) => !r.ok)) process.exit(1);
    return;
  }
  if (cmd === 'build') {
    const man = buildManifest(ctx, inv);
    if (flag('dry-run')) { console.log(JSON.stringify(man.totals, null, 2)); return; }
    writeJson(ctx.manifest, man);
    if (man.totals.withTranscript > 0 && man.totals.tagged === 0 && fs.existsSync(ctx.note) && !flag('allow-empty')) throw new Error(`refusing to overwrite ${ctx.note}: 0 of ${man.totals.withTranscript} items tagged (is the tag folder ${ctx.tags} empty?). Pass --allow-empty if that is intended.`);
    writeAtomic(ctx.note, renderNote(man, ctx));
    console.log(`wrote ${ctx.note}\nmanifest ${ctx.manifest}\nitems ${man.items.length} · transcribed ${man.totals.withTranscript} · tagged ${man.totals.tagged} · invalid ${man.totals.invalidTags}`);
    return;
  }
  if (cmd === 'stats') {
    const tx = items.filter((f) => hasTranscript(ctx, f.id));
    const tagged = tx.filter((f) => tagStatus(ctx, f).valid);
    console.log(`items ${items.length} (${inv.totals.hours} h) · transcribed ${tx.length} · tagged ${tagged.length} · failed ${Object.keys(readJson(ctx.failed, {})).length}`);
    if (!flag('audit')) return;
    const flagged = [];
    for (const f of tx) {
      const j = readJson(p.segs(f.id), null);
      if (!j?.segments?.length) { flagged.push(`${f.id}: no lines`); continue; }
      const segs = j.segments, last = segs[segs.length - 1].end;
      const words = segs.reduce((n, s) => n + s.text.split(/\s+/).filter(Boolean).length, 0);
      const counts = new Map();
      for (const s of segs) { const k = s.text.trim().toLowerCase(); counts.set(k, (counts.get(k) || 0) + 1); }
      const loop = [...counts].filter(([k, n]) => n > 5 && k.length > 3).map(([k, n]) => `"${k.slice(0, 30)}" x${n}`);
      let gap = segs[0].start, gapAt = 0;
      for (let i = 1; i < segs.length; i++) { const g = segs[i].start - segs[i - 1].end; if (g > gap) { gap = g; gapAt = segs[i - 1].end; } }
      const why = [];
      if (last / f.duration_s < 0.8) why.push(`covers ${Math.round((100 * last) / f.duration_s)}%`);
      if (gap > 45) why.push(`a ${Math.round(gap)} s hole at ${mmss(gapAt)}`);
      const echo = segs.find((s) => promptEcho(s.text, ctx.vocabulary));
      if (echo) why.push(`the vocabulary prompt echoed at ${mmss(echo.start)} (rerun with --force)`);
      if (words / (f.duration_s / 60) < 60) why.push(`${Math.round(words / (f.duration_s / 60))} words a minute`);
      if (loop.length) why.push(`repeats ${loop.slice(0, 2).join(', ')}`);
      if (why.length) flagged.push(`${f.id} (${f.title}): ${why.join('; ')}`);
    }
    console.log(flagged.length ? `audit flagged ${flagged.length}:\n  ${flagged.join('\n  ')}` : 'audit: nothing flagged');
    return;
  }
  if (cmd === 'failed') {
    const failed = readJson(ctx.failed, {});
    const clear = flag('clear');
    if (clear) { if (clear === 'all') writeJson(ctx.failed, {}); else { delete failed[clear]; writeJson(ctx.failed, failed); } console.log(`cleared ${clear}`); return; }
    for (const [id, f] of Object.entries(failed)) console.log(`${id}\t${f.tries}x\t${f.engine}\t${f.error}\t${f.where}`);
    console.error(`${Object.keys(failed).length} failed`);
    return;
  }
  throw new Error(`unknown command "${cmd}"`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main().catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
