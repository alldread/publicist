# Search (articles, episode articles, YouTube and show notes links)

People find a business by typing questions into Google and, more and more, into AI apps. This
module answers those questions on the client's own site, in the client's own words, and makes
everything else the client publishes point at those answers. Nothing it writes goes onto the site,
YouTube or the podcast feed until the owner has read it and approved it on a review page.

## What it does

1. **Articles.** From a topic map (the brand's big topics and the questions buyers really ask), it
   picks the most valuable open question, gathers what the brand has actually said about it
   (recorded calls and podcast episodes), drafts an article with Claude, optionally runs it
   through the brand's own writing model, then checks it hard: every number and name must be in
   the source (the fact lock), the search phrase must sit in the title, the opening, a heading and
   the description, the house rules must hold, and a strict Claude review looks for invented
   stories, misattributed quotes and private details. Small problems get repaired; bigger ones send
   the article back. Passing articles land on a review page. Only approved, unchanged articles are
   copied into the site's content folder, with a link added in one older related post.
2. **Episode articles.** One article per podcast episode, written as the main host from the
   speaker labelled transcript. Everything a co host or guest said is credited to them by name;
   code checks catch a guest's words written as the host's own. An episode without a transcript
   gets a short recap from its show notes, marked as one. The matching lead magnet from
   `brand.yaml` is linked at the end. Same review page, same approval rule.
3. **YouTube descriptions.** One line near the top of each long video's description pointing at
   the matching article or topic page, and (separately) a two or three sentence answer in the
   speaker's own first person words, chapters, and a clean footer with the brand's current links.
   The answer is checked in code against the video's own transcript. Every change is shown before
   and after on a review page; only approved ones are written, only if the live description has not
   changed since, and every write is journaled so it can be undone.
4. **Show notes links.** A link to the site (and a topic page when the episode clearly matches
   one) at the end of each episode's show notes, so every podcast directory that copies the feed
   carries it. Same review and undo.
5. **Search numbers.** Since the day the work went live (`search.start_line`): Google impressions
   and clicks, rank movement on tracked phrases, visitors from search and how many became leads,
   plus a short weekly brief other jobs read (phrases we can win, what went live, what the AI apps
   said, pages closest to page one).

## What it needs

Required for articles: Claude Code, a topic map (`<brand>/search/topic-map.json`, start from
`modules/search/examples/topic-map.example.json`), the folder where the site's Markdown posts live
(`search.content_dir`), and source material in the cache (the podcast and call catalogs the other
modules build). Everything else is optional and turns on when its settings or keys are there.

| Part | Needs | Accounts | Keys (names only) |
|---|---|---|---|
| Articles | Claude Code, topic map, content folder | none | `PUBLICIST_MODEL` (optional) |
| Episode articles | an episode list (JSON import, or a Supabase table from `modules/search/schema.sql`), transcripts as text files | Supabase (optional) | `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` (optional) |
| YouTube | the `googleapis` package, a Google Cloud OAuth client with the YouTube Data API on, one token per channel, `yt-dlp` for captions | Google Cloud | `YOUTUBE_CLIENT_SECRET_FILE` plus the two variables each channel names |
| Show notes | three small commands for your podcast host (list, get, update) set in `search.shownotes` | your podcast host | whatever your host commands use |
| Search numbers | OpenSEO for Google and ranks; PostHog or two Supabase tables for visits | OpenSEO, PostHog (optional) | `OPENSEO_*`, `POSTHOG_PERSONAL_API_KEY`, `POSTHOG_PROJECT_ID`, `POSTHOG_HOST` |

The YouTube part needs `googleapis`, an optional package that `node scripts/doctor.mjs --install`
puts in for you. Every key name is in `.env.example` with a one line comment, and every
brand setting is in `projects/example/brand.yaml`.

### What OpenSEO adds, and what it costs

OpenSEO is an open source SEO tool you run yourself. When it is set up (its address in
`OPENSEO_MCP_URL`, the project id named by `search.openseo.project_env`), this module reads from
it: monthly search volumes for the topic map's phrases, Search Console numbers, the rank tracker,
and IndexNow pings. Those reads are free. Two things spend DataForSEO credits that you buy:

- Google's top results for a new article's phrase, used as research in the brief. About 5 credits
  per phrase, cached for 30 days. Off unless `search.openseo.serp_research: true`.
- The monthly rank check (`rank-check-monthly.mjs`). It asks OpenSEO for a free estimate first and
  refuses to run above `search.openseo.rank_ceiling_credits` (default 6500). For about 80 phrases
  that is a few thousand credits a month.

`openseo-keys.sh` puts the DataForSEO and Google keys into your own OpenSEO install
(`OPENSEO_DIR`). Tests never call OpenSEO.

### Rough cost

- Claude: an article takes about 6 to 10 model calls (draft, polish, fact repairs, review, fixes);
  an episode article about 4 to 6. On a Claude plan this is part of your usage.
- YouTube Data API: free; each description update spends 50 of the 10,000 daily quota units, so
  about 150 updates a day at most. The scripts stop cleanly when the quota runs out.
- OpenSEO: free reads; paid calls only as listed above.
- PostHog and Supabase: their free tiers cover this.

## How to run it

Use the `/articles` command in Claude Code: `/articles <slug> status`, then `run`, `review`,
`publish`. Or run the scripts directly; each one takes `--client <slug>`, explains itself with
`--help`, and `--dry-run` writes nothing outside the cache and calls no model:

```
node modules/search/articles-engine.mjs run --client example --n 2
node modules/search/articles-engine.mjs publish --client example
node modules/search/episode-articles.mjs write --next 3 --client example
node modules/search/episode-articles.mjs stage --client example
node modules/search/yt-desc-links.mjs --client example
node modules/search/yt-desc-answers.mjs --client example --limit 10
node modules/search/shownotes-links.mjs plan --client example
node modules/search/search-state.mjs run --client example
```

To run things on a schedule, call `modules/search/search-run.sh <slug> <articles|state|yt-desc|episodes|ranks>`
from cron, launchd or a Claude Code routine. It installs nothing itself, and a run never publishes:
it only stages review pages.

Approvals: each run prints the command that serves its review page. The owner reads each card and
approves or rejects it, then submits the page. The page signs what it writes; a selections file
typed or edited by hand approves nothing.

## What to check by eye

- **Read every article in full on the review page.** The checks catch invented numbers, names and
  quotes, but only a person knows whether a story is told right or a detail is private.
- **Episode articles: who said what.** Every point from a co host or guest should carry their name.
- **YouTube answers: the voice.** The short answer should sound like the speaker, in first person,
  saying what the video says.
- **After a publish:** open the new page on the live site, check the link added to the older post,
  and check the sitemap alert (if any). There is no automatic rollback.
- **Search numbers:** the first four weeks after the starting line always say "Too early". Look at
  the trend after that, not at a single week.
