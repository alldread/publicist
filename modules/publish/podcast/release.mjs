#!/usr/bin/env node
/**
 * release.mjs: publish a podcast episode, from the review gate to live, one episode per release day.
 *
 * The path of one episode:
 *   1. gate    put the finished episode (audio, video if there is one, thumbnail, title, show notes) in a
 *              review gate. The owner approves it on the review page. Nothing goes anywhere before that.
 *   2. stage   for an APPROVED episode only: upload the audio to Captivate as a DRAFT and the video to
 *              YouTube as PRIVATE, then queue it for its release day. Nobody outside can see it yet.
 *   3. run     (a timer runs this every 30 minutes) on the release day at the release time, the oldest due
 *              episode goes live: Captivate to Published, YouTube to public (by itself, or a one tap link
 *              for you, see podcast.youtube.go_public), the newest episode pointer is refreshed, and you get
 *              a "live" notification. At most one release a day; later episodes are moved so there is only
 *              ever one per release day, so a long hold never dumps the backlog at once.
 *
 *   release.mjs gate <gateDir> --client <slug> --id <id> --number N --title "..." --notes <txt> --audio <mp3>
 *                    --qc <qc.md> [--video <mp4>] [--thumbnail <png>] [--yt-title "..."]
 *   release.mjs stage --client <slug> --gate <dir> --id <id> [--dry-run]
 *   release.mjs run --client <slug> [--dry-run] [--now ISO]      release the oldest due episode
 *   release.mjs list --client <slug>                              the queue
 *   release.mjs next-date --client <slug> [--now ISO]             the day a newly staged episode goes live
 *   release.mjs release <number> --client <slug> [--dry-run]      put that episode live now (ignores its date and a hold)
 *   release.mjs hold [<number>] --client <slug> | go [<number>] --client <slug>
 *                                                                 pause or resume the whole queue, or one episode
 *
 * The release day and time come from brand.yaml (podcast.release.weekday and .time) in the brand's own time
 * zone (posting.timezone). Every real send checks the review page's stamp (modules/publish/approval.mjs):
 * staging checks that the audio and video are the approved files, and the release checks again that the
 * approval still stands. --dry-run decides and prints, changes nothing, sends nothing and needs no key.
 * State: <cache>/<brand>/state/podcast-release.json. Method: modules/publish/rules/podcast.md
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PLUGIN_ROOT, loadProject, projectGet, clientSlug, cacheDir, tool, wantsHelp } from '../../../lib/env.mjs';
import { makeClock, defaultZone, ymdShift } from '../../../lib/clock.mjs';
import { jsonStore } from '../../../lib/store.mjs';
import { notify } from '../../../lib/notify.mjs';
import { requireApproval, itemsOf } from '../approval.mjs';

const SELF = path.dirname(fileURLToPath(import.meta.url));
const USAGE = 'usage: release.mjs <gate <dir>|stage|run|list|next-date|release <n>|hold [<n>]|go [<n>]> --client <slug> [--gate <dir> --id <id>] [--dry-run] [--now ISO]';
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

// ---- settings and dates (pure, exported for the tests) ---------------------------------------------------

/** The brand's podcast settings with their defaults. */
export function podcastConfig(project) {
  const p = projectGet(project, 'podcast', {}) || {};
  const rel = p.release || {};
  const weekday = String(rel.weekday || 'thursday').toLowerCase();
  if (!DAYS.includes(weekday)) throw new Error(`podcast.release.weekday "${rel.weekday}" must be a day name like thursday`);
  const time = String(rel.time || '07:00');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error(`podcast.release.time "${rel.time}" must look like "07:00"`);
  const yt = p.youtube || {};
  const goPublic = String(yt.go_public || 'manual');
  if (!['manual', 'auto'].includes(goPublic)) throw new Error('podcast.youtube.go_public must be manual or auto');
  const host = String(p.host_platform || 'captivate');
  if (!['captivate', 'manual'].includes(host)) throw new Error('podcast.host_platform must be captivate or manual (manual = any other host: you upload the approved audio yourself)');
  return {
    show: p.show || projectGet(project, 'sources.podcast.name', 'the podcast'),
    host, weekday, weekdayN: DAYS.indexOf(weekday), time, hour: Number(time.slice(0, 2)), minute: Number(time.slice(3)),
    tz: defaultZone(project),
    youtube: { enabled: yt.enabled !== false, goPublic, playlistEnv: yt.playlist_env || null, categoryId: yt.category_id ? String(yt.category_id) : null, channelUrl: yt.channel_url || null },
    links: p.links || {},
  };
}

