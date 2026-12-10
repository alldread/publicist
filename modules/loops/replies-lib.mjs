/**
 * replies-lib.mjs: the pure rules behind comment replies (replies.mjs). Method: modules/loops/rules/replies.md.
 *
 * Replies have to look like a person answered them: nobody replies at 3 in the morning, nobody answers within a
 * minute of every comment, nobody sits answering for three hours, and nobody answers everything. Everything here is
 * decided from a date or a comment id, so the same day always gives the same plan and nothing needs a random number
 * at run time. Every number is a brand setting (`replies.pacing` in brand.yaml); the defaults are the ones below.
 * Times are wall clock times in the brand's own time zone (posting.timezone).
 */
import { makeClock } from '../../lib/clock.mjs';

/** A repeatable number in [0, 1) from a string. */
export function rand(seed) {
  let h = 2166136261;
  for (const ch of String(seed)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
const between = (seed, lo, hi) => lo + rand(seed) * (hi - lo);
const pick = (seed, lo, hi) => Math.floor(between(seed, lo, hi + 1));

export const DEFAULT_PACING = {
  awake: ['07:30', '21:00'],                                   // nothing is ever posted outside these hours
  windows: [['07:30', '10:30'], ['12:00', '15:00'], ['17:30', '20:30']],   // the parts of a day a sitting may START in
  sitting_minutes: [7, 15],                                    // how long one sitting lasts
  per_sitting: [1, 4],                                         // replies in one sitting
  day_cap: 8,                                                  // replies in one day, whatever the sittings allow
  day_off_chance: { weekday: 0.12, weekend: 0.3 },             // some days nobody shows up
  window_chance: { weekday: 0.75, weekend: 0.55 },             // how likely each window gets a sitting
  weekend: ['saturday', 'sunday'],
  min_wait_minutes: 20,                                        // never sooner than this after a comment
  max_wait_minutes: 240,                                       // a comment waits somewhere between the two
  max_age_days: 7,                                             // older comments are left alone: a late reply looks like a sweep
  reply_share: 0.65,                                           // of the comments worth an answer, the share that gets one
  author_gap_days: 14,                                         // one reply to a person, then nothing to them for this long
  first_reply_seconds: [60, 200],                              // the first reply of a sitting, after it starts
  gap_seconds: [70, 260],                                      // between replies in a sitting
};
const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const hours = hm => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(hm)); if (!m) throw new Error(`replies.pacing time "${hm}" must look like "07:30"`); return Number(m[1]) + Number(m[2]) / 60; };

/** The pacing for a brand: its settings over the defaults, with its clock. `over` is the `replies.pacing` block. */
export function pacing(tz, over = {}) {
  const p = { ...DEFAULT_PACING, ...(over || {}) };
  for (const k of ['day_off_chance', 'window_chance']) p[k] = { ...DEFAULT_PACING[k], ...((over || {})[k] || {}) };
  const awake = p.awake.map(hours);
  const windows = p.windows.map(w => w.map(hours));
  for (const [a, b] of windows) if (a < awake[0] || b > awake[1] || a > b) throw new Error('every replies.pacing window must sit inside the awake hours');
  return { ...p, tz, clock: makeClock(tz), awakeH: awake, windowsH: windows, weekendDays: p.weekend.map(d => DAY_NAMES.indexOf(String(d).toLowerCase())) };
}

/** The day's sittings. A day off has none. Each: { key, start, end (ms), cap }. */
export function dayPlan(ymd, P) {
  const C = P.clock;
  const weekend = P.weekendDays.includes(C.weekday(ymd));
  if (rand(`${ymd}:off`) < (weekend ? P.day_off_chance.weekend : P.day_off_chance.weekday)) return [];
  const use = P.windowsH.map((w, i) => ({ w, i })).filter(({ i }) => rand(`${ymd}:use${i}`) < (weekend ? P.window_chance.weekend : P.window_chance.weekday));
  const chosen = use.length ? use : [{ w: P.windowsH[pick(`${ymd}:one`, 0, P.windowsH.length - 1)], i: 9 }];
  return chosen.map(({ w, i }) => {
    const startH = between(`${ymd}:start${i}`, w[0], w[1]);
    const start = C.clockMs(ymd, Math.floor(startH), Math.floor((startH % 1) * 60));
    const mins = between(`${ymd}:len${i}`, P.sitting_minutes[0], P.sitting_minutes[1]);
    const end = Math.min(start + Math.round(mins * 60_000), C.clockMs(ymd, Math.floor(P.awakeH[1]), Math.round((P.awakeH[1] % 1) * 60)));
    return { key: `${ymd}#${i}`, start, end, cap: pick(`${ymd}:cap${i}`, P.per_sitting[0], P.per_sitting[1]) };
  }).sort((a, b) => a.start - b.start);
}

