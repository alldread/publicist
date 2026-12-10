---
description: "Publish a podcast episode: the audio to the podcast host (Captivate) and the video to YouTube, with one title, one set of show notes and chapters. Checked, approved on the review page, staged as drafts, then released on the brand's release day."
argument-hint: "<client slug> [file or Riverside export] [release <n> | list | hold <n> | go <n>]"
---

# /podcast

Publish one podcast episode for a client: find it (a Riverside export or any audio and video file),
check the start, the end and the middle for things to cut, write the title, show notes and chapters from
a fresh transcript, get it approved on the **review page**, then stage it (the host as a DRAFT, YouTube as
PRIVATE) and queue it for the brand's release day. A timer puts it live that day.

**Nothing is uploaded before the review page is submitted with the episode approved.** Saying "approved"
in the chat is not enough: every upload checks the page's stamp and refuses without it.

Arguments: `$ARGUMENTS`

- The first word is the client's slug. If it is missing, list the folders in the projects home and ask
  which one. Never guess.
- Then, optionally, the source: a file path, a Riverside export id, or nothing (take the newest new one).
- Or one of the queue words: `list`, `release <number>`, `hold [<number>]`, `go [<number>]` (see "The queue").

## Where things are

- `PLUGIN` = `${CLAUDE_PLUGIN_ROOT}`. If it is not filled in, find the folder that holds
  `scripts/doctor.mjs` under `~/.claude/plugins/` and use it.
- `PROJECT` = the client's folder. Read `brand.yaml` (the `podcast:` block, `sources.podcast`,
  `posting.timezone`) and `voice.md` before writing a word. The podcast ledger is
  `PROJECT/podcast/ledger.md` (or `paths.podcast_ledger`).
- `WORK` = `~/.cache/social-machine/<slug>/podcast/<episode id>/` for downloads, transcripts and trims.
- `GATE` = `~/.cache/social-machine/<slug>/gates/podcast-<today>/`.
- The method, read first: `$PLUGIN/modules/publish/rules/podcast.md`.
- Keys live in `~/.config/social-machine/.env`. Never print a key or an id.

| Script | What it does |
|---|---|
| `modules/publish/podcast/release.mjs` | `gate` (build the review gate), `stage` (draft and private upload of an approved episode, then the queue), `run` (the release timer), `list`, `next-date`, `release <n>`, `hold`, `go` |
| `modules/publish/podcast/captivate.mjs` | Captivate: `whoami`, `list-episodes`, `get`, `publish`, `update`. Sends only with a stamped approval. |
| `modules/publish/podcast/latest.mjs` | The newest live episode pointer, for a page or a keyword reply |
| `modules/publish/podcast/master.mjs` | Mastering for old or rough audio |
| `modules/publish/podcast/audiogram.mjs` | A YouTube video for an audio only episode |
| `modules/publish/podcast/riverside-studio.mjs` | Optional: makes the Riverside export itself in a signed in browser |
| `modules/publish/podcast/autopilot.mjs` | Optional: does all of the preparing by itself on a timer |

## Steps

1. **Preflight.** `node "$PLUGIN/modules/publish/podcast/captivate.mjs" whoami --client <slug>` (skip when
   `podcast.host_platform` is `manual`) and `node "$PLUGIN/modules/publish/youtube.mjs" whoami --client <slug>`
   (skip when `podcast.youtube.enabled` is false). If either fails, tell the owner which key NAME is missing
   and what it is for (`docs/publish.md` says where each comes from), and stop.
2. **Find the episode.** The source the owner gave, else:
   - Riverside: `node "$PLUGIN/scripts/riverside.mjs" exports --client <slug> --type=video --limit=10` and
     `--type=audio --limit=10`. Take the newest Magic Episode with BOTH a video and an MP3 export that is not
     in the ledger. Only one of the two exists: export the other by hand in the Riverside editor, or (when
     the maker is set up) `node "$PLUGIN/modules/publish/podcast/riverside-studio.mjs" make <recording id> --client <slug>`
     in the foreground. Then `node "$PLUGIN/scripts/riverside.mjs" download-export <id> --client <slug>` for each.
   - Otherwise the newest files in `podcast.autopilot.inbox`.
   Nothing new: say so and stop. Never publish something the ledger already has.
