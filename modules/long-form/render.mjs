#!/usr/bin/env node
// render.mjs <job> --client <slug> [--only long,short2] [--plan-only]: render every video with the studio (step 4).
//   1. master each base's voice to -16 LUFS (high pass, RNNoise when its model file is there, de esser, 2:1 compressor,
//      two pass loudnorm) BEFORE the effects, so the card sounds sit on a finished voice
//   2. write the studio plans: the YouTube video in the `Long` format (no captions, punch ins on their own), each short
//      in the `Reel` format (the stage look with its preset, or fullframe, or bars), media named by absolute paths
//   3. render with the studio's render command (lib/studio.mjs), long first
//   4. previews (720p long, 540x960 shorts), a frame sheet and the loudness of each final -> outputs.json
// Resumes: a final whose plan has not changed is not rendered again.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { planFraming, paceReport } from './lib/pace.mjs';
import { jobDir, outDir, readJob, readJSON, writeJSON, SCRIPTS, CUTOUT_LOOKS } from './lib/job.mjs';
import { progress, phase, note, main, projectId } from './lib/progress.mjs';
import { media, mkdirs, exists, rmPaths } from './lib/media.mjs';
import { settleBeats } from './lib/beats-check.mjs';
import { LOOK_STAGE } from './lib/beats.mjs';
import { overlaysFor } from './lib/overlays.mjs';
import { shakyShifts } from './lib/mask-check.mjs';
import { loadSettings } from './lib/settings.mjs';
import { studioRender, studioProblem } from './lib/studio.mjs';
import { pythonBin, tool } from '../../lib/env.mjs';

const id = await projectId();
const sha = (x) => crypto.createHash('sha1').update(typeof x === 'string' ? x : JSON.stringify(x)).digest('hex').slice(0, 10);
const plainHook = (h) => String(h || '').replace(/\*/g, '').trim();

