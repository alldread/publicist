#!/usr/bin/env node
/**
 * podradar-state.mjs: the state engine for the podcast topic radar (/podradar). The judgment
 * (what is a conversation, what the host would say about it) lives in commands/podradar.md and
 * rules/podcast-radar.md. This script owns everything a model should not be trusted to decide
 * for itself: status, caps, aging, the kill list, the dedup safety net, and whether a card is
 * allowed on the board at all. It is the only writer of the board.
 *
 * Files live in the brand's podradar folder (paths.podradar, default <brand>/research/podradar):
 *   topics.json  the board         archive.json  cards that left it     killed.json  the kill list
 *   runlog.json  what each run did status.json   the last run's result  exported.json  prep cards handed out
 *   podradar.html  the board as one page you open in a browser
 *
 *   podradar-state.mjs preflight --client <slug>          the run briefing: the board, what is due, the kill
 *                                                         list and the rules it switched on, the budget, the dedup index
 *   podradar-state.mjs check <run.json> --client <slug>   validate a run file and print every problem. Writes
 *                                                         nothing. Exit 2 when anything would be blocked.
 *   podradar-state.mjs commit <run.json> --client <slug>  merge a run, apply every rule, render the page
 *   podradar-state.mjs export-week [--n 4] [--dry-run]    the best N cards as prep cards (JSON on stdout). Each one
 *                                                         is remembered in exported.json so it is never carded again.
 *   podradar-state.mjs kill <id> --reason <r> [--note ".."]  never show this topic again. Reasons: boring,
 *                                                         just-news, not-us, done-it, too-niche, just-no
 *   podradar-state.mjs unkill <id>...                     undo a kill
 *   podradar-state.mjs retire <id>... [--why recorded|"<reason>"]  archive cards on demand; they never come back
 *   podradar-state.mjs mark-failed                        record a failed run (the page shows it, the board survives)
 *   podradar-state.mjs reset --yes                        empty the board (archive, kills and log are kept)
 *   podradar-state.mjs page [--out FILE]                  render the page again
 *   podradar-state.mjs same "<topic a>" "<topic b>"       why two topic lines did or did not match
 *
 * Run file shape (the command writes it; `check` explains every missing field):
 *   { result: "ok"|"partial", creditsUsed: 0,
 *     newTopics: [ <full card> ],
 *     confirmed: [ { id, evidence: { note, obs: [{ metric, value }] }, whoIsTalking?: [new sources],
 *                    heat?, lane?, whyNow?, fit?, questions?, coldOpen?, tension?, hostAngle?, connects? } ],
 *     rejected:  [ { candidate, source, gate: "P1".."P6"|"evidence"|"kill"|"fit", note } ],
 *     notes: { parked?: [...], probe?: "..." } }
 *
 * A card: id, topic (a question ending in "?"), lane ("now" or "standing"), heat 1 to 5, whyNow,
 *   basis ("two-sources" | "breakout-plus-argument"), argument { where, url, count } on a breakout card,
 *   whoIsTalking [{ who, kind: podcast|youtube|reddit|newsletter, title, url, date, startAt?, views?, multiple?, stance: A|B|neutral }],
 *   tension { sideA, sideB, whatBothSkip }, hostAngle { take, receipt, sources: [{ label, url }] },
 *   receiptRef { kind: "episode"|"coaching", id, at: "mm:ss" } | { kind: "framework", id } | { kind: "newsletter", url },
 *   questions (3 to 5), coldOpen, connects, fit { receipt, against, why, score 1 to 5 }, keywords (4 to 8),
 *   evidence { note, obs: [{ metric, value }] }, aeo (null or { q, query }),
 *   gates { p1, p2, p3, p4, p5: { question, verdict, answerFile }, p6 }.
 *
 * What commit decides (never the model):
 *   status   new: first seen under 4 days ago. heating: a new source appeared, or evidence up 15% or more.
 *            steady: confirmed, nothing moved. cooling: 7 days unconfirmed (28 on standing), or evidence down 15%.
 *   caps     a board of 10: 7 on "now", 3 on "standing". At most 3 new cards a run (8 on a seed run,
 *            one that starts from an empty board). At most two fit 5s; a third is written down to 4.
 *   aging    now: cools at 7 days unconfirmed, archives at 14. standing: cools at 28, archives at 56,
 *            and rests 21 days after 60 days on the board.
 *   recorded an episode in the podcast catalog dated on or after the card's first day whose keywords
 *            match the card archives it as "recorded".
 *   kills    permanent, by id and by topic words. Three just-news kills switch on the ban on proper
 *            nouns in topic lines. Three kills from one show inside 90 days mute that show for 30 days.
 * Every number above can be changed per brand under research.podradar.limits in brand.yaml.
 *
 * Gotchas:
 * - Two commits on one day are safe: evidence points are keyed by date and metric, so the second
 *   replaces today's point. A card first seen today that comes in again is an edit of that card.
 * - "A new source appeared" is read from each source's stored addedAt, never from the run file.
 * - Evidence direction compares like with like: the first metric with an older point decides.
 *   Keep `views` first on every card so the arrow means the same thing everywhere.
 * - The recorded rule is only as fresh as the podcast catalog (scripts/catalog-episodes.mjs).
 *   `retire <id> --why recorded` is the same day path.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cacheDir, projectGet, wantsHelp } from '../../lib/env.mjs';
import { notify } from '../../lib/notify.mjs';
import { openState, arg, has, positionals, readJson, todayYmd, daysBetween, addDays } from './lib/state.mjs';
import { houseRules, houseProblems, cleanExternal, topicWords, sameTopic, kebab, ID_RE, properNouns } from './lib/text.mjs';
import { brandTheme, esc, pill, card as cardHtml, copyButton, renderPage } from './lib/page.mjs';
import { bankFrom, showKey } from './podradar-sources.mjs';

export const DEFAULT_LIMITS = Object.freeze({
  lane_cap_now: 7, lane_cap_standing: 3, max_new: 3, seed_max_new: 8, new_days: 4,
  cool_after_now: 7, cool_after_standing: 28, archive_after_now: 14, archive_after_standing: 56,
  standing_tenure: 60, standing_rest: 21, evidence_delta: 0.15, fit5_cap: 2, min_fit: 3, min_rejections: 3,
  source_days: 14, breakout_multiple: 2, noun_ban_kills: 3, mute_kills: 3, mute_days: 30, mute_window: 90,
  dedup_weeks: 8, episode_days: 90, recorded_days: 400, series_keep: 12, runlog_keep: 120,
});
export const DEFAULT_BUDGET = Object.freeze({ planned: 10, cap: 15, seed_cap: 30, floor: 300 });
// the six kill reasons and the lever each one pulls on the next run
export const REASONS = Object.freeze({
  boring: 'The tension was too weak. Look for a harder disagreement: two sides that would each lose something if the other is right.',
  'just-news': 'It read as a headline. Three of these switch on the ban on proper nouns in topic lines.',
  'not-us': 'Wrong audience or wrong world. Treat topics native to that same source ring as failing P4.',
  'done-it': 'The host has covered it. Treat that whole topic family as recorded for 90 days.',
  'too-niche': 'Too much insider language. The topic line has to make sense to someone new to the field.',
  'just-no': 'A hard ban on that one topic. Draw no inference.',
});
const GATES = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'];
const KINDS = ['podcast', 'youtube', 'reddit', 'newsletter'];
export const STATUS_RANK = { new: 0, heating: 0, steady: 1, cooling: 2 };

export function limitsOf(project) {
  const over = projectGet(project, 'research.podradar.limits', {}) || {};
  const L = { ...DEFAULT_LIMITS };
  for (const [k, v] of Object.entries(over)) if (k in L && Number.isFinite(Number(v))) L[k] = Number(v);
  L.board_cap = L.lane_cap_now + L.lane_cap_standing;
  return L;
}
export function budgetOf(project) {
  const over = projectGet(project, 'research.podradar.budget', {}) || {};
  const b = { ...DEFAULT_BUDGET };
  for (const [k, v] of Object.entries(over)) if (k in b && Number.isFinite(Number(v))) b[k] = Number(v);
  return { ...b, note: `check vidiq_balance first. Under ${b.floor} credits left, run the free arms only.` };
}

const nowIso = (d) => (process.env.SM_TODAY ? `${d}T12:00:00.000Z` : new Date().toISOString());
export const laneOf = (c) => (c.lane === 'standing' ? 'standing' : 'now');
export const fitScore = (f) => (f && Number.isInteger(f.score) ? f.score : null);
const capOf = (L, lane) => (lane === 'standing' ? L.lane_cap_standing : L.lane_cap_now);
const coolOf = (L, lane) => (lane === 'standing' ? L.cool_after_standing : L.cool_after_now);
const archiveOf = (L, lane) => (lane === 'standing' ? L.archive_after_standing : L.archive_after_now);
const str = (v) => typeof v === 'string' && v.trim().length > 0;
const clockToSec = (s) => String(s || '').split(':').map(Number).reduce((a, n) => a * 60 + n, 0);
const isRetired = (a) => /^(recorded|retired|killed)/.test(a.archivedWhy || '');

// ---- what the host already has (gate P1) -------------------------------------------------
export function frameworksOf(project) {
  const listed = projectGet(project, 'research.podradar.frameworks', []);
  const names = Array.isArray(listed) ? listed.map(String).filter(Boolean) : [];
  const file = projectGet(project, 'scripts.frameworks_file');
  if (file && project?.dir) {
    const s = String(file).replace(/^~(?=\/|$)/, process.env.HOME || '');
    try {
      for (const l of fs.readFileSync(path.isAbsolute(s) ? s : path.join(project.dir, s), 'utf8').split('\n')) {
        const m = l.match(/^##\s+(.+)$/);
        if (m) names.push(m[1].replace(/\s*\(.*$/, '').trim());
      }
    } catch { /* no frameworks file yet */ }
  }
  return [...new Set(names)];
}
function findMoment(ep, at) {
  const t = clockToSec(at);
  return (ep.tag?.moments || []).find((m) => t >= clockToSec(m.start) - 5 && t <= clockToSec(m.end) + 5) || null;
}
/** a receipt reference looked up in the brand's own catalogs. No receipt, no card. */
export function checkReceipt(ref, ctx) {
  if (!ref || typeof ref !== 'object') return { ok: false, why: 'receiptRef is missing. Name the episode moment, the coaching moment, the framework or the newsletter issue.' };
  if (ref.kind === 'episode' || ref.kind === 'coaching') {
    const list = ref.kind === 'episode' ? ctx.catalog : ctx.coaching;
    const key = ref.kind === 'episode' ? 'recording_id' : 'video_id';
    const id = String(ref.id || '');
    if (id.length < 8) return { ok: false, why: `receiptRef.id "${id}" is too short to look up (use the ${key}, at least its first 8 characters)` };
    const ep = (list || []).find((e) => String(e[key] || '').startsWith(id));
    if (!ep) return { ok: false, why: `receiptRef: no ${ref.kind} with ${key} "${id}" in the catalog` };
    if (!/^\d{1,3}:\d{2}(:\d{2})?$/.test(String(ref.at || ''))) return { ok: false, why: 'receiptRef.at must be the moment as mm:ss' };
    if (ep.duration_min && clockToSec(ref.at) > ep.duration_min * 60 + 60) return { ok: false, why: `receiptRef.at ${ref.at} is past the end of a ${ep.duration_min} minute recording` };
    const m = findMoment(ep, ref.at);
    return { ok: true, found: { kind: ref.kind, id: ep[key], date: ep.date, title: ep.title, moment: m ? m.title : null, tagged: !!m } };
  }
  if (ref.kind === 'framework') {
    const want = String(ref.id || '').toLowerCase().trim();
    const names = ctx.frameworks || [];
    const hit = want && names.find((n) => n.toLowerCase() === want || n.toLowerCase().startsWith(want) || want.startsWith(n.toLowerCase()));
    return hit ? { ok: true, found: { kind: 'framework', name: hit } } : { ok: false, why: `receiptRef: "${ref.id}" is not one of the brand's frameworks. Known: ${names.join(', ') || 'none (set research.podradar.frameworks or scripts.frameworks_file)'}` };
  }
  if (ref.kind === 'newsletter') {
    let origin = '';
    try { origin = ctx.newsletterUrl ? new URL(ctx.newsletterUrl).origin : ''; } catch { origin = ''; }
    if (!origin) return { ok: false, why: 'receiptRef kind newsletter needs sources.newsletter.archive_url in brand.yaml' };
    return String(ref.url || '').startsWith(`${origin}/`) ? { ok: true, found: { kind: 'newsletter', url: ref.url } } : { ok: false, why: `receiptRef.url must be an issue link on ${origin}` };
  }
  return { ok: false, why: `receiptRef.kind "${ref.kind}" is not one of episode, coaching, framework, newsletter` };
}

