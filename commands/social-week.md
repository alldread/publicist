---
description: Run one client's whole week of content. Research, approve directions in the browser, cut clips and make designed posts, approve the creatives in the browser, then schedule the approved ones to Buffer.
argument-hint: "<client slug> [straight] [test]"
---

# /social-machine

Run a client's entire week of content in one pass: research competitors, trends and news;
pull the client's own newsletter, podcast and recorded calls; get the directions approved
at **Gate 1**; cut short vertical clips and build designed posts; write the captions; get
the finished creatives approved at **Gate 2**; then schedule only what was approved to
Buffer and archive it. The goal is a surplus of ready to post options, not a bare minimum.

Arguments: `$ARGUMENTS`

- The first word is the client's slug (the name of their project folder). If it is
  missing, list the folders in the projects home and ask which one. Never guess.
- `straight` skips Gate 1 (see "Straight through"). Gate 2 is never skipped.
- `test` is a dry run that touches nothing outside this machine (see "Test mode").

Everything about the client comes from their project folder. **Never fill a gap from
memory or from another client's project.** If a field the run needs is missing, ask once,
then write the answer into the project file so the next run has it.

## Where things are

- `PLUGIN` = `${CLAUDE_PLUGIN_ROOT}` (this plugin's folder; the scripts are in
  `$PLUGIN/scripts`, the method in `$PLUGIN/rules`, the page template in
  `$PLUGIN/templates`). If that variable is not filled in, find the folder that holds
  `scripts/doctor.mjs` under `~/.claude/plugins/` and use it.
- `PROJECT` = the client's folder: `~/SocialMachine/projects/<slug>/` (or under
  `SOCIAL_MACHINE_HOME` if that is set). It holds `brand.yaml`, `voice.md`, the ledger and
  the research files. The sample in `$PLUGIN/projects/example/` shows every field.
- `WEEK` = `PROJECT/<paths.output>/YYYY-MM-DD/` for today's date: the research brief, the
  idea slate, the scorecards, the batch page for designed posts, the hub note.
- `CACHE` = `~/.cache/social-machine/<slug>/`: transcripts, word timings, rendered clips
  (`CACHE/clips/YYYY-MM-DD/`) and the two gate folders (`CACHE/gates/YYYY-MM-DD-gate1`,
  `-gate2`). Heavy video never goes in the project folder.
- Keys live in `~/.config/social-machine/.env`. **Never print a key or an id, never write
  one into the project folder or the chat.** The project file names variables; the scripts
  read the values.

Every script takes `--client <slug>` and has `--help`. The scripts:

