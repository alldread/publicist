#!/usr/bin/env node
/**
 * tag.mjs: tag transcripts with topics, keywords, pillars and clip-ready moments. A plain node batch: for every
 * untagged item it sends the tagging brief and the stamped transcript to Claude (headless, SOCIAL_MACHINE_MODEL),
 * checks the answer with the same validator the catalog uses, sends the errors back for a fix (two rounds), and
 * writes the tag file only when it passes.
 *
 *   node tag.mjs footage  --client <slug> [--limit N] [--id x] [--parallel 2] [--dry-run]
 *   node tag.mjs podcast  --client <slug> [...]   (episodes from scripts/catalog-episodes.mjs build)
 *   node tag.mjs coaching --client <slug> [...]   (calls from scripts/catalog-coaching.mjs build)
 * Then rebuild the catalog note (footage.mjs build, or the episode / coaching catalog's build).
 * --dry-run lists what would be tagged and the rough size; nothing is sent.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cacheDir, getKey, loadProject, projectGet, wantsHelp } from '../../lib/env.mjs';
import { claudeText } from '../voice/model.mjs';
import { context, loadInventory, readyItems, toTagtxt, validateTag, mmss, toSec, itemsOf } from './footage.mjs';
import { parseCaptions } from './transcribe.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const readJson = (p, d = null) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };

/** Voice windows -> a few readable runs ("00:00 to 01:40 self"), so the tagger can place moments on their voice. */
export function speakerRuns(speaker) {
  const runs = [];
  for (const w of speaker?.windows || []) {
    const last = runs[runs.length - 1];
    if (last && last.label === w.label && w.start - last.end < 3) last.end = w.end;
    else runs.push({ start: w.start, end: w.end, label: w.label });
  }
  return runs.filter((r) => r.end - r.start >= 4).map((r) => `${mmss(r.start)} to ${mmss(r.end)} ${r.label}`);
}

export function briefFor(ctx, houseRules = []) {
  const raw = fs.readFileSync(path.join(HERE, 'rules', 'tagging-brief.md'), 'utf8');
  return raw
    .replaceAll('{{persona}}', ctx.persona)
    .replaceAll('{{take_seconds}}', String(ctx.takeSeconds))
    .replaceAll('{{pillars}}', ctx.pillars.length ? ctx.pillars.map((p) => `\`${p}\``).join(' · ') : '(the brand has no pillar list: leave pillars empty)')
    .replaceAll('{{public_names}}', ctx.publicNames.join(', ') || 'none listed')
    .replaceAll('{{house_rules}}', houseRules.length ? houseRules.map((r) => `- ${r}`).join('\n') : '');
}

export function tagPrompt(brief, item, lines, runs) {
  return `${brief}

## The item
id: ${item.id}
title: ${item.title}
source kind: ${item.kind}
item kind: ${item.item_kind} (${item.duration_s} s)

${runs?.length ? `## Voice check (who is talking when)\n${runs.join('\n')}\n\n` : ''}## Transcript
${lines.trim()}
`;
}

const parseJSON = (s) => { const m = String(s).match(/\{[\s\S]*\}/); if (!m) throw new Error('no JSON object in the answer'); return JSON.parse(m[0]); };

/**
 * Tag one item. ask(prompt) -> text. validate(tag) -> {ok, errors}. The mechanical fields (id, kind, read_to) are
 * set here, not trusted to the model. Returns {tag, ok, errors, rounds}.
 */
export async function tagItem(item, { brief, lines, runs = [], ask, validate, rounds = 2 }) {
  const stamps = lines.split('\n').map((l) => (l.match(/^(\d{1,3}:\d{2})\s/) || [])[1]).filter(Boolean);
  const fix = (t) => ({ ...t, id: item.id, kind: item.item_kind, read_to: stamps[stamps.length - 1] });
  let tag, res, round = 0;
  try { tag = fix(parseJSON(await ask(tagPrompt(brief, item, lines, runs)))); }
  catch (e) { return { tag: null, ok: false, errors: [e.message], rounds: 0 }; }
  res = validate(tag);
  while (!res.ok && round < rounds) {
    round++;
    const prompt = `${tagPrompt(brief, item, lines, runs)}\n## Your previous answer\n${JSON.stringify(tag, null, 1)}\n\n## It failed these checks\n${res.errors.map((e) => `- ${e}`).join('\n')}\n\nReturn the corrected JSON object only. Copy every stamp from the start of a transcript line.`;
    try { tag = fix(parseJSON(await ask(prompt))); } catch (e) { res = { ok: false, errors: [e.message] }; continue; }
    res = validate(tag);
  }
  return { tag, ok: res.ok, errors: res.errors || [], warns: res.warns || [], rounds: round };
}

