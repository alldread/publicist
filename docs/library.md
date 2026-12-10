# Library

The library is every recording of the person you already have (workshops, courses, talks, social takes, old
videos), turned into one searchable catalog: transcribed, checked for whose voice it is, and tagged with topics,
keywords, pillars and the exact minutes worth clipping. Search it for a topic and you get the file and the moment,
ready to cut. The podcast and coaching call catalogs are tagged the same way, so one search covers all three.

Nothing is copied or moved. The footage stays where it is, on any drive; the catalog points at it.

## What it does

1. **Scan** the folders named in `library.roots`. Every video and audio file is measured, duplicates are dropped
   (audio sidecars, the same file under another name, raw copies of a finished file), and files are grouped into
   sessions (one workshop day, one course). Each file gets an id it keeps forever.
2. **Transcribe** with OpenAI, Groq, whisper.cpp on your own computer, or a transcript that already sits beside the
   file (`.srt`, `.vtt` or `.transcript.json`, free). Multichannel recorders are handled: the live mic is picked,
   silent files are set aside.
3. **Voice check** (optional): with a voice print of the person (see docs/voice.md), every part of every file is
   scored as them or someone else, so a tagged moment never lands on a guest.
4. **Tag** each transcript with Claude: a topic sentence, search keywords, the brand's pillars, and 4 to 8 moments
   with start and end times copied from the transcript lines. A validator rejects any invented timestamp, wrong
   pillar or unread file and sends the errors back for a fix. Event footage follows a privacy rule: audience
   members are never named.
5. **Build** the catalog note (Markdown, in the brand folder) and a JSON manifest.
6. **Search** across footage, podcast and coaching tags by topic.
7. **Bank** a long video into pieces for the week: every tagged moment cut as a clip, one 3 to 5.5 minute section of
   whole chapters, and the words with chapter marks.

## What it needs

- Node.js 20+ and **ffmpeg** with ffprobe (`brew install ffmpeg` on a Mac).
- The Claude command line tool signed in (for tagging).
- A transcription engine: `OPENAI_API_KEY` (about $0.36 an hour of audio), `GROQ_API_KEY` (about $0.04 an hour),
  or whisper.cpp installed locally (`WHISPER_CPP_MODEL`, free, slower). Transcripts beside the files cost nothing.
- Optional: Python with `modules/voice/requirements.txt` for the voice check.
- No graphics card needed.

**Cost example:** 100 hours of footage is about $36 to transcribe with OpenAI, about $4 with Groq, and the tagging
runs on your Claude plan (roughly one call per file, more for long files that need a fix).

## How to run it

Set `library.roots` (and optionally `library.sources`) in brand.yaml (fields: `modules/library/brand.fields.yaml`).
Then:

```
node "$PLUGIN/modules/library/footage.mjs" scan --client <slug>
node "$PLUGIN/modules/library/footage.mjs" transcribe --dry-run --client <slug>    # hours and cost, nothing sent
node "$PLUGIN/modules/library/footage.mjs" transcribe --client <slug>
node "$PLUGIN/modules/library/footage.mjs" speaker --client <slug>                 # optional voice check
node "$PLUGIN/modules/library/tag.mjs" footage --client <slug>
node "$PLUGIN/modules/library/footage.mjs" build --client <slug>
node "$PLUGIN/modules/library/search.mjs" "spring pricing" --client <slug>
```

Refresh later the same way: `scan` finds new files (old ids stay), `transcribe` and `tag.mjs` only do what is new.

The podcast and coaching catalogs (`scripts/catalog-episodes.mjs`, `scripts/catalog-coaching.mjs`) fetch their own
transcripts; tag them with `tag.mjs podcast` or `tag.mjs coaching`, then run their `build`.

One file on its own: `node "$PLUGIN/modules/library/transcribe.mjs" video.mp4 --format srt --out video.srt`.

A bank for the week: `node "$PLUGIN/modules/library/bank.mjs" build <footage-id> --chapters chapters.txt --client <slug>`,
then `bank.mjs list` and `bank.mjs use <bank-id> <piece-id>` once the week books a piece.

## Where things go

- The catalog note: `paths.footage_catalog` (default `catalogs/footage.md` in the brand folder).
- Tag files: `<paths.tags>/footage/<id>.json` (also `podcast/` and `coaching/`). These are the durable record:
  change a tag there, never in the note, then `build` again. `build` refuses to replace a tagged note with an empty
  one.
- Transcripts, the inventory and the manifest: `~/.cache/social-machine/<slug>/footage/`. They can always be made
  again.

## What to check by eye

- **After scan:** the duplicate count and the per source hours. A source you expected missing means a root is not
  connected or a `match` is wrong.
- **After transcribe:** `footage.mjs stats --audit` lists weak transcripts (holes, repeated lines, the vocabulary
  echoed over music). Rerun those with `--force --id <id>`.
- **After tagging:** read five moments in the note. The title should be the lesson, the times should land on the
  sentence that starts it, and event tags should name nobody from the audience. `footage.mjs validate` must say
  PASS for every file.
- **Search:** try three topics you know are in the footage; the right file should come first.
