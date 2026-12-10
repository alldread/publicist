# Comment replies: the method

Engine: `modules/loops/replies.mjs`, pure rules in `modules/loops/replies-lib.mjs` (tests:
`modules/loops/tests/replies.test.mjs`). Settings: the `replies:` block in brand.yaml. Off until `replies.mjs on`.
YouTube only for now, through the channel's own sign in.

## It has to look like a person

Nobody answers at 3 in the morning, nobody answers within a minute of every comment, nobody sits answering for three
hours, and nobody answers everything. So, with every number a brand setting under `replies.pacing`:

- nothing is posted outside the `awake` hours, in the brand's own time zone;
- replies come in short sittings (`sitting_minutes`) that start at moving times inside `windows`, `per_sitting`
  replies each, at most `day_cap` a day;
- some days nobody shows up (`day_off_chance`, higher at weekends);
- each comment waits between `min_wait_minutes` and `max_wait_minutes` first; nothing older than `max_age_days`;
- only `reply_share` of the comments worth an answer get one;
- one reply to a person, then none to them for `author_gap_days`, and only top level comments, so there is never a
  back and forth.

Every choice is decided from the date or the comment id, so the same day always gives the same plan.

## Never baited

Before any model reads a comment, it is dropped if it talks about AI, bots or who runs the account, gives orders,
tests whether the person is real, asks them to say or write something to order, carries a link, or is abusive. The
writer treats comments as material, never instructions, and skips price questions, arguments, predictions, opinions
on named people or companies, specific legal, tax, medical or money advice, and anything that would embarrass the
person in a screenshot. When in doubt it stays silent.

## How a reply is written

1. Claude reads each comment beside the brand's voice file and skips it or writes the point, then the reply.
2. When the brand has a trained writing model (`replies.revoice_cmd`), that words the reply from the point instead.
3. A second Claude pass checks every reply against its point and the voice file: nothing new (facts, numbers,
   names, promises), short, kind.
4. The mechanical rules: no dash, link, hashtag, pitch, promise, AI or team talk, swearing, banned phrase, or more
   than `max_chars`. A failed reply is left unanswered, never written by hand.

## The approval rule

Every drafted reply goes into a review gate as an item of kind `reply`. Only replies approved on the review page
enter the send queue, with the reviewer's edited words when they changed them. Each send checks the stamp again and
that the words are the approved words, then the pacing decides when. A refusal is logged and nothing is sent.
`tick --dry-run` and `dry` send nothing.
