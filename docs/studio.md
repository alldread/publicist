# The studio (the shared renderer)

The studio draws every finished video in Publicist. It is a Remotion project in
`modules/studio/`. The cut chain makes the footage and writes a small JSON file called an
**edit plan**. The studio then draws the hook, the word by word captions, the callouts, the
stage cards and the show card over the footage at its full frame rate, and writes an MP4.

It renders on this computer by default. A GPU box is optional (see "Rendering on the GPU box").

## Setup (once)

```bash
cd "$PLUGIN/modules/studio" && npm install
```

There is nothing else to install. The first render does three things by itself:

- It bundles the studio, which takes about a minute. The bundle is cached in `<cache>/studio`.
- It draws the sound effects with ffmpeg (`make-sfx.mjs`).
- It uses a Chrome headless shell that Playwright already installed, or lets Remotion
  download its own.

None of the sounds, fonts or pictures live in the repo. They all sit in one cache folder:
`~/.cache/publicist/studio/public`, or the folder `STUDIO_PUBLIC_DIR` names.

The fonts are Google Fonts, fetched by the render browser. To render with no network, save
them once:

```bash
node "$PLUGIN/modules/studio/fetch-fonts.mjs" --client <slug>
```

## The render command

```bash
node "$PLUGIN/modules/studio/render.mjs" <slug>.edit.json --out <clip.mp4> [--client <slug>] \
  [--composition Reel|Long|LongVert] [--preview] [--master] [--still <sec>] [--frames a,b,c] [--gpu]
```

- `--client <slug>`: reads that client's brand.yaml.
  - `brand.colors` and `brand.fonts` theme every layer.
  - `show_card` fills the card look's label, handle and logo.
  - `brand.colors.never` is checked against the theme, and a theme that carries one of
    those hues is refused.
- `--composition`: which composition draws the plan. The default is `Reel`, or `Long` when
  the plan says `"format": "long"`.
- `--preview`: renders at two thirds size, for a quick look.
- `--master`: runs `scripts/clip-master.mjs --in-place` afterwards.
- `--still <sec> --out <frame.png>`: renders one frame. This works for `--props` compositions too.
- `--frames 0,60,120 --out <dir>`: renders those exact frames as PNGs.
- `--debug`: draws the tracker's view.
- `--no-sfx`: turns off the card swishes.
- `--studio`: stages the plan and prints the command that opens it in Remotion Studio.
- `--gpu`: renders on the GPU box, and renders here when the box cannot be reached.

The prop compositions take their props file as written:

```bash
node "$PLUGIN/modules/studio/render.mjs" --props <props.json> \
  --composition Animatic|YTGraphic|YTKit|ThumbWall|GuestClip --out <file.mp4> [--client <slug>]
```

The output is an H.264 MP4 with 48 kHz stereo AAC and faststart. A Reel also gets
`<out>.captions.txt` (its duration, word count and the exact caption words), which the
review step reads.

## File layout

A plan's media paths can be absolute, or relative to the plan's own folder. `render.mjs`
copies every file the plan names into `<cache>/studio/public/jobs/<slug>/`. The studio never
reads the footage in place and never writes inside the repo.

A typical clip folder, written by `scripts/coaching-clip.mjs`:

```
<out dir>/
  <slug>.base.mp4        the cut footage, mastered, no text
  <slug>.edit.json       the whole look (re-render this to recut the text without recutting video)
  <slug>.words.clip.json the word timings in clip time
  <slug>.cues.json       the callouts (modules/short-form/context-cues.mjs), when there are any
  <slug>.mp4             the finished clip
  <slug>.mp4.captions.txt
```

For a prop composition, every string in the props that names a real media file (absolute,
or relative to the props file) is copied in. A `thumbDir` folder is copied whole.

## The edit plan

`src/plan-core.js` is the single source of truth: `normalizePlan` and `validatePlan` for
`Reel`, and `normalizeLong` and `validateLongPlan` for `Long` and `LongVert`. A plan that
fails validation is refused with the reasons listed.

### Reel (1080x1920, the short clip)

```json
{
  "slug": "lawn-august",
  "base": "lawn-august.base.mp4",
  "duration": 24.6,
  "fps": 30,
  "look": "fullframe",
  "hook": { "text": "Why your lawn dies *every August*", "holdS": 4, "fadeS": 0.6, "pos": "center", "bg": "gradient" },
  "words": [{ "word": "Most", "start": 0.3, "end": 0.6 }],
  "captions": { "size": 72, "perGroup": 3 },
  "cues": [],
  "track": null,
  "matte": null
}
```

- **`look`** is one of these:
  - `fullframe`: vertical footage.
  - `coaching`: the face crop over a lower panel.
  - `bars`: a 16:9 source between black bars. It needs `video: {w, h}`, and the hook can be
    at most 6 words.
  - `card`: the framed podcast clip. It needs `card.topic`.
  - `stage`: the fast edit. It needs `stage` and `beats`.
- **`hook.text`**: the stars mark the aha, which is drawn in the accent colour.
- **`words`**: the karaoke captions, in clip seconds. `br: true` marks a jump cut.
- **`cues`**: the callouts that `context-cues.mjs` writes (proof, web, logo, image, number,
  quote and name).
- **`track`**: a `tools.py pointing` track, or the path to one. `matte` is the speaker's cutout as
  a transparent WebM, which lets pictures sit behind them.
- **`card`**: `{ topic, label, handle, logo, lifeS }`. The label, handle and logo default to
  brand.yaml `show_card`.
- **`style`**: an optional block a format test may change without touching the cut. It can
  set `hookFont`, `capFont`, sizes and colours by name.

### The stage look (Reel `look: "stage"`, and the set looks of Long)

