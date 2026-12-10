---
description: Run one brand's whole week of social media. Research, approve directions in the browser, make clips, designed posts, text posts and the long video with its thumbnails, approve every creative in the browser, then schedule only the approved ones and record them.
argument-hint: "<client slug> [straight] [test]"
---

# /social-week

One pass through every module: research, **Gate 1** (directions), make the creatives,
**Gate 2** (every creative), schedule what was approved, archive and record it. The goal is
a surplus of ready to post options, not a bare minimum.

Arguments: `$ARGUMENTS`

- First word: the client's slug (their project folder). Missing: list the folders in the
  projects home and ask. Never guess.
- `straight` skips Gate 1 (see "Straight through"). Gate 2 is never skipped.
- `test` touches nothing outside this machine (see "Test mode").

Everything about the client comes from their project folder. **Never fill a gap from
memory or from another client's project.** A missing field: ask once, then write the
answer into the project file.

## Where things are

- `PLUGIN` = `${CLAUDE_PLUGIN_ROOT}`. Empty: use the folder holding `scripts/doctor.mjs`
  under `~/.claude/plugins/`.
- `PROJECT` = `~/PublicistHome/projects/<slug>/` (or under `PUBLICIST_HOME`): `brand.yaml`,
  `voice.md`, the ledger, the research files. `$PLUGIN/projects/example/` shows every field;
  each module's extra fields are in `$PLUGIN/projects/example/brand.yaml` (one block per module).
- `WEEK` = `node "$PLUGIN/modules/research/research-brief.mjs" where --client <slug>`
  (`PROJECT/<paths.output>/YYYY-MM-DD/`): the brief, the slate, scorecards, the hub note.
- `CACHE` = `~/.cache/publicist/<slug>/`: transcripts, clips (`CACHE/clips/YYYY-MM-DD/`),
  designed posts (`CACHE/posts/YYYY-MM-DD/`), long form jobs (`CACHE/long-form/<job>/`),
  the gates (`CACHE/gates/YYYY-MM-DD-gate1`, `-gate2`). Heavy files never go in `PROJECT`.
- Keys live in `~/.config/publicist/.env`. **Never print a key or an id, never write one
  into the project folder or the chat.**
- Every script takes `--client <slug>` and `--help`. The method for each step is in the
  doc named beside it; read it before that step's first use in a session.

## Every module is optional

Run a step only when the brand has it on and what it needs is there. Otherwise skip it in
one line, carry on, and list it in the final report with its one line fix. Never stop the
whole run for one missing piece.

| Step | On when | Without it |
|---|---|---|
| Podcast clips | `sources.podcast` and `RIVERSIDE_API_KEY` | no podcast clips |
| Call clips | `sources.coaching` and `VIMEO_ACCESS_TOKEN` | no call clips |
| Footage clips | `library.roots` and a built catalog (`footage.mjs stats`) | catalogs only |
| Word timing (all clips) | `OPENAI_API_KEY` or `GROQ_API_KEY` | no captioned clips: skip 3a |
| Designed posts | always (no keys) | |
| Text posts | `channels.linkedin`, `twitter` or `threads` and `text_posts.<platform>.enabled` | none |
| Long video and thumbnails | a long recording this week (3d) | none |
| Voice pass | `voice.md`, or a served model (`voice.mjs status`) | captions written by the rules only |
| Podcast radar cards | a podradar board exists | none |
| Trial reels | `modules.trials: true` and the Instagram keys | none |
| YouTube publish | `publish.youtube` and a saved sign in (`youtube.mjs whoami`) | the long video stays approved and unposted |
| Funnel record | `lead_magnets` | none |
| Hosting (Supabase storage) | the storage keys | only text posts reach Buffer |
| Buffer | `BUFFER_API_KEY` | finish Gate 2, print the calendar, book nothing |
| Drive archive | `archive.drive_folder_env` | files stay in `CACHE` |
| GPU box | `GPU_HOST` (`lib/gpu.mjs`) | the modules use their own fallbacks; say which ran |

---

## Phase 0: Setup and context

1. `node "$PLUGIN/scripts/doctor.mjs" --client <slug>`. Missing Node packages: run it with
   `--install` yourself. Note every missing key NAME and the GPU box state for the table
   above. Never ask the user to run a command.
