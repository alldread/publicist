---
description: "Edit a talking head recording into a finished YouTube video: the cut, the looks with the speaker cut out (no green screen), punch ins, graphics, vertical shorts, title, chapters and six thumbnails. Previews come back in this session. Nothing is posted."
argument-hint: "<client slug> <footage...> [--look ink] [--shorts 3] | <client slug> --job <id> [--note \"...\"] | <client slug> animatic <videoDir>"
---

# /long-video

Turn one recording of the client talking (one camera or two) into a finished 16:9 YouTube video with the long form
module, or make the mock video (animatic) of a script before anyone records.

**Nothing is posted from this command.** The finished files, the title, description, chapters and the thumbnails come
back here. Publishing goes through the publish module and its review gate.

Arguments: `$ARGUMENTS`

- The first word is the client's slug. If it is missing, list the folders in the projects home and ask which one.
  Never guess.
- Then the footage files, or `--job <id>` to resume or redo a job, or `animatic <videoDir>`.

## Where things are

- `PLUGIN` = `${CLAUDE_PLUGIN_ROOT}`. If it is not filled in, find the folder that holds `scripts/doctor.mjs` under
  `~/.claude/plugins/` and use it.
- `PROJECT` = the client's folder. Read `brand.yaml` (`long_form.*`, `thumbnails.*`, colours, fonts) and `voice.md`.
- The jobs: `~/.cache/publicist/<slug>/long-form/<job>/`.
- The method, read before the first job of a session: `$PLUGIN/docs/long-form.md`, then
  `$PLUGIN/modules/long-form/rules.md` (the cut, the pace and the graphics draft, and for the animatic the YouTube
  visuals and the mock video sections).
- Keys live in `~/.config/publicist/.env`. Never print a key or an id.

## Steps

1. **Check the setup** once: `node "$PLUGIN/scripts/doctor.mjs"`. If transcription has no route (no GPU box, no
   `OPENAI_API_KEY` or `GROQ_API_KEY`, no local faster-whisper), say which one to add and stop.
2. **Plan first.** Run
   `node "$PLUGIN/modules/long-form/run.mjs" <footage...> --client <slug> [--look <look>] [--shorts <n>] --plan-only`
   and read `edit.long.json`: the title, the description, the chapters, how much was kept. Tell the owner in a few
   lines what the video will be.
3. **The rest.** `node "$PLUGIN/modules/long-form/run.mjs" --job <id> --client <slug>` runs cutout, render and extras.
   It prints `PROGRESS` lines and resumes where it stopped. A cutout look on a long video can take hours with
   CorridorKey on; `long_form.cutout.corridorkey: intro` (the default) keeps that to the opening.
4. **Show the result.** The previews in `out/preview/`, the frame sheet, `meta.json` and `thumbs/thumb-1..6.jpg`. Look
   at the frame sheet and the thumbnails yourself before showing them; say what the voice and filler checks reported.
5. **A note from the owner** ("shorter intro", "drop the part about X"):
   `run.mjs --job <id> --client <slug> --note "<the note>" --steps plan,cutout,render,extras`. A change near the start
   only: `node "$PLUGIN/modules/long-form/splice-head.mjs" <job> --client <slug>` (about a minute).
6. **Vertical clips from the finished video** (when asked):
   `node "$PLUGIN/modules/long-form/vert-plan.mjs" <job> --client <slug> --dry-run`, read `verts/manifest.json`, then
   `--render`.

## The animatic (`animatic <videoDir>`)

Follow the mock video section of `$PLUGIN/modules/long-form/rules.md`. The art comes from REAL photos of the speaker
(`animatic/art.mjs sketch`), never a generated person. The voice is a paid API: run `voice-video.mjs ... --dry-run`
first, say the length and that it will call ElevenLabs, and only call it when the owner asked for the preview.

## Never

- Post, upload, schedule or send anything.
- Generate a person. Every picture of the speaker is a real frame or photo.
- Install anything or queue work on the GPU box outside the scripts (they go through `lib/gpu.mjs` and its lock).
