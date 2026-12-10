#!/usr/bin/env node
/**
 * radar-state.mjs: the state engine for the trend radar (/radar). The judgment (what is a
 * trend, how well it fits, writing the takes) lives in commands/radar.md and
 * rules/trend-radar.md; this script owns the files, the aging rules, the gates and the page.
 *
 * Files live in the brand's radar folder (paths.radar, default <brand>/research/radar):
 *   trends.json   the live board          archive.json  everything that left (dedup memory, resurgence pool)
 *   killed.json   the permanent no list   status.json   the last run's result
 *   radar.html    the board as one page you open in a browser
 *
 *   radar-state.mjs preflight --client <slug>            the run briefing (board, dedup index, kill derived gates, tenure)
 *   radar-state.mjs check <run.json> --client <slug>     dry gate check, writes nothing, exit 1 when anything would be blocked
 *   radar-state.mjs commit <run.json> --client <slug>    merge a run, apply every rule, render the page
 *   radar-state.mjs kill <id> --reason <r> [--note "..."]  never show this card again (reasons below)
 *   radar-state.mjs unkill <id>...                       undo a kill
 *   radar-state.mjs retire <id>... --why "<reason>"      archive cards on demand
 *   radar-state.mjs rotate-embeds [--force]              pick fresh example videos now
 *   radar-state.mjs mark-failed                          record a failed run (the page shows it)
 *   radar-state.mjs reset                                empty the board (archive kept)
 *   radar-state.mjs page [--out file.html]               render the page again
 *
 * Run file shape:
 *   { result: "ok"|"degraded", creditsUsed, apifyCost,
 *     newTrends: [<full card>], confirmed: [{ id, examples?, embed?, status?, momentum?, lane?, fit? }],
 *     regen: [{ id, takes: [...] }], notes: { rejected: [{ candidate, source, verdict, note }] } }
 * A card: { id, name, type: audio|format|interactive, status: rising|peaking|fading, lane: momentum|durable,
 *   why, howItWorks, audio?: { name, link }, examples: [{ url, platform, creator, views }],
 *   momentum?: { heat 1-5, note, direction?, obs: [{ metric, value, label? }] },
 *   fit: { mechanic, against, score, why }, takes: [{ title, hook, beats: [], onScreenText, caption }] }
 *
 * Kill reasons: not-funny, off-brand, seen-it, too-hard, too-young, just-no. Three kills of one
 * reason (or one card type) turn into a gate the next run applies before it writes anything.
 * A kill is not an archive: an archived card can come back when it trends again, a killed one
 * never does (blocked by id and by name).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { judgeRun, gatesConfig, scoreOf } from './radar-gates.mjs';
import { openState, arg, has, positionals, todayYmd, daysBetween, addDays } from './lib/state.mjs';
import { projectGet, wantsHelp } from '../../lib/env.mjs';
import { notify } from '../../lib/notify.mjs';
import { brandTheme, renderPage, card as cardHtml, pill, copyButton, esc } from './lib/page.mjs';

export const KILL_REASONS = ['not-funny', 'off-brand', 'seen-it', 'too-hard', 'too-young', 'just-no'];

export const LIMITS = Object.freeze({
  fading_days: 5,            // a momentum card unconfirmed this long fades
  archive_days: 10,          // and leaves the board after this long
  board_cap: 15,
  durable_cap: 5,            // evergreen formats, exempt from board cap eviction
  durable_fading_days: 14,
  durable_archive_days: 21,
  durable_max_tenure_days: 45,   // then it rests (a sabbatical), and may come back later
  durable_rest_days: 14,
  embed_rotate_days: 3,      // the example video changes every few days so the board never goes stale
  embed_min_views: 100000,   // a rotation candidate still has to be a real outlier
  embed_history: 4,
  audio_reserved: 3,         // momentum slots kept for sound led cards
});

export function limitsOf(project) {
  return { ...LIMITS, ...(projectGet(project, 'research.radar.limits', {}) || {}) };
}

const laneOf = (t) => (t.lane === 'durable' ? 'durable' : 'momentum');
const normFit = (f) => (typeof f === 'number' ? { score: f, why: '' } : f);
const norm = (s) => (s || '').toLowerCase().trim();

export function dedupIndex(trends, archive) {
  const all = [...trends.trends, ...archive.archived];
  return {
    slugs: all.map((t) => t.id),
    names: all.map((t) => norm(t.name)).filter(Boolean),
    audioNames: all.map((t) => norm(t.audio?.name)).filter(Boolean),
    audioLinks: all.map((t) => t.audio?.link).filter(Boolean),
    exampleUrls: all.flatMap((t) => (t.examples || []).map((e) => e.url)).filter(Boolean),
  };
}

// ---- embed rotation ----------------------------------------------------------------------
// The example video walks through the card's newest proven examples on a short clock and
// remembers its last few picks. Without this a card locks onto its first big video forever.
export function embedFromUrl(u = '') {
  let m = u.match(/tiktok\.com\/@[^/]+\/video\/(\d+)/);
  if (m) return { platform: 'tiktok', id: m[1] };
  m = u.match(/instagram\.com\/(?:reels?|p)\/([\w-]+)/);
  if (m) return { platform: 'instagram', id: m[1] };
  m = u.match(/youtube\.com\/shorts\/([\w-]+)/);
  if (m) return { platform: 'youtube', id: m[1] };
  return null;
}

export function embedCandidates(card, hist, L = LIMITS) {
  const pool = [];
  for (const e of card.examples || []) {
    const p = embedFromUrl(e.url);
    // an unmeasured example never becomes the embed: with no view count we cannot tell an outlier from a nobody
    if (!p || typeof e.views !== 'number' || e.views < L.embed_min_views) continue;
    pool.push({ ...p, url: e.url, views: e.views, creator: e.creator || '', addedAt: e.addedAt || card.firstSeen });
  }
  const unseen = pool.filter((c) => !hist.includes(c.id));
  const use = unseen.length ? unseen : pool.filter((c) => c.id !== card.embed?.id);
  return use.sort((a, b) => (b.addedAt || '').localeCompare(a.addedAt || '') || (b.views || 0) - (a.views || 0));
}

/** spread rotation days by a stable hash of the id, so the whole board never changes on one day */
export function staggerDay(id, d, L = LIMITS) {
  const off = [...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % L.embed_rotate_days;
  return addDays(d, -off);
}

function installEmbed(card, e, d, L) {
  card.embed = { platform: e.platform, id: e.id, url: e.url, views: e.views ?? null, creator: e.creator || '' };
  card.embedRotatedAt = d;
  card.embedHistory = [e.id, ...(card.embedHistory || []).filter((x) => x !== e.id)].slice(0, L.embed_history);
}

export function rotateEmbed(card, runEmbed, d, L = LIMITS) {
  // the run's pick always joins the example pool, even when it does not win today
  if (runEmbed?.url && !(card.examples || []).some((e) => e.url === runEmbed.url)) {
    (card.examples = card.examples || []).push({ url: runEmbed.url, platform: runEmbed.platform, creator: runEmbed.creator, views: runEmbed.views, addedAt: d, note: 'embed candidate from the run' });
  }
  const hist = card.embedHistory || (card.embed?.id ? [card.embed.id] : []);
  if (!card.embed) {
    const best = [...embedCandidates(card, [], L)].sort((a, b) => (b.views || 0) - (a.views || 0))[0];
    if (best) installEmbed(card, best, d, L);
    return;
  }
  // a much bigger example (3x) installs now, but joins the history so it rotates away on schedule
  const p = runEmbed?.url ? embedFromUrl(runEmbed.url) : null;
  if (p && !hist.includes(p.id) && (runEmbed.views || 0) > 3 * (card.embed.views || 0)) {
    installEmbed(card, { ...p, url: runEmbed.url, views: runEmbed.views, creator: runEmbed.creator }, d, L);
    return;
  }
  if (daysBetween(card.embedRotatedAt || card.firstSeen, d) < L.embed_rotate_days) return;
  const next = embedCandidates(card, hist, L)[0];
  if (next && next.id !== card.embed.id) installEmbed(card, next, d, L);
  else card.embedRotatedAt = d;
}

// ---- momentum ----------------------------------------------------------------------------
/** append observations; direction comes from the latest two same metric points (15% either way beats the run's guess) */
export function applyMomentum(card, m, d) {
  if (!m) return;
  const cur = card.momentum || { series: [] };
  const series = cur.series || [];
  for (const o of m.obs || []) {
    if (!o.metric || typeof o.value !== 'number') continue;
    series.push({ date: d, metric: o.metric, value: o.value, ...(o.label ? { label: o.label } : {}) });
  }
  let direction = m.direction || cur.direction || 'flat';
  for (const o of m.obs || []) {
    const prior = [...series].reverse().find((s) => s.metric === o.metric && s.date !== d);
    if (!prior || !prior.value) continue;
    const delta = (o.value - prior.value) / prior.value;
    direction = delta > 0.15 ? 'up' : delta < -0.15 ? 'down' : 'flat';
    break;
  }
  card.momentum = { heat: m.heat ?? cur.heat ?? null, note: m.note ?? cur.note ?? '', direction, series: series.slice(-14) };
}

function archiveCard(trends, archive, card, why, d) {
  trends.trends = trends.trends.filter((t) => t.id !== card.id);
  archive.archived = [{ ...card, archivedAt: d, archivedWhy: why }, ...archive.archived.filter((t) => t.id !== card.id)];
}

// ---- kills -------------------------------------------------------------------------------
export function killSets(store) {
  return { ids: new Set(store.killed.map((k) => k.id)), names: new Set(store.killed.map((k) => norm(k.name)).filter(Boolean)) };
}
/** three kills of one reason or one type become a gate the command applies before it writes a card */
export function derivedGates(killed) {
  const tally = (f) => killed.reduce((a, k) => { const v = f(k); a[v] = (a[v] || 0) + 1; return a; }, {});
  const reasons = tally((k) => k.reason || 'unknown');
  const types = tally((k) => k.type || 'unknown');
  return {
    reasonTally: reasons, typeTally: types,
    derived: {
      bannedTypes: Object.entries(types).filter(([t, n]) => t !== 'unknown' && n >= 3).map(([t]) => t),
      banEditDifficulty: (reasons['too-hard'] || 0) >= 3,
      tightenAgeGate: (reasons['too-young'] || 0) >= 3,
      formatFatigue: (reasons['seen-it'] || 0) >= 3,
      raiseFunBar: (reasons['not-funny'] || 0) >= 3,
      tightenBrandFit: (reasons['off-brand'] || 0) >= 3,
    },
  };
}

// ---- the merge -----------------------------------------------------------------------------
/**
 * Pure: merge a run into { trends, archive, killed } for day d. Returns { trends, archive, killed, counts, log }.
 * Order: kills, confirmations (with re-audits), new cards and resurgences, regenerated takes,
 * embed rotation, aging and tenure, the durable cap, the board cap (momentum only), then a heal pass.
 */
export function mergeRun(state, run, d, { limits = LIMITS, gates } = {}) {
  const L = limits;
  const trends = structuredClone(state.trends);
  const archive = structuredClone(state.archive);
  const killed = structuredClone(state.killed);
  const log = [];
  const counts = { new: 0, resurgence: 0, reconfirmed: 0, regen: 0, archived: 0, killed: 0, blocked: 0, rested: 0 };
  const gate = judgeRun(run, trends.trends, gates);
  for (const n of gate.notes) log.push(`gate: ${n}`);
  const kills = killSets(killed);

  for (const t of [...trends.trends]) {
    if (!kills.ids.has(t.id)) continue;
    const k = killed.killed.find((x) => x.id === t.id);
    archiveCard(trends, archive, t, `killed: ${k?.reason || 'no'}`, d);
    if (k) k.appliedAt = d;
    counts.killed++;
  }

  const embedPatch = new Map();
  for (const t of trends.trends) {
    if (t.embed?.id && !t.embedHistory) t.embedHistory = [t.embed.id];
    if (t.embed && !t.embedRotatedAt) t.embedRotatedAt = staggerDay(t.id, d, L);
  }

  for (const c of run.confirmed || []) {
    if (kills.ids.has(c.id)) continue;
    const t = trends.trends.find((x) => x.id === c.id);
    if (!t) { log.push(`confirmed unknown id "${c.id}", skipped`); continue; }
    t.lastConfirmed = d;
    t.sightings = (t.sightings || 1) + 1;
    if (c.status) t.status = c.status;
    if (c.lane === 'durable' || c.lane === 'momentum') t.lane = c.lane;
    if (c.fit && typeof c.fit === 'object') {
      if (gate.blocked.has(c.id)) log.push(`"${c.id}" re-audit not applied: ${gate.blocked.get(c.id).join('; ')}`);
      else t.fit = normFit(c.fit);
    }
    if (c.embed) embedPatch.set(c.id, c.embed);
    applyMomentum(t, c.momentum, d);
    t.examples = t.examples || [];
    const known = new Set(t.examples.map((e) => e.url));
    for (const e of c.examples || []) if (e.url && !known.has(e.url)) { t.examples.push({ ...e, addedAt: d }); known.add(e.url); }
    counts.reconfirmed++;
  }

  for (const card of run.newTrends || []) {
    if (!card.id || !card.name) { log.push('new trend missing id or name, skipped'); continue; }
    if (trends.trends.some((t) => t.id === card.id)) { log.push(`"${card.id}" already on the board, use confirmed[]`); continue; }
    if (gate.blocked.has(card.id)) { log.push(`"${card.id}" blocked by the gates: ${gate.blocked.get(card.id).join('; ')}`); counts.blocked++; continue; }
    if (kills.ids.has(card.id) || kills.names.has(norm(card.name))) { log.push(`"${card.id}" was killed, never re-added`); counts.blocked++; continue; }
    const buried = archive.archived.find((t) => t.id === card.id);
    if (buried?.cooldownUntil && buried.cooldownUntil > d) { log.push(`"${card.id}" is resting until ${buried.cooldownUntil}`); counts.blocked++; continue; }
    if (buried) {
      // a resurgence keeps its original firstSeen so the history stays honest
      archive.archived = archive.archived.filter((t) => t.id !== card.id);
      const back = { ...buried, ...card, firstSeen: buried.firstSeen, lastConfirmed: d, sightings: (buried.sightings || 1) + 1, resurged: d };
      delete back.archivedAt; delete back.archivedWhy; delete back.cooldownUntil;
      if (Array.isArray(back.takes)) back.takes = back.takes.map((k) => ({ ...k, generatedAt: k.generatedAt || d }));
      if (card.lane !== 'durable' && card.lane !== 'momentum') back.lane = laneOf(buried);
      const m = card.momentum && !card.momentum.series ? card.momentum : null;
      back.momentum = buried.momentum; if (m) applyMomentum(back, m, d);
      if (back.status === 'fading') back.status = 'rising';
      trends.trends.push(back);
      counts.resurgence++;
    } else {
      const fresh = { ...card, firstSeen: d, lastConfirmed: d, sightings: card.sightings || 2 };
      if (fresh.lane !== 'durable' && fresh.lane !== 'momentum') fresh.lane = 'momentum';
      if (Array.isArray(fresh.takes)) fresh.takes = fresh.takes.map((k) => ({ ...k, generatedAt: d }));
      const m = fresh.momentum; delete fresh.momentum;
      applyMomentum(fresh, m, d);
      trends.trends.push(fresh);
      counts.new++;
    }
  }

  for (const r of run.regen || []) {
    const t = trends.trends.find((x) => x.id === r.id);
    if (!t || !Array.isArray(r.takes) || !r.takes.length) continue;
    t.takes = r.takes.map((k) => ({ ...k, generatedAt: d }));
    counts.regen++;
  }

  for (const t of trends.trends) rotateEmbed(t, embedPatch.get(t.id) || null, d, L);

  for (const t of [...trends.trends]) {
    const stint = t.resurged || t.firstSeen;
    if (laneOf(t) === 'durable' && daysBetween(stint, d) > L.durable_max_tenure_days) {
      const until = addDays(d, L.durable_rest_days);
      archiveCard(trends, archive, t, `durable tenure ${daysBetween(stint, d)}d, resting until ${until}`, d);
      const a = archive.archived.find((x) => x.id === t.id); if (a) a.cooldownUntil = until;
      counts.rested++;
      continue;
    }
    const idle = daysBetween(t.lastConfirmed, d);
    const durable = laneOf(t) === 'durable';
    const fadeAfter = durable ? L.durable_fading_days : L.fading_days;
    const archAfter = durable ? L.durable_archive_days : L.archive_days;
    if (idle > archAfter) { archiveCard(trends, archive, t, `${durable ? 'durable ' : ''}unconfirmed ${idle}d`, d); counts.archived++; continue; }
    if (idle > fadeAfter && t.status !== 'fading') t.status = 'fading';
  }

  // touched today is the first eviction key, fit breaks ties inside each group
  const evictionOrder = (a, b) => (a.lastConfirmed === d) - (b.lastConfirmed === d) || (scoreOf(a.fit) ?? 0) - (scoreOf(b.fit) ?? 0);
  const durables = () => trends.trends.filter((t) => laneOf(t) === 'durable');
  if (durables().length > L.durable_cap) {
    for (const t of durables().sort(evictionOrder)) {
      if (durables().length <= L.durable_cap) break;
      archiveCard(trends, archive, t, 'durable lane cap', d); counts.archived++;
    }
  }
  const overflow = () => trends.trends.length - L.board_cap;
  if (overflow() > 0) {
    for (const t of trends.trends.filter((x) => laneOf(x) === 'momentum').sort(evictionOrder)) {
      if (overflow() <= 0) break;
      archiveCard(trends, archive, t, 'board cap', d); counts.archived++;
    }
  }
  for (const t of trends.trends) {
    t.fit = normFit(t.fit);
    if (t.lane !== 'durable' && t.lane !== 'momentum') t.lane = 'momentum';
    delete t.archivedAt; delete t.archivedWhy;
  }
  trends.updatedAt = d;
  return { trends, archive, killed, counts, log, gate };
}

// ---- the page ----------------------------------------------------------------------------
const STATUS_ORDER = { rising: 0, peaking: 1, fading: 2 };
export function renderRadarPage(project, trends, status = {}) {
  const theme = brandTheme(project);
  const cards = [...(trends.trends || [])].sort((a, b) => (STATUS_ORDER[a.status] ?? 1) - (STATUS_ORDER[b.status] ?? 1) || (scoreOf(b.fit) ?? 0) - (scoreOf(a.fit) ?? 0));
  const one = (t) => {
    const status = t.status || 'rising';
    const pills = [pill(status === 'rising' && t.momentum?.direction === 'up' ? 'rising fast' : status, status === 'fading' ? 'plain' : 'new'), pill(t.lane === 'durable' ? 'evergreen' : 'this week')];
    const takes = (t.takes || []).map((k, i) => {
      const beats = Array.isArray(k.beats) ? k.beats : [];
      const copy = [k.hook, ...beats, k.onScreenText ? `On screen: ${[].concat(k.onScreenText).join(' / ')}` : '', k.caption ? `Caption: ${k.caption}` : ''].filter(Boolean).join('\n');
      return `<details${i === 0 ? ' open' : ''}><summary>Take ${i + 1}: ${esc(k.title || k.hook || '')}</summary>
${k.hook ? `<blockquote>${esc(k.hook)}</blockquote>` : ''}${beats.length ? `<ol>${beats.map((b) => `<li>${esc(b)}</li>`).join('')}</ol>` : ''}
${k.onScreenText ? `<p class="quiet">On screen: ${esc([].concat(k.onScreenText).join(' / '))}</p>` : ''}${k.caption ? `<p class="quiet">Caption: ${esc(k.caption)}</p>` : ''}
<p>${copyButton(copy, 'Copy this take')}</p></details>`;
    }).join('');
    const body = [
      t.why ? `<p>${esc(t.why)}</p>` : '',
      t.howItWorks ? `<p class="quiet">How it works: ${esc(t.howItWorks)}</p>` : '',
      t.audio?.name ? `<p class="quiet">Sound: ${esc(t.audio.name)} (search this name in the app's sound picker)</p>` : '',
      t.momentum?.note ? `<p class="quiet">${esc(t.momentum.note)}</p>` : '',
      takes,
    ].join('');
    const footer = t.embed?.url ? `<a href="${esc(t.embed.url)}" rel="noopener" target="_blank">Watch the example${t.embed.creator ? ` by ${esc(t.embed.creator)}` : ''}</a>` : '';
    const kind = { audio: 'Sound', format: 'Format', interactive: 'Join in' }[t.type] || 'Format';
    return cardHtml({ title: t.name, pills, meta: `${kind} · fit ${scoreOf(t.fit) ?? '?'} of 5 · seen ${t.sightings || 1} times`, body, footer, tone: status === 'fading' ? 'quiet' : '' });
  };
  const shoot = cards.filter((t) => t.status !== 'fading');
  const fading = cards.filter((t) => t.status === 'fading');
  const failed = status.result === 'failed';
  const sections = [
    { id: 'shoot', title: 'Shoot these', note: 'Rising or peaking. Each card carries takes written for this brand, ready to copy.', html: shoot.map(one).join(''), count: shoot.length, wide: true },
  ];
  if (fading.length) sections.push({ id: 'fading', title: 'Fading', note: 'Still on the board, but past its peak. Do not start one of these now.', html: fading.map(one).join(''), count: fading.length, wide: true });
  return renderPage({
    theme, title: 'Trend radar',
    kicker: [theme.name, theme.brand].filter(Boolean).join(' · '),
    intro: 'Current short video trends that fit this brand, with an example to watch and takes written to shoot. Shoot rising or peaking only.',
    updated: failed ? `The last sweep failed (${status.lastFailure || 'unknown time'}). The board below is from the run before.` : `Last sweep ${status.lastRun || trends.updatedAt || 'not yet run'}${status.result === 'degraded' ? ' (degraded: some sources were missing)' : ''}`,
    sections,
  });
}

// ---- the commands ----------------------------------------------------------------------------
export async function main(argv = process.argv.slice(2)) {
  const [cmd, ...rest] = positionals(argv);
  if (!cmd || wantsHelp(argv)) {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\*?/, '').replace(/^ \* ?/gm, ''));
    return 0;
  }
  const st = await openState('radar', { argv });
  const L = limitsOf(st.project);
  const gates = gatesConfig(st.project);
  const d = todayYmd(st.project);
  const load = () => ({
    trends: st.read('trends.json', { updatedAt: null, trends: [] }),
    archive: st.read('archive.json', { archived: [] }),
    killed: st.read('killed.json', { killed: [] }),
  });
  const status = () => st.read('status.json', {});
  const render = (trends = load().trends) => {
    const out = arg(argv, 'out') || st.file('radar.html');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, renderRadarPage(st.project, trends, status()));
    return out;
  };
  const say = (s) => console.log(`[radar] ${s}`);

  if (cmd === 'preflight') {
    const { trends, archive, killed } = load();
    const board = trends.trends.map((t) => ({
      id: t.id, name: t.name, type: t.type, status: t.status, lane: laneOf(t),
      lastConfirmed: t.lastConfirmed, daysSinceConfirmed: daysBetween(t.lastConfirmed, d),
      takesAgeDays: t.takes?.length ? daysBetween(t.takes[0].generatedAt || t.firstSeen, d) : null,
      fit: scoreOf(t.fit), hasEmbed: !!t.embed,
      momentum: t.momentum ? { heat: t.momentum.heat, direction: t.momentum.direction, lastObs: t.momentum.series?.slice(-2) ?? [] } : null,
      tenureDays: daysBetween(t.resurged || t.firstSeen, d),
    }));
    const durable = board.filter((b) => b.lane === 'durable').length;
    const audio = board.filter((b) => b.type === 'audio').length;
    const ks = killSets(killed);
    console.log(JSON.stringify({
      today: d, folder: st.dir, activeCount: board.length, boardCap: L.board_cap,
      lanes: { momentum: board.length - durable, durable, durableSlotsOpen: Math.max(0, L.durable_cap - durable), audio, audioSlotsOpen: Math.max(0, L.audio_reserved - audio) },
      board,
      staleTakes: board.filter((b) => b.takesAgeDays !== null && b.takesAgeDays > 7).map((b) => b.id),
      needEmbed: board.filter((b) => !b.hasEmbed).map((b) => b.id),
      feedback: { killedCount: killed.killed.length, onBoardNow: board.filter((b) => ks.ids.has(b.id)).map((b) => b.id), ...derivedGates(killed.killed), recent: killed.killed.slice(-12) },
      gates: { minRejections: gates.minRejections, maxNew: gates.maxNew, maxAbove3: gates.maxAbove3, fiveCap: gates.fiveCap, fourCap: gates.fourCap, caps: gates.caps },
      resting: archive.archived.filter((t) => t.cooldownUntil && t.cooldownUntil > d).map((t) => ({ id: t.id, until: t.cooldownUntil })),
      dedup: { ...dedupIndex(trends, archive), killedSlugs: [...ks.ids] },
    }, null, 2));
    return 0;
  }
  if (cmd === 'check' || cmd === 'commit') {
    const file = rest[0];
    if (!file || !fs.existsSync(file)) { console.error(`${cmd} needs an existing run file: radar-state.mjs ${cmd} <run.json> --client <slug>`); return 1; }
    const run = JSON.parse(fs.readFileSync(file, 'utf8'));
    const state = load();
    if (cmd === 'check') {
      const gate = judgeRun(run, state.trends.trends, gates);
      for (const n of gate.notes) say(`gate: ${n}`);
      for (const [id, why] of gate.blocked) say(`"${id}" would be blocked:\n  ${why.join('\n  ')}`);
      if (!gate.notes.length && !gate.blocked.size) { say('check: PASS'); return 0; }
      say('check: FAIL. Fix the run file and check again before commit; a blocked card is left off the board.');
      return 1;
    }
    const r = mergeRun(state, run, d, { limits: L, gates });
    for (const line of r.log) console.error(`[radar] ${line}`);
    st.write('trends.json', r.trends); st.write('archive.json', r.archive); st.write('killed.json', r.killed);
    st.write('status.json', { lastRun: new Date().toISOString(), result: run.result || 'ok', creditsUsed: run.creditsUsed ?? 0, apifyCost: run.apifyCost ?? 0, ...r.counts });
    const page = render(r.trends);
    const c = r.counts;
    say(`committed: ${c.new} new, ${c.resurgence} back, ${c.reconfirmed} confirmed, ${c.regen} new takes, ${c.archived} archived, ${c.killed} killed, ${c.rested} resting, ${c.blocked} blocked. Board ${r.trends.trends.length} of ${L.board_cap}.`);
    say(`page: ${page}`);
    return 0;
  }
  if (cmd === 'kill') {
    const id = rest[0]; const reason = arg(argv, 'reason');
    if (!id || !KILL_REASONS.includes(reason)) { console.error(`kill needs an id and --reason ${KILL_REASONS.join('|')}`); return 1; }
    const { trends, archive, killed } = load();
    const t = trends.trends.find((x) => x.id === id) || archive.archived.find((x) => x.id === id);
    if (!killed.killed.some((k) => k.id === id)) killed.killed.push({ id, name: t?.name || '', type: t?.type || '', lane: t ? laneOf(t) : '', reason, note: arg(argv, 'note', ''), at: new Date().toISOString() });
    const onBoard = trends.trends.find((x) => x.id === id);
    if (onBoard) archiveCard(trends, archive, onBoard, `killed: ${reason}`, d);
    st.write('killed.json', killed); st.write('trends.json', trends); st.write('archive.json', archive);
    render(trends);
    say(`killed "${id}" (${reason}). It never comes back. Undo: radar-state.mjs unkill ${id}`);
    return 0;
  }
  if (cmd === 'unkill') {
    if (!rest.length) { console.error('unkill needs at least one id'); return 1; }
    const killed = st.read('killed.json', { killed: [] });
    const before = killed.killed.length;
    killed.killed = killed.killed.filter((k) => !rest.includes(k.id));
    st.write('killed.json', killed);
    say(`removed ${before - killed.killed.length} from the kill list. The next sweep may card them again.`);
    return 0;
  }
  if (cmd === 'retire') {
    const why = arg(argv, 'why', 'retired by hand');
    const { trends, archive } = load();
    let n = 0;
    for (const id of rest) {
      const c = trends.trends.find((t) => t.id === id);
      if (!c) { say(`"${id}" is not on the board, skipped`); continue; }
      archiveCard(trends, archive, c, why, d); n++;
    }
    if (!n) { say('nothing retired'); return 1; }
    st.write('trends.json', trends); st.write('archive.json', archive); render(trends);
    say(`retired ${n}; board ${trends.trends.length} of ${L.board_cap}`);
    return 0;
  }
  if (cmd === 'rotate-embeds') {
    const force = has(argv, 'force');
    const { trends } = load();
    let n = 0;
    for (const t of trends.trends) {
      const was = t.embed?.id;
      if (t.embed?.id && !t.embedHistory) t.embedHistory = [t.embed.id];
      if (force) t.embedRotatedAt = null;
      else if (t.embed && !t.embedRotatedAt) t.embedRotatedAt = staggerDay(t.id, d, L);
      rotateEmbed(t, null, d, L);
      if (force && t.embed) t.embedRotatedAt = staggerDay(t.id, d, L);
      if (t.embed?.id !== was) n++;
    }
    st.write('trends.json', trends); render(trends);
    say(`rotated ${n} of ${trends.trends.length} example videos${force ? ' (forced)' : ''}`);
    return 0;
  }
  if (cmd === 'mark-failed') {
    st.write('status.json', { ...status(), result: 'failed', lastFailure: new Date().toISOString() });
    render();
    await notify({ title: 'Trend radar run failed', body: `The board kept its last good state. Folder: ${st.dir}`, kind: 'failed' }).catch(() => {});
    return 0;
  }
  if (cmd === 'reset') {
    st.write('trends.json', { updatedAt: d, trends: [] }); render();
    say('board emptied (archive and kill list kept)');
    return 0;
  }
  if (cmd === 'page') { say(`page: ${render()}`); return 0; }
  console.error(`unknown command "${cmd}". Run with --help.`);
  return 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().then((code) => process.exit(code || 0), (e) => { console.error(`error: ${e.message}`); process.exit(1); });
}
