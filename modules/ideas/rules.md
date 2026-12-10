# The long form lane: teach what an AI answer cannot

The method behind `/ideas`. Read it every run, before the first story. The engine
(`modules/ideas/ideas-state.mjs`) checks every rule here that a machine can check; the rest is
judgment, and the judgment is yours.

## 1. What this lane is for

Anyone can type a how to question into a chat box and get a decent answer. What a chat box
cannot give is the experience behind a call: the question a seasoned owner asks that nobody
else thinks to ask, the judgment between two good answers, the thing you only see from the
inside, the mistake that looks smart until you have watched it cost someone. That is this lane.

- **Teach from lived experience.** Every idea teaches something the host knows because they
  did it, from a story they have really told on camera. Not a how to, not a list of tips, not
  news.
- **Give the host a thing to teach, not words.** An idea is a skeleton of prompt cards and a way
  to show it (a whiteboard, a table with props, two chairs, an overhead shot, a walk, a wide
  shot). Never a script. Scripts are written only on demand (section 9).
- **Fun to shoot.** A prop, a scene, a character the host plays, a confession. If the host would
  not enjoy recording it, it is not an idea yet.
- **Mostly outside the core subject.** When the brand sets `ideas.core`, at most one idea a week
  is about the core mechanics (for Example Garden Co: pricing and margin). The rest live in
  people, operating, money and life, which is where most viewers start caring.
- **Search is not this lane's job.** The weekly content run adds search shaped ideas beside these
  (`ideas.mode: beside 2`), or none (`ideas.mode: replace`). Title C still gives every idea a
  search option (section 7).

## 2. The AI test, run for real

Every candidate is tested before anyone scores it:

```
node "$PLUGIN/modules/ideas/ideas-state.mjs" aitest --client <slug> --question "<q>" --beats "<beat 1>|<beat 2>|<beat 3>"
```

1. Write the viewer's question the way a real owner would type it into a chat box. For Example
   Garden Co: "Should my garden center raise prices this spring?"
2. Write the three key beats: the three things the video teaches that matter most, in the host's
   words, from the passages you read. Specific enough that a plain answer either says them or
   does not.
3. The engine sends the question cold to a plain model (no tools, no project files, no memory)
   twice: once plain, once with "Also tell me what I should be asking that I have not thought to
   ask." The plain model gets its best shot on purpose: a test it can fail by stalling is no test.
4. Two strict graders compare both answers with the beats. The stricter verdict on each beat
   counts: covered is 1, partial is 0.5, missing is 0.
5. **Coverage of 2 or more of 3 beats means it is not an idea.** Three "AI could answer it" kills
   lower that line to 1.5.
6. Without beats the test can only reject: a question the graders call procedural ("how do I
   value my shop") is a standard how to and dies right there.
7. Each result is saved as a record. A card must point at a passing record from the last 14 days,
   or commit refuses it. Each test costs a few cents of model time and takes a minute or two.

Never make beats obscure to sneak past the test. A beat the host did not say, or one no viewer
needs, makes a worse idea, not a better one. A candidate may be recut once with sharper beats
that are still the host's own words, then tested again.

The card keeps what the plain answer said (`aiAnswer`) and what it missed (`misses`). Both show
on the page: they are the proof the video is worth making, and they tell the host what NOT to
spend time on.

## 3. The four types

One idea of each type a week. The defaults, which a brand can rename or replace with
`ideas.types`:

| Type | What it is | Example Garden Co |
|---|---|---|
| `unasked` | The question you did not know to ask | Ask every new hire which plant they would never sell a beginner |
| `judgment` | A decision with two defensible answers, and the rule of thumb the host uses | Drop the plant that still sells but eats the margin |
| `inside-view` | What only shows up from the inside, late, in real situations | The week before the spring rush when the supplier calls |
| `good-looking-mistake` | The move that feels smart and that the host has watched cost people | The spring discount that trained regulars to wait |

## 4. Where ideas come from

In this order. Every idea links at least two real stories, each with a ref and a quote that is
really in the transcript.

1. **Recorded calls** (`sources.coaching`, the tagged catalog): the member asks, the host
   answers. Quote only the host. When the calls are private, no member's name, words or company
   detail ever reaches a card, and a call is never linked.
2. **Podcast episodes** (`sources.podcast`, the tagged catalog): speaker labeled. When a guest or
   co host tells the story, it is their story, told as theirs, and never quoted as the host's.
3. **The host's own writing**, when the brand lists a folder in `ideas.own_words_dir`.
4. **The most asked questions**, when the brand keeps a list (`ideas.most_asked_file`). This is
   where a plain AI gives the standard answer. Look for where the host's answer departs from it:
   that departure is the idea, never the question itself.
5. **The podcast radar board**, for TIMING only: a hot topic can decide which idea goes first,
   never what the idea is.

Tools: `mine` lists tagged moments with their refs, `story <ref>` prints the passage. Read the
passage before you write a beat or a quote, every time: a tagger's one line summary is not the
story, and a tagged time can be off.

A story rests 8 weeks after it runs. A story on an idea killed as "Done it" never runs again.

## 5. Off limits

- Private names and details from recorded calls, and any link to a private recording.
- Someone else's story told as the host's.
- A generic how to (`ideas.howto_verbs` sets which "how to ..." titles count as generic).
- The frames the brand bans (`ideas.frame_bans`). The default bans meme formats (tier lists, red
  flags, POV): they belong on the trend radar, not in a teaching video. A banned frame may be one
  beat inside a bigger story, never the video.
- The brand's house rules on every line of the card (`voice.no_dashes`, `voice.never_words`,
  `voice.banned_phrases`), and no markdown marks.

