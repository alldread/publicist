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
  or hyphens used as dashes), `scripts.no_hyphens` (default off: hyphens inside words are fine),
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
