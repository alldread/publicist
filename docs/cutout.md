# Cutouts without a green screen

The cutout module cuts a person (or a product) out of a video or a still, makes the empty room behind them, and paints
backgrounds. The long form looks, the thumbnails and the animatic use it; each script also runs on its own.

## Setup

```bash
~/.config/social-machine/venv/bin/python -m pip install -r "$PLUGIN/modules/cutout/requirements.txt"
```

Model files are never in the repo. MediaPipe's selfie segmenter and face landmarker (Google, Apache 2.0) are fetched once
into `~/.config/social-machine/models` on first use; rembg fetches its own model on first use.

## Scripts

```bash
node "$PLUGIN/modules/cutout/matte.mjs" clip.mp4 --webm clip.cutout.webm --proof proof.png          # a video matte
node "$PLUGIN/modules/cutout/cutout-still.mjs" photo.jpg --out person.png                            # one still
node "$PLUGIN/modules/cutout/cutout-video.mjs" base.mp4 alpha.mp4 --out base.cutout.webm             # footage + matte
node "$PLUGIN/modules/cutout/cutout-video.mjs" --check alpha.mp4                                      # coverage
node "$PLUGIN/modules/cutout/plate.mjs" room talk.mp4 --out plate.png                                # the empty room
node "$PLUGIN/modules/cutout/plate.mjs" paint "a quiet greenhouse at dawn" --out bg.png --client example
node "$PLUGIN/modules/cutout/plate.mjs" restyle office.jpg "a loose watercolor painting of this room, no people" --out room.png
node "$PLUGIN/modules/cutout/source-matte.mjs" recipe.json --out base.alpha.mp4                       # matte the uncut source
```

## Two ways to run

| | With a GPU box (`GPU_HOST` or `COMFY_URL`) | Without one |
|---|---|---|
| Video matte | SAM 3 in ComfyUI, cleaned; optional CorridorKey 2 for the hair | MediaPipe on this computer |
| Still | SAM 3 | rembg |
| Room plate | Qwen image edit | `local_plate.py` (fills from around the person) |
| Painting | Z-Image | your own picture (`--image`), else the brand gradient |

`--engine auto` (the default) uses the box when ComfyUI answers and says why when it falls back. All box work goes
through `lib/gpu.mjs`. CorridorKey is a licensed product: bring your own licence and set `CORRIDORKEY_PYTHON`.
Keys: `modules/cutout/env.example`. The method and its gotchas: `modules/cutout/rules/cutout.md`.

## Tests

```bash
node --test "$PLUGIN"/modules/cutout/tests/*.test.mjs
```

Offline: the coverage check, the gradient and fit, the mask clean up, and (when the python has them and their models
are already on disk) the rembg still and the MediaPipe matte.