| Script | What it does |
|---|---|
| `doctor.mjs` | Checks the machine, the keys (names only) and the project. `--install` sets up what is missing. |
| `riverside.mjs` | Riverside: `list`, `get`, `transcript`, `signed-url`, `download`. |
| `vimeo.mjs` | Vimeo: `list`, `get`, `transcript`, `signed-url`, `download`. |
| `catalog-episodes.mjs` | `build`, `ready`, `stats`: the searchable catalog of every podcast episode that can be clipped. |
| `catalog-coaching.mjs` | `build`, `ready`, `whisper-backfill`, `stats`: the same for recorded calls. |
| `transcribe-words.mjs` | Word level timing for a piece of audio. |
| `tight-edl.mjs` | The tight pass: finds and cuts fillers and pauses, writes the render script. |
| `coaching-clip.mjs` | Renders a clip from any source: crop, hook, word by word captions. |
| `clip-master.mjs` | The sound pass every clip gets. |
| `podcast-clip.mjs` | A plain vertical cut with sentence captions (the fallback). |
| `ig-render.mjs` | Checks a batch page of designed posts and writes the PNGs and reel MP4s. |
| `gate.mjs` | `init`, `check`, `read` a review gate. `check` enforces the clip length and score gates and every caption rule. |
| `caption-lint.mjs` | The caption rules as a check (shape bands, hashtags, long dashes, links, banned phrases, the mix). Run it on a caption while you write: `--text "..." --shape line --client <slug>`. |
| `review-server.mjs` | Serves a gate in the browser and catches the submit. |
| `week-push.mjs` | **All of scheduling**: `check`, `plan`, `dry`, `real`. Calendar, keyword rules, each channel's text, the booking and a read back. Refuses picks that were not submitted from the review page. |
| `schedule.mjs` | Prints the calendar order for a count of clips and text posts, without reading Buffer (a quick look). |
| `buffer-push.mjs` | Creates one Buffer post on one channel. `week-push.mjs` calls it; use it by hand only for a single one off post. |
| `trial-ladder.mjs` | Trial reels for each scheduled clip (`status`, `plan`, `tick`). Does nothing unless the project has `trials.enabled: true`. |
| `week-auto.mjs` | Starts the next week by itself when the schedule runs low (`status`, `tick`, `install`). Does nothing unless the project has `auto.enabled: true`. |
| `buffer-cli.mjs` | Runs the Buffer tool with the key from the env file: read the queue, look up channel ids. |
| `new-project.mjs` | Starts a new client's folder from the sample (used by `/social-setup`). |
| `drive-archive.mjs` | Puts a finished file in the client's Google Drive archive folder. |
| `supabase-gc.mjs` | Removes hosted media that is past its time to live. |

---

## Phase 0: Setup and context

1. **Check the machine.** `node "$PLUGIN/scripts/doctor.mjs" --client <slug>`. If Node
   packages are missing (this happens after every plugin update), run it with `--install`
   yourself and carry on. If a required key is not set, tell the user which NAME is missing
   and what it is for, and stop that part of the run only (see "When something is not set
   up"). Do not ask the user to run commands.
2. **Read the project, once.** `brand.yaml` in full, then `voice.md`. Then the method:
   `$PLUGIN/rules/content-direction.md`, `outlier-remix.md`, `captions.md`, `clips.md`,
   `designed-posts.md`, `posting.md`. These are the rules for this run; where the project file sets a number or
   a name, the project wins.
3. **Read the memory.** The ledger (`paths.ledger`): every watched video, every angle
   covered, every moment clipped, everything posted. Do not watch, research or clip any of
   it again. Clip repeats are judged per MOMENT (`source id @ timestamp`), never per
   recording. The ledger is incomplete by nature: when the owner says something was
   already used, believe them and log it. Then the research archive, the competitor watch
   and the caption swipe file (read at least ten swipe rows before writing any caption).
   Read the ledger's "What worked" section so real results shape what gets made.
4. **Make the week's folder** (`WEEK`) and the clips folder in the cache.
5. **Clean up old hosted media:** `node "$PLUGIN/scripts/supabase-gc.mjs"` (skip in test
   mode and when the storage keys are not set).
6. **Trial reels that have come due:** `node "$PLUGIN/scripts/trial-ladder.mjs" tick --client <slug>`
   (skip in test mode). It books nothing unless the project has `trials.enabled: true`, so
   it is safe to run every time. Put its last line in the final report.
7. **Carry the client's constraints through everything:** the house rules and banned
   phrases in `voice`, `audience.never`, `content.avoid`, `brand.colors.never`, the one
   watermark, real events only.

## Phase 1: Research (run the parts in parallel, write `WEEK/research-brief.md`)

Use the research tools this session has. WebSearch and WebFetch always work. If a tool for
YouTube or Instagram data is connected, use it for real numbers; if not, say in the brief
which numbers are missing. Never pass off a guess as a measurement.

**1a. Competitors: the real people, across platforms.** For each entry in
`sources.competitors`, pull their ACTUAL recent posts (their own channel and profile,
never generic search results): this week's uploads, what is winning for them by plays, and
the format and the HOW (talking head, split screen, a prop, an aphorism). Record each
competitor's top three captions word for word, with plays and length, as new rows in the
caption swipe file, and write a two line "Caption read" into the brief. Per competitor:
their theme this week, what is working and how, and the gap the client can own. Say which
you actually watched and which you only skimmed.

**1a2. Outliers: what is winning at 5 times the usual.** Follow `rules/outlier-remix.md`.
Find short videos in the client's field, from the last 30 days, at 5 times or more their
own creator's median views. Use a connected tool for the numbers when there is one;
otherwise read each competitor's profile and compare this month's posts with their usual
views. If the session cannot read view counts at all, write "outliers skipped: no view
data" in the brief and go on. Keep about six the client could honestly say, mixing
shapes, and break each into topic, format, text hook, verbal hook, visual hook and loop.
Mark a shape or topic seen twice as a pattern. Then for each one search the catalogs for
a moment the client has said on camera and add the best match to the clip candidates
with its `outlierRef`. Write them in the brief under `## Outliers` with what each one
borrows, the match or "no on camera match". When the project banks short scripts, the
top three become `shortsScripts[]` built on something the client has really said.
Also write down the client's OWN outliers (the ledger's "What worked" plus any numbers
you can read): each gets one remake in this batch, in a different format.

