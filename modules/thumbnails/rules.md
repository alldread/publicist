# YouTube thumbnails from the real cutout: the method

Code: `thumbs.mjs`, the checks and settings in `lib.mjs`, drawing in `thumbs.py`
(`faces`, `match`, `click`, `board`). Tests: `tests/`.

## The rules

These are the defaults of the `house` starter. Every number and style below is a brand setting (`thumbnails.count`,
`styles`, `payoff_check`, `intro_seconds`, `launch_swap`, `keep_styles`), and a brand can add its own template
styles in its look folder (`docs/looks.md`). What never changes: the person is always their real cutout.

1. **Six per video, from the person's REAL cutout.** A real frame of the video, cut out. Never a generated person, never
   a face model: generated faces of a real person read as wrong to everyone who knows them.
2. **Three scene looks and three research looks.**
   - Scene (1 to 3): two to five huge words on the left (one line or number in the brand accent: the payoff), a
     dramatic background scene with no people in it, the speaker large on the right with a coloured glow, at most one
     real company logo the speaker names.
   - Research (4 to 6): the looks that tend to hold up on teaching channels. `board`: the lesson on a whiteboard, two or
     three lowercase words on a coloured bar, the speaker OVER the bar. `proof`: one surprising sum on a white card.
     `list`: a numbered list where only the first item can be read.
3. **Paid off in the first 45 seconds.** The thumbnail and the title open one question; the intro must answer it or
   the viewer leaves. Every idea names the exact words it is paid off by, and code finds them, word for word, in the
   first `thumbnails.intro_seconds` (45) of the transcript before anything is drawn. So does the launch title.
4. **The launch hour.** The video goes public with the most clickable honest title and thumbnail (thumbnail 1, the
   launch title). After `publish.youtube.launch_swap_minutes` (60) it changes to the pair it keeps: the settle title and one of
   the research looks. `packs.json` holds both pairs. Changing them on the platform is the publish step's job (or a
   person's); nothing here uploads anything.
5. **The kept look rotates.** Board, list, proof (`thumbnails.keep_styles`): a video never keeps the same look as the
   video before it, or every video on the channel looks alike in a few months. The ledger is
   `<cache>/<client>/state/thumb-rotation.json`.
6. **Never repeat the title.** The words say what it means or show the most shocking fact; a stranger who reads only
   the words must get a clear, surprising thought. Every number on a research look is one the speaker says.

## Picking the face

The scan (two frames a second) scores every face with MediaPipe's face landmarker: sharp, eyes open, not mid word, and
how strongly it shows each emotion (grin, doubt, serious, shock). The planner only gets the emotions the video really
shows. Each thumbnail gets a different moment (4 s apart at least). Around the pick, the single best frame is found at
full frame rate; in a long form job the same moment is looked up in the RAW recording (sharper) and used only when the
face matches (`thumbs.py match`).

A face is refused, and the next best one tried, when (`faceProblem` in `lib.mjs`):
- the cutout lost the hair (its top edge is not a tenth of a face above the hairline),
- an arm is held out (the cutout reaches more than 2.8 face widths to a side),
- on the research looks: the speaker is mid word, looking away, or has a hand up.

## Backgrounds

Your own pictures first (`--backgrounds <dir>` or brand `paths.thumb_backgrounds`), else painted by ComfyUI on the GPU
box from the planner's scene (photoreal, the right half darker, no people, no text), else the brand gradient.

## Fonts and colours

Google Fonts (SIL Open Font License), fetched once into `<cache>/fonts`: Anton for the scene words, Permanent Marker for
the board, Figtree 700 and 800 for cards and lists (`thumbnails.fonts`). The payoff colour is the brand accent; the bar
on the research looks is `thumbnails.bar_color` (default a warm rust).