// ---- dedup sources (gate P6) ---------------------------------------------------------------
export function recentEpisodes(catalog, d, sinceDays) {
  return (catalog || []).filter((e) => e.date && e.tag && daysBetween(e.date, d) >= 0 && daysBetween(e.date, d) <= sinceDays)
    .map((e) => ({ id: e.recording_id || e.video_id || '', date: e.date, title: e.title || '', topic: e.tag.topic || '', keywords: e.tag.keywords || [] }));
}
/** a card's keywords against one episode's catalog text */
export function episodeMatch(card, ep) {
  const terms = (card.keywords || []).map((k) => String(k).toLowerCase().trim()).filter((k) => k.length > 2);
  if (!terms.length) return null;
  const text = ` ${[ep.title, ep.topic, ...(ep.keywords || [])].join(' , ').toLowerCase()} `;
  const hits = terms.filter((k) => text.includes(k));
  return hits.length >= 3 || (hits.length >= 2 && hits.length / terms.length >= 0.5) ? hits : null;
}

// ---- the kill list --------------------------------------------------------------------------
export function killIndex(killed, phrases = []) {
  return { killed, ids: new Set(killed.map((k) => k.id)), words: killed.map((k) => ({ id: k.id, words: topicWords(k.topic || k.name, phrases) })).filter((k) => k.words.size) };
}
function killedMatch(kills, c, phrases) {
  if (kills.ids.has(c.id)) return c.id;
  const w = topicWords(c.topic, phrases);
  const hit = kills.words.find((k) => sameTopic(k.words, w, phrases));
  return hit ? hit.id : null;
}
export function rulesFrom(killed, d, L = DEFAULT_LIMITS) {
  const reasonTally = killed.reduce((a, k) => { const v = k.reason || 'unknown'; a[v] = (a[v] || 0) + 1; return a; }, {});
  const byShow = new Map();
  for (const k of killed) {
    const at = (k.at || '').slice(0, 10);
    if (!at || daysBetween(at, d) > L.mute_window) continue;
    for (const s of k.shows || []) {
      const key = showKey(s);
      if (!byShow.has(key)) byShow.set(key, { show: s, dates: [] });
      byShow.get(key).dates.push(at);
    }
  }
  const mutedShows = [];
  for (const v of byShow.values()) {
    if (v.dates.length < L.mute_kills) continue;
    const until = addDays(v.dates.sort().slice(-1)[0], L.mute_days);
    if (until > d) mutedShows.push({ show: v.show, until, kills: v.dates.length });
  }
  const jn = reasonTally['just-news'] || 0;
  return { reasonTally, justNewsKills: jn, banProperNouns: jn >= L.noun_ban_kills, mutedShows };
}

// ---- evidence and status ----------------------------------------------------------------------
export function applyEvidence(card, patch, d, L = DEFAULT_LIMITS) {
  const cur = card.evidence || { note: '', points: [] };
  const points = (cur.points || []).slice();
  for (const o of patch?.obs || []) {
    if (!o.metric || typeof o.value !== 'number' || !isFinite(o.value)) continue;
    const i = points.findIndex((p) => p.date === d && p.metric === o.metric);
    const point = { date: d, metric: o.metric, value: o.value };
    if (i >= 0) points[i] = point; else points.push(point);
  }
  card.evidence = { note: patch?.note ?? cur.note ?? '', metric: cur.metric || points[0]?.metric || null, points: points.slice(-L.series_keep * 3) };
  return card;
}
function direction(card, d, L) {
  const pts = card.evidence?.points || [];
  for (const p of pts.filter((x) => x.date === d)) {
    const prior = [...pts].reverse().find((x) => x.metric === p.metric && x.date < d);
    if (!prior || !prior.value) continue;
    const delta = (p.value - prior.value) / prior.value;
    return delta >= L.evidence_delta ? 'up' : delta <= -L.evidence_delta ? 'down' : 'flat';
  }
  return null;
}
const seriesOf = (c, L) => (c.evidence?.points || []).filter((p) => p.metric === c.evidence.metric).map((p) => p.value).slice(-L.series_keep);

