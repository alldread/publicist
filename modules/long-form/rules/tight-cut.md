# The long video's cut: the method

Code: `lib/segments.mjs` (`RULE_LONG`, `longWindows`, `tightenWindow`), run by `plan.mjs`. Tests: `tests/segments.test.mjs`.

## Why the long cut is looser than a clip's

A vertical clip lives on pace: every pause over 0.3 s goes, with 0.08 s and 0.12 s pads (`RULE`). Used on a ten minute
talk that rule made a piece every 1.8 s and clipped words wherever the aligner was a little off. A long video keeps the
speaker's breaths, so it sounds like a person talking, and the cut only removes what a viewer would notice as dead.

## The numbers (`RULE_LONG`)

| Setting | Value | What it does |
|---|---|---|
| `GAPCUT` | 0.75 s | only dead air longer than this goes, trimmed to a natural pause |
| `LEAD` / `TAIL` | 0.18 s / 0.28 s | the pad before the first word and after the last word of a piece |
| `TAILEND` | 0.35 s | the pad at the very end of the video |
| `MINSEG` | 1.2 s | a piece shorter than this joins its neighbour |
| `MINFILLER` | 0.4 s | an um shorter than this stays (cutting it took the word next to it) |
| `KEEP_REPEATS` | true | "the the", "you know", "I mean" stay; cutting them mid phrase mangled the line |
| `JOIN_KEEP` | 0.6 s | two keep ranges less than this apart are joined (the dropped words stay) |
| `JOIN_PAD` | 0.15 s | at a real join the window reaches this far into the dropped part, never into a dropped word |
| `SAFE_FILLERS` | true | an um that overlaps a word is left alone |

## Checks

- Words must come out in order. The aligner now and then places a word before the one ahead of it; ingest puts such
  words back in the transcript's order before the plan runs.
- After every render the filler check (`scripts/filler-words.py --check`) listens to the finished sound for any um
  the cut missed, and the voice check (`lib/voice-check.py`) proves the sound still follows the base track.
- `LONG_FORM_RECUT=1 node plan.mjs <job>` rebuilds the cut from the saved plan without asking the planner again.
