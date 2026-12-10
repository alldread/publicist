# How Reel Studio thinks

Reel Studio is the renderer behind every clip: a Remotion project in `modules/studio/`.
The cut chain still does the cutting (word timing, the um and pause cut, the face crop,
the sound). Reel Studio does the drawing: the hook, the word by word captions, the frame,
and the proof cards, at the footage's own frame rate. The commands are in
`docs/studio.md`; the recipe that drives it is `clip-recipe.md`.

## 1. One plan, one look

Every clip has one edit plan, `<slug>.edit.json`, beside it: the footage (`base`), the
length, the look, the hook, the timed words, the caption settings, the cues, the face and
finger track, the cutout (`matte`). **No colors live in the plan.** The theme reads them
from brand.yaml, so a brand change never means editing plans. `plan-core.js` fills in the
defaults and lists every problem a human has to fix; a plan with problems does not render.

What sits next to every clip:

| File | What it is |
|---|---|
| `<slug>.base.mp4` | the cut, mastered footage with nothing drawn on it |
| `<slug>.edit.json` | the whole look in one file; change it and render again |
| `<slug>.cues.json` | every reference found, where it anchors, its confidence, shown or held |
| `<slug>.base.track.json` | the face box and fingertip per frame, plus the camera's move |
| `<slug>.mp4.captions.txt` | the duration, the word count, the cues, the exact caption words |

## 2. The layers, bottom to top

The footage, the cards that go **behind** the person, the person's cutout, a light scrim,
the cards in **front**, the captions, the hook, the frame (on the `card` look), the debug
overlay. Why this order: a card behind the person reads as part of the room, which is the
whole point of a proof card.

## 3. The looks

| Look | What you see |
|---|---|
| `fullframe` | Vertical footage fills the frame. Hook mid frame on a soft band, big three word captions low in the frame. |
| `bars` | A 4:3 face crop centered on true black. Hook in capitals in the top bar for the whole clip, at most 6 words. Smaller regular case captions under the video. No scrim. |
| `bars169` | The same, with the whole 16:9 frame. |
| `coaching` | The old face crop over a blurred lower zone. Kept only so stored plans rebuild unchanged. |
| `card` | The footage inset in a rounded card on a blurred copy of itself, with the show label, a topic line that swipes away after a few seconds, a handle pill and a logo. All of it from `show_card.*` in brand.yaml. |
| `stage` | The fast edit: the person cut out over a clean plate of their room or a painted set, with graphics from a fixed kit. Section 5. |

Every look keeps the same rules: nothing that matters below y1600, the accent color only
on the aha and the spoken word, fonts from `brand.fonts`.

## 4. Where a card goes

1. **Measure, never guess.** The camera's move is tracked per frame. The person's cutout
   becomes a coarse grid of three channels: the face (grown to the hair), the rest of
   them, and what is blocked (a whiteboard, the hook while it is up). A run of cards is
   placed once, over its whole window, in one spot sized for its tallest card.
2. **Room mode first.** The first spot, widest first, where over every sampled frame the
   face hides at most 10 percent, the rest of them 25 percent, the card's words 10
   percent, and nothing blocked sits under it. The card is pinned to the room: it moves
   only with the camera, and the person is drawn over it.
3. **Head mode next.** When nothing clears, the card goes in front, full size, and sits
   still: above the hair, else under the chin when the head is at the top of the frame,
   else the top band. Never on the face, the hook or the board.
4. **Leave early rather than move.** When no spot is clear for the whole window, the spot
   that stays clear longest wins (at least 2 seconds) and the card leaves before the
   person walks into it.
5. **Hold rather than cover.** Nothing clear: the card is held and the plain clip ships.
6. **Things, not only cards.** A cut out object (a stack of cash, a product) can sit
   behind the head with its bottom third tucked behind the hair for a second or two. It has
   no words to keep clear, so the limits are looser.
7. **At most two on screen, in practice one.** A run shows one card at a time in the same
   spot, each replacing the last.