/** status is a pure function of the stored card and the date. Nothing the model writes can set it. */
export function statusOf(card, d, L = DEFAULT_LIMITS) {
  const lane = laneOf(card);
  const idle = daysBetween(card.lastConfirmed, d);
  if (!card.resurged && daysBetween(card.firstSeen, d) < L.new_days) return 'new';
  if (idle >= coolOf(L, lane)) return 'cooling';
  if (card.lastConfirmed === d) {
    const dir = direction(card, d, L);
    const newSource = card.resurged === d || ((card.whoIsTalking || []).some((s) => s.addedAt === d) && card.firstSeen !== d);
    if (newSource || dir === 'up') return 'heating';
    if (dir === 'down') return 'cooling';
    return 'steady';
  }
  return card.status === 'cooling' ? 'cooling' : 'steady';
}
export const boardOrder = (a, b) =>
  (STATUS_RANK[a.status] ?? 1) - (STATUS_RANK[b.status] ?? 1) ||
  (fitScore(b.fit) ?? 0) - (fitScore(a.fit) ?? 0) ||
  (b.heat ?? 0) - (a.heat ?? 0) ||
  (b.lastConfirmed || '').localeCompare(a.lastConfirmed || '');

function archiveCard(topics, archive, card, why, d, extra = {}) {
  topics.topics = topics.topics.filter((t) => t.id !== card.id);
  archive.archived = [{ ...card, archivedAt: d, archivedWhy: why, ...extra }, ...archive.archived.filter((t) => t.id !== card.id)];
}

// ---- validating a card -------------------------------------------------------------------------
export function normalizeCard(raw, d, rules) {
  const c = JSON.parse(JSON.stringify(raw || {}));
  if (!c.id && c.topic) c.id = kebab(c.topic);
  c.lane = laneOf(c);
  c.whoIsTalking = (c.whoIsTalking || []).map((s) => {
    const o = { ...s, who: cleanExternal(s.who, rules), title: cleanExternal(s.title, rules) };
    if (!o.youtubeId && typeof o.url === 'string') {
      const m = o.url.match(/(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/)([\w-]{11})/);
      if (m) o.youtubeId = m[1];
    }
    if (typeof o.startAt === 'string') o.startAt = clockToSec(o.startAt);
    o.addedAt = o.addedAt || d;
    return o;
  });
  if (c.fit && typeof c.fit.score === 'string') c.fit.score = Number(c.fit.score);
  if (typeof c.heat === 'string') c.heat = Number(c.heat);
  return c;
}
/** every string a viewer can read, with its path, for the house rule scan */
function visibleStrings(c) {
  const out = [];
  const add = (p, v) => { if (typeof v === 'string' && v) out.push([p, v]); };
  add('topic', c.topic); add('whyNow', c.whyNow); add('evidence.note', c.evidence?.note);
  add('tension.sideA', c.tension?.sideA); add('tension.sideB', c.tension?.sideB); add('tension.whatBothSkip', c.tension?.whatBothSkip);
  add('hostAngle.take', c.hostAngle?.take); add('hostAngle.receipt', c.hostAngle?.receipt);
  (c.hostAngle?.sources || []).forEach((s, i) => add(`hostAngle.sources[${i}].label`, s.label));
  (c.questions || []).forEach((q, i) => add(`questions[${i}]`, q));
  add('coldOpen', c.coldOpen); add('connects', c.connects);
  add('fit.receipt', c.fit?.receipt); add('fit.against', c.fit?.against); add('fit.why', c.fit?.why);
  add('aeo.query', c.aeo?.query);
  return out;
}
const SPOKEN = (p) => p === 'coldOpen' || p === 'hostAngle.take' || /^questions\[\d+\]$/.test(p);
export const cardHouseProblems = (c, rules) => houseProblems(visibleStrings(c), rules, { spoken: SPOKEN });

