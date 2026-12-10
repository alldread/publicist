---
description: The podcast topic radar. Finds what the brand's audience is arguing about this week on other shows and in online communities, keeps only the arguments the host has a receipt for, and puts them on a board of pick up and talk cards. Nothing is posted anywhere.
argument-hint: "<client slug> [unattended]"
---

# /podradar

Find the conversations worth an episode this week, run each one through six hard gates, and
update the client's podcast topic board. The board is a page in the client's research folder
and a JSON file the weekly run can read. It never posts, uploads or schedules anything.

Arguments: `$ARGUMENTS`

- The first word is the client's slug. If it is missing, list the folders in the projects home
  and ask which one. Never guess.
- `unattended` means nobody is at the keyboard: never stop to ask; take the safe default and
  say so in the report. Scheduled runs use
  `node "$PLUGIN/modules/research/run-headless.mjs" podradar --client <slug>`, which pipes this
  file to Claude Code with the model named and calls `podradar-state.mjs mark-failed` if the run
  dies.

Everything about the client comes from their project folder. **Never fill a gap from memory or
from another client's project.**

## Where things are

- `PLUGIN` = `${CLAUDE_PLUGIN_ROOT}`. The scripts for this command are in
  `$PLUGIN/modules/research/`; the method is `$PLUGIN/modules/research/rules.md` (its podcast topic radar part).
- `PROJECT` = the client's folder (`~/PublicistHome/projects/<slug>/`, or under
  `PUBLICIST_HOME`). Read `brand.yaml` (above all `audience`, `content.avoid`,
  `research.podradar`, `sources.podcast`, `sources.newsletter`) and `voice.md`.
- `BOARD` = `paths.podradar` in brand.yaml, default `PROJECT/research/podradar/`. Written only by
  `podradar-state.mjs`. Never edit `topics.json` by hand.
- `CACHE` = `~/.cache/publicist/<slug>/podradar/`. This run's files go in
  `CACHE/runs/<today>/`.
- Keys live in `~/.config/publicist/.env`. Never print a key.

**Read the method first, every run:** `$PLUGIN/modules/research/rules.md` (its podcast topic radar part). The
gates below are judged against it, the audience in brand.yaml and the voice in `voice.md`.

## 1. Preflight

```
node "$PLUGIN/modules/research/podradar-state.mjs" preflight --client <slug>
```

It prints the board and its caps, what cools or leaves before the next run, the kill list and
the rules it switched on (`kills.rules.banProperNouns`, `kills.rules.mutedShows`), the budget,
the receipts the brand has, the dedup index, and `memory` (what the last runs parked, rejected
or had blocked: do not pay to look at those again unless something changed). `seed: true` means
the board is empty; read "Seed run" at the bottom.

If `sourceBank.shows` is 0, the brand has no watchlist yet. Say so, add nothing, and stop: the
user fills `research.podradar.shows` (the `resolve` command below finds the ids).

## 2. Credit gate

If the vidIQ tools are connected, call `vidiq_balance` (free). Under `budget.vidiq.floor`
credits, skip every paid vidIQ call and run the free arms only. Budget per run:
`budget.vidiq.planned`, hard cap `budget.vidiq.cap`. Record what you spent as `creditsUsed`.
No vidIQ connected: run the free arms only.

## 3. Discovery, cheapest first

Save each raw output in `CACHE/runs/<today>/`.

**3.1 The watchlist sweep (free).**

```
node "$PLUGIN/modules/research/podradar-sources.mjs" sweep --client <slug> --days 7
```

Read `breakouts` (2 times the show's own median or more, at least 5,000 views; `multiple` is a
fact a card may quote), `onPace` (a projection: never quote `pace`), `clusters` (hints, never
topics), `recent` (every episode from the last 14 days: read all of it), `apple` (chart moves),
and `failed` and `muted`.

**3.2 The Reddit arm (free).**

```
node "$PLUGIN/modules/research/podradar-sources.mjs" arguments --client <slug>
node "$PLUGIN/modules/research/podradar-sources.mjs" thread "<reddit url>" --client <slug>
```

`arguments` reads the brand's subreddits through Reddit's public pages. A refusal or a rate
limit ends the arm, never the run: set `result: "partial"` and carry on. `thread` gives one
post's top comments, to find the two sides.

**3.3 Beyond the list (vidIQ, only if section 2 allows it).**

```
node "$PLUGIN/modules/research/podradar-sources.mjs" probe --client <slug>
```

It hands you the next probe words and the exact parameters. Make one `vidiq_outliers` call and
one `vidiq_comment_insights` call in `discover` mode (then poll `vidiq_job_poll`, free, until it
completes). What comes back is a lead. A show worth following every week goes in
`notes.addToBank` with the entry `resolve` prints:

```
node "$PLUGIN/modules/research/podradar-sources.mjs" resolve "<show name or @handle>" --client <slug>
```

Never add a channel id that `resolve` did not mark `"verified": true`.

**3.4 The deep dive (free) on the top four candidates.**

```
node "$PLUGIN/modules/research/podradar-sources.mjs" captions <youtubeId> --grep "word|word" --client <slug>
node "$PLUGIN/modules/research/podradar-sources.mjs" comments <youtubeId> --max 60 --client <slug>
```

Both need `yt-dlp`. `captions` always returns chapters or the description's time stamps, which
give `startAt` even when YouTube refuses the caption track. For the words of one stretch, add
`--whisper --chapter "<words from a chapter title>"` (or `--from mm:ss --to mm:ss`): it
transcribes one window of at most 15 minutes, only when `OPENAI_API_KEY` or `GROQ_API_KEY` is
set. Without one it says so; use the chapters. `comments` flags planted plugs; they never count
as a side.

