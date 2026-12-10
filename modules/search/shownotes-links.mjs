#!/usr/bin/env node
/**
 * shownotes-links.mjs: add a link to the brand's site (and, when an episode clearly matches one, a
 * topic page link) to the END of the show notes of every published podcast episode, so every
 * directory that copies the feed carries the link.
 *
 *   node shownotes-links.mjs plan --client <slug> [--episodes <file.json>]
 *       Read only. Reads every episode, decides what each one gets and opens a review page with the
 *       before and after of every change. Nothing is sent to the podcast host.
 *   node shownotes-links.mjs apply --client <slug> [--review <dir>] [--limit N] [--include-long] [--dry-run]
 *       Writes ONLY the changes approved on that page, unchanged since they were shown, and only when
 *       the live show notes still equal the "before". Every write is journaled first (old and new).
 *   node shownotes-links.mjs undo --client <slug>
 *       Opens a review that puts the old show notes back for every journaled episode whose show notes
 *       are still exactly what we wrote. Apply it the same way.
 *
 * Where episodes come from (brand.yaml search.shownotes):
 *   list_cmd     a command that prints a JSON array of episodes: [{ id, title, summary, shownotes, status, published_date, topics }]
 *                (or pass --episodes <file.json> with the same array, for a plan only)
 *   get_cmd      a command that prints one episode as JSON; {id} is replaced
 *   update_cmd   a command that replaces one episode's show notes with a file's text, keeping every other field; {id} and {file} are replaced
 * Hubs and their keywords come from the brand's topic map (search/topic-map.json). Topic page links
 * need search.topic_path (for example /topics/{hub}). No host command set means plan only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { cacheDir, loadProject, projectGet, wantsHelp } from '../../lib/env.mjs';
import { makeClock, defaultZone } from '../../lib/clock.mjs';
import { serveHint } from '../funnel/approval.mjs';
import { planChanges, applyApproved, latestDir, opt, parseLimit, readJsonl } from './youtube.mjs';

const MIN_SCORE = 3;
const PAUSE_MS = 3000;
const log = (m) => console.log(`[shownotes] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- pure: matching and the added block ----------------------------------------------------

export const plain = (text) => ` ${String(text ?? '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `;
export const stripTags = (html) => String(html ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'");
/**
 * The hub an episode clearly belongs to. Title keyword 3 points, summary keyword 1, a matching topic tag 2.
 * The best score of 3 or more wins, and only when the match is CLEAR: a keyword in the title, or the
 * topic tag plus a keyword in the summary. hubs: [{ id, label, keywords: [], topics: [] }]
 */
export function pickHub({ title, summary, topics = [] }, hubs) {
  const t = plain(title), s = plain(summary), tags = new Set(topics || []);
  let best = null, bestScore = 0, bestClear = false;
  for (const hub of hubs) {
    let score = 0, titleHits = 0, summaryHits = 0;
    for (const k of hub.keywords || []) {
      const needle = plain(k);
      if (needle.trim() === '') continue;
      if (t.includes(needle)) { score += 3; titleHits++; } else if (s.includes(needle)) { score += 1; summaryHits++; }
    }
    const topicHit = (hub.topics || []).some((x) => tags.has(x));
    if (topicHit) score += 2;
    if (score > bestScore) { best = hub; bestScore = score; bestClear = titleHits > 0 || (topicHit && summaryHits > 0); }
  }
  return bestScore >= MIN_SCORE && bestClear ? { hub: best, score: bestScore } : { hub: null, score: bestScore };
}
const isHtml = (s) => /<\/?(p|br|a|ul|li|div|span|strong|em)\b/i.test(s);
export function buildBlock(lines, html) {
  if (!html) return lines.map((l) => `${l.label}: ${l.url}`).join('\n');
  return `<p>${lines.map((l) => `${l.label}: <a href="${l.url}">${l.url}</a>`).join('<br>\n')}</p>`;
}
export function withBlock(shownotes, lines) {
  const html = isHtml(shownotes);
  return `${String(shownotes).replace(/\s+$/, '')}${html ? '\n' : '\n\n'}${buildBlock(lines, html)}`;
}
/**
 * What an episode gets, from its CURRENT show notes. cfg: { siteUrl, homeLabel, topicUrl(hubId) or null, hubs, limit }.
 * Returns { action: 'add'|'add_long'|'skip', reason, hub, score, lines, newShownotes }.
 */
