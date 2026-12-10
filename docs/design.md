# Designed posts (images and text reels)

The design module makes the posts that are not someone talking to camera: single images,
carousels, and designed text reels where the words land one at a time over motion graphics. It
works for Instagram, Facebook, TikTok and LinkedIn, and every colour and font comes from the
client's brand file, so the same kit makes posts that look like each client and nobody else.

## What it does

1. **Builds** a batch from one file, `concepts.json`: the idea of each post, the words on it, the
   phrase that carries the point (the payoff), and the picture, number or graphic that goes with it.
   The build fits the type to the space, so you never set a font size by hand.
2. **Checks** it before anyone looks. The words (short blocks, complete sentences, one payoff, no
   weak openers), the page (only brand colours and fonts, no gradients, pictures sized, nothing
   looping) and the real render (fonts loaded, words clear of the picture, reels the right length).
3. **Asks a stranger.** A fresh reader who has never seen the batch reads only the words and says
   what each post means. If the point lands somewhere else, the words get rewritten.
4. **Renders** PNGs and MP4s with Playwright and ffmpeg, and fails anything that runs off the
   canvas, sits under the platform's buttons, or is too small to read.
5. **Shows** you phone size previews (with the profile grid crop and the reels safe zone drawn
   on) and a contact sheet of every reel.
6. **Bundles** one folder per post with the files, the caption, the alt text and the cards for the
   review page.

Nothing is posted from here. Approved posts go out through the weekly run's review gate.

## The looks

Three neutral looks ship: **poster** (heavy type, the payoff on a solid bar), **sheet** (a printed
ledger feel, a highlighter stroke) and **quiet** (editorial, the payoff in the accent colour). A
client can also have its own look: one small CSS file that uses the brand's tokens. How to write
one is in `modules/design/rules/looks.md`.

## What it needs

- Node 20 or newer and the plugin's `npm install` (Playwright is already a dependency), plus
  `npx playwright install chromium` once.
- ffmpeg on the computer (for the reels, the contact sheets and the phone previews). `zip` for
  the bundle's zip file.
- No keys and no accounts. The fonts are Google Fonts, fetched once into
  `~/.cache/social-machine/fonts` by `fonts.mjs fetch`.

## Try it

    bash modules/design/demo.sh

It renders the example client's carousel, text reel and still into a temporary folder and prints
where to look. It takes about three minutes (the reel is drawn frame by frame).

## Settings

Everything lives in the client's `brand.yaml`: `brand.colors`, `brand.fonts`, `watermark` and a
`design:` block for the rest (which looks, the punctuation rules, the word ceilings, the reel
pacing and safe zone, the clearance around pictures). Every field and its default is in
`modules/design/brand.fields.yaml`. Leave a field out to keep the default.

## The scripts

| Script | Does |
|---|---|
| `modules/design/build.mjs <batch> --client <slug>` | concepts.json to the batch page |
| `modules/design/lint.mjs <batch> --client <slug>` | every check; exits 1 with the list |
| `modules/design/cold-read.mjs <batch> prompt \| judge <reply.json> \| run` | the stranger's read |
| `scripts/ig-render.mjs <batch>/index.html --client <slug>` | the PNGs and MP4s, with the render checks |
| `modules/design/frames.mjs <reel.mp4>` | one picture of a whole reel |
| `modules/design/phone.mjs <render dir>` | phone size previews with guides |
| `modules/design/bundle.mjs <batch> [--zip] [--gate <dir>]` | folders, captions, alt text, gate cards |
| `modules/design/fonts.mjs fetch --client <slug>` | the brand's Google Fonts into the cache |

The method (how to write the words, the reel timing, the looks) is in `modules/design/rules/`.
