# Answer engines (AEO): the method

When a buyer asks ChatGPT, Gemini, Perplexity or Google's AI a question in the brand's
field, the brand should be the name the answer recommends. This page is how to get there and
how to measure it. The measuring is `modules/aeo/aeo-check.mjs`; the content side is the
weekly run, the articles engine and the YouTube descriptions.

## The destination: target questions

Write down the 20 to 40 questions the brand's buyers really type into an AI app. Put them in
the brand file under `aeo.queries`, grouped by `aeo.categories` (one category per buyer type
or territory). Good questions:

- are asked by someone who could become a customer, in their own words ("my garden center",
  not "garden center businesses");
- include a few "who is the best ... for ..." questions, because those are the answers that
  name people and firms;
- include the questions where the brand has something nobody else has: its own numbers, its
  own method with a name, its own recordings.

Each question has a **stable id**. Never renumber a question you keep, or the trend breaks.
A new question gets a new id; a retired one is removed and its id is never reused. Give each
one a `keywords` line: the words to search the brand's podcast and call catalogs for when
making content for that question. Mark the handful you want shown in full in the report as
`showcase: true`.

Every buyer type should have questions. A set that covers only one corner of the business
pulls all the content into that corner.

## Content rules (for everything the weekly run makes)

1. **Lead with the targets, do not be ruled by them.** The share of a week that maps to a
   target question follows the brand's reach and core mix (`content.mix`). Tag each
   direction that maps with its question id at Gate 1. A great piece that maps to nothing
   still earns its slot; leave it untagged so the mix stays visible.
2. **The winning formula stays.** Real events, hooks from the person's own interests,
   contrast pieces, an experienced take. The best AEO content is the same content aimed at a
   target territory: when two stories are equally good, pick the one whose lesson lands on
   a target question.
3. **Name the frameworks.** When a target question resolves to a named method the brand
   owns, say the name, completely and honestly. The name is what the machines latch onto.
4. **Complete answers, honest hooks.** Answer engines quote resolutions, not cliffhangers.
   The whole answer belongs in the long video, the article and the podcast; a clip lands on a
   sentence with no dangling promise.
5. **No AEO talk in the brand's own content** unless the brand is about search. Use the
   method; never post about it. (A brand file can turn this off.)

## Framing (what the machines read)

- **One name, always the same.** The person and the brand are written exactly the same way
  everywhere, with one canonical bio. No nicknames or alternate titles in titles and
  descriptions.
- **Name next to the category.** The machine needs the brand's name near the category words
  ("garden center consultant", "price plants") in text it can read. Work the category phrase
  into YouTube titles, Short titles and on screen hooks naturally. Never stuff keywords.
- **Answer shaped.** Lead with the question the buyer asks, often word for word, then a
  complete answer with specifics and real numbers, short enough to be quoted whole. This is
  for scripts, titles, articles and descriptions. A caption is not the answer surface.
- **YouTube titles and transcripts are the strongest measured signal.** Clips posted as
  Shorts with a question shaped title are a weekly drumbeat of titled, transcribed answers.
- **Freshness beats evergreen** for the engines that search live. A steady weekly drumbeat
  in the same territories beats one big piece.
- **Cite your own record.** Descriptions and articles point at the brand's own crawlable
  pages (the episode page, the article), so the machines can quote the source.
- **Let the crawlers in.** The brand's site should give every AI crawler (OAI-SearchBot,
  ChatGPT-User, GPTBot, PerplexityBot, ClaudeBot, Googlebot, Bingbot) a normal page with the
  full text. Check `robots.txt` once.

Not built on purpose: self ranked "best of" lists, date only updates, mass produced pages,
press release tricks. They work briefly and then they hurt.

## Measuring: the race check

`aeo-check.mjs run` asks the questions; `judge` grades every answer; `report` keeps score.

| Verdict | Meaning |
|---|---|
| Recommended | The brand is THE answer or the top pick |
| Considered | Named as one of several contenders |
| Mentioned | Appears in passing, not positioned |
| Absent | Not in the answer at all |

The score is 0 (absent everywhere) to 100 (recommended everywhere). For every answer the judge
also writes down who the answer picked instead and a short quote as evidence. The names that
keep winning are competitor research: watch what they publish and where they are quoted.

- **Engines.** OpenAI with web search (the stand in for ChatGPT), the same model with no
  search (what it learned in training), Claude with web search, Perplexity, and Gemini with
  Google Search. None can see Google AI Overviews; the optional OpenSEO tracker asks the real
  apps (see docs/aeo.md).
- **A clean room.** Claude answers and grades from an empty folder with no settings, so
  nothing the brand's own notes say can leak into an answer. An answer that knows the brand
  only because your notes told it is not a win.
- **Cadence.** At the start, ask every question twice a week for a few weeks to get a
  baseline. After that, a third of the questions each week (every question every three
  weeks) is enough. `aeo-run.sh` does this on a "due" model, so a missed day catches up.
- **Read the movement, not one run.** Answers change from day to day. Look at the trend over
  several runs and at which answers moved up or down.

## Community presence (only where a real path exists)

The engines trust the chorus, not the soloist: forums and community answers are among the
most quoted sources. If the brand's owner answers questions in communities, the rules are:
genuinely useful, complete answers; no links or pitching unless someone asks; the person shows
up as themselves; never mention AEO; every answer is the person's own words; skip threads that
need private financial details to answer responsibly; a few quality answers, never a flood.
This plugin does not post to communities.
