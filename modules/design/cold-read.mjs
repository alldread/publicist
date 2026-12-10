#!/usr/bin/env node
/**
 * cold-read.mjs: a stranger reads the words before anything ships.
 *
 *   node cold-read.mjs <batchDir> prompt               writes <batchDir>/cold-read-prompt.md
 *   node cold-read.mjs <batchDir> judge <answers.json> judges a reader's answers into <batchDir>/cold-read.json
 *   node cold-read.mjs <batchDir> run                  both, with a fresh headless Claude as the reader
 *
 * The reader sees ONLY the words printed on the creatives (no caption, no aha, no brief) and says
 * what each piece means and which words carry it. A piece passes when the reader's aha lands on the
 * payoff and nothing confused them. cold-read.json carries a hash of the words, so any edit after
 * the read makes lint.mjs ask for a new one. Use a reader that has never seen the batch: in a
 * session, a fresh subagent given only the prompt file; at night, `run` (claude -p, a new process).
 * At most three rounds: if a piece still fails after three rewrites, drop it.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { getKey, wantsHelp } from '../../lib/env.mjs';
import { coldReadPrompt, judgeColdRead } from './words.mjs';
import { loadBatch } from './build.mjs';

/** Pull the first JSON list out of a reader's reply (it may wrap it in a code fence). */
export function parseAnswers(text) {
  const s = String(text);
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : s.slice(s.indexOf('['), s.lastIndexOf(']') + 1);
  const j = JSON.parse(body);
  if (!Array.isArray(j)) throw new Error('the reader did not answer with a JSON list');
  return j;
}

function writeVerdict(dir, pieces, answers) {
  const v = judgeColdRead(pieces, answers);
  writeFileSync(join(dir, 'cold-read.json'), JSON.stringify(v, null, 2) + '\n');
  for (const p of v.pieces) console.log(`${p.pass ? 'pass' : 'FAIL'}  ${p.id}${p.flags && p.flags.length ? `: ${p.flags.join('; ')}` : ''}`);
  return v;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dir, cmd, file] = process.argv.slice(2);
  if (wantsHelp() || !dir || !['prompt', 'judge', 'run'].includes(cmd)) {
    console.log('usage: node cold-read.mjs <batchDir> prompt | judge <answers.json> | run');
    process.exit(dir ? 1 : 0);
  }
  const pieces = loadBatch(dir);
  const prompt = coldReadPrompt(pieces);
  if (cmd === 'prompt') {
    writeFileSync(join(dir, 'cold-read-prompt.md'), prompt + '\n');
    console.log(`${join(dir, 'cold-read-prompt.md')}\nHand this file, and nothing else, to a reader who has never seen the batch. Save the JSON reply, then: node cold-read.mjs ${dir} judge <reply.json>`);
  } else if (cmd === 'judge') {
    if (!file) { console.error('judge needs the reader\'s answers file'); process.exit(1); }
    const v = writeVerdict(dir, pieces, parseAnswers(readFileSync(file, 'utf8')));
    process.exit(v.pieces.every((p) => p.pass) ? 0 : 1);
  } else {
    const model = getKey('SOCIAL_MACHINE_MODEL', 'opus');
    const r = spawnSync('claude', ['-p', '--model', model], { input: prompt, encoding: 'utf8', maxBuffer: 8 << 20 });
    if (r.status !== 0) { console.error(`the headless reader failed: ${(r.stderr || '').slice(0, 300)}`); process.exit(1); }
    writeFileSync(join(dir, 'cold-read-answers.json'), r.stdout);
    const v = writeVerdict(dir, pieces, parseAnswers(r.stdout));
    process.exit(v.pieces.every((p) => p.pass) ? 0 : 1);
  }
}