## 4. Filter, gates, score

Apply the method in order: the two sources rule (method section 2), then match each survivor
against preflight's `cards` and `dedup` (on the board: a confirmation, never a second card;
archived: send it again under the SAME id; retired, killed or resting: nothing). Then the six
gates, **P6, P2, P4, P3, P1, P5**, each one ends a candidate on a hit. For P5:

```
node "$PLUGIN/modules/research/podradar-sources.mjs" aitest "<the topic question>" --beats "<beat 1>|<beat 2>|<beat 3>" --out "CACHE/runs/<today>/p5-<id>.json" --client <slug>
```

Record `gates.p5 = { question, verdict, answerFile }`. Then write `fit.against`, then the score.
Log every candidate that fell, at least 3, in `rejected[]`.

To find a receipt, search the client's catalogs (`catalog-episodes.mjs` and
`catalog-coaching.mjs` build them; the notes are in the project folder and the manifests in
`~/.cache/publicist/<slug>/podcast/` and `.../coaching/`), the brand's frameworks
(`research.podradar.frameworks` or the headings of `scripts.frameworks_file`), and the
newsletter at `sources.newsletter.archive_url`.

## 5. Write the run file

Only for candidates that cleared all six gates. Write `CACHE/runs/<today>/run.json`:

```json
{
  "result": "ok",
  "creditsUsed": 10,
  "newTopics": [ {
    "id": "match-price-war", "topic": "Should an independent shop ever match a price war?",
    "whyNow": "...", "lane": "now", "heat": 4, "basis": "two-sources",
    "keywords": ["price war", "spring sale", "big box", "matching prices"],
    "evidence": { "note": "...", "obs": [ { "metric": "views", "value": 41200 } ] },
    "whoIsTalking": [ { "who": "...", "kind": "youtube", "title": "...", "url": "https://www.youtube.com/watch?v=...", "startAt": 754, "views": 31000, "multiple": 2.4, "stance": "A", "date": "YYYY-MM-DD" } ],
    "tension": { "sideA": "...", "sideB": "...", "whatBothSkip": "..." },
    "hostAngle": { "take": "...", "receipt": "...", "sources": [ { "label": "...", "url": "" } ] },
    "receiptRef": { "kind": "episode", "id": "<first 8 of recording_id>", "at": "23:13" },
    "questions": ["...?", "...?", "...?"], "coldOpen": "...", "connects": "...", "aeo": null,
    "fit": { "receipt": "...", "against": "...", "score": 3, "why": "..." },
    "gates": { "p1": "...", "p2": "the stripped question?", "p3": "...", "p4": "...",
               "p5": { "question": "...?", "verdict": "pass", "answerFile": "<the --out path>" }, "p6": "..." }
  } ],
  "confirmed": [ { "id": "...", "evidence": { "note": "...", "obs": [ { "metric": "views", "value": 45500 } ] }, "heat": 3 } ],
  "rejected": [ { "candidate": "one line", "source": "sweep", "gate": "P2", "note": "one sentence" } ],
  "notes": { "probe": "p01 and p02", "parked": ["a candidate one source short, and what it needs"], "addToBank": [] }
}
```

`basis: "breakout-plus-argument"` also needs `multiple` on the breakout source and
`"argument": { "where": "comments" | "reddit", "url": "...", "count": 212 }`.

QC every card before the check: read `topic`, `coldOpen` and each question out loud; delete the
event from `whyNow` and see that the card still stands; ask whether any other host could have
written the take (if so, the receipt is not doing its job). Then:

```
node "$PLUGIN/modules/research/podradar-state.mjs" check "CACHE/runs/<today>/run.json" --client <slug>
```

Fix the run file until it says `"ok": true`. A card that cannot be fixed honestly moves to
`rejected[]`. Never thin a card to get it through.

## 6. Commit

```
node "$PLUGIN/modules/research/podradar-state.mjs" commit "CACHE/runs/<today>/run.json" --client <slug>
```

`commit` decides status, caps, aging, the fit 5 cap, the recorded rule and the kills, and
renders `BOARD/podradar.html`. A blocked card is a logged outcome, not a crash: fix an honest
slip and commit again (two commits on one day are safe). If nothing was worth a card, still
commit a run file with the rejections, so the page's last run line stays honest. Set
`result: "partial"` when an arm was skipped.

Report in a few lines: new, confirmed, archived, blocked, rejected, credits spent, and the path
of the page.

## Other commands

```
node "$PLUGIN/modules/research/podradar-state.mjs" export-week --n 4 --client <slug>      # the best cards as prep cards (JSON)
node "$PLUGIN/modules/research/podradar-state.mjs" kill <id> --reason boring --note "..." --client <slug>
node "$PLUGIN/modules/research/podradar-state.mjs" unkill <id> --client <slug>
node "$PLUGIN/modules/research/podradar-state.mjs" retire <id> --why recorded --client <slug>
node "$PLUGIN/modules/research/podradar-state.mjs" page --client <slug>
node "$PLUGIN/modules/research/podradar-state.mjs" reset --yes --client <slug>
```

Kill reasons: `boring`, `just-news`, `not-us`, `done-it`, `too-niche`, `just-no`. Kills,
unkills and resets are a person's call. An unattended run never makes them.

## Seed run

When preflight says `seed: true`: up to `budget.vidiq.seed_cap` vidIQ credits, up to 8 new cards
across both lanes (aim for 5 to 8), every card through all six gates for real, the rejection log
still at 3 or more, and the deep dive may cover eight candidates. **A short honest board beats a
padded one.**
