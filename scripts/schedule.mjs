#!/usr/bin/env node
/**
 * schedule.mjs: build the posting calendar for an APPROVED batch, from the project's rules.
 *
 * One post a day at the project's posting time, in the project's calendar order (for example
 * text, clip, clip, repeating), skipping the project's skip days, starting the day after the
 * run. Times come out as ISO 8601 with the right offset for the project's timezone on each
 * date, so daylight saving never needs working out by hand. A bigger batch covers more days;
 * it never puts two posts on one day.
 *
 * Usage:
 *   schedule.mjs --client <slug> --items <approved.json> [--start YYYY-MM-DD] [--max-days N] [--json]
 *   schedule.mjs --client <slug> --clips 6 --text 3 [--start YYYY-MM-DD] [--max-days N] [--json]
 *
 *   --items     JSON array of the approved creatives in preference order (best first):
 *               [{ "id": "c-margin", "kind": "clip" }, { "id": "s-discount", "kind": "static" }, ...]
 *               kind: clip counts as "clip"; reel, carousel, static, ig-image, ig-carousel count as "text".
 *   --start     first posting day (default: tomorrow in the project's timezone).
 *   --max-days  schedule at most this many posting days; what is left over becomes "extras",
 *               dated for the LAST scheduled day (a draft dated in the past gets buried in Buffer).
 *
 * Output: { timezone, time, order, scheduled: [{ id, kind, slot, date, weekday, when }],
 *           extras: [{ id, kind, slot, when }], notes: [...] }
 * When the batch cannot follow the order exactly (it ran out of clips or of text posts) the
 * rest still gets a day each, never more than two of a kind in a row while both kinds remain,
 * and a note says so.
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadProject, projectGet, wantsHelp } from '../lib/env.mjs';

const USAGE = 'usage: schedule.mjs --client <slug> (--items <approved.json> | --clips N --text N) [--start YYYY-MM-DD] [--max-days N] [--json]';
const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.findIndex(x => x === `--${n}` || x.startsWith(`--${n}=`)); if (i < 0) return d; const a = argv[i]; return a.includes('=') ? a.slice(n.length + 3) : (argv[i + 1] ?? true); };
const die = m => { console.error(`error: ${m}`); process.exit(1); };

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const slotOf = kind => (String(kind).toLowerCase() === 'clip' ? 'clip' : 'text');

/** Offset string ("-06:00") of a timezone at a given local wall time. */
export function offsetAt(tz, ymd, hm) {
  const [Y, M, D] = ymd.split('-').map(Number), [h, m] = hm.split(':').map(Number);
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const wallAsUtc = Date.UTC(Y, M - 1, D, h, m);
  let guess = wallAsUtc;
  for (let i = 0; i < 3; i++) {   // settle on the instant whose wall time in tz is the one asked for
    const p = Object.fromEntries(fmt.formatToParts(new Date(guess)).map(x => [x.type, x.value]));
    const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
    guess += wallAsUtc - shown;
  }
  const offMin = Math.round((wallAsUtc - guess) / 60000);
  const sign = offMin < 0 ? '-' : '+', a = Math.abs(offMin);
  return `${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}

export function todayIn(tz, now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
export function addDays(ymd, n) {
  const [Y, M, D] = ymd.split('-').map(Number);
  return new Date(Date.UTC(Y, M - 1, D + n)).toISOString().slice(0, 10);
}
const weekdayOf = ymd => { const [Y, M, D] = ymd.split('-').map(Number); return DAYS[new Date(Date.UTC(Y, M - 1, D)).getUTCDay()]; };

/** Order items by the calendar pattern. Returns { ordered, notes }. */
export function arrange(items, order) {
  const pools = { clip: items.filter(x => slotOf(x.kind) === 'clip'), text: items.filter(x => slotOf(x.kind) === 'text') };
  const ordered = [], notes = [];
  let i = 0, strayed = false;
  while (pools.clip.length || pools.text.length) {
    let want = order[i % order.length];
    if (!pools[want].length) {
      want = want === 'clip' ? 'text' : 'clip';
      if (!strayed) { notes.push(`The batch ran out of ${want === 'clip' ? 'text posts' : 'clips'} after ${ordered.length} post(s); the rest is all ${want === 'clip' ? 'clips' : 'text posts'}, so the calendar leaves the ${order.join(', ')} order from there.`); strayed = true; }
    }
    ordered.push({ ...pools[want].shift(), slot: want });
    i++;
  }
  return { ordered, notes };
}

export function build({ items, order, tz, time, skip, start, maxDays }) {
  const { ordered, notes } = arrange(items, order);
  const scheduled = [];
  let day = start;
  const take = maxDays ? Math.min(ordered.length, maxDays) : ordered.length;
  for (let k = 0; k < take; k++) {
    let guard = 0;
    while (skip.includes(weekdayOf(day))) { day = addDays(day, 1); if (++guard > 7) throw new Error('every day of the week is a skip day'); }
    scheduled.push({ id: ordered[k].id, kind: ordered[k].kind, slot: ordered[k].slot, date: day, weekday: weekdayOf(day), when: `${day}T${time}:00${offsetAt(tz, day, time)}` });
    day = addDays(day, 1);
  }
  const last = scheduled[scheduled.length - 1];
  const extras = ordered.slice(take).map(x => ({ id: x.id, kind: x.kind, slot: x.slot, when: last ? last.when : null }));
  if (extras.length) notes.push(`${extras.length} extra(s) go to Buffer as plain drafts dated for the last scheduled day (${last.date}), to post whenever.`);
  return { timezone: tz, time, order, scheduled, extras, notes };
}

async function main() {
  if (wantsHelp(argv)) { console.log(USAGE); process.exit(0); }
  let project;
  try { project = await loadProject(); } catch (e) { die(e.message); }
  const tz = projectGet(project, 'posting.timezone');
  if (!tz) die(`project "${project.slug}" has no posting.timezone`);
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { die(`posting.timezone "${tz}" is not a timezone name this machine knows (use one like America/Chicago)`); }
  const time = String(projectGet(project, 'posting.time', '09:00'));
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) die(`posting.time "${time}" must look like "09:00"`);
  const order = (projectGet(project, 'posting.calendar_order', ['text', 'clip', 'clip'])).map(s => String(s).toLowerCase());
  if (!order.length || order.some(s => !['clip', 'text'].includes(s))) die('posting.calendar_order must be a list of "clip" and "text"');
  const skip = (projectGet(project, 'posting.skip_days', [])).map(s => String(s).toLowerCase());
  const bad = skip.filter(s => !DAYS.includes(s)); if (bad.length) die(`posting.skip_days has unknown day(s): ${bad.join(', ')}`);

  let items;
  if (flag('items')) {
    try { items = JSON.parse(fs.readFileSync(String(flag('items')), 'utf8')); } catch (e) { die(`cannot read --items: ${e.message}`); }
    if (!Array.isArray(items) || items.some(x => !x || !x.id || !x.kind)) die('--items must be a JSON array of { id, kind }');
    const seen = new Set(); for (const x of items) { if (seen.has(x.id)) die(`--items has the id "${x.id}" twice`); seen.add(x.id); }
  } else {
    const c = Number(flag('clips', 0)), t = Number(flag('text', 0));
    if (!(c + t > 0)) die(USAGE);
    items = [...Array.from({ length: c }, (_, i) => ({ id: `clip-${i + 1}`, kind: 'clip' })), ...Array.from({ length: t }, (_, i) => ({ id: `text-${i + 1}`, kind: 'static' }))];
  }
  const start = String(flag('start', addDays(todayIn(tz), 1)));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) die('--start must be YYYY-MM-DD');
  const maxDays = flag('max-days') ? Number(flag('max-days')) : null;
  if (maxDays != null && !(maxDays >= 1)) die('--max-days must be 1 or more');

  const out = build({ items, order, tz, time, skip, start, maxDays });
  if (flag('json')) { console.log(JSON.stringify(out, null, 2)); return; }
  console.log(`${project.data.name || project.slug}: one post a day at ${time} ${tz}, order ${order.join(', ')}${skip.length ? `, skipping ${skip.join(', ')}` : ''}\n`);
  for (const s of out.scheduled) console.log(`  ${s.date} ${s.weekday.slice(0, 3)}  ${s.slot.padEnd(4)}  ${String(s.kind).padEnd(11)}  ${s.id}   ${s.when}`);
  if (out.extras.length) { console.log('\n  extras (drafts, post anytime):'); for (const x of out.extras) console.log(`    ${x.slot.padEnd(4)}  ${String(x.kind).padEnd(11)}  ${x.id}   ${x.when}`); }
  if (out.notes.length) console.log('\n' + out.notes.map(n => `  note: ${n}`).join('\n'));
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main();
