#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { tool, cacheDir, clientSlug, loadProject, jsonStore } from '../../lib/env.mjs';
import { jobDir, footageDir, readJSON, writeJSON, logosDir, checkId, progress, note, main, projectId } from '../long-form/lib/core.mjs';
import { withGpu } from '../long-form/lib/gpu-lock.mjs';
import { claude } from '../research/lib.mjs';
import { py, ensureModel, cutoutStill, paintPicture } from '../cutout/lib.mjs';
import { thumbSettings, thumbFonts, buildPrompt, problemsOf, assignFaces, emotionsOnOffer, paidAt, buildLessonPrompt, lessonProblems, nextKeepStyle, keepThumb, slotProblems, faceProblem, calmProblem, RESEARCH_STYLES } from './lib.mjs';
import { lookOf } from '../design/look.mjs';
import { styleSpec, thumbTokens, mergeAlpha, renderThumb } from './template.mjs';

const argv = process.argv;
const arg = (k) => { const i = argv.indexOf(k); return i > 0 ? argv[i + 1] : null; };
const standalone = Boolean(arg('--video')) && !argv.includes('--help') && !argv.includes('-h');
const id = standalone ? checkId(arg('--name') || path.basename(arg('--video')).replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'video') : await projectId();
const force = argv.includes('--force');
const THUMB_PY = path.join(path.dirname(new URL(import.meta.url).pathname), 'thumbs.py');
const SCAN_FPS = 2;
const RAW_MATCH = 0.12;
const TAIL = ' Photorealistic, cinematic lighting, high contrast, vivid saturated colour, the right half of the frame darker and emptier, no people, no text, no letters, no words, no logos.';
const ff = (args, timeout = 30 * 60000) => execFileSync(tool('ffmpeg'), ['-y', '-v', 'error', ...args], { stdio: ['ignore', 'ignore', 'pipe'], timeout });
const lastJSON = (s) => JSON.parse(String(s).trim().split('\n').pop());

