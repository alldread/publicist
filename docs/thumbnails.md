# Thumbnails from the real cutout

Six YouTube thumbnails per video, each built from a real frame of the speaker, cut out. Never a generated person.
Three scene looks (huge words, a dramatic background, the speaker large on the right) and three research looks (the
lesson on a whiteboard, one sum on a card, a list with one line readable), plus two title and thumbnail pairs: the
launch pair for the first hour and the pair the video keeps. The method: `modules/thumbnails/rules.md`.

## Your own styles

Six thumbnails in three plus three looks is the default, not a rule: `thumbnails.count` and `thumbnails.styles` set
how many and which, `payoff_check`, `launch_swap` and `keep_styles` switch the intro payoff, the launch hour and the
rotation. A brand style is an HTML or CSS template in the look folder, rendered with Playwright from the person's
real cutout and the idea's words (`template.mjs`). See `docs/looks.md`.

## Setup

```bash
node "$PLUGIN/scripts/doctor.mjs" --install
```

Fonts are Google Fonts (SIL Open Font License), fetched once into `~/.cache/publicist/fonts` on first use. The face
landmarker model is fetched once too.

## Run it

```bash
node "$PLUGIN/modules/thumbnails/thumbs.mjs" <job> --client example        # after a long form job's plan and cutout
node "$PLUGIN/modules/thumbnails/thumbs.mjs" --video talk.mp4 --title "Why we stopped discounting" \
  --words talk.words.json --client example                                  # any video with its word timings
```

The long form run calls it in its extras step. Options: `--force` (make them again), `--keep-ideas` (keep the ideas,
redraw the pictures), `--backgrounds <dir>` (your own background pictures). Word timings for `--words` (a Whisper
API, paid): `node "$PLUGIN/scripts/transcribe-words.mjs" talk.mp4 > talk.words.json`.

## What comes out

`thumbs/thumb-1.jpg` to `thumb-6.jpg`, `concepts.json` (each thumbnail's words, the line that pays it off and when it
is said), `packs.json` (launch: the title and thumbnail for the first `publish.youtube.launch_swap_minutes`; settle: the pair it
keeps, in the research look whose turn it is), `faces-sheet.jpg` (the faces it found).

Nothing is uploaded. Swapping the launch pair for the settle pair an hour after the video is public is the publish
step's job, or a person's.

## Without a GPU box

The still cutout uses rembg on this computer instead of SAM 3; the backgrounds are your pictures, else the brand
gradient instead of paintings. A long form job's video matte is the last fallback for a still.

## Brand settings and keys

`projects/example/brand.yaml` (the look rotation, the launch hour, the accent and bar colours, the fonts, what
wins in the niche) and `.env.example`.

## Tests

```bash
node --test "$PLUGIN"/modules/thumbnails/tests/*.test.mjs
```

The layout rules, the idea and packaging checks and the rotation run offline. With `THUMB_FONT_DIR` holding the fonts
and the python packages installed, every look is also rendered from a drawn stand in figure.
