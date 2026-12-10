---
description: Standalone research pass. Competitors, outliers, trends, news and the brand's own back catalog, written up as the research brief the weekly run reads instead of researching again.
argument-hint: "<client slug> [unattended]"
---

# /research

Run the research half of the week on its own: read the competitors, find the outliers,
read the trends and the news, pull the newsletter and the catalogs, watch the standouts,
and write `WEEK/research-brief.md`. `/social-week` checks for a fresh brief first and builds
on it, so research can run a day or two ahead (or by itself on a schedule).

Arguments: `$ARGUMENTS`

- The first word is the client's slug. If it is missing, list the folders in the projects
  home and ask. Never guess.
- `unattended`: nobody is at the keyboard. Never stop to ask; where a step needs a person,
  write what is needed into the brief under "Open questions" and carry on.

Setup:

- `PLUGIN` = `${CLAUDE_PLUGIN_ROOT}`. `PROJECT` = the brand folder.
- `WEEK`: `node "$PLUGIN/modules/research/research-brief.mjs" where --client <slug>` prints it.
- Read first: `$PLUGIN/modules/research/rules.md` (its research part) (the method; follow it),
  `$PLUGIN/rules.md` (Outlier Remix), `$PLUGIN/rules.md` (Content direction), the brand's
  brand.yaml (`audience`, `content`, `sources`, `voice`), the voice file, and the ledger
  (`paths.ledger`): never research what the brand has already covered.

## 1. Is there already a fresh brief?

`node "$PLUGIN/modules/research/research-brief.mjs" status --client <slug> --max-age-days 3`

Exit 0 means a complete brief from the last three days exists: say so and stop, unless the
owner asked for a fresh pass. Otherwise carry on.

## 2. The parts (run them in parallel where the session can)

Use the tools the session has. WebSearch and WebFetch always work. When the vidIQ MCP is
connected, use it for real numbers (call `vidiq_balance` first; keep 200 credits back and
spend at most about 100 here). When a video watching skill such as `/watch` is installed,
use it for the standouts; otherwise fetch transcripts with `yt-dlp` and say you read
rather than watched.

- **2a. Competitors** (method section 1): each `sources.competitors` entry on its own
  channels. Captions word for word into `paths.caption_swipe`.
- **2b. Outliers** (method section 2 and `rules.md`, Outlier Remix). With vidIQ:
  `vidiq_instagram_tiktok_outlier_search` with `outlierScoreMin: 5`, the last 30 days,
  `viewsMin: 50000`, one probe each with `embeddingType` concept, hook and format; queries
  from `content.search_seeds` and the pillars. Then `vidiq_watch_shortform_content` on the
  picks. Without vidIQ: profiles by WebFetch, or "outliers skipped: no view data".
- **2c. Trends** (method section 3), plus the daily boards:
  `node "$PLUGIN/modules/research/research-brief.mjs" boards --client <slug>`.
  Unattended runs with no WebSearch can use
  `node "$PLUGIN/modules/research/web-search.mjs" --queries '["<seed one>","<seed two>"]'`.
- **2d. News, five layers deep** (method section 4). Reddit threads, when the field lives
  there: `node "$PLUGIN/modules/research/reddit-read.mjs" feed <subreddit> --sort top --t week`
  and `reddit-read.mjs thread <url>`.
- **2e. The newsletter** (method section 5).
- **2f. The catalogs.** When the brand has `sources.podcast` or `sources.coaching`, refresh
  them the way `/social-week` step 1e and 1f say (`catalog-episodes.mjs`,
  `catalog-coaching.mjs`) and search them for this week's themes. Private calls: the host's
  lesson only, no member names.
- **2g. Watch the standouts** (method section 6).

## 3. Write the brief

Write `WEEK/research-brief.md` in the order the method gives, then:

`node "$PLUGIN/modules/research/research-brief.mjs" check "WEEK/research-brief.md"`

Fix anything it lists. Add a dated entry to `paths.research_archive` and a dated line per
competitor to `paths.competitor_watch`.

## 4. Report

Four lines: the brief's path, what was measured and what was missing (and why), the three
strongest directions, and vidIQ credits spent.

## Running it by itself

`node "$PLUGIN/modules/research/run-headless.mjs" research --client <slug>` (weekly by
default; it skips when the last success was under six days ago). Schedule it yourself a day
or two before the weekly run.