export function validateCard(c, ctx) {
  const { L, rules } = ctx;
  const p = [];
  if (!str(c.topic)) p.push('topic: missing');
  else {
    if (!c.topic.trim().endsWith('?')) p.push('topic: must be a question a host would say out loud, ending in a question mark');
    if (c.topic.length > 140) p.push(`topic: ${c.topic.length} characters, keep it under 140`);
    if (ctx.killRules.banProperNouns) {
      const nouns = properNouns(c.topic, ctx.acronyms);
      if (nouns.length) p.push(`topic: names ${nouns.join(', ')}. ${ctx.killRules.justNewsKills} "just news" kills switched on the ban on proper nouns in topic lines.`);
    }
  }
  if (!c.id || !ID_RE.test(c.id)) p.push(`id: "${c.id}" must be kebab case, 2 to 60 characters, lowercase letters, digits and hyphens`);
  if (!str(c.whyNow)) p.push('whyNow: missing');
  if (!Number.isInteger(c.heat) || c.heat < 1 || c.heat > 5) p.push('heat: must be a whole number 1 to 5');

  // the topic filter: a conversation, never a headline
  const src = c.whoIsTalking || [];
  if (!src.length) p.push('whoIsTalking: empty');
  src.forEach((s, i) => {
    if (!str(s.who)) p.push(`whoIsTalking[${i}].who: missing`);
    if (!KINDS.includes(s.kind)) p.push(`whoIsTalking[${i}].kind: must be podcast, youtube, reddit or newsletter`);
    if (!/^https?:\/\//.test(String(s.url || ''))) p.push(`whoIsTalking[${i}].url: missing or not a link`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s.date || ''))) p.push(`whoIsTalking[${i}].date: the day it was published, as YYYY-MM-DD`);
    if (s.youtubeId && typeof s.startAt !== 'number') p.push(`whoIsTalking[${i}].startAt: a YouTube source needs the second where the argument starts (use podradar-sources.mjs captions)`);
    if (s.views != null && typeof s.views !== 'number') p.push(`whoIsTalking[${i}].views: must be a number`);
    if (ctx.muted.has(showKey(s.who))) p.push(`whoIsTalking[${i}].who: ${s.who} is muted until ${ctx.muted.get(showKey(s.who))} (three kills)`);
  });
  const fresh = src.filter((s) => s.date && daysBetween(s.date, ctx.d) >= 0 && daysBetween(s.date, ctx.d) <= L.source_days);
  if (c.basis === 'two-sources') {
    const voices = new Set(fresh.map((s) => showKey(s.who)));
    if (voices.size < 2) p.push(`basis two-sources: needs two independent sources dated inside the last ${L.source_days} days, found ${voices.size}`);
  } else if (c.basis === 'breakout-plus-argument') {
    if (!fresh.some((s) => typeof s.multiple === 'number' && s.multiple >= L.breakout_multiple)) p.push(`basis breakout-plus-argument: needs one source inside ${L.source_days} days with a multiple of ${L.breakout_multiple} or more (the number from the sweep)`);
    if (!c.argument || !/^https?:\/\//.test(String(c.argument.url || '')) || !(c.argument.count > 0)) p.push('basis breakout-plus-argument: needs argument { where, url, count } pointing at the live argument');
  } else p.push('basis: must be "two-sources" or "breakout-plus-argument"');

  // P3, tension: two defensible sides, each with a link
  for (const k of ['sideA', 'sideB', 'whatBothSkip']) if (!str(c.tension?.[k])) p.push(`tension.${k}: missing`);
  if (!src.some((s) => s.stance === 'A')) p.push('P3: no source carries stance "A". Each side needs a link.');
  if (!src.some((s) => s.stance === 'B')) p.push('P3: no source carries stance "B". Each side needs a link.');

  // P1, the receipt
  if (!str(c.hostAngle?.take)) p.push('hostAngle.take: missing');
  if (!str(c.hostAngle?.receipt)) p.push('hostAngle.receipt: missing');
  if (!(c.hostAngle?.sources || []).length || (c.hostAngle.sources || []).some((s) => !str(s.label))) p.push('hostAngle.sources: at least one, each with a label');
  const rc = checkReceipt(c.receiptRef, ctx);
  if (!rc.ok) p.push(`P1: ${rc.why}`);

  if (!Array.isArray(c.questions) || c.questions.length < 3 || c.questions.length > 5) p.push('questions: 3 to 5 riff prompts');
  else c.questions.forEach((q, i) => { if (!str(q) || !q.trim().endsWith('?')) p.push(`questions[${i}]: must be a question`); });
  if (!str(c.coldOpen)) p.push('coldOpen: missing');
  else if (c.coldOpen.length > 240) p.push(`coldOpen: ${c.coldOpen.length} characters. One line the host could open the episode with.`);
  if (!str(c.connects)) p.push('connects: missing. Tie it to a past episode of the show.');

  // the case against is written before the score, and it has to be a real argument
  if (!str(c.fit?.receipt)) p.push('fit.receipt: missing');
  if (!str(c.fit?.against) || c.fit.against.trim().length < 40) p.push('fit.against: the best argument against this card, at least a full sentence');
  if (!str(c.fit?.why)) p.push('fit.why: missing');
  if (!Number.isInteger(c.fit?.score) || c.fit.score < 1 || c.fit.score > 5) p.push('fit.score: must be a whole number 1 to 5');
  else if (c.fit.score < L.min_fit) p.push(`fit.score ${c.fit.score}: under ${L.min_fit} does not earn a slot on a board of ${L.board_cap}. Log it as a rejection instead.`);

  if (!Array.isArray(c.keywords) || c.keywords.length < 4 || c.keywords.length > 8) p.push('keywords: 4 to 8 specific phrases (they drive the recorded rule)');
  if (!c.evidence || !(c.evidence.obs || []).some((o) => o.metric && typeof o.value === 'number')) p.push('evidence.obs: at least one real number, e.g. { "metric": "views", "value": 310000 }');
  if (!str(c.evidence?.note)) p.push('evidence.note: one plain line of the evidence');
  if (c.aeo != null && !(typeof c.aeo === 'object' && str(c.aeo.query))) p.push('aeo: null, or { q, query }');

  // the gate record. Every gate ran, and P5 ran for real.
  const g = c.gates || {};
  for (const k of ['p1', 'p2', 'p3', 'p4', 'p6']) if (!str(g[k])) p.push(`gates.${k}: missing. Write down what the gate found.`);
  if (str(g.p2)) {
    if (!g.p2.trim().endsWith('?')) p.push('gates.p2: the topic with the event and the company deleted must still be a question');
    const nouns = properNouns(g.p2, ctx.acronyms);
    if (nouns.length) p.push(`gates.p2: still names ${nouns.join(', ')}. P2 is the question with every event and company deleted.`);
  }
  if (!g.p5 || typeof g.p5 !== 'object') p.push('gates.p5: missing. Run podradar-sources.mjs aitest and record { question, verdict, answerFile }.');
  else {
    const file = readJson(String(g.p5.answerFile || ''), null);
    if (!file) p.push(`gates.p5.answerFile: cannot read "${g.p5.answerFile}". It is the file aitest wrote.`);
    else if (file.verdict !== 'pass') p.push(`P5: the AI test verdict on file is "${file.verdict}". A plain AI already covers the host's angle, so there is no card.`);
    else if (str(g.p5.question) && file.question !== g.p5.question) p.push('gates.p5.question: does not match the question in the answer file');
    if (g.p5.verdict !== 'pass') p.push(`gates.p5.verdict: "${g.p5.verdict}". Only "pass" cards.`);
  }
  p.push(...cardHouseProblems(c, rules));
  return { problems: p, receipt: rc.ok ? rc.found : null };
}

/** the P6 safety net: catches what the model missed and names the rule that blocked the card */
export function dedupBlock(c, ctx) {
  const ph = ctx.phrases;
  const w = topicWords(c.topic, ph);
  const k = killedMatch(ctx.kills, c, ph);
  if (k) return `killed (matches killed topic "${k}"). A kill is permanent.`;
  const onBoard = ctx.topics.topics.find((t) => t.id !== c.id && sameTopic(topicWords(t.topic, ph), w, ph));
  if (onBoard) return `already on the board as "${onBoard.id}". Send new evidence through confirmed[].`;
  const buried = ctx.archive.archived.find((t) => t.id === c.id);
  if (buried) {
    if (isRetired(buried)) return `"${c.id}" left the board as "${buried.archivedWhy}". Retired topics do not come back.`;
    if (buried.cooldownUntil && buried.cooldownUntil > ctx.d) return `"${c.id}" is resting until ${buried.cooldownUntil}`;
    if (!sameTopic(topicWords(buried.topic, ph), w, ph)) return `id "${c.id}" belonged to a different topic ("${buried.topic}"). Ids are never reused.`;
  } else {
    const twin = ctx.archive.archived.find((t) => sameTopic(topicWords(t.topic, ph), w, ph));
    if (twin && isRetired(twin)) return `same topic as "${twin.id}", which left the board as "${twin.archivedWhy}"`;
    if (twin) return `same topic as archived "${twin.id}". Bring it back under that id, do not mint a new one.`;
  }
  const prep = ctx.prep.find((t) => sameTopic(topicWords(t.topic, ph), w, ph));
  if (prep) return `already a prep card the week of ${prep.week} ("${prep.topic}")`;
  for (const ep of ctx.episodes) {
    const hits = episodeMatch(c, ep);
    if (hits) return `covered on the show ${ep.date} (${ep.title}): ${hits.join(', ')}`;
  }
  return null;
}

export function validRejections(list) {
  return (list || []).filter((r) => r && str(r.candidate) && str(r.note)
    && (GATES.includes(String(r.gate || '').toUpperCase()) || ['evidence', 'kill', 'fit'].includes(String(r.gate || '').toLowerCase())));
}
const patchText = (c) => {
  const out = {};
  for (const k of ['whyNow', 'questions', 'coldOpen', 'connects', 'tension', 'hostAngle', 'fit']) if (c[k] != null) out[k] = c[k];
  return out;
};

// ---- the context every rule reads ---------------------------------------------------------------
/** state = { topics, archive, killed, exported }; extra overrides for tests (catalog, coaching, frameworks, newsletterUrl) */
export function buildContext(project, state, d, extra = {}) {
  const L = limitsOf(project);
  const rules = houseRules(project);
  const slug = project?.slug || null;
  const catalog = extra.catalog ?? (readJson(path.join(cacheDir(slug), 'podcast', 'manifest.json'), { episodes: [] }).episodes || []);
  const coaching = extra.coaching ?? (readJson(path.join(cacheDir(slug), 'coaching', 'manifest.json'), { episodes: [] }).episodes || []);
  const killRules = rulesFrom(state.killed.killed, d, L);
  const prep = (state.exported?.exports || []).filter((x) => x.week && daysBetween(x.week, d) >= 0 && daysBetween(x.week, d) <= L.dedup_weeks * 7);
  return {
    d, L, rules, phrases: rules.topicPhrases, acronyms: (projectGet(project, 'research.podradar.acronyms_ok', []) || []).map(String),
    topics: state.topics, archive: state.archive, killedStore: state.killed,
    kills: killIndex(state.killed.killed, rules.topicPhrases), killRules,
    muted: new Map(killRules.mutedShows.map((m) => [showKey(m.show), m.until])),
    catalog, coaching, prep, episodes: recentEpisodes(catalog, d, L.episode_days),
    frameworks: extra.frameworks ?? frameworksOf(project),
    newsletterUrl: extra.newsletterUrl ?? projectGet(project, 'sources.newsletter.archive_url', ''),
  };
}

// ---- check -----------------------------------------------------------------------------------
export function checkRun(run, ctx) {
  const { d, L } = ctx;
  const out = { newTopics: [], confirmed: [], rejections: { logged: (run.rejected || []).length, valid: validRejections(run.rejected).length, needed: (run.newTopics || []).length ? L.min_rejections : 0 }, ok: true };
  for (const raw of run.newTopics || []) {
    const c = normalizeCard(raw, d, ctx.rules);
    const v = validateCard(c, ctx);
    const existing = ctx.topics.topics.find((t) => t.id === c.id);
    const block = existing && existing.firstSeen === d ? null : existing ? `"${c.id}" is already on the board. Use confirmed[].` : dedupBlock(c, ctx);
    const problems = [...v.problems, ...(block ? [`P6: ${block}`] : [])];
    out.newTopics.push({ id: c.id, topic: c.topic, ok: !problems.length, receipt: v.receipt, problems });
    if (problems.length) out.ok = false;
  }
  for (const c of run.confirmed || []) {
    const t = ctx.topics.topics.find((x) => x.id === c.id);
    const problems = [];
    if (!t) problems.push(`"${c.id}" is not on the board`);
    if (!(c.evidence?.obs || []).some((o) => o.metric && typeof o.value === 'number')) problems.push('evidence.obs: a confirmation needs at least one real number from this run');
    if (t) problems.push(...cardHouseProblems({ ...t, ...patchText(c), evidence: { note: c.evidence?.note ?? t.evidence?.note } }, ctx.rules));
    out.confirmed.push({ id: c.id, ok: !problems.length, problems });
    if (problems.length) out.ok = false;
  }
  if (out.rejections.valid < out.rejections.needed) {
    out.ok = false;
    out.rejections.problem = `a run that cards anything must log at least ${L.min_rejections} rejections, each with candidate, source, gate (P1 to P6, evidence, kill or fit) and note`;
  }
  return out;
}

// ---- commit (pure: mutates and returns the state it was given) ------------------------------------
export function mergeRun(run, ctx) {
  const { d, L, topics, archive, kills, rules } = ctx;
  const killed = ctx.killedStore;
  const seed = topics.topics.length === 0 || topics.seededOn === d;
  const had5 = new Set(topics.topics.filter((t) => fitScore(t.fit) === 5).map((t) => t.id));
  const log = { added: [], updated: [], resurged: [], confirmed: [], archived: [], killed: [], blocked: [], held: [], fitClamped: [], recorded: [] };

  // 1. kills first: a killed card leaves before any other rule reasons about it
  for (const t of [...topics.topics]) {
    if (!kills.ids.has(t.id)) continue;
    const k = killed.killed.find((x) => x.id === t.id);
    archiveCard(topics, archive, t, `killed: ${k?.reason || 'no reason'}`, d);
    if (k) k.appliedAt = d;
    log.killed.push(t.id);
  }

  // 2. recorded: an episode taped on or after the card's first day that matches its keywords
  const taped = recentEpisodes(ctx.catalog, d, L.recorded_days);
  for (const t of [...topics.topics]) {
    const ep = taped.find((e) => e.date >= t.firstSeen && episodeMatch(t, e));
    if (!ep) continue;
    archiveCard(topics, archive, t, 'recorded', d, { recordedIn: { id: ep.id, date: ep.date, title: ep.title } });
    log.recorded.push(t.id); log.archived.push({ id: t.id, why: `recorded ${ep.date}` });
  }

  // 3. confirmations: new evidence for cards already on the board
  for (const c of run.confirmed || []) {
    if (kills.ids.has(c.id)) continue;
    const t = topics.topics.find((x) => x.id === c.id);
    if (!t) { log.blocked.push({ id: c.id, why: 'confirmed[] names a card that is not on the board' }); continue; }
    if (!(c.evidence?.obs || []).some((o) => o.metric && typeof o.value === 'number')) { log.blocked.push({ id: c.id, why: 'confirmation carried no evidence number. A confirmation is new evidence, not a vote.' }); continue; }
    const draft = { ...t, ...patchText(c) };
    const known = new Set((t.whoIsTalking || []).map((s) => s.url));
    const incoming = (c.whoIsTalking || []).map((s) => normalizeCard({ whoIsTalking: [s] }, d, rules).whoIsTalking[0]);
    draft.whoIsTalking = (t.whoIsTalking || []).map((s) => {
      const again = incoming.find((x) => x.url === s.url);
      return again ? { ...s, ...(typeof again.views === 'number' ? { views: again.views } : {}), ...(typeof again.startAt === 'number' ? { startAt: again.startAt } : {}) } : s;
    }).concat(incoming.filter((s) => s.url && !known.has(s.url)).map((s) => ({ ...s, addedAt: d })));
    const bad = cardHouseProblems({ ...draft, evidence: { note: c.evidence?.note ?? t.evidence?.note } }, rules);
    for (const s of incoming.filter((x) => !known.has(x.url))) {
      if (!s.who || !/^https?:\/\//.test(String(s.url || '')) || !/^\d{4}-\d{2}-\d{2}$/.test(String(s.date || '')) || !KINDS.includes(s.kind)) bad.push(`new source "${s.who || s.url || '?'}" needs who, kind, url and date`);
      else if (s.youtubeId && typeof s.startAt !== 'number') bad.push(`new source "${s.who}" is on YouTube and needs startAt`);
      else if (ctx.muted.has(showKey(s.who))) bad.push(`new source "${s.who}" is muted until ${ctx.muted.get(showKey(s.who))}`);
    }
    if (bad.length) { log.blocked.push({ id: c.id, why: bad.join(' | ') }); continue; }
    Object.assign(t, draft);
    t.lastConfirmed = d;
    t.sightings = (t.sightings || 1) + (t.sightedOn === d ? 0 : 1);
    t.sightedOn = d;
    if (Number.isInteger(c.heat) && c.heat >= 1 && c.heat <= 5) t.heat = c.heat;
    if (c.lane === 'now' || c.lane === 'standing') t.lane = c.lane;
    applyEvidence(t, c.evidence, d, L);
    log.confirmed.push(t.id);
  }

  // 4 to 6. new cards: the rejection log, validation, dedup, then the run's allowance
  const rejectedOk = validRejections(run.rejected);
  const thinLog = (run.newTopics || []).length > 0 && rejectedOk.length < L.min_rejections;
  const candidates = [];
  for (const raw of run.newTopics || []) {
    const c = normalizeCard(raw, d, rules);
    const label = { id: c.id || '(no id)', topic: c.topic || '' };
    if (thinLog) { log.blocked.push({ ...label, why: `rejection log has ${rejectedOk.length} of ${L.min_rejections} entries` }); continue; }
    const v = validateCard(c, ctx);
    if (v.problems.length) { log.blocked.push({ ...label, why: v.problems.join(' | ') }); continue; }
    const live = topics.topics.find((t) => t.id === c.id);
    if (live && live.firstSeen !== d) { log.blocked.push({ ...label, why: 'already on the board, use confirmed[]' }); continue; }
    if (!live) {
      const block = dedupBlock(c, ctx);
      if (block) { log.blocked.push({ ...label, why: block }); continue; }
    }
    candidates.push({ c, receipt: v.receipt, live });
  }
  const edits = candidates.filter((x) => x.live);
  const fresh = candidates.filter((x) => !x.live).sort((a, b) => (b.c.fit.score - a.c.fit.score) || (b.c.heat - a.c.heat));
  const newToday = topics.topics.filter((t) => t.firstSeen === d && !t.resurged).length;
  const allowance = seed ? L.seed_max_new : L.max_new;
  const room = Math.max(0, allowance - newToday);
  for (const x of fresh.slice(room)) log.held.push({ id: x.c.id, topic: x.c.topic, why: `over the limit of ${allowance} new cards a run` });
  const install = (c, receipt, base) => {
    const card = { ...(base || {}), ...c, receiptFound: receipt };
    card.evidence = base?.evidence || { note: '', points: [] };
    applyEvidence(card, c.evidence, d, L);
    card.lastConfirmed = d;
    delete card.archivedAt; delete card.archivedWhy; delete card.cooldownUntil; delete card.recordedIn;
    return card;
  };
  // 7. install: edits of today's cards, comebacks under their old id, then brand new cards
  for (const { c, receipt, live } of edits) {
    const i = topics.topics.findIndex((t) => t.id === c.id);
    topics.topics[i] = { ...install(c, receipt, { evidence: live.evidence }), firstSeen: live.firstSeen, sightings: live.sightings || 1, sightedOn: d };
    log.updated.push(c.id);
  }
  for (const { c, receipt } of fresh.slice(0, room)) {
    const buried = archive.archived.find((t) => t.id === c.id);
    if (buried) {
      archive.archived = archive.archived.filter((t) => t.id !== c.id);
      const old = new Map((buried.whoIsTalking || []).map((s) => [s.url, s]));
      const back = install(c, receipt, { evidence: buried.evidence });
      back.whoIsTalking = back.whoIsTalking.map((s) => (old.has(s.url) ? { ...s, addedAt: old.get(s.url).addedAt || buried.firstSeen } : s));
      topics.topics.push({ ...back, firstSeen: buried.firstSeen, resurged: d, sightings: (buried.sightings || 1) + 1, sightedOn: d });
      log.resurged.push(c.id);
    } else {
      topics.topics.push({ ...install(c, receipt, null), firstSeen: d, sightings: 1, sightedOn: d });
      log.added.push(c.id);
    }
  }
  // 8. a seed run keeps its larger allowance for the rest of the day
  if (seed && (log.added.length || topics.seededOn === d)) topics.seededOn = d;

  // 9. aging, then the standing lane's rest
  for (const t of [...topics.topics]) {
    const lane = laneOf(t);
    const stint = daysBetween(t.resurged || t.firstSeen, d);
    if (lane === 'standing' && stint >= L.standing_tenure) {
      const until = addDays(d, L.standing_rest);
      archiveCard(topics, archive, t, `resting: ${stint} days on the board`, d, { cooldownUntil: until });
      log.archived.push({ id: t.id, why: `resting until ${until}` });
      continue;
    }
    const idle = daysBetween(t.lastConfirmed, d);
    if (idle >= archiveOf(L, lane)) { archiveCard(topics, archive, t, `aged out: ${idle} days without new evidence`, d); log.archived.push({ id: t.id, why: `aged out at ${idle} days` }); }
  }

  // 10. status
  for (const t of topics.topics) { t.lane = laneOf(t); t.status = statusOf(t, d, L); }

  // 11. lane caps. Touched today protects first, then cooling goes before steady, low fit before high.
  const evictionOrder = (a, b) =>
    (a.lastConfirmed === d) - (b.lastConfirmed === d) ||
    (STATUS_RANK[b.status] ?? 1) - (STATUS_RANK[a.status] ?? 1) ||
    (fitScore(a.fit) ?? 0) - (fitScore(b.fit) ?? 0) ||
    (a.heat ?? 0) - (b.heat ?? 0) ||
    (a.lastConfirmed || '').localeCompare(b.lastConfirmed || '');
  for (const lane of ['now', 'standing']) {
    const inLane = () => topics.topics.filter((t) => laneOf(t) === lane);
    for (const t of inLane().sort(evictionOrder)) {
      if (inLane().length <= capOf(L, lane)) break;
      archiveCard(topics, archive, t, 'lane cap', d);
      log.archived.push({ id: t.id, why: `${lane} lane is capped at ${capOf(L, lane)}` });
      for (const k of ['added', 'resurged', 'updated']) log[k] = log[k].filter((id) => id !== t.id);
    }
  }

  // 12. at most two fit 5s. The cards that held a 5 before this run keep theirs.
  const fives = topics.topics.filter((t) => fitScore(t.fit) === 5);
  if (fives.length > L.fit5_cap) {
    const order = [...fives].sort((a, b) => (had5.has(b.id) - had5.has(a.id)) || ((b.heat ?? 0) - (a.heat ?? 0)));
    for (const t of order.slice(L.fit5_cap)) { t.fit = { ...t.fit, score: 4 }; log.fitClamped.push(t.id); }
  }

  topics.updatedAt = nowIso(d);
  const result = run.result === 'partial' || log.blocked.length > 0 || thinLog ? 'partial' : 'ok';
  return { topics, archive, killed, log, seed, thinLog, rejectedOk: rejectedOk.length, result };
}

// ---- the public card and the page ----------------------------------------------------------------
const stamp = (s) => (s.youtubeId && typeof s.startAt === 'number' && s.startAt > 0 ? `https://www.youtube.com/watch?v=${s.youtubeId}&t=${s.startAt}s` : s.url);
export function publicCard(c, L = DEFAULT_LIMITS) {
  return {
    id: c.id, topic: c.topic, whyNow: c.whyNow, lane: laneOf(c), status: c.status, heat: c.heat,
    firstSeen: c.firstSeen, lastConfirmed: c.lastConfirmed,
    evidence: { note: c.evidence?.note || '', series: seriesOf(c, L) },
    whoIsTalking: (c.whoIsTalking || []).map((s) => ({
      who: s.who, kind: s.kind, title: s.title, url: s.url,
      ...(s.youtubeId ? { youtubeId: s.youtubeId } : {}),
      ...(s.youtubeId && typeof s.startAt === 'number' ? { startAt: s.startAt } : {}),
      ...(typeof s.views === 'number' ? { views: s.views } : {}),
      stance: ['A', 'B'].includes(s.stance) ? s.stance : 'neutral',
    })),
    tension: { sideA: c.tension?.sideA, sideB: c.tension?.sideB, whatBothSkip: c.tension?.whatBothSkip },
    hostAngle: { take: c.hostAngle?.take, receipt: c.hostAngle?.receipt, sources: (c.hostAngle?.sources || []).map((s) => ({ label: s.label, url: s.url || '' })) },
    questions: c.questions || [], coldOpen: c.coldOpen, connects: c.connects,
    aeo: c.aeo && c.aeo.query ? { q: c.aeo.q ?? null, query: c.aeo.query } : null,
    fit: { receipt: c.fit?.receipt, against: c.fit?.against, score: c.fit?.score, why: c.fit?.why },
  };
}
/** the best N cards in the prep card shape the weekly run already reads */
export function prepCards(topics, n, L = DEFAULT_LIMITS) {
  return [...topics.topics].sort(boardOrder).slice(0, n).map((t) => {
    const seen = new Set(); const links = [];
    const push = (label, url) => { if (url && !seen.has(url)) { seen.add(url); links.push({ label, url }); } };
    for (const s of t.whoIsTalking || []) push(`${s.who}: ${s.title}`, stamp(s));
    for (const s of t.hostAngle?.sources || []) push(s.label, s.url);
    const c = publicCard(t, L);
    return {
      topic: t.topic, hook: t.coldOpen, summary: t.whyNow,
      talkingPoints: [t.hostAngle?.take, `One side: ${t.tension?.sideA}`, `Other side: ${t.tension?.sideB}`, `What both skip: ${t.tension?.whatBothSkip}`, `Receipt: ${t.hostAngle?.receipt}`],
      connects: t.connects, links, aeo: c.aeo,
      radarId: t.id, status: c.status, tension: c.tension, questions: c.questions, whoIsTalking: c.whoIsTalking,
    };
  });
}

export function renderPodradarPage(project, topics, status = {}) {
  const theme = brandTheme(project);
  const board = [...(topics.topics || [])].sort(boardOrder);
  const tone = (s) => (s === 'heating' ? 'hot' : s === 'new' ? 'new' : s === 'cooling' ? 'warn' : 'plain');
  const one = (t) => {
    const pills = t.status && t.status !== laneOf(t) ? [pill(t.status, tone(t.status))] : [];
    const sides = `<dl><dt>One side</dt><dd>${esc(t.tension?.sideA)}</dd><dt>The other side</dt><dd>${esc(t.tension?.sideB)}</dd><dt>What both skip</dt><dd>${esc(t.tension?.whatBothSkip)}</dd></dl>`;
    const angle = `<blockquote>${esc(t.hostAngle?.take)}</blockquote><p class="quiet">Receipt: ${esc(t.hostAngle?.receipt)}</p>`;
    const qs = (t.questions || []).length ? `<details><summary>Questions to ask (${t.questions.length})</summary><ol>${t.questions.map((q) => `<li>${esc(q)}</li>`).join('')}</ol></details>` : '';
    const open = t.coldOpen ? `<p><strong>Cold open:</strong> ${esc(t.coldOpen)}</p>` : '';
    const body = [
      t.whyNow ? `<p>${esc(t.whyNow)}</p>` : '',
      t.evidence?.note ? `<p class="quiet">${esc(t.evidence.note)}</p>` : '',
      sides, angle, qs, open,
      t.connects ? `<p class="quiet">Connects to: ${esc(t.connects)}</p>` : '',
    ].join('');
    const links = (t.whoIsTalking || []).map((s) => `<li>${s.stance === 'A' || s.stance === 'B' ? `Side ${esc(s.stance)}: ` : ''}<a href="${esc(stamp(s))}" rel="noopener" target="_blank">${esc(s.who)}${s.title ? `, ${esc(s.title)}` : ''}</a></li>`).join('');
    const meta = [`Heat ${t.heat ?? '?'} of 5`, `fit ${fitScore(t.fit) ?? '?'} of 5`, t.firstSeen ? `first seen ${t.firstSeen}` : '', t.lastConfirmed && t.lastConfirmed !== t.firstSeen ? `confirmed ${t.lastConfirmed}` : ''].filter(Boolean).join(' · ');
    const footer = [t.coldOpen ? copyButton(t.coldOpen, 'Copy the cold open') : '', links ? `<details><summary>Who is talking (${(t.whoIsTalking || []).length})</summary><ul>${links}</ul></details>` : ''].join('');
    return cardHtml({ title: t.topic, pills, meta, body: body + footer, tone: t.status === 'cooling' ? 'quiet' : '' });
  };
  const now = board.filter((t) => laneOf(t) === 'now');
  const standing = board.filter((t) => laneOf(t) === 'standing');
  const failed = status.result === 'failed';
  return renderPage({
    theme, title: 'Podcast topic radar',
    kicker: [theme.name, theme.brand].filter(Boolean).join(' · '),
    intro: 'Conversations other shows and communities are having right now, each with two sides, the host\'s own angle and the receipt that backs it. Read the questions, copy the cold open, record.',
    updated: failed ? `The last run failed (${status.lastFailure || 'unknown time'}). The board below is from the run before.` : `Last run ${status.lastRun || topics.updatedAt || 'not yet run'}${status.result === 'partial' ? ' (partial: some cards were blocked or some sources were missing)' : ''}`,
    sections: [
      { id: 'now', title: 'Talk about these now', note: 'Live conversations. They cool after a week without new evidence.', html: now.map(one).join(''), count: now.length, wide: true },
      { id: 'standing', title: 'Standing topics', note: 'Arguments that keep coming back. Good any week.', html: standing.map(one).join(''), count: standing.length, wide: true },
    ],
  });
}

// ---- the commands ----------------------------------------------------------------------------
function nextRunDay(d, days) {
  const names = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const want = new Set((days || []).map((x) => names.indexOf(String(x).toLowerCase())).filter((i) => i >= 0));
  for (let i = 1; i <= 7; i++) {
    const x = addDays(d, i);
    if (!want.size || want.has(new Date(`${x}T12:00:00Z`).getUTCDay())) return x;
  }
  return addDays(d, 1);
}

export async function main(argv = process.argv.slice(2)) {
  const [cmd, ...rest] = positionals(argv, ['client', 'dir', 'why', 'reason', 'note', 'n', 'out']);
  if (!cmd || wantsHelp(argv)) {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\*?/, '').replace(/^ \* ?/gm, ''));
    return cmd ? 0 : 1;
  }
  if (cmd === 'same') {
    const [a = '', b = ''] = rest;
    console.log(JSON.stringify({ a: [...topicWords(a)], b: [...topicWords(b)], same: sameTopic(a, b), idFromA: kebab(a), properNounsInA: properNouns(a) }, null, 1));
    return 0;
  }
  const st = await openState('podradar', { argv });
  const project = st.project;
  const d = todayYmd(project);
  const L = limitsOf(project);
  const load = () => ({
    topics: st.read('topics.json', { updatedAt: null, seededOn: null, topics: [] }),
    archive: st.read('archive.json', { archived: [] }),
    killed: st.read('killed.json', { updatedAt: null, killed: [] }),
    exported: st.read('exported.json', { exports: [] }),
  });
  const status = () => st.read('status.json', {});
  const render = (topics = load().topics) => {
    const out = arg(argv, 'out') || st.file('podradar.html');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, renderPodradarPage(project, topics, status()));
    return out;
  };
  const logRun = (entry) => {
    const log = st.read('runlog.json', { runs: [] });
    log.runs = [{ at: nowIso(d), date: d, ...entry }, ...(log.runs || [])].slice(0, L.runlog_keep);
    st.write('runlog.json', log);
  };
  const say = (s) => console.log(`[podradar] ${s}`);
  const readRun = () => {
    const file = rest[0];
    if (!file || !fs.existsSync(file)) { console.error(`${cmd} needs an existing <run.json>`); return null; }
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  };

  if (cmd === 'preflight') {
    const state = load();
    const ctx = buildContext(project, state, d);
    const { topics, archive } = state;
    const nextRun = nextRunDay(d, projectGet(project, 'research.podradar.run_days', []));
    const gap = daysBetween(d, nextRun);
    const cards = topics.topics.map((t) => {
      const lane = laneOf(t);
      const idle = daysBetween(t.lastConfirmed, d);
      const stint = daysBetween(t.resurged || t.firstSeen, d);
      return {
        id: t.id, topic: t.topic, lane, status: t.status, heat: t.heat, fit: fitScore(t.fit),
        firstSeen: t.firstSeen, lastConfirmed: t.lastConfirmed, daysSinceConfirmed: idle, daysOnBoard: stint,
        coolsInDays: Math.max(0, coolOf(L, lane) - idle), archivesInDays: Math.max(0, archiveOf(L, lane) - idle),
        ...(lane === 'standing' ? { restsInDays: Math.max(0, L.standing_tenure - stint) } : {}),
        shows: [...new Set((t.whoIsTalking || []).map((s) => s.who))], sources: (t.whoIsTalking || []).length,
        sourceUrls: (t.whoIsTalking || []).map((s) => s.url),
        evidence: { metric: t.evidence?.metric || null, last: (t.evidence?.points || []).filter((p) => p.metric === t.evidence?.metric).slice(-2), note: t.evidence?.note || '' },
        keywords: t.keywords || [],
      };
    });
    const count = (l) => cards.filter((c) => c.lane === l).length;
    const seed = cards.length === 0;
    const newToday = topics.topics.filter((t) => t.firstSeen === d && !t.resurged).length;
    const cap = topics.seededOn === d || seed ? L.seed_max_new : L.max_new;
    const log = st.read('runlog.json', { runs: [] }).runs || [];
    const lastCommit = log.find((r) => r.kind === 'commit');
    const killed = state.killed.killed;
    const bank = bankFrom(project);
    console.log(JSON.stringify({
      today: d, nextRun, seed, folder: st.dir,
      board: {
        cap: L.board_cap, total: cards.length,
        lanes: { now: { count: count('now'), cap: L.lane_cap_now, open: Math.max(0, L.lane_cap_now - count('now')) }, standing: { count: count('standing'), cap: L.lane_cap_standing, open: Math.max(0, L.lane_cap_standing - count('standing')) } },
        fit5: { count: cards.filter((c) => c.fit === 5).length, cap: L.fit5_cap },
        maxNewThisRun: Math.max(0, cap - newToday), minFit: L.min_fit, minRejections: L.min_rejections,
      },
      due: {
        cooling: cards.filter((c) => c.status === 'cooling').map((c) => c.id),
        coolsBeforeNextRun: cards.filter((c) => c.status !== 'cooling' && c.coolsInDays <= gap).map((c) => c.id),
        archivesBeforeNextRun: cards.filter((c) => c.archivesInDays <= gap).map((c) => c.id),
        restsBeforeNextRun: cards.filter((c) => c.restsInDays != null && c.restsInDays <= gap).map((c) => c.id),
        note: 'confirm a card only when this run found new evidence for it. An honest cooling card beats a propped up one.',
      },
      cards,
      kills: {
        count: killed.length,
        onBoardNow: cards.filter((c) => ctx.kills.ids.has(c.id)).map((c) => c.id),
        reasonTally: ctx.killRules.reasonTally,
        recent: [...killed].sort((a, b) => (b.at || '').localeCompare(a.at || '')).slice(0, 12).map((k) => ({ id: k.id, topic: k.topic, reason: k.reason, note: k.note, shows: k.shows || [], at: k.at })),
        rules: { banProperNouns: ctx.killRules.banProperNouns, justNewsKills: ctx.killRules.justNewsKills, switchesOnAt: L.noun_ban_kills, mutedShows: ctx.killRules.mutedShows },
        levers: REASONS,
      },
      budget: { vidiq: budgetOf(project), lastRun: lastCommit ? { at: lastCommit.at, creditsUsed: lastCommit.creditsUsed ?? 0 } : null },
      receipts: { episodes: ctx.catalog.length, coachingCalls: ctx.coaching.length, frameworks: ctx.frameworks, newsletter: ctx.newsletterUrl || null },
      dedup: {
        boardIds: cards.map((c) => c.id),
        archivedIds: archive.archived.filter((a) => !isRetired(a)).map((a) => a.id),
        retiredIds: archive.archived.filter(isRetired).map((a) => ({ id: a.id, why: a.archivedWhy })),
        resting: archive.archived.filter((a) => a.cooldownUntil && a.cooldownUntil > d).map((a) => ({ id: a.id, until: a.cooldownUntil })),
        archivedTopics: archive.archived.slice(0, 60).map((a) => ({ id: a.id, topic: a.topic, why: a.archivedWhy })),
        killedIds: [...ctx.kills.ids], killedTopics: killed.map((k) => k.topic).filter(Boolean),
        prepTopics: ctx.prep,
        recentEpisodes: ctx.episodes.map((e) => ({ date: e.date, id: String(e.id).slice(0, 8), title: e.title, topic: e.topic.slice(0, 260), keywords: e.keywords })),
      },
      sourceBank: { shows: bank.shows.length, byRing: [1, 2, 3].reduce((a, r) => ({ ...a, [r]: bank.shows.filter((s) => s.ring === r).length }), {}), subreddits: bank.subs, probes: bank.probes.length, ...(bank.error ? { error: bank.error } : {}) },
      memory: {
        parked: lastCommit?.notes?.parked || [],
        rejectedRecently: log.filter((r) => r.kind === 'commit').slice(0, 3).flatMap((r) => (r.rejected || []).map((x) => ({ date: r.date, candidate: x.candidate, gate: x.gate, note: x.note }))),
        blockedRecently: log.filter((r) => r.kind === 'commit').slice(0, 3).flatMap((r) => (r.blocked || []).map((x) => ({ date: r.date, id: x.id, why: String(x.why || '').slice(0, 200) }))),
      },
      lastRuns: log.slice(0, 3).map((r) => ({ at: r.at, kind: r.kind, result: r.result, added: r.added || [], confirmed: r.confirmed || [], archived: r.archived || [], blocked: (r.blocked || []).length, rejected: (r.rejected || []).length })),
    }, null, 2));
    return 0;
  }

  if (cmd === 'check') {
    const run = readRun();
    if (!run) return 1;
    const out = checkRun(run, buildContext(project, load(), d));
    console.log(JSON.stringify({ file: rest[0], ...out }, null, 2));
    return out.ok ? 0 : 2;
  }

  if (cmd === 'commit') {
    const run = readRun();
    if (!run) return 1;
    const state = load();
    const r = mergeRun(run, buildContext(project, state, d));
    st.write('topics.json', r.topics);
    st.write('archive.json', r.archive);
    st.write('killed.json', { updatedAt: r.log.killed.length ? nowIso(d) : r.killed.updatedAt ?? null, killed: r.killed.killed });
    const lane = (l) => r.topics.topics.filter((t) => laneOf(t) === l).length;
    logRun({ kind: 'commit', seed: r.seed, result: r.result, creditsUsed: run.creditsUsed ?? 0, board: { now: lane('now'), standing: lane('standing'), total: r.topics.topics.length }, ...r.log, rejected: run.rejected || [], notes: run.notes || null });
    st.write('status.json', { ...status(), lastRun: r.topics.updatedAt, result: r.result, creditsUsed: run.creditsUsed ?? 0, archived: r.log.archived.length, killed: r.log.killed.length, rejected: (run.rejected || []).length });
    const page = render(r.topics);
    if (r.thinLog) console.error(`[podradar] ${r.rejectedOk} valid rejections logged, ${L.min_rejections} needed. No new cards from this run.`);
    for (const b of r.log.blocked) console.error(`[podradar] "${b.id}" blocked: ${b.why}`);
    for (const h of r.log.held) console.error(`[podradar] "${h.id}" held: ${h.why}`);
    const g = r.log;
    say(`committed: +${g.added.length} new, ${g.resurged.length} back, ${g.updated.length} edited, ${g.confirmed.length} confirmed, ${g.archived.length} archived (${g.recorded.length} recorded), ${g.killed.length} killed, ${g.blocked.length} blocked, ${g.held.length} held, ${g.fitClamped.length} fit written down. Board ${r.topics.topics.length}/${L.board_cap} (now ${lane('now')}/${L.lane_cap_now}, standing ${lane('standing')}/${L.lane_cap_standing}), result ${r.result}`);
    say(`page: ${page}`);
    return 0;
  }

  if (cmd === 'export-week') {
    const n = Math.max(1, Math.min(Number(arg(argv, 'n', 4)) || 4, L.board_cap));
    const { topics, exported } = load();
    const cards = prepCards(topics, n, L);
    console.log(JSON.stringify(cards, null, 2));
    if (!has(argv, 'dry-run') && cards.length) {
      const seen = new Set((exported.exports || []).map((x) => `${x.week}|${x.radarId}`));
      for (const c of cards) if (!seen.has(`${d}|${c.radarId}`)) exported.exports.push({ week: d, topic: c.topic, radarId: c.radarId });
      exported.exports = exported.exports.filter((x) => daysBetween(x.week, d) <= 365);
      st.write('exported.json', exported);
    }
    return 0;
  }

  if (cmd === 'kill') {
    const id = rest[0];
    const reason = String(arg(argv, 'reason', '')).toLowerCase();
    if (!id || !REASONS[reason]) { console.error(`usage: podradar-state.mjs kill <id> --reason ${Object.keys(REASONS).join('|')} [--note "..."]`); return 1; }
    const { topics, archive, killed } = load();
    const found = topics.topics.find((t) => t.id === id) || archive.archived.find((t) => t.id === id);
    if (!found) { console.error(`[podradar] no card "${id}" on the board or in the archive`); return 1; }
    const entry = {
      id, reason, note: arg(argv, 'note', '') || '', at: nowIso(d), topic: found.topic || '',
      shows: [...new Set((found.whoIsTalking || []).filter((s) => s.kind !== 'reddit').map((s) => s.who).filter(Boolean))], appliedAt: null,
    };
    killed.killed = [entry, ...killed.killed.filter((k) => k.id !== id)];
    if (topics.topics.some((t) => t.id === id)) { archiveCard(topics, archive, found, `killed: ${reason}`, d); entry.appliedAt = d; }
    st.write('killed.json', { updatedAt: nowIso(d), killed: killed.killed });
    st.write('topics.json', topics); st.write('archive.json', archive);
    logRun({ kind: 'kill', result: 'ok', killed: [id], reason });
    render(topics);
    const rr = rulesFrom(killed.killed, d, L);
    say(`killed "${id}" (${reason}). ${REASONS[reason]}${rr.banProperNouns ? ' The ban on proper nouns in topic lines is on.' : ''}${rr.mutedShows.length ? ` Muted: ${rr.mutedShows.map((m) => `${m.show} until ${m.until}`).join(', ')}.` : ''}`);
    return 0;
  }

  if (cmd === 'unkill') {
    if (!rest.length) { console.error('unkill needs at least one card id'); return 1; }
    const { archive, killed } = load();
    const before = killed.killed.length;
    killed.killed = killed.killed.filter((k) => !rest.includes(k.id));
    st.write('killed.json', { updatedAt: nowIso(d), killed: killed.killed });
    for (const a of archive.archived) if (rest.includes(a.id) && /^killed/.test(a.archivedWhy || '')) a.archivedWhy = `kill undone ${d} (was ${a.archivedWhy})`;
    st.write('archive.json', archive);
    logRun({ kind: 'unkill', result: 'ok', unkilled: rest });
    say(`removed ${before - killed.killed.length} from the kill list. The next run may card them again.`);
    return 0;
  }

  if (cmd === 'retire') {
    if (!rest.length) { console.error('retire needs at least one card id'); return 1; }
    const why = arg(argv, 'why', 'retired by hand');
    const { topics, archive } = load();
    const done = [];
    for (const id of rest) {
      const c = topics.topics.find((t) => t.id === id);
      if (!c) { console.error(`[podradar] "${id}" is not on the board, skipped`); continue; }
      archiveCard(topics, archive, c, why === 'recorded' ? 'recorded' : /^retired/.test(why) ? why : `retired: ${why}`, d);
      done.push(id);
    }
    if (!done.length) { console.error('[podradar] nothing retired'); return 1; }
    topics.updatedAt = nowIso(d);
    st.write('topics.json', topics); st.write('archive.json', archive);
    logRun({ kind: 'retire', result: 'ok', archived: done.map((id) => ({ id, why })) });
    render(topics);
    say(`retired ${done.join(', ')} (${why}). Board ${topics.topics.length}/${L.board_cap}`);
    return 0;
  }

  if (cmd === 'mark-failed') {
    logRun({ kind: 'failed', result: 'failed' });
    st.write('status.json', { ...status(), result: 'failed', lastFailure: nowIso(d) });
    render();
    await notify({ title: 'Podcast radar run failed', body: `The board kept its last good state. Folder: ${st.dir}`, kind: 'failed' }).catch(() => {});
    return 0;
  }

  if (cmd === 'reset') {
    if (!has(argv, 'yes')) { console.error('reset empties the whole board. Say so with: podradar-state.mjs reset --yes'); return 1; }
    const { topics } = load();
    st.write('topics.json', { updatedAt: nowIso(d), seededOn: null, topics: [] });
    logRun({ kind: 'reset', result: 'ok', cleared: topics.topics.map((t) => t.id) });
    render({ topics: [] });
    say(`board emptied (${topics.topics.length} cleared; archive, kills and log kept). The next run is a seed run.`);
    return 0;
  }

  if (cmd === 'page') { say(`page: ${render()}`); return 0; }
  console.error(`unknown command "${cmd}". Run with --help.`);
  return 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().then((code) => process.exit(code || 0), (e) => { console.error(`error: ${e.message}`); process.exit(1); });
}
