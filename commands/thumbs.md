---
description: "Make six YouTube thumbnails from the speaker's real cutout (three scene looks, three research looks) with the launch hour title and thumbnail pair and the pair the video keeps. Nothing is uploaded."
argument-hint: "<client slug> <long form job> | <client slug> <video> --title \"...\" --words <words.json>"
---

# /thumbs

Make the six thumbnails for one video with the thumbnails module: a real frame of the speaker, cut out, never a
generated person.

**Nothing is uploaded from this command.** The files and `packs.json` come back here; swapping the launch pair for the
kept pair an hour after the video is public is the publish step's job, or a person's.

Arguments: `$ARGUMENTS`

- The first word is the client's slug. If it is missing, list the folders in the projects home and ask which one.
- Then a long form job id (after its plan and cutout steps), or a video file with `--title` and `--words`.

## Where things are

- `PLUGIN` = `${CLAUDE_PLUGIN_ROOT}`. If it is not filled in, find the folder that holds `scripts/doctor.mjs` under
  `~/.claude/plugins/` and use it.
- The method, read first: `$PLUGIN/modules/thumbnails/rules/thumbnails.md`. Setup and options: `$PLUGIN/docs/thumbnails.md`.
- Brand settings: `thumbnails.*` in the client's `brand.yaml` (`$PLUGIN/modules/thumbnails/brand.fields.yaml`).

## Steps

1. A long form job: `node "$PLUGIN/modules/thumbnails/thumbs.mjs" <job> --client <slug>`.
   A plain video: get its word timings if there are none
   (`node "$PLUGIN/scripts/transcribe-words.mjs" <video> > <video>.words.json`, a paid Whisper API; say so first),
   then `node "$PLUGIN/modules/thumbnails/thumbs.mjs" --video <video> --title "<title>" --words <file> --client <slug>`.
2. Look at all six yourself. Refuse and redo (`--force`, or `--keep-ideas` to keep the words) any where the cutout
   lost hair, the speaker is mid word or has a hand up on a research look, or the words repeat the title.
3. Show the six with, for each, the words, the line in the first 45 seconds that pays it off and when it is said
   (`concepts.json`), then the two pairs from `packs.json`: the launch title and thumbnail, and the title and research
   look it keeps (the look rotates; it is never the last video's).

## Never

- Generate a person or use a face model. Every thumbnail is the real speaker.
- Upload, change a live video's title or thumbnail, or schedule the swap.
