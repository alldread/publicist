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

Follow the Outlier Remix section of the plugin's root `rules.md`. In short: short videos from the last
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

# Trend radar: the method

The radar is a daily sweep for short video trends (shared sounds, formats, interactive
trends) that the brand's host could join without looking like they borrowed a costume. Each
card on the board carries the trend, an example to watch, the sound's name, how the format
works and two or three takes written for this brand, ready to shoot.

`commands/radar.md` runs it. `radar-state.mjs` owns the files, the aging and the gates.
The gates live there as code. This part is the judgment.

Examples below use the invented brand in `projects/example/` (Alex Sample, who runs Example
Garden Co and helps independent garden centers).

## 1. Real platform data first

Every card stands on real numbers from a real source, never a guess. In order of cost:

1. **The free teaser.** `radar-sources.mjs teaser`: the public TikTok trend page's top few
   hashtags and trending video creators. Logged out it shows about three rows. Three is
   normal, not a fault. When fewer than three are usable (news and memorial tags do not
   count), mark `"teaser": "thin"` in the run notes and fall through to the seed hashtags.
2. **Seed hashtags** (`research.radar.seed_hashtags`), two or three a run, oldest used first.
   Mine the meme layer, not the niche layer: a seed tag's only job is to return videos that
   share a sound. Fit is decided later, by the gates.
3. **The free sound harvest.** Two or more of the day's videos from different creators on
   the same sound IS a trending sound, found for nothing, with the example already in hand.
   `radar-sources.mjs render <tag or music page>` then `radar-sources.mjs groups <file>`.
4. **Paid mining, only when a key is set.** `radar-sources.mjs apify hashtag <tag>` groups a
   tag's top videos by sound (a few cents a call); `apify sound <music url>` confirms one
   sound. Caps per run: `research.radar.apify.max_hashtags` (default 4) and `max_sounds`
   (default 5). An `error` in the output means: carry on with the free path and stamp the
   run `degraded`.
5. **Outlier probes through vidIQ, when connected.** Take the next entries from the brand's
   query bank (`research.radar.query_bank`) in rotation. Each probe carries its
   `embeddingType` and the matching audience rescore (`research.radar.audience_rescore`):
   the `format` probes use the deliberately broad string, the `concept` probes use the
   brand's audience. Three settings matter more than the size of the bank:
   `excludeCreatorHandles` (the creators already carded, so a probe cannot return them),
   `datePostedAfter` 14 days ago, and `viewsMin` 250,000 on format probes. Keep a credit
   floor (`research.radar.vidiq.floor`, default 200) so the weekly run never starves, and a
   per run cap (`vidiq.per_run`, default 40 credits). No vidIQ: use WebSearch for the week's
   roundups and the creators' own profiles, and say in the run notes which numbers are missing.
6. **Understand the joke.** Watch the top example before writing a word about it (a video
   watching skill if installed, otherwise `yt-dlp` for the transcript and a few frames).
7. **Weekly audio roundups** from social media tool blogs (WebSearch) can open the audio
   lane: a sound a roundup names, plus one real example you found, plus the gates.

Save each raw output to the run folder (`<radar folder>/runs/YYYY-MM-DD/`).

## 2. What counts as a trend

A candidate becomes a card only when the same sound or format appears across **two or more
different creators** in real data, or it is on a chart with at least one found example, or
a roundup names it and you found a real example. A single creator's viral video is not a
trend.

Check the dedup index (`preflight`) first: known means a **reconfirmation** (more examples,
fresh numbers), archived means a **resurgence**, killed means **nothing, ever**.

A candidate that clears this filter goes to scoring as a six word mechanic plus its
examples, and nothing else. Do not name it, explain the joke or write takes yet. A drafted
candidate is a candidate nobody kills.

**Lanes.** `momentum` is only for a card with something that expires: a named shared sound
(two or more creators), or a dated hook (an event, a release, a season, a meme wave). Every
other format is `durable` and competes for the few durable slots, however new it is. When
unsure, durable. At least three momentum slots are kept for sound led cards
(`lanes.audioSlotsOpen` in preflight); while they are open, spend effort on the sound arm
before another text format.