## 6. The scoring gate

Write `score.against` first: the best honest argument against the idea (who it does not pull,
what a plain AI already says, whose story it really is). Nobody kills their own draft, so the
argument comes before the numbers.

Then the grid, 1 to 5 each, Talk and Pull count double, 35 in all:

- **Talk (x2):** can the host teach it cold from prompt cards, no script
- **Pull (x2):** does the viewer the brand most wants (`audience.who`) think "I need to talk to this person"
- **Title:** click plus search, first person, a real number
- **Only the host (`onlyHost`):** could another creator make the same video (lower if yes)
- **Shoot:** easy to produce with the sets the brand has

An idea ships only when all of these hold (the numbers are `ideas.limits`):

- 28 or more of 35
- Only the host 4 or more
- Fun factor 3 or more (its own score, with a why that names what is on the set)
- Two or more real stories linked (a framework is not a story)
- At most one core subject idea a week (when `ideas.core` is set)
- No story reused inside 8 weeks
- The AI test passed

**If nothing passes for a type, leave that slot empty.** A weak idea shipped to fill a slot
costs more than an empty slot.

Kills raise the bar by themselves: three "Not fun" kills make the fun floor 4, three "Off brand"
make Only the host 5, three "AI could answer it" make the AI test fail at 1.5, three "Too hard to
shoot" make Shoot 4.

## 7. The card

- The story layer first: `promise` (what the viewer can do by the end), `storyLine`,
  `wrongBelief`, `viewerBefore`, `viewerAfter`, `learns` (3 to 5), `arc`.
- `titles`: A and B for people (first person, a real number, curiosity), C the search shaped
  question with `search: {query}` or null. Never a stretch. Publish A, swap to B if it
  underperforms, move to C after week one when search is the goal.
- `aiTest` (`testId`, `question`, `aiAnswer`, `misses`), `askInstead` (3 to 5 questions a plain AI
  would not think to ask).
- `skeleton`: 5 to 8 sections, hook first, close last, at least one turn, 6 to 15 minutes in all.
  Each section has a title, role, length, what is on screen, why it is there, 2 to 5 beats, the
  line to land on, and the bridge into the next.
- `stories` (label with where and when, source, ref, url, quote), `riffPrompts` (3 to 6),
  `funFactor`, `score`, `territory`, `namesOk` (only public names the card really needs).

## 8. From idea to storyboard

`ideas-state.mjs storyboard <id>` prints the card as a block to paste into a storyboard note in
the brand's `paths.storyboards` folder. The `**Idea:** <id>` line in that note tells the engine
the idea was promoted, and it leaves the board at the next refresh.

## 9. From idea to script, on demand

Nothing writes a full script automatically. When someone picks an idea, the script writer
(`modules/scripts-writer/`) writes it, checks it, and stamps the idea with
`ideas-state.mjs script <id> --status writing|ready|failed`. An idea with a script on it is never
pushed off the board by the older cap; eight weeks, a kill or a storyboard still end it.