/** The first release weekday strictly after `ymd`. */
export function releaseDayAfter(ymd, cfg) {
  let d = ymdShift(ymd, 1);
  for (let i = 0; i < 8 && makeClock(cfg.tz).weekday(d) !== cfg.weekdayN; i++) d = ymdShift(d, 1);
  return d;
}
/** The instant (ms) an episode dated `ymd` goes live: the release time on that day, in the brand's zone. */
export const releaseInstant = (ymd, cfg) => makeClock(cfg.tz).clockMs(ymd, cfg.hour, cfg.minute);
export const releaseIso = (ymd, cfg) => makeClock(cfg.tz).iso(releaseInstant(ymd, cfg));

const pending = q => q.items.filter(i => i.status === 'queued').sort((a, b) => a.ep - b.ep);

/** The day a newly queued episode goes live: after the last one waiting, else the next release day (today if it is not too late). */
export function nextDate(q, cfg, now = Date.now()) {
  const today = makeClock(cfg.tz).ymd(new Date(now));
  const p = pending(q);
  const after = p.length ? p[p.length - 1].releaseOn : (q.lastReleaseOn && q.lastReleaseOn >= today ? q.lastReleaseOn : null);
  if (after) return releaseDayAfter(after, cfg);
  if (makeClock(cfg.tz).weekday(today) === cfg.weekdayN && now < releaseInstant(today, cfg)) return today;
  return releaseDayAfter(today, cfg);
}
/** One episode per release day: each waiting episode goes no earlier than the release day after the one before it. */
export function respace(q, cfg) {
  let prev = q.lastReleaseOn || null;
  for (const it of pending(q)) { if (prev && it.releaseOn <= prev) it.releaseOn = releaseDayAfter(prev, cfg); prev = it.releaseOn; }
  return q;
}
/** What `run` would do now: { do: 'release'|'wait', item?, why }. */
export function dueNow(q, cfg, now = Date.now()) {
  const today = makeClock(cfg.tz).ymd(new Date(now));
  const due = pending(q).filter(i => i.releaseOn < today || (i.releaseOn === today && now >= releaseInstant(today, cfg)));
  if (!due.length) return { do: 'wait', why: 'nothing due' };
  const it = due[0];
  if (q.paused) return { do: 'wait', why: 'the queue is on hold (release.mjs go to resume)' };
  if (it.held) return { do: 'wait', why: `episode ${it.ep} is on hold (release.mjs go ${it.ep} to resume)` };
  if (q.lastReleaseOn === today && !it.captivateDone) return { do: 'wait', why: 'one episode already went live today' };
  return { do: 'release', item: it, why: `episode ${it.ep} was due ${it.releaseOn} ${cfg.time}` };
}

// ---- small helpers ----------------------------------------------------------------------------------------

const argv = process.argv.slice(2);
const VALUE_FLAGS = new Set(['client', 'gate', 'id', 'number', 'title', 'notes', 'audio', 'video', 'thumbnail', 'yt-title', 'qc', 'now']);
const pos = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--') && VALUE_FLAGS.has(argv[i - 1].slice(2))));
const flag = n => { const i = argv.indexOf(`--${n}`); if (i >= 0 && argv[i + 1] != null && !argv[i + 1].startsWith('--')) return argv[i + 1]; const eq = argv.find(a => a.startsWith(`--${n}=`)); return eq ? eq.slice(n.length + 3) : null; };
const DRY = argv.includes('--dry-run');
const NOW = flag('now') ? Date.parse(flag('now')) : Date.now();
const log = (...a) => console.log('[podcast]', ...a);
const node = (script, args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
const CAPTIVATE = path.join(SELF, 'captivate.mjs');
const YOUTUBE = path.join(SELF, '..', 'youtube.mjs');
const LATEST = path.join(SELF, 'latest.mjs');
const pretty = ymd => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const readJson = (p, d = null) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };

function queueStore(slug) { return jsonStore('podcast-release', { slug }); }
function load(slug) { return queueStore(slug).read({ paused: false, items: [] }); }
function save(slug, q) { if (!DRY) queueStore(slug).write(q); }