**1b. Trends, two layers.**
- In the client's field: seed from `content.search_seeds` and the pillars. In a reach
  heavy mix seed from stories, mistakes, opinions and the interests first.
- Wider: the business and cultural shifts moving right now. Always show these on the gate
  with what is moving, who is riding it and how, even when the client will not ride them.
- Mark each trend NEW or RECURRING against the research archive.

**1c. News to build on.** Search this week's news in the client's field AND in their
personal interests (`content.interests`, `sources.outlets`): that is where the best hooks
live. For the three to five strongest stories go five layers deep: the full story, the
human story (read whole interviews), the public reaction, a contrasting example, an
unexpected connection. Headlines are not content. Collect real public comments for quote
cards, credited honestly; never invent one.

**1d. The newsletter.** WebFetch `sources.newsletter.archive_url`; pull this week's issues
(title, date, central argument, quotable lines, numbers). Skip issues the ledger already
lists.

**1e. The podcast: search the WHOLE backlog.** (Skip when the project has no
`sources.podcast`.)
- Refresh the catalog: `node "$PLUGIN/scripts/catalog-episodes.mjs" build --client <slug>`.
- Tag what is new: `catalog-episodes.mjs ready --client <slug> --json` lists episodes with
  a transcript and no tags. For each, read the transcript and write
  `<paths.tags>/podcast/<recording_id>.json`:
  `{ "topic", "keywords": [], "pillars": [], "moments": [{ "start": "mm:ss", "end": "mm:ss", "title", "why", "pillar" }] }`.
  Moments are things the HOST says, not a guest or co host. Then
  `build --no-download` to fold the tags in. A first run on a long backlog is a lot of
  reading: fan it out to helpers, a few episodes each.
- Search the catalog note for this week's themes and read the matching episode blocks.
  Pick the strongest moments that fit. They can come from any episode, however old.
- Prefer episodes marked ✂️ (the video can be cut now). 🗄️ means Riverside has archived
  the raw video: the moment is still good for a designed post or a quote, but do not burn
  time trying to cut it. The mark can be stale: probe the episodes you actually want with
  `riverside.mjs signed-url <id> --client <slug>`. Zero podcast clips from a deep backlog
  is a failure of the search, not a result.

**1f. Recorded calls: search the whole backlog the same way.** (Skip when the project has
no `sources.coaching`.) `catalog-coaching.mjs build`, tag what `ready` lists into
`<paths.tags>/coaching/<video_id>.json` (same shape), `build --no-download`, then search.
Calls with no transcript: `catalog-coaching.mjs whisper-backfill --client <slug>`. When
the source is `private: true`, follow "Private calls" in `rules/clips.md` from the first
note you take: the host's lesson only, no member names anywhere.

