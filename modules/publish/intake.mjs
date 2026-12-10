#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadProject, projectGet, moduleOn, clientSlug, cacheDir, tool, wantsHelp, makeClock, defaultZone, jsonStore } from '../../lib/env.mjs';
import { notify } from '../../lib/notify.mjs';
import { hasGpuHost, gpuCopyTo, gpuWorkdir } from '../../lib/gpu.mjs';

export const TAKE_RE = /^(\d{4})-(\d{2})-(\d{2})[ _](\d{2})-(\d{2})-(\d{2})\.(mp4|mkv|mov)$/i;
export const VIDEO_RE = /\.(mp4|mkv|mov|m4v)$/i;

export function parseTakeName(name) {
  const m = TAKE_RE.exec(String(name || ''));
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  return { base: `${m[1]}-${m[2]}-${m[3]} ${m[4]}-${m[5]}-${m[6]}`, date: `${m[1]}-${m[2]}-${m[3]}`, ext: m[7].toLowerCase(), h, mi, s };
}

export const RULES = { minMinutes: 4, minMbPerMin: 100, settleSeconds: 120 };

export function describeTakes(rows, { now, tz, rules = RULES }) {
  const clock = makeClock(tz);
  const groups = new Map();
  for (const r of rows) {
    if (!VIDEO_RE.test(r.name)) continue;
    const p = parseTakeName(r.name);
    const key = p ? p.base : r.name.replace(VIDEO_RE, '');
    const g = groups.get(key) || { key, parsed: p, files: {} };
    g.files[p ? p.ext : path.extname(r.name).slice(1).toLowerCase()] = { ...r, size: Number(r.size), mtime: Number(r.mtime) };
    groups.set(key, g);
  }
  const out = [];
  for (const g of groups.values()) {
    const final = g.files.mp4 || g.files.mov || g.files.m4v || (g.parsed ? null : g.files.mkv);
    const lastWrite = Math.max(...Object.values(g.files).map(f => f.mtime));
    const start = g.parsed ? clock.clockMs(g.parsed.date, g.parsed.h, g.parsed.mi) / 1000 + g.parsed.s : (final && Number.isFinite(final.seconds) ? final.mtime - final.seconds : null);
    const seconds = final && Number.isFinite(final.seconds) ? final.seconds : start != null ? Math.max(0, lastWrite - start) : null;
    const minutes = seconds != null ? seconds / 60 : null;
    const size = final ? final.size : 0;
    const take = { name: final ? final.name : `${g.key}.mp4`, start, size, minutes: minutes != null ? Math.round(minutes * 10) / 10 : null, mbPerMin: minutes ? Math.round(size / 1e6 / Math.max(1, minutes)) : 0 };
    if (!final) Object.assign(take, { kind: 'recording', why: 'no finished file yet: still recording or still saving' });
    else if (now - lastWrite < rules.settleSeconds) Object.assign(take, { kind: 'recording', why: `the file changed in the last ${Math.round(rules.settleSeconds / 60)} minutes` });
    else if (minutes == null) Object.assign(take, { kind: 'waiting', why: 'its length is not measured yet' });
    else if (minutes < rules.minMinutes) Object.assign(take, { kind: 'skipped', why: `shorter than ${rules.minMinutes} minutes, a test` });
    else if (take.mbPerMin < rules.minMbPerMin) Object.assign(take, { kind: 'skipped', why: 'tiny for its length, a test or a blank picture' });
    else Object.assign(take, { kind: 'ready', why: '' });
    out.push(take);
  }
  return out.sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
}

export function newTakes(takes, highWater) {
  if (!Number.isFinite(highWater)) throw new Error('no high water mark: refusing to treat every old recording as new');
  return takes.filter(t => t.start != null && t.start > highWater);
}

export function resumeOffset(have, total) {
  if (!Number.isInteger(total) || total <= 0) throw new Error(`bad total size: ${total}`);
  const h = Number.isFinite(have) && have > 0 ? Math.floor(have) : 0;
  if (h > total) throw new Error(`the far end holds ${h} bytes, more than the ${total} in the source: not the same file`);
  return { offset: h, remaining: total - h, done: h === total };
}