- **`stage.preset`** is `studio`, `loft`, `gallery` or a stage the brand defines in its look
  folder (`stages:`, merged over the built in ones). Each one sets a style, a card family and a
  set: a picture, or colours drawn in code.
- With `--client`, the brand look (`docs/looks.md`) sets the caption and hook style (`captions:`,
  `hook:` and the frame named in `clips.frame_vertical` or `clips.frame_16x9`); a plan's own
  `style` keys win. A look with problems is refused with the reasons.
  - The painted set is a drop in. When the file is not there, the set is drawn in code in the
    brand colours.
  - You can also set `stage.style` (`paper|ink|split|set`) and `stage.cards` directly.
- **`stage.plate`**: a clean picture of the room, for the paper, ink and split looks.
- **`beats`**: `[{ layout, t0, t1, items }]`. Each beat touches the next, end to end.
- **`items`** can be any of these:
  - `{ kind: "title", from, to }`: the clip's own words, by word index.
  - `{ kind: "icon", icon }`
  - `{ kind: "type", text }`
  - `{ kind: "grid", icons, lit }`
  - `{ kind: "slide", src }`: the speaker's own slide. `src` may be absolute; each file is copied in once.
- **`sounds`**: the effects are worked out from the beats. A plan can list them itself, using
  these names: paper, marker, squeak, tick, ding, whoosh, pop, click and thud.

### Long (1920x1080, the YouTube video) and LongVert (a vertical clip cut from it)

```json
{
  "format": "long",
  "slug": "ep12",
  "base": "ep12.base.mp4",
  "duration": 612.4,
  "look": "studio",
  "matte": "ep12.matte.webm",
  "words": [],
  "beats": [{ "layout": "center", "t0": 0, "t1": 8, "items": [] }],
  "stage": { "face": [840, 170, 240, 310] },
  "punches": [{ "t0": 30, "t1": 34, "z": 1.3 }],
  "intro": { "zoom": 1.6, "out": 1.2, "hold": 2, "fade": 1 }
}
```

- **`look`** is one of these:
  - `studio`, `loft`, `gallery`: the speaker cut out on a set. These need `matte`.
  - `paper`, `ink`: the speaker cut out over the room plate. These need `matte` and
    `stage.plate`.
  - `split`
  - `fullframe`, `letterbox`, `card`: the footage itself.
- Long form has no captions.
- **`punches`**: worked out from the words when you leave them out. `false` turns them off.
- **`LongVert`** takes the same plan plus `clip`:
  - `segs`: `[[start, end], ...]` in seconds of the long video.
  - `logos`: `{ "<name>": "/abs/path/name.png" }`, the logo files its graphics name. Each one is copied in; a
    name with no file falls back to `kit/logos/<name>.png`.
  - `title`
  - `outro: { video, seconds, channel }`: the end card. `channel` defaults to
    `show_card.label`.
  - The clip's length is the sum of the segs plus the outro.

### Prop compositions (16:9)

- **`Animatic`**: `{ fps, duration, audio, base, cues, kitCues, camera, tag, captions }`.
  - `base` is either `{ kind: "sketch", poses, bg, bgs }` or `{ kind: "video", src, head, zoom }`.
- **`YTGraphic`**: `{ kind, placement, duration, text, items, rows, ... }`. The kinds are
  map, list, number, deal, math, keyline, proof, story, compare and lowerthird.
- **`YTKit`**: `{ look, kind, placement, duration, data }`.
  - The looks are `paper`, `night` and `glass`, all built from the brand.
  - `glass` blurs `kit/backdrop.jpg` when you drop one in.
- **`ThumbWall`**: `{ variant: "burst"|"mosaic"|"avalanche", count, thumbDir, thumbs, cutout }`.
- **`GuestClip`**: `{ slug, width, height, duration, audio, cover, show, guest, bg, ink, accent, words }`.

The exact types are in `src/youtube/Animatic.tsx`, `src/youtube/kit/Kit.tsx` and `src/compositions/Reel.tsx` (GuestClip).

## Drop in art (optional)

Put these files in `<project folder>/kit/`. The render copies them in for that client. You
can also put them straight in `<cache>/studio/public/kit/`.

| File | Used by | Without it |
|---|---|---|
| `kit/stage/studio.jpg`, `loft.jpg`, `gallery.jpg` (1152x2048) | the stage presets and the Long set looks | the set is drawn in code |
| `kit/backdrop.jpg` | the YTKit glass look | the dark page shows through |
| `kit/logos/<name>.png` | LongVert company logos (`logo-fetch.mjs`) | the logo fails to load: only name logos you have fetched |
| `show_card.logo` in brand.yaml | the card look | no logo |

Use only art you own or have a licence for. Painted sets made for one client belong in that
client's project folder.

## Rendering on the GPU box

`--gpu` does these steps:

1. It sends the bundle, with only this job's files, to the box named by `GPU_HOST`.
2. It renders there with `render-box.mjs`, from the repo copy at `GPU_WORKDIR`. Run
   `npm install` in that copy's `modules/studio` first.
3. It copies the file back and removes the temporary folder on the box.

If anything fails, it renders here instead. Stills and frames always render here.

## Checking it works

```bash
bash "$PLUGIN/modules/short-form/demo.sh" --client example
```

The demo makes a 6 second test clip with ffmpeg and a spoken line, writes a hand made plan
and renders it here. It then pulls out three frames, one with the hook and two with the
captions. Everything goes into a temporary folder.

## Good to know

- A stage title is measured in the real font as it renders. A title a little too wide for its card
  comes down in size; one far too wide (a narrow side column) wraps onto more lines first. The
  width check in `validatePlan` is only an early estimate.
- Remotion uses VideoToolbox on a Mac when it can. Elsewhere it encodes in software.
- The bundle is rebuilt only when `src/` or `package.json` changes.
