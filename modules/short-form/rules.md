# Short form: the method

## The clip recipe, with Reel Studio

How `/clip` and the weekly run turn footage of one person talking into a finished vertical
clip that is drawn by Reel Studio (the Remotion renderer in `modules/studio/`). The tight
cut, the scorecard and the three layers of checking live in the repo's own
the root `rules.md` (The clip recipe): read that first, every rule there still holds. This file adds what the
renderer brings: the look per footage type, the knobs and why each is set, the proof cards,
and the checks before anyone sees the clip.

### 1. Pick the look from the footage

| Footage | Look | Why |
|---|---|---|
| Vertical (a phone, a vertical camera, a solo vertical track) | `fullframe` | The face fills the frame; nothing to place. |
| 16:9 call or podcast track | `bars` (a 4:3 face crop between true black bars) | Everyone scrolling recognizes it, the face is no longer giant, and the empty bar gives the hook a home. |
| 16:9 where the whole frame matters (two people, a slide) | `bars169` | Keeps the full frame at the cost of a smaller face. |
| Old stored plans only | `coaching` (face crop over a blurred lower zone) | Kept so an old clip rebuilds the way it shipped. Never for a new clip. |
| A framed show clip | `card` (the footage inset in a rounded card with a label and a topic line) | For podcast clips that should look like the show. The label, handle and logo come from `show_card.*` in brand.yaml. |
| A fast edit with cut out graphics | `stage` | See "How Reel Studio thinks", section 5, below. Planned by hand per clip. |

`clip-run.mjs` picks `fullframe` for a vertical source and `bars` for a 16:9 one by
itself. `--look` overrides it. **Before changing how any footage is graded, cropped or
framed, render a still, put it next to the current look and let the owner pick.** A look
change is a taste call, never a silent default change.

### 2. The knobs and why each is set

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

### 3. Where the apps draw over a reel

On the 1080 by 1920 canvas: the status bar to about y106, the back arrow near y174 to 216,
and from about y1625 down the avatar, the username, the caption line and the audio line.
**The hook and anything that matters stay above y1600.** The right hand column of buttons
is not counted as in the way. Inside Instagram's Reels area, the top 14 percent and the
bottom 35 percent are the risky zones for words.

### 4. Proof cards: the brief comes first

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
4. **Only sources that lift the person.** See "How Reel Studio thinks", section 7, below. Never a small
   creator, never a paid contributor post.
5. **Use them sparingly:** about one clip in four, at most one a day, only where a real
   source backs the point. The plain clip and the callouts clip can both go to the gate
   as a pair; the one not picked is a free test.

### 5. Reading time and where a card sits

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

### 6. Length

Aim and ceiling come from `clips.target_seconds` and `clips.max_seconds` (defaults 18 to
32, ceiling 40, one long clip per batch up to 90). Some audiences reward a mix of short,
mid and long clips; if the brand wants that, set the bands in brand.yaml and pick the
moment for the band. **A long clip is a whole story, never a slow one.** Tight never means
cutting the story short: do not end on the zinger when the payoff comes right after, and
let a co host finish their point before the answer.

### 7. Checks before anyone sees it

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

### 8. Gotchas

- **Recutting under the same slug:** move the old `<slug>.aligned.json`,
  `<slug>.words.clip.json` and `<slug>.tight.edl.json` aside first. The tight pass reuses
  a cached alignment and quietly keeps only the old range.
- **An output folder with a space in its path** can break the render script. Keep the
  default under the cache folder.
- **A trim on a finished clip** must land on a caption group boundary; recompose from
  the words file instead of trimming blind.
- **A plan carries its own `captions` block**, which wins over the look's default. Changing
  a default does nothing to an existing plan.

## How Reel Studio thinks

