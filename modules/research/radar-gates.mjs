/**
 * radar-gates.mjs: the trend radar's scoring gates as code (rules/trend-radar.md section 5).
 * Pure functions; radar-state.mjs calls them from `check` and `commit`.
 *
 * The idea: a fit score that never says no is worthless. So a run that adds a card has to show
 * it turned at least three candidates away, the board holds only a few high scores, and the
 * written "why" cannot lean on the absence of a problem, on who asked for it, or on an adjective.
 *
 *   const cfg = gatesConfig(project)          brand settings with the defaults below
 *   cardProblems(card, cfg)                   [] when the card is clean
 *   judgeRun(run, board, cfg)                 { blocked: Map(id -> [why]), notes: [run level lines] }
 */
import { houseRules, DEFAULT_RULES, DASH_RE, HYPHEN_RE } from './lib/text.mjs';
import { projectGet } from '../../lib/env.mjs';

export const DEFAULTS = Object.freeze({
  minRejections: 3,  // a run that adds a card must have turned at least this many away
  maxNew: 3,         // new cards per run
  maxAbove3: 1,      // new cards scoring 4 or 5 per run
  fiveCap: 2,        // cards scoring 5 on the whole board
  fourCap: 5,        // cards scoring 4 on the whole board
  caps: ['niche', 'lifestyle'],   // the named caps a rejection may cite (research.radar.caps[].id)
});

export function gatesConfig(project) {
  const lim = projectGet(project, 'research.radar.limits', {}) || {};
  const caps = (projectGet(project, 'research.radar.caps', []) || []).map((c) => String(c?.id || c)).filter((c) => /^[a-z][a-z0-9-]*$/.test(c));
  return {
    minRejections: lim.min_rejections ?? DEFAULTS.minRejections,
    maxNew: lim.max_new ?? DEFAULTS.maxNew,
    maxAbove3: lim.max_above_3 ?? DEFAULTS.maxAbove3,
    fiveCap: lim.five_cap ?? DEFAULTS.fiveCap,
    fourCap: lim.four_cap ?? DEFAULTS.fourCap,
    caps: caps.length ? caps : DEFAULTS.caps,
    rules: project ? houseRules(project) : DEFAULT_RULES,
  };
}
const DEF_CFG = { ...DEFAULTS, rules: DEFAULT_RULES };

const verdictRe = (cfg) => new RegExp(`^(G[1-7]|cap:(${cfg.caps.join('|')})|fit:[1-5]|evidence|kill)$`);
const bannedWhy = (cfg) => [
  [new RegExp(`\\bno\\s+(${[...cfg.caps, 'crossover'].join('|')})\\b[^.]*\\b(cap|context|question)\\b`, 'i'), 'cites the absence of a disqualifier. Absence is never evidence of fit'],
  [/\brequested\b/i, 'cites who requested it. Requests are not fit'],
  [/\bthe takes\b/i, 'cites the takes, which do not exist yet'],
  [/\b(gravity|authority|deadpan|seriousness|credibility|presence|charisma)\b/i, 'uses an adjective in place of a specific. Name the noun'],
];
const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean);
export const scoreOf = (f) => (typeof f === 'number' ? f : f?.score ?? null);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function validRejections(list, cfg = DEF_CFG) {
  const re = verdictRe(cfg);
  return (Array.isArray(list) ? list : []).filter((r) => r && String(r.candidate || '').trim() && re.test(String(r.verdict || '')) && String(r.note || '').trim().length >= 12);
}

