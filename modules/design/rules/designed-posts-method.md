# Designed posts: the method

Stills, carousels and designed text reels (no face) for Instagram, Facebook, TikTok and LinkedIn.
A batch is one `concepts.json`; `build.mjs` turns it into one page; `lint.mjs` checks it;
`scripts/ig-render.mjs` writes the files. Every taste rule here is a brand setting in brand.yaml
`design:` (see `projects/example/brand.yaml`), so a brand that wants something else changes its file.

## Write the words in this order, for every piece

1. **The aha** (`aha`): the one thing a stranger should walk away with, in one sentence.
2. **The words on the image** (`units[].text`): one complete thought that carries the aha with no
   caption. Break the lines yourself with ` / `; the browser never wraps a headline.
3. **The payoff** (`units[].payoff`): the few words that ARE the aha, inside the text. Only those
   get the accent. One payoff per canvas.

Then the **cold read**: `node cold-read.mjs <batch> prompt`, hand the prompt file and nothing else
to a reader who has never seen the batch (a fresh subagent), save its JSON reply, then
`node cold-read.mjs <batch> judge reply.json`. A piece passes when the reader's aha lands on the
payoff and nothing confused them. Rewrite and read again with a NEW reader. Three rounds at most,
then drop the piece. `cold-read.json` carries a fingerprint of the words, so any later edit makes
the lint ask for a new read.

## The rules the lint holds you to

- A block of hand set lines runs at most `words.max_lines` lines (3) and `words.max_words` words (14).
- No line opens with `That`, `This`, `It`, `They`, `Because`, `And` or `But` (`words.banned_openers`):
  each one leans on something the reader has not seen.
- Every sentence has a verb. Numbers and labels in a number band are exempt.
- No lone word after the payoff on its line: end the line on the payoff, or carry more words.
- A visual on every cover and every reel scene (`visual_required`): a real picture of the subject,
  a number band, a list or a motion graphic. A wall of words is not a post.
- The punctuation the brand set (`punctuation`): by default no long dashes, quotes curled.
- The brand's banned phrases never appear.
- Every colour is a brand token; no banned hue family (`brand.colors.never`); no gradient unless
  `allow_gradients`; only the brand's fonts, and they must actually load.
- Words keep `clearance` px (28) from any picture. Nothing over a face.
- Nothing under the floors: 28 px for any text, 38 for body, 48 on a reel.
- Exactly one watermark on a still or slide when the brand has one; none on reels by default.
- Pictures have a size and are never lazy; nothing loops; no bouncy curves; no blend modes.

## The markup in `text`

| Write | Means |
|---|---|
| ` / ` | a line break you chose by sense |
| `# ` at the start of a line | the big line (a figure, or the loudest words) |
| `~ ` | the second voice: a quieter line under the headline |
| `- ` | a list item |
| ` \|\| ` | on a split slide, everything after it sits on the accent half |

A unit can also carry `band: { label, figure }` (a number panel), `picture: { src, place, alt }`
(`place`: right, bottom or full; a cut out PNG of the real subject, or a drawing made in code),
`layout` (cover, statement, list, band, quote, split) and, on a reel, `graphic` (below).

## Formats

| Format | Size | Notes |
|---|---|---|
| `portrait` | 1080 x 1350 | The default still. Keep the words out of the side strips the profile grid crops. |
| `square` | 1080 x 1080 | Mix with portrait; not everything square. |
| `carousel` | 1080 x 1350 per slide | One look, one ground and one type system across the slides. Vary the content, never the theme. No slide numbers printed. |
| `reel` | 1080 x 1920, 14 to 20 s, silent | See `reels-method.md`. The owner adds a song on the platform. |

## Before it reaches the gate

1. `node build.mjs <batch> --client <slug>`
2. `node lint.mjs <batch> --client <slug>` (fix the words, never the check)
3. `node ../../scripts/ig-render.mjs <batch>/index.html --client <slug>`
4. `node phone.mjs <batch>/render` and `node frames.mjs <reel.mp4>`: LOOK at the phone size
   previews and every reel's contact sheet. A line that is hard to read at phone size is too small.
5. `node bundle.mjs <batch> --gate <gateDir>`: the cards and assets for the review gate.
