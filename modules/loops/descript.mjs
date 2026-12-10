#!/usr/bin/env node
/**
 * descript.mjs: OPTIONAL. Descript's REST API, for two side experiments of the clip loop. Nothing else in the loop
 * needs it, and every command refuses cleanly (exit 2) when DESCRIPT_API_KEY is not set.
 *
 *   clean   Descript as a CLEANER only (fillers, silences, Studio Sound) on a raw source moment at its source size.
 *           The house cutter then works from the cleaned recording. A sidecar JSON records what it cost.
 *   twin    Descript edits the same moment the house cutter made, from one complete brief, so the two cuts can be
 *           compared head to head on TikTok. Writes <id>-d.mp4 and a sidecar; register it with clip-lab.mjs.
 *
 *   descript.mjs status | projects [--limit 10] | credits                 the key, the Drive, credits used this week
 *   descript.mjs import <file.mp4> --name "<project>" [--comp "<name>"] [--width 1080 --height 1920]
 *   descript.mjs agent <project_id> --prompt "<one complete brief>" [--comp <id>] [--model auto]
 *   descript.mjs job <job_id>
 *   descript.mjs publish <project_id> [--comp <id>] [--res 1080p] [--access private] --out <mp4>
 *   descript.mjs clean <clip id> --client <slug> [--raw <mp4>] [--pad 1.5] [--out <mp4>]
 *   descript.mjs twin <clip id> --client <slug> [--raw <mp4>] [--out <mp4>] [--brief-only]
 *
 * Cost: an import uses media minutes, an agent edit uses AI credits, both from your Descript plan. Every finished job's
 * credits go into <cache>/<brand>/descript/credits.jsonl, and an agent job refuses to start once the week's credits
 * reach DESCRIPT_WEEKLY_CREDITS (default 300). A 402 from Descript (out of credits or minutes) stops with exit 3.
 * --dry-run: prints what would be sent; nothing is uploaded, edited or charged, and no key is needed.
 * Exit codes: 0 ok · 1 error · 2 not set up · 3 stopped (the cap, or Descript's 402).
 * API reference: https://help.descript.com/developers (base https://descriptapi.com/v1).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { getKey, cacheDir, clientSlug, loadProject, projectGet, tool, PLUGIN_ROOT } from '../../lib/env.mjs';
import { makeClock, defaultZone, ymdShift } from '../../lib/clock.mjs';
import { loopStore } from './loop-store.mjs';

const API = 'https://descriptapi.com/v1';
const POLL_MS = 5000;
const POLL_MAX_MIN = 25;
export const WEEKLY_CAP_DEFAULT = 300;
const ACCESS_ORDER = ['private', 'drive', 'unlisted'];   // share page access to try, most private first

// --- pure helpers (exported for tests) ------------------------------------------------------------------------

/** The Monday that starts the week holding `d`, in the zone `tz`, as YYYY-MM-DD. */
export function weekStart(d = new Date(), tz = defaultZone()) {
  const c = makeClock(tz);
  const day = c.ymd(d);
  const dow = (c.weekday(day) + 6) % 7;   // Monday = 0
  return ymdShift(day, -dow);
}

/** Credits in the log for the week and the calendar month holding `now`. */
export function creditTotals(lines, now = new Date(), tz = defaultZone()) {
  const c = makeClock(tz);
  const ws = weekStart(now, tz), month = c.ymd(now).slice(0, 7);
  let week = 0, monthTotal = 0, mediaSeconds = 0;
  for (const l of lines) {
    const day = c.ymd(Date.parse(l.at));
    if (day >= ws) { week += l.ai_credits_used || 0; mediaSeconds += l.media_seconds_used || 0; }
    if (day.startsWith(month)) monthTotal += l.ai_credits_used || 0;
  }
  return { weekStart: ws, week, month: monthTotal, mediaSecondsThisWeek: mediaSeconds };
}

/**
 * The ONE prompt Descript's agent gets for a twin. Complete on its own: the agent cannot ask a follow up. The same
 * moment and hook as the house cut, but Descript chooses the cut, the framing, the captions and the sound.
 * `person` = the brand's on camera name; `colors` = brand.colors (accent, light, ink, never).
 */