**1g. Actually WATCH the standout videos.** From 1a to 1c pick the two to four videos
worth building on. For each, get what it really says before writing ideas off it: use a
video watching skill if one is installed, otherwise fetch the transcript. In the brief
note the real hook, the core claim, what worked, and the angle the client can take or
counter. Skip anything in the ledger's "Watched videos" table and add each new one to it.

**Then write the brief:** the mix line first (`Mix: 3 reach to 1 core`), "What worked last
time" from the ledger, the trends with NEW or RECURRING, the competitor read, the caption
read, the stories with their sources as links, the newsletter issues, the clip candidates
(about twice as many as needed), and four to six lines of "Recurring and emerging
patterns". Add a dated entry to the research archive and a dated line per competitor to
the competitor watch.

## Review gates (how both work)

Both checkpoints are a page in the browser, not a list in chat.

1. `node "$PLUGIN/scripts/gate.mjs" init <gateDir>`, write `<gateDir>/data.json`, copy any
   local files the cards show into the gate folder (relative paths).
2. `node "$PLUGIN/scripts/gate.mjs" check <gateDir> --client <slug>` until it passes. At the
   second gate this is where the clip length ceiling, the scorecard gates and the caption
   rules are enforced. **Fix the creative, never the check.**
3. Start the server in the background and open the page:
   `node "$PLUGIN/scripts/review-server.mjs" <gateDir> --port 7842` then
   `open http://localhost:7842/`. Tell the user the gate is open and what to do on it.
4. Wait for the submit, in the background, so you are told when it lands:
   `until [ -f "<gateDir>/selections.json" ]; do sleep 3; done`
5. `node "$PLUGIN/scripts/gate.mjs" read <gateDir> --json`, stop the server, and act ONLY
   on what it lists as approved. Edited captions, channels, magnets and notes are used
   exactly as written. **Undecided is not approved.** `fromPage: true` means the review
   page stamped the file when it was submitted; `week-push.mjs` schedules nothing from a
   file without that stamp.

**If the user approves in chat instead of on the page** ("approved, go ahead"), that never
means all of them. `gate.mjs read` exits with "NO SELECTIONS": ask which numbers were
approved and which were rejected, and wait for the answer. The better fix is to have them
submit the page. Only when they then name the exact ones may you write `selections.json`
by hand and run `week-push.mjs` with `--allow-chat-approval`.

**Straight through.** When the run is started with `straight`, Gate 1 is not served: pick
the directions yourself by the Gate 1 rules, write the slate you would have shown into the
brief under "Directions chosen (straight through)" with the reason for each, produce
everything, and stop only at Gate 2.

## Auto mode (the run that starts by itself)

`week-auto.mjs` can watch a client's calendar and start this command without a person
when the schedule runs low (`auto.enabled: true` in the project, and the job installed
with `week-auto.mjs install --client <slug>`). The owner gets a notification with the
review link, decides on the page, and only then is anything scheduled.

When the prompt ends with `RUN MODE: auto <mode>`, no one is at the keyboard: **never ask
a question** (decide by the rules and write each decision and its reason into the hub
note under `## Decided without asking`), never open a browser, never start
`review-server.mjs`, never wait on a page. The prompt names the client, the run date and
the `Review folder:`. Follow the one mode named:

- **`auto produce`**: straight through. Phase 0 to Phase 3.5 as written, no Gate 1. Build
  the Gate 2 folder at the `Review folder:` path exactly as Phase 4 says (`gate.mjs init`,
  `data.json`, every asset copied in, `qc-report.md`). Run
  `node "$PLUGIN/scripts/week-push.mjs" check <folder> --client <slug>` and fix the data
  until it prints PASS. Then write `<folder>/ready.json` = `{"at": "<now, ISO>",
  "creatives": <count>}` as the very last step and stop. Phase 5 does not run. If
  something cannot be made (a source is down, a key is missing), make everything else,
  say what is missing in `data.json` `note`, and still write `ready.json`: a short batch
  the owner can review beats no batch.