**Momentum numbers** go on every card you touch: `obs` (real numbers only, such as
`hashtagViews`, `creators`, `topVideoViews`, `roundups`), `heat` 1 to 5 relative to today's
board, and a one line `note`. The script works out the direction from the series.

## 3. Score fit before anything is written

A fit score that never says no is worthless. These rules exist to make rejection a real
outcome.

**3.1 Name the mechanic** in six words or fewer: what the native videos actually do (the
camera, the cut, the text, the sound, the rule for joining in). "Items dropped into fixed
slots." "Sound plays, text carries the joke."

**3.2 Hard gates.** A hit is no card, logged and gone, never a point off:

- **G1 Banned mechanic.** The mechanic is on the brand's banned list
  (`research.radar.banned_mechanics`, default: dancing, pointing at floating text, lip sync
  played sincere, forced slang, explaining the joke, wealth flex played straight, punching
  down).
- **G2 Performance dependence.** It needs acting: two characters, big reactions, timing to
  a beat, a costume, a voice. If the joke dies when a non actor plays it flat in one take,
  it dies here.
- **G3 and G4, the caps** (3.3).
- **G5 Ownership and earnings reveals.** The native payoff is showing what you own, earn or
  are worth.
- **G6 Native punch down.** The format's native target is someone lower on the ladder (the
  employee, the customer who cannot pay, the broke person), judged on the native videos, not
  on your intended rewrite.
- **G7 The noun test.** Picture the format with a generic person of the host's age and look
  in the host's place. Name the ONE thing the host brings that they do not. It must be a
  noun visible or audible in the first three seconds (a real number, a document only they
  would have, a named tool, a hobby with stakes). An adjective ("authority", "presence") or
  a promise ("the takes will be funnier") fails: the generic person has adjectives too.
  Then name three different real specifics from the host's world that fill the format's
  slot today. One is a single video, not a format.

**3.3 The caps.** Both ask: does the joke need the viewer to recognize the world it comes
from? If yes, the host doing it reads as a costume and fit is capped at 2 (no card). The
brand lists its caps in `research.radar.caps`, each with the creator worlds that signal it
and the punchline tells. The defaults are `niche` (formats native to a business niche close
to the host's own, where the joke depends on that niche's insider gripes) and `lifestyle`
(teen, beauty or lifestyle native formats whose joke depends on that context). A cap lifts
only when the mechanic survives stripping the world it came from. "Nobody in that world
is doing it" is never evidence of fit.

**3.4 The scale is a rank, not a rating.**

- 5: the format IS one of the host's native moves (`research.radar.native_moves`).
- 4: mainstream, mechanic first, and the host's world supplies the specifics with no setup line.
- 3: a genuinely viral mainstream format that works because the takes are good. **3 is the
  expected score.** A board of mostly 3s is healthy.
- 2: capped, or it needs a setup line. Not cardable.

Board quotas: at most two 5s and five 4s on the board, at most three new cards and one card
above 3 per run. To give a new card a 5 when the 5s are taken, demote one in `confirmed[]`.

**3.5 Write the case against before the score.** `fit` has four fields in this order:
`mechanic`, `against` (the strongest reason to drop it, a full sentence), `score`, `why`.
Banned in `why`: the absence of a problem ("no lifestyle cap applies"), who asked for it,
the takes (they do not exist yet), and adjectives standing in for specifics. `why` may cite
only the mechanic, the examples found this run, the native move it maps to, and the nouns
from the noun test.

**3.6 The rejection log is required.** Every run that adds a card logs at least three
rejected candidates in `notes.rejected[]` as `{ candidate, source, verdict, note }`, where
`verdict` is a gate (`G1` to `G7`), a cap (`cap:<id>`), `fit:2` or `evidence` (it was not
really trending). A run that cards nothing and logs six honest rejections is a good run.

