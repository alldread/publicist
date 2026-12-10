# Designed posts: rules

## Designed posts: the method

Stills, carousels and designed text reels (no face) for Instagram, Facebook, TikTok and LinkedIn.
A batch is one `concepts.json`; `build.mjs` turns it into one page; `lint.mjs` checks it;
`scripts/ig-render.mjs` writes the files. Every taste rule here is a brand setting in brand.yaml
`design:` (see `projects/example/brand.yaml`), so a brand that wants something else changes its file.

### Write the words in this order, for every piece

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

### The rules the lint holds you to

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

### The markup in `text`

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

### Formats

| Format | Size | Notes |
|---|---|---|
| `portrait` | 1080 x 1350 | The default still. Keep the words out of the side strips the profile grid crops. |
| `square` | 1080 x 1080 | Mix with portrait; not everything square. |
| `carousel` | 1080 x 1350 per slide | One look, one ground and one type system across the slides. Vary the content, never the theme. No slide numbers printed. |
| `reel` | 1080 x 1920, 14 to 20 s, silent | See "Designed text reels" below. The owner adds a song on the platform. |

### Before it reaches the gate

1. `node build.mjs <batch> --client <slug>`
2. `node lint.mjs <batch> --client <slug>` (fix the words, never the check)
3. `node ../../scripts/ig-render.mjs <batch>/index.html --client <slug>`
4. `node phone.mjs <batch>/render` and `node frames.mjs <reel.mp4>`: LOOK at the phone size
   previews and every reel's contact sheet. A line that is hard to read at phone size is too small.
5. `node bundle.mjs <batch> --gate <gateDir>`: the cards and assets for the review gate.

## Designed text reels: the method

A silent vertical video of words and motion graphics, no face. Built by `build.mjs` from the
same `concepts.json` as the stills, drawn by `reels/engine.js` (plain CSS and the Web Animations
API, no animation library) and rendered frame by frame by `scripts/ig-render.mjs`.

### What a reel is about

- The owner's own story, in first person, with the real number and what to do about it. A news
  recap is not a reel.
- It opens on a hook in a proven shape: two numbers that should not be equal, the verdict first,
  or "never" plus a common move.

### How it moves

- **The hook is already typing at frame 0.** The first two words are in on the first frame, so a
  thumbnail or a paused frame is never empty, and the rest follow at `reels.hook_word_ms` (160 ms).
- **Words land one at a time** (`reels.word_ms`, 190 ms), each coming in over 260 ms with an ease
  out and flashing in the accent colour for about half a second before it settles. The payoff
  stays in the accent.
- **A line holds** 350 ms plus 60 ms a word (at least 600 ms) after its last word. A scene leaves
  in 260 ms.
- **A visual in every scene:** a motion graphic (`count` a number counting, `bar` a bar filling to
  a goal, `rows` a small table, `chart` a line drawing itself, `versus` two panels with one picked,
  `stack` cards with a stamp, `pic` a picture) or a background picture or clip (`bg`).
  The build gives each graphic at least the time its own motion needs plus time to read it.
- **Everything plays once.** A background shared by several scenes plays straight through, never
  restarting its zoom. Nothing loops.
- **No blend modes** on anything that fades (they flicker).
- **14 to 20 seconds** (`reels.seconds`). Cut words before you cut hold time.

### Where it may sit

Inside the platform's safe zone (`reels.safe_zone`): the top 14% and the bottom 35% stay clear
(the header, the caption rows), and 150 px on the right (the like, comment and share column). On
1080 x 1920 the content box is x 72 to 930 and y 330 to 1248. `ig-render.mjs` seeks every scene
and fails any word or graphic outside it; `frames.mjs` shades the zone on the contact sheet.

### Checking it

Look at the contact sheet (`frames.mjs`): frame 0, half a second, then every two seconds and the
last frame. Check the hook is moving at frame 0, every scene has its visual, no graphic is cut off
before it finishes, and nothing touches the shaded zone. The cold reader sees each graphic as words
("a number counting from 46% to 31%"), so a graphic a stranger cannot read fails there.

## Looks

The brand look folder (`docs/looks.md`) decides which looks a brand uses (`posts.looks`), its own CSS
(`posts.css`), its templates, type scale and corners. The reel method above is the house default;
`design.reels.lead_words`, `reveal` and `flash` change it per brand.

A look is a type system and a way of marking the payoff. Every look reads its colours and fonts
from the brand's tokens, so the same look in two brands is two different posts. A brand lists the
looks it uses in `design.looks`; a piece picks one with `look:` (default: the first).

| Look | Character | Default ground | Payoff |
|---|---|---|---|
| `poster` | Blunt and modern. One heavy display face hung off one left edge, a real picture cropped big. The accent is a surface: the payoff bar, the number band, the split half. | dark | bar |
| `sheet` | A printed sheet. The display face speaks (statements, big figures); the label face counts (labels, rows). A short tab and hairlines open a ledger. | light | marker |
| `quiet` | Editorial. Large display type at a normal weight, wide margins, the payoff in the accent and nothing else coloured. For reflective posts. | light | color |

Grounds: `dark` (ink), `light` (paper), `accent`. Emphasis: `bar`, `marker`, `color`, `underline`
(`design.emphasis` or a piece's `emphasis:` overrides the look's own).

### One batch, one system

A carousel keeps one look and one ground across its slides. A batch may mix looks between
pieces, but the feed should still read as one brand: two looks per batch is plenty.

### Defining a brand look

When the three looks are not the brand, write one:

1. Make a CSS file in the look folder, for example `look/posts.css`, and set `posts.css: posts.css`
   and `posts.looks: [brand]` in `look/look.yaml` (or run `/look`).
2. Scope every rule under `.look-brand` and use only the tokens: `var(--ink)`, `var(--paper)`,
   `var(--light)`, `var(--accent)`, `var(--accent-soft)`, `var(--font-display)`,
   `var(--font-label)`, `var(--font-text)`. A literal colour fails the lint.
3. Start from the `.look-poster` lines of `looks/looks.css` (they are short) and change the weights, the spacing, the kicker and
   the stack alignment. Keep `.stack`, `.hook`, `.ln` and `.pay`: the fitting and the checks rely
   on them.
4. Render two or three stills in the new look next to an existing one and let the owner pick
   before building a whole batch.

Pick colours with a reason: the brand's own, or a tested combination. Check contrast: the lint
fails text colours that read under `design.min_contrast` (4.5:1) on their ground.