/** Append a row to the brand's podcast ledger (markdown table), so nothing is ever published twice. */
function ledgerRow(project, row) {
  if (DRY) return;
  const file = project.path('podcast_ledger', 'podcast/ledger.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, '# Podcast publish ledger\n\nOne row per episode staged. The release job appends LIVE when it goes out.\n\n| Date | Episode | Gate item | Captivate id | YouTube id | Status |\n|---|---|---|---|---|---|\n');
  fs.appendFileSync(file, `| ${row.date} | ${row.ep} ${row.title} | ${row.id} | ${row.captivateId || ''} | ${row.youtubeId || ''} | ${row.status} |\n`);
}
function ledgerMarkLive(project, it, day) {
  if (DRY) return;
  const file = project.path('podcast_ledger', 'podcast/ledger.md');
  if (!fs.existsSync(file)) return;
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const i = lines.findIndex(l => l.startsWith('|') && l.includes(`| ${it.id} |`) && !l.includes('LIVE '));
  if (i >= 0) { lines[i] = lines[i].replace(/\s*\|\s*$/, ` LIVE ${day} |`); fs.writeFileSync(file, lines.join('\n')); }
}

/** The episode item in a gate, plus the reviewer's own edits (an edited show notes field wins). */
function gateItem(gateDir, id) {
  const data = readJson(path.join(gateDir, 'data.json'));
  if (!data) throw new Error(`no data.json in ${gateDir}`);
  const item = itemsOf(data).find(x => x && x.id === id);
  if (!item) throw new Error(`"${id}" is not in the gate ${gateDir}`);
  if (item.kind !== 'episode') throw new Error(`"${id}" is a ${item.kind}, not an episode`);
  const sel = readJson(path.join(gateDir, 'selections.json'), {});
  const edited = (sel.approved || []).find(a => a && a.id === id);
  const notes = edited && typeof edited.caption === 'string' && edited.caption.trim() ? edited.caption : item.caption;
  return { item, notes };
}

// ---- commands ---------------------------------------------------------------------------------------------

/** Build the review gate for one episode. */
async function cmdGate(project, cfg) {
  const gateDir = pos[1] ? path.resolve(pos[1]) : null;
  const need = ['id', 'number', 'title', 'notes', 'audio', 'qc'];
  const missing = need.filter(n => !flag(n));
  if (!gateDir || missing.length) throw new Error(`gate needs <gateDir> and --${missing.join(', --') || 'id'}. ${USAGE}`);
  const id = flag('id');
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id)) throw new Error('--id: letters, digits, dashes and underscores only');
  for (const n of ['notes', 'audio', 'qc', 'video', 'thumbnail']) if (flag(n) && !fs.existsSync(flag(n))) throw new Error(`--${n}: file not found: ${flag(n)}`);
  const r = node(path.join(PLUGIN_ROOT, 'scripts', 'gate.mjs'), ['init', gateDir]);
  if (r.status !== 0) throw new Error(`gate.mjs init failed: ${r.stderr.trim()}`);
  // the media is linked into the gate folder (a podcast video can be gigabytes), so the page can play it
  const link = (src, name) => {
    const dst = path.join(gateDir, name);
    fs.rmSync(dst, { force: true });
    try { fs.symlinkSync(path.resolve(src), dst); } catch { fs.copyFileSync(src, dst); }
    return name;
  };
  const ext = f => path.extname(f).toLowerCase();
  const assets = [];
  if (flag('video')) assets.push(link(flag('video'), `${id}-video${ext(flag('video'))}`));
  assets.push(link(flag('audio'), `${id}-audio${ext(flag('audio'))}`));
  const thumbnail = flag('thumbnail') ? link(flag('thumbnail'), `${id}-thumb${ext(flag('thumbnail'))}`) : null;
  let duration = null;
  const pr = spawnSync(tool('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', flag('audio')], { encoding: 'utf8' });
  if (pr.status === 0 && Number(pr.stdout)) duration = Math.round(Number(pr.stdout));
  const q = load(project.slug);
  const releaseOn = nextDate(q, cfg, NOW);
  const data = {
    mode: 'creative',
    client: project.data.name || project.slug,
    dateline: `${cfg.show}, episode ${flag('number')}`,
    note: `A podcast episode. Approving it lets it be staged (Captivate draft${flag('video') ? ', YouTube private' : ''}) and released on ${pretty(releaseOn)} at ${cfg.time}. Check the title, the show notes and the start and end of the audio.`,
    creatives: [{
      id, kind: 'episode', number: Number(flag('number')), title: flag('title'), hook: flag('title'),
      ytTitle: flag('yt-title') || flag('title'), caption: fs.readFileSync(flag('notes'), 'utf8').trim(), captionShape: 'explain',
      assets, ...(thumbnail ? { thumbnail } : {}), ...(duration ? { duration } : {}),
      audio: assets.at(-1), video: flag('video') ? assets[0] : null,
      releaseAt: releaseIso(releaseOn, cfg), channel: 'podcast',
    }],
  };
  fs.writeFileSync(path.join(gateDir, 'data.json'), JSON.stringify(data, null, 2));
  fs.copyFileSync(flag('qc'), path.join(gateDir, 'qc-report.md'));
  log(`gate ready: ${gateDir} (episode ${flag('number')}, would go live ${pretty(releaseOn)} ${cfg.time})`);
  console.log(gateDir);
}