**3.7 Re-audit one old card per run:** the card with the oldest audit goes through 3.1 to
3.4 again, and either gets a fresh `fit` (with `auditedAt`) through `confirmed[]` or is
retired: `radar-state.mjs retire <id> --why "re-audit: G2"`.

`radar-state.mjs check <run.json>` applies 3.4 to 3.6 mechanically before you commit.

## 4. The durable lane

A few slots (`limits.durable_cap`, default 5) are for evergreen formats (rankings, this or
that, math reveals, list formats). They cannot be pushed off by a spiking sound, they age on
a slower clock, and confirming one means fresh examples from new creators, not view
growth. After 45 days on the board a durable card rests for 14 days, then may come back
fresh. Whenever durable slots are open, point a couple of probes at evergreen categories.

## 5. Kills are the strongest signal

The owner can kill a card with a reason: `radar-state.mjs kill <id> --reason <r>`. A kill
is permanent (blocked by id and by name). Three kills of one reason turn into a rule the
next run applies before it writes anything:

| reason | what the next run does |
|---|---|
| `off-brand`, `too-young` | treat formats native to the killed card's creators as capped |
| `not-funny` | three on one card type: stop carding that type |
| `seen-it` | do not card a format in the same family for 30 days |
| `too-hard` | reject anything that needs real editing |
| `just-no` | that card only, no lesson drawn |

## 6. The example video

Every example carries a real numeric `views`. The first embed is the most viewed example;
after that it rotates every few days through the newest proven examples, so the board never
shows the same videos for weeks. Never store thumbnail links (they expire).

## 7. The takes

Two or three per card: `title`, `hook` (the first one or two seconds), `beats` (three to six
steps a phone can shoot), `onScreenText`, `caption` (one flat line, no explaining, no
engagement bait), and the card's `difficulty`: `phone`, `phone+text` or `edit`.

Check each take:

- **The intern test:** would an intern posting from a brand account write this line?
  Forced slang, explaining the joke: rewrite or kill. If every take for a card fails, the
  format should not have passed scoring; retire it.
- **The voice test:** read the brand's voice file. Deadpan beats performance; the joke lands
  on the host, never on staff or customers.
- **House rules** from brand.yaml (`voice.no_dashes`, `voice.never_words`,
  `voice.banned_phrases`); the gates check them in code too.

## 8. Commit

Write the run file, `radar-state.mjs check` until it passes, then `commit`. The board is a
page at `<radar folder>/radar.html`. Shoot cards marked rising or peaking, never fading.

# The podcast topic radar: the method

The radar finds what the brand's audience is **arguing about** this week on other shows and in
online communities, keeps only the arguments the host has a real receipt for, and puts them on a
board as pick up and talk cards. The host opens the board ten minutes before recording. Every
card has to work cold.

`commands/podradar.md` is the run, step by step. This file is the judgment the run applies.
The examples use the sample brand: **Alex Sample** of **Example Garden Co**, whose audience is
owners of independent garden centers.

## 1. A topic is a conversation, never a headline

A headline is something that happened. A conversation is a question smart people disagree
about. The board holds conversations only.

- Headline: "A big box chain cut its spring plant prices by a third."
- Conversation: "Should an independent garden center match a price war, or sit it out?"

The event belongs in `whyNow`, one line about what set the argument off. The topic line has to
stand without it.

## 2. The two sources rule

A candidate becomes a topic only when, in real data from this run, one of these is true:

- **Two independent sources inside the last 14 days** (`basis: "two-sources"`). Independent
  means two different people holding a position. Two episodes of one show are one source. One
  guest saying the same thing on two shows is one source.
- **One breakout episode plus a live argument** (`basis: "breakout-plus-argument"`). A breakout
  is an episode at 2 times or more its own show's median views (the `multiple` from the sweep,
  never the `pace` projection). The live argument is a Reddit post with 80 or more comments and
  comments divided by upvotes of 0.5 or more, or a comment section with at least 5 pushback
  comments out of 20 real ones. Planted promotions in comments never count as a side.

