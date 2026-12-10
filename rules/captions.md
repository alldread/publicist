# Captions

How every caption in a batch is written: clips, reels, single images, carousels. Claude
writes them, from the project's `voice.md` and the client's own words. Read `voice.md`
and at least ten rows of the project's caption swipe file before writing the first one.

## The job of a caption

The video or the image does the work. The caption is the line under it that the person
would type on their phone. A caption:

- **never recaps the video or the image** (the viewer just saw it);
- **never absorbs what was cut from the image** (if a line did not fit on the image, cut
  it; do not move it here);
- **never pitches a service** (a lead magnet keyword line is the only call to action);
- **is never empty** (one word is fine, nothing is not).

Reach comes from the video. A short caption does not create reach; it just never takes any
away. Nobody performs their voice in a caption.

## The mix

A batch is a mix, about a third each:

- **short**: a line or two;
- **medium**: two or three sentences of context;
- **explainer**: one paragraph, about 50 to 90 words.

Never more than one paragraph. Uniform anything reads as machine made: not every caption
the same shape, not every caption the same length.

- **A post that rides a news story or someone else's video says what happened**, lightly,
  so someone who missed it can follow. Context, never a recap.
- **An explainer adds what the creative does not say**: the why, the stake, what to do
  with it. It never restates the words on the image and never lectures.
- **Keyword calls to action: a few a week**, about one post in three, spread across the
  project's lead magnets and only where the fit is real. Everything else carries none.

## Shapes (every caption declares one as `captionShape`)

| Shape | Size | Use it for |
|---|---|---|
| **line** | one sentence, 15 words or fewer, flat | the take, or the clip's own best sentence, word for word |
| **tease** | 10 words or fewer | a cliffhanger the clip pays off inside the clip (the hook stays honest) |
| **question** | one question to the viewer | when the clip argues one side and the viewer has a side |
| **word** | one word to a short phrase | silent reels, pure visual posts, a feeling |
| **list** | three short lines, six words or fewer each | a three beat contrast or a count |
| **blurb** | two or three sentences, 60 words or fewer | real context for a news or contrast piece |
| **explain** | three to five sentences, 45 to 100 words, first person | the person explaining the idea behind the post in fresh words |
| **pull** | one to three sentences | sets up the moment and makes someone watch to the end, without giving the payoff |
| **story** | 120 words or fewer, one real event, one number | a carousel or image that earns it |

Batch floor:

- At least four different shapes.
- Roughly a third punchy (line, tease, question, word, list), a third explaining (explain,
  blurb, story), a third pulling people into the clip (pull, tease).
- No more than half the batch one line or shorter.
- At most one story. At most two blurbs. At least two explain and two pull captions in a
  full batch.

Defaults: a clip rotates line, pull and explain across the batch. A silent reel takes a
word or a line. A single image takes a line or a question.

## What may sit under the body

- **A blank line between every block.** Never one wall of text. Never hashtags joined by
  commas.
- **Hashtags: none, or up to three** on their own line after a blank line. Most short
  captions carry none. Never the client's own name as a hashtag.
- **The lead magnet keyword sentence is the only call to action**, and most posts carry
  none. One sentence from that magnet's `cta_lines`, after the body, rotated so no two
  posts in a week share a line. Never a link in an Instagram caption.
- **A podcast clip** may carry the podcast keyword line as its hand off. The generic
  attribution line (`sources.podcast.attribution_line`) is used only on a blurb or a story
  with no keyword, never together with the keyword line, and never with an episode number
  you cannot verify.
- **A clip from a private call** carries no attribution line at all, and never a member's
  name.
- **A newsletter credit** only on a blurb or a story that is literally from that issue.
- **Emoji:** none by default. One is allowed on a word or tease shape when the post is a
  feeling, not a take.
- The project's house rules and banned phrases always apply.

## The five checks (run on every caption before the gate)

1. **Phone test.** Would this person type it on their phone in under a minute?
2. **No manufactured opener.** No aphorism to open, no matched pair written for effect
   ("It is not X. It is Y."), no mic drop, no "Here is the thing about".
3. **Does not explain the creative.** Cover the video, read the caption: if it tells you
   what the video said, cut it. Same test for an image.
4. **Teaches only when the shape allows.** A mechanism or a "why" belongs in an explain,
   a blurb or a story.
5. **Sits beside the swipe file.** Read three real rows, then yours. If yours is the only
   one that sounds written by a different species, rewrite it.

If a caption could have been written for anyone in the client's field, rewrite it from
something this client actually said.

## Patterns to kill on sight

- The four block template on every post: an aphorism, a paragraph of mechanics, a stock
  attribution line, a row of hashtags.
- The same hashtags on every post.
- "I broke it all down in this week's newsletter. Link in bio."
- A caption that repeats the hook on the video word for word.

## Clip captions

- Mix across the batch: some clips get the line (the clip's own best sentence), some a
  pull, some an explain. Then the keyword line if the clip carries a lead magnet.
- No hashtags by default on clips.
- The caption never restates the hook on screen.
- The YouTube Short title is where the searchable phrase goes, not the caption.

## The other channels

Write the Instagram caption first. The Facebook, YouTube and TikTok versions are made from
it when the batch is pushed, by the table in `rules/posting.md`, section 6.

When a post needs its own words on a channel, give it `captions: { ig, fb, tiktok, yt }`
instead of one `caption`. `caption-lint.mjs` checks each on its own channel: the shape band
only on Instagram, no link on Instagram, and no "Comment KEYWORD" line on Facebook (Facebook
gets the real link). A brand that sets `design.punctuation.hyphen_between_letters: false`
also has hyphens between letters refused in its captions.