- **`auto post`**: `<Review folder>/selections.json` must exist and `gate.mjs read` must
  show `fromPage: true`. If not, stop with a non zero exit and schedule nothing. Run
  Phase 5 on the approved items only, with `--after-last` on `week-push.mjs plan`, `dry`
  and `real`, so the new batch starts the day after the last post already scheduled and
  nothing already scheduled is moved. Then the rest of Phase 5 (archive, fixes written
  down, ledger, hub note). Do not make the fixes here.

A failed step is retried once by the watcher; after that the owner gets one notification
naming the step.

## Phase 2: Gate 1, research and directions (stop and wait)

Write `data.json` with `"mode": "research"`, `"client": "<name>"`, `"dateline": "Week of
<date>"` and:

- `synthesis[]`: four to six short strings, the "Recurring and emerging patterns" read,
  including one line on the mix.
- `trends[]`: `{ title, status: "new"|"recurring", detail, who, how, sources: [{ label, url }] }`.
- `competitors[]`: `{ name, channel, youtubeId | url, views, engagement, takeaway, gap }`
  for the videos you watched.
- `reading[]`: `{ label, url }`, the sources behind the brief.
- `directions[]`: a surplus slate of 12 to 16:
  `{ id, hook, format, source: { label, url? }, gold, angle, lane: "reach"|"core", pillar?, magnet?: { id, keyword } }`.
  `hook` is the client's take, in their voice, first person, able to stand alone. `gold`
  is the event's real numbers and proof. `angle` is why now and where their thinking is
  grounded. Write every direction under "The post is the person's thought" in
  `rules/content-direction.md`. `lane` is required; build the slate to `content.mix`.
- `phase`: `{ name: "Mix", ratio: "3 reach to 1 core" }`.
- `magnets[]`: `{ id, label, keyword }` for every entry in the project's `lead_magnets`,
  so each card gets a select. Tag a direction with `magnet` only when the fit is exact
  (its `fits` line); most directions carry none. Never a stretch.
- Optional bank (ideas kept for later, not produced this run), only when the project asks
  for them: `podcastTopics[]` (`{ topic, hook, summary, talkingPoints[], tension: { sideA,
  sideB, whatBothSkip }, questions[], links[] }`; a topic is a question a host would say
  out loud, never a headline), `youtubeIdeas[]` (`{ title, description }`),
  `shortsScripts[]` (`{ hook, script }`, about 150 to 200 spoken words).

Save the same slate as `WEEK/idea-slate.md`. Serve the gate and WAIT.

`selections.json` gives `approved: [{ id, note, magnet }]` and `rejected: [id]`. The
reviewer's magnet choice wins over the proposed one (`null` means none) and every creative
made from that direction inherits it. **Produce only approved directions, and treat each
one as a THEME that spawns several creatives** (see "Volume").

## Phase 3: Produce the approved directions

### 3a. Clips

Follow `rules/clips.md` exactly. In short, for every candidate moment:

1. **Verify before rendering.** Read the full transcript two minutes either side, fill the
   scorecard, pass the gates (completeness, understandability and editing 4 or more,
   confidence 75 or more, inside the length ceiling) or rescope or kill. Write
   `WEEK/clips/<slug>.scorecard.json`.
2. **Word time the range once** into a probe folder (`CACHE/probes/YYYY-MM-DD/`): pull
   the audio of the range with ffmpeg from a fresh signed link (`riverside.mjs signed-url`
   or `vimeo.mjs signed-url`; Riverside links live about a minute, so resolve and use at
   once), run `transcribe-words.mjs`, shift the times to media seconds.