2. Read `brand.yaml` in full, then `voice.md`, then `$PLUGIN/rules.md` (Content direction, Outlier Remix,
   Captions, The clip recipe, Designed posts, Posting and channel rules). Where
   the project sets a number or a name, the project wins.
3. Read the memory: the ledger (`paths.ledger`; never watch, research or clip any of it
   again; clip repeats are judged per MOMENT, `source id @ timestamp`; when the owner says
   something was used, believe them and log it), its "What worked" section, the research
   archive, the competitor watch, and at least ten rows of the caption swipe file.
4. Make `WEEK` and the cache folders.
5. Not in test mode: `node "$PLUGIN/scripts/supabase-gc.mjs"` (when storage is set) and
   `node "$PLUGIN/modules/loops/trial-ladder.mjs" tick --client <slug>` (books nothing
   unless trials are on; put its last line in the final report).
6. Carry through everything: the house rules and banned phrases in `voice`,
   `audience.never`, `content.avoid`, `brand.colors.never`, the one watermark, real events
   only.

## Phase 1: Research

**Reuse a fresh brief first.**
`node "$PLUGIN/modules/research/research-brief.mjs" status --client <slug> --max-age-days 3`.
Exit 0: read the brief it names, skip to "Add to the brief". Exit 2: research now.

**Research now** by `$PLUGIN/commands/research.md` step 2, method
`$PLUGIN/modules/research/rules.md` (its research part), in parallel where the session can:

- **1a** competitors (`/research` 2a); **1a2** outliers by `rules.md`, Outlier Remix (2b);
  **1b** trends (2c) with the boards:
  `node "$PLUGIN/modules/research/research-brief.mjs" boards --client <slug>`, pasted into
  the brief's "Boards" section; **1c** news five layers deep (2d); **1d** the newsletter
  (2e); **1g** watch the standouts (2g).
- **1e Podcast catalog** (podcast on):
  `node "$PLUGIN/scripts/catalog-episodes.mjs" build --client <slug>`, then
  `catalog-episodes.mjs ready --client <slug> --json` lists episodes with a transcript and no
  tags. For each, read the transcript and write `<paths.tags>/podcast/<recording_id>.json`:
  `{ "topic", "keywords": [], "pillars": [], "moments": [{ "start": "mm:ss", "end": "mm:ss", "title", "why", "pillar" }] }`
  (moments the HOST says). Then `build --no-download --client <slug>`. A long backlog: fan
  the reading out to helpers. Search the catalog for this week's themes across every
  episode. Prefer ✂️ (cuttable now); 🗄️ (raw video archived) is fine for a designed post or
  a quote. Probe the ones you want with `node "$PLUGIN/scripts/riverside.mjs" signed-url <id> --client <slug>`.
  Zero podcast clips from a deep backlog is a failed search, not a result.
- **1f Call catalog** (calls on): the same with `catalog-coaching.mjs` (`build`, `ready`,
  tags in `<paths.tags>/coaching/<video_id>.json`, `build --no-download`), and
  `catalog-coaching.mjs whisper-backfill --client <slug>` for calls with no transcript.
  `private: true`: follow "Private calls" in `rules.md` (The clip recipe) from the first note.

Then write `WEEK/research-brief.md` (order in the method) and run
`node "$PLUGIN/modules/research/research-brief.mjs" check "WEEK/research-brief.md"` until it
passes. Add a dated entry to `paths.research_archive` and a dated line per competitor to
`paths.competitor_watch`.

**Add to the brief** (fresh or reused):

- **Podcast radar cards:**
  `node "$PLUGIN/modules/research/podradar-state.mjs" export-week --n 4 --client <slug>`
  (add `--dry-run` in test mode). Fold the cards in as `podcastTopics[]` candidates.
- **Outliers:** each one in the brief's `## Outliers` gets a search for a moment the client
  has said on camera; the best match joins the clip candidates with its `outlierRef`. The
  client's own outliers (ledger "What worked") each get one remake in a different format.
- **The media library:** for each theme,
  `node "$PLUGIN/modules/library/search.mjs" "<theme>" --client <slug> --json` (footage,
  podcast and call moments together). Add the best fits to the clip candidates with file
  and minutes.
- The clip candidates: about twice as many as the week needs.

## Review gates (how both work)

1. `node "$PLUGIN/scripts/gate.mjs" init <gateDir>`, write `<gateDir>/data.json`, copy every
   local file a card shows into the gate folder (relative paths).
