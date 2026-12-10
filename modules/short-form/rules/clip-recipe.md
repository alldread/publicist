# The clip recipe, with Reel Studio

How `/clip` and the weekly run turn footage of one person talking into a finished vertical
clip that is drawn by Reel Studio (the Remotion renderer in `modules/studio/`). The tight
cut, the scorecard and the three layers of checking live in the repo's own
`rules/clips.md`: read that first, every rule there still holds. This file adds what the
renderer brings: the look per footage type, the knobs and why each is set, the proof cards,
and the checks before anyone sees the clip.

## 1. Pick the look from the footage

| Footage | Look | Why |
|---|---|---|
| Vertical (a phone, a vertical camera, a solo vertical track) | `fullframe` | The face fills the frame; nothing to place. |
| 16:9 call or podcast track | `bars` (a 4:3 face crop between true black bars) | Everyone scrolling recognizes it, the face is no longer giant, and the empty bar gives the hook a home. |
| 16:9 where the whole frame matters (two people, a slide) | `bars169` | Keeps the full frame at the cost of a smaller face. |
| Old stored plans only | `coaching` (face crop over a blurred lower zone) | Kept so an old clip rebuilds the way it shipped. Never for a new clip. |
| A framed show clip | `card` (the footage inset in a rounded card with a label and a topic line) | For podcast clips that should look like the show. The label, handle and logo come from `show_card.*` in brand.yaml. |
| A fast edit with cut out graphics | `stage` | See `reel-studio.md` section 5. Planned by hand per clip. |

`clip-run.mjs` picks `fullframe` for a vertical source and `bars` for a 16:9 one by
itself. `--look` overrides it. **Before changing how any footage is graded, cropped or
framed, render a still, put it next to the current look and let the owner pick.** A look
change is a taste call, never a silent default change.

## 2. The knobs and why each is set

- **Full frame captions: big, three words per group, uppercase.** Four words at that size
  is too much text at once.
- **Bars captions: smaller, lighter, regular case, four words, right under the video.**
  They should be something a viewer chooses to read once the hook has them.
- **Bars hook: capitals, at most 6 words, up for the whole clip, just above the video.**
  It has to read in a half second glance; the bar would be empty otherwise. The chain
  refuses a longer one at plan time, before the cut, and at render.
- **Full frame hook: mid frame on a soft band, from frame 0, fades once the person has
  said it (at most 4 seconds).** The band makes it pop; leaving lets the footage breathe.
- **The accent phrase is the aha.** `*stars*` mark the thing revealed, never the setup.
  The color is `brand.colors.accent`.
- **Caption groups never cross a cut, a pause over 0.6 seconds or a sentence end.** A
  group that bridges a jump cut reads as nonsense.
- **The text block sits as low as the apps allow.** It leaves the top two thirds of the
  first frame for the face.
- **No handle on the video.** Every platform prints the account name right there.
- **A light gradient at the bottom, never a solid panel.** A panel reads as a template.
- **Fonts and colors come from brand.yaml** (`brand.fonts.hook`, `brand.fonts.caption`,
  `brand.colors.*`). Colors a brand never uses go in `brand.colors.never`; the renderer
  refuses a theme that carries one.
- **Pause cut at 0.3 seconds, down to about 0.2.** Tight, not clipped; short audio fades
  hide the joins.
- **A long filler or unexplained speech is flagged, not cut.** It is more likely a real
  word the aligner missed. A human listens.

## 3. Where the apps draw over a reel

On the 1080 by 1920 canvas: the status bar to about y106, the back arrow near y174 to 216,
and from about y1625 down the avatar, the username, the caption line and the audio line.
**The hook and anything that matters stay above y1600.** The right hand column of buttons
is not counted as in the way. Inside Instagram's Reels area, the top 14 percent and the
bottom 35 percent are the risky zones for words.

## 4. Proof cards: the brief comes first

A callout is a small real **picture** beside the person for the thing they are talking
about: the real article, a logo, a photo of the thing. The captions already carry the
words, so a callout is never a card of words (the word cards exist but stay off unless
someone asks).

