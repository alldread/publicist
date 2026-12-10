# Short form method: what a short is about and how it opens

This decides **what** a short is about and **how it opens**. How it is cut is
`clip-recipe.md` and the repo's `rules/clips.md`. Where topics and hooks are borrowed
from is the repo's `rules/outlier-remix.md` (read it; this file does not repeat it). How it
ships, trial reels included, is `rules/posting.md`.

## 1. Watch time comes from a loop

Open a question in the first line, build curiosity, tell the story, land the lesson, and
close the loop at the very end. **Why:** the close is what makes people stay. A clip that
pays off in the middle loses its back half.

## 2. Three hooks work together

Aim for more than half the viewers still watching at 3 seconds. Every short has:

- **Text hook:** the words on screen at frame 0. "None" is a real choice and a variable
  worth testing.
- **Verbal hook:** the first spoken line. It lands inside half a second of frame 0.
- **Visual hook:** what moves or changes in the first second (a punch in, a prop held up,
  a whiteboard, a walk toward the camera, a listing on screen).

**Why three:** each one catches a different scroller. A clip with a strong line and a
static first frame still loses the people who never turned the sound on.

## 3. Picking the moment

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

## 4. Two ways to make the client's version

**From footage you already have.** Match the topic in the catalogs, verify it (the
scorecard in `rules/clips.md`), then cut so the verbal hook is the start point with the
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

## 5. Learning why a clip worked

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

## 6. The trial ladder as a test bench

With `modules.trials: true`, each clip goes out to non followers up to three times
(timing in `rules/posting.md`, section 7):

- **first:** the clip as shipped. This is the control.
- **zoom:** the same clip zoomed in slightly, a week after the main post. One change.
- **hook:** a week after that, one of three changes, fixed per clip so clips split about
  evenly: new hook words (`hookAlt`, written in the matched outlier's shape), a new hook
  look (a boxed label), or no hook at all.

Read the results by variable across clips: each change's views as a multiple of the same
clip's first trial, the median across clips. "No hook" landing above 1.0 means the on
screen hook is costing viewers for this person.

## 7. What is a brand setting, not a rule

- How many words a hook may carry on the bars look: 6, built into the chain (`clips.hook_max_words` sets the aim the other tools judge hooks by).
- The length aim and ceiling: `clips.target_seconds`, `clips.max_seconds`.
- Whether trial reels run and when: `trials.*`.
- Voice rules for scripts (person, punctuation bans, words to avoid): `voice.house_rules`
  and `voice.banned_phrases`.
