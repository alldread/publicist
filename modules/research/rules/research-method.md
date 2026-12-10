# Research: the method

The weekly research pass answers one question: what should this brand make next, and why
now? It reads the real people this audience already watches, what is beating its own
creator's normal numbers, what is moving in the field and around it, and the brand's own
back catalog. It ends in one file, the research brief, that the weekly run builds on.

Examples use the invented brand in `projects/example/` (Alex Sample, Example Garden Co).

## The rules that never bend

1. **Numbers are measured or missing, never guessed.** If a tool gave the view count, write
   it. If nothing could read it, write "not measured". A guessed outlier poisons every
   decision after it.
2. **Read the people, not the search results.** Competitors are read on their own channels
   and profiles (`sources.competitors`), not through a generic search that happens to
   mention them.
3. **Say what you watched and what you skimmed.** "Watched three, skimmed nine" is useful.
   Pretending to have watched is not.
4. **Headlines are not content.** A story is worth building on only after going five layers
   deep (below).
5. **Nothing already used.** Check the ledger (`paths.ledger`) before you research a thing
   the brand has already covered, clipped or watched.

## Tools, and what to do without them

| Need | With the tool | Without it |
|---|---|---|
| View counts, outliers, a creator's median | vidIQ MCP (`vidiq_instagram_tiktok_outlier_search`, `vidiq_channel_videos`, `vidiq_outliers`) | Open each competitor's profile with WebFetch and compare this month's posts with their usual numbers. If the platform hides counts, mark the outlier step "skipped: no view data". |
| What a video actually says | a video watching skill (for example `/watch`) | `yt-dlp --write-auto-subs --skip-download <url>` for the captions, or the platform's own transcript; read the description and pinned comment. Say "read the transcript, did not watch". |
| Search | WebSearch | `modules/research/web-search.mjs` (a real browser, for unattended runs) |
| Reddit | WebFetch on the subreddit | `modules/research/reddit-read.mjs` (the public pages, polite, no account) |
| Trend sounds | `/radar`'s board | the free teaser in `radar-sources.mjs` |

vidIQ costs credits. Keep a floor (default 200) so the daily radar never starves, and cap a
research pass at about 100 credits: roughly six outlier searches and six breakdowns.

## 1. Competitors, across platforms

For each entry in `sources.competitors`: this week's uploads, what is winning for them by
plays, and the format and the how (talking head, a walk, a prop, a whiteboard, a split
screen, an aphorism on screen). Record each one's top three captions word for word, with
plays and length, as new rows in the caption swipe file (`paths.caption_swipe`). In the
brief, per competitor: their theme this week, what is working and how, and the gap the
brand can own. Add a dated line per competitor to `paths.competitor_watch`.

## 2. Outliers

Follow `rules/outlier-remix.md` in the plugin's root. In short: short videos from the last
30 days at **five times or more their own creator's median views**, in the brand's field.
Skip creators whose median is under about 500 views unless the video passed 100,000. Keep
about six the host could honestly say, mixing shapes, and break each into topic, format,
text hook, verbal hook, visual hook and loop. A shape or topic seen twice is a pattern.
Borrow the shape, never the words. Then look for a moment the host has already said on
camera (the podcast and call catalogs) and record the best match, or "no on camera match".

Also list the brand's OWN outliers (the ledger's "What worked"): each gets one remake in a
different format.

## 3. Trends, two layers

- **In the field:** seed from `content.search_seeds` and `content.pillars`. When the mix is
  reach heavy, seed from stories, mistakes, opinions and `content.interests` first.
- **Wider:** the business and cultural shifts moving right now, with who is riding them and
  how, even when the brand will not ride them.
- Mark each trend NEW or RECURRING against the research archive (`paths.research_archive`).
- Paste the boards: `research-brief.mjs boards` gives the trend radar, the podcast radar and
  the ideas bank as a section, so the brief shows what the daily systems already found.

## 4. News, five layers deep

Search this week's news in the field AND in the host's interests and `sources.outlets`.
For the three to five strongest stories go five layers deep:

1. the full story (the original source, not a rewrite),
2. the human story (read whole interviews),
3. the public reaction (real comments, credited honestly; never invent a quote),
4. a contrasting example,
5. an unexpected connection to the brand's world.

## 5. The newsletter

WebFetch `sources.newsletter.archive_url` and pull this week's issues: title, date, central
argument, quotable lines, numbers. Skip issues the ledger lists.

## 6. Watch the standouts

From sections 1 to 4 pick the two to four videos most worth building on and watch them (or
read their transcripts, and say so). Write the real hook, the core claim, what worked, and
the angle the brand can take or counter. Add each to the ledger's "Watched videos" table.

## 7. The brief

`WEEK/research-brief.md`, where `WEEK` is printed by `research-brief.mjs where`. Sections,
in this order (`research-brief.mjs check` verifies them; write "none this week" rather than
leaving one out):

- `Mix: 3 reach to 1 core` (from `content.mix`)
- `## What worked last time` (from the ledger)
- `## Trends` (NEW or RECURRING, both layers), then the `## Boards` digest
- `## Competitors` and `## Caption read` (two lines)
- `## Outliers` (each with what it borrows and the on camera match)
- `## Stories` (with source links)
- `## Newsletter`
- `## Clip candidates` (about twice as many as the week needs)
- `## Recurring and emerging patterns` (four to six lines)

Then add a dated entry to the research archive.