/** Problems with one new or re-audited card. Empty list = clean. */
export function cardProblems(card, cfg = DEF_CFG) {
  const p = [];
  const f = card?.fit;
  if (!f || typeof f !== 'object') return ['fit must be an object { mechanic, against, score, why }'];
  const s = Number(f.score);
  if (!Number.isInteger(s) || s < 1 || s > 5) p.push('fit.score must be 1 to 5');
  const m = words(f.mechanic);
  if (!m.length) p.push('fit.mechanic is missing: name the mechanic in 6 words or fewer');
  else if (m.length > 6) p.push(`fit.mechanic is ${m.length} words; 6 or fewer`);
  if (String(f.against || '').trim().length < 40) p.push('fit.against is missing or thin: write the argument a skeptic would lead with, a full sentence');
  const why = String(f.why || '').trim();
  if (!why) p.push('fit.why is missing: cite the mechanic, an example found this run, or the fun lane move');
  for (const [re, msg] of bannedWhy(cfg)) { const hit = why.match(re); if (hit) p.push(`fit.why ${msg} ("${hit[0]}")`); }
  const rules = cfg.rules || DEFAULT_RULES;
  for (const [i, t] of (card.takes || []).entries()) {
    for (const k of ['title', 'hook', 'caption', 'onScreenText']) {
      const v = Array.isArray(t?.[k]) ? t[k].join(' ') : String(t?.[k] ?? '');
      const dashHit = rules.noDashes && (v.match(DASH_RE) || v.match(/\s[-‐‑−]\s/));
      const hyHit = rules.noHyphensInCards && v.match(HYPHEN_RE);
      const d = dashHit || hyHit;
      if (d) p.push(`takes[${i}].${k} has a ${dashHit ? 'dash' : 'hyphen'} near "${v.slice(Math.max(0, d.index - 10), d.index + 10)}"`);
      for (const w of rules.neverWords || []) if (new RegExp(`\\b${esc(w)}\\b`, 'i').test(v)) p.push(`takes[${i}].${k} says "${w}" (voice.never_words)`);
      for (const b of rules.bannedPhrases || []) if (new RegExp(`\\b${esc(b)}\\b`, 'i').test(v)) p.push(`takes[${i}].${k} uses the banned phrase "${b}"`);
    }
  }
  return p;
}

/**
 * Judge a whole run against the board.
 * board: the live cards BEFORE this run; run: { newTrends, confirmed, notes: { rejected } }.
 */
export function judgeRun(run, board = [], cfg = DEF_CFG) {
  const blocked = new Map();
  const notes = [];
  const block = (id, why) => blocked.set(id, [...(blocked.get(id) || []), ...[].concat(why)]);
  const fresh = (run.newTrends || []).filter((c) => c && c.id);
  const ok = validRejections(run.notes?.rejected, cfg);

  if (fresh.length && ok.length < cfg.minRejections) {
    notes.push(`${ok.length} valid rejections logged, ${cfg.minRejections} needed (each: candidate, verdict G1 to G7 / ${cfg.caps.map((c) => `cap:${c}`).join(' / ')} / fit:N / evidence, a one sentence note). No new cards from this run: the gates have to turn something away.`);
    for (const c of fresh) block(c.id, `rejection log has ${ok.length} of ${cfg.minRejections} entries`);
  }
  for (const c of fresh) { const p = cardProblems(c, cfg); if (p.length) block(c.id, p); }
  for (const c of run.confirmed || []) {
    if (c?.fit && typeof c.fit === 'object') { const p = cardProblems({ fit: c.fit }, cfg); if (p.length) block(c.id, p.map((x) => `re-audit: ${x}`)); }
  }

  // the board after this run's re-audits, before new cards
  const after = new Map(board.map((t) => [t.id, scoreOf(t.fit)]));
  for (const c of run.confirmed || []) if (c?.fit && !blocked.has(c.id) && after.has(c.id)) after.set(c.id, scoreOf(c.fit));
  let fives = [...after.values()].filter((s) => s === 5).length;
  let fours = [...after.values()].filter((s) => s === 4).length;
  if (fives > cfg.fiveCap) notes.push(`the board holds ${fives} cards at 5; the cap is ${cfg.fiveCap}. Demote one in confirmed[] with a re-audit.`);
  if (fours > cfg.fourCap) notes.push(`the board holds ${fours} cards at 4; the cap is ${cfg.fourCap}. Demote one in confirmed[] with a re-audit.`);

  let added = 0; let high = 0;
  for (const c of fresh) {
    if (blocked.has(c.id)) continue;
    const s = scoreOf(c.fit);
    if (added >= cfg.maxNew) { block(c.id, `this run already adds ${cfg.maxNew} cards; hold this one for the next run`); continue; }
    if (s > 3 && high >= cfg.maxAbove3) { block(c.id, `one card above 3 per run; this run already has one. Score it 3 or hold it`); continue; }
    if (s === 5 && fives >= cfg.fiveCap) { block(c.id, `scores 5 but the board already holds ${cfg.fiveCap} at 5. Demote one in confirmed[] or score this 4`); continue; }
    if (s === 4 && fours >= cfg.fourCap) { block(c.id, `scores 4 but the board already holds ${cfg.fourCap} at 4. Demote one in confirmed[] or score this 3`); continue; }
    added++; if (s > 3) high++; if (s === 5) fives++; if (s === 4) fours++;
  }
  return { blocked, notes };
}
