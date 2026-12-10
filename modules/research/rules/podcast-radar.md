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