export function inWindow(date, { start = '21:00', end = '07:00', tz }) {
  const mins = s => { const m = /^(\d{1,2}):(\d{2})$/.exec(s); if (!m || Number(m[1]) > 24 || Number(m[2]) > 59) throw new Error(`bad time "${s}", use HH:MM`); return Number(m[1]) * 60 + Number(m[2]); };
  const p = makeClock(tz).parts(date);
  const now = p.h * 60 + p.mi, a = mins(start), b = mins(end);
  if (a === b) return true;
  return a < b ? now >= a && now < b : now >= a || now < b;
}
export function parseWindow(str) {
  const m = /^(\d{1,2}:\d{2})\s*(?:-|to)\s*(\d{1,2}:\d{2})$/.exec(String(str || '').trim());
  if (!m) throw new Error(`the window wants 21:00-07:00, not "${str}"`);
  return { start: m[1], end: m[2] };
}

export const gb = n => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(0, Math.round(n / 1e3))} KB`);

export function safeTitle(s) {
  return String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 120) || 'Untitled';
}

export function archivePlan(item, { gateDir, finalsDir, date, deletableRoots = [] }) {
  const abs = f => (path.isAbsolute(f) ? f : path.join(gateDir, String(f).split('#')[0]));
  const long = item.fullFile ? abs(item.fullFile) : item.assets && item.assets[0] ? abs(item.assets[0]) : null;
  const finals = [long, ...(item.clips || []).map(abs), item.thumbnail ? abs(item.thumbnail) : null].filter(Boolean);
  const dest = path.join(finalsDir, `${date} ${safeTitle(item.title)}`);
  const roots = deletableRoots.map(r => path.resolve(r) + path.sep);
  const del = [], keep = [];
  for (const w of (item.work || []).map(abs)) {
    if (finals.includes(w)) keep.push({ path: w, why: 'a final' });
    else if (roots.some(r => (path.resolve(w) + path.sep).startsWith(r))) del.push({ path: w, why: 'working files' });
    else keep.push({ path: w, why: 'outside the folders archive may clean (the cache and the brand\'s weeks folder)' });
  }
  return { dest, copies: finals.map(f => ({ from: f, to: path.join(dest, path.basename(f)) })), del, keep };
}

const USAGE = 'usage: intake.mjs scan|run|status --client <slug> [--dry-run] [--now] [--only "<file>"]';
const MAX_FAILS = 3;
const shq = s => `'${String(s).replace(/'/g, `'\\''`)}'`;

export function fillCommand(template, vars) {
  return String(template).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? shq(vars[k]) : m));
}

function seconds(file) {
  const r = spawnSync(tool('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8', timeout: 60000 });
  const s = Number((r.stdout || '').trim());
  return Number.isFinite(s) && s > 0 ? s : NaN;
}

