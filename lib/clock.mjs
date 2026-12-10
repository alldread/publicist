/**
 * clock.mjs: wall clock time in the brand's own time zone, once, so daylight saving edges are
 * handled by one helper and not by hand in each script.
 *
 * The zone comes from the brand file (posting.timezone), else SOCIAL_MACHINE_TZ, else the computer's own.
 *
 *   import { makeClock } from '../../lib/clock.mjs';
 *   const c = makeClock('America/Chicago');
 *   c.ymd(); c.clockMs('2026-03-08', 9, 0); c.weekday('2026-03-08'); c.parts(Date.now()); c.iso(ms);
 *   import { ymdShift } from '../../lib/clock.mjs';
 */
import { getKey } from './env.mjs';

export function defaultZone(project) {
  return (project && project.data && project.data.posting && project.data.posting.timezone)
    || getKey('SOCIAL_MACHINE_TZ')
    || Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function ymdShift(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

export function makeClock(tz = defaultZone()) {
  const fmt = (instant, opts) => new Date(instant).toLocaleString('en-US', { timeZone: tz, ...opts });
  function ymd(d = new Date()) {
    const [m, dd, y] = fmt(d, { year: 'numeric', month: '2-digit', day: '2-digit' }).split('/');
    return `${y}-${m}-${dd}`;
  }
  function offsetMs(instant) {
    const [date, time] = fmt(instant, { hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).split(', ');
    const [m, d, y] = date.split('/').map(Number);
    const [h, mi, sec] = time.split(':').map(Number);
    return Date.UTC(y, m - 1, d, h % 24, mi, sec) - Math.floor(new Date(instant).getTime() / 1000) * 1000;
  }
  function clockMs(day, h, mi = 0) {
    const [y, m, d] = day.split('-').map(Number);
    const naive = Date.UTC(y, m - 1, d, h, mi);
    let t = naive - offsetMs(naive);
    t = naive - offsetMs(t); // settle across a daylight saving edge
    return t;
  }
  function weekday(day) {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  }
  function parts(instant) {
    const [date, time] = fmt(instant, { hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).split(', ');
    const [m, d, y] = date.split('/');
    const [h, mi] = time.split(':').map(Number);
    return { ymd: `${y}-${m}-${d}`, h: h % 24, mi };
  }
  function iso(instant) {
    const off = offsetMs(instant);
    const local = new Date(new Date(instant).getTime() + off);
    const sign = off >= 0 ? '+' : '-';
    const a = Math.abs(off) / 60000;
    return `${local.toISOString().slice(0, 19)}${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
  }
  return { tz, ymd, offsetMs, clockMs, midnightMs: (day) => clockMs(day, 0, 0), weekday, parts, iso, ymdShift };
}