Reel Studio is the renderer behind every clip: a Remotion project in `modules/studio/`.
The cut chain still does the cutting (word timing, the um and pause cut, the face crop,
the sound). Reel Studio does the drawing: the hook, the word by word captions, the frame,
and the proof cards, at the footage's own frame rate. The commands are in
`docs/studio.md`; the recipe that drives it is "The clip recipe" above.

### 1. One plan, one look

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

### 2. The layers, bottom to top

The footage, the cards that go **behind** the person, the person's cutout, a light scrim,
the cards in **front**, the captions, the hook, the frame (on the `card` look), the debug
overlay. Why this order: a card behind the person reads as part of the room, which is the
whole point of a proof card.

### 3. The looks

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

### 4. Where a card goes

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

### 5. The stage look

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

### 6. Motion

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

### 7. Credible sources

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

### 8. Gotchas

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

## Short form method: what a short is about and how it opens

This decides **what** a short is about and **how it opens**. How it is cut is
"The clip recipe" above and the repo's `rules.md` (The clip recipe). Where topics and hooks are borrowed
from is the Outlier Remix section of the repo's `rules.md` (read it; this file does not repeat it). How it
ships, trial reels included, is the root `rules.md` (Posting and channel rules).

### 1. Watch time comes from a loop

Open a question in the first line, build curiosity, tell the story, land the lesson, and
close the loop at the very end. **Why:** the close is what makes people stay. A clip that
pays off in the middle loses its back half.

### 2. Three hooks work together

Aim for more than half the viewers still watching at 3 seconds. Every short has:

- **Text hook:** the words on screen at frame 0. "None" is a real choice and a variable
  worth testing.
- **Verbal hook:** the first spoken line. It lands inside half a second of frame 0.
- **Visual hook:** what moves or changes in the first second (a punch in, a prop held up,
  a whiteboard, a walk toward the camera, a listing on screen).

**Why three:** each one catches a different scroller. A clip with a strong line and a
static first frame still loses the people who never turned the sound on.

### 3. Picking the moment

- **The face has to be on screen.** A catalog line says what was said, not what the
  picture shows. Course recordings are often slides with a small corner box; a `SLIDE
  ONLY` warning from the clip engine means the moment is dropped, not shipped.
- **Search the on camera sources first** (talks, studio and event footage, podcast
  video). Slide heavy recordings prove the person said it; turn them into a script for the
  person to say to camera instead.
- **Vertical event footage** can lose the head in the bars crop. Pass `--look fullframe`
  when the source is 9:16.
- **One sharp beat, a landing line, then the hand off.** The clip does not deliver the
  whole framework.

### 4. Two ways to make the client's version

**From footage you already have.** Match the topic in the catalogs, verify it (the
scorecard in the root `rules.md`, The clip recipe), then cut so the verbal hook is the start point with the
right angle, the text hook is in the borrowed shape, and the visual hook copies the first
move where the footage allows. The clip carries `outlierRef` so the numbers later show
which shapes work for this person.

**A pre edited script for a filming day.** 20 to 35 seconds, the loop structure, built
only on a real story or fact from this person (catalogs, books, talks; nothing invented).
Write it in their voice with the trained writing model and its checker. Beside each script
sits an **edit pack**: the text hook, the look, and the proof card and b roll cues, with
the visual hook written in as a stage direction ("hold the listing up to the camera").
Once they record, `/clip --takes <folder>` with the pack gives a finished clip without an
editing pass.

### 5. Learning why a clip worked

1. **Judge in chunks, not as a whole.** A short is a hook, a body, a re hook, a second
   body and a close. Record where each chunk starts in the edit plan. A drop at a chunk
   border on the retention curve says which chunk lost people. A flop usually has one bad
   ingredient, not a bad idea.
2. **Change one thing per test.** A new hook keeps the topic, the cut and the look the
   same. Two changes at once leave nothing readable.
3. **Compare like with like.** A clip is judged against the median of clips with the same
   goal and the same kind (bars clips against bars clips, top of funnel against top of
   funnel), never against the whole account.
