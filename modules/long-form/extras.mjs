#!/usr/bin/env node
// extras.mjs <job> --client <slug> [--no-thumbs]: everything around the videos (step 5). Safe to run again at any time.
//   1. title, description and chapters: the planner's text (checked for the brand's house rules), chapters the way
//      YouTube wants them (0:00 first, three or more, ten seconds apart)                                -> meta.json
//   2. the six thumbnails from the speaker's real cutout (the thumbnails module: modules/thumbnails/thumbs.mjs), three
//      scene looks and three research looks, with the launch hour title and thumbnail pair             -> thumbs/
// Nothing is posted or uploaded: the publish module takes meta.json and the files from here.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { jobDir, readJSON, writeJSON, MODULES } from './lib/job.mjs';
import { progress, phase, note, main, projectId } from './lib/progress.mjs';
import { chapterLines } from './lib/extras-rules.mjs';
import { clientSlug } from '../../lib/env.mjs';

const id = await projectId();

await main(async () => {
  const dir = jobDir(id);
  const long = readJSON(path.join(dir, 'edit.long.json'));
  const shorts = readJSON(path.join(dir, 'edit.shorts.json'), []);

  // ---- 1. title, description, chapters ----
  phase(0, 0.05);
  const chapters = chapterLines(long.chapters, long.duration);
  const description = [long.description, chapters.length >= 3 ? `\n${chapters.join('\n')}` : ''].join('\n').trim();
  writeJSON(path.join(dir, 'meta.json'), {
    title: long.title, description, chapters: long.chapters, chapterText: chapters.join('\n'),
    shorts: shorts.map((s) => ({ n: s.n, title: String(s.hook || '').replace(/\*/g, ''), hook: s.hook })),
  });
  progress(1, 'Title, description and chapters are written');
  if (process.argv.includes('--no-thumbs')) return;

  // ---- 2. thumbnails ----
  phase(0.05, 1);
  const thumbs = path.join(MODULES, 'thumbnails', 'thumbs.mjs');
  if (!fs.existsSync(thumbs)) { note('the thumbnails module is not installed; skipped'); return; }
  const r = spawnSync(process.execPath, [thumbs, id, '--client', clientSlug() || ''], { stdio: ['ignore', 'inherit', 'inherit'], timeout: 2 * 3600_000, env: process.env });
  if (r.status !== 0) throw new Error('the thumbnails did not finish (run modules/thumbnails/thumbs.mjs on this job to see why)');
  progress(1, 'The thumbnails are ready');
});
