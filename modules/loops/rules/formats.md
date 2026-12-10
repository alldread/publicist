# Format tests: the method

Engine: `modules/loops/format-lab.mjs` (tests: `modules/loops/tests/format-lab.test.mjs`). The looks and the tests
live in `modules/loops/format-lab/formats.json` (or the brand's own file, `loops.formats.config`). Settings: the
`loops.formats:` block in brand.yaml. Off until `loops.formats.enabled: true`.

## Why

A second platform (TikTok by default) is the testing ground for new looks: caption size, hook style, cuts, a graphic
behind the person. Enough test posts give a real answer about whether to switch the house look.

## Two ways to test

- **A against B** (`mode: "tests"`): one question at a time, the house look against one changed thing. A pair is one
  moment rendered both ways, posted at least 48 hours apart with the same caption, the order alternated, so only the
  format differs. One side has to win `wins_needed` of `pairs_needed` judged pairs; if neither can, the test is even.
- **Every look at once** (`mode: "arms"`, the default): the looks rotate. One post is one clip in one look, and a clip
  never posts twice inside 48 hours. A look is scored against the SAME clips in the other looks (`rankArms`), so a
  strong clip lifts nothing. Once every look has `min_posts_per_format` measured posts the owner gets the ranking.
  A look only becomes the default when it is a standout: 15% above the same clips' average and 10 points clear of the
  second.

## Judging

The same comparison as the clip loop: held at 3 seconds, how far through, saves per view. Never raw views. A post is
only judged once it has 150 views and is 48 hours old.

## Making the variants

A `patch` look is rendered from the clip's own edit plan by the brand's `render_cmd` with no one involved. A `maker`
look (a graphic laid out per clip) waits for someone to make it and hand it in with `made`. No art is generated per
clip without a person looking.

## The approval rule

Every variant goes through a review gate (kind `recut`) before it can be booked. The tick checks the stamp and the
file before it reads the queue; a rejected variant is marked failed and never posts. `plan` and `tick --dry-run`
book nothing.