3. **Write the hook**: for the bars look at most 6 words, their own words, digits for
   numbers, the aha in `*stars*`. It must pass the framework check. The renderer picks
   the line breaks itself (the aha stays on one line, no short word alone on the last
   line), so never force a break with shorter or padded wording.
   **Write a second hook, `hookAlt`,** for the same moment from a different angle, under
   the same rules; when the clip has an `outlierRef`, write it in that outlier's text hook
   shape (`rules/outlier-remix.md`, section 4). Put `hookAlt` in the batch plan only when
   the project has `trials.enabled: true`: the tight pass then also renders
   `<slug>-hookalt.mp4`, the version the hook trial reel uses.
4. **Write the batch plan** and run the tight pass, then the render script:
   `node "$PLUGIN/scripts/tight-edl.mjs" plan.json <probe dir> <CACHE/clips/date> render.sh --client <slug>`
   then `bash render.sh`. The tight pass is not optional: never render a clip straight
   from its scorecard windows. **The render script checks every finished clip for fillers
   and exits 3 with "FILLERS LEFT IN: ..." when one is still there** (and 1 when a render
   failed). That is a failed batch, not a warning: add the times it printed to that clip's
   cuts in the plan and run the tight pass again until the script ends with `TIGHT DONE`. Use `frame: "bars"` for a 16:9 source and the full frame
   keys for vertical footage (`clips.frame_16x9`, `clips.frame_vertical`).
5. **Check each finished clip** (layer 3 in `rules/clips.md`): frame 0, the last frame,
   the caption sidecar against the spliced transcript, the duration, the filler count
   after, the right person on screen. Fix and render again before anyone sees it.
6. **Write the caption** per `rules/captions.md`, a YouTube Short title (100 characters or
   fewer) and put both on the scorecard with `captionShape`, `duration`, `fillers`,
   `hookAlt` and, when it was matched to one, `outlierRef`.

If the Python environment is missing, `tight-edl.mjs --engine none` still cuts pauses and
written stutters but finds no ums. Say so in the report; do not present those clips as
filler free.

### 3b. Designed posts

Follow `rules/designed-posts.md`. Copy `$PLUGIN/templates/ig-batch.html` to
`WEEK/posts/index.html`, set the tokens from the project's `brand`, and build the batch:
single images, carousels and at least three animated text reels. For every piece write the
aha, then the words on the image, then the payoff phrase, then run the cold read with a
fresh subagent. Then:

`node "$PLUGIN/scripts/ig-render.mjs" WEEK/posts/index.html --client <slug> --check`
until it passes, then the same without `--check`, and LOOK at every file it writes.

Write each piece's caption per `rules/captions.md`. A piece that came from a tagged
direction carries exactly one keyword sentence from that magnet's `cta_lines`, after the
body, rotated so no two posts this week share a line. Never a link in an Instagram
caption.

## Phase 3.5: Creative check (required, before Gate 2)

Read `rules/designed-posts.md` and `voice.md` again, then check EVERY creative. Do not
ship one that fails.

1. **One watermark, and no headline about the person.** Exactly one watermark per designed
   post, and never a name card, a tagline about them or an avatar byline.
2. **No machine sounding hooks or captions.** Read every hook and caption aloud. Kill mic
   drops and matched pairs written for effect. Rewrite captions by the five checks. If it
   could be anyone in the client's field, rewrite it from something they said.
3. **Several animated reels**, at least three from a full run, each truly moving
   (`ig-render.mjs` fails a reel that does not).
4. **Shape variety.** Not all square; reels 9:16.
5. **No format or slide labels on the image.**
6. **Captions by the shape menu and the mix.** Every caption declares a `captionShape`; at
   least four shapes in the batch; about a third each short, medium and explainer; at most
   one story; hashtags none or up to three on their own line; none recaps its creative.
7. **Clips: the right person on camera, ends on the resolution, captions in sync.**
8. **Clip length and frame 0.** Every clip inside the ceiling except the one flagged long
   clip; frame 0 shows the hook. List each clip's duration and the average.
