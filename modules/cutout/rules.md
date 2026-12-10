# Cutouts without a green screen: the method

Code: `matte.mjs`, `cutout-video.mjs`, `cutout-still.mjs`, `plate.mjs`, `source-matte.mjs`, helpers in `lib.mjs`, the Python
steps (local and GPU box) in `cutout.py`. The long form step that uses all of it: `modules/long-form/cutout.mjs`. Tests: `tests/`.

## What a cutout is for

The person drawn as their own layer, so a card, a slide or a painted set can sit BEHIND them with a shoulder over it,
and the room can move at a different speed than the person (the parallax). Every cutout is a real frame of the real
person. Never a generated person.

## The engines, best first

| Layer | GPU box (ComfyUI, optional CorridorKey) | No GPU box (this computer) |
|---|---|---|
| Video matte | SAM 3 tracks "person, microphone, microphone stand" (`trackWorkflow` in `lib.mjs`), the mask is cleaned (`cutout.py mask-clean`) | MediaPipe selfie segmenter (`cutout.py matte`), softened over three frames |
| Hair edge | CorridorKey 2 with SAM's matte as its hint, above the shoulders (`cutout.py ck-chunk`, `cutout.py ck-compose`) | the matte as is (softer at the hair) |
| Still cutout | SAM 3 on the one picture (`lib.mjs samStill`) | rembg (`lib.mjs rembg`) |
| Room plate (the empty room) | Qwen image edit removes the person (`lib.mjs roomPlate`) | `cutout.py plate` fills the masked area from around it |
| Painted picture | Z-Image (`lib.mjs paintPicture`) | your own picture (`--image`), else the brand gradient |

`auto` picks the GPU path when ComfyUI answers (lib/gpu.mjs) and says in one line why it fell back when it does not.
Every GPU call goes through `lib/gpu.mjs`; one heavy job holds the card at a time (`modules/long-form/lib/gpu-lock.mjs`),
and a card busy with someone else's work means wait, never fight.

## The rules that make it hold up

- **Matte the uncut source, then cut it.** SAM tracks a person from frame 1 of whatever it is given. Given a finished
  base with a jump cut every few seconds it loses them at the first cut and stays lost. `source-matte.mjs` mattes the
  continuous source once and cuts every piece with exactly the crop, scale and frame rate the picture got.
- **Coverage check.** Any stretch over 0.5 s where the matte has nobody is refused (`cutout-video.mjs --check`, exit
  3). An empty matte makes every "card behind the person" check pass while the card covers the face.
- **Keep what touches the bottom.** SAM also finds people in paintings on the wall. `cutout.py mask-clean` keeps every region
  that reaches the bottom part of the frame (the person, their arms, the microphone) and drops what floats higher, fills
  holes up to 4% of the frame (a lost microphone capsule) and seals narrow leaks beside a stand.
- **CorridorKey costs time.** About 0.9 s a frame on a 24 GB card, so a 10 minute video needs hours. Brand setting
  `long_form.cutout.corridorkey`: `intro` (only the opening chunk, the default), `all`, or `off`. It is a licensed
  product: bring your own licence and set `CORRIDORKEY_PYTHON`; without it the SAM matte is merged directly.
- **Fast hands.** A fast hand leaves a half transparent trail in the mask and can drag a thin room object along.
  Centred over the room plate neither shows; slid sideways it reads as a ghost hand. The long form render scores every
  sideways beat (`shakyShifts` in `modules/long-form/lib/core.mjs`) and keeps the speaker centred where it fails;
  `cutout.py mask-fix` repairs a window by a difference key against the plate.
- **A still wants its own cutout.** A video matte made for motion keeps a strip of the room beside the head, which
  shows on a still (a thumbnail). Cut the still on its own.
- **Prove it by eye.** `cutout.py proof` draws the frame with the person tinted red where the matte has them, and the
  cutout alone on a checkerboard. `cutout.py layers` proves a finished render shows the person ON TOP of every card.

## Without a GPU box (the fallbacks, in full)

- Video matte: MediaPipe, on this computer. The model file (`selfie_segmenter.tflite`, Google, Apache 2.0) is fetched
  once into `~/.config/publicist/models` (`MEDIAPIPE_MODEL_DIR` moves it).
- Still: rembg in the publicist python (its model downloads once on first use).
- Room plate: `cutout.py plate` (fine for a small, still person; check the proof).
- Painted backgrounds: your picture (`plate.mjs paint --image mine.png`), else a vertical gradient between two brand
  colours.
