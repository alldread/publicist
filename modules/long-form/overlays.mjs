#!/usr/bin/env node
// overlays.mjs <job> --client <slug> [--force]: a first draft of the long video's second layer (overlays.json): the
// typed hook, definitions, key lines, a phone, section maps. One headless planner call (lib/claude.mjs) with
// lib/overlay-rules.mjs's prompt, code checks every item, one retry with the problems. Writes overlays.json only when
// the job has none (hand edits win) or with --force (then hand placed circles are kept).
// The render step reads overlays.json; a change only to the hook re-renders the opening alone (splice-head.mjs).
// Offline: LONG_FORM_OVERLAYS_REPLAY=<file> uses a saved answer.
import fs from 'node:fs';
import path from 'node:path';
import { jobDir, readJob, readJSON, writeJSON } from './lib/job.mjs';
import { progress, note, main, projectId } from './lib/progress.mjs';
import { buildOverlayPrompt, checkOverlays } from './lib/overlay-rules.mjs';
import { claude as ask } from '../research/lib/claude.mjs';
import { loadSettings } from './lib/settings.mjs';

const id = await projectId();
const force = process.argv.includes('--force');
const claude = (prompt) => ask(prompt, { label: 'the graphics draft', timeoutMs: 15 * 60000, replay: 'LONG_FORM_OVERLAYS_REPLAY' });
const parse = (raw) => JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));

await main(async () => {
  const dir = jobDir(id);
  const file = path.join(dir, 'overlays.json');
  const old = readJSON(file, null);
  if (old && !force) { progress(1, 'The graphics are already placed (overlays.json; --force drafts them again)'); return; }
  const proj = readJob(id);
  const settings = await loadSettings();
  const words = readJSON(path.join(dir, 'words.long.json'));
  // the slides, with the words on each (slides/texts.json) so the draft never repeats one; a dropped slide leaves its room free
  const texts = new Map(readJSON(path.join(dir, 'slides', 'texts.json'), []).map((t) => [t.slide, t.text]));
  const slides = readJSON(path.join(dir, 'slides.json'), []).filter((s) => !(old?.dropSlides || []).includes(s.gi)).map((s) => ({ ...s, text: texts.get(s.slide) || '' }));
  const prompt = buildOverlayPrompt({ words, slides, title: proj.title, settings });
  let res = null, raw = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    progress(attempt === 1 ? 0.1 : 0.6, attempt === 1 ? 'Reading the talk for the graphics' : 'Fixing the graphics');
    raw = await claude(attempt === 1 ? prompt : `${prompt}\n\n# Your last answer had these problems; fix them and answer with the whole JSON again\n${res.errors.map((e) => `- ${e}`).join('\n')}\n\nYour last answer:\n${raw}`);
    fs.writeFileSync(path.join(dir, `overlays.raw.${attempt}.txt`), raw);
    try { res = checkOverlays(parse(raw), { words, slides, settings }); } catch (e) { res = { items: [], errors: [`not valid JSON (${e.message.slice(0, 60)})`] }; }
    note(`overlays attempt ${attempt}: ${res.items.length} kept, ${res.errors.length} problems${res.errors.length ? `: ${res.errors.slice(0, 3).join('; ')}` : ''}`);
    if (!res.errors.length) break;
  }
  if (!res.items.some((o) => o.kind === 'hook')) throw new Error(`the graphics draft has no hook: ${res.errors[0] || 'unknown'}`);
  const circles = (old?.items || []).filter((o) => o.kind === 'circle');
  writeJSON(file, { items: [...res.items, ...circles], dropSlides: old?.dropSlides || [], dropCards: old?.dropCards || [] });
  const n = (k) => res.items.filter((o) => o.kind === k).length;
  progress(1, `Graphics placed: the hook, ${n('define')} definitions, ${n('line')} key lines, ${n('phone')} phone, ${n('map')} section maps`);
});
