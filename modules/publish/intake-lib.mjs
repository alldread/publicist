/**
 * intake-lib.mjs: the pure rules behind intake.mjs (new recordings in) and archive.mjs (finals out, disk freed).
 * Nothing here touches a disk or a network, so every rule is tested (tests/intake.test.mjs).
 */
import path from 'node:path';
import { makeClock } from '../../lib/clock.mjs';

/** OBS names a take by its start time: "2030-01-04 10-31-28.mp4" (an underscore also works). */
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

/**
 * The folder listing -> takes. rows: [{name, size, mtime (seconds), seconds? (length from ffprobe)}].
 *   recording  still being written (an OBS .mkv with no .mp4 yet, or changed in the last settleSeconds)
 *   skipped    shorter than minMinutes, or tiny for its length (a test, or a blank picture)
 *   ready      everything else
 * The start is the time in an OBS style name (in the brand's zone), else the file's change time minus its length.
 * A file whose length is unknown and whose name has no time is "waiting" until the caller measures it.
 */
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

/** Only takes that started after the high water mark, so the old recordings in a folder are never sent. */
export function newTakes(takes, highWater) {
  if (!Number.isFinite(highWater)) throw new Error('no high water mark: refusing to treat every old recording as new');
  return takes.filter(t => t.start != null && t.start > highWater);
}

/** Where to carry on a copy: have = bytes already at the far end, total = the full size. */
export function resumeOffset(have, total) {
  if (!Number.isInteger(total) || total <= 0) throw new Error(`bad total size: ${total}`);
  const h = Number.isFinite(have) && have > 0 ? Math.floor(have) : 0;
  if (h > total) throw new Error(`the far end holds ${h} bytes, more than the ${total} in the source: not the same file`);
  return { offset: h, remaining: total - h, done: h === total };
}

/** Is `date` inside the window? "HH:MM" in tz; a window may wrap past midnight (21:00 to 07:00). Same start and end means all day. */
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

/** A folder name every computer accepts. */
export function safeTitle(s) {
  return String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 120) || 'Untitled';
}

/**
 * The archive plan for one published long video. item: the approved gate item. It may carry
 *   clips: ["/path/vert-a.mp4", ...]  the short clips made from it (kept with it)
 *   work:  ["/path/to/working/folder", ...]  heavy working files to delete once the finals are safe
 * Only paths under one of `deletableRoots` are ever deleted; anything else is listed as kept, with why.
 */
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
