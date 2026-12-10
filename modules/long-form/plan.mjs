#!/usr/bin/env node
// plan.mjs <job> --client <slug>: plan the edit (step 2 of the long form run).
// One headless Claude call (lib/claude.mjs: claude -p with the model always named, PUBLICIST_MODEL, default opus)
// reads the numbered transcript and the house rules built from brand.yaml and answers in JSON: what to keep for the
// YouTube video, N shorts with hook, scorecard and kit cards. Code checks every number (lib/plan-rules), does the tight
// cut (lib/segments) and the beats (lib/beats), validates the beats with the studio's own validatePlan when the studio
// module is installed, and asks once more with the list of problems when something is off. Writes:
//   edit.long.json    {segments:[{file, src0, src1}], chapters:[{t, title}], title, description, duration, keep}
//   edit.shorts.json  [{n, hook, beat, landing, src:[{file, src0, src1}], score:{c, u, e, conf}, duration}]
//   beats.long.json, beats.short.<n>.json   stage beat plans (look, stage, duration, words, beats, sounds)
//   words.long.json, words.short.<n>.json   the kept words in clip time (captions, titles)
// A redo: job.json `note` (whole job) or `notes` {long|short1|short2..: "the change"} go into the call; the videos a
// note does not name are kept exactly as they were.
// Offline: LONG_FORM_PLANNER_REPLAY=<file> uses a saved answer instead of calling the model.
// LONG_FORM_RECUT=1 rebuilds every file from the saved answer (the cut rules changed, the choices did not).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { jobDir, readJob, readJSON, writeJSON, CUTOUT_LOOKS } from './lib/job.mjs';
import { progress, note, main, projectId } from './lib/progress.mjs';
import { kitIcons, buildPrompt, parseAnswer, checkPlan, applySpell } from './lib/plan-rules.mjs';
import { LOOK_STAGE } from './lib/beats.mjs';
import { settleBeats } from './lib/beats-check.mjs';
import { claude } from '../research/lib/claude.mjs';
import { loadSettings } from './lib/settings.mjs';

const id = await projectId();

const beatFile = (look, duration, words, beats, hook, long = false) => ({
  ...(long ? { format: 'long' } : {}), look, stage: long ? null : LOOK_STAGE[look] || null, fps: 30, duration, hook: { text: hook || '' },
  words: words.map(({ word, start, end, br }) => ({ word, start, end, ...(br ? { br: true } : {}) })),
  beats: beats.map(({ card, ...b }) => b), sounds: [],
});

