#!/usr/bin/env node
/**
 * research-brief.mjs: the hand off between /research (the standalone research pass) and
 * /social-week (which reads the brief instead of researching twice).
 *
 *   research-brief.mjs where  --client <slug> [--date YYYY-MM-DD]
 *       the week folder and brief path for a date (default today): PROJECT/<paths.output>/<date>/research-brief.md
 *   research-brief.mjs status --client <slug> [--max-age-days 3]
 *       the newest brief and whether it is fresh enough to reuse. Exit 0 = reuse it, 2 = research again.
 *   research-brief.mjs boards --client <slug>
 *       markdown digest of the trend radar board, the podcast radar board and the ideas bank,
 *       ready to paste into the brief's "Boards" section (empty boards are said plainly).
 *   research-brief.mjs check <brief.md>
 *       does the brief have every section the weekly run reads? Exit 1 with the missing ones.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectGet, wantsHelp } from '../../lib/env.mjs';
import { arg, positionals, tryProject, todayYmd, daysBetween, openState, readJson } from './lib/state.mjs';

export const REQUIRED = ['Mix', 'What worked last time', 'Trends', 'Competitors', 'Caption read', 'Outliers', 'Stories', 'Newsletter', 'Clip candidates', 'Recurring and emerging patterns'];

/** which required sections a brief is missing (a heading of any level, or a "Mix:" line) */
export function missingSections(md) {
  const heads = new Set([...String(md).matchAll(/^#{1,4}\s+(.+?)\s*$/gm)].map((m) => m[1].toLowerCase().replace(/[^a-z ]/g, '').trim()));
  return REQUIRED.filter((s) => {
    const k = s.toLowerCase();
    if (k === 'mix' && /^\s*mix:/im.test(md)) return false;
    return ![...heads].some((h) => h.startsWith(k));
  });
}

export function weekFolder(project, date) {
  return path.join(project.dir, projectGet(project, 'paths.output', 'weeks'), date);
}

export function newestBrief(project) {
  const root = path.join(project.dir, projectGet(project, 'paths.output', 'weeks'));
  let dirs = [];
  try { dirs = fs.readdirSync(root).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().reverse(); } catch {}
  for (const d of dirs) {
    const f = path.join(root, d, 'research-brief.md');
    if (fs.existsSync(f)) return { date: d, file: f };
  }
  return null;
}

const fitOf = (f) => (typeof f === 'number' ? f : f?.score ?? '?');
export function boardsMarkdown({ radar = [], podradar = [], ideas = [] }) {
  const out = ['## Boards', ''];
  out.push('### Trend radar (shoot rising or peaking)');
  const live = radar.filter((t) => t.status !== 'fading');
  if (!live.length) out.push('- The board is empty or not run yet (`/radar`).');
  for (const t of live.slice(0, 8)) out.push(`- ${t.name} (${t.status || 'rising'}, ${t.lane === 'durable' ? 'evergreen' : 'this week'}, fit ${fitOf(t.fit)}): ${t.takes?.[0]?.hook || t.why || ''}`.trim());
  out.push('', '### Podcast topics');
  if (!podradar.length) out.push('- No topics on the podcast radar (`/podradar`).');
  for (const t of podradar.slice(0, 6)) out.push(`- ${t.topic || t.id}${t.status ? ` (${t.status})` : ''}`);
  out.push('', '### Long form ideas in the bank');
  if (!ideas.length) out.push('- The ideas bank is empty (`/ideas`).');
  for (const i of ideas.slice(0, 6)) out.push(`- ${i.titles?.[0]?.title || i.title || i.id}${i.script?.status ? ` (script ${i.script.status})` : ''}`);
  return `${out.join('\n')}\n`;
}

export async function main(argv = process.argv.slice(2)) {
  const [cmd, file] = positionals(argv, ['client', 'date', 'max-age-days']);
  if (!cmd || wantsHelp(argv)) {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\*?/, '').replace(/^ \* ?/gm, ''));
    return cmd ? 0 : 1;
  }
  if (cmd === 'check') {
    if (!file || !fs.existsSync(file)) { console.error('check needs a brief file'); return 1; }
    const miss = missingSections(fs.readFileSync(file, 'utf8'));
    if (!miss.length) { console.log('brief: every section is there'); return 0; }
    console.log(`brief is missing: ${miss.join(', ')}. Write "none this week" under a heading rather than leaving it out.`);
    return 1;
  }
  const project = await tryProject(argv);
  if (!project) { console.error('needs --client <slug>'); return 1; }
  const today = arg(argv, 'date') || todayYmd(project);
  if (cmd === 'where') {
    const dir = weekFolder(project, today);
    console.log(JSON.stringify({ week: dir, brief: path.join(dir, 'research-brief.md') }, null, 2));
    return 0;
  }
  if (cmd === 'status') {
    const max = Number(arg(argv, 'max-age-days', 3));
    const b = newestBrief(project);
    if (!b) { console.log(JSON.stringify({ fresh: false, why: 'no brief yet' })); return 2; }
    const age = daysBetween(b.date, today);
    const miss = missingSections(fs.readFileSync(b.file, 'utf8'));
    const fresh = age <= max && !miss.length;
    console.log(JSON.stringify({ fresh, brief: b.file, date: b.date, ageDays: age, missing: miss }, null, 2));
    return fresh ? 0 : 2;
  }
  if (cmd === 'boards') {
    const read = async (name, f, key) => { const st = await openState(name, { argv, project }); return readJson(st.file(f), {})[key] || []; };
    console.log(boardsMarkdown({
      radar: await read('radar', 'trends.json', 'trends'),
      podradar: await read('podradar', 'topics.json', 'topics'),
      ideas: await read('ideas', 'ideas.json', 'ideas'),
    }));
    return 0;
  }
  console.error(`unknown command "${cmd}"`);
  return 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().then((c) => process.exit(c || 0), (e) => { console.error(`error: ${e.message}`); process.exit(1); });
}