export function decide(ep, cfg) {
  const sn = String(ep.shownotes ?? '');
  const host = String(cfg.siteUrl).replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '').toLowerCase();
  const low = sn.toLowerCase();
  const hasHome = host && low.includes(host);
  const { hub, score } = pickHub({ title: ep.title, summary: ep.summary || stripTags(sn).slice(0, 600), topics: ep.topics }, cfg.hubs);
  const topicUrl = hub && cfg.topicUrl ? cfg.topicUrl(hub.id) : null;
  const hasTopic = topicUrl && low.includes(topicUrl.replace(/^https?:\/\/(www\.)?/, '').toLowerCase().replace(/[^/]+$/, ''));
  const lines = [];
  if (!hasHome) lines.push({ label: cfg.homeLabel, url: cfg.siteUrl });
  if (topicUrl && !hasTopic) lines.push({ label: `More on ${hub.label}`, url: topicUrl });
  if (!lines.length) return { action: 'skip', reason: 'already has every link', hub, score, lines, newShownotes: null };
  const newShownotes = withBlock(sn, lines);
  const action = newShownotes.length > cfg.limit ? 'add_long' : 'add';
  return { action, reason: action === 'add_long' ? `would be ${newShownotes.length} characters, over the host's ${cfg.limit}` : '', hub, score, lines, newShownotes };
}

// ---- the brand's host commands ----------------------------------------------------------------

let P, DIR;
const sh = (line, input) => {
  const r = spawnSync('sh', ['-c', line], { cwd: P.dir, encoding: 'utf8', input, maxBuffer: 1 << 28, timeout: 5 * 60000 });
  if (r.status !== 0) throw new Error(`${line.split(' ')[0]} exited ${r.status}: ${String(r.stderr || r.stdout).trim().split('\n').slice(-2).join(' | ').slice(0, 300)}`);
  return r.stdout;
};
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const cmd = (name) => projectGet(P, `search.shownotes.${name}`, '');
const fill = (tpl, vars) => Object.entries(vars).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, q(v)), String(tpl));

function config() {
  const map = (() => { try { const f = projectGet(P, 'search.topic_map', 'search/topic-map.json'); return JSON.parse(fs.readFileSync(path.isAbsolute(f) ? f : path.join(P.dir, f), 'utf8')); } catch { return { hubs: [] }; } })();
  const skip = new Set(projectGet(P, 'search.shownotes.skip_hubs', []) || []);
  const site = String(P.data.site || '').replace(/\/$/, '');
  if (!site) throw new Error('brand.yaml has no site address');
  const topicPath = projectGet(P, 'search.topic_path', null);
  return {
    siteUrl: site,
    homeLabel: String(projectGet(P, 'search.shownotes.home_label', 'More from {name}')).replace('{name}', P.data.name || P.data.brand_name),
    topicUrl: topicPath ? (id) => site + String(topicPath).replace('{hub}', id) : null,
    hubs: (map.hubs || []).filter((h) => !skip.has(h.id)).map((h) => ({ id: h.id, label: String(h.label || h.name || h.id).toLowerCase(), keywords: h.keywords || [], topics: h.episode_topics || [] })),
    limit: Number(projectGet(P, 'search.shownotes.limit_chars', 4000)),
  };
}
function listEpisodes(file) {
  const text = file ? fs.readFileSync(path.resolve(file), 'utf8') : (cmd('list_cmd') ? sh(cmd('list_cmd')) : null);
  if (text == null) throw new Error('Set search.shownotes.list_cmd in brand.yaml, or pass --episodes <file.json>');
  const list = JSON.parse(text);
  if (!Array.isArray(list)) throw new Error('the episode list is not a JSON array');
  return list;
}
function getLive(id) {
  if (!cmd('get_cmd')) throw new Error('Set search.shownotes.get_cmd in brand.yaml');
  return JSON.parse(sh(fill(cmd('get_cmd'), { id })));
}
const safeId = (id) => String(id).replace(/[^A-Za-z0-9_-]/g, '_').replace(/^[^A-Za-z0-9]/, 'e');

