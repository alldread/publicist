# Loops rules

## Trial reels: the method

Engine: `modules/loops/trial-ladder.mjs` (tests: `modules/loops/tests/loops.test.mjs`). Settings: the `trials:`
block in brand.yaml (every field and default in `projects/example/brand.yaml`). Off until `modules.trials: true`.

### Why

Instagram trial reels are shown to people who do not follow the account. Followers never see one, so a trial never
counts toward the feed's pace or its order. One approved clip can reach new people several times, each time with one
thing changed, and the numbers say which change helped.

### The ladder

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

### The approval rule

Every clip is registered with the review gate it was approved in (`gateDir` and `id`). Before any real booking the
tick checks the stamp: the first trial must be the approved file byte for byte, the zoom trial is checked against
the approved original it was made from, the hook trial against its own approved alternate. A clip registered
without its gate is never booked. A refusal is logged as `REFUSED` and nothing goes out. `--dry-run` books nothing.

### The numbers

`measure` reads views, reach, saves and shares back for every booked trial and main post (from the Graph API when
`trials.metrics.source: graph`, else typed in with `record`). `variables` compares the hook trial's three kinds of
change across clips. A small sample is a lean, not a law.

## Format tests: the method

Engine: `modules/loops/format-lab.mjs` (tests: `modules/loops/tests/loops.test.mjs`). The looks and the tests
live in `modules/loops/format-lab/formats.json` (or the brand's own file, `loops.formats.config`). Settings: the
`loops.formats:` block in brand.yaml. Off until `modules.formats: true`.

### Why

A second platform (TikTok by default) is the testing ground for new looks: caption size, hook style, cuts, a graphic
behind the person. Enough test posts give a real answer about whether to switch the house look.

### Two ways to test

- **A against B** (`mode: "tests"`): one question at a time, the house look against one changed thing. A pair is one
  moment rendered both ways, posted at least 48 hours apart with the same caption, the order alternated, so only the
  format differs. One side has to win `wins_needed` of `pairs_needed` judged pairs; if neither can, the test is even.
- **Every look at once** (`mode: "arms"`, the default): the looks rotate. One post is one clip in one look, and a clip
  never posts twice inside 48 hours. A look is scored against the SAME clips in the other looks (`rankArms`), so a
  strong clip lifts nothing. Once every look has `min_posts_per_format` measured posts the owner gets the ranking.
  A look only becomes the default when it is a standout: 15% above the same clips' average and 10 points clear of the
  second.

### Judging

The same comparison as the clip loop: held at 3 seconds, how far through, saves per view. Never raw views. A post is
only judged once it has 150 views and is 48 hours old.

### Making the variants

A `patch` look is rendered from the clip's own edit plan by the brand's `render_cmd` with no one involved. A `maker`
look (a graphic laid out per clip) waits for someone to make it and hand it in with `made`. No art is generated per
clip without a person looking.

### The approval rule

Every variant goes through a review gate (kind `recut`) before it can be booked. The tick checks the stamp and the
file before it reads the queue; a rejected variant is marked failed and never posts. `plan` and `tick --dry-run`
book nothing.

## The TikTok retention clip loop: the method

The code is `modules/loops/clip-loop.mjs` (the judge and the booking), `clip-lab.mjs` (the numbers) and `tiktok-metrics.mjs` (the reader). This file is the why and the rules. Settings live under `loops.clip_loop` in the brand file (see `projects/example/brand.yaml`).

### What it is for

- **Every clip improves itself first.** A clip is not finished when it posts. Its own retention curve says where viewers left, and the next cut fixes that one thing.
- **Evidence, never a score.** The loop shows real counts and rates. It never invents a ranking number.
- **One change at a time.** A round changes ONE thing, so the numbers say what that change did.
- **TikTok is the testing ground, Instagram gets the winner.** Instagram followers only see the cut that held viewers best, and they see it first as a trial reel, which Instagram shows to non followers and never counts against the account.
- **A person approves every post.** Each round and each winner goes through the review page before it is booked. The judge proposes, the owner decides.

### How it runs

1. A clip posts to TikTok the normal way. The reader (`tiktok-metrics.mjs`) lists the account and reads each video's retention curve from TikTok Studio, then matches each video to the clip it came from (by the caption's opening block and a 12 hour window around the booked time).
2. `open`: every matched clip from the start date on becomes a **lineage**. The original is round 0 and the best cut so far.
3. `judge`: a pending round is compared with the best cut; then the best cut is read for what is wrong, and ONE change is picked.
4. `make`: the round is cut (re rendered from the source recording, or trimmed from the finished clip when no source is stored).
5. The round maker (a headless Claude run, `commands/cliploop.md`) looks at the frames and skips any round that fails a check.
6. `gate`: every made round and every winner goes into one review gate. The owner opens it with `node scripts/review-server.mjs <gate>` and approves or rejects each item.
7. `post`: an approved round is booked on TikTok through Buffer at the next loop slot. A rejected round counts as tried.
8. `winner`: an approved winner goes to Instagram as a trial reel, then Facebook and a YouTube Short at the next winner time.