Anything else is a single opinion. Log it as `evidence` in the rejection log.

**Clusters are hints, not topics.** When three shows suddenly say "peat free", that word is a
place to look. The topic is whatever owners are arguing about because of it.

## 3. The gates

Six gates, run cheapest first: **P6, P2, P4, P3, P1, P5.** Any hit ends the candidate. A gate
hit is never a lower score; it is no card, logged and gone. A candidate goes into the gates as
ONE question plus its sources and nothing else. Do not draft a take, a cold open or questions
for a candidate that has not cleared them: a drafted candidate is one nobody kills.

### P6: Dedup

Not on the board, not in the archive under another id, not killed (by id or by the words of the
topic), not a prep card handed out in the last 8 weeks, not covered on the show in the last 90
days. `podradar-state.mjs same "<a>" "<b>"` shows how the script compares two topic lines.

### P2: Not news

Delete every event, company and person from the topic line. The question must still stand and
still be worth an hour.

- Fails: "Was the big box chain wrong to cut spring prices?" Delete the chain and nothing is
  left to argue.
- Passes: "Should an independent shop ever match a price war?" The chain is one line in `whyNow`.

The stripped question goes in `gates.p2`. The script checks that it is a question and names
nobody.

### P4: Audience

The brand's audience only (`audience.who` in brand.yaml), with money on the decision. For the
sample brand: does the owner of a garden center doing $500K to $5M have to decide this? Fails:
hobby gardening tips for hobby gardeners, personal finance for employees, politics, macro news
with no decision attached, and anything on the brand's `content.avoid` list.

### P3: Tension, sides A and B

Two defensible sides, each with a link. Defensible means a smart owner could hold it and would
lose something if the other side were right. A strawman side fails. Two people agreeing loudly
is a consensus, not a conversation.

Mark each source `stance: "A"`, `"B"` or `"neutral"`. At least one A and one B. Then write down
**what both sides skip.** If you cannot name it, the host's angle has nowhere to stand and the
candidate fails here.

- Side A: "Matching the price war keeps customers from learning to shop elsewhere."
- Side B: "Matching it trains your customers to wait for a sale you cannot afford."
- What both skip: "Nobody is counting the plants that die on the bench in June."

### P1: The host's receipt

A named source from the host's own record. **No receipt, no card.** One of:

| Kind | What it is | `receiptRef` |
|---|---|---|
| Episode moment | a moment in the podcast catalog | `{ "kind": "episode", "id": "<first 8+ of recording_id>", "at": "mm:ss" }` |
| Coaching moment | a teaching moment from a recorded call | `{ "kind": "coaching", "id": "<video_id>", "at": "mm:ss" }` |
| Framework | one of the brand's named frameworks | `{ "kind": "framework", "id": "The Three Bed Rule" }` |
| Newsletter issue | an issue on the brand's newsletter site | `{ "kind": "newsletter", "url": "<issue link>" }` |

The script looks every reference up and blocks a card whose receipt is not there.

- The receipt has to be on the question. A moment about pricing does not back a take about staff.
- Prefer a moment where the host changed their mind, paid for a lesson, or did the math out
  loud. Those are what a plain AI cannot produce.
- Coaching calls are private. Cite the call by date and the moment's title: never a member's
  name, never a client's numbers, never a link.

### P5: The AI test

The point of the whole radar. Write **three beats**: the three specific things the host would
say about this question that come from having done it. Each beat is a claim, a number or a
mechanism, in one sentence. "Alex has experience with this" is not a beat.

`podradar-sources.mjs aitest` asks a plain model the question cold, then a second cold call
grades whether that answer already makes each beat. **Two or more of three beats covered means
fail**: a plain AI already says it. With only two beats, one covered fails.

- One honest retry, only when the beats were generic and the receipt holds something sharper.
  Never reword beats to slip past the grader.