await main(async () => {
  const proj = readJob(id);
  const settings = await loadSettings();
  const dir = jobDir(id), O = outDir(id);
  const bases = readJSON(path.join(dir, 'bases.json'));
  const cut = readJSON(path.join(dir, 'cutout.json'), { cutout: false });
  const long = readJSON(path.join(dir, 'edit.long.json'));
  const shorts = readJSON(path.join(dir, 'edit.shorts.json'));
  const needCut = CUTOUT_LOOKS.has(proj.look);
  if (studioProblem() && !process.argv.includes('--plan-only')) throw new Error(studioProblem());
  mkdirs(O, path.join(O, 'preview'));

  // --only long,short2: render just those (a Redo of one video); the default is every video
  const oi = process.argv.indexOf('--only');
  const only = oi > 0 ? new Set(String(process.argv[oi + 1] || '').split(',')) : null;
  const vids = [{ name: 'long', kind: 'long', n: 0, edit: long }, ...shorts.map((s) => ({ name: `short${s.n}`, kind: 'short', n: s.n, edit: s }))].filter((v) => !only || only.has(v.name));
  for (const v of vids) {
    if (!bases[v.name]) throw new Error(`no base for ${v.name}; run the cutout step first`);
    if (needCut && !cut.mattes?.[v.name]) throw new Error(`no cutout of the speaker for ${v.name}; run the cutout step first`);
  }

  // ---- 1. the voice master, before any effect ----
  phase(0, 0.1);
  for (const [i, v] of vids.entries()) {
    const b = bases[v.name];
    b.master = b.file.replace(/\.mp4$/, '.m.mp4');
    if (exists(b.master)) continue;
    progress(i / vids.length, 'Evening out the voice');
    const r = JSON.parse((await media(['master', b.file, b.master, '-16'])).trim().split('\n').pop());
    note(`master ${v.name}: ${r.input_i} -> ${r.output_i} LUFS (${r.denoise || 'denoised'})`);
  }
  progress(1, 'The voice is even');

  // ---- 2. the plans ----
  const plans = [];
  for (const v of vids) {
    const b = bases[v.name];
    const rawWords = readJSON(path.join(dir, v.kind === 'long' ? 'words.long.json' : `words.short.${v.n}.json`));   // with gi: the cards point at transcript indexes
    // the trial plans carry bare words: the studio sets its own stop on a title, so whisper's "tomorrow." would read "tomorrow.."
    const words = rawWords.map(({ word, start, end, br }) => ({ word: String(word).replace(/[.,!?;:]+$/, '') || word, start, end, ...(br ? { br: true } : {}) }));
    const duration = b.duration;
    const slug = `lf-${id}-${v.name}`.replace(/[^a-z0-9_-]+/gi, '-');
    let plan;
    if (v.kind === 'long') {
      // the beats again, now that the real face box is known (the studio refuses a card over the face)
      const face = b.face || null;
      // the speaker's own slides: slides.json in the job folder, [{gi, src, need}] (gi = the transcript word
      // the slide lands on). They replace the planner's full screen titles; its side cards stay where no slide is near.
      let cards = long.cards || [];
      const slidesFile = path.join(dir, 'slides.json');
      // the second layer: overlays.json in the job folder, {items, dropSlides, dropCards}; see overlaysFor
      const ovFile = path.join(dir, 'overlays.json');
      // brand.yaml long_form.overlays 'auto' (the default) drafts one before the first render
      if (settings.overlays === 'auto' && !fs.existsSync(ovFile)) {
        progress(0.02, 'Placing the graphics');
        const r = spawnSync(process.execPath, [path.join(import.meta.dirname, 'overlays.mjs'), id, '--client', proj.client || process.env.SOCIAL_MACHINE_CLIENT || ''], { encoding: 'utf8', timeout: 35 * 60000, env: process.env });
        note(r.status === 0 ? 'overlays drafted' : `overlays draft failed, rendering without: ${(r.stderr || '').trim().split('\n').pop()}`);
      }
      const ov = fs.existsSync(ovFile) ? readJSON(ovFile) : null;
      if (ov) cards = cards.filter((c) => !(ov.dropCards || []).includes(c.at ?? c.from));
      const dropKinds = settings.dropCardKinds || [];   // the planner's card kinds to leave out (default: the typed search bar)
      if (dropKinds.length) cards = cards.filter((c) => !dropKinds.includes(c.kind));
      // a planner card that lands while one of the second layer's graphics is up goes (one real video: an icon card "Funded
      // rival" under the definition of the same words); the graphic does its job better, and two at once crowd the speaker
      if (ov) {
        const tOf = new Map(rawWords.map((w) => [w.gi, w.start]));
        const spans = (ov.items || []).filter((o) => o.kind !== 'hook' && o.kind !== 'circle' && tOf.has(o.at))
          .map((o) => { const a = tOf.get(o.at); return [a - 2, (o.until != null && tOf.has(o.until) ? tOf.get(o.until) : a + (o.hold || 3.5)) + 2]; });
        const before = cards.length;
        cards = cards.filter((c) => { const t = tOf.get(c.at ?? c.from); return t == null || !spans.some(([a, b]) => t >= a && t <= b); });
        if (cards.length < before) note(`long: ${before - cards.length} planner card(s) left out under the graphics`);
      }
      if (fs.existsSync(slidesFile)) {
        const slides = readJSON(slidesFile).filter((x) => !(ov?.dropSlides || []).includes(x.gi));
        const near = (gi) => slides.some((x) => Math.abs(x.gi - gi) < 25);
        cards = [...slides.map((x) => ({ kind: 'slide', at: x.gi, src: x.src, need: x.need, form: x.kind, words: x.words })),
          ...cards.filter((c) => c.kind !== 'title' && !near(c.at ?? c.from ?? 0))];
        note(`long: ${slides.length} of the speaker's slides, ${cards.length - slides.length} side cards kept`);
      }
      let sb = settleBeats({ cards, words: rawWords, duration, look: proj.look, long: true, face });
      if (sb.errs.length) throw new Error(`the YouTube video's cards: ${sb.errs[0]}`);
      // a side card slides the speaker off the room plate; where a hand moves fast there the mask shows as a ghost hand.
      // lib/mask-check.mjs scans those beats; over the limits, the card goes
      if (needCut && cut.mattes?.long?.file) {
        const bad = await shakyShifts(cut.mattes.long.file, sb.beats);
        if (bad.length) {
          const tOf = new Map(rawWords.map((w) => [w.gi, w.start]));
          const hit = (c) => { const t = tOf.get(c.at ?? c.from); return c.kind !== 'slide' && t != null && bad.some((b) => t >= b.t0 - 1.5 && t < b.t1); };
          const n = cards.filter(hit).length;
          cards = cards.filter((c) => !hit(c));
          note(`long: ${n} side card(s) left out where a hand moves fast (the mask would show off the room): ${bad.map((b) => `${b.t0.toFixed(0)} s`).join(', ')}`);
          sb = settleBeats({ cards, words: rawWords, duration, look: proj.look, long: true, face });
          if (sb.errs.length) throw new Error(`the YouTube video's cards: ${sb.errs[0]}`);
        }
      }
      if ((long.cards || []).length && !sb.beats.some((b) => b.items.length)) note('long: every card was dropped; the video has punch ins only');
      if (sb.dropped.length) note(`long: ${sb.dropped.length} card(s) dropped at render (face box)`);
      // the camera and the pace: the YouTube formula (lib/pace.mjs), one webcam cut like two, checked against the top performers
      const introOn = needCut && (fs.existsSync(path.join(dir, 'intro.json')) || Boolean(settings.intro));
      const framing = planFraming({ words: rawWords, beats: sb.beats, duration, introEnd: introOn ? 2.4 : 0.5 });
      const pace = paceReport({ beats: sb.beats, punches: framing.punches, words: rawWords, duration, intro: introOn });
      writeJSON(path.join(dir, 'pace.long.json'), pace);
      note(`long pace: ${pace.eventsPerMin} changes a minute (hook ${pace.hookEventsPerMin}), face alone ${Math.round(pace.faceOnly * 100)}%, longest still ${pace.longestStill} s${pace.misses.length ? `; off the formula: ${pace.misses.join('; ')}` : '; on the formula'}`);
      plan = {
        format: 'long', slug, look: proj.look, base: b.master, ...(needCut ? { matte: cut.mattes.long.file } : {}), duration, fps: 30, words,
        stage: { ...(needCut ? { plate: cut.plates.long.file } : {}), ...(face ? { faceX: face.x, faceY: face.y, ...(face.box ? { face: face.box } : {}) } : {}) },
        beats: sb.beats.map(({ card, ...x }) => x), sounds: [], punches: framing.punches,
        ...(ov ? { overlays: overlaysFor(ov.items || [], rawWords, duration) } : {}),
        // the zoom out intro on a dark stage: on when brand.yaml long_form.intro is true or the job folder has intro.json
        ...(introOn ? { intro: readJSON(path.join(dir, 'intro.json'), typeof settings.intro === 'object' ? settings.intro : {}) } : {}),
      };
    } else {
      const hook = v.edit.hook;
      const common = { slug, base: b.master, duration, fps: 30, words };
      if (needCut) {
        const beats = readJSON(path.join(dir, `beats.short.${v.n}.json`)).beats;
        const st = LOOK_STAGE[proj.look];
        plan = { ...common, look: 'stage', matte: cut.mattes[v.name].file, hook: { text: '' },
          stage: { ...(st.preset ? { preset: st.preset } : { style: st.style }), plate: cut.plates[v.name].file, srcW: b.srcW || 1620, ...(b.face ? { faceX: b.face.x, faceY: b.face.y } : {}) },
          beats, sounds: [] };
      } else if (proj.look === 'letterbox') plan = { ...common, look: 'bars', video: { w: b.w, h: b.h }, hook: { text: hook } };
      else plan = { ...common, look: 'fullframe', hook: { text: hook } };
    }
    const file = path.join(dir, `plan.${v.name}.json`);
    writeJSON(file, plan);
    plans.push({ ...v, file, plan, hash: sha(plan) });
  }

  // --plan-only: write the plans and stop (a change near the start then goes through splice-head.mjs, not a full render)
  if (process.argv.includes('--plan-only')) { progress(1, `Wrote ${plans.length} plan${plans.length === 1 ? '' : 's'}, nothing rendered`); return; }

  // ---- 3. render, long first ----
  phase(0.1, 0.9);
  const outputsFile = path.join(dir, 'outputs.json');
  const prev = readJSON(outputsFile, []);
  const outputs = [];
  for (const [i, v] of plans.entries()) {
    const label = v.kind === 'long' ? 'the YouTube video' : `short ${v.n}`;
    const final = path.join(O, `${v.name}.mp4`);
    const mini = path.join(O, 'preview', `${v.name}.mp4`), sheet = path.join(O, 'preview', `${v.name}.sheet.jpg`);
    const old = prev.find((o) => o.kind === v.kind && o.n === v.n);
    const same = old && old.planHash === v.hash && exists(final) && exists(mini);
    if (!same) {
      progress(i / plans.length, `Rendering ${i + 1} of ${plans.length}: ${label}`);
      // the studio renders on this computer, or on the GPU box with STUDIO_RENDER_GPU=1 (its own fallback to here)
      await studioRender(v.file, { composition: v.kind === 'long' ? 'Long' : 'Reel', out: final, args: process.env.STUDIO_RENDER_GPU === '1' ? ['--gpu'] : [], onLine: (l) => {
        const m = l.match(/(\d+)%/);
        if (m) progress((i + Number(m[1]) / 100) / plans.length, `Rendering ${i + 1} of ${plans.length}: ${label}`);
        else if (/^\[studio\]/.test(l)) note(l);
      } });
      if (!exists(final)) throw new Error(`${label} did not come out of the render`);
      // the small copy for a quick look, a frame sheet, the loudness
      const [pw, ph] = v.kind === 'long' ? [1280, 720] : [540, 960];
      await media(['preview', final, mini, String(pw), String(ph)]);
      await media(['sheet', final, sheet, v.kind === 'long' ? '8' : '6', v.kind === 'long' ? '320' : '180']);
    }
    const loud = JSON.parse((await media(['loud', final])).trim().split('\n').pop());
    // the recipe's after check: filler-words.py on the finished cut (the preview's sound is the final's), the count left
    let fillersAfter = same ? old.fillers_after : null;
    if (!same || fillersAfter == null) {
      const fa = path.join(O, 'preview', `${v.name}.fillers.after.json`);
      const r = spawnSync(pythonBin(), [path.join(SCRIPTS, 'filler-words.py'), '--audio', mini, '--words', path.join(dir, v.kind === 'long' ? 'words.long.json' : `words.short.${v.n}.json`), '--out', fa, '--check'], { encoding: 'utf8', timeout: 15 * 60000 });
      const j = r.status === 0 ? readJSON(fa, null) : null;
      fillersAfter = j ? { cut: j.fillers.filter((x) => x.action === 'cut').map((x) => ({ at: x.start, said: x.decoded || x.kind })), flagged: j.fillers.filter((x) => x.action !== 'cut').length } : null;
      if (fillersAfter && fillersAfter.cut.length) note(`${v.name}: ${fillersAfter.cut.length} filler(s) heard in the finished cut (${fillersAfter.cut.map((x) => `${x.said} at ${x.at}s`).join(', ')})`);
    }
    // the voice check (a render once pulled the voice off under every full screen slide, heard doubled and offset): the
    // finished sound must follow the base track; lib/voice-check.py compares them half a second at a time
    if (v.kind === 'long' && !same && v.plan.base) {
      const lb = path.join(dir, 'voice-base.wav'), lo = path.join(dir, 'voice-out.wav');
      for (const [from, to] of [[v.plan.base, lb], [final, lo]]) spawnSync(tool('ffmpeg'), ['-v', 'error', '-y', '-i', from, '-vn', '-ac', '1', '-ar', '16000', to], { timeout: 10 * 60000 });
      const r = spawnSync(pythonBin(), [path.join(import.meta.dirname, 'lib', 'voice-check.py'), lb, lo], { encoding: 'utf8', timeout: 5 * 60000 });
      rmPaths(lb, lo);
      const vc = JSON.parse((r.stdout || '{}').trim().split('\n').pop() || '{}');
      note(`voice check: ${vc.ok ? 'matches the base' : 'DOES NOT match the base'} (${vc.checked} windows${vc.bad?.length ? `, off at ${vc.bad.slice(0, 8).map((b) => `${b[0]}s`).join(' ')}` : ''})`);
      if (r.status !== 0) throw new Error(`the finished voice does not follow the base track (off at ${(vc.bad || []).slice(0, 6).map((b) => `${b[0]} s`).join(', ') || 'unknown'}): not kept`);
    }
    if (v.kind === 'long' && !same) {   // where this file's typed hook ends, for splice-head.mjs
      const hk = (v.plan.overlays || []).find((o) => o.kind === 'hook');
      writeJSON(path.join(dir, 'renders.json'), { ...readJSON(path.join(dir, 'renders.json'), {}), [`${v.name}.mp4`]: { hookEnd: hk ? hk.t1 : 0 } });
    }
    const version = old ? (old.planHash === v.hash ? old.version : (old.version || 1) + 1) : 1;
    outputs.push({
      kind: v.kind, n: v.n, title: v.kind === 'long' ? long.title : plainHook(v.edit.hook), hook: v.kind === 'long' ? '' : v.edit.hook,
      file: final, mini_path: mini, sheet,
      duration: bases[v.name].duration, lufs: loud?.i ?? null, true_peak: loud?.tp ?? null, look: proj.look,
      review: old && old.planHash === v.hash ? old.review || 'pending' : 'pending', note: old && old.planHash === v.hash ? old.note || '' : '',
      fillers_after: fillersAfter, version, planHash: v.hash, rendered_at: same ? old.rendered_at : new Date().toISOString(),
      ...(v.kind === 'short' ? { score: v.edit.score } : { chapters: long.chapters }),
    });
    // keep the thumbnails, and with --only the videos this run did not touch
    writeJSON(outputsFile, [...outputs, ...prev.filter((o) => !outputs.some((x) => x.kind === o.kind && x.n === o.n) && (o.kind === 'thumb' || (only && shorts.concat([{ n: 0 }]).some((s) => (s.n ? o.kind === 'short' && o.n === s.n : o.kind === 'long')))))]);
  }
  phase(0.9, 1);
  const bad = outputs.filter((o) => o.lufs != null && Math.abs(o.lufs + 16) > 1.5);
  if (bad.length) note(`loudness off target: ${bad.map((o) => `${o.kind}${o.n || ''} ${o.lufs}`).join(', ')}`);
  progress(1, `Rendered ${outputs.length} video${outputs.length === 1 ? '' : 's'}`);
});