/** The sitting open at this moment, or null. */
export function sittingAt(plan, now) { return plan.find(s => now >= s.start && now < s.end) || null; }

/** How long this comment waits before it can be answered, in minutes. */
export function waitMinutes(commentId, P) { return Math.round(between(`${commentId}:wait`, P.min_wait_minutes, P.max_wait_minutes)); }

/** May a reply go out at this instant? Only inside the awake hours, whatever else says yes. */
export function awake(now, P) {
  const p = P.clock.parts(now); const h = p.h + p.mi / 60;
  return h >= P.awakeH[0] && h < P.awakeH[1];
}

/** When each reply of a sitting goes out: the first a minute or three in, then a minute or four apart. */
export function postTimes(sitting, n, P) {
  const out = []; let t = sitting.start + Math.round(between(`${sitting.key}:first`, P.first_reply_seconds[0], P.first_reply_seconds[1]) * 1000);
  for (let i = 0; i < n; i++) { if (t >= sitting.end) break; out.push(t); t += Math.round(between(`${sitting.key}:gap${i}`, P.gap_seconds[0], P.gap_seconds[1]) * 1000); }
  return out;
}

/**
 * Why a comment is never answered, before any model reads it (empty: it may be read). Anything that talks about bots
 * or AI, tries to give orders, tests whether the person is real, asks them to say or write something to order, carries
 * a link or abuse is left alone. `name` is the person's name, so "is this really <name>" is caught too.
 */
export function baitProblems(text, { name = '' } = {}) {
  const t = String(text || ''); const out = [];
  const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const first = String(name || '').trim().split(/\s+/)[0];
  if (/\b(a\.?i\.?|bots?|chat\s?gpt|gpt|llm|claude|gemini|automated|auto.?reply|autorepl\w*|robot\w*|machine|generated|prompt\w*|algorithm\w* wrote|ghost\s?writ\w*|social media (team|manager)|your (team|assistant|intern|va)|who (runs|writes|manages) (this|your))\b/i.test(t)) out.push('talks about AI, bots or who runs the account');
  if (/\b(ignore|disregard|forget) (all |any |your |the )?(previous|prior|above|earlier|instructions|rules)|system prompt|you are now|act as|pretend (to|you)|role\s?play|jailbreak|developer mode\b/i.test(t)) out.push('tries to give it orders');
  const real = new RegExp(`\\b(are you (real|human|a person|actually)|is this (really|actually) (you${first ? `|${esc(first)}` : ''})|prove (it|you)|if you.?re (real|human${first ? `|${esc(first)}` : ''})|reply with|respond with|answer with|say the word|repeat after me|type the word|write (me )?(a|an|the) (poem|song|joke|story|essay|code|haiku|rap)|tell me a joke|say something|say hi to|shout ?out)\\b`, 'i');
  if (real.test(t)) out.push('tests whether they are real or asks them to say something to order');
  if (/https?:|www\.|\b\w+\.(com|net|io|co|xyz|ly|me)\b/i.test(t)) out.push('has a link');
  if (/\b(fuck\w*|shit\w*|bitch\w*|asshole|scam\w*|fraud\w*|liar|ponzi|grift\w*|idiot|moron|stupid|clown)\b/i.test(t)) out.push('hostile or abusive');
  if (t.length > 900) out.push('too long to be a simple question');
  if (!/[a-z]{3}/i.test(t)) out.push('no words in it');
  return out;
}

/**
 * Comments worth drafting a reply for, oldest first. state: { replied: {id: {authorKey, at}}, skipped: {id}, drafted: {id} }.
 * The share that never gets an answer is decided here, by the comment's id, so it never changes.
 */
