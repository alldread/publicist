import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODULE = path.dirname(HERE);
const fixture = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'garden-talk.json'), 'utf8'));
let yamlOk = true;
try { await import('yaml'); } catch { yamlOk = false; }

function timed(text) {
  const out = [];
  let t = 0.5;
  for (const w of text.split(/\s+/).filter(Boolean)) {
    out.push({ word: w, start: +t.toFixed(2), end: +(t + 0.33).toFixed(2), file: 'talk.mp4' });
    t += /[.?!]$/.test(w) ? 1.1 : 0.4;
  }
  return out;
}

test('plan.mjs turns a transcript and a saved answer into the edit, the shorts and the beats', { skip: !yamlOk && 'the yaml package is not installed (npm install)' }, () => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-plan-'));
  try {
    const dir = path.join(cache, 'example', 'long-form', 'garden-test');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify({ id: 'garden-test', client: 'example', look: 'ink', shorts: 1, files: [] }));
    const words = timed(fixture.text);
    fs.writeFileSync(path.join(dir, 'words.json'), JSON.stringify(words));
    fs.writeFileSync(path.join(dir, 'marks.json'), '{}');
    const answer = path.join(cache, 'answer.txt');
    fs.writeFileSync(answer, `Here is the plan.\n${JSON.stringify(fixture.answer)}\n`);
    const r = spawnSync(process.execPath, [path.join(MODULE, 'plan.mjs'), 'garden-test', '--client', 'example'], {
      encoding: 'utf8', env: { ...process.env, PUBLICIST_CACHE_DIR: cache, LONG_FORM_PLANNER_REPLAY: answer, PUBLICIST_CLIENT: 'example' },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /PROGRESS 1\.000 Planned a \d+ s video and 1 short/);
    const long = JSON.parse(fs.readFileSync(path.join(dir, 'edit.long.json'), 'utf8'));
    const shorts = JSON.parse(fs.readFileSync(path.join(dir, 'edit.shorts.json'), 'utf8'));
    assert.equal(long.title, fixture.answer.long.title);
    assert.ok(long.duration > 30 && long.duration < words.at(-1).end, `long ${long.duration}`);
    assert.ok(long.segments.length >= 1 && long.segments.every((g) => g.file === 'talk.mp4' && g.frames > 0));
    assert.equal(long.chapters[0].t, 0);
    assert.equal(shorts.length, 1);
    assert.ok(shorts[0].duration >= 18 && shorts[0].duration <= 32, `short ${shorts[0].duration}`);
    for (const f of ['beats.long.json', 'beats.short.1.json', 'words.long.json', 'words.short.1.json', 'plan.state.json']) assert.ok(fs.existsSync(path.join(dir, f)), f);
    const prompt = fs.readFileSync(path.join(dir, 'plan.prompt.txt'), 'utf8');
    assert.match(prompt, /Alex Sample/);
    assert.match(prompt, /garden centers/);
    assert.match(prompt, /no hyphens/i);
    const again = spawnSync(process.execPath, [path.join(MODULE, 'plan.mjs'), 'garden-test', '--client', 'example'], { encoding: 'utf8', env: { ...process.env, PUBLICIST_CACHE_DIR: cache, LONG_FORM_PLANNER_REPLAY: '/nonexistent', PUBLICIST_CLIENT: 'example' } });
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /The edit is planned/);
  } finally { fs.rmSync(cache, { recursive: true, force: true }); }
});