/** Stage an approved episode: Captivate draft, YouTube private, then the queue. Resumable. */
async function cmdStage(project, cfg) {
  const gateDir = flag('gate') ? path.resolve(flag('gate')) : null, id = flag('id');
  if (!gateDir || !id) throw new Error('stage needs --gate <dir> --id <id>');
  const { item, notes } = gateItem(gateDir, id);
  const audio = path.join(gateDir, item.audio || item.assets.at(-1));
  const video = item.video ? path.join(gateDir, item.video) : null;
  const thumb = item.thumbnail ? path.join(gateDir, item.thumbnail) : null;
  // the approval, before anything else: the episode was approved on the page, and these are the approved files
  if (!DRY) {
    requireApproval({ gateDir, id, file: audio });
    if (video) requireApproval({ gateDir, id, file: video });
    if (thumb) requireApproval({ gateDir, id, file: thumb });
  }
  const q = load(project.slug);
  const existing = q.items.find(i => i.id === id && i.gateDir === gateDir);
  if (existing && existing.status !== 'staging') { log(`episode ${item.number} is already ${existing.status} for ${existing.releaseOn}`); console.log(existing.releaseOn); return; }
  const it = existing || { ep: item.number, id, gateDir, title: item.title, thumb, status: 'staging', queuedAt: new Date(NOW).toISOString() };
  const work = path.join(cacheDir(project.slug), 'podcast', id);
  fs.mkdirSync(work, { recursive: true });
  const descFile = path.join(work, 'description.txt');
  fs.writeFileSync(descFile, notes + '\n');
  const common = ['--client', project.slug, '--gate', gateDir, '--id', id, ...(DRY ? ['--dry-run'] : [])];

  // 1. the podcast host
  if (cfg.host === 'captivate' && !it.captivateId) {
    const r = node(CAPTIVATE, ['publish', '--file', audio, '--title', item.title, '--number', String(item.number), '--description-file', descFile, '--status', 'Draft', ...common]);
    if (r.status !== 0) throw new Error(`Captivate: ${(r.stderr || r.stdout).trim().split('\n').pop()}`);
    if (DRY) log(`Captivate (dry run): ${r.stdout.trim().split('\n').pop()}`);
    else {
      it.captivateId = (r.stdout.match(/episode id:\s+(\S+)/) || [])[1] || null;
      if (!it.captivateId) throw new Error('Captivate made no episode id');
      log(`Captivate: draft ${it.captivateId}`);
      if (!q.items.includes(it)) q.items.push(it);
      save(project.slug, q);                                          // a later failure resumes from here, never a second draft
    }
  } else if (cfg.host === 'manual') {
    log(`podcast host: manual. Upload ${audio} to your podcast host as a draft, with the show notes in ${descFile}.`);
  }
  // 2. YouTube, private until release day
  if (cfg.youtube.enabled && video && !it.youtubeId) {
    const a = ['upload', '--file', video, '--title', item.ytTitle || item.title, '--description', notes, '--privacy', 'private', ...(thumb ? ['--thumbnail', thumb] : []), ...(cfg.youtube.playlistEnv ? ['--playlist-env', cfg.youtube.playlistEnv] : []), ...common];
    if (!fs.existsSync(YOUTUBE)) throw new Error('modules/publish/youtube.mjs is missing, so the video cannot be uploaded');
    const r = node(YOUTUBE, a);
    if (r.status !== 0) throw new Error(`YouTube: ${(r.stderr || r.stdout).trim().split('\n').pop()}`);
    if (DRY) log(`YouTube (dry run): ${r.stdout.trim().split('\n').pop()}`);
    else { it.youtubeId = r.stdout.trim().split('\n').pop().trim(); log(`YouTube: private ${it.youtubeId}`); }
  }
  if (DRY) { log(`dry run: episode ${item.number} would be queued for ${pretty(nextDate(q, cfg, NOW))} ${cfg.time}`); return; }
  if (!q.items.includes(it)) q.items.push(it);
  it.status = 'queued'; it.releaseOn = nextDate({ ...q, items: q.items.filter(x => x !== it) }, cfg, NOW);
  respace(q, cfg); save(project.slug, q);
  if (it.captivateId && it.youtubeId) { const m = jsonStore('podcast-publish-map', { slug: project.slug }); m.write({ ...m.read({}), [it.captivateId]: it.youtubeId }); }
  ledgerRow(project, { date: makeClock(cfg.tz).ymd(new Date(NOW)), ep: item.number, title: item.title, id, captivateId: it.captivateId, youtubeId: it.youtubeId, status: `staged, live ${it.releaseOn}` });
  await notify({ title: `Episode ${item.number} staged`, body: `${item.title}. Goes live ${pretty(it.releaseOn)} at ${cfg.time}. To hold it: release.mjs hold ${item.number}.`, kind: 'staged' });
  console.log(it.releaseOn);
}