export function twinBrief({ clip, compName, spanSeconds, person = 'The host', colors = {} }) {
  const hook = String(clip.hook || clip.topic || '').replace(/\*/g, '').trim();
  const accent = colors.accent || '#FFD400';
  const never = [].concat(colors.never || []).join(', ');
  const who = clip.kind === 'call'
    ? `${person} is the one giving the answer. If someone else asks the question first, you may keep at most 6 seconds of that question as the setup; the rest of the clip is ${person}.`
    : `${person} is the main speaker. A co host may appear briefly for the setup; the clip belongs to ${person}.`;
  return [
    `Edit ONE short vertical clip for ${person}'s social channels. The composition "${compName}" holds one raw recording of a single moment (about ${Math.round(spanSeconds)} seconds). Edit this composition only.`,
    '',
    'Goal: one self contained clip of 25 to 60 seconds, vertical 9:16 (1080 by 1920), that a viewer who knows nothing understands from the first second.',
    '',
    clip.beat ? `The one idea of this moment: ${clip.beat}` : '',
    hook ? `The hook this clip is posted with: "${hook}"` : '',
    clip.landing_line ? `A good ending is a clean landing line such as: "${clip.landing_line}"` : '',
    who,
    '',
    'Do all of this:',
    '1. Choose the strongest 25 to 60 seconds of this recording for that one idea. The first spoken words must be the clean start of a complete sentence that makes sense on its own: never open on a connective or a false start such as "Because if, like", "So, um" or "And then". A shorter clip with a clean opening beats a longer one with a weak opening. Keep the payoff and end on a complete sentence. You may remove sections from the middle. Never reorder sentences, and never join words into a claim the speaker did not make.',
    '2. Remove filler words, false starts and dead air.',
    '3. Reframe to 9:16 on the person speaking: face centered in the upper two thirds of the frame, sharp, no black bars. The person on screen must be the person speaking from the very first frame.',
    '4. Apply Studio Sound so the voice is clean and clear.',
    `5. Add large readable word by word captions: white text, the active word in ${accent}, bold sans serif, placed below the face and never over it.`,
    hook ? `6. Show this hook as a title for the first 4 seconds: "${hook}". It must be fully visible on frame 0 with no animation in, large bold text on a solid dark backing box, in the top third and never over the face.` : '6. Do not add a title.',
    never ? `7. Never use these colors anywhere: ${never}.` : '7. Keep the colors to white, dark gray and the accent.',
    '8. No music, no stock footage, no generated images or video, no emojis, no logos, no transitions other than straight cuts, no end card. Do not alter the voice or the words (no Overdub, no Regenerate, no translation).',
    '',
    'Leave the finished clip as the only content of this composition, ready to publish as video.',
    'In your reply, list the source start and end time of each section you kept, and the final duration in seconds.',
  ].filter((l) => l !== '').join('\n');
}

/** The ONE prompt for the clean pass: Descript as a cleaner and nothing else. */
export const CLEAN_PROMPT = "Clean this recording and nothing else. Remove every filler word (um, uh, er, hmm, 'you know', 'I mean'), every false start and stutter, and every silence longer than 0.3 seconds. Apply Studio Sound. Do NOT reframe, crop, add captions, add titles, add music, cut any sentence for meaning, reorder anything, or change the composition size. Keep every spoken sentence in order. Leave the cleaned recording as the only content of this composition. In your reply, list how many filler words you removed and the final duration in seconds.";

// --- everything below runs only when this file is executed -----------------------------------------------------

const IS_MAIN = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
const USAGE = 'usage: descript.mjs <status|projects|credits|import|agent|job|publish|clean|twin> ... [--client <slug>] [--dry-run] (see the top of this file)';
class Stop extends Error {}       // exit 3
class NotSetUp extends Error {}   // exit 2

