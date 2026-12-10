---
description: "Edit any video of the client talking into one finished vertical clip: the um and pause cut, the hook, word by word captions, proof cards where they help. A preview comes back in this session. Nothing is posted."
argument-hint: "<client slug> <source> [moment]"
---

# /clip

Turn one video of the client talking into a finished 9:16 clip with Reel Studio: word
timing, the um and pause cut, the hook on screen from frame 0, word by word captions, and
(when they help) proof cards beside the person for what they are talking about: the real
article, a company's logo, a photo of the thing. Pictures only, never a card of words.

**Nothing is posted from this command.** The preview comes back in this session. Posting
goes through the weekly run (`/social-machine`) and its review gate, where only what the
owner approves is ever scheduled.

Arguments: `$ARGUMENTS`

- The first word is the client's slug (their project folder). If it is missing, list the
  folders in the projects home and ask which one. Never guess.
- Then the source, then the moment (optional; see "What you are given").

## Where things are

- `PLUGIN` = `${CLAUDE_PLUGIN_ROOT}`. If it is not filled in, find the folder that holds
  `scripts/doctor.mjs` under `~/.claude/plugins/` and use it.
- `PROJECT` = the client's folder (`~/SocialMachine/projects/<slug>/`). Read `brand.yaml`
  (colors, fonts, `clips.*`, `show_card.*`) and `voice.md` before writing a
  hook.
- `OUT` = `~/.cache/social-machine/<slug>/clips/<today>/` (the default). Keep the path free
  of spaces.
- The method, read before the first clip of a session:
  - `$PLUGIN/rules/clips.md` (the tight cut, the scorecard, the three layers of checking)
  - `$PLUGIN/modules/short-form/rules/clip-recipe.md` (the look per footage, the knobs,
    proof cards, the checks)
  - `$PLUGIN/modules/short-form/rules/reel-studio.md` (how the renderer places things,
    credible sources)
  - `$PLUGIN/modules/short-form/rules/short-form-method.md` (hooks, picking the moment)
  - `$PLUGIN/modules/short-form/rules/captions.md` (only if a caption is asked for)
- Keys live in `~/.config/social-machine/.env`. Never print a key or an id.

## What you are given

A source, one of:

- a local file (anything ffmpeg reads: a phone or camera vertical, a call recording)
- a folder of takes of the same piece (`--takes <dir>`: the best take of each sentence
  wins)
- `vimeo:<id>` (a recorded call), `riverside:<id>` (a podcast recording),
  `drive:<fileId>` (a Google Drive file), or an `https://` link to a video file

And the moment, one of:

- `--from mm:ss --to mm:ss`
- `--cuts "START+DUR,START+DUR"` in media seconds
- a description ("the part about pricing for the slow season"). Run the probe first (step
  1), read `<slug>.words.txt`, pick the windows yourself and run again with `--cuts`.

**A two person recording** (a podcast with a host and a guest): the transcript does not
say who is talking. Find a stretch where only the client speaks first:

```zsh
node "$PLUGIN/modules/short-form/who-talks.mjs" <recording id> --from 4:00 --to 9:00 --client <slug>
```

It reads each person's own mic track and prints the stretches where only the client
talks. The channel is the client's: never clip the other person's lines.

**The hook** is the person's own words with the aha in `*stars*` (the thing revealed, never
the setup). Write one when the owner did not. On a 16:9 source (the bars look) it is at
most 6 words, digits for numbers (`$40K`); the chain refuses a longer one.

**A reference reel** the owner likes: if this session has a tool that can watch a short
video, watch it and write a short style note to `OUT/<slug>.style.json`:
`{ "calloutDensity": "low|medium|high|none", "captionsPerGroup": 3, "hookHoldS": 4, "note": "..." }`,
then pass `--style <that file>`. If not, ask the owner to describe what they like about it.

## Steps

**1. Probe (when the moment is a description).**

```zsh
node "$PLUGIN/modules/short-form/clip-run.mjs" --client <slug> --src <source> --probe-only [--slug <id>]
```

It prints the path of the word timings. Read the `.words.txt` next to it and pick the
windows: one sharp beat and a landing line, inside the length aim in `clips.*`.