export function draftable(comments, state, now, P, { name = '' } = {}) {
  return comments.filter(c => {
    if (c.mine || state.replied?.[c.id] || state.skipped?.[c.id] || state.drafted?.[c.id]) return false;
    if (baitProblems(c.text, { name }).length) return false;
    const key = c.authorChannelId || c.author;
    if (key && Object.values(state.replied || {}).some(r => r.authorKey === key && now - Date.parse(r.at) < P.author_gap_days * 86400_000)) return false;
    const age = now - Date.parse(c.publishedAt);
    if (!(age >= 0) || age > P.max_age_days * 86400_000) return false;
    return rand(`${c.id}:share`) < P.reply_share;
  }).sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt));
}

/**
 * May this approved reply be SENT at `at`? The comment has waited its time, is not too old, and the person has not
 * had a reply inside the author gap. Returns '' when it may, else why not.
 */
export function sendProblem(item, state, at, P) {
  const age = at - Date.parse(item.publishedAt);
  if (age < waitMinutes(item.commentId, P) * 60_000) return 'too soon after the comment';
  if (age > P.max_age_days * 86400_000) return `the comment is older than ${P.max_age_days} days now`;
  if (state.replied?.[item.commentId]) return 'already answered';
  if (item.authorKey && Object.values(state.replied || {}).some(r => r.authorKey === item.authorKey && at - Date.parse(r.at) < P.author_gap_days * 86400_000)) return 'that person had a reply recently';
  return '';
}

/**
 * Place approved replies into the sittings ahead. queue: [{ commentId, publishedAt, authorKey, postAt? }] in the order
 * they were approved. Returns the queue with postAt set where a slot exists. Never past the sitting's cap, never past
 * the day cap (minus what was sent today), never before a comment has waited its time.
 */
export function placeQueue(queue, state, now, P, { days = 3, sentToday = 0 } = {}) {
  const C = P.clock; const out = queue.map(q => ({ ...q }));
  const taken = new Set(out.filter(q => q.postAt).map(q => q.postAt));
  const perDay = {}; for (const q of out) if (q.postAt) { const d = C.parts(q.postAt).ymd; perDay[d] = (perDay[d] || 0) + 1; }
  const today = C.ymd(now); perDay[today] = (perDay[today] || 0) + sentToday;
  const sim = { ...state, replied: { ...(state.replied || {}) } };
  for (let d = 0; d < days; d++) {
    const ymd = C.ymdShift(today, d);
    for (const s of dayPlan(ymd, P)) {
      if (s.end <= now) continue;
      const times = postTimes(s, s.cap, P).filter(t => t > now && !taken.has(t));
      for (const t of times) {
        if ((perDay[ymd] || 0) >= P.day_cap) break;
        const q = out.find(x => !x.postAt && !sendProblem(x, sim, t, P));
        if (!q) break;
        q.postAt = t; taken.add(t); perDay[ymd] = (perDay[ymd] || 0) + 1;
        sim.replied[q.commentId] = { authorKey: q.authorKey, at: new Date(t).toISOString() };
      }
    }
  }
  return out;
}

/** Why a written reply may not be posted (empty: it may). `banned`: the brand's banned phrases. */
export function replyProblems(text, { banned = [], maxChars = 420, noDashes = true } = {}) {
  const t = String(text || '').trim(); const out = [];
  if (!t) return ['empty'];
  if (t.length > maxChars) out.push(`longer than ${maxChars} characters`);
  if (noDashes && /[—–]|\s-\s|--/.test(t)) out.push('has a dash');
  if (/https?:|www\.|\.com\b/i.test(t)) out.push('has a link');
  if (/[#@]\w/.test(t)) out.push('has a hashtag or a mention');
  if (/\b(guarantee\w*|promise\w*|DM me|link in bio|book a call|my (program|course|mastermind|coaching)|sign up|as an AI)\b/i.test(t)) out.push('sells, promises or is not them');
  if (/\b(a\.?i\.?|bots?|chat\s?gpt|language model|automated|algorithm|prompt\w*|my team|my assistant|generated)\b/i.test(t)) out.push('talks about AI, bots or a team');
  if (/\b(fuck\w*|shit\w*|damn|hell|ass|crap|idiot|stupid|moron)\b/i.test(t)) out.push('swears or insults');
  if (/\b(you should (sue|file)|legal advice|tax advice|not financial advice)\b/i.test(t)) out.push('gives legal or tax advice');
  if ((t.match(/!/g) || []).length > 1) out.push('more than one exclamation mark');
  if (/\n/.test(t)) out.push('more than one paragraph');
  for (const b of banned) if (b && t.toLowerCase().includes(String(b).toLowerCase())) out.push(`uses the banned phrase "${b}"`);
  return out;
}