if (IS_MAIN) {
  const argv = process.argv.slice(2);
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) { console.log(USAGE); process.exit(0); }
  const flags = { dryRun: false, limit: 10, width: 1080, height: 1920, res: '1080p', pad: 1.5, briefOnly: false };
  const args = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') flags.dryRun = true;
    else if (a === '--brief-only') flags.briefOnly = true;
    else if (['--limit', '--width', '--height', '--pad'].includes(a)) flags[a.slice(2)] = Number(argv[++i]);
    else if (['--name', '--comp', '--prompt', '--model', '--res', '--access', '--out', '--raw', '--client'].includes(a)) flags[a.slice(2)] = argv[++i];
    else if (a.startsWith('--client=')) flags.client = a.slice(9);
    else if (a.startsWith('--')) { console.error(`unknown flag ${a}\n${USAGE}`); process.exit(1); }
    else args.push(a);
  }
  try { await main(args, flags); process.exit(0); }
  catch (e) {
    if (e instanceof Stop) { console.error(`[descript] STOPPED: ${e.message}`); process.exit(3); }
    if (e instanceof NotSetUp) { console.error(`[descript] ${e.message}`); process.exit(2); }
    console.error(`[descript] ${args[0] || ''} failed: ${e.message || e}`); process.exit(1);
  }
}

