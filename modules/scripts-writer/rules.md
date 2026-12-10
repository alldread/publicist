# The long form script format

A long form script is written for one reader: the person on camera, reading from a
teleprompter. So the whole word for word read sits at the top, from the first line of the
hook to the last line of the close, and the same sections come again at the bottom as
talking points, for the days they would rather riff than read. Every tool in this module
(the length check, the overlap check, the Doc upload, the shelf page and the script writer)
reads this layout, so the headings below are load bearing.

## The file

```markdown
# <Full title>

> YouTube talking head script for <the person's name>
> Target query: <Category>, "<the exact question this video answers>"
> Google Doc: (filled in by scripts-upload.mjs)

#script #youtube

## Platform
- [x] YouTube

## HOOK / INTRO (read as written)

<an answer first hook paragraph: the plain words of the target query, said the way a person says them>

<the canonical intro, word for word, when the brand has one>

<one "in this video" paragraph>

---

## SECTION 1: <ALL CAPS TITLE>

<full word for word paragraphs only. No labels, no bullets, no notes.>

---

## SECTION 2: <ALL CAPS TITLE>

(at least three sections)

---

## CLOSE (read as written)

<the lesson in one liftable paragraph, then a close beat of 40 to 70 spoken words with ONE soft pointer and no hard pitch>

---

## SKELETON (riff this)

### SECTION 1: <SAME TITLE>
- <talking point>
- <talking point>
[EDITOR: <what to show on screen here>]

### CLOSE
- <the pointer, as a talking point>

## DESCRIPTION (paste into YouTube)

<Sentence one answers the target query outright and names the person.>
<Sentence two adds the one number, contrast or condition that makes the answer complete.>

Chapters
0:00 <Hook>
0:00 <Section 1 title, sentence case>
0:00 <Close>

<the brand's link lines, if it has any>

## Editor Notes (consolidated)
- <title and thumbnail ideas, graphics, b roll>

## Status
- [ ] Written
- [ ] Reviewed
- [ ] Recorded
- [ ] Posted
```

## Checks

These are hard rules because a tool depends on each one:

- **The top block** holds the `# ` title, the `> Target query:` line and the `> Google Doc:`
  line. The upload replaces the Doc line with the real link; without it the link never lands
  in the file and the shelf page shows "Open file" forever.
- **`## SKELETON (riff this)` must exist.** It is how every tool finds where the spoken read
  ends. A file without it counts as almost zero spoken words: that is the tell.
- **Skeleton sub headings are `### SECTION N: <TITLE>`**, three hashes. Two hashes would end
  the skeleton block early.
- **The read block is spoken text only.** `[EDITOR: ...]` and `[HOST: ...]` notes, bullets and
  labels live in the skeleton and the editor notes. One exception: graphic cue lines
  (`[EDITOR: G01 · tool · on "words" · payload]`) may sit in the read block on their own line,
  right before the line they land on, when the brand makes animated graphics. The checks skip
  them.
- **No frontmatter.** The file starts with the title line.
- **File name:** `YouTube - <YYYY-MM-DD> - <Short Title>.md`, in `<paths.scripts>/<YYYY-MM-DD>/`.
  The short title has no colons, slashes, quotes or dashes.
- **The canonical intro** (`scripts.canonical_intro`) is said word for word, as the second
  paragraph of the hook, in every script. It is the only passage allowed to repeat across
  scripts. A brand without one simply skips this rule.
- **One pointer per close**, from `scripts.close_pointers`, rotated so no two scripts in a batch
  share one. No pointers set: the close ends on the lesson, no pitch.
- **Numbers are written the way people write them** ("$18,000", "18%", "the end of 2019"),
  never spelled out for a voice. Voice tools read digits fine.
- **House style comes from brand.yaml**: `voice.no_dashes` (default on: no em dashes, en dashes
  or hyphens used as dashes), `voice.no_hyphens` (default off: hyphens inside words are fine),
  `voice.never_words`, `voice.banned_phrases` and `scripts.banned_patterns`.

## Length

Spoken words divided by the speaker's pace (`scripts.wpm`, default 175 words a minute) is the
bare read time. Real runtime runs 10 to 25% longer (riffing, examples, pauses), so treat the
word band as a floor. For a 10 to 15 minute video at 175 words a minute that is about 1,750 to
2,600 spoken words. The tools flag a script under about 1,700 as THIN and over about 2,700 as
LONG, scaled to the brand's own pace.

## Angles (a batch never repeats itself)

Every script takes exactly ONE angle. The angle is the script's job, not its topic:

| Angle | The script's job |
|---|---|
| Process | Step by step: here is how you actually do it, in order |
| Mistakes | What goes wrong, the "ask me how I know" moment, then the fix |
| Numbers | Walk the math in round, speakable numbers and land the punchline |
| Contrarian | The usual advice is wrong; here is what actually plays out |
| Other side of the table | What the buyer, the customer or the competitor is really seeing |
| Story first | One real story carries the whole script: setup, numbers, turn, lesson |
| Decision framework | If this, then that: the viewer leaves with a decision made |
| Objections | The questions people really ask, answered one by one |

