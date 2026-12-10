---
description: Search articles for a brand's own site, written from its own talks and podcast. Check where it stands, run a round, read and approve the staged articles in the browser, publish only the approved ones, write episode articles, and keep YouTube descriptions and show notes pointing at the site.
argument-hint: "<client slug> [status|run|review|publish|episodes|youtube|shownotes|numbers] [test]"
---

# /articles

Grow a brand's search traffic with articles that answer the questions its buyers type, written
from the brand's own words (recorded calls, podcast episodes, its voice file), checked for facts
and attribution, and **published only after the owner approves each one on a review page**.
The same module writes one article per podcast episode, adds the site link and a short answer to
YouTube descriptions, adds site links to podcast show notes, and keeps the search numbers.

Arguments: `$ARGUMENTS`

- The first word is the client's slug (the name of their project folder). If it is missing,
  list the folders in the projects home and ask which one. Never guess.
- The second word picks the job (default `status`):
  - `status`: what is drafted, staged, live, failed, and what is next.
  - `run`: one round: pick the next questions, draft, check, review by model, stage a review page.
  - `review`: open the newest review page so the owner can read and approve.
  - `publish`: copy the approved articles onto the site, unchanged. Never runs on its own.
  - `episodes`: write the next podcast episode articles and stage them for review.
  - `youtube`: plan the site link and the short answer for YouTube descriptions (review page first).
  - `shownotes`: plan site links at the end of podcast show notes (review page first).
  - `numbers`: the search numbers and the weekly search brief.
- `test` is a dry run: every script gets `--dry-run`, which writes nothing outside the cache,
  calls no model and spends nothing.

Everything about the brand comes from its project folder. **Never fill a gap from memory or
from another client's project.** If a setting the job needs is missing, ask once, then write
the answer into `brand.yaml` so the next run has it.

## Where things are

- `PLUGIN` = `${CLAUDE_PLUGIN_ROOT}`. The scripts are in `$PLUGIN/modules/search/`.
- `PROJECT` = the client's folder. Its `brand.yaml` carries a `search:` block (every field is
  explained in `$PLUGIN/modules/search/brand.fields.yaml`). The topic map is
  `PROJECT/search/topic-map.json` (example: `$PLUGIN/modules/search/examples/topic-map.example.json`).
- `CACHE` = `~/.cache/social-machine/<slug>/`: `articles/` (briefs, drafts, state, review
  folders), `episode-articles/`, `yt-desc-links/`, `yt-desc-answers/`, `shownotes-links/`, `search/`.
- Keys are optional and live in `~/.config/social-machine/.env`. **Never print a key or an id.**
  `brand.yaml` names env variables; the scripts read the values.

| Script | What it does |
|---|---|
| `articles-engine.mjs` | `map`, `pick`, `serp`, `source`, `draft`, `check`, `recheck`, `review`, `stage`, `publish`, `upgrade`, `run`, `status`. |
| `articles-volumes.mjs` | Monthly search volumes for the topic map's phrases (OpenSEO, free read). |
| `episode-articles.mjs` | `import`, `write`, `stage`, `publish`, `status`: one article per podcast episode. |
| `yt-desc-links.mjs` | Plans one site link line per YouTube video; `--apply` writes the approved ones; `--undo` opens an undo review. |
| `yt-desc-answers.mjs` | Plans a two or three sentence first person answer (and chapters) per video; `--apply`, `--undo`, `--survey`, `--learn`. |
| `shownotes-links.mjs` | `plan`, `apply`, `undo`: site and topic links at the end of show notes, through the brand's host commands. |
| `search-state.mjs` | `build`, `run`, `brief`, `mark-failed`: search numbers and the brief other jobs read. |
| `rank-check-monthly.mjs` | The monthly rank check. Spends OpenSEO credits; `--dry-run` only estimates. |
| `openseo-keys.sh` | Puts the DataForSEO and Google keys into your own OpenSEO install. |
| `search-run.sh <slug> <job>` | One entry point per job for a scheduler you set up yourself. It installs nothing. |

Every script takes `--client <slug>` and `--help`.

## Steps

1. **Check the setup.** `node "$PLUGIN/modules/search/articles-engine.mjs" status --client <slug>`.
   No topic map: help the owner write one from the example (hubs are the brand's big topics,
   each with 4 to 8 questions buyers really ask, the phrase each question should rank for, and
   keywords). No `search.content_dir`: ask where the site's Markdown posts live.
2. **Run a round** (`run`): `articles-engine.mjs run --client <slug> --n 2`. It picks the most
   valuable open questions, builds a brief from the brand's own recordings, drafts with Claude,
   runs the optional writing model, polishes, fact locks every number and name to the brief,
   checks keyword placement and the house rules, has Claude review it strictly, repairs at most a
   few flagged sentences, and stages a review page. Say how many were staged and how many failed
   and why, in one line each.
3. **Review** (`review`): start the review page with the command the run printed
   (`review-server.mjs`). The owner reads each article in full and approves or rejects it. Do not
   approve anything on their behalf, and an approval typed in chat does not count.
4. **Publish** (`publish`): `articles-engine.mjs publish --client <slug>`. It copies only the
   approved articles whose text is byte for byte what the owner read, adds the planned links in
   older posts (links only, and only when that post did not change), and marks each approval used
   so nothing goes out twice. It runs the brand's `search.publish_hook` only with `--run-hook`,
   and when `search.sitemap_url` is set it compares the sitemap before and after and raises an
   alert for any page that disappeared. There is no automatic rollback: tell the owner what
   changed and where.
5. **Episodes** (`episodes`): `episode-articles.mjs write --next 3 --client <slug>`, then `stage`.
   Episodes come from the store (`import episodes.json`) or the Supabase table in
   `modules/search/schema.sql`. The article is written as the main host; everything a co host or
   guest said is credited to them by name, and an episode with no transcript gets a short recap
   marked as one. Same review and `publish` as articles, into `search.episode_content_dir`.
6. **YouTube** (`youtube`): `yt-desc-links.mjs --client <slug>` and `yt-desc-answers.mjs --client <slug>`
   each open a review page with the before and after of every description. After the owner
   approves, `--apply` writes only those, only when the live description still equals the
   "before", and journals every change first. `--undo` opens a review that puts them back.
7. **Show notes** (`shownotes`): `shownotes-links.mjs plan --client <slug>`, review, then `apply`.
8. **Numbers** (`numbers`): `search-state.mjs run --client <slug>`. Read the brief
   (`CACHE/search/brief.md`) and tell the owner, in plain words, whether search is growing,
   flat or down since the starting line, and the two or three phrases closest to page one.

## Rules

- Nothing outbound happens without a stamped approval on a review page: no publish, no hook,
  no YouTube write, no show notes write. `test` and `--dry-run` never write outside the cache.
- Never write an article in the brand's name from memory or outside knowledge. Every fact, number
  and name must be in the brief; the fact lock enforces it.
- Never talk about SEO or AEO in the brand's public copy unless the piece is about search
  (`search.style.no_search_talk`).
- Paid OpenSEO calls happen only where the docs say so: Google results for a new article when
  `search.openseo.serp_research` is on (about 5 credits a phrase) and the monthly rank check
  (a ceiling in `search.openseo.rank_ceiling_credits`). Ask the owner before turning either on.
- Plain friendly English to the owner. No em dashes in anything you write for them.