await main(async () => {
  const project = await loadProject();
  const look = lookOf(project);
  const st = thumbSettings(project.data || {}, look);
  const bad = slotProblems(st);
  if (bad.length) throw new Error(bad[0]);
  const TOTAL = st.count;
  let dir, long, words, base, matte = null, bases = {};
  if (standalone) {
    base = path.resolve(arg('--video'));
    if (!fs.existsSync(base)) throw new Error(`no video at ${base}`);
    if (!arg('--title')) throw new Error('give the video title with --title');
    if (!arg('--words')) throw new Error('give the word timings with --words (a JSON array of {word, start}; scripts/transcribe-words.mjs makes one)');
    words = readJSON(path.resolve(arg('--words')), null);
    if (!Array.isArray(words)) throw new Error('--words is not a JSON array of {word, start}');
    dir = path.join(cacheDir(clientSlug()), 'thumbnails', id);
    long = { title: arg('--title'), description: arg('--about') || st.about, chapters: [] };
  } else {
    dir = jobDir(id);
    long = readJSON(path.join(dir, 'edit.long.json'));
    words = readJSON(path.join(dir, 'words.long.json'), []);
    bases = readJSON(path.join(dir, 'bases.json'), {});
    base = bases?.long?.file;
    matte = readJSON(path.join(dir, 'cutout.json'), {})?.mattes?.long?.file || null;
    if (!long?.title) throw new Error('plan the long video before its thumbnails');
    if (!base || !fs.existsSync(base)) throw new Error('this job has no base video yet: run the cutout step first');
  }
  const tdir = path.join(dir, 'thumbs'); fs.mkdirSync(tdir, { recursive: true });
  const key = crypto.createHash('sha1').update(JSON.stringify([long.title, long.description, st, look.thumbnails])).digest('hex').slice(0, 10);
  const state = readJSON(path.join(tdir, 'state.json'), {});
  if (!force && state.key === key && state.count === TOTAL && Array.from({ length: TOTAL }, (_, k) => k + 1).every((k) => fs.existsSync(path.join(tdir, `thumb-${k}.jpg`)))) { progress(1, 'The thumbnails are already made'); return; }

  progress(0.01, 'Getting the face model and the fonts');
  process.env.FACE_LANDMARKER_MODEL = process.env.FACE_LANDMARKER_MODEL || await ensureModel('face_landmarker.task');
  process.env.THUMB_FONTS = JSON.stringify(await thumbFonts(st.fonts));
  process.env.THUMB_COLORS = JSON.stringify(st.colors);

  progress(0.02, 'Looking through the video for the best faces');
  const facesFile = path.join(tdir, 'faces.json');
  if (!fs.existsSync(facesFile) || readJSON(facesFile, {}).base !== base) {
    const scan = path.join(tdir, 'scan.mp4');
    ff(['-i', base, '-vf', `fps=${SCAN_FPS},scale=960:540`, '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-g', '1', scan]);
    py([THUMB_PY, 'faces', scan, String(SCAN_FPS), facesFile, '--sheet', path.join(tdir, 'faces-sheet.jpg')], { what: 'the face finder' });
    fs.rmSync(scan, { force: true });
    writeJSON(facesFile, { ...readJSON(facesFile), base });
  }
  const picks = readJSON(facesFile).picks;
  const emotions = emotionsOnOffer(picks);
  if (!emotions.length) throw new Error('no usable face of the speaker was found in this video');

  const ideaSlots = st.slots.map((style, i) => ({ style, n: i + 1 })).filter((x) => !RESEARCH_STYLES.includes(x.style));
  const LOGOS = await logosDir();
  const logos = fs.existsSync(LOGOS) ? fs.readdirSync(LOGOS).filter((f) => f.endsWith('.png')).map((f) => f.replace(/\.png$/, '')) : [];
  const ctx = { title: long.title, description: long.description, chapters: long.chapters, words, emotions, logos, noDashes: st.noDashes, introSeconds: st.introSeconds, count: ideaSlots.length, payoffCheck: st.payoffCheck };
  let concepts = [], problems = [];
  if (ideaSlots.length) {
    progress(0.2, `Thinking up ${ideaSlots.length} thumbnail idea${ideaSlots.length === 1 ? '' : 's'} the intro pays off`);
    const ask = buildPrompt(ctx, st);
    const kept = argv.includes('--keep-ideas') ? readJSON(path.join(tdir, 'concepts.json'), []).filter((c) => c.scene).slice(0, ideaSlots.length) : [];
    let found = kept.length === ideaSlots.length ? kept : null;
    for (let attempt = 0; attempt < 3 && !found; attempt++) {
      const raw = await claude(attempt ? `${ask}\n\nYour last answer had these problems, fix them and answer again in full: ${problems.join('; ')}` : ask, { label: 'the thumbnail planner', replay: 'THUMBS_IDEAS_REPLAY' });
      fs.writeFileSync(path.join(tdir, `ideas.raw.${attempt + 1}.txt`), raw);
      try { const arr = JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1)); problems = problemsOf(arr, ctx); if (!problems.length) found = arr; }
      catch (e) { problems = [`not a JSON array (${e.message.slice(0, 60)})`]; }
    }
    if (!found) throw new Error(`the thumbnail ideas did not pass: ${problems[0]}`);
    const faces = kept.length === ideaSlots.length ? kept.map((c) => ({ t: c.face_t })) : assignFaces(found, picks);
    concepts = found.map((c, i) => ({ ...c, pays_at: Math.round((paidAt(c.payoff, words, st.introSeconds) ?? 0) * 10) / 10, face_t: faces[i]?.t ?? null }));
    if (concepts.some((c) => c.face_t === null)) throw new Error(`not enough different faces for ${ideaSlots.length} thumbnails`);
    writeJSON(path.join(tdir, 'concepts.json'), concepts);
  }

  const rawOf = (t) => {
    let b = null; for (const w of words) { if (w.start <= t) b = w; else break; }
    if (standalone || !b?.file || !Number.isFinite(b.src)) return null;
    const file = path.join(footageDir(id), path.basename(b.file));
    return fs.existsSync(file) ? { file, t: b.src + (t - b.start) } : null;
  };
  async function grabFace(tPick, emotion, n) {
    const t0 = Math.max(0, tPick - 0.5), near = path.join(tdir, `near-${n}.mp4`);
    ff(['-ss', String(t0), '-t', '1', '-i', base, '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', '-g', '1', near], 5 * 60000);
    const best = lastJSON(py([THUMB_PY, 'faces', near, '30', path.join(tdir, 'near.json'), '--refine', emotion], { what: 'the face finder' }));
    fs.rmSync(near, { force: true }); fs.rmSync(path.join(tdir, 'near.json'), { force: true });
    const t = Math.round((t0 + best.t) * 1000) / 1000;
    const rgb = path.join(tdir, `face-${n}.png`), alpha = path.join(tdir, `face-${n}.a.png`);
    ff(['-ss', String(t), '-i', base, '-frames:v', '1', rgb], 5 * 60000);
    let sharp = false;
    const raw = rawOf(t), crop = bases?.long?.crop;
    if (raw && crop?.mode === 'crop' && crop.cw > bases.long.w && !crop.cx && !crop.cy) {
      try {
        const s = Math.max(0, raw.t - 1.5).toFixed(3), clip = path.join(tdir, `raw-${n}.mp4`);
        ff(['-ss', s, '-t', '3', '-i', raw.file, '-an', '-vf', 'scale=960:540', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '8', '-g', '1', '-fps_mode', 'passthrough', clip], 5 * 60000);
        const m = lastJSON(py([THUMB_PY, 'match', rgb, clip, ...best.box.map(String)], { what: 'the frame matcher' })); fs.rmSync(clip, { force: true });
        if (!m.edge && m.err <= RAW_MATCH) { ff(['-ss', s, '-t', '3', '-i', raw.file, '-vf', `select=eq(n\\,${m.best})`, '-frames:v', '1', rgb], 5 * 60000); sharp = true; }
        else note(`thumbnail ${n}: the raw recording does not show the same frame (difference ${m.err}), keeping the edit's frame`);
      } catch (e) { note(`thumbnail ${n}: the sharper raw frame was not used (${e.message.slice(0, 80)})`); }
    }
    try {
      const cut = path.join(tdir, `face-${n}.cut.png`);
      const r = await withGpu('cutting the speaker out of a still', () => cutoutStill(rgb, cut, { subject: st.subject, log: note }));
      ff(['-i', cut, '-vf', 'alphaextract', '-frames:v', '1', alpha], 60000);
      fs.rmSync(cut, { force: true });
      if (r.engine !== 'sam') note(`thumbnail ${n}: cut out with ${r.engine}`);
    } catch (e) {
      if (!matte || sharp) throw new Error(`thumbnail ${n}: the still could not be cut out (${e.message.slice(0, 120)})`);
      note(`thumbnail ${n}: the still cutout failed (${e.message.slice(0, 80)}), using the video matte`);
      ff(['-c:v', 'libvpx-vp9', '-ss', String(t), '-i', matte, '-frames:v', '1', '-vf', 'alphaextract', alpha], 5 * 60000);
    }
    return { rgb, alpha, t, best, sharp };
  }
  let browser = null;
  async function drawTemplate(n, f, spec) {
    const person = mergeAlpha(f.rgb, f.alpha, path.join(tdir, `face-${n}.rgba.png`));
    if (!browser) browser = await (await import('playwright')).chromium.launch();
    await renderThumb({ ...thumbTokens(look), ...spec, person }, path.join(tdir, `thumb-${n}.jpg`), { browser });
  }
  async function compose(n, order, emotion, toolName, specOf, { calm = false, template = null } = {}) {
    for (const tPick of order.slice(0, 6)) {
      const f = await grabFace(tPick, emotion, n);
      if (calm && calmProblem(f.best)) { note(`thumbnail ${n}: at ${f.t} s the speaker is ${calmProblem(f.best)}, trying another face`); continue; }
      if (template) { await drawTemplate(n, f, specOf(f)); note(`thumbnail ${n}: face at ${f.t} s (${emotion}), drawn in the brand style "${template}"`); return f.t; }
      const spec = path.join(tdir, `spec-${n}.json`); writeJSON(spec, { ...specOf(f), face: f.best.box });
      const info = lastJSON(py([THUMB_PY, toolName, spec, path.join(tdir, `thumb-${n}.jpg`)], { what: 'the thumbnail drawing' }));
      note(`thumbnail ${n}: face at ${f.t} s (${emotion}${f.sharp ? ', raw frame' : ''}), cutout top ${info.hair_top}, reach ${info.reach}, hand ${info.hand}, lips ${f.best.gap}`);
      const why = faceProblem(f.best, info, { calm });
      if (why) { note(`thumbnail ${n}: at ${f.t} s ${why}, trying another face`); continue; }
      return f.t;
    }
    throw new Error(`thumbnail ${n}: no clean cutout of the speaker was found`);
  }

  const bgDir = arg('--backgrounds') || (project.data?.paths?.thumb_backgrounds ? project.path('thumb_backgrounds') : null);
  const userBgs = bgDir && fs.existsSync(bgDir) ? fs.readdirSync(bgDir).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)).sort().map((f) => path.join(bgDir, f)) : [];
  const ink = project.data?.brand?.colors?.ink || '#14201A';
  for (const [k, c] of concepts.entries()) {
    const { n, style } = ideaSlots[k];
    const tpl = style === 'scene' ? null : styleSpec(look, style);
    progress(0.3 + (0.3 * k) / Math.max(1, concepts.length), `Making thumbnail ${n} of ${TOTAL}`);
    const bg = path.join(tdir, `scene-${n}.png`);
    const paint = !tpl || tpl.background === 'painted';
    const image = tpl && tpl.background === 'none' ? null : tpl && !paint ? tpl.background : userBgs.length ? userBgs[k % userBgs.length] : null;
    if (paint || (tpl && image)) {
      const sceneKey = crypto.createHash('sha1').update(c.scene + (image || '')).digest('hex').slice(0, 8);
      if (readJSON(path.join(tdir, `scene-${n}.json`), {}).key !== sceneKey || !fs.existsSync(bg)) {
        const r = await withGpu('painting thumbnail backgrounds', () => paintPicture(c.scene + TAIL, bg, { w: 1344, h: 768, seed: 4100 + n * 31, image, colors: { from: ink, to: '#050505' }, log: note }), { pct: 0.3 + 0.1 * k });
        writeJSON(path.join(tdir, `scene-${n}.json`), { key: sceneKey, scene: c.scene, engine: r.engine });
      }
    }
    const others = concepts.filter((_, j) => j !== k).map((x) => x.face_t);
    const order = [c.face_t, ...(picks[c.emotion] || []).map((f) => f.t), ...Object.values(picks).flat().map((f) => f.t)].filter((t, i, a) => a.indexOf(t) === i).filter((t) => t === c.face_t || others.every((o) => Math.abs(o - t) >= 4));
    const logo = c.logo ? path.join(LOGOS, `${c.logo}.png`) : null;
    c.face_t = tpl
      ? await compose(n, order, c.emotion, null, () => ({ ...tpl, lines: c.lines, background: paint || image ? bg : null, logo }), { calm: tpl.calm, template: style })
      : await compose(n, order, c.emotion, 'click', (f) => ({ bg, rgb: f.rgb, alpha: f.alpha, lines: c.lines, glow: c.glow, logo }));
    c.style = style; c.thumb = n;
  }

  progress(0.62, 'Writing the board, the sum and the list from the lesson');
  const lctx = { title: long.title, description: long.description, chapters: long.chapters, words, transcript: words.map((w) => w.word).join(' '), noDashes: st.noDashes, introSeconds: st.introSeconds, payoffCheck: st.payoffCheck };
  const lask = buildLessonPrompt(lctx, st);
  let lesson = argv.includes('--keep-ideas') ? readJSON(path.join(tdir, 'lesson.json'), null) : null; problems = [];
  if (lesson && lessonProblems(lesson, lctx).length) lesson = null;
  for (let attempt = 0; attempt < 3 && !lesson; attempt++) {
    const raw = await claude(attempt ? `${lask}\n\nYour last answer had these problems, fix them and answer again in full: ${problems.join('; ')}` : lask, { label: 'the packaging planner', replay: 'THUMBS_LESSON_REPLAY' });
    fs.writeFileSync(path.join(tdir, `lesson.raw.${attempt + 1}.txt`), raw);
    try { const o = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)); problems = lessonProblems(o, lctx); if (!problems.length) lesson = o; }
    catch (e) { problems = [`not a JSON object (${e.message.slice(0, 60)})`]; }
  }
  if (!lesson) throw new Error(`the board thumbnails did not pass: ${problems[0]}`);
  writeJSON(path.join(tdir, 'lesson.json'), lesson);
  const calm = [...(picks.doubt || []), ...(picks.serious || []), ...(picks.grin || [])].filter((f) => f.jaw < 0.12);
  const calmPool = (calm.length >= 3 ? calm : Object.values(picks).flat()).map((f) => ({ t: f.t, emotion: f.emotion }));
  const usedT = [];
  const researchSlots = st.slots.map((style, i) => ({ style, n: i + 1 })).filter((x) => RESEARCH_STYLES.includes(x.style));
  for (const [k, { style, n }] of researchSlots.entries()) {
    progress(0.7 + (0.27 * k) / Math.max(1, researchSlots.length), `Making thumbnail ${n} of ${TOTAL}`);
    const order = calmPool.filter((f) => usedT.every((u) => Math.abs(u - f.t) >= 4));
    if (!order.length) throw new Error('not enough calm faces for the board thumbnails');
    const emotion = order[0].emotion;
    const t = await compose(n, [...order.filter((f) => f.emotion === emotion), ...order.filter((f) => f.emotion !== emotion)].map((f) => f.t), emotion, 'board', (f) => ({ style, rgb: f.rgb, alpha: f.alpha, ...lesson[style] }), { calm: true });
    usedT.push(t);
    const said = style === 'list' ? lesson.list.caption.join(' ') : lesson[style].words;
    concepts.push({ style, thumb: n, lines: [[[said, 'white']]], emotion, face_t: t, why: { board: 'the lesson on a whiteboard', proof: 'one surprising sum on a card', list: 'a list with only the first line readable' }[style], ...lesson[style] });
  }
  if (browser) await browser.close();
  concepts.sort((a, b) => a.thumb - b.thumb);

  const titles = { ...lesson.titles, launch_pays_at: Math.round((paidAt(lesson.titles.launch_payoff, words, st.introSeconds) ?? 0) * 10) / 10 };
  let keepStyle = null;
  if (st.keepStyles.length) {
    const rotation = jsonStore('thumb-rotation');
    const ledger = rotation.read([]).filter((r) => r.job !== id);
    keepStyle = nextKeepStyle(ledger.sort((x, y) => String(y.at).localeCompare(String(x.at))).map((r) => r.style), st.keepStyles);
    rotation.write([{ job: id, style: keepStyle, at: new Date().toISOString() }, ...ledger].slice(0, 50));
  }
  const settleThumb = keepStyle ? keepThumb(st.slots, keepStyle) : Math.min(2, TOTAL);
  const paid = st.payoffCheck ? ` Every thumbnail and the launch title are paid off in the first ${st.introSeconds} seconds (pays_at).` : '';
  writeJSON(path.join(tdir, 'packs.json'), st.launchSwap ? {
    titles,
    launch: { title: titles.launch, thumb: 1, minutes: st.launchMinutes },
    settle: { title: titles.settle, thumb: settleThumb, style: st.slots[settleThumb - 1], after_minutes: st.launchMinutes },
    note: `launch = the most clickable honest pair, live for the first ${st.launchMinutes} minutes after the video is public; settle = the pair it keeps.${paid} Thumb numbers are a first guess until they are scored.`,
  } : {
    titles,
    launch: { title: titles.settle, thumb: settleThumb, style: st.slots[settleThumb - 1] },
    note: `one pair for the life of the video (thumbnails.launch_swap is off).${paid}`,
  });
  writeJSON(path.join(tdir, 'concepts.json'), concepts);
  writeJSON(path.join(tdir, 'state.json'), { key, count: TOTAL, at: new Date().toISOString(), scored: 'not scored' });
  progress(1, `${TOTAL} thumbnail${TOTAL === 1 ? ' is' : 's are'} ready`);
});