9. **The tight cut held.** Fillers after the cut: 0 on every clip, or the flagged ones
   named.
10. **The cold read passed** for every designed post.
11. **Nothing private**: no member names or personal details from a private source.
12. **Nothing repeated** from the ledger.

Fix everything that fails, THEN write the filled checklist as `qc-report.md` in the Gate 2
folder (`gate.mjs check` refuses a creative gate without it), THEN build Gate 2.

## Phase 4: Gate 2, creatives (stop and wait)

Copy each finished creative into the gate folder and write `data.json` with
`"mode": "creative"`, `"client"`, `"dateline"`, `"channels"` (the project's channel
names), `"clipMaxSeconds"`, the same `magnets[]` as Gate 1, an optional `"note"` to the
reviewer (anything out of balance, anything that fell back), and `creatives[]`:

`{ id, kind: "clip"|"reel"|"ig-carousel"|"ig-image", assets: [relative paths], label, hook?, caption, captionShape, lane, source: { label, url? }, channel, magnet?: { id, keyword }, duration?, ytTitle?, scorecard?: { c, u, e, conf }, fillers?: { cut, after }, hookAlt?, hookAltFile?, outlierRef?, remakeOf?, long?, long_why?, proposedSlot? }`

- `ytTitle` is required on every clip when YouTube is one of the project's clip channels.
- `hookAltFile` is the full path of `<slug>-hookalt.mp4` when the tight pass rendered one
  (only with trial reels on). `outlierRef` is the outlier a clip was matched to;
  `remakeOf` is the id of the client's own post a remake came from. Say both on the card's
  `label` so the reviewer knows what they are looking at.
- The files in `assets` are the ones that get posted, so copy the full quality file in,
  not a preview. (A creative may name `fullFile` instead when the page shows a smaller
  copy.)

- `kind` is strict: an animated text reel is always `"reel"`, never `"clip"`.
- `duration` and `scorecard` are required on every clip (the card shows
  `0:27 · C5 · U4 · E4 · 86%`).
- **No posting times at this gate.** The calendar is built in Phase 5 from what gets
  approved. `proposedSlot` is only ever the words `DRAFT · post anytime` on an extra.
- When you made two versions of one creative for the reviewer to choose from, give it
  `variants: [{ label, file }, { label, file }]`; the pick comes back with the approval.

Each card has three decisions: **Approve**, **Fix** (hold it with a note; nothing of it is
posted) and **Reject**. Caption typos are fixed right on the card and approved; Fix is for
anything that needs a new render.

Serve the gate and WAIT. `selections.json` gives
`approved: [{ id, caption, channel, magnet, pick? }]`, `fixes: [{ id, note, ... }]` and
`rejected: [id]`.

## Phase 5: Schedule, archive, record (approved creatives only)

**Read the picks first.** `gate.mjs read <gate2Dir> --json`. No file means stop and ask
(see "Review gates"). Read `rules/posting.md` again before pushing anything.

Scheduling is one script. Do not build a calendar by hand and do not call
`buffer-push.mjs` post by post.

1. **Plan.** `node "$PLUGIN/scripts/week-push.mjs" plan <gate2Dir> --client <slug>`
   (add `--max-days N` to keep the scheduled run to N days and turn the rest into extras;
   add `--after-last` only in auto mode). It reads what Buffer already holds, starts
   tomorrow, steps over days that are taken and skip days, follows the project's order,
   applies the keyword rules and writes each channel's text. Show the calendar it prints
   to the user in a few lines, with every keyword it dropped and every note.
   If it refuses because the picks were not submitted from the page, that is the rule
   working: see "Review gates".
2. **Dry run.** The same command with `dry`. Every Buffer call is checked and nothing is
   created. Fix whatever fails (a missing file, a missing YouTube title, a link in an
   Instagram caption) in the gate data, never in the script, and run it again.
