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
(rebuild any anonymous line from the voice file). Keep the format (`rules/script-format.md`).
Edit the .md first; if it already has a Google Doc, push the edit with
`scripts-upload.mjs update --date <date> --client <slug> --upload`.
