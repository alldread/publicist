# Captions for clips

The caption method for every post (the job of a caption, the mix, the shape menu, the
batch floor, the five checks, the patterns to kill) lives in the repo's
`rules/captions.md`. Read it first; this file only adds what is specific to short clips
and says which parts are brand settings.

## 1. Clip captions

- **Rotate three shapes across a batch of clips:** the `line` (the clip's own best
  sentence, word for word), the `pull` (one to three sentences that set up the moment and
  make people watch to the end without giving the payoff), and the `explain` (the person
  explaining the idea behind the clip in fresh words). **Why:** a batch of identical one
  liners reads as machine made, and a batch of paragraphs buries the clip.
- **Never repeat the hook on screen word for word.** The viewer already read it.
- **Never recap the clip.** Cover the video and read the caption: if it tells you what
  the video said, cut it.
- **A clip that rides a news story or someone else's video says what happened**, lightly,
  so a cold viewer can follow.
- **No hashtags by default on clips.**
- **No attribution line on a private call clip,** and never a member's name.
- **The searchable phrase goes in the video title** (the YouTube Short title), not in the
  caption.

## 2. The one call to action

- **A lead magnet keyword line is the only call to action, on about one post in three.**
  It comes from `lead_magnets[].cta_lines` in brand.yaml, only where the magnet's `fits`
  line is true for the clip. Most clips carry none.
- **A podcast clip may carry the podcast keyword line** as its hand off. The generic
  attribution line (`sources.podcast.attribution_line`) is only for a blurb or story with
  no keyword, never both.
- **Never a link in an Instagram caption.** The other channels get their own form when the
  batch is pushed (`rules/posting.md`, section 6).

## 3. Written in their voice, then checked

Draft the facts and the length, run the brand's trained writing model, check, and repair
with the smallest edit. Read three rows of the caption swipe file (`paths.caption_swipe`)
before writing the first caption of a batch.

## 4. Brand settings, not rules

These were one person's taste in the system this came from. Each brand sets its own:

| Taste | Where it lives |
|---|---|
| Punctuation bans (dashes, hyphens) and the point of view (first person or not) | `voice.house_rules` |
| Words and phrases never to use | `voice.banned_phrases` |
| Which keywords exist and their lines | `lead_magnets` |
| Emoji: none by default, one on a feeling post | keep the default, or add a line to `voice.house_rules` |
| How many keyword posts a week | keep about one in three, or say otherwise in `voice.house_rules` |