`tick` does steps 1 to 8 in order. It is meant to run twice a day (default 06:15 and 13:00 in the brand's time zone).

### The numbers

| Number | What it is |
|---|---|
| Held at 3 seconds | The share of viewers still watching at second 3. The test of the opening. |
| Watched | Average watch time as a share of the clip's length. |
| Finished | The share who watched to the end. |
| Saves per view | Saves divided by views, from the same list scan. |
| Where viewers left | A 3 second stretch after second 10 that lost clearly more viewers than the clip's own fade, with the words spoken then. |
| Typical clip | The median of the measured originals of the last 90 days. |

A small account's clips get a few hundred views, so small differences are noise. The rules are built for that.

### The rules

1. **Thin data is never judged.** A clip needs at least `min_views` (default 150) views and `min_age_hours` (default 48) hours before anything is read into it.
2. **A gap must beat the noise.** One cut is ahead of another on a rate only when the gap is at least 2 points AND at least 1.64 standard errors for their view counts (two clips with 250 views each need about 7 points). Saves per view only counts when the two cuts have 8 saves between them.
3. **Ahead means two of three.** A round is ahead of the best cut when it wins at least two of held at 3 seconds, watched, and saves per view, and loses fewer. Raw views are never compared.
4. **Same age.** The older cut of a pair is read as it stood at the younger cut's age, from the stored snapshots.
5. **The target, not the typical clip.** The opening is judged against `target_hold` (default 70% still watching at 3 seconds) or the typical clip, whichever is higher. Under it by more than the noise is a **weak opening**. Judged against its own median alone, a loop can only fix clips worse than average, so the average never moves.
6. **Openings first.** With `opening_only: true` (the default) a round only ever changes the opening. With it off, mid drops and weak finishes are recut too:
   - a **mid drop** is a 3 second window after second 10 that loses at least 4 points, at least 3 points more than the clip's own fade predicts, at least twice that fade, at least 1.5 times what the window before it lost, while at least 10% are still watching;
   - a **weak finish** is a finish rate under the typical clip by more than 5 points (or the noise) on a clip over 45 seconds.
7. **The five changes, in order.** Never the same change twice in a lineage, always built from the best cut so far:
   1. a weak opening where the speaker starts after second 3: **tighter setup** (start just before the first word);
   2. a weak opening: **new hook** (a line from the clip's own words);
   3. a weak opening: **later start** (start at the next sentence after second 3, never past the clip's middle);
   4. a mid drop: **cut the middle** (the drop window, snapped to sentence edges and the clip's own joints);
   5. a weak finish: **trim the end** (land on the last full sentence before 45 seconds).
   A cut the words cannot support (no clean edge in reach) is marked tried and the next change is picked.
8. **Stop rules.** A lineage ends when nothing is left to fix, after `max_rounds` rounds (default 3), when two rounds in a row fell behind the best cut, after 21 days, or when the original is still thin after 7 days. The winner is the best cut at that point (the original when no round beat it).
9. **The same moment twice is allowed on TikTok only.** A lineage whose moment is already on Instagram runs for the lessons only and never sends a winner anywhere.
10. **The pace.** Rounds go to TikTok through Buffer, `--auto`, at the loop `slots` on the loop `days`, at most `max_per_day` loop posts a day, never within 60 minutes of now, never within 48 hours of the lineage's last post, never on the day its original or a sibling round posted, never within 12 hours of a TikTok post with the same caption opening (the matcher could not tell them apart). A round keeps its original's TikTok caption so only the edit differs. TikTok first lineages take slots before lesson only ones.
11. **Winners.** Instagram as a trial reel through Meta's API (`modules/publish/instagram.mjs --trial manual`), at most two trial publishes a day; Facebook and the YouTube Short through Buffer at the next `winner_time`, one winner a day. A trial reel Meta rejects is never published as a normal reel.
12. **Human approval, always.** Nothing the loop makes posts on its own. A round or a winner is booked only when the review page's signed stamp approves that item and that exact file (`modules/publish/approval.mjs`). `--dry-run` sends nothing and needs no approval.

### The frame checks (the round maker's job before review)

- Frame 0 shows the speaker (or the show's title card) with a readable hook, and never a guest's face that should not lead.
- The last frame lands on a finished sentence.
- The round is 60 seconds or under and never longer than the cut it came from.
- At every new cut the captions continue on the right words.

A round that fails is skipped (`clip-loop.mjs skip <round> --why "..."`): the change counts as tried and the next tick picks the next one.

### The reader (TikTok numbers)

- It keeps a Chromium profile signed into the brand's TikTok Studio and listens to what the Content list and each video's Analytics page ask for. It never posts, edits, follows or clicks anything, and never sends a request of its own.
- Only the brand's account: `tiktok_handle` pins it, any other login is refused.
- Pace: up to 40 videos a run, one at a time, 8 to 16 seconds apart. A video is read again 1 day later through age 3 days, every 3 days through 14, every 7 through 30, then frozen. The loop's own runs pass `--hot`, which reads open lineages first (at most 12, none read inside 6 hours).
- Stop rules: a login page, a captcha, a missing session or a refused request stops the run, tells the owner once, and every later run exits without opening a browser until someone signs in again. A rate limit cools off for 48 hours by itself. The loop keeps judging on the numbers it has.

### Gotchas

- The old drop finder looked from second 6 against the median of every window, so most "drops" were the tail of the opening swipe away. The loop's finder starts at second 10 and measures against the clip's own fade. `findDrops` in clip-lab.mjs keeps the old rule for the lessons report.
- Buffer gives no TikTok link, so videos are matched by caption opening and time. `tiktok-metrics.mjs match --set <clip id> <link>` pins one by hand.
- Clips that never went to TikTok stay unmatched forever and never open a lineage. That is correct.
- Signing into TikTok in a normal browser does nothing for the reader: `tiktok-metrics.mjs login` opens its own window.
