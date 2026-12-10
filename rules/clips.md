# The clip recipe

How a moment of someone talking becomes a finished vertical clip. It applies to every
source: a podcast recording, a recorded call, a local file. Follow it top to bottom.

## The tight cut

People do not watch loose clips. Every clip is cut to this:

- **Zero fillers.** Every um, uh, "you know", "I mean", false start and repeated word comes
  out, counted before and after from word timing. The count after is 0. "Like" and "so"
  stay when they are real words in the sentence.
- **Only load bearing sentences.** Write the spine first (the hook, the one proof or turn,
  the landing line) and cut everything else: wind ups, restated points, side examples,
  hedges, the interviewer's setup unless the answer means nothing without it.
- **Hook first.** The first spoken words are the strongest line. Move the punch line to the
  front as a cold open when it stands alone; if reordering confuses, keep the order and
  start later. The first word lands inside half a second of the first frame.
- **Tight air.** Gaps between kept words near 0.2 seconds. No dead air at the head or tail.
- **Length.** Aim for the project's `clips.target_seconds` (18 to 32 by default) with
  `clips.max_seconds` (40) as the ceiling. At most one clip per batch may run longer, up to
  90 seconds, marked `long: true` with a one line reason. Never pad.
- **Still a whole thought.** A moment that cannot survive this cut is killed, not shipped
  loose.

## The clip's job

A hook inside two seconds, ONE sharp beat, a landing line, then the hand off (the full
episode, or a keyword). It does not deliver the whole framework. Long form does that.

## Three layers: scout, verify, check

Catalog moments are leads, not cut decisions. The tagged window is often wrong at the
edges. Never render a clip in one shot.

### Layer 1: scout

Search the catalogs for this week's themes and pull about twice as many candidates as
clips needed. Expect to kill some. Record each as `source id @ start to end` with a one
line why.

No repeats, at the level of the moment: the ledger lists every moment already clipped. A
different moment from the same recording is fine and expected. When the owner says a
moment was already used, believe them over the ledger and log it.

### Layer 2: verify, before any rendering

Read the full transcript two minutes either side of the moment, then fill a scorecard:

1. **Completeness (1 to 5).** The clip ends on a landing line with no dangling promise. It
   does not need the whole answer: take the sharpest beat and end on the nearest clean
   landing sentence after it. Never end mid sentence, mid list, or right after a framework
   is named but its promised part is not delivered. Quote the closing sentence as
   `landing_line`; if that quote does not read as an ending, it is not one.
2. **Framework integrity.** If the person names a numbered or named framework, check it on
   their own material. The hook may lean on the real name honestly. It may never claim a
   number or promise the clip does not deliver.
3. **Setup mode** (pick one): `SELF_CONTAINED` (the answer carries its own setup);
   `QUESTION` (open on the other person's question, capped at about 6 seconds and trimmed
   to the core question); `HOOK_CARRIES` (the hook on screen alone is the setup; rare, at
   most one a week, confidence 85 or higher).
4. **Understandability (1 to 5).** The cold viewer test from second one: dangling
   pronouns, unexplained jargon, references to an earlier part the viewer never heard.
5. **Edit plan.** The cut windows, with a one line reason each. Splicing windows that are
   far apart is allowed and encouraged when the answer comes in parts. Then WRITE OUT the
   spliced transcript and read it: every splice must read as natural continuous speech.
   `first_word_at` is the length of the setup window in seconds (0 when self contained).
6. **Editing (1 to 5).** Flow across cuts, nothing that refers to removed material, pacing.
7. **Confidence (0 to 100) and verdict:** `CUT`, `RESCOPE` (fix the window and verify
   again, at most two rounds) or `KILL`.

**Gates: completeness 4 or more, understandability 4 or more, editing 4 or more,
confidence 75 or more, and inside the length ceiling unless it is the batch's one long
clip.** A scouted clip that cannot pass is rescoped or killed. It is never shipped because
it was already picked.

Write the scorecard to the week's folder as `clips/<slug>.scorecard.json`:

```json
{
  "source": "podcast:<recording id>", "title": "...", "hook": "Know your cost. *Then price it.*",
  "setup_mode": "SELF_CONTAINED", "beat": "the one idea in 12 words or fewer",
  "duration": 27.4, "first_word_at": 0,
  "edl": [{ "start": "12:40", "end": "13:05", "why": "the claim and the number" }],
  "scores": { "completeness": 5, "understandability": 4, "editing": 4 }, "confidence": 86,
  "framework_check": "none named", "landing_line": "...", "splice_transcript": "...",
  "fillers": { "before": 7, "cut": 7, "flagged": 0, "after": 0 },
  "caption": "...", "captionShape": "pull", "ytTitle": "...", "verdict": "CUT"
}
```

### Layer 3: check the finished clip, before the second gate

