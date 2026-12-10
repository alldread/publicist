# The voice method

How to make writing sound like one real person, and how to keep it honest. The writer, the checker and the
training data all follow this. The brand's own `voice.md` holds the person's specifics; this file is the method.

## 1. Their words are the only source of their voice

- Train and check only on things the person said or wrote themselves: long stretches where they hold the floor
  (45 seconds or more, 120 words or more). Never the host's questions, never a guest, never an edited caption.
- Prove it is them. On mixed audio the voice print decides (speaker.py); on separate mic tracks their mic must be
  clearly the loud one (gate.py); on labelled transcripts a block that repeats a neighbour's words is mic bleed.
- Hold out a few whole recordings. They are never trained on, never used by the checker, and they are the blind test.

## 2. Write the voice spec as a dial, not a list of catchphrases

`voice.md` describes how far toward the person's raw speech the writing should go:

- **Keep** the fingerprints that carry meaning: how they open a point, how they turn a story into a lesson, the
  kind of example they reach for, how long their sentences run, how they talk to the viewer.
- **Strip** what only works live: restarts, filler, "you know" every other line, half sentences.
- **Never** copy a signature phrase into every paragraph. A fingerprint used once reads as them; used five times it
  reads as a parody.

## 3. The fact lock

The voice may change any word. It may never change a fact. Every rewrite is compared with its input:

- Every significant number in the input must still be there with the same value, whatever the form
  ("$2M", "two million dollars", "2 million" are the same; "$2M" and "$3M" are not).
- No new significant number may appear. No new company, person or place may appear.
- Graphics and editor cues are passed through byte for byte. When the rewrite moves a phrase a graphic hangs on,
  the graphic follows the words, never the other way round.

A rewrite that fails the lock is tried again (up to three times at lower temperature). If it still fails, the
original paragraph is kept. Wrong facts in their voice are worse than right facts in a plain voice.

## 4. The checker

After the lock, a judge reads each paragraph against two things it looks up: the person's own passages on the same
topic (BM25 over the train split) and this method plus `voice.md`. It answers per paragraph: does it sound like them,
is anything invented, does it break a house rule. A failed paragraph gets the smallest repair that fixes it, then is
judged again (four rounds). A paragraph the checker could not judge is reported as "not checked", never as passed.

## 5. Back translation (how the training pairs are made)

For every passage of their real words, a cheap model writes two things with the same content and none of the
style: a bare outline (skeleton) and a tidy scriptwriter draft. The writing model learns draft to real words and
skeleton to real words. Because the target is always their real speech, the model learns their voice, not the
cheap model's. Numbers are copied character for character so the fact lock holds in training too.

## 6. The blind test

Before trusting the model, put three versions of the same held out points side by side: their real words, the
model's, and plain Claude with `voice.md`. Someone who knows them picks the real one. When they cannot pick it
reliably, the model is ready. The automatic numbers (sentence length, signature phrase rate, a style classifier)
back the ear up; they never replace it.

## 7. The house rules are brand settings

Dashes, hyphens, banned phrases, first person: these are the brand's taste, set in `brand.yaml`
(`voice.house_rules`, `voice.banned_phrases`, `voice.writing_model.strip_dashes`, `voice.writing_model.unhyphenate`),
with plain defaults. The checker enforces whatever the brand sets.