await main(async () => {
  const proj = readJob(id);
  proj.settings = await loadSettings();
  const dir = jobDir(id);
  const words = readJSON(path.join(dir, 'words.json'));
  const marks = readJSON(path.join(dir, 'marks.json'), {});
  if (!words.length) throw new Error('no speech was heard in the footage, so there is nothing to plan');
  const icons = kitIcons();
  const notes = { ...(proj.notes || {}) };
  if (proj.note) notes.all = proj.note;
  const hash = crypto.createHash('sha1').update(JSON.stringify([words, marks, proj.look, proj.shorts, proj.note, notes, proj.settings, 3])).digest('hex').slice(0, 16);
  const stateFile = path.join(dir, 'plan.state.json');
  const outFiles = ['edit.long.json', 'edit.shorts.json', 'beats.long.json', ...Array.from({ length: proj.shorts }, (_, i) => `beats.short.${i + 1}.json`)];
  // SLICE_RECUT=1: the cut rules changed, the choices did not; rebuild every file from the saved answer, no planner call
  const recut = process.env.LONG_FORM_RECUT === '1' && fs.existsSync(path.join(dir, 'plan.answer.json'));
  if (!recut && readJSON(stateFile, {}).hash === hash && outFiles.every((f) => fs.existsSync(path.join(dir, f)))) { progress(1, 'The edit is planned'); return; }

  const prevAnswer = readJSON(path.join(dir, 'plan.answer.json'), null);
  const isRedo = Boolean(prevAnswer && Object.keys(notes).length);
  progress(0.05, isRedo ? 'Planning the changes you asked for' : 'Planning the edit');
  const prompt = buildPrompt({ project: proj, words, marks, icons, prevPlan: isRedo ? prevAnswer : null, notes: isRedo ? notes : null });
  fs.writeFileSync(path.join(dir, 'plan.prompt.txt'), prompt);

  let ans, chk;
  if (recut) { ans = readJSON(path.join(dir, 'plan.answer.json')); chk = checkPlan(ans, { words, marks, project: proj, icons }); note('recut from the saved plan'); }
  for (let attempt = 1; attempt <= (recut ? 0 : 2); attempt++) {
    const ask = attempt === 1 ? prompt : `${prompt}\n\n# Your last answer had these problems; fix every one and answer again with the whole JSON\n${chk.errors.concat(chk.soft).map((e) => `- ${e}`).join('\n')}\n\nYour last answer was:\n${JSON.stringify(ans)}`;
    progress(attempt === 1 ? 0.1 : 0.55, attempt === 1 ? 'Reading the whole talk and choosing the best parts' : 'Fixing the plan');
    const raw = await claude(ask, { label: 'the planner', replay: 'LONG_FORM_PLANNER_REPLAY' });
    fs.writeFileSync(path.join(dir, `plan.raw.${attempt}.txt`), raw);
    try { ans = parseAnswer(raw); } catch (e) { ans = null; chk = { errors: [`the answer was not valid JSON (${e.message.slice(0, 80)})`], soft: [] }; continue; }
    // a Redo: anything the notes do not name stays exactly as it was
    if (isRedo && !notes.all) {
      if (!notes.long) ans.long = prevAnswer.long;
      ans.shorts = (ans.shorts || []).map((s, i) => (notes[`short${i + 1}`] || !prevAnswer.shorts?.[i] ? s : prevAnswer.shorts[i]));
    }
    chk = checkPlan(ans, { words, marks, project: proj, icons });
    note(`plan attempt ${attempt}: ${chk.errors.length} problems, ${chk.soft.length} wishes${chk.errors.length ? `: ${chk.errors.slice(0, 3).join('; ')}` : ''}`);
    if (!chk.errors.length && (!chk.soft.length || attempt === 2)) break;
  }
  if (!ans || chk.errors.length) throw new Error(`the plan did not pass its checks: ${chk.errors[0]}`);
  writeJSON(path.join(dir, 'plan.answer.json'), ans);
  progress(0.8, 'Timing the cards to the words');

  // ---- write the plan files ----
  const { long, shorts, spell } = chk;
  long.cut.words = applySpell(long.cut.words, spell);
  for (const s of shorts) s.cut.words = applySpell(s.cut.words, spell);
  const lb = settleBeats({ cards: long.cards, words: long.cut.words, duration: long.cut.duration, look: proj.look, long: true });
  if (lb.dropped.length) note(`long: dropped ${lb.dropped.length} card(s) the rules refused`);
  if (lb.errs.length) throw new Error(`long video beats: ${lb.errs[0]}`);
  writeJSON(path.join(dir, 'words.long.json'), long.cut.words);
  writeJSON(path.join(dir, 'edit.long.json'), {
    segments: long.cut.segments.map(({ file, src0, src1, frames, out0, out1 }) => ({ file, src0, src1, frames, out0, out1 })),
    chapters: long.chapters.map(({ t, title }) => ({ t, title })), title: long.title, description: long.description,
    duration: long.cut.duration, keep: long.windows, cards: long.cards,
  });
  writeJSON(path.join(dir, 'beats.long.json'), beatFile(proj.look, long.cut.duration, long.cut.words, lb.beats, long.title, true));
  const shortRows = [];
  shorts.forEach((s, i) => {
    const n = i + 1;
    const sb = settleBeats({ cards: s.cards, words: s.cut.words, duration: s.cut.duration, look: proj.look, openTitle: CUTOUT_LOOKS.has(proj.look) });
    if (sb.dropped.length) note(`short ${n}: dropped ${sb.dropped.length} card(s) the rules refused`);
    if (sb.errs.length) throw new Error(`short ${n} beats: ${sb.errs[0]}`);
    writeJSON(path.join(dir, `words.short.${n}.json`), s.cut.words);
    writeJSON(path.join(dir, `beats.short.${n}.json`), beatFile(proj.look, s.cut.duration, s.cut.words, sb.beats, s.hook));
    shortRows.push({ n, hook: s.hook, beat: s.beat, landing: s.landing, src: s.cut.segments.map(({ file, src0, src1, frames, out0, out1 }) => ({ file, src0, src1, frames, out0, out1 })), keep: s.windows, score: s.score, duration: s.cut.duration, cards: s.cards });
  });
  // stale short files from an earlier plan with more shorts
  for (const f of fs.readdirSync(dir)) { const m = f.match(/^(beats|words)\.short\.(\d+)\.json$/); if (m && Number(m[2]) > proj.shorts) fs.rmSync(path.join(dir, f)); }
  writeJSON(path.join(dir, 'edit.shorts.json'), shortRows);
  writeJSON(stateFile, { hash, at: new Date().toISOString(), warnings: chk.soft, redo: isRedo });
  const lm = Math.floor(long.cut.duration / 60), ls = Math.round(long.cut.duration % 60);
  progress(1, `Planned a ${lm ? `${lm} min ` : ''}${ls} s video and ${shortRows.length} short${shortRows.length === 1 ? '' : 's'} (${shortRows.map((s) => `${Math.round(s.duration)} s`).join(', ')})`);
});