/** Put one episode live on both platforms. Resumes a half done release without redoing what worked. */
async function release(project, cfg, q, it) {
  const day = makeClock(cfg.tz).ymd(new Date(NOW));
  log(`releasing episode ${it.ep}: ${it.title}`);
  if (DRY) { log(`dry run: would publish on ${cfg.host === 'captivate' ? 'Captivate' : 'your podcast host'}${it.youtubeId ? ' and make the YouTube video public' : ''}`); return true; }
  requireApproval({ gateDir: it.gateDir, id: it.id });                // the approval still stands (nothing was changed since)
  const common = ['--client', project.slug, '--gate', it.gateDir, '--id', it.id];
  if (!it.captivateDone) {
    if (cfg.host === 'manual' || !it.captivateId) {
      await notify({ title: `Publish episode ${it.ep} now`, body: `${it.title}: your podcast host is set to manual. Publish the draft there today.`, kind: 'action' });
      it.captivateDone = 'manual';
    } else {
      // Captivate answers a Draft to Published save with "Scheduled" and flips it a few minutes later,
      // so: skip the save when it already says Published, save once, then read it again for up to 5 minutes.
      const isPub = out => /status:\s+Published/i.test(out);
      const get = () => node(CAPTIVATE, ['get', it.captivateId, '--client', project.slug]).stdout || '';
      let out = get();
      if (!isPub(out)) {
        const u = node(CAPTIVATE, ['update', it.captivateId, '--status', 'Published', '--date', day, ...common]);
        if (u.status !== 0) throw new Error(`Captivate: ${(u.stderr || u.stdout).trim().split('\n').pop()}`);
        for (let n = 0; n < 10 && !isPub(out); n++) { spawnSync('sleep', ['30']); out = get(); }
      }
      if (!isPub(out)) throw new Error(`Captivate still shows ${(out.match(/status:\s+(\S+)/) || [])[1] || 'unknown'} 5 minutes after the save`);
      it.captivateDone = new Date().toISOString();
    }
    save(project.slug, q);
  }
  if (it.youtubeId && !it.youtubeDone) {
    if (cfg.youtube.goPublic === 'auto') {
      const r = node(YOUTUBE, ['make-public', it.youtubeId, ...common]);
      if (r.status !== 0) throw new Error(`YouTube could not be made public: ${(r.stderr || r.stdout).trim().split('\n').pop()}. The podcast apps already have it.`);
      it.youtubeDone = new Date().toISOString();
    } else {
      await notify({ title: `Make episode ${it.ep} public on YouTube`, body: `${it.title}: the podcast is live. Open YouTube Studio and set the video to Public.`, url: `https://studio.youtube.com/video/${it.youtubeId}/edit`, kind: 'action' });
      it.youtubeDone = 'manual';
    }
    save(project.slug, q);
  }
  const lp = node(LATEST, ['run', '--client', project.slug]); if (lp.status !== 0) log(`latest episode pointer: ${(lp.stderr || '').trim().split('\n').pop()}`);
  ledgerMarkLive(project, it, day);
  it.status = 'live'; it.releasedAt = new Date().toISOString();
  q.lastReleaseOn = day; q.lastReleaseAt = it.releasedAt;
  respace(q, cfg); save(project.slug, q);
  const next = pending(q)[0];
  await notify({ title: `Episode ${it.ep} is live`, body: `${it.title}${next ? `. Next up: episode ${next.ep}, ${pretty(next.releaseOn)} ${cfg.time}.` : '. Nothing else is queued.'}`, url: it.youtubeId ? `https://youtu.be/${it.youtubeId}` : '', kind: 'live' });
  return true;
}