2. `node "$PLUGIN/scripts/gate.mjs" check <gateDir> --client <slug>` until it passes. **Fix
   the creative, never the check.**
3. `node "$PLUGIN/scripts/review-server.mjs" <gateDir> --port 7842` in the background, then
   `open http://localhost:7842/`. Tell the user what to do on the page.
4. Wait in the background: `until [ -f "<gateDir>/selections.json" ]; do sleep 3; done`
5. `node "$PLUGIN/scripts/gate.mjs" read <gateDir> --json`, stop the server, act ONLY on
   what it lists as approved. Edited captions, channels, magnets and notes are used exactly
   as written. **Undecided is not approved.** `fromPage: true` is the page's signed stamp;
   no poster sends anything from a file without it.

**Approval in chat** ("approved, go ahead") never means all of them. `gate.mjs read` exits
with "NO SELECTIONS": ask which were approved and which rejected, and wait. Better, have
them submit the page. Only when they name the exact ones may you write `selections.json` by
hand and pass `--allow-chat-approval` to the posters.

**Straight through.** With `straight`, Gate 1 is not served: pick the directions by the
Gate 1 rules, write the slate into the brief under "Directions chosen (straight through)"
with a reason each, produce everything, stop only at Gate 2.

## Auto mode (the run that starts by itself)

`scripts/week-auto.mjs` starts this command when the schedule runs low
(`modules.auto: true`, job installed). When the prompt ends with `RUN MODE: auto <mode>`, no
one is at the keyboard: **never ask a question** (decide by the rules, write each decision
and its reason into the hub note under `## Decided without asking`), never open a browser,
never start `review-server.mjs`, never wait on a page. The prompt names the client, the run
date and the `Review folder:`.

- **`auto produce`**: straight through, Phase 0 to Phase 3.5, no Gate 1. Build Gate 2 at
  the `Review folder:` path exactly as Phase 4 says. Run
  `node "$PLUGIN/scripts/week-push.mjs" check <folder> --client <slug>` (and
  `modules/text-posts/push.mjs check` when there are text posts) until PASS. Then write
  `<folder>/ready.json` = `{"at": "<now, ISO>", "creatives": <count>}` as the very last
  step and stop. Something that cannot be made: make the rest, say what is missing in
  `data.json` `note`, still write `ready.json`.
- **`auto post`**: `<Review folder>/selections.json` must exist and `gate.mjs read` must
  show `fromPage: true`; if not, exit non zero and schedule nothing. Run Phase 5 on the
  approved items only, with `--after-last` on every `week-push.mjs` call. Do not make the
  fixes here.

The watcher retries a failed step once, then notifies the owner naming the step.

## Phase 2: Gate 1, directions (stop and wait)

`data.json`: `"mode": "research"`, `"client": "<name>"`, `"dateline": "Week of <date>"`, and:

- `synthesis[]`: four to six strings, the "Recurring and emerging patterns" read, one on the mix.
- `trends[]`: `{ title, status: "new"|"recurring", detail, who, how, sources: [{ label, url }] }`.
- `competitors[]`: `{ name, channel, youtubeId | url, views, engagement, takeaway, gap }` for videos watched.
- `reading[]`: `{ label, url }`.
- `directions[]`, 12 to 16:
  `{ id, hook, format, source: { label, url? }, gold, angle, lane: "reach"|"core", pillar?, magnet?: { id, keyword } }`.
  `hook` is the client's take, first person, standing alone; `gold` the real numbers and
  proof; `angle` why now. Write each under "The post is the person's thought" in
  `rules.md` (Content direction). Build the slate to `content.mix`.
- `phase`: `{ name: "Mix", ratio: "3 reach to 1 core" }`.
- `magnets[]`: `{ id, label, keyword }` per `lead_magnets` entry. Tag a direction only on an
  exact `fits` match; most carry none.
- Optional banks, when the project asks: `podcastTopics[]` (`{ topic, hook, summary, talkingPoints[], tension: { sideA, sideB, whatBothSkip }, questions[], links[] }`,
  a question a host would say out loud), `youtubeIdeas[]` (`{ title, description }`),
  `shortsScripts[]` (`{ hook, script }`, 150 to 200 spoken words, built on something the
  client really said).

Save the slate as `WEEK/idea-slate.md`. Serve the gate and WAIT. `selections.json` gives
`approved: [{ id, note, magnet }]` and `rejected: [id]`; the reviewer's magnet wins
(`null` means none) and every creative from that direction inherits it. **Produce only
approved directions, each a THEME that spawns several creatives** (see "Volume").