- `unclear` (the model could not be reached) is a fail for this run.
- The script reads the answer file, so a verdict cannot be typed.
- A control worth running once: "How do I price plants?" with beats about cost plus markup,
  competitor prices and seasonal sales must FAIL. If it passes, the test is broken; stop carding.

## 4. Score, only after the gates

**Write `fit.against` first:** the best argument against this card, the one a skeptic would
lead with. A compliment in disguise ("the only risk is it is too good") means you have not
looked hard enough.

**Fit, 1 to 5, is a rank, not a rating.** Count the scores on the board before scoring.

- **5**: the host has lived this exact argument and the receipt is a moment of a changed mind or
  a paid lesson. At most two on the board; the script writes a third down to 4.
- **4**: the receipt is squarely on the question and the host's take splits the two sides.
- **3**: the expected score. A board of mostly 3s is a healthy board.
- **Under 3**: not a card. Log it as `fit`.

`fit.why` cites only the receipt, the sources found this run and what the host would say. Never
the absence of a problem, never who asked for it.

**Heat, 1 to 5,** is how alive the conversation is against the rest of today's board.

## 5. Lanes: now and standing

- **now**: a conversation with a clock, a wave of episodes or threads this fortnight that will
  be stale in a month. 7 slots. Cools after 7 days without new evidence, leaves at 14.
- **standing**: an argument that keeps coming around. To file one, show at least one source
  older than 30 days making the same argument next to the fresh ones. 3 slots. Cools at 28 days,
  leaves at 56, and rests for 21 days after 60 days on the board. **When unsure, now.**

## 6. The card

| Field | What it is |
|---|---|
| `topic` | A question a host would say out loud, under 140 characters. |
| `whyNow` | Two or three sentences: who started arguing, where, what set it off. |
| `whoIsTalking` | The sources, each with `who`, `kind`, `title`, `url`, `date`, `stance`, and on YouTube `startAt`: the second the argument starts, so the host can tap and hear it in under a minute. |
| `tension` | `sideA`, `sideB`, `whatBothSkip`, one or two plain sentences each. |
| `hostAngle` | `take` (the position, stated flat), `receipt` (the moment, in words), `sources`. |
| `questions` | 3 to 5 riff prompts the host answers from experience. "What did the first customer say when you stopped the spring sale?" Not research questions. |
| `coldOpen` | One line the host could open the episode with. |
| `connects` | One sentence tying it to a past episode, by date and subject. |

Every number on a card traces to a linked source on that card. A number with no link is cut.
The words follow the brand's `voice.md` and house rules; `check` enforces no dashes, banned
phrases, and the host's never words in the lines said out loud.

## 7. The rejection log

Every run that cards anything logs **at least 3** rejections, each with the gate that ended it
(`P1` to `P6`, `evidence`, `fit` or `kill`). The script refuses new cards from a run with fewer.
A run that cards nothing and logs six honest rejections is a good run. The board is allowed to
shrink.

## 8. Kills

A kill is permanent. It blocks the card's id and any topic with the same words. The reasons and
the lever each one pulls on the next run:

| Reason | Lever |
|---|---|
| `boring` | The tension was too weak. Reject sides that would not each lose something. |
| `just-news` | It read as a headline. Hold P2 harder. Three of these switch on the ban on proper nouns in topic lines. |
| `not-us` | Wrong audience. A candidate from the same ring and kind of show fails P4. |
| `done-it` | The host has covered it. Treat that topic family as recorded for 90 days. |
| `too-niche` | Too much insider language. The topic line has to make sense to someone new to the field. |
| `just-no` | A hard ban on that one topic. Draw no inference. |

**Three kills from one show inside 90 days mute that show for 30 days.** The sweep skips it and
the script blocks any card that cites it. `unkill` is the only way back, and only a person
decides that.

## 9. Confirmations

Confirm a card only when this run found new evidence for it: a new source, the same sources
measured again, an argument still getting comments. Every confirmation carries a number, with
`views` first. Never confirm a card to keep it alive. A card that cools and leaves made room for
a better one.