4. **Write the guess down first.** One line in the clip's meta before it posts ("the two
   numbers shape beats the plain line on 3 second hold"). The numbers prove it or kill it.
   A shape that wins twice becomes a rule.
5. **About five clips before a variable means anything.** Do not change course on one.

### 6. The trial ladder as a test bench

With `modules.trials: true`, each clip goes out to non followers up to three times
(timing in the root `rules.md`, Posting and channel rules, section 7):

- **first:** the clip as shipped. This is the control.
- **zoom:** the same clip zoomed in slightly, a week after the main post. One change.
- **hook:** a week after that, one of three changes, fixed per clip so clips split about
  evenly: new hook words (`hookAlt`, written in the matched outlier's shape), a new hook
  look (a boxed label), or no hook at all.

Read the results by variable across clips: each change's views as a multiple of the same
clip's first trial, the median across clips. "No hook" landing above 1.0 means the on
screen hook is costing viewers for this person.

### 7. What is a brand setting, not a rule

- How many words a hook may carry on the bars look: 6, built into the chain (`clips.hook_max_words` sets the aim the other tools judge hooks by).
- The length aim and ceiling: `clips.target_seconds`, `clips.max_seconds`.
- Whether trial reels run and when: `trials.*`.
- Voice rules for scripts (person, punctuation bans, words to avoid): `voice.house_rules`
  and `voice.banned_phrases`.

## Captions for clips

The caption method for every post (the job of a caption, the mix, the shape menu, the
batch floor, the five checks, the patterns to kill) lives in the repo's
the root `rules.md` (Captions). Read it first; this file only adds what is specific to short clips
and says which parts are brand settings.

### 1. Clip captions

- **Rotate three shapes across a batch of clips:** the `line` (the clip's own best
  sentence, word for word), the `pull` (one to three sentences that set up the moment and
  make people watch to the end without giving the payoff), and the `explain` (the person
  explaining the idea behind the clip in fresh words). **Why:** a batch of identical one
  liners reads as machine made, and a batch of paragraphs buries the clip.
- **Never repeat the hook on screen word for word.** The viewer already read it.
- **Never recap the clip.** Cover the video and read the caption: if it tells you what
  the video said, cut it.
- **A clip that rides a news story or someone else's video says what happened**, lightly,
  so a cold viewer can follow.
- **No hashtags by default on clips.**
- **No attribution line on a private call clip,** and never a member's name.
- **The searchable phrase goes in the video title** (the YouTube Short title), not in the
  caption.

### 2. The one call to action

- **A lead magnet keyword line is the only call to action, on about one post in three.**
  It comes from `lead_magnets[].cta_lines` in brand.yaml, only where the magnet's `fits`
  line is true for the clip. Most clips carry none.
- **A podcast clip may carry the podcast keyword line** as its hand off. The generic
  attribution line (`sources.podcast.attribution_line`) is only for a blurb or story with
  no keyword, never both.
- **Never a link in an Instagram caption.** The other channels get their own form when the
  batch is pushed (the root `rules.md`, Posting and channel rules, section 6).

### 3. Written in their voice, then checked

Draft the facts and the length, run the brand's trained writing model, check, and repair
with the smallest edit. Read three rows of the caption swipe file (`paths.caption_swipe`)
before writing the first caption of a batch.

### 4. Brand settings, not rules

These were one person's taste in the system this came from. Each brand sets its own:

| Taste | Where it lives |
|---|---|
| Punctuation bans (dashes, hyphens) and the point of view (first person or not) | `voice.house_rules` |
| Words and phrases never to use | `voice.banned_phrases` |
| Which keywords exist and their lines | `lead_magnets` |
| Emoji: none by default, one on a feeling post | keep the default, or add a line to `voice.house_rules` |
| How many keyword posts a week | keep about one in three, or say otherwise in `voice.house_rules` |