## Phase 3: Make the approved directions

**The voice pass** (any words written in the person's voice that are not their own
transcript: captions, text post bodies, designed post words, the long video description).
Collect them in one file, `## <id>` above each piece (ids like `c01`), then
`node "$PLUGIN/modules/voice/voice.mjs" revoice WEEK/words-<step>.md --client <slug>`. Use
the `.voice.md` it writes; read `.voice.md.check.json` and send any "not checked" piece to
a human read (say so on its card's `label`). Then run every caption through
`node "$PLUGIN/scripts/caption-lint.mjs" --text "..." --shape <shape> --client <slug>`
(or on a whole batch file). Hooks taken from the transcript are already their words: no
revoice.

### 3a. Clips

Method: `rules.md` (The clip recipe), `$PLUGIN/docs/short-form.md`. For every candidate moment:

1. **Verify before rendering.** Read the transcript two minutes either side, fill the
   scorecard, pass the gates (completeness, understandability, editing 4 or more,
   confidence 75 or more, inside the length ceiling) or rescope or kill. Write
   `WEEK/clips/<slug>.scorecard.json`.
2. **Hook:** on the bars look at most 6 words, their own words, digits for numbers, the aha
   in `*stars*`, passing the framework check; never force a line break. Also `hookAlt`, a
   second angle (an outlier's text hook shape when the clip has an `outlierRef`); it goes in
   the batch plan only with trials on, which renders `<slug>-hookalt.mp4`.
3. **Render**, by source:
   - **Podcast and call moments (the batch):** word time each range once into
     `CACHE/probes/YYYY-MM-DD/` (audio by ffmpeg from a fresh `node "$PLUGIN/scripts/riverside.mjs" signed-url <id> --client <slug>`
     or `vimeo.mjs signed-url`, used at once; `scripts/transcribe-words.mjs`; times shifted to media
     seconds). Then
     `node "$PLUGIN/scripts/tight-edl.mjs" plan.json <probe dir> <CACHE/clips/date> render.sh --client <slug>`
     and `bash render.sh` (it renders each clip with `coaching-clip.mjs` and
     `clip-master.mjs`). Exit 3 "FILLERS LEFT IN": add the printed times to that clip's cuts
     and run the tight pass again until `TIGHT DONE`. `frame: "bars"` for 16:9,
     `clips.frame_vertical` for vertical. No Python environment: `--engine none` cuts pauses
     only; say the clips are not filler checked.
   - **Library footage, vertical takes, or a moment that needs proof cards:** the `/clip`
     flow (`$PLUGIN/commands/clip.md`, steps 1 to 3):
     `node "$PLUGIN/modules/short-form/clip-run.mjs" --client <slug> --src <file|riverside:<id>|vimeo:<id>> --from <mm:ss> --to <mm:ss> --hook "<hook>" --out-dir <CACHE/clips/date>`
     (proof cards: `node "$PLUGIN/modules/short-form/proof-pack.mjs" <brief.json> --out <pack dir> --client <slug>` first, then `--pack <pack dir>/pack.json`). Changes re render with
     `node "$PLUGIN/modules/studio/render.mjs" <slug>.edit.json --out <slug>.mp4 --master --client <slug>`.
     Two people on the recording:
     `node "$PLUGIN/modules/short-form/who-talks.mjs" <recording id> --from <t> --to <t> --client <slug>` first; never clip the other person.
   - **Fallback** (Reel Studio cannot run):
     `node "$PLUGIN/scripts/podcast-clip.mjs" --recording <id> --start <t> --dur <sec> --client <slug> --out <file>`
     (plain cut, sentence captions). Say which clips fell back.
4. **Check each clip** (layer 3 in `rules.md`, The clip recipe): frame 0 shows the hook, the last
   frame is the person, captions match the spliced transcript, duration, fillers after, the
   right person on screen. Fix and render again before anyone sees it.
5. **Caption** per `rules.md`, Captions (voice pass), a YouTube Short title of 100
   characters or fewer, and on the scorecard: `captionShape`, `duration`, `fillers`,
   `hookAlt`, `outlierRef`.

### 3b. Designed posts

The `/posts` designed post steps (`$PLUGIN/commands/posts.md`), with
`BATCH` = `CACHE/posts/YYYY-MM-DD/`. Method: `$PLUGIN/modules/design/rules.md`. Single images,
carousels and at least three text reels.

1. Write `BATCH/concepts.json` (start from `$PLUGIN/modules/design/examples/concepts.json`):
   per piece the `aha`, the words, the `payoff`, a `look` from `design.looks`, a real
   visual, the `caption` and `captionShape` (voice pass). A piece from a tagged direction
   carries exactly one keyword sentence from that magnet's `cta_lines`, rotated, within
   `funnel.rotation`. Never a link in an Instagram caption.
2. `node "$PLUGIN/modules/design/fonts.mjs" fetch --client <slug>` (once), then
   `node "$PLUGIN/modules/design/build.mjs" BATCH --client <slug>`,
   `node "$PLUGIN/modules/design/lint.mjs" BATCH --client <slug> --no-cold-read` and
   `node "$PLUGIN/scripts/caption-lint.mjs" BATCH/concepts.json --client <slug>`.
3. The cold read: `node "$PLUGIN/modules/design/cold-read.mjs" BATCH prompt`, a NEW subagent
   given only that prompt, its reply saved as `BATCH/cold-read-reply.json`, then
   `node "$PLUGIN/modules/design/cold-read.mjs" BATCH judge BATCH/cold-read-reply.json`. Rewrite failures, at most three
   rounds, then drop the piece.
4. `node "$PLUGIN/modules/design/lint.mjs" BATCH --client <slug>`, then
   `node "$PLUGIN/scripts/ig-render.mjs" BATCH/index.html --client <slug>`.
5. Look at every file: `node "$PLUGIN/modules/design/phone.mjs" BATCH/render` and
   `node "$PLUGIN/modules/design/frames.mjs" BATCH/render/<id>.mp4` per reel. Fix and render again.

### 3c. Text posts (LinkedIn, X, Threads)

Method: `$PLUGIN/modules/text-posts/rules.md`. From the approved themes, write
the platform's share of `text_posts.<platform>.per_week` as Gate 2 cards: `kind`
(`li-text`, `li-doc`, `x-text`, `x-thread`, `th-text` and the rest), `caption`,
`source: { label }`, `voice` (`transcript`, `model` or `owner`), and the files a kind
needs. A LinkedIn deck (`li-doc`) is the week's carousel laid out again as 7 to 10 tall
pages. Words not taken from a transcript get the voice pass (`voice: model`). Never write
it by hand and call it theirs.

### 3d. The long video and its thumbnails

Run only when there is a long recording this week: footage the owner named, a take
`node "$PLUGIN/modules/publish/intake.mjs" status --client <slug>` handed on, or a finished
job in `CACHE/long-form/` whose video is not in
`node "$PLUGIN/modules/publish/youtube.mjs" list --client <slug>`.

1. A new recording: the `/long-video` steps (`$PLUGIN/commands/long-video.md`):
   `node "$PLUGIN/modules/long-form/run.mjs" <footage...> --client <slug> --plan-only`, read
   `edit.long.json`, then `node "$PLUGIN/modules/long-form/run.mjs" --job <id> --client <slug>`.
   It can run for hours: start it in the background as soon as the week starts, not at
   Gate 2. Its extras step makes the six thumbnails.
2. Thumbnails missing or rejected by eye:
   `node "$PLUGIN/modules/thumbnails/thumbs.mjs" <job> --client <slug>` (`--force` to redo).
   Look at all six by `$PLUGIN/modules/thumbnails/rules.md`.
3. Read `meta.json` (title, description, chapters) and `thumbs/packs.json` (the `launch`
   pair and the `settle` pair it keeps). The description gets the voice pass.
4. The long video's vertical shorts (`out/`) may join the week's clips; each needs a
   scorecard and the 3a checks like any clip.

## Phase 3.5: Creative check (required, before Gate 2)

Read `rules.md` (Designed posts) and `voice.md` again, then check EVERY creative:

1. One watermark per designed post; no name card, tagline about the person or avatar.
2. No machine sounding hooks or captions: read each aloud; kill mic drops and matched pairs.
   Could anyone in the field have said it? Rewrite from something they said.
3. At least three truly moving text reels.
4. Shape variety; reels 9:16.
5. No format or slide labels on an image.
6. Captions: a `captionShape` each, four or more shapes, about a third each short, medium,
   explainer, at most one story, hashtags none or up to three on their own line.
7. Clips: right person on camera, ends on the resolution, captions in sync.
8. Clip length inside the ceiling except one flagged long clip; frame 0 shows the hook.
   List every duration and the average.
9. Fillers after the cut: 0 on every clip, or the flagged ones named.
10. The cold read passed on every designed post.
11. Text posts: `node "$PLUGIN/modules/text-posts/push.mjs" check <gate2Dir> --client <slug>` passes.
12. Long video: the six thumbnails looked at; every thumbnail and the launch title paid off
    in the opening (`concepts.json` `pays_at`).
13. Every voice pass piece checked, or flagged for a human read.
14. Nothing private; nothing repeated from the ledger.

Fix everything that fails, THEN write the filled checklist as `qc-report.md` in the Gate 2
folder (`gate.mjs check` refuses a creative gate without it), THEN open Gate 2.

## Phase 4: Gate 2, every creative (stop and wait)

`data.json`: `"mode": "creative"`, `"client"`, `"dateline"`, `"channels"`,
`"clipMaxSeconds"`, the Gate 1 `magnets[]`, an optional `"note"` (anything out of balance or
that fell back), and `creatives[]`:

- **Clips, reels, carousels, images:**
  `{ id, kind: "clip"|"reel"|"ig-carousel"|"ig-image", assets, label, hook?, caption, captionShape, lane, source: { label, url? }, channel, magnet?: { id, keyword }, duration?, ytTitle?, scorecard?: { c, u, e, conf }, fillers?: { cut, after }, hookAlt?, hookAltFile?, outlierRef?, remakeOf?, long?, long_why?, proposedSlot?, variants? }`.
  Designed posts: `node "$PLUGIN/modules/design/bundle.mjs" BATCH --gate <gate2Dir>` copies
  the files in and writes `BATCH/bundle/gate-items.json`; add `lane`, `source` and `magnet`
  to those cards. `kind` is strict (a text reel is `"reel"`). Every clip needs `duration`
  and `scorecard`, and `ytTitle` when YouTube is a clip channel. `hookAltFile` is the full
  path of `<slug>-hookalt.mp4` (trials on). Say `outlierRef` and `remakeOf` in the `label`.
  `assets` are the files that get posted: full quality, or name `fullFile`.
- **Text posts:** the 3c cards.
- **Long video:** `{ id, kind: "long-video", title: <settle title>, caption: <description>, chapters, fullFile: "<job>/out/<video>.mp4", assets: ["<preview>.mp4", "thumb-<settle>.jpg", "thumb-<launch>.jpg"], thumbnail: "thumb-<settle>.jpg", launch: { title: <launch title>, thumbnail: "thumb-<launch>.jpg" }, label }`,
  with the preview and both thumbnails copied into the gate. Both thumbnails stay in
  `assets`: that is what puts the launch thumbnail under the approval stamp.

**No posting times at this gate.** `proposedSlot` is only ever `DRAFT · post anytime` on an
extra. Each card: **Approve**, **Fix** (held with a note, nothing of it posted) or
**Reject**; caption typos are fixed on the card.

Serve the gate and WAIT. `selections.json` gives `approved: [{ id, caption, channel, magnet, pick? }]`,
`fixes: [{ id, note }]`, `rejected: [id]`.

## Phase 5: Schedule, archive, record (approved only)

`gate.mjs read <gate2Dir> --json` first; no file means stop and ask (see "Review gates").
Read `rules.md` (Posting and channel rules) again. Never build a calendar by hand; never call `buffer-push.mjs`
post by post.

1. **Clips, reels and designed posts (Buffer):**
   `node "$PLUGIN/scripts/week-push.mjs" plan <gate2Dir> --client <slug>` (`--max-days N`
   to cap the days; `--after-last` only in auto mode). Show the calendar in a few lines
   with every dropped keyword and note. Then `dry`, fixing failures in the gate data, never
   the script. Then `real`: it refuses without a clean dry run of the same plan, records ids
   in `push-results-real.json`, reads Buffer back, and books each clip's first trial reel
   when trials are on. Stopped part way: run `real` again (it never books twice).
2. **Text posts (Buffer):** `node "$PLUGIN/modules/text-posts/push.mjs" plan <gate2Dir> --client <slug>`,
   then `dry`, then `real` (results in `text-results-real.json`).
3. **Long video (YouTube):**
   `node "$PLUGIN/modules/publish/youtube.mjs" schedule <gate2Dir> --id <id> --client <slug> --dry-run`,
   then without `--dry-run`. It uploads private with the next free slot's publish time,
   sets the launch pair and records the swap (`yt-swap` job, see below). It never uploads an
   item twice.
4. **Funnel record:**
   `node "$PLUGIN/modules/funnel/funnel-state.mjs" register <gate2Dir>/push-results-real.json <gate2Dir>/data.json --client <slug>`
   and the same with `text-results-real.json`, so the nightly funnel knows which posts carry
   which keyword.
5. **Trial reels** (trials on):
   `node "$PLUGIN/modules/loops/trial-ladder.mjs" plan --client <slug>`; report what is booked
   and what the next tick will book.
6. **Stale leftovers:** posts from an earlier run still scheduled go in the final report
   with dates. Do not move or delete them unless asked.
7. **Archive** every approved file:
   `node "$PLUGIN/scripts/drive-archive.mjs" <file> --client <slug>`, run from the file's
   folder. Keep each link with its post.
8. **Fixes:** per `fixes` entry, a "Needs a fix" section in the hub note: id, note, files,
   the exact rebuild command. Push nothing of them; offer `/fix` in a fresh session.
9. **Ledger** from `push-plan.json`, `push-results-real.json`, `text-results-real.json` and
   `published-<id>.json`: a "Posted and drafted" row per creative per channel (time,
   channel, format, source, keyword or none, archive link, post id, status), every angle
   covered, every moment clipped, every video watched.
10. **Hub note** `WEEK/hub.md`: links to the brief, the slate, the calendar, the archive
    links, what needs a fix.

Tell the user plainly what publishes by itself and when, what waits as a reminder post for
their hands, and what sits in drafts.

## Test mode

Everything above, except nothing leaves this machine and nothing is recorded as posted:
`week-push.mjs` and `push.mjs` run `plan` and `dry` only, never `real`; `youtube.mjs schedule`
only with `--dry-run`; `drive-archive.mjs` with `--dry-run`; `funnel-state.mjs register` with
`--dry-run`; `podradar-state.mjs export-week` with `--dry-run`; no trial ladder tick, no
`supabase-gc.mjs`; no ledger rows. Both gates still run and the calendars are still built.
Say in the final report that it was a test and nothing was scheduled.

## Keep it running (after the week)

- **Scheduled jobs** (the owner installs them only when asked):
  `node "$PLUGIN/modules/loops/schedule-jobs.mjs" list --client <slug>` shows each job the
  brand wants (next week by itself, trial reels, the YouTube launch swap, reminders, the
  daily watch, intake, podcast release) and whether it is installed. Offer `install` only
  when the owner asks; `print` shows what it would write.
- **The separate commands:** `/articles` and `/aeo` (search and AI answers), `/funnel` and
  `/visitors` (what happens after a post), `/cliploop` (the retention loop), `/radar` and
  `/research` (trends, research ahead of the week), `/ideas` and `/scripts` (YouTube ideas and
  scripts), `/long-video` and `/thumbs`, `/posts`, `/voice`, `/library`, `/podcast`, and
  `/fix` (held creatives).

## Final report (short, in chat; the detail is in the hub note)

- One line per creative: kind, source, lane, where it is scheduled or that it is a draft.
- Clips: each duration and the average; the long clip and why; fillers cut and left; frame
  0 checked on every clip; which renderer each used.
- Captions: the shape spread; voice pass pieces left for a human read.
- The slate's lane mix against the project's mix.
- Text posts: what is booked per platform.
- Long video: its slot, the launch pair and the pair it keeps; or why there was none.
- What publishes by itself and when; what needs the owner's hands; what is in drafts.
- Keywords: which posts carry which, every one dropped.
- Trial reels: how many booked, what was skipped and why.
- Outliers matched, remakes of the client's own posts.
- Posts from earlier runs still scheduled, with dates.
- What needs a fix.
- **Skipped:** every step skipped (brand setting off, missing key NAME, no GPU box, a
  fallback used) with its one line fix.
- What was added to the ledger.

## Volume

**Each approved direction is a theme that spawns several creatives.** Aim for
`clips.per_week` clips (7), `clips.text_per_week` designed posts (4) and the text posts'
`per_week`, so the calendar runs with real extras. A long backlog holds hundreds of unused
moments: three clips from it means the search was too shallow. The best fits are scheduled;
the extras become drafts the owner can post any time.