Batch rules: no two scripts in a batch share an angle. Plan the batch BEFORE writing: give
each story, number and framework beat to exactly one script. Two scripts that need the same
fact give it different jobs. Across weeks, a target query comes back only from an angle the
topic ledger (`<paths.scripts>/topic-ledger.md`) has not recorded for it, and an old script is
never re run in a new batch.

# Script QC: the last pass before a script goes final

Run this on every long form script after the draft is written and before anyone records it.
The script writer (`script-on-demand.mjs`) hands this file to its reviewer; the `/scripts`
batch runs it by hand on every draft. Fix what it finds, in the order below, then run the
machine checks (`scripts-upload.mjs length` and `overlap`).

Read first: the brand's voice file (`voice.file` in brand.yaml) and, when the brand has one,
its frameworks file (`scripts.frameworks_file`): the named ideas, methods and models this
person is known for.

## The role to take

A seasoned practitioner in the brand's own field, someone who has actually sat in the seat the
script describes many times over, who is also a search editor: they know what makes an answer
easy for a search engine or an AI assistant to lift and quote. They know the person's
published frameworks and how the person really talks.

## The five passes

Passes 1 to 4 run on each script. Pass 5 runs once per batch, with every draft side by side.

1. **Accuracy.** List every factual or technical claim. Mark each Solid, Overstated or Wrong.
   For anything overstated or wrong, give the exact correction a careful expert would make.
   Common misses: a tendency stated as a rule (add the "when"), "literally cannot" and other
   absolutes, two different things blurred into one.
2. **Framework.** Where does the script reinforce the person's own published ideas, and where
   does its tone or logic drift from them? Name the idea in tension. An edgy or adversarial
   beat must line up with how the person actually tells people to act.
3. **Gap.** What does a seasoned practitioner know that a smart viewer still would not, and
   that the script leaves out? Put first the gaps that change the money or the outcome.
4. **Search answer.** Does the hook lead with the plain words of the target query? Is the close
   one clean, liftable, copy and paste block? Does the person's name sit near the key terms in
   the title and description? What single edit most improves the chance of being quoted?
5. **Batch redundancy.** Compare every script in the batch. Flag any paragraph, example, story,
   number sequence or argument beat that appears in more than one script. The canonical intro
   is the only allowed repeat. For each hit, say which script keeps it and how the other
   reworks it from its own angle. Also check that no two closes share a pointer.

Output: a one line verdict first (is it ready to record?), then the passes, each with
prioritized, concrete fixes. No filler.

## Length and pace (run alongside)

Count SPOKEN words only: the hook, every section, the close. Not the skeleton bullets, not the
notes, not the description. At the brand's pace (`scripts.wpm`, default 175 words a minute) a 10
to 15 minute video is roughly 1,750 to 2,600 spoken words. Under about 1,700 is probably thin:
add an example or a "what to do about it" beat. Over about 2,700 may run long: trim. Check it
mechanically with `scripts-upload.mjs length --date <date> --client <slug>`. Measure the pace
again if the person's delivery changes: transcript words divided by minutes across a few
recent recordings.

## The voice pass (the "does it sound like them" pass)

Score the draft against the voice file and fix the misses. The questions, in order:

1. **Their phrases present?** A few of the person's own recurring phrases (the voice file
   lists them), used naturally, never stacked.
2. **Earned authority, said in passing?** At least one credential or bit of experience dropped
   mid thought as a plain fact, never a brag block.
3. **A "got it wrong" beat?** They admit a mistake or a wrong assumption before giving the fix.
4. **Math walked out loud?** Any number argument goes step by step in round, speakable
   numbers and lands on a punchline.
5. **The real question answered?** The script answers what the viewer is really asking, not
   only the surface question.
6. **One real example?** A tight story: setup, numbers, turn, lesson. No tangents, and no names
   of private members or customers.
7. **Their own analogies?** If the script uses one, it is one the person actually reaches for
   (the voice file), not a generic one.
8. **An energy spike?** At least one clear ramp, usually at the reveal or the cost of waiting.
9. **Filler gone?** No "does that make sense", almost no "you know", "kind of", "basically",
   no housekeeping.
10. **Never words?** Nothing on the brand's `voice.never_words` list and no banned phrase.
11. **Out loud test.** Read it aloud. If any creator in this field could have said it, rebuild
    the line from the voice file.
12. **The close.** Present, one pointer only, no hard pitch, matched to the query, 15 to 25
    seconds.

## How to use the output

Start with the verdict. Apply accuracy fixes first (they are correctness), then framework (tie
every edgy beat back to the person's own ideas, keep the tactic, change the frame), then gap
(add what changes the outcome), then search (make the close one liftable block), then voice
(rebuild any anonymous line from the voice file). Keep the format (the script format in `rules.md`).
Edit the .md first; if it already has a Google Doc, push the edit with
`scripts-upload.mjs update --date <date> --client <slug> --upload`.
