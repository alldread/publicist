#!/usr/bin/env node
// slides.mjs <job> --client <slug> [--force]: place the speaker's own slides on their words (one planner call, so every
// video with a deck gets it without hand timing).
// In the job folder: slides/g-NN.jpg (the deck exported page by page, for example as a PDF then pdftoppm -r 144) and
// slides/texts.json [{slide, text}] (the words on each slide).
// Needs words.long.json (after the plan step). Writes slides.json [{gi, need, src, slide, kind}]: gi = the word the
// slide lands on, need = seconds the speaker talks over it, kind = number|list|card|line|math|compare|cta (lib/pace.mjs
// holds each kind its own time). One headless call (lib/claude.mjs), checked, one retry with the problems.
// Offline: LONG_FORM_SLIDES_REPLAY=<file> uses a saved answer.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { jobDir, readJSON, writeJSON } from './lib/job.mjs';
import { progress, note, main, projectId } from './lib/progress.mjs';
import { claude as ask } from '../research/lib/claude.mjs';

const KINDS = ['number', 'list', 'card', 'line', 'math', 'compare', 'cta'];
const claude = (prompt) => ask(prompt, { label: 'placing the slides', timeoutMs: 15 * 60000, replay: 'LONG_FORM_SLIDES_REPLAY' });

export function buildSlidesPrompt(words, texts) {
  const lines = [];
  let cur = [];
  for (const w of words) {
    cur.push(`${w.gi}:${w.word}`);
    if (cur.length >= 14 || /[.?!]$/.test(w.word)) { lines.push(`[${w.start.toFixed(1)}s] ${cur.join(' ')}`); cur = []; }
  }
  if (cur.length) lines.push(cur.join(' '));
  return `The speaker recorded a YouTube video talking to camera. A slide deck was made for it; each slide goes full screen at the moment the speaker says what it shows. Place the slides on the transcript.

For each slide, give:
- slide: its number
- gi: the word number where it should appear, the word where the speaker starts saying what the slide shows (for a number, the word just before it is said, so the number lands with the voice)
- need: how many seconds the speaker talks about what is on it, 2 to 11
- kind: number (one big figure), list (rows they walk through), card (a statement or credential), line (one sentence), math (a calculation), compare (two things side by side), cta (a call to action, a link, next video)

Rules: nothing in the first 2.5 seconds (the intro: the zoom out on the dark stage; the title slide is usually skipped, the hook is typed behind the speaker and hides under a slide). Slides go in the order they are talked about, not always the deck's order. Leave out a slide never talked about (the title slide often; say why in "skipped"). A slide may be used twice if the speaker comes back to it. No two slides within 4 seconds of each other.

Answer with JSON only: {"slides": [{"slide", "gi", "need", "kind"}], "skipped": [{"slide", "why"}]}

The slides (number: the words on it):
${texts.map((t) => `${t.slide}: ${t.text}`).join('\n')}

Transcript (word number:word, the time is where the line starts):
${lines.join('\n')}`;
}

export function checkSlides(ans, words, nSlides) {
  const errors = [];
  const tOf = new Map(words.map((w) => [w.gi, w.start]));
  const out = [];
  for (const s of (ans && ans.slides) || []) {
    if (!Number.isInteger(s.slide) || s.slide < 1 || s.slide > nSlides) { errors.push(`slide ${s.slide} is not in the deck`); continue; }
    if (!tOf.has(s.gi)) { errors.push(`slide ${s.slide}: word ${s.gi} is not in the transcript`); continue; }
    if (!KINDS.includes(s.kind)) { errors.push(`slide ${s.slide}: kind must be one of ${KINDS.join(', ')}`); continue; }
    if (tOf.get(s.gi) < 2.5) { errors.push(`slide ${s.slide} is in the first 2.5 s, which belong to the intro`); continue; }
    out.push({ ...s, need: Math.max(2, Math.min(11, Number(s.need) || 5)), t: tOf.get(s.gi) });
  }
  out.sort((a, b) => a.t - b.t);
  for (let i = 1; i < out.length; i++) if (out[i].t - out[i - 1].t < 4) errors.push(`slides ${out[i - 1].slide} and ${out[i].slide} are only ${(out[i].t - out[i - 1].t).toFixed(1)} s apart`);
  return { slides: out, errors };
}

// run as a step only (the tests import the two functions above)
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main(async () => {
  const id = await projectId();
  const dir = jobDir(id);
  const file = path.join(dir, 'slides.json');
  if (fs.existsSync(file) && !process.argv.includes('--force')) { progress(1, 'The slides are already placed (slides.json; --force places them again)'); return; }
  const texts = readJSON(path.join(dir, 'slides', 'texts.json'));
  const words = readJSON(path.join(dir, 'words.long.json'));
  const prompt = buildSlidesPrompt(words, texts);
  let res = null, raw = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    progress(attempt === 1 ? 0.1 : 0.6, attempt === 1 ? 'Placing the slides on the words' : 'Fixing the slide timing');
    raw = await claude(attempt === 1 ? prompt : `${prompt}\n\n# Your last answer had these problems; fix them and answer with the whole JSON again\n${res.errors.map((e) => `- ${e}`).join('\n')}\n\nYour last answer:\n${raw}`);
    fs.writeFileSync(path.join(dir, `slides.raw.${attempt}.txt`), raw);
    try { res = checkSlides(JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)), words, texts.length); } catch (e) { res = { slides: [], errors: [`not valid JSON (${e.message.slice(0, 60)})`] }; }
    note(`slides attempt ${attempt}: ${res.slides.length} placed, ${res.errors.length} problems${res.errors.length ? `: ${res.errors.slice(0, 3).join('; ')}` : ''}`);
    if (!res.errors.length) break;
  }
  if (!res.slides.length) throw new Error(`no slide could be placed: ${res.errors[0] || 'unknown'}`);
  const src = (n) => path.join(dir, 'slides', `g-${String(n).padStart(2, '0')}.jpg`);
  writeJSON(file, res.slides.map(({ slide, gi, need, kind }) => ({ gi, need, src: src(slide), slide, kind })));
  progress(1, `${res.slides.length} of ${texts.length} slides placed`);
});
