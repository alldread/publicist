# Designed posts

How the single images, carousels and animated text reels are made. They are built as one
HTML page per batch and turned into files by `ig-render.mjs`, which also enforces the
mechanical rules below. The page is made by the design module from a `concepts.json`
(`modules/design/build.mjs`, see `docs/design.md`), or by hand from `templates/ig-batch.html`.
The full method, the looks and the reel timing are in `modules/design/rules/`; the module's
`lint.mjs` checks the words and the page, and `cold-read.mjs` runs the cold read below.

## The look comes from the project

Colors, fonts and the watermark come from the project's `brand:` block and `watermark`.
One batch, one type system. Read `brand.design_notes` and `brand.colors.never` first.
The first time a client is set up, or whenever the look changes, render two or three
stills of different treatments and get the owner's pick before building a whole batch.

## Words on the creative

Write them in this order, for every piece:

1. **The aha**: the one thing the reader should walk away with, in a sentence.
2. **The words on the image**: one complete thought that carries the aha by itself, with
   no caption needed. Hooks are two or three lines and 14 words at most.
3. **The payoff phrase**: the few words that ARE the aha. Only those get the accent.

Then a **cold read**: hand only the words on the image to a fresh reader with no context
(a new subagent) and ask what the point is and which words carry it. If the reader cannot
say the aha, or puts it on another phrase, rewrite and read again with a new fresh reader.
Three rounds at most, then drop the piece.

- No event or company names on the creative unless the event itself is the insight.
- Never the text that was cut from the image moved into the caption.
- The words follow `voice.md` and the project's banned phrases.

## Formats

| Kind | Size | Notes |
|---|---|---|
| Single image | 1080 by 1350 or 1080 by 1080 | Mix both in a batch. Not everything square. |
| Carousel | the same, every slide one size | Every slide shares ONE background and type system. Vary the content, never the theme. |
| Animated text reel | 1080 by 1920, 14 to 20 seconds, silent | At least three in a full batch. The hook is already on screen at frame 0 (finished, or typing with its first words in). A visual in every scene (a motion graphic, or a picture or clip when the project's look allows backgrounds). Inside the Reels safe zone. Method: `modules/design/rules/reels-method.md`. |

An animated reel is drawn by a `seek(t)` function, so every frame can be rendered exactly.
It ships silent; the owner adds music on Instagram, which is why it is a reminder post.

## Always

- **Exactly one watermark** per canvas, reading the project's `watermark` (unless the project
  sets `design.watermark: false`; reels carry none unless `design.watermark_on_reels`). No other
  identity mark: no name card, no tagline about the person, no avatar in a corner.
- A real picture of the subject where the piece is about a thing (a product, a place, a
  company's real logo). Never a decorative or generated image standing in for a real one.
  Check a logo or a cut out on the RENDERED image, not just the source file.
- Nothing under 28 px. Nothing over a face. No text in the corners except the watermark.
- No format label or slide number printed on the image.
- No long dashes. None of the project's `brand.colors.never`.
- Real quotes only, credited honestly.
- For the strongest cover led ideas, make two versions where it helps the reviewer choose
  (for example with and without the person's photo) and let them pick at the gate.

## Check before the gate

`node scripts/ig-render.mjs <index.html> --client <slug> --check` must pass, then render
and LOOK at every file it writes. For each reel look at the first frame, a middle frame
and the last frame.