async function main() {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv) || !argv.length) { console.log(USAGE); return; }
  const cmd = argv[0]; const dry = argv.includes('--dry-run');
  const only = (() => { const i = argv.indexOf('--only'); return i >= 0 ? argv[i + 1] : null; })();
  const project = await loadProject(clientSlug(argv));
  const cfg = projectGet(project, 'intake', {}) || {};
  const tz = defaultZone(project);
  const store = jsonStore('intake', { slug: project.slug });
  const state = store.read({ highWater: null, takes: {} });
  if (cmd === 'status') { for (const [n, t] of Object.entries(state.takes)) console.log(`${n.padEnd(32)} ${t.status}${t.error ? `  (${t.error})` : ''}`); if (!Object.keys(state.takes).length) console.log('nothing handed on yet'); return; }
  if (!moduleOn(project, 'intake', 'intake.enabled')) { console.log(`intake is off for ${project.slug} (set modules.intake: true and intake.folder in brand.yaml)`); return; }
  const folder = String(cfg.folder || '').replace(/^~(?=\/|$)/, process.env.HOME);
  if (!folder || !fs.existsSync(folder)) throw new Error(`the recordings folder ${folder || '(intake.folder is empty)'} does not exist`);
  const now = Date.now() / 1000;
  if (state.highWater == null) { state.highWater = now; if (!dry) store.write(state); console.log('first run: only recordings made from now on are picked up'); }
  const rules = { ...RULES, minMinutes: Number(cfg.min_minutes ?? RULES.minMinutes), minMbPerMin: Number(cfg.min_mb_per_minute ?? RULES.minMbPerMin) };
  const rows = fs.readdirSync(folder).filter(n => !n.startsWith('.')).map(name => { const st = fs.statSync(path.join(folder, name)); return st.isFile() ? { name, size: st.size, mtime: st.mtimeMs / 1000 } : null; }).filter(Boolean);
  let takes = describeTakes(rows, { now, tz, rules });
  for (const t of takes.filter(t => t.kind === 'waiting')) { const r = rows.find(x => x.name === t.name); if (r) r.seconds = seconds(path.join(folder, t.name)); }
  takes = newTakes(describeTakes(rows, { now, tz, rules }), state.highWater).filter(t => !only || t.name === only);
  if (cmd === 'scan') { for (const t of takes) console.log(`${t.kind.padEnd(9)} ${t.name.padEnd(32)} ${t.minutes ?? '?'} min, ${gb(t.size)}${t.why ? `  (${t.why})` : ''}${state.takes[t.name] ? `  [${state.takes[t.name].status}]` : ''}`); if (!takes.length) console.log('no new recordings'); return; }
  if (cmd !== 'run') { console.error(USAGE); process.exit(1); }
  const window = parseWindow(cfg.window || '21:00-07:00');
  if (!argv.includes('--now') && !inWindow(new Date(), { ...window, tz })) { console.log(`outside the copy window (${cfg.window || '21:00-07:00'}); nothing copied`); return; }
  for (const t of takes.filter(t => t.kind === 'ready' && !['done', 'given-up'].includes(state.takes[t.name]?.status))) {
    const src = path.join(folder, t.name);
    const toGpu = cfg.send_to === 'gpu';
    if (toGpu && !hasGpuHost()) throw new Error('intake.send_to is gpu but GPU_HOST is not set in the env file');
    const dest = toGpu ? `${gpuWorkdir()}/intake/${t.name}` : path.join(String(cfg.dest || path.join(cacheDir(project.slug), 'intake')).replace(/^~(?=\/|$)/, process.env.HOME), t.name);
    const after = cfg.on_new ? fillCommand(cfg.on_new, { file: dest, slug: project.slug }) : null;
    if (dry) { console.log(`would copy ${t.name} (${gb(t.size)}) to ${toGpu ? 'the GPU box' : dest}${after ? `, then run: ${after}` : ', then notify the owner'}`); continue; }
    const rec = state.takes[t.name] || { fails: 0 };
    try {
      if (toGpu) { const r = await gpuCopyTo(src, dest); if (r.code !== 0) throw new Error(`the copy to the GPU box failed: ${(r.stderr || '').slice(0, 160)}`); }
      else { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(src, dest); if (fs.statSync(dest).size !== t.size) throw new Error('the copy came out short'); }
      if (after) { const r = spawnSync('/bin/sh', ['-c', after], { stdio: 'inherit', timeout: 6 * 3600e3 }); if (r.status !== 0) throw new Error(`the edit command exited ${r.status}`); }
      else await notify({ title: 'New recording ready', body: `${t.name} (${t.minutes} min) is copied and ready to edit.`, kind: 'info' });
      state.takes[t.name] = { status: 'done', at: new Date().toISOString(), dest };
      console.log(`handed on ${t.name}`);
    } catch (e) {
      rec.fails = (rec.fails || 0) + 1; rec.error = e.message; rec.status = rec.fails >= MAX_FAILS ? 'given-up' : 'failed';
      state.takes[t.name] = rec;
      console.error(`${t.name}: ${e.message}`);
      if (rec.fails === MAX_FAILS) await notify({ title: 'A recording could not be picked up', body: `${t.name}: ${e.message}. It was tried ${MAX_FAILS} times.`, kind: 'failed' });
    }
    store.write(state);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(`[intake] ${e.message}`); process.exit(1); });
}
