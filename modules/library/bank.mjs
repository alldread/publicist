#!/usr/bin/env node
/**
 * bank.mjs: turn one long video into a bank of pieces the weekly run can pick from, so a long video keeps paying
 * out: every tagged moment as a cut clip, one wide section of 3 to 5.5 minutes made of whole chapters (for LinkedIn
 * and other places that take longer video), and the words as text with chapter marks. Nothing here posts anything.
 *
 *   node bank.mjs build <footage-id | video file> --client <slug> [--chapters chapters.txt] [--wide 110-325] [--no-cut]
 *        chapters: "0:00 Title" lines (YouTube style) or JSON [{t, title}]. Cuts run locally with ffmpeg.
 *   node bank.mjs list --client <slug> [--json]          every bank and its pieces not used yet
 *   node bank.mjs use <bank-id> <piece-id...> --client <slug>   mark pieces used (after the weekly run books them)
 * Files: ~/.cache/social-machine/<client>/bank/<bank-id>/ (bank.json, transcript.txt, the cut pieces).
 * Vertical (9:16) versions are the short-form module's job; this bank hands it the moments.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cacheDir, loadProject, tool, wantsHelp } from '../../lib/env.mjs';
import { context, absOf, readTag, toSec, slugify } from './footage.mjs';

export const WIDE = { min: 180, max: 330, aim: 225 };
const readJSON = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Whole chapters that add up to 3 to 5.5 minutes, closest to 3:45, avoiding the opening hook and the sign off. */
export function pickWide(chapters, duration, rules = WIDE) {
  const ch = (chapters || []).filter((c) => Number.isFinite(c.t)).sort((a, b) => a.t - b.t);
  if (!ch.length || !(duration > 0)) return null;
  const ends = ch.map((c, i) => (i + 1 < ch.length ? ch[i + 1].t : duration));
  const runs = [];
  for (let i = 0; i < ch.length; i++) for (let j = i; j < ch.length; j++) {
    const len = ends[j] - ch[i].t;
    if (len < rules.min) continue;
    if (len > rules.max) break;
    runs.push({ t0: ch[i].t, t1: ends[j], titles: ch.slice(i, j + 1).map((c) => c.title), edge: (i === 0 ? 1 : 0) + (j === ch.length - 1 ? 1 : 0), off: Math.abs(len - rules.aim) });
  }
  if (!runs.length) return null;
  runs.sort((a, b) => a.edge - b.edge || a.off - b.off || a.t0 - b.t0);
  const { t0, t1, titles } = runs[0];
  return { t0, t1, titles };
}

