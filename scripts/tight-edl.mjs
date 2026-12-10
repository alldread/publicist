#!/usr/bin/env node
/**
 * tight-edl.mjs: the tight edit pass. Every clip goes through it before it is rendered.
 *
 * Two engines:
 *   --engine align (default): filler-words.py re times every whisper word with a forced aligner
 *     and reads the audio between words. Every um, uh, dropped "you know", false start and
 *     stutter it finds is cut (small pads), every pause over GAPCUT is cut down to LEAD + TAIL,
 *     and "you know" / "I mean" / function word stutters that whisper DID write are cut as text.
 *   --engine none: the gap rule on the raw whisper words only (no python needed; finds no ums).
 *
 * Writes per clip: <slug>.words.clip.json (the exact kept words in clip time, for
 * coaching-clip --words), <slug>.aligned.json (align engine: the detector output, media time),
 * <slug>.tight.edl.json (the --cut list, the counts, the fillers cut) and ONE shell script for
 * the batch (coaching-clip + clip-master per clip, a filler check on every finished clip, a
 * summary table at the end). Run that script to render.
 *
 * Usage:
 *   node tight-edl.mjs <plan.json> <probe dir> <clip out dir> <render script out> [--client <slug>]
 *        [--engine align|none] [--skip a,b] [--only a,b] [--realign] [--raw a,b] [--py <python>]
 *   node tight-edl.mjs --summary <clip out dir>        the before/after table for a rendered batch
 *
 *   plan.json: { "<slug>": { "probe": "<probe name>", "hook": "...", "cuts": [[startMediaSec, durationSec], ...],
 *                            one source:  "video": "<vimeo id>" | "recording": "<riverside id>" | "src": "<local file or url>",
 *                            "track": "composed"|"participant"?  (riverside only),
 *                            "noTighten": true?, "fillers": false?, "keep": [[s,e]]?, "rawOnly": true? }, ... }
 *   Look keys, passed straight to coaching-clip:
 *     frame: "bars" (a 16:9 source: the 4:3 face crop between black bars, the hook in caps on top,
 *            at most 6 words, refused here when longer) | "bars169" (the whole 16:9 frame between bars)
 *            | "full" (vertical footage fills the frame) | none (the face crop over a dark lower panel)
 *     captionSize, captionWords, hookPos: "center", hookBg: "gradient"|"none", hookHold, hookFade,
 *     shift: 0|<px> (default max), handle: "@...", faceZoom, faceHint: "x,y", grade: "event"|"<file>"
 *   Render keys, passed to coaching-clip: engine: "remotion" (the studio, modules/studio; the default when it is
 *     installed) | "legacy" (the Playwright overlay); cues: "auto" (default) | "none" | "<cues.json>";
 *     pack: "<proof pack json>" (proof-pack.mjs); cueUrls: { "<reference>": "https://..." } gives the web callouts
 *     their real pages; cueTrack: "<track.json>" reuses a pointing.py track (passed as --cue-track).
 *   hookAlt: "..."  a second hook for the same moment. Also renders <slug>-hookalt.mp4, the same cut with
 *            this hook on screen, which the hook trial reel uses (trial-ladder.mjs).
 *   The probe dir holds <probe>.words.json ([{word,start,end}] in media seconds, from transcribe-words.mjs).
 *   --raw a,b also renders <slug>-local-clean.mp4: the kept pieces as a plain cut of the source
 *        (no captions, no framing), mastered, for a side by side.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pythonBin, clientSlug, wantsHelp } from '../lib/env.mjs';

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.findIndex(x => x === `--${n}` || x.startsWith(`--${n}=`)); if (i < 0) return d; const a = argv[i]; return a.includes('=') ? a.slice(n.length + 3) : (argv[i + 1] ?? true); };
const has = n => argv.includes(`--${n}`);
const USAGE = 'usage: tight-edl.mjs <plan.json> <probe dir> <clip out dir> <render script out> [--client <slug>] [--engine align|none] [--skip a,b] [--only a,b] [--realign] [--raw a,b] [--py <python>]\n       tight-edl.mjs --summary <clip out dir>';
if (wantsHelp(argv)) { console.log(USAGE); process.exit(0); }
const S = path.dirname(fileURLToPath(import.meta.url));
const PY = String(flag('py', pythonBin()));
const CLIENT = clientSlug(argv);
const CLIENT_ARGS = CLIENT ? ['--client', CLIENT] : [];
const HOOK_MAX_WORDS_BARS = 6;
const ENGINE = String(flag('engine', 'align'));

// ---- --summary: the table the reviewer sees (before = what the detector found on the source, after = on the finished clip)
if (has('summary')) {
  const dir = String(flag('summary'));
  const rows = [];
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.tight.edl.json') && !x.includes('.v1.'))) {
    const slug = f.replace('.tight.edl.json', '');
    const e = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    let after = null;
    const af = path.join(dir, `${slug}.fillers.after.json`);
    if (fs.existsSync(af)) { const a = JSON.parse(fs.readFileSync(af, 'utf8')); after = a.stats; }
    const v1 = path.join(dir, `${slug}.tight.edl.v1.json`);
    const d1 = fs.existsSync(v1) ? JSON.parse(fs.readFileSync(v1, 'utf8')).duration : null;
    rows.push(`${slug.padEnd(17)} fillers found ${String(e.fillers?.found ?? '-').padStart(2)} · cut ${String(e.fillers?.cut ?? '-').padStart(2)} · flagged ${e.fillers?.flagged ?? '-'} · text ${e.removedPhrases} · pauses ${e.gapsCut} · left after render ${after ? after.cut + after.flagged : '?'} · ${d1 != null ? d1 + 's -> ' : ''}${e.duration}s`);
  }
  console.log(rows.join('\n'));
  process.exit(0);
}

const pos = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--') && !argv[i - 1].includes('=') && !['realign'].includes(argv[i - 1].slice(2))));
const [planFile, P, O, outScript] = pos;
if (!planFile || !P || !O || !outScript) { console.error(USAGE); process.exit(1); }
if (!['align', 'none'].includes(ENGINE)) { console.error('error: --engine must be align or none'); process.exit(1); }
fs.mkdirSync(O, { recursive: true });
const SKIP = new Set(String(flag('skip', '')).split(',').filter(Boolean));
const ONLY = new Set(String(flag('only', '')).split(',').filter(Boolean));
const RAW = new Set(String(flag('raw', '')).split(',').filter(Boolean));
const plan = JSON.parse(fs.readFileSync(planFile, 'utf8'));

// pads: with aligned (tight) word edges the lead and tail are what the ear hears as the pause left in
const GAPCUT = 0.30, MINSEG = 0.5;
const LEAD = ENGINE === 'align' ? 0.08 : 0.07, TAIL = ENGINE === 'align' ? 0.12 : 0.07, TAILEND = 0.18;
const norm = s => s.toLowerCase().replace(/[^a-z0-9%$']/g, '');
const PAIRS = [['you', 'know'], ['i', 'mean']];
const FUNC = new Set(['that', 'the', 'a', 'i', 'we', 'if', 'to', 'and', 'you', 'it', 'in', 'of', 'is', 'was', 'so', 'they', 'he', 'she', 'be', 'for', 'on', 'at', 'my', 'your', 'this', 'there', 'then']);

// where a clip's audio comes from: a local file or url, a Vimeo id, or a Riverside recording
// (Riverside urls live about a minute, so that one is never cached)
const urlCache = new Map();
function sourceUrl(p) {
  if (p.src) return p.src;
  if (p.recording) return execFileSync(process.execPath, [path.join(S, 'riverside.mjs'), 'signed-url', p.recording, `--track=${p.track || 'composed'}`, ...CLIENT_ARGS], { encoding: 'utf8' }).trim().split('\n').pop();
  if (!p.video) throw new Error('a plan entry needs src, video or recording');
  if (!urlCache.has(p.video)) urlCache.set(p.video, execFileSync(process.execPath, [path.join(S, 'vimeo.mjs'), 'signed-url', p.video, '--quality', 'hd', ...CLIENT_ARGS], { encoding: 'utf8' }).trim().split('\n').pop());
  return urlCache.get(p.video);
}
const q = s => `"${String(s).replace(/(["\\$`])/g, '\\$1')}"`;   // a double quoted shell word

// run the detector once per clip over the union of its windows (media seconds)
function alignClip(slug, p) {
  const out = path.join(O, `${slug}.aligned.json`);
  if (fs.existsSync(out) && !has('realign')) return JSON.parse(fs.readFileSync(out, 'utf8'));
  const A = Math.max(0, Math.min(...p.cuts.map(c => c[0])) - 1.0);
  const B = Math.max(...p.cuts.map(c => c[0] + c[1])) + 1.0;
  const args = [path.join(S, 'filler-words.py'), '--audio', sourceUrl(p), '--start', A.toFixed(3), '--dur', (B - A).toFixed(3),
    '--words', path.join(P, `${p.probe}.words.json`), '--out', out];
  process.stderr.write(`[tight-edl] ${slug}: aligning ${(B - A).toFixed(0)}s of source...\n`);
  execFileSync(PY, args, { stdio: ['ignore', 'inherit', 'inherit'] });
  return JSON.parse(fs.readFileSync(out, 'utf8'));
}

let script = `#!/bin/bash\nS=${q(S)}; O=${q(path.resolve(O))}; PY=${q(PY)}; LEFT=""; BAD=""\n`;
const report = [];
for (const [slug, p] of Object.entries(plan)) {
  if (SKIP.has(slug) || (ONLY.size && !ONLY.has(slug))) continue;
  if (!Array.isArray(p.cuts) || !p.cuts.length) throw new Error(`${slug}: the plan entry has no cuts`);
  if (!p.hook) throw new Error(`${slug}: the plan entry has no hook`);
  const probe = JSON.parse(fs.readFileSync(`${P}/${p.probe}.words.json`, 'utf8'));
  let all = probe, fillers = [];
  if (ENGINE === 'align') {
    const al = alignClip(slug, p);
    all = al.words;
    if (p.fillers !== false) fillers = al.fillers.filter(f => f.action === 'cut');
  }
  const keepList = Array.isArray(p.keep) ? p.keep : [];
  const protectedT = t => keepList.some(([a, b]) => t >= a && t <= b);
  const cuts = [], clipWords = [], cutFillers = []; let off = 0, removedCount = 0, gapCount = 0, fillerCutCount = 0;
  for (const [s, d] of p.cuts) {
    const ws = all.filter(x => x.start >= s - 0.03 && x.end <= s + d + 0.06).map(x => ({ ...x, keep: true }));
    if (!p.noTighten) {
      for (let i = 0; i < ws.length; i++) {
        const n = norm(ws[i].word);
        for (const [a, b] of PAIRS) if (n === a && ws[i + 1] && norm(ws[i + 1].word) === b) { ws[i].keep = false; ws[i + 1].keep = false; removedCount++; }
        if (ws[i + 1] && n === norm(ws[i + 1].word) && FUNC.has(n) && ws[i].keep) { ws[i].keep = false; removedCount++; }
      }
    }
    // cut regions inside this window: detector fillers + the spans of words removed as text
    const regions = [];
    if (!p.noTighten) {
      for (const f of fillers) if (f.start >= s && f.end <= s + d && !protectedT(f.start)) { regions.push({ a: f.start, b: f.end, why: f.decoded || f.kind }); cutFillers.push({ at: +(f.start).toFixed(2), dur: f.dur, said: f.decoded || '', kind: f.kind }); fillerCutCount++; }
      for (const w of ws) if (!w.keep) regions.push({ a: w.start - 0.03, b: w.end + 0.03, why: 'text:' + w.word.trim() });
    }
    regions.sort((x, y) => x.a - y.a);
    const kept = ws.filter(w => w.keep);
    // segments over kept words: a new segment at every pause >= GAPCUT or at every cut region
    const segs = []; let seg = null;
    for (let i = 0; i < kept.length; i++) {
      const w = kept[i];
      if (!seg) { seg = { a: Math.max(s, w.start - LEAD), words: [w], filler: false }; continue; }
      const prev = seg.words[seg.words.length - 1];
      const between = regions.filter(r => r.a >= prev.end - 0.05 && r.b <= w.start + 0.05);
      const gap = w.start - prev.end;
      if ((gap >= GAPCUT && !p.noTighten) || between.length) {
        seg.b = Math.min(prev.end + TAIL, between.length ? between[0].a : Infinity);
        if (seg.b <= seg.a + 0.05) seg.b = Math.min(prev.end + 0.04, between.length ? between[0].a : prev.end + 0.04);
        seg.nextFiller = between.length > 0;
        segs.push(seg); if (gap >= GAPCUT && !between.length) gapCount++;
        seg = { a: Math.max(w.start - LEAD, between.length ? between[between.length - 1].b : 0), words: [w], filler: between.length > 0 };
      } else seg.words.push(w);
    }
    if (seg) { seg.b = Math.min(s + d, seg.words[seg.words.length - 1].end + TAILEND); segs.push(seg); }
    // pieces under MINSEG from a pause split merge into the previous one (the pause comes back);
    // a piece born from a filler cut is never merged (the filler would come back with it)
    for (let i = 1; i < segs.length;) {
      const tiny = segs[i].b - segs[i].a < MINSEG || segs[i - 1].b - segs[i - 1].a < MINSEG;
      if (tiny && !segs[i].filler && !segs[i - 1].nextFiller) { segs[i - 1].b = segs[i].b; segs[i - 1].words.push(...segs[i].words); segs[i - 1].nextFiller = segs[i].nextFiller; segs.splice(i, 1); }
      else { if (tiny && segs[i].b - segs[i].a < 0.2) process.stderr.write(`[tight-edl] ${slug}: a ${(segs[i].b - segs[i].a).toFixed(2)}s piece after a filler cut at ${segs[i].a.toFixed(2)}\n`); i++; }
    }
    for (const g of segs) {
      const dur = +(g.b - g.a).toFixed(3); if (dur <= 0) continue;
      // a jump of more than 1 s in source time is a real cut: the first word after it starts a new caption group
      const jump = cuts.length ? g.a - (cuts[cuts.length - 1][0] + cuts[cuts.length - 1][1]) > 1.0 : false;
      cuts.push([+g.a.toFixed(3), dur]);
      g.words.forEach((w, wi) => clipWords.push({ word: ' ' + w.word.trim(), start: +(off + Math.max(0, w.start - g.a)).toFixed(3), end: +(off + Math.min(dur, w.end - g.a)).toFixed(3), ...(jump && wi === 0 ? { br: true } : {}) }));
      off += dur;
    }
  }
  const fileSlug = p.rawOnly ? `${slug}-local-clean` : slug;
  fs.writeFileSync(`${O}/${fileSlug}.words.clip.json`, JSON.stringify(clipWords));
  const fl = { found: fillers.length, cut: fillerCutCount, flagged: ENGINE === 'align' ? (JSON.parse(fs.readFileSync(path.join(O, `${slug}.aligned.json`), 'utf8')).stats.flagged) : 0, engine: ENGINE };
  fs.writeFileSync(`${O}/${fileSlug}.tight.edl.json`, JSON.stringify({ cuts, removedPhrases: removedCount, gapsCut: gapCount, fillers: fl, cutFillers, duration: +off.toFixed(1), rule: { GAPCUT, LEAD, TAIL, TAILEND, MINSEG, engine: ENGINE } }, null, 1));
  report.push(`${slug.padEnd(16)} ${cuts.length} windows · ${off.toFixed(1)}s · ${fillerCutCount} fillers cut · ${removedCount} text cuts · ${gapCount} pauses cut`);
  const cutFlags = cuts.map(([a, d]) => `--cut "${a.toFixed(3)}+${d.toFixed(3)}"`).join(' ');
  // the bars look's hook has to read in a half second glance: at most 6 words, refused here before any cut
  if (['bars', 'bars169'].includes(p.frame) && p.hook) { const n = String(p.hook).replace(/\*/g, ' ').trim().split(/\s+/).filter(Boolean).length; if (n > HOOK_MAX_WORDS_BARS) throw new Error(`${slug}: the hook is ${n} words; the bars look allows ${HOOK_MAX_WORDS_BARS} (the speaker's own words, digits for numbers, the aha in *stars*): "${p.hook}"`); }
  const srcFlag = p.src ? `--src ${q(p.src)}` : p.recording ? `--recording ${p.recording}${p.track ? ` --track ${p.track}` : ''}` : `--video ${p.video}`;
  const clientFlag = CLIENT ? ` --client ${CLIENT}` : '';
  script += `echo "=== ${slug} ==="\n` + (p.rawOnly ? '' : `rm -f "$O/${slug}.mp4" "$O/${slug}.mp4.captions.txt"\n`);
  const lookFlags = `${p.frame ? ` --frame ${p.frame}` : ''}${p.faceZoom ? ` --face-zoom ${p.faceZoom}` : ''}${p.faceHint ? ` --face-hint ${p.faceHint}` : ''}${p.captionSize ? ` --caption-size ${p.captionSize}` : ''}${p.captionWords ? ` --caption-words ${p.captionWords}` : ''}${p.hookPos ? ` --hook-pos ${p.hookPos}` : ''}${p.hookBg ? ` --hook-bg ${p.hookBg}` : ''}${p.hookHold != null ? ` --hook-hold ${p.hookHold}` : ''}${p.hookFade != null ? ` --hook-fade ${p.hookFade}` : ''}${p.handle ? ` --handle ${q(p.handle)}` : ''}${p.shift != null ? ` --shift ${p.shift}` : ''}${p.grade ? ` --grade ${q(p.grade)}` : ''}${p.engine ? ` --engine ${q(p.engine)}` : ''}${p.cues ? ` --cues ${q(p.cues)}` : ''}${p.pack ? ` --pack ${q(p.pack)}` : ''}${p.cueUrls ? ` --cue-urls "$O/${slug}.cue-urls.json"` : ''}${p.cueTrack ? ` --cue-track ${q(p.cueTrack)}` : ''}`;
  if (p.cueUrls) fs.writeFileSync(`${O}/${slug}.cue-urls.json`, JSON.stringify(p.cueUrls));   // the web cards' pages, for context-cues.mjs
  const render = (hook, name) => `node "$S/coaching-clip.mjs" ${srcFlag}${clientFlag} ${cutFlags}${lookFlags} --hook ${q(hook)} --words "$O/${slug}.words.clip.json" --out "$O/${name}.mp4" && node "$S/clip-master.mjs" "$O/${name}.mp4" --in-place`;
  if (!p.rawOnly) script += `${render(p.hook, slug)} || { echo "FAILED ${slug}"; BAD="$BAD ${slug}"; }\n`;
  // a second version of the same cut with a different hook on screen, for the hook trial reel (plan key hookAlt).
  // Same words, same windows, same look: the hook is the one thing that changes.
  if (!p.rawOnly && p.hookAlt) {
    if (['bars', 'bars169'].includes(p.frame)) { const n = String(p.hookAlt).replace(/\*/g, ' ').trim().split(/\s+/).filter(Boolean).length; if (n > HOOK_MAX_WORDS_BARS) throw new Error(`${slug}: hookAlt is ${n} words; the bars look allows ${HOOK_MAX_WORDS_BARS}: "${p.hookAlt}"`); }
    script += `rm -f "$O/${slug}-hookalt.mp4" "$O/${slug}-hookalt.mp4.captions.txt"\n${render(p.hookAlt, `${slug}-hookalt`)} || echo "FAILED ${slug}-hookalt (the hook trial is skipped for this clip)"\n`;
  }
  if (!p.rawOnly && ENGINE === 'align') script += `"$PY" "$S/filler-words.py" --audio "$O/${slug}.mp4" --words "$O/${slug}.words.clip.json" --out "$O/${slug}.fillers.after.json" --check${p.fillers === false ? '' : ' --fail-on-fillers'} || { echo "FILLERS LEFT ${slug}"; LEFT="$LEFT ${slug}"; }\n`;
  if (RAW.has(slug)) {
    // the kept pieces as a plain cut of the source, for a side by side
    script += p.src ? `URL=${q(p.src)}; RT=$(mktemp -d); : > "$RT/list.txt"\n`
      : p.recording ? `URL=$(node "$S/riverside.mjs" signed-url ${p.recording} --track=${p.track || 'composed'}${clientFlag} | tail -1); RT=$(mktemp -d); : > "$RT/list.txt"\n`
      : `URL=$(node "$S/vimeo.mjs" signed-url ${p.video} --quality hd${clientFlag} | tail -1); RT=$(mktemp -d); : > "$RT/list.txt"\n`;
    cuts.forEach(([a, d], i) => { script += `ffmpeg -y -loglevel error -ss ${a.toFixed(3)} -t ${d.toFixed(3)} -i "$URL" -c:v libx264 -crf 18 -preset fast -pix_fmt yuv420p -c:a aac -b:a 160k -af "afade=t=in:st=0:d=0.012,afade=t=out:st=${Math.max(0, d - 0.012).toFixed(3)}:d=0.012" "$RT/s${i}.mp4" && echo "file '$RT/s${i}.mp4'" >> "$RT/list.txt"\n`; });
    script += `ffmpeg -y -loglevel error -f concat -safe 0 -i "$RT/list.txt" -c copy "$O/${slug}-local-clean.mp4" && node "$S/clip-master.mjs" "$O/${slug}-local-clean.mp4" --in-place && rm -rf "$RT"\n`;
  }
}
// the script exits 3 when a finished clip still has a filler in it and 1 when a render failed, so a bad batch
// cannot be mistaken for a finished one
fs.writeFileSync(outScript, script + `node "$S/tight-edl.mjs" --summary "$O"\nif [ -n "$BAD" ]; then echo "RENDER FAILED:$BAD"; exit 1; fi\nif [ -n "$LEFT" ]; then echo "FILLERS LEFT IN:$LEFT. Add the times printed above to each clip's cuts in the plan and run the tight pass again."; exit 3; fi\necho TIGHT DONE\n`);
console.log(report.join('\n'));
