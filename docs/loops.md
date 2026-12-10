# Growth loops

The growth loops keep learning from what you already post. Each one is off until you turn it on,
and none of them can post anything the review page did not approve: every trial reel, test cut,
and new cut goes through a review gate first, and every send checks the page's signed stamp
(see `docs/publish.md`, "The approval stamp").

| Loop | What it does | Turn it on |
|---|---|---|
| Trial reels | gives each approved clip up to three more chances with people who do not follow you | `modules.trials: true` |
| Format tests | learns which look works best for your clips, on TikTok | `modules.formats: true` |
| Clip loop | recuts a TikTok clip where viewers leave, and tries again | `modules.clip_loop: true` |
| Auto start | starts the next week by itself when the schedule runs low | `modules.auto: true` |

## Trial reels

Every approved clip gets up to three more chances to reach people who do not follow the account,
as Instagram trial reels that followers never see.

1. **The first trial** is the clip exactly as approved, posted the day before its main feed post. If
   it cannot go out at least 10 hours ahead, it is skipped, never posted late.
2. **Seven days after** the main post, a slightly zoomed in copy (1.05x) goes out.
3. **Fourteen days after**, a hook trial that changes one thing: new hook words, a different look, or
   no hook. Which change a clip gets is fixed by its id, so the three kinds get compared fairly.

Slots come from `trials.times`, skip days are respected, and `graduation: manual` stops Instagram
sharing a trial with your followers by itself. Each clip is registered with its review gate and item
id when the week is booked. Before any real booking the stamp and the file are checked; a clip
without a gate is never booked, and a refusal is logged as `REFUSED` with nothing sent.

`trial-ladder.mjs measure` reads the numbers back from Buffer, and from Instagram itself if you set
`trials.metrics.source: graph`; otherwise `record` takes them by hand. `variables` compares the three
kinds of hook change, and `refeed` offers a winner again after 90 days, always through review (it is
then booked to Instagram only). `plan` and `tick --dry-run` show what would happen, offline.

The method: `modules/loops/rules/trials.md`.

## Format tests

TikTok is the testing ground for new looks (caption style, framing, the hook card, and so on).

By default the looks rotate: one post is one clip in one look, and the same clip never posts twice
within 48 hours. Each look is scored against the same clips in the other looks, so a strong clip
does not flatter a weak look. Judging uses the share of people still watching at 3 seconds, how far
people watched, and saves. Never raw views, and only after 150 views and 48 hours.

A look becomes the new default only as a clear standout: 15% above the average and 10 points clear
of second place. An A against B mode is there too, decided at 9 wins out of 12 pairs.

Variants are made by the brand's `loops.formats.render_cmd`, or handed in with `format-lab.mjs made`
when a person builds them. Every variant goes to a review gate (kind `recut`) and is checked again
before booking; a rejected one never posts. `format-lab.mjs plan` is a dry run.

The method: `modules/loops/rules/formats.md`. The looks: `modules/loops/format-lab/formats.json`, or
your own list in `loops.formats.config`.

## The clip loop (TikTok retention)

Every clip goes to TikTok first, and the loop learns from its own retention curve (how many people
are still watching, second by second).

Once a clip has 150 views and is 48 hours old, the loop checks the share still watching at 3
seconds against a target (70% by default). If the opening is weak, it makes **one change at a
time**: a tighter setup, a new hook from the clip's own words, or a later start. With
`opening_only: false` it also looks for a drop in the middle and a weak ending. Each change is a
"round", made again from the source recording, or trimmed from the finished clip when no source is
stored.

Nothing posts on its own. Every round and every winner waits on the review page (kind `recut`).
Approved rounds go to TikTok through Buffer at the loop's slot times, at most two a day. After three
rounds, two losses in a row, or three weeks, the best cut wins: it goes out as an Instagram trial
reel, then to Facebook and as a YouTube Short.

**What it needs:** Buffer, TikTok and Instagram set up, and a TikTok Studio sign in made once with
`tiktok-metrics.mjs login --client <slug>` (the reader only ever reads; it stops and tells you once if
TikTok asks for a sign in or a captcha). Supabase is optional; without it the loop keeps its tables
as files in the cache. It costs nothing beyond those accounts, plus a short Claude run per tick when
`round_maker_check` is on (`/cliploop` is that run: it looks at each round's frames before review).

Run it with `clip-loop.mjs tick --client <slug>`, or try it safely with `--dry-run`. `status` and
`report` show where every clip stands. When you check a round by eye: frame 0 shows the speaker
with a readable hook, the last frame ends on a full sentence, the round is no longer than the cut it
came from, and the captions stay on the right words after each cut.

The method: `modules/loops/rules/clip-loop.md`.

## Auto start

With `modules.auto: true`, the `auto` job checks every 15 minutes whether the main channel's
schedule is running low and, if so, starts the next week's run by itself. It still stops at both
review pages: nothing is booked until you approve it.

## The timed jobs

Everything that runs by itself is one launchd job per brand on a Mac (a crontab line on Linux),
named `com.publicist.<brand>.<job>`. One script lists, installs and removes them:

```
node $PLUGIN/modules/loops/schedule-jobs.mjs list      --client <slug>   # what is wanted, what is loaded
node $PLUGIN/modules/loops/schedule-jobs.mjs print     --client <slug>   # show the job files; installs nothing
node $PLUGIN/modules/loops/schedule-jobs.mjs install   --client <slug>   # install the wanted ones
node $PLUGIN/modules/loops/schedule-jobs.mjs uninstall --client <slug>   # remove them all
```

A job is wanted when its setting is on. Times are in the brand's time zone and converted to your
computer's. To force one on or off whatever the settings say, add a `jobs:` block to `brand.yaml`,
for example `jobs: { watch: true, reminders: false }`.

| Job | When | Wanted when |
|---|---|---|
| `auto` | every 15 minutes | `modules.auto` |
| `trials` | 07:30 and 15:30 | `modules.trials` |
| `formats` | 06:45 and 14:00 | `modules.formats` |
| `cliploop` | 06:15 and 13:00 (`loops.clip_loop.run_times`) | `modules.clip_loop` |
| `tiktok-read` | 05:30 | only through `jobs:` (the clip loop reads TikTok itself) |
| `yt-swap` | every 10 minutes | `modules.youtube` and `publish.youtube.launch_swap_minutes` is set |
| `reminders` | every 5 minutes | `modules.reminders` |
| `watch` | 08:30 | `modules.watch` |
| `intake` | every 15 minutes | `modules.intake` |
| `podcast-release` | every 30 minutes | `modules.podcast` |
| `podcast-autopilot` | 10:00 | `modules.podcast_autopilot` |
| `podcast-latest` | every 6 hours | only through `jobs:` |

Logs go to `~/.cache/publicist/<brand>/logs/<job>.log`.

## Settings and keys

- Settings: `projects/example/brand.yaml` (copy the blocks you need into your `brand.yaml`).
- Key names: `.env.example`.
