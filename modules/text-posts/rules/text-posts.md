# Text posts: LinkedIn, X and Threads

How the written posts are chosen, written and booked. The checks in `push.mjs check` enforce the
mechanical parts; the rest is method. Every number here is a default in brand.yaml `text_posts:`,
so a brand that learns something different changes its file, not this page.

## The words

- **The owner's own words.** Every card says where its words came from (`source.label`: which
  call, episode, issue or video) and how they were written (`voice`: `transcript` for their words as
  said, `model` for a trained writing model that was checked, `owner` for words they wrote). Posts
  that read as machine written lose reach on both platforms, and readers can report them.
- **Never ask for the reaction.** No "reply below", "follow for more", "repost if". X takes the
  credit away from a post that asks, and LinkedIn reads it as bait. Write the thing people want to
  answer or save instead.
- **No hashtags** (`rules.hashtags: 0`). Neither platform rewards them.
- **No long dashes**, unless the brand turns `design.punctuation.long_dash` on.
- **A link to the brand's own site is a tracked link** that names the platform and the post
  (`/go/<magnet>?src=li&post=<id>`), so clicks can be counted. The funnel module makes them.

## LinkedIn

| Format | Why | What to post | Default |
|---|---|---|---|
| Document deck (`li-doc`) | The best reach of any format in large public studies, and the most saves. Decks of 7 to 10 pages reach furthest. | One story across 7 to 10 tall pages, the payoff spread through so people finish. Made from the week's carousels and reels, laid out again as pages. | 1 a week |
| Long text (`li-text`) | Reach climbs past 1,000 characters and drops under five sentences. A personal first line or a number beats a question. | One story of 1,000 characters or more that opens on a number or a personal line, never a question. | 1 a week |
| One tall picture (`li-image`) | The highest engagement of any format; tall beats square and wide. | A personal story of about 800 characters under one tall picture. | 1 a week |
| Wide video (`li-video`) | Video overall is down, but wide video over three minutes still does well. | A wide section of a finished long video, three minutes or more, with a long caption. | 1 a week |
| Links | A link preview card costs about a third of the reach; a link typed into the text costs little. | Put the link in the body of a text or picture post. No preview card, no first comment link. | inside other posts |

Four posts a week, one a day, at least 12 hours apart (`linkedin.days`, `linkedin.times`). Write for
the save: a post people keep is the strongest signal. Comments and replies need a person.

## X

| Format | Why | What to post | Default |
|---|---|---|---|
| Short text (`x-text`) | The most views per post of any format. | 100 to 200 characters: a belief flipped, a real number, a short list. | 1 to 2 a day |
| One long post (`x-story`) or a chain (`x-thread`) | Chains have the best engagement rate but only the first post travels; long posts need Premium. | One story with the numbers up front, as one long post when the account has Premium, else a chain. | 2 a week |
| Tall video (`x-video`) | X is pushing tall video under three minutes. | Clips already cut, uploaded to X itself, never as a YouTube link. | 3 a week |
| One picture (`x-image`) | Good engagement, a third of the views of text. | Only when the picture is the point: a chart, a sheet, a screenshot. One picture, not a set. | 1 to 2 a week |
| Quote post (`x-quote`) | A quote counts several times a repost and shows as the account's own post. | A take on a story in the news. Someone has to pick the post. | 2 to 3 a week |
| Link (`x-link`) | Links are no longer held back when the post says what the link is. | The new long video with a real description, the link in the post. Booked just after the video is public (`notBefore`). | 1 a week |

Two or three posts a day, hours apart, Monday to Saturday (`twitter.times`). Posts in a row from
one account are scored at half, so the plan never stacks them.

## Threads

Off by default (`threads.enabled: false`). When a brand turns it on: short text posts of 500
characters or fewer (`th-text`), a chain for a story (`th-thread`), one picture when the picture is
the point (`th-image`). Two a day on weekdays by default. The same rules for the words apply.

## How it runs

1. The weekly run writes the cards into the Gate 2 `data.json` next to the clips and designed posts.
2. `push.mjs check <gate> --client <slug>` before the gate opens.
3. The owner approves on the review page (the page signs what was approved).
4. `push.mjs plan`, then `push.mjs dry`, then `push.mjs real`. `real` refuses without the page's
   stamp and without a clean dry run of the same plan, and books only what is not booked yet.

## How to know it works

Four weeks on the mix, then compare each format with the account's own median post. A format that
stays under the median for four weeks is cut or changed; one that stays over gets more slots.