async function main(args, flags) {
  const DRY = flags.dryRun;
  const slug = clientSlug(process.argv.slice(2));
  const project = slug ? await loadProject(slug) : null;
  const tz = defaultZone(project);
  const STATE_DIR = path.join(cacheDir(slug), 'descript');
  const CREDIT_LOG = path.join(STATE_DIR, 'credits.jsonl');
  const log = (...a) => console.log('[descript]', ...a);
  const warn = (...a) => console.error('[descript]', ...a);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const r1 = (x) => Math.round((x || 0) * 10) / 10;
  const weeklyCap = () => Number(getKey('DESCRIPT_WEEKLY_CREDITS')) || WEEKLY_CAP_DEFAULT;

  function apiKey() {
    const k = getKey('DESCRIPT_API_KEY');
    if (!k) throw new NotSetUp('DESCRIPT_API_KEY is not set in the env file. Descript is optional; the clip loop runs without it.');
    return k;
  }
  async function api(method, pathQ, body) {
    const res = await fetch(`${API}${pathQ}`, { method, headers: { Authorization: `Bearer ${apiKey()}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let json = null; try { json = text ? JSON.parse(text) : null; } catch {}
    if (res.status === 402) throw new Stop(`Descript says the plan is out of credits or media minutes: ${json?.message || text.slice(0, 200)}`);
    if (res.status === 429) throw new Error(`Descript rate limit; retry after ${res.headers.get('retry-after') || '?'} s`);
    if (!res.ok) { const e = new Error(`descript ${method} ${pathQ.split('?')[0]} ${res.status}: ${json?.message || text.slice(0, 300)}`); e.status = res.status; throw e; }
    return json;
  }
  const readLog = () => { try { return fs.readFileSync(CREDIT_LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  function logCredits(job, note = {}) {
    const r = job.result || {};
    const line = { at: new Date().toISOString(), job_id: job.job_id, type: job.job_type, project_id: job.project_id || null, ai_credits_used: r.ai_credits_used || 0, media_seconds_used: r.media_seconds_used || 0, status: r.status || null, ...note };
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.appendFileSync(CREDIT_LOG, `${JSON.stringify(line)}\n`);
    return line;
  }
  async function waitJob(jobId, label, note) {
    const deadline = Date.now() + POLL_MAX_MIN * 60000;
    let last = '';
    while (Date.now() < deadline) {
      const job = await api('GET', `/jobs/${encodeURIComponent(jobId)}`);
      if (job.job_state !== last) { log(`${label}: ${job.job_state}`); last = job.job_state; }
      if (job.job_state === 'stopped' || job.job_state === 'cancelled') {
        const line = logCredits(job, note);
        if (line.ai_credits_used || line.media_seconds_used) log(`${label}: used ${r1(line.ai_credits_used)} AI credits, ${line.media_seconds_used} media seconds`);
        if (job.job_state === 'cancelled') throw new Error(`${label} was cancelled`);
        if (job.result?.status && job.result.status !== 'success') throw new Error(`${label} failed: ${job.result.error_message || JSON.stringify(job.result).slice(0, 300)}`);
        return job;
      }
      await sleep(POLL_MS);
    }
    throw new Error(`${label} still running after ${POLL_MAX_MIN} minutes (job ${jobId}); check it later with: descript.mjs job ${jobId}`);
  }
  async function importFile(file, { name, comp, width, height, note }) {
    const size = fs.statSync(file).size;
    const ref = path.basename(file);
    const body = { project_name: name, team_access: 'none', add_media: { [ref]: { content_type: 'video/mp4', file_size: size, language: 'en' } }, add_compositions: [{ name: comp || name, width, height, clips: [{ media: ref }] }] };
    if (DRY) { log(`[dry-run] would import ${ref} (${(size / 1e6).toFixed(1)} MB) as project "${name}", composition "${comp || name}" ${width}x${height}`); return { project_id: 'dry-run', composition_id: 'dry-run' }; }
    const start = await api('POST', '/jobs/import/project_media', body);
    const up = start.upload_urls?.[ref]?.upload_url;
    if (!up) throw new Error('Descript returned no upload link for the file');
    log(`uploading ${ref} (${(size / 1e6).toFixed(1)} MB)`);
    const put = await fetch(up, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: fs.readFileSync(file) });
    if (!put.ok) throw new Error(`upload failed: ${put.status} ${(await put.text()).slice(0, 200)}`);
    const job = await waitJob(start.job_id, 'import', note);
    const made = job.result?.created_compositions?.[0];
    if (!made?.id) throw new Error(`import finished but no composition was created: ${JSON.stringify(job.result).slice(0, 300)}`);
    return { project_id: start.project_id, project_url: start.project_url, composition_id: made.id };
  }
  async function agentEdit(projectId, { prompt, comp, model, note }) {
    const used = creditTotals(readLog(), new Date(), tz).week, cap = weeklyCap();
    if (used >= cap) throw new Stop(`this week's Descript credits are at the cap (${r1(used)} of ${cap}); no new edit was started. Raise DESCRIPT_WEEKLY_CREDITS to allow more.`);
    if (DRY) { log(`[dry-run] would run the agent on ${projectId}${comp ? ` / ${comp}` : ''} (${r1(used)} of ${cap} credits used this week):\n${prompt}`); return { result: {} }; }
    const body = { project_id: projectId, prompt };
    if (comp) body.composition_id = comp;
    if (model) body.model = model;
    const start = await api('POST', '/jobs/agent', body);
    return waitJob(start.job_id, 'agent edit', note);
  }
  async function publishAndDownload(projectId, { comp, res, access, out, note }) {
    if (DRY) { log(`[dry-run] would publish ${projectId}${comp ? ` / ${comp}` : ''} at ${res} and download to ${out}`); return { access: null }; }
    let lastErr = null;
    for (const level of access ? [access] : ACCESS_ORDER) {
      try {
        const body = { project_id: projectId, media_type: 'Video', resolution: res, access_level: level };
        if (comp) body.composition_id = comp;
        const start = await api('POST', '/jobs/publish', body);
        const job = await waitJob(start.job_id, `publish (${level})`, note);
        const url = job.result?.download_url;
        if (!url) { lastErr = new Error(`publish at "${level}" returned no download link`); warn(lastErr.message); continue; }
        const dl = await fetch(url);
        if (!dl.ok) throw new Error(`download failed: ${dl.status}`);
        fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
        fs.writeFileSync(out, Buffer.from(await dl.arrayBuffer()));
        log(`downloaded to ${out} (${(fs.statSync(out).size / 1e6).toFixed(1)} MB), share page access: ${level}`);
        return { access: level };
      } catch (e) {
        if (e instanceof Stop) throw e;
        if (e.status === 403) { lastErr = e; warn(`publish at "${level}" not permitted; trying the next level`); continue; }
        throw e;
      }
    }
    throw lastErr || new Error('publish failed at every access level');
  }
  function probe(file) {
    const j = JSON.parse(execFileSync(tool('ffprobe'), ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', file], { encoding: 'utf8' }));
    const v = j.streams.find((s) => s.codec_type === 'video') || {};
    return { width: v.width, height: v.height, duration: Number(Number(j.format.duration).toFixed(1)), hasAudio: j.streams.some((s) => s.codec_type === 'audio') };
  }
  async function getClip(id) {
    if (!slug) throw new NotSetUp('pass --client <slug>');
    const clip = (await loopStore({ slug }).all('clip_registry', { creative_id: id }))[0];
    if (!clip) throw new Error(`no clip "${id}" in the registry (register its batch with clip-lab.mjs first)`);
    return clip;
  }
  function rawMoment(id, raw, pad) {
    if (fs.existsSync(raw)) { log(`raw moment already cut: ${raw}`); return; }
    log(`cutting the raw moment for ${id} (pad ${pad}s)`);
    execFileSync(process.execPath, [path.join(PLUGIN_ROOT, 'modules/loops/clip-lab.mjs'), 'raw', id, '--client', slug, '--out', raw, '--pad', String(pad), ...(DRY ? ['--dry-run'] : [])], { stdio: 'inherit' });
  }

  const cmd = args[0];
  if (cmd === 'status') {
    const s = await api('GET', '/status');
    log(`key ok · Drive "${s.drive_name}" · API ${s.api_version}`);
    const t = creditTotals(readLog(), new Date(), tz);
    log(`credits logged by this tool: ${r1(t.week)} this week (cap ${weeklyCap()}), ${r1(t.month)} this month. The plan balance is in Descript's own settings.`);
  } else if (cmd === 'projects') {
    for (const p of (await api('GET', `/projects?limit=${flags.limit}`)).data || []) console.log(`${p.id}  ${p.updated_at?.slice(0, 10)}  ${p.name}`);
  } else if (cmd === 'credits') {
    const lines = readLog(); const t = creditTotals(lines, new Date(), tz);
    log(`week of ${t.weekStart}: ${r1(t.week)} AI credits (cap ${weeklyCap()}), ${Math.round(t.mediaSecondsThisWeek / 6) / 10} media minutes · this month: ${r1(t.month)} credits · ${lines.length} jobs logged`);
    for (const l of lines.slice(-10)) console.log(`  ${l.at.slice(0, 16)}  ${String(l.type).padEnd(22)} ${String(r1(l.ai_credits_used)).padStart(5)} credits  ${String(l.media_seconds_used).padStart(4)} s  ${l.clip || ''}`);
  } else if (cmd === 'import') {
    if (!args[1] || !fs.existsSync(args[1]) || !flags.name) throw new Error('import needs <file.mp4> --name "<project name>"');
    const r = await importFile(args[1], { name: flags.name, comp: flags.comp, width: flags.width, height: flags.height });
    log(`project ${r.project_id} · composition ${r.composition_id}${r.project_url ? ` · ${r.project_url}` : ''}`);
  } else if (cmd === 'agent') {
    if (!args[1] || !flags.prompt) throw new Error('agent needs <project_id> --prompt "<one complete brief>"');
    const job = await agentEdit(args[1], { prompt: flags.prompt, comp: flags.comp, model: flags.model });
    if (job.result?.agent_response) console.log(job.result.agent_response);
  } else if (cmd === 'job') {
    if (!args[1]) throw new Error('job needs <job_id>');
    console.log(JSON.stringify(await api('GET', `/jobs/${encodeURIComponent(args[1])}`), null, 1));
  } else if (cmd === 'publish') {
    if (!args[1] || !flags.out) throw new Error('publish needs <project_id> --out <mp4>');
    await publishAndDownload(args[1], { comp: flags.comp, res: flags.res, access: flags.access, out: flags.out });
  } else if (cmd === 'clean' || cmd === 'twin') {
    const id = args[1];
    if (!id) throw new Error(`${cmd} needs <clip id> --client <slug>`);
    const clip = await getClip(id);
    const batch = clip.batch || 'loose';
    const dir = path.join(cacheDir(slug), 'clips', batch);
    const raw = flags.raw || path.join(STATE_DIR, batch, `${id}-raw.mp4`);
    if (cmd === 'twin') {
      if (clip.role !== 'original') throw new Error(`${id} is a ${clip.role}; a twin is made from an original`);
      const twinId = `${id}-d`;
      const w = clip.windows || [];
      const span = w.length ? Math.max(...w.map((x) => Number(x.end))) - Math.min(...w.map((x) => Number(x.start))) + 4 : (clip.duration || 0);
      const brief = twinBrief({ clip, compName: twinId, spanSeconds: span, person: projectGet(project, 'name', 'The host'), colors: projectGet(project, 'brand.colors', {}) });
      if (flags.briefOnly) { console.log(brief); return; }
      const out = flags.out || path.join(dir, `${twinId}.mp4`);
      rawMoment(id, raw, flags.pad);
      if (DRY) { log(`[dry-run] would import ${raw}, run the agent with this brief, publish and download to ${out}:\n${brief}`); return; }
      apiKey();
      const note = { clip: twinId };
      const imp = await importFile(raw, { name: `Clip loop ${batch} ${twinId}`, comp: twinId, width: 1080, height: 1920, note });
      const job = await agentEdit(imp.project_id, { prompt: brief, comp: imp.composition_id, model: flags.model, note });
      const said = job.result?.agent_response || '';
      if (said) log(`Descript's agent said:\n${said}`);
      const pub = await publishAndDownload(imp.project_id, { comp: imp.composition_id, res: flags.res, access: flags.access, out, note });
      const p = probe(out);
      if (p.width !== 1080 || p.height !== 1920) warn(`the twin is ${p.width}x${p.height}, not 1080x1920; check the framing before review`);
      if (!p.hasAudio) warn('the twin has no audio track');
      const credits = r1(readLog().filter((l) => l.clip === twinId).reduce((s, l) => s + (l.ai_credits_used || 0), 0));
      fs.writeFileSync(out.replace(/\.mp4$/i, '.descript.json'), `${JSON.stringify({ id: twinId, parentId: id, role: 'twin', editor: 'descript', duration: p.duration, projectId: imp.project_id, access: pub.access, credits, agentSaid: said.slice(0, 1500) }, null, 1)}\n`);
      log(`done: ${out} (${p.duration}s, ${credits} AI credits). Register it with clip-lab.mjs meta as a twin of ${id}, then review it.`);
      return;
    }
    const out = flags.out || path.join(dir, `${id}-descript-clean.mp4`);
    rawMoment(id, raw, flags.pad);
    if (DRY) { log(`[dry-run] would import ${raw} at its source size, run the agent with this prompt, publish and download to ${out}:\n${CLEAN_PROMPT}`); return; }
    apiKey();
    const src = probe(raw);
    const note = { clip: `${id}-clean` };
    const startedAt = Date.now();
    const imp = await importFile(raw, { name: `Clean ${batch} ${id}`, comp: `Clean ${id}`, width: src.width, height: src.height, note });
    const job = await agentEdit(imp.project_id, { prompt: CLEAN_PROMPT, comp: imp.composition_id, model: flags.model, note });
    const said = job.result?.agent_response || '';
    const pub = await publishAndDownload(imp.project_id, { comp: imp.composition_id, res: flags.res, access: flags.access, out, note });
    const p = probe(out);
    if (p.width !== src.width || p.height !== src.height) warn(`the output is ${p.width}x${p.height}, not the source ${src.width}x${src.height}`);
    const mine = readLog().filter((l) => l.clip === `${id}-clean` && Date.parse(l.at) >= startedAt - 60000);
    const credits = r1(mine.reduce((s, l) => s + (l.ai_credits_used || 0), 0));
    fs.writeFileSync(out.replace(/\.mp4$/i, '.json'), `${JSON.stringify({ id, batch, kind: 'descript-clean', at: new Date().toISOString(), raw: path.resolve(raw), out: path.resolve(out), projectId: imp.project_id, access: pub.access, credits, agentSaid: said, durationIn: src.duration, durationOut: p.duration }, null, 1)}\n`);
    log(`done: ${out} · ${credits} AI credits · ${src.duration}s in, ${p.duration}s out`);
  } else { console.error(USAGE); process.exitCode = 1; }
}
