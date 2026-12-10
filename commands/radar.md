---
description: Daily trend radar. Sweep short video trends from real platform data, score each against the brand with hard gates, write ready to shoot takes, and update the trend board page.
argument-hint: "<client slug> [unattended] [seed]"
---

# /radar

Find the short video trends this brand's host could join today, prove each one with real
data, score it honestly (most candidates should be turned away), and keep a board of 15 or
fewer cards, each with an example to watch and two or three takes to shoot.

Arguments: `$ARGUMENTS`

- The first word is the client's slug. If it is missing, list the folders in the projects
  home and ask. Never guess.
- `unattended` means nobody is at the keyboard: never stop to ask, take the safe default.
- `seed` is the first run on an empty board: up to 8 new cards instead of 3.

Setup, used in every step below:

- `PLUGIN` = `${CLAUDE_PLUGIN_ROOT}`. `PROJECT` = the brand folder (`brand.yaml` lives there).
- `RADAR` = the radar folder, printed by preflight as `folder` (default `PROJECT/research/radar`).
- `RUN` = `RADAR/runs/YYYY-MM-DD/` for today. Save every raw output there.
- Read first: `$PLUGIN/modules/research/rules.md` (its trend radar part) (the method; follow it
  exactly), the brand's `voice.file`, `audience`, `content` and the `research.radar` block
  of brand.yaml, and `$PLUGIN/rules.md` (Content direction).

## 1. Preflight

`node "$PLUGIN/modules/research/radar-state.mjs" preflight --client <slug>`

It prints the board, the dedup index (every id, name, sound and example link ever seen,
killed ids included), stale takes, cards with no example video, the lanes and open slots,
the gates, and the `feedback.derived` rules that the kill list has turned on. Apply those
rules before scoring anything.

## 2. Spending check

- vidIQ connected: call `vidiq_balance`. Under `research.radar.vidiq.floor` (default 200),
  skip every vidIQ step this run and stamp `"result": "degraded"`. Never spend more than
  `research.radar.vidiq.per_run` (default 40) credits.
- `APIFY_TOKEN` set: paid mining is allowed within the caps in the method. Not set: free path only.
- Neither: the run still works on the free teaser, the free sound harvest and WebSearch.
  Say which numbers are missing; never invent one.

## 3. Discover (method section 1)

- `node "$PLUGIN/modules/research/radar-sources.mjs" teaser --client <slug> > "RUN/teaser.json"`
- Free sound harvest, for a tag or music page worth reading:
  `node "$PLUGIN/modules/research/radar-sources.mjs" render "https://www.tiktok.com/tag/<tag>" > "RUN/render-<tag>.json"`
  then `node "$PLUGIN/modules/research/radar-sources.mjs" groups "RUN/render-<tag>.json" --since <14 days ago>`.
- With a key, within the caps:
  `node "$PLUGIN/modules/research/radar-sources.mjs" apify hashtag <tag> --limit 30`
  and `node "$PLUGIN/modules/research/radar-sources.mjs" apify sound "<music url>"`.
  Add `--dry-run` to see the call without spending.
- vidIQ probes from `research.radar.query_bank` in rotation, as the method says. Keep the
  rotation in `RADAR/query-rotation.json` (`cursor`, and `lastUsed` per id).
- Watch the top example of every surviving candidate before describing it.
- WebSearch this week's audio roundups.

## 4. Filter, lane and momentum (method section 2)

Two or more creators in real data, or a chart plus an example, or a roundup plus a found
example. Known ids are reconfirmations, archived ids resurgences, killed ids nothing.

## 5. Score (method section 3), before writing anything

Mechanic, gates G1 to G7, caps, the case against, then the score. Keep the rejection log as
you go (at least three entries when anything new is carded). Re-audit the one card with the
oldest audit.

## 6. Example videos and takes (method sections 6 and 7)

Every example with a numeric `views`. Two or three takes per new card and per card whose
takes are more than 7 days old (at most 3 regenerated per run). Run the intern test and the
voice test on every take.

## 7. Write, check, commit

Write `RUN/run.json` in the shape `radar-state.mjs --help` shows (`result`, `creditsUsed`,
`apifyCost`, `newTrends`, `confirmed`, `regen`, `notes.rejected`, `notes.reaudit`).

1. `node "$PLUGIN/modules/research/radar-state.mjs" check "RUN/run.json" --client <slug>`.
   Fix what it reports and check again until it says PASS.
2. `node "$PLUGIN/modules/research/radar-state.mjs" commit "RUN/run.json" --client <slug>`.
3. Open `RADAR/radar.html` and look at it at phone width: every card has a working example
   link, takes read in the brand's voice, nothing is cut off.

## 8. Report

Five lines: what was added, confirmed, archived and rejected (with the top rejection
reasons), what was spent (vidIQ credits, Apify dollars), whether the run was degraded and
why, and the page's path.

## Seed run

On an empty board: up to 8 new cards, at least two durable, and the quotas still hold
(two 5s, five 4s at most). Log at least six rejections.

## Running it every day by itself

Set up your own scheduler to run, once a day:

`node "$PLUGIN/modules/research/run-headless.mjs" radar --client <slug>`

It skips when the last success was under 20 hours ago, holds a lock, gives the run only the
tools it needs (the list is also the spending fence: no paid tool outside it can be called),
stops a run that hangs past two hours, and on failure marks the board failed and sends a
notification. Add `--dry-run` to see exactly what it would run.

## The owner's levers

- Never show a card again: `node "$PLUGIN/modules/research/radar-state.mjs" kill <id> --reason not-funny|off-brand|seen-it|too-hard|too-young|just-no --client <slug>` (undo: `unkill <id>`).
- Retire cards now: `radar-state.mjs retire <id> --why "<reason>" --client <slug>`.
- Fresh example videos now: `radar-state.mjs rotate-embeds --force --client <slug>`.
- Empty the board (archive kept): `radar-state.mjs reset --client <slug>`.
