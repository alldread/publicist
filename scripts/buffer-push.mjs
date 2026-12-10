#!/usr/bin/env node
/**
 * buffer-push.mjs: create one Buffer post on one channel, through the Buffer command line tool.
 *
 * Buffer takes media by PUBLIC URL (it has no file upload). So:
 *   - media that is already an http(s) URL is used as it is;
 *   - a local file is uploaded first to a public Supabase Storage bucket
 *     (SUPABASE_URL + SUPABASE_SERVICE_KEY + SUPABASE_BUCKET in the env file).
 *
 * RULE: every post has a time (--when is required). Never "share now", never an untimed queue add.
 *   no flag    a DRAFT dated for that time. Someone finishes and approves it in Buffer.
 *   --auto     publishes by itself at --when.
 *   --notify   a reminder post: Buffer reminds the owner at --when to finish it by hand
 *              (for example to add music to a silent reel on Instagram).
 *   --trial    with --auto, an Instagram reel only: a TRIAL reel, shown to people who do not follow the
 *              account. `--trial manual` (the default) never shares it to followers by itself;
 *              `--trial automatic` lets Instagram do that. Read back after it is created, and deleted
 *              if Buffer did not store the trial setting.
 *
 * Usage:
 *   buffer-push.mjs --client <slug> --channel instagram --type reel --text "..." \
 *      --media /path/clip.mp4 --when 2030-01-15T09:00:00-06:00 [--first-comment "..."] [--dry-run]
 *
 *   --client    the project. Its brand.yaml maps each channel name to the NAME of the env
 *               variable that holds the Buffer channel id (channels.<name>.buffer_channel_env).
 *   --channel   instagram | facebook | youtube | tiktok | linkedin | twitter (a name in the project),
 *               or a raw Buffer channel id. Without --client the id is read from BUFFER_CH_<NAME>.
 *   --type      post | reel | carousel | story (Instagram and Facebook; default reel for video, post for an image)
 *   --media     local path or http(s) URL. Repeat it for a carousel.
 *   --title     required for YouTube: the Short's title.
 *   --category  YouTube category id (default: the project's posting.youtube_category_id, else 22).
 *   --when      required. ISO 8601 with an offset, e.g. 2030-01-15T09:00:00-06:00 (schedule.mjs prints these).
 *   --tag       a Buffer tag id (repeatable).
 *   --gate      the review gate the post was approved in, and --id the item's id there. REQUIRED for a real send:
 *               the review page's signed stamp must approve that id, and every local --media must be, byte for byte,
 *               a file of that approved item (modules/publish/approval.mjs). week-push.mjs passes them for you.
 *   --source    a file made mechanically from an approved one (a zoomed trial reel): the approved original to check.
 *   --allow-chat-approval  the owner named this exact post in this session; logged, and loud. Never on a guess.
 *   --dry-run   check everything and print the payload. Uploads nothing, creates nothing, and needs no key.
 *               When a key is present and the media are already URLs it also asks Buffer to validate the payload.
 *
 * Prints the created post's id (or the checked payload on --dry-run).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getKey, clientSlug, loadProject, projectGet, projectKey, bufferCmd, wantsHelp } from '../lib/env.mjs';
import { requireApproval, approvalArgs } from '../modules/publish/approval.mjs';

const execFileP = promisify(execFile);
const USAGE = 'usage: buffer-push.mjs --client <slug> --channel <name|id> --when <ISO with offset> [--text "..."] [--media <file|url>]... [--type post|reel|carousel|story] [--title "..."] [--first-comment "..."] [--auto|--notify] [--trial [manual|automatic]] [--tag <id>]... (--gate <review dir> --id <item id> [--source <approved original>] | --dry-run)';
const argv = process.argv.slice(2);
if (wantsHelp(argv)) { console.log(USAGE); process.exit(0); }

function flagAll(name) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === `--${name}`) { if (argv[i + 1] != null && !argv[i + 1].startsWith('--')) out.push(argv[i + 1]); }
    else if (argv[i].startsWith(`--${name}=`)) out.push(argv[i].slice(name.length + 3));
  }
  return out;
}
function flag(name, def) { const a = flagAll(name); if (a.length) return a[0]; return argv.includes(`--${name}`) ? true : def; }
function die(m) { console.error(`error: ${m}`); process.exit(1); }

const dryRun = !!flag('dry-run');
const MIME = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };
const KNOWN = ['instagram', 'facebook', 'youtube', 'tiktok', 'linkedin', 'twitter'];

// the Buffer tool: the copy installed in the plugin folder first, then one on PATH
const BUF = bufferCmd();
const runBuffer = (args, tool = BUF) => execFileP(tool.cmd, [...tool.pre, ...args], { env: { ...process.env }, maxBuffer: 1 << 24 });

function resolveChannel(name, project) {
  if (/^[0-9a-f]{16,}$/i.test(name)) return name;   // already an id
  let id = '';
  if (project) {
    if (!projectGet(project, `channels.${name}`)) die(`project "${project.slug}" has no channel "${name}" (channels in the project: ${Object.keys(projectGet(project, 'channels', {})).join(', ') || 'none'})`);
    id = projectKey(project, `channels.${name}.buffer_channel_env`);
    if (!id && !dryRun) die(`channel "${name}": the env variable ${projectGet(project, `channels.${name}.buffer_channel_env`) || '(none named)'} is empty. Put the Buffer channel id in the env file.`);
  } else {
    id = getKey(`BUFFER_CH_${name.toUpperCase()}`);
    if (!id && !dryRun) die(`unknown channel "${name}": pass --client <slug>, or set BUFFER_CH_${name.toUpperCase()} in the env file`);
  }
  return id || `<channel id for ${name}: not set>`;
}

async function hostMedia(src) {
  if (/^https?:\/\//.test(src)) return src;   // already public
  if (!fs.existsSync(src)) die(`media not found: ${src}`);
  const ext = path.extname(src).toLowerCase();
  if (!MIME[ext]) die(`unsupported media type "${ext}" (${path.basename(src)}); use mp4, mov, png or jpg`);
  if (dryRun) return `<would upload ${path.basename(src)}, ${(fs.statSync(src).size / 1e6).toFixed(1)} MB>${ext}`;
  const supaUrl = getKey('SUPABASE_URL');
  const supaKey = getKey('SUPABASE_SERVICE_KEY');
  const bucket = getKey('SUPABASE_BUCKET', 'social-machine');
  if (!supaUrl || !supaKey) die(`cannot host local media "${path.basename(src)}": set SUPABASE_URL and SUPABASE_SERVICE_KEY in the env file, or pass an http(s) URL`);
  const key = `${new Date().toISOString().slice(0, 10)}/${Date.now()}-${path.basename(src)}`.replace(/\s+/g, '_');
  const res = await fetch(`${supaUrl.replace(/\/$/, '')}/storage/v1/object/${bucket}/${encodeURI(key)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${supaKey}`, 'Content-Type': MIME[ext], 'x-upsert': 'true' },
    body: fs.readFileSync(src),
  });
  if (!res.ok) die(`media upload failed (HTTP ${res.status}): ${(await res.text()).slice(0, 200)}`);
  return `${supaUrl.replace(/\/$/, '')}/storage/v1/object/public/${bucket}/${encodeURI(key)}`;
}

(async () => {
  const channelName = flag('channel'); if (!channelName || channelName === true) die('need --channel');
  let project = null;
  if (clientSlug(argv)) { try { project = await loadProject(clientSlug(argv)); } catch (e) { die(e.message); } }
  const channelId = resolveChannel(String(channelName), project);
  const text = flag('text', ''); if (text === true) die('--text needs a value');
  const medias = flagAll('media');
  const when = flag('when');
  const auto = !!flag('auto');
  const notify = !!flag('notify');
  const firstComment = flag('first-comment');
  const tagIds = flagAll('tag');
  // --trial [manual|automatic]: an Instagram TRIAL reel, shown to people who do not follow the account.
  // manual (the default) never shares it to followers by itself; automatic lets Instagram do that when it
  // performs. After a real create the post is read back; if Buffer did not store the trial setting the post
  // is deleted, so a trial can never go out as a normal reel.
  const trialRaw = flag('trial');
  const trial = trialRaw ? (trialRaw === true ? 'manual' : String(trialRaw)) : null;
  if (trial && !['manual', 'automatic'].includes(trial)) die('--trial takes manual or automatic');

  if (!when || when === true) die('need --when <ISO 8601 with an offset>: a dated draft by default, auto publish at that time with --auto');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(String(when))) die(`--when "${when}" is not ISO 8601 with an offset (example: 2030-01-15T09:00:00-06:00)`);
  if (Number.isNaN(Date.parse(String(when)))) die(`--when "${when}" is not a real date`);
  if (auto && notify) die('--auto and --notify cannot be used together');

  // the human check: a real send needs the review page's signed approval for this item and these exact files.
  // Checked before anything is uploaded, so an unapproved file never leaves this machine.
  if (!dryRun) {
    const ap = approvalArgs(argv);
    const source = flag('source'); if (source === true) die('--source needs a file');
    try {
      const { item } = requireApproval({ ...ap, source: source || null });
      for (const m of medias) {
        if (/^https?:\/\//.test(m)) {
          const known = [...(item.assets || []), ...(item.fullFiles || []), item.fullFile].filter(Boolean);
          if (!ap.allowChat && !known.includes(m)) die(`${m} is not a file of the approved item "${ap.id}"`);
        } else if (!source) requireApproval({ ...ap, file: m });
      }
    } catch (e) { die(`${e.message} Nothing was posted.`); }
  }

  const urls = [];
  for (const m of medias) urls.push(await hostMedia(m));

  const isVid = u => /\.(mp4|mov)(\?|$)/i.test(u);
  const isVideo = urls[0] ? isVid(urls[0]) : false;
  let type = flag('type');
  if (type === true) die('--type needs a value');
  if (type && !['post', 'reel', 'carousel', 'story'].includes(type)) die(`--type must be post, reel, carousel or story, not "${type}"`);
  if (!type && channelName === 'instagram') type = isVideo ? 'reel' : 'post';
  // neither Instagram nor Facebook has a "carousel" post type in Buffer: several images on a post IS the carousel
  if (type === 'carousel') { if (urls.length < 2) die('a carousel needs at least two --media'); type = 'post'; }
  if (channelName === 'instagram' && !urls.length) die('an Instagram post needs --media');

  const assets = urls.map(u => (isVid(u) ? { video: { url: u } } : { image: { url: u } }));

  // customScheduled + dueAt. saveToDraft keeps it a draft; --auto publishes by itself; --notify is a reminder post.
  const payload = {
    channelId,
    schedulingType: notify ? 'notification' : 'automatic',
    mode: 'customScheduled',
    dueAt: when,
    text,
    saveToDraft: !(auto || notify),
  };
  if (assets.length) payload.assets = assets;
  if (tagIds.length) payload.tagIds = tagIds;
  if (channelName === 'instagram') {
    payload.metadata = { instagram: { type: type || 'post', shouldShareToFeed: true } };
    if (firstComment && firstComment !== true) payload.metadata.instagram.firstComment = firstComment;
    if (trial) {
      if ((type || 'post') !== 'reel') die('--trial is for Instagram reels only');
      if (!auto) die('--trial needs --auto: a trial reel is booked to publish by itself');
      payload.metadata.instagram.trialReelGraduationStrategy = trial;
    }
  } else if (trial) {
    die('--trial is for Instagram only');
  } else if (channelName === 'facebook') {
    // a video on a plain Facebook "post" becomes a video post, which avoids the Reels size rules
    payload.metadata = { facebook: { type: type || 'post' } };
  } else if (channelName === 'youtube') {
    const ytTitle = flag('title');
    if (!ytTitle || ytTitle === true) die('a YouTube post needs --title "<the title of the Short>"');
    if (String(ytTitle).length > 100) die(`the YouTube title is ${String(ytTitle).length} characters; the limit is 100`);
    const cat = String(flag('category') || (project && projectGet(project, 'posting.youtube_category_id')) || '22');
    payload.metadata = { youtube: { title: ytTitle, categoryId: cat, privacy: 'public' } };
  } else if (firstComment && firstComment !== true) {
    die('--first-comment only works on Instagram');
  }
  if (!KNOWN.includes(String(channelName)) && !/^[0-9a-f]{16,}$/i.test(String(channelName))) console.error(`note: "${channelName}" is not a channel this script has rules for; it is sent with text and media only`);

  const modeLabel = trial ? `trial reel, ${trial}` : notify ? 'reminder post' : auto ? 'auto publish' : 'draft';
  const haveKey = !!getKey('BUFFER_API_KEY');
  const localOnly = dryRun && (!haveKey || urls.some(u => u.startsWith('<')) || channelId.startsWith('<'));
  if (localOnly) {
    // nothing leaves this machine: the payload as it would be sent, with the channel id hidden
    const shown = { ...payload, channelId: channelId.startsWith('<') ? channelId : '<channel id: set>' };
    console.log(JSON.stringify(shown, null, 2));
    console.log(`dry-run OK (${modeLabel} @ ${when}; checked on this machine only${haveKey ? '' : ', no BUFFER_API_KEY set'})`);
    return;
  }
  if (!haveKey) die('BUFFER_API_KEY is not set in the env file');

  const args = ['posts', 'create', '--json', JSON.stringify(payload), '--output', 'json'];
  if (dryRun) args.push('--dry-run');
  try {
    const { stdout } = await runBuffer(args);
    if (dryRun) { console.log(`dry-run OK (${modeLabel} @ ${when}; Buffer accepted the payload)`); return; }
    let id = '';
    try { const j = JSON.parse(stdout); id = j.id || j.post?.id || ''; } catch {}
    if (trial) {
      // Prove it is a trial before anyone relies on it. No proof, no post.
      let stored = null, why = '';
      try {
        if (!id) throw new Error('Buffer returned no post id');
        const newer = bufferCmd(2);
        if (!newer.found) throw new Error('the newer Buffer tool (buffer-cli-2) is not installed; run: node scripts/doctor.mjs --install');
        const r = await runBuffer(['posts', 'get', '--id', id, '--fields', 'id,status,metadata.trialReelGraduationStrategy', '--output', 'json', '--quiet'], newer);
        const g = JSON.parse(r.stdout); stored = (g.post || g).metadata?.trialReelGraduationStrategy || null;
      } catch (e) { why = String(e.stderr || e.message).slice(0, 200); }
      if (stored !== trial) {
        let gone = false;
        if (id) { try { await runBuffer(['posts', 'delete', '--id', id, '--output', 'json', '--quiet']); gone = true; } catch {} }
        die(`Buffer did not confirm the trial setting (wanted ${trial}, read ${stored || 'nothing'}${why ? `; ${why}` : ''}). ${gone ? 'The post was deleted, nothing will publish.' : `COULD NOT DELETE post ${id || '(no id)'}: delete it in Buffer now.`}`);
      }
      console.error(`created a TRIAL reel (${trial}) for ${when}; Buffer confirms the trial setting`);
      console.log(id);
      return;
    }
    console.error(notify
      ? `created a REMINDER post for ${when} (Buffer reminds the owner to finish and post it; it does not publish itself)`
      : auto
        ? `created an AUTO PUBLISH post for ${when} (it publishes itself)`
        : `created a DRAFT dated ${when} (unpublished until someone approves it in Buffer)`);
    console.log(id || stdout.trim());
  } catch (e) {
    if (e.code === 'ENOENT') die('the Buffer command line tool is not installed. Run: node scripts/doctor.mjs --install');
    die(`buffer posts create failed: ${e.stderr || e.message}`);
  }
})();