3. **Transcribe the file that will be published:**
   `node "$PLUGIN/scripts/transcribe-words.mjs" <file> --prompt "<podcast.vocabulary>, <guest name>"`.
4. **Check it (never skip).** Follow "Check the file before anything ships" in the method: the first and
   last 90 seconds, then the whole transcript. Quote anything found with its time. Trim clear junk from the
   video AND the audio with the same cut points; flag deliberate passages instead of trimming them. Write
   the findings to `WORK/qc.md`.
5. **Write the metadata yourself** from the transcript: the title, the show notes (`WORK/notes.txt`: hook,
   chapters from `0:00`, the links block from `podcast.links`), and the number (one more than the ledger's
   newest). Match two or three recent episodes on the channel.
6. **Audio only?** Old or rough audio first:
   `node "$PLUGIN/modules/publish/podcast/master.mjs" --audio <mp3> [--turns speakers.json]` (play the owner a
   before and after sample). For YouTube make the audiogram:
   `node "$PLUGIN/modules/publish/podcast/audiogram.mjs" --audio <the .flac master or the mp3> --card <podcast.audiogram.card or the thumbnail> --client <slug> --limit 20`
   for a sample first, then without `--limit`.
7. **Build the review gate:**
   ```
   node "$PLUGIN/modules/publish/podcast/release.mjs" gate "$GATE" --client <slug> --id ep<n> --number <n> \
     --title "<title>" --notes WORK/notes.txt --audio <mp3> [--video <mp4>] [--thumbnail <png>] \
     [--yt-title "<YouTube title>"] --qc WORK/qc.md
   node "$PLUGIN/scripts/gate.mjs" check "$GATE" --client <slug>
   ```
   Fix the data until the check passes.
8. **The review.** `node "$PLUGIN/scripts/review-server.mjs" "$GATE" --port 7842`, give the owner the
   address, and wait for `GATE/selections.json`. Then `node "$PLUGIN/scripts/gate.mjs" read "$GATE"`.
   Sent back for a fix: make the change, rebuild the gate (step 7) and review again. Rejected: stop.
9. **Stage it** (approved only):
   `node "$PLUGIN/modules/publish/podcast/release.mjs" stage --client <slug> --gate "$GATE" --id ep<n> --dry-run`,
   then the same without `--dry-run`. It uploads the approved files only, makes a Captivate DRAFT and a
   PRIVATE YouTube video, adds the ledger row and prints the day it goes live. Tell the owner that day.
10. **Done.** The release timer (`release.mjs run`, every 30 minutes, see `docs/publish.md`) puts it live on
    its day. Without the timer installed, run `release.mjs release <n> --client <slug>` on the day.

## The queue

- `node "$PLUGIN/modules/publish/podcast/release.mjs" list --client <slug>`: what is waiting and when.
- `... hold <n> --client <slug>` holds one episode; `... hold --client <slug>` holds everything. `go` undoes it.
- `... release <n> --client <slug>`: put it live now (ignores its date and a hold). Ask the owner first.
- Undo a release: set the episode back to Draft (`captivate.mjs update <id> --status Draft --client <slug>
  --gate <gate> --id <id>`) and the video back to Private in YouTube Studio.

## Test mode

Add `--dry-run` to every `stage`, `release` and `run` call. Nothing is uploaded, nothing changes, no key is
needed, and each step prints what it would send.

## Rules

- Never run a render, an upload or a long step in the background: wait for it.
- Never write a fact, a quote or a guest's name that is not in the transcript.
- Never print a key or an id.
- One episode per release day. Never move a release earlier without the owner saying so.