/** A lighter check for podcast and coaching tags (their catalogs keep no stamped lines of their own). */
export function validateEpisodeTag(tag, stamps, pillars = []) {
  const errors = [];
  if (typeof tag.topic !== 'string' || !tag.topic.trim()) errors.push('topic is empty');
  if (!Array.isArray(tag.keywords) || tag.keywords.length < 3) errors.push('keywords needs at least 3');
  else if (tag.keywords.some((k) => typeof k !== 'string' || k !== k.toLowerCase())) errors.push('keywords must be lowercase');
  if (!Array.isArray(tag.pillars)) errors.push('pillars must be an array');
  else if (pillars.length) for (const p of tag.pillars) if (!pillars.includes(p)) errors.push(`pillar "${p}" is not one of: ${pillars.join(' · ')}`);
  const set = new Set(stamps);
  for (const [i, m] of (tag.moments || []).entries()) {
    for (const k of ['start', 'end']) if (!set.has(m[k])) errors.push(`moment ${i + 1} ${k} "${m[k]}" is not the stamp of any transcript line`);
    const s = toSec(m.start), e = toSec(m.end);
    if (s != null && e != null && e <= s) errors.push(`moment ${i + 1} ends before it starts`);
    if (pillars.length && !pillars.includes(m.pillar)) errors.push(`moment ${i + 1} pillar "${m.pillar}" is not one of the brand's pillars`);
  }
  return { ok: !errors.length, errors, warns: [] };
}

/** Untagged podcast episodes or coaching calls, from the catalogs' manifests in the cache (no API calls). */
export function episodeItems(project, kind) {
  const man = readJson(path.join(cacheDir(project.slug), kind, 'manifest.json'), { episodes: [] });
  const tagsDir = path.join(project.path('tags', 'catalogs/tags'), kind);
  return (man.episodes || []).map((e) => {
    const id = String(e.recording_id || e.video_id || e.id);
    const file = [e.srt, e.transcript, e.vtt].find((f) => f && fs.existsSync(f) && /\.(srt|vtt)$/i.test(f));
    return { id, title: e.title || id, kind: kind === 'coaching' ? 'qa' : 'course', file, out: path.join(tagsDir, `${id}.json`), duration_s: Math.round(e.duration_s || e.duration || 0) };
  }).filter((e) => e.file && !fs.existsSync(e.out));
}

async function main() {
  const argv = process.argv.slice(2);
  const what = argv[0];
  const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i < 0 ? d : argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true; };
  if (wantsHelp() || !['footage', 'podcast', 'coaching'].includes(what)) { console.log('usage: tag.mjs <footage|podcast|coaching> --client <slug> [--limit N] [--id x] [--parallel 2] [--dry-run]'); process.exit(wantsHelp() ? 0 : 1); }
  const project = await loadProject();
  const ctx = context(project);
  const house = [...(projectGet(project, 'voice.house_rules', []) || [])];
  const brief = briefFor(ctx, house);
  const model = getKey('SOCIAL_MACHINE_MODEL', 'opus');
  const ask = (prompt) => claudeText(prompt, { model, timeoutMs: 10 * 60000 });
  let jobs;
  if (what === 'footage') {
    const inv = loadInventory(ctx);
    const byId = new Map(itemsOf(inv).map((f) => [f.id, f]));
    jobs = readyItems(ctx, inv).map((r) => {
      const lines = fs.readFileSync(r.tagtxt, 'utf8');
      const stamps = lines.split('\n').map((l) => (l.match(/^(\d{1,3}:\d{2})\s/) || [])[1]).filter(Boolean);
      const speaker = r.speaker ? readJson(r.speaker) : null;
      return { item: r, lines, runs: speakerRuns(speaker), out: r.out, validate: (t) => validateTag(t, byId.get(r.id), stamps, { ...ctx, speaker }) };
    });
  } else {
    jobs = episodeItems(project, what).map((e) => {
      const segs = parseCaptions(fs.readFileSync(e.file, 'utf8'));
      const lines = toTagtxt(segs);
      const stamps = lines.split('\n').map((l) => (l.match(/^(\d{1,3}:\d{2})\s/) || [])[1]).filter(Boolean);
      const dur = e.duration_s || Math.round(segs.at(-1)?.end || 0);
      return { item: { ...e, duration_s: dur, item_kind: dur < ctx.takeSeconds ? 'take' : 'long' }, lines, runs: [], out: e.out, validate: (t) => validateEpisodeTag(t, stamps, ctx.pillars) };
    });
  }
  if (flag('id')) jobs = jobs.filter((j) => j.item.id === flag('id'));
  if (flag('limit')) jobs = jobs.slice(0, Number(flag('limit')));
  const words = jobs.reduce((n, j) => n + j.lines.split(/\s+/).length, 0);
  console.log(`${jobs.length} ${what} items to tag, about ${words.toLocaleString()} transcript words, with ${model}`);
  if (flag('dry-run') || !jobs.length) { for (const j of jobs.slice(0, 20)) console.log(`  ${j.item.id}  ${j.item.title}`); return; }
  let i = 0, ok = 0, bad = 0;
  const worker = async () => {
    while (i < jobs.length) {
      const j = jobs[i++];
      const r = await tagItem(j.item, { brief, lines: j.lines, runs: j.runs, ask, validate: j.validate });
      if (r.ok) { fs.mkdirSync(path.dirname(j.out), { recursive: true }); fs.writeFileSync(j.out, JSON.stringify(r.tag, null, 2) + '\n'); ok++; console.error(`PASS ${j.item.id} (${(r.tag.moments || []).length} moments${r.rounds ? `, fixed in ${r.rounds}` : ''})`); }
      else { bad++; console.error(`FAIL ${j.item.id}: ${r.errors.slice(0, 3).join('; ')}`); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(Number(flag('parallel', 2)), jobs.length) }, worker));
  console.log(`tagged ${ok}, failed ${bad}. Next: rebuild the catalog (${what === 'footage' ? 'footage.mjs build' : `scripts/catalog-${what === 'podcast' ? 'episodes' : 'coaching'}.mjs build`}).`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main().catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