/** Transcript segments + chapters -> text with "[m:ss] Chapter" marks, the words untouched. */
export function transcriptText(segments, chapters) {
  const ch = (chapters || []).slice().sort((a, b) => a.t - b.t);
  let k = 0; const out = []; let line = [];
  const flush = () => { if (line.length) { out.push(line.join(' ')); line = []; } };
  for (const s of segments || []) {
    while (k < ch.length && s.start >= ch[k].t - 0.05) { flush(); out.push('', `[${clock(ch[k].t)}] ${ch[k].title}`); k++; }
    line.push(String(s.text ?? s.word).trim());
    if (/[.?!]["')]?$/.test(line[line.length - 1]) && line.join(' ').length > 400) flush();
  }
  flush();
  return out.join('\n').trim() + '\n';
}
export function parseChapters(text) {
  const t = String(text).trim();
  if (t.startsWith('[')) return JSON.parse(t);
  return t.split('\n').map((l) => l.match(/^\s*(?:(\d+):)?(\d{1,2}):(\d{2})\s+(.+)$/)).filter(Boolean).map((m) => ({ t: (+(m[1] || 0)) * 3600 + +m[2] * 60 + +m[3], title: m[4].trim() }));
}
export function keepUsed(pieces, old) {
  const was = new Map((old?.pieces || []).map((p) => [p.id, p]));
  return pieces.map((p) => (was.get(p.id)?.used ? { ...p, used: was.get(p.id).used } : p));
}
export const unused = (bank) => (bank?.pieces || []).filter((p) => !p.used);

function cut(src, t0, t1, out) {
  if (fs.existsSync(out)) return true;
  const enc = spawnSync(tool('ffmpeg'), ['-nostdin', '-y', '-v', 'error', '-ss', String(t0), '-to', String(t1), '-i', src, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out]);
  if (enc.status === 0) return true;
  return spawnSync(tool('ffmpeg'), ['-nostdin', '-y', '-v', 'error', '-ss', String(t0), '-to', String(t1), '-i', src, '-c', 'copy', out]).status === 0;
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i < 0 ? d : argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true; };
  if (wantsHelp() || !cmd) { console.log('usage: bank.mjs <build <footage-id|file> [--chapters f] [--wide a-b] [--no-cut] | list [--json] | use <bank-id> <piece...>> --client <slug>'); process.exit(wantsHelp() ? 0 : 1); }
  const project = await loadProject();
  const root = path.join(cacheDir(project.slug), 'bank');
  if (cmd === 'list') {
    const banks = fs.existsSync(root) ? fs.readdirSync(root).map((d) => readJSON(path.join(root, d, 'bank.json'))).filter(Boolean) : [];
    if (flag('json')) { console.log(JSON.stringify(banks.map((b) => ({ ...b, pieces: unused(b) })), null, 2)); return; }
    for (const b of banks) { console.log(`${b.id}  ${b.title}`); for (const p of unused(b)) console.log(`  ${p.id}  ${p.kind}  ${clock(p.t0)} to ${clock(p.t1)}  ${p.title}`); }
    return;
  }
  if (cmd === 'use') {
    const [id, ...pieces] = argv.slice(1).filter((a) => !a.startsWith('--') && a !== project.slug);
    const f = path.join(root, id, 'bank.json');
    const b = readJSON(f);
    if (!b) throw new Error(`no bank "${id}"`);
    const day = new Date().toISOString().slice(0, 10);
    for (const p of b.pieces) if (pieces.includes(p.id)) p.used = day;
    fs.writeFileSync(f, JSON.stringify(b, null, 1));
    console.log(`marked ${pieces.length} used`);
    return;
  }
  if (cmd !== 'build') throw new Error(`unknown command "${cmd}"`);
  const target = argv[1];
  if (!target) throw new Error('name a footage id or a video file');
  const ctx = context(project);
  const inv = readJSON(ctx.inventory, { files: [] });
  const item = inv.files.find((f) => f.id === target);
  const src = item ? absOf(ctx, item.where) : path.resolve(target);
  if (!src || !fs.existsSync(src)) throw new Error(`cannot find the video for "${target}" (is the drive connected?)`);
  const id = item ? item.id : slugify(path.basename(src, path.extname(src)));
  const dir = path.join(root, id);
  fs.mkdirSync(dir, { recursive: true });
  const duration = item?.duration_s || parseFloat(spawnSync(tool('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', src], { encoding: 'utf8' }).stdout) || 0;
  const chapters = flag('chapters') ? parseChapters(fs.readFileSync(flag('chapters'), 'utf8')) : [];
  const pieces = [];
  const tag = item ? readTag(ctx, id) : null;
  (tag?.moments || []).forEach((m, i) => { const t0 = toSec(m.start), t1 = toSec(m.end) + 12; pieces.push({ id: `moment-${i + 1}`, kind: 'moment', t0, t1: Math.min(t1, duration || t1), title: m.title, pillar: m.pillar }); });
  const wide = flag('wide') ? (([a, b]) => ({ t0: +a, t1: +b, titles: ['picked by hand'] }))(String(flag('wide')).split('-')) : pickWide(chapters, duration);
  if (wide) pieces.push({ id: 'wide', kind: 'wide', t0: wide.t0, t1: wide.t1, title: wide.titles.join(' / ') });
  if (!flag('no-cut')) for (const p of pieces) { const out = path.join(dir, `${p.id}.mp4`); if (cut(src, p.t0, p.t1, out)) p.file = out; }
  const segs = item ? readJSON(path.join(ctx.tx, `${id}.json`), {}).segments : null;
  if (segs) fs.writeFileSync(path.join(dir, 'transcript.txt'), transcriptText(segs, chapters));
  const old = readJSON(path.join(dir, 'bank.json'));
  const bank = { id, title: item?.title || path.basename(src), source: src, duration_s: duration, built_at: new Date().toISOString(), pieces: keepUsed(pieces, old) };
  fs.writeFileSync(path.join(dir, 'bank.json'), JSON.stringify(bank, null, 1));
  console.log(`${id}: ${pieces.length} pieces (${pieces.filter((p) => p.file).length} cut) -> ${dir}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main().catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