async function cmdRun(project, cfg) {
  const q = load(project.slug);
  const step = dueNow(q, cfg, NOW);
  if (step.do === 'wait') { log(step.why); return; }
  const it = step.item;
  try { await release(project, cfg, q, it); }
  catch (e) {
    const msg = String(e.message || e).slice(0, 600);
    log(`FAILED: ${msg}`);
    it.lastError = msg; it.failedAt = new Date().toISOString();
    const today = makeClock(cfg.tz).ymd(new Date(NOW));
    if (it.notifiedFailOn !== today) {                                // once a day per episode, not every 30 minutes
      it.notifiedFailOn = today;
      if (!DRY) await notify({ title: `Episode ${it.ep} did not go live`, body: `${it.captivateDone ? 'The podcast apps have it. ' : ''}${msg} Retrying every run.`, kind: 'failed' });
    }
    save(project.slug, q);
    process.exitCode = 1;
  }
}

function cmdList(project, cfg) {
  const q = load(project.slug);
  console.log(`${cfg.show}: releases ${cfg.weekday}s at ${cfg.time} (${cfg.tz}). On hold: ${q.paused ? 'yes' : 'no'}. Last release: ${q.lastReleaseOn || 'none'}.`);
  for (const it of [...q.items].sort((a, b) => a.ep - b.ep)) {
    console.log(`  ${String(it.ep).padStart(4)}  ${it.status === 'live' ? `live ${String(it.releasedAt).slice(0, 10)}` : `${it.status}${it.held ? ', held' : ''} for ${pretty(it.releaseOn)} ${cfg.time}`}${it.captivateDone && it.status !== 'live' ? ' (podcast done)' : ''}${it.lastError && it.status !== 'live' ? `  last error: ${it.lastError.slice(0, 80)}` : ''}  ${it.title}`);
  }
}

async function cmdReleaseNow(project, cfg) {
  const q = load(project.slug);
  const it = q.items.find(i => i.ep === Number(pos[1]));
  if (!it) throw new Error(`episode ${pos[1]} is not in the queue (stage it first)`);
  if (it.status === 'live') { log(`episode ${it.ep} is already live`); return; }
  await release(project, cfg, q, it);
}

function cmdHold(project, held) {
  const q = load(project.slug);
  if (pos[1]) {
    const it = q.items.find(i => i.ep === Number(pos[1]));
    if (!it) throw new Error(`episode ${pos[1]} is not in the queue`);
    it.held = held; log(held ? `episode ${it.ep} is on hold` : `episode ${it.ep} is released from its hold`);
  } else { q.paused = held; log(held ? 'the whole queue is on hold' : 'the queue is running again'); }
  save(project.slug, q);
}

// ---- main -------------------------------------------------------------------------------------------------

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (wantsHelp(argv) || !pos[0]) { console.log(USAGE); process.exit(0); }
  try {
    const project = await loadProject(clientSlug(argv));
    const cfg = podcastConfig(project);
    const c = pos[0];
    if (c === 'gate') await cmdGate(project, cfg);
    else if (c === 'stage') await cmdStage(project, cfg);
    else if (c === 'run') await cmdRun(project, cfg);
    else if (c === 'list') cmdList(project, cfg);
    else if (c === 'next-date') console.log(nextDate(load(project.slug), cfg, NOW));
    else if (c === 'release') await cmdReleaseNow(project, cfg);
    else if (c === 'hold') cmdHold(project, true);
    else if (c === 'go') cmdHold(project, false);
    else { console.error(USAGE); process.exit(1); }
  } catch (e) { console.error(`[podcast] ${e.message}`); process.exit(1); }
}
