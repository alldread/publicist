# Long form: one talking head recording in, a finished YouTube video out

The long form module turns a recording of the client talking (one camera or two) into a finished 16:9 YouTube video,
its vertical shorts, the title, description and chapters, and six thumbnails. It can also make a mock video (an
animatic) from a script before anyone records. Nothing is posted or uploaded: the publish module takes the files.

## Setup (once)

```bash
cd "$PLUGIN/modules/studio" && npm install          # the renderer (builder of modules/studio)
node "$PLUGIN/scripts/doctor.mjs" --install          # the social-machine python
~/.config/social-machine/venv/bin/python -m pip install -r "$PLUGIN/modules/long-form/requirements.txt" \
  -r "$PLUGIN/modules/cutout/requirements.txt" -r "$PLUGIN/modules/thumbnails/requirements.txt"
```

Transcription needs one of: the GPU box (`GPU_HOST`, `GPU_WORKDIR`, faster-whisper in its python), `OPENAI_API_KEY` or
`GROQ_API_KEY` (paid APIs), or faster-whisper installed on this computer (`LONG_FORM_TRANSCRIBE=local`). Every key is in
`modules/long-form/env.example`; every brand field in `modules/long-form/brand.fields.yaml`.

## Run it

```bash
node "$PLUGIN/modules/long-form/run.mjs" talk.mp4 --client example
node "$PLUGIN/modules/long-form/run.mjs" cam-a.mp4 cam-b.mov --client example --look fullframe --shorts 2
node "$PLUGIN/modules/long-form/run.mjs" --job talk-20261209 --client example --note "shorter intro" --steps plan,render
node "$PLUGIN/modules/long-form/run.mjs" talk.mp4 --client example --plan-only     # read the plan before any render
```

The job folder is `~/.cache/social-machine/<client>/long-form/<job>/`. Each step resumes where it stopped.

| Step | Script | What it does | Writes |
|---|---|---|---|
| ingest | `ingest.mjs` | probe, sync two cameras by sound, words with times, the ums | `words.json`, `marks.json` |
| plan | `plan.mjs` | one Claude call picks the cut, the shorts and the cards; code checks every part | `edit.long.json`, `edit.shorts.json`, beats |
| cutout | `cutout.mjs` | the base per video, the empty room plate, the speaker's matte (cutout looks only) | `bases.json`, `cutout.json` |
| render | `render.mjs` | voice mastered to -16 LUFS, the studio render, previews, a frame sheet, the voice and filler checks | `out/*.mp4`, `outputs.json` |
| extras | `extras.mjs` | title, description, chapters; the six thumbnails (modules/thumbnails) | `meta.json`, `thumbs/` |

By hand, later: `slides.mjs` (place a slide deck on its words), `overlays.mjs --force` (redraft the graphics),
`splice-head.mjs` (a new opening in a minute, without a full render), `vert-plan.mjs` and `vert.mjs` (vertical clips
from the finished long video, with their own graphics).

## Looks

`studio`, `loft`, `gallery` (painted sets), `paper`, `ink`, `split` (the speaker cut out on a stage; these run the cutout
step) and `fullframe`, `letterbox` (the footage as shot, no cutout). Default: `long_form.look`, else `ink`.

## The method

- `modules/long-form/rules/tight-cut.md`: why the long cut keeps the breaths, and its numbers.
- `modules/long-form/rules/youtube-pace.md`: the edited lane's pace, punch ins, the slide aside and the parallax.
- `modules/long-form/rules/overlays.md`: the typed hook, definitions, key lines, maps.
- `modules/long-form/rules/youtube-visuals.md`: which graphic for which line, cadence.
- `modules/long-form/rules/animatic.md`: the mock video runbook.

## Without a GPU box

Everything runs on this computer: transcription through an API or local faster-whisper, the MediaPipe matte instead of
SAM 3 (softer at the hair; check the proof picture), the local room plate, the studio render here. CorridorKey is
skipped. The GPU box only ever runs ComfyUI, optional CorridorKey and optional Whisper, always through `lib/gpu.mjs`,
one heavy job at a time.

## The mock video (animatic)

```bash
node "$PLUGIN/modules/long-form/animatic/yt-graphics.mjs" check script.md
node "$PLUGIN/modules/long-form/animatic/art.mjs" sketch videos/ep1 photo1.jpg photo2.jpg --client example
node "$PLUGIN/modules/long-form/animatic/art.mjs" room videos/ep1 office.jpg --client example
node "$PLUGIN/modules/long-form/animatic/voice-video.mjs" videos/ep1 --client example --dry-run
node "$PLUGIN/modules/long-form/animatic/yt-animatic.mjs" all videos/ep1 --kit --client example
```

The voices are paid APIs (ElevenLabs for the brand's cloned voice, OpenAI for a stock preview): run them only when the
owner asked for the preview; `--dry-run` prints the text and its length and calls nothing.

## Tests

```bash
node --test "$PLUGIN"/modules/long-form/tests/*.test.mjs
```

Offline. `plan-step.test.mjs` runs the plan step end to end on a transcript fixture with a saved planner answer.