- It ends ON the resolution, never mid word.
- Captions stay in sync across every splice: pull a frame right after each cut and check
  the highlighted word against the audio.
- The person on screen is the person talking (a call's active speaker view can flip).
- Read `<clip>.mp4.captions.txt` (the exact caption words) against the scorecard's
  `splice_transcript` and flag any difference. Do not judge caption text from stills.
- Frame 0: `ffmpeg -y -i <clip.mp4> -frames:v 1 <clip>-f0.png`, then look at it. The hook
  must be fully readable on the first frame.
- Duration: the sidecar's first line must match the scorecard and sit inside the ceiling.
- `<slug>.fillers.after.json` says 0 left, or lists what was flagged for a human ear.
- The sound line from `clip-master.mjs` reads about minus 16 LUFS.

If any check fails, fix it and render again before anyone sees it.

## The look

**A 16:9 source (a call, a composed podcast track): the black bar look, `frame: "bars"`.**
A 4:3 face centered crop of the frame (1080 by 810) sits in the middle of the 1080 by 1920
canvas on true black. The hook is in white capitals with the `*starred*` aha in the
project's accent color, at most two lines, just above the video, up for the whole clip.
It is **at most 6 words**, the person's own words, digits for numbers (`$15M`, `3X`), the
aha in stars (the aha is the thing revealed, never the setup). Captions are regular case,
48 px, four words per group, white with the spoken word in the accent color, right under
the video. Nothing fancy: for someone scrolling fast the hook has to read in a half second
glance. `frame: "bars169"` keeps the whole 16:9 frame instead of the crop (smaller face).
The tools refuse a longer hook at plan time and again before the cut.

**Vertical footage (a phone, a camera, a solo vertical track): the full frame look.**
Plan keys `frame: "full", captionSize: 72, captionWords: 3, hookPos: "center",
hookBg: "gradient", hookHold: 4`. The footage fills the frame. The hook sits mid frame on
a soft band, on screen from frame 0, holds 4 seconds and fades. Captions are uppercase,
three words per group. The whole text block sits as low as Instagram's own buttons allow.
No handle on the video: every platform prints the account name right there. No solid
panel at the bottom.

**Where the apps draw over a reel** (on the 1080 by 1920 canvas): the status bar down to
about y106, the back arrow near y174 to 216, and from about y1625 down the avatar, the
username row, the caption line and the audio line. **The hook and anything that matters
stay above y1600.**

**Sound:** every clip gets the same chain (`clip-master.mjs`): 48 kHz, high pass at 75 Hz,
light noise reduction, a de esser, a 2 to 1 compressor, loudness to minus 16 LUFS, stereo.

**Color:** off by default. `grade: "event"` is a contrast and color chain for washed out
stage footage. Before changing how any footage is graded, cropped or framed, render a
still, compare it with the current look side by side and get the owner's pick.

## The steps

1. **Word time the source range once.** Cut the audio of the range to a 16 kHz mono file
   (any length then stays under the upload limit) and run `transcribe-words.mjs` on it.
   Shift the times so they are in media seconds and save them as
   `<probe dir>/<probe>.words.json`.
2. **Pick the cut, write the hook, write the scorecard** (layer 2).
3. **Write the plan**: one JSON file for the batch, one entry per clip.

   ```json
   { "c-cost": { "probe": "ep14-a", "recording": "<riverside recording id>",
       "hook": "Know your cost. *Then price it.*",
       "cuts": [[760.2, 14.5], [791.0, 9.8]], "frame": "bars" } }
   ```

   `cuts` are `[start in media seconds, duration]` in playback order. The source is one of
   `recording` (Riverside), `video` (Vimeo) or `src` (a local file or a link).
4. **Run the tight pass, then the render.**

   ```sh
   node scripts/tight-edl.mjs plan.json <probe dir> <clips dir> render.sh --client <slug>
   bash render.sh
   ```

   The pass finds every filler with a timestamp and cuts it, cuts every pause over 0.3
   seconds down to about 0.2, writes the exact kept words in clip time, and writes the
   render script. The script renders each clip, masters the sound, checks the finished
   clip for fillers again and prints the before and after table. Put the counts on the
   scorecard as `fillers`.
5. **Look at it before anyone else does** (layer 3).
6. **Record it**: the moment goes in the ledger; the file goes to the archive after the
   gate.

## Private calls

When the project marks a source `private: true`, members are on camera:

- The host's lesson that applies to anyone is the payoff. A member's question is setup
  only, and only when your recording release covers it.
- Never a member's name, even when the setup shows their face. Never plainly personal
  details (exact money figures, health, legal trouble, anything that singles them out).
- Keep captions generic. No attribution line.
- A moment built on private details with no general lesson is skipped.

## Never a clip

- A moment that cuts away from the person to slides alone for more than a second. Recut
  around it.
- Anything on the project's `content.avoid` list.
- The other person's lines. The channel is the client's.