1. **Write the brief before any picture is made.** `<slug>.brief.json`, from the
   transcript: the point in one line, the claims with their clip seconds, and for each
   claim the visuals that would prove it (`headline`, `youtube`, `github`, `homepage`,
   `logo`, `cutout`), with `run` names for two or three that belong together. Choose per
   moment, never by template: a named company gets its logo, a named thing gets a cut out
   photo of it, a claim about the world gets a run of real headlines or popular videos.
   Nothing to see means no card; an empty brief ships the plain clip.
2. **The first visual lands within 2 seconds.** A run that shows the topic is popular
   (three reputable headlines, or two or three videos with real view counts) backs the
   main point early. Later claims get one visual each, at the start of the claim.
3. **Gather the pack with real tools.** `proof-pack.mjs` captures real pages in a real
   browser, checks every headline against the claim before it counts, and writes
   `pack.json` and `pack-sheet.png`. **Look at the sheet before rendering.**
4. **Only sources that lift the person.** See `reel-studio.md` section 7. Never a small
   creator, never a paid contributor post.
5. **Use them sparingly:** about one clip in four, at most one a day, only where a real
   source backs the point. The plain clip and the callouts clip can both go to the gate
   as a pair; the one not picked is a free test.

## 5. Reading time and where a card sits

- **Every card stays up long enough to read:** half a second to notice it, then about 4
  words a second over the headline and the outlet line, never under 2 seconds, never over
  5. The renderer refuses a card that is up for less.
- **A card sits still beside the head**, tucked behind the shoulder with the person drawn
  on top of it, one shot each, alternating sides. It never moves on tracker frames, never
  follows the head around, and never sits across a jump cut (the room would jump under it).
- **The person's face may hide at most 10 percent of a card, the rest of them 25
  percent, the card's words 10 percent.** Measured on every sampled frame, not guessed.
- **When nothing clears behind them, the card goes above the hair, in front, still.**
  When even that fails, the card is held and the plain clip ships. A card is never drawn
  over the face.
- **The person is always on top, proven from the pixels.** No proven cutout, no card
  behind them.
- **A light swish as each card comes in, a higher one only when the last card of a run
  leaves.**

## 6. Length

Aim and ceiling come from `clips.target_seconds` and `clips.max_seconds` (defaults 18 to
32, ceiling 40, one long clip per batch up to 90). Some audiences reward a mix of short,
mid and long clips; if the brand wants that, set the bands in brand.yaml and pick the
moment for the band. **A long clip is a whole story, never a slow one.** Tight never means
cutting the story short: do not end on the zinger when the payoff comes right after, and
let a co host finish their point before the answer.

## 7. Checks before anyone sees it

1. **The frame sheet** (`<slug>-sheet.png`, frames at 0, 30, 60 and 100 percent): the
   hook readable at frame 0, the last frame is the person, no caption group across a cut,
   cards beside them and never on the face.
2. **`<slug>.mp4.captions.txt`:** the duration and the exact caption words, against the
   scorecard's transcript.
3. **`<slug>.fillers.after.json`:** 0 left, or what was flagged for a human ear.
4. **`<slug>.cues.json`:** a cue marked `hold` did not render. Promote it by setting
   `render: true` in `<slug>.edit.json` and rendering again; drop a wrong one with
   `render: false`.
5. **Proof cards:** the layer check passes (the person on top of every card) and the card
   stills look right. A fail means ship the plain version.
6. **`SLIDE ONLY`:** a stretch where the face is gone for over a second (a cut to slides
   alone). Recut around it or cover it with other footage. Slides on a screen behind the
   person while they talk are fine.
7. **Length** against the gate above. Over the ceiling, say so.
8. **The sound** reads about minus 16 LUFS.

If any check fails, fix it and render again before anyone sees it.

## 8. Gotchas

- **Recutting under the same slug:** move the old `<slug>.aligned.json`,
  `<slug>.words.clip.json` and `<slug>.tight.edl.json` aside first. The tight pass reuses
  a cached alignment and quietly keeps only the old range.
- **An output folder with a space in its path** can break the render script. Keep the
  default under the cache folder.
- **A trim on a finished clip** must land on a caption group boundary; recompose from
  the words file instead of trimming blind.
- **A plan carries its own `captions` block**, which wins over the look's default. Changing
  a default does nothing to an existing plan.