**2. The brief (only when proof cards would help).** From the transcript, write
`OUT/<slug>.brief.json` yourself: the point in one line, the claims with their clip
seconds, and for each the visuals that would prove it. Format and rules:
`clip-recipe.md` section 4. Show the owner the brief in one glance. Then gather the pack:

```zsh
node "$PLUGIN/modules/short-form/proof-pack.mjs" OUT/<slug>.brief.json --out OUT/<slug>-pack --client <slug>
```

It opens a headless browser (no sign in) to capture the real pages, checks every headline
against the claim, and writes `pack.json` and `pack-sheet.png`. **Read the sheet** before
going on. Skip this step for a plain clip (`--cues none`).

**3. Run the clip.**

```zsh
node "$PLUGIN/modules/short-form/clip-run.mjs" --client <slug> --src <source> \
  --from <mm:ss> --to <mm:ss> --hook "<hook with *aha*>" \
  [--slug <id>] [--out-dir <OUT>] [--takes <dir>] [--pack OUT/<slug>-pack/pack.json] \
  [--cue-urls '{"<what they reference>":"https://..."}'] [--cues auto|none] \
  [--style <file>] [--look fullframe|bars|bars169|coaching] [--grade event|none] [--debug]
```

- `--look` overrides the automatic choice (vertical footage gets `fullframe`, 16:9 gets
  `bars`). Never change a brand's look without showing the owner a still first.
- `--cue-urls` gives a card its real page when you already know it.
- `--grade event` is for washed out stage footage; off by default.
- `--debug` also writes a video with the tracker's view drawn on it.

It prints every step and ends with the clip, the preview, the frame sheet and the edit
plan. Takes mode also prints which take won each line.

## Before showing the owner

1. **Read the frame sheet** (`<slug>-sheet.png`): the hook readable at frame 0, the last
   frame is the person, no caption group across a cut, cards beside the person and never
   on the face.
2. **Proof cards:** read the layer check line (the person on top of every card; a fail
   means ship the plain version) and look at the card stills:

   ```zsh
   PY="${SOCIAL_MACHINE_PYTHON:-$HOME/.config/social-machine/venv/bin/python}"
   "$PY" "$PLUGIN/modules/short-form/card-mock.py" OUT/<slug>.edit.json --out-dir OUT
   ```

   A `SLIDE ONLY` line means a stretch with no face on screen: recut around it.
3. **Read `<slug>.mp4.captions.txt`** (duration, word count, the cues) and
   `<slug>.fillers.after.json` (0 left, or what was flagged for a human ear). Check the
   length against `clips.*`; over the ceiling, say so.
4. **Read `<slug>.cues.json`:** a cue marked `hold` did not render. If it is right, set
   `render: true` in `<slug>.edit.json` and render again (below). A wrong page: fix it with
   `--cue-urls` and run the clip again.
5. **Show the preview** (the 720x1280 copy) and the sheet in this session. Keep the reply
   to a few lines: duration, fillers cut, cards shown, what could change.

## Changes

A change to the look, the hook text, a card or the caption size is one edit of
`<slug>.edit.json` and a re render:

```zsh
node "$PLUGIN/modules/studio/render.mjs" OUT/<slug>.edit.json --out OUT/<slug>.mp4 --master --client <slug>
```

Add `--preview` for a quick 720x1280 copy, or `--still 1 --out f1.png` for one frame. A
change to the cut itself runs step 3 again with new `--from`/`--to` or `--cuts` (move the
old `<slug>.aligned.json`, `<slug>.words.clip.json` and `<slug>.tight.edl.json` aside
first, or the old range comes back).

## Records

- Everything for the clip lives in `OUT`: the clip, the cut footage, the edit plan, the
  cues, the track, the words and the sidecars.
- If the clip is going into a week, add it to that week's clips and scorecards so it goes
  through the review gate. Add the moment to the ledger (`paths.ledger`) so it is never
  clipped twice.
- Archive a kept clip: `node "$PLUGIN/scripts/drive-archive.mjs" <clip> --client <slug>`,
  run from the clip's folder.