3. **Book it.** The same command with `real`. It refuses unless the dry run of this exact
   plan was clean. It records every Buffer post id in
   `<gate2Dir>/push-results-real.json`, reads Buffer back to prove each post is there,
   and, when the project has trial reels on, books each clip's first trial. If it stops
   part way, run `real` again: it books only what is not booked yet and never makes a
   second copy.
4. **Stale leftovers.** When `plan` showed posts from an earlier run still scheduled, name
   them in the final report with their dates. Do not move or delete them unless asked.
5. **Archive every approved creative** (clips, images, reel files):
   `node "$PLUGIN/scripts/drive-archive.mjs" <file> --client <slug>`, run from the file's
   own folder. Keep each link with its post. When the archive is not set up, keep the
   files in the cache and say where they are.
6. **Write the fixes down.** For every entry in `fixes`, add a "Needs a fix" section to
   the hub note with the id, the reviewer's note, the files and the exact command that
   rebuilds it. Push nothing of them. Offer to fix them in a fresh session.
7. **Update the ledger** from `push-plan.json` and `push-results-real.json` in the gate
   folder: a "Posted and drafted" row per creative (time, channel, format,
   source, keyword or none, archive link, Buffer id, status), every angle covered, every
   moment clipped, every video watched.
8. **Write the hub note** `WEEK/hub.md`: links to the brief, the slate, the calendar, the
   archive links, what needs a fix.

Tell the user plainly what will publish by itself and when, what is waiting for them as a
reminder post (they finish those on their phone, for example to add music), and what sits
in drafts.

## Test mode

When started with `test`: do everything above EXCEPT nothing leaves this machine. Run
`week-push.mjs plan` and `dry` only, never `real` (the dry run checks every call and
creates nothing), skip the trial reel tick, skip `supabase-gc.mjs`, run `drive-archive.mjs` with `--dry-run`, and
do not add "Posted and drafted" rows to the ledger. Both gates still run, the calendar is
still built and the keyword rules are still applied, so a test run proves them. Say in the
final report that it was a test and nothing was scheduled.

## When something is not set up

Carry on with what works and say plainly what was skipped and the one line fix.

- No Riverside key or no podcast in the project: no podcast clips.
- No Vimeo token or no calls in the project: no call clips.
- No OpenAI key: no word timing, so no clips with captions. Stop the clip phase and say so.
- No storage keys: clips and images cannot be hosted, so only text only posts can reach
  Buffer. Finish Gate 2, keep the files in the cache, and say what is missing.
- No Buffer key: finish Gate 2, print the calendar, schedule nothing.
- No Drive archive: keep the files in the cache.

## Final report (short, in chat; the detail is in the hub note)

- One line per creative: kind, source, lane, where it is scheduled or that it is a draft.
- Clips: each duration and the average; the one long clip and why; fillers cut and left;
  confirmation that frame 0 was checked on every clip.
- Captions: the shape spread against the mix.
- The slate: the approved lane mix against the project's mix.
- What publishes by itself and when; what needs the owner's hands; what is in drafts.
- Keywords: which posts carry which, and every one dropped by the rules.
- Trial reels, when they are on: how many were booked and which steps were skipped and why.
- Outliers: which clips were matched to one, and any remake of the client's own.
- Posts from earlier runs that are still scheduled, with their dates.
- What needs a fix.
- What was skipped and the one line fix for each.
- What was added to the ledger.

## Volume

**Each approved direction is a theme that spawns several creatives, not one post.** Aim
for the project's `clips.per_week` clips (7 by default) and `clips.text_per_week` designed
posts (4), so the week runs the calendar order with real extras. Mine the catalogs hard:
a long backlog holds hundreds of unused moments, so three clips from it means the search
was too shallow. The best fit creatives are scheduled; the extras become a library of
drafts the owner can post whenever.
