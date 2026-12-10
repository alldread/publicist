# Trial reels: the method

Engine: `modules/loops/trial-ladder.mjs` (tests: `modules/loops/tests/trial-ladder.test.mjs`). Settings: the `trials:`
block in brand.yaml (every field and default in `modules/loops/brand.fields.yaml`). Off until `trials.enabled: true`.

## Why

Instagram trial reels are shown to people who do not follow the account. Followers never see one, so a trial never
counts toward the feed's pace or its order. One approved clip can reach new people several times, each time with one
thing changed, and the numbers say which change helped.

## The ladder

| Step | What goes out | When |
|---|---|---|
| First trial | the clip exactly as approved | the day before its main feed post, at a trial time. It must go first: a trial posted after the main copy is held back by the platform |
| Main feed | the weekly run's own post | as booked, untouched |
| Zoom trial | the same clip zoomed in 1.05x, made mechanically from the approved file | `zoom_after_days` after the main post |
| Hook trial | ONE change only: new hook words in the house look, the same words in a different look, or no hook on screen. Which one is fixed per clip by its id, so a rerun never picks differently | `hook_after_days` after the main post, never less than `step_gap_days` after the zoom |
| Main feed again | the best clips, offered for review again | after `refeed_after_days`. Nothing reposts without a fresh approval |

- Slots: `trials.times`, never on a `posting.skip_days` day, at most one trial per slot. A late first trial may also
  use `first_extra_times`. One that cannot go out 10 hours before its main post is skipped, never posted after it.
- `graduation: manual` means the platform never shares a trial with followers by itself.
- The caption and first comment are the main post's own, so only the step's one change differs.

## The approval rule

Every clip is registered with the review gate it was approved in (`gateDir` and `id`). Before any real booking the
tick checks the stamp: the first trial must be the approved file byte for byte, the zoom trial is checked against
the approved original it was made from, the hook trial against its own approved alternate. A clip registered
without its gate is never booked. A refusal is logged as `REFUSED` and nothing goes out. `--dry-run` books nothing.

## The numbers

`measure` reads views, reach, saves and shares back for every booked trial and main post (from the Graph API when
`trials.metrics.source: graph`, else typed in with `record`). `variables` compares the hook trial's three kinds of
change across clips. A small sample is a lean, not a law.