async function plan(argv, undo = false) {
  const cfg = config(), date = makeClock(defaultZone(P)).ymd();
  let rows;
  if (undo) {
    const latest = new Map();
    for (const r of readJsonl(path.join(DIR, 'applied.jsonl'))) latest.set(r.id, r);
    rows = [];
    for (const r of latest.values()) {
      const live = getLive(r.hostId || r.id);
      const cur = String(live.shownotes ?? '');
      if (cur === r.oldDescription) continue;
      if (cur !== r.newDescription) { log(`undo skip ${r.title}: edited since we wrote it, left alone`); continue; }
      rows.push({ id: r.id, hostId: r.hostId || r.id, extra: { hostId: r.hostId || r.id }, title: r.title, oldDescription: cur, newDescription: r.oldDescription, why: 'Put back the show notes as they were before the link was added.', summary: 'Undo' });
    }
  } else {
    const eps = listEpisodes(opt(argv, 'episodes', null)).filter((e) => !e.status || /^published$/i.test(e.status))
      .sort((a, b) => String(a.published_date || '').localeCompare(String(b.published_date || '')));
    const includeLong = argv.includes('--include-long');
    const decided = eps.map((e) => ({ e, d: decide(e, cfg) }));
    rows = decided.filter(({ d }) => d.action === 'add' || (includeLong && d.action === 'add_long')).map(({ e, d }) => ({
      id: safeId(e.id), hostId: e.id, extra: { hostId: e.id }, title: e.title, oldDescription: String(e.shownotes ?? ''), newDescription: d.newShownotes,
      why: `Adds ${d.lines.map((l) => l.url).join(' and ')}.`, summary: d.lines.map((l) => `${l.label}: ${l.url}`).join('; '),
    }));
    log(`${eps.length} published episodes: ${rows.length} to update, ${decided.filter(({ d }) => d.action === 'add_long').length} over the length limit${includeLong ? ' (included)' : ' (left out; --include-long adds them)'}, ${decided.filter(({ d }) => d.action === 'skip').length} already linked`);
  }
  if (!rows.length) { log('Nothing to change.'); return; }
  if (argv.includes('--dry-run')) { for (const r of rows.slice(0, 10)) log(`would propose ${r.title}: ${r.summary}`); return; }
  const dir = path.join(DIR, 'review', `${date}-${undo ? 'undo-' : ''}${randomBytes(3).toString('hex')}`);
  planChanges(dir, { client: P.data.brand_name || P.data.name, dateline: date, rows, format: undo ? 'Show notes undo' : 'Show notes link',
    note: undo ? 'Approve the episodes whose old show notes should come back.' : 'Approve the show notes changes to make. Nothing is sent to the podcast host until you do.',
    openUrl: () => '', openLabel: '' });
  log(`Review page ready: ${dir}/index.html`);
  log(serveHint(dir));
}

async function apply(argv) {
  if (!cmd('update_cmd')) throw new Error('Set search.shownotes.update_cmd in brand.yaml');
  const dir = opt(argv, 'review', null) || latestDir(path.join(DIR, 'review'));
  if (!dir) throw new Error('No review yet: run plan first');
  const cfg = config();
  const tmp = path.join(DIR, 'tmp-shownotes.txt');
  const res = await applyApproved({
    dir, dry: argv.includes('--dry-run'), log, limit: parseLimit(opt(argv, 'limit', 'all')),
    journal: path.join(DIR, 'applied.jsonl'), undone: path.join(DIR, 'undone.jsonl'),
    getLive: async (r) => getLive(r.hostId || r.id),
    liveText: (live) => live.shownotes ?? '',
    validate: (text) => text.length <= Math.max(cfg.limit, 100000),
    write: async (r, live, text) => {
      fs.mkdirSync(DIR, { recursive: true });
      fs.writeFileSync(tmp, text);
      sh(fill(cmd('update_cmd'), { id: r.hostId || r.id, file: tmp }));
      const after = getLive(r.hostId || r.id);
      const stored = String(after.shownotes ?? '');
      if (stored.length < text.length * 0.97) throw new Error(`stored show notes look cut (${stored.length} stored vs ${text.length} sent); stopped, undo restores it`);
      for (const k of ['status', 'title', 'published_date']) if (String(after[k] ?? '') !== String(live[k] ?? '')) throw new Error(`${k} moved after the update; stopped`);
      await sleep(PAUSE_MS);
    },
  });
  log(`${res.written.length} written, ${res.refused.length} refused`);
}

const USAGE = `usage: shownotes-links.mjs <plan|apply|undo> --client <slug> [options]
  plan [--episodes file.json] [--include-long] [--dry-run]   decide every episode's links, open a review page
  apply [--review dir] [--limit N] [--dry-run]               write only what was approved, unchanged
  undo                                                      open a review that restores the old show notes`;

export async function main(argv = process.argv.slice(2)) {
  if (wantsHelp(argv) || !argv.length) { console.log(USAGE); return; }
  const sub = argv.find((a, i) => !a.startsWith('--') && !['--client', '--episodes', '--review', '--limit'].includes(argv[i - 1]));
  P = await loadProject();
  DIR = path.join(cacheDir(P.slug), 'shownotes-links');
  if (sub === 'plan') return plan(argv);
  if (sub === 'undo') return plan(argv, true);
  if (sub === 'apply') return apply(argv);
  console.log(USAGE); process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main().catch((e) => { log(`ERROR: ${e.message}`); process.exitCode = 1; });