## 5. The stage look

A fast edit for vertical clips. The person is cut out and drawn over a clean plate of
their own room, or over a painted set. Graphics come **from a fixed kit only**: their own
words as a title on the accent block, a line icon that draws itself, a typed line, a grid
of icon tiles. Never line art generated per clip: it cannot be trusted without
supervision.

- **Beats** cover the clip end to end and touch. Each beat has a layout and its cards.
  Something changes every 2 to 4 seconds; a beat over 6 seconds is refused.
- **Layouts:** `center`, `left`, `right` (a small nudge sideways to make room for a card),
  `punch` (a tight cut in on the face), `split` (a graphic panel on top, the person below),
  `out` (the graphic fills the frame; they are heard, not seen), `back` (the set drops back
  into a dark surround when a graphic goes over the head).
- **Only a small nudge glides.** Center to a side and back is a short settle; every other
  change is a hard cut. Never slide the person in or out of frame.
- **Always a true full screen angle of the person somewhere.**
- **Words on screen follow the reading time rule** (half a second plus 4 words a second,
  2 seconds at least). The whole line appears at once; only the accent mark follows the
  voice.
- **Every change makes one quiet sound**, well under the voice. Two never land within 120
  ms of each other.
- **Saved presets:** `studio`, `loft`, `gallery` (each a set, a card family and a sound
  family). The painted set for each is a drop in file; without one, the renderer draws a
  plain backdrop in code. Which presets a brand uses is a taste call; record the pick.
- **What it needs per clip:** the cutout (`matte`) and a clean plate of the room
  (`stage.plate`). A wide source keeps the elbows in frame when the person nudges.

## 6. Motion

- **Nothing moves on tracker frames.** Positions are computed per render frame; the face
  track is interpolated before it is smoothed. A card stepping at the tracker's rate reads
  as a slideshow.
- **A card arrives, sits, breathes, leaves:** one spring in, a slow small float, one short
  exit. No sliding across the frame. Page cards keep a slight tilt; video cards, logos and
  cutouts sit square.
- **Captions pop in over 0.2 seconds** with a touch of overshoot, the spoken word in the
  accent color.
- **A number counts up** and its size is set from the final figure, so nothing jumps or
  runs off the card.
- **The hook line breaks are chosen, not left to the browser:** every line fits, the aha
  stays on one line when it can, no short word alone on the last line, no line ending on
  "a", "of", "the" or "to".

## 7. Credible sources

A proof card should lift the person. A screenshot from a nobody does the opposite.

- **Articles:** major newspapers and wire services, the top business and trade magazines
  of the brand's field, government and university sites, and named industry reports. The
  list is `clips.credible_sources` in brand.yaml.
- **Never paid placement:** contributor councils, sponsored and partner content, brand
  voice sections. Their url patterns go in `clips.exclude_sources`.
- **Videos:** big brand channels or creators with at least 1 million subscribers
  (`clips.youtube_brands`; the 1 million line is built in).
- **Every headline is checked against the claim** before it counts: three topic words in
  the real headline pass, two need a second opinion, fewer are dropped. One per outlet.
- **Real pictures only:** article cards are real phone shaped screenshots of the page,
  with ads and promo bars removed, never redrawn. A video card is drawn from the real
  thumbnail, title, channel and view count.

## 8. Gotchas

- Remotion's bundler skips symlinks, so the renderer copies footage and pictures into the
  job folder.
- The bundle is rebuilt only when the source changes. A stale look after an edit means the
  hash did not change.
- A sound wrapped in a `Sequence` plays on the composition's own timeline (absolute
  frames). Prove sound by rendering once with `--no-sfx` and comparing.
- A caption that looks dim in a still is usually its pop in. Check the group's start
  before calling it a bug.
- Anything measured on the footage (face track, board, camera, matte) is in footage
  pixels. On an inset look (`bars`, `card`) map it into the canvas once, never layer by
  layer.
