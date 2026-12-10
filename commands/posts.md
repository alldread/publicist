---
description: "Make designed posts (single images, carousels, designed text reels with no face) and text posts for LinkedIn, X and Threads for one client. Builds, checks, cold reads and renders them, and shows them at phone size. Posting only through the review gate."
argument-hint: "<client slug> [images|reels|carousel|linkedin|x|threads|book <gate>] [topic or source]"
---

# /posts

Make one client's designed posts and text posts. Designed posts are stills, carousels and text
reels made from words and motion graphics (no face); text posts are LinkedIn, X and Threads
posts. Everything is checked, read by a stranger, rendered and shown at phone size before anyone
is asked to approve it.

**Nothing is posted by making it.** Finished posts go to the review gate (the weekly run's Gate
2, or a gate made here). Only what the owner approves on that page is ever booked, and booking
is its own step (`book`).

Arguments: `$ARGUMENTS`

- The first word is the client's slug (their project folder). If it is missing, list the folders
  in the projects home and ask which one. Never guess.
- Then what to make: `images`, `carousel`, `reels` (designed posts), `linkedin`, `x`, `threads`
  (text posts), or `book <gateDir>` to schedule what was approved. With nothing, make a small
  mixed batch: one carousel, one reel, one still, and the week's text posts.
- Anything after that is the topic or the source to work from (a transcript, an episode, an issue).

## Where things are

- `PLUGIN` = `${CLAUDE_PLUGIN_ROOT}`. If it is not filled in, find the folder that holds
  `scripts/doctor.mjs` under `~/.claude/plugins/` and use it.
- `PROJECT` = the client's folder (`~/SocialMachine/projects/<slug>/`). Read `brand.yaml`
  (`brand.colors`, `brand.fonts`, `watermark`, `design:`, `text_posts:`, `channels:`) and
  `voice.md` before writing a word.
- `BATCH` = `~/.cache/social-machine/<slug>/posts/<today>/` (keep the path free of spaces).
- The method, read before the first post of a session:
  - `$PLUGIN/modules/design/rules/designed-posts-method.md` (the words, the checks)
  - `$PLUGIN/modules/design/rules/reels-method.md` (only for reels)
  - `$PLUGIN/modules/design/rules/looks.md` (which look fits)
  - `$PLUGIN/rules/captions.md` (the caption shapes)
  - `$PLUGIN/modules/text-posts/rules/text-posts.md` (only for text posts)
- Keys live in `~/.config/social-machine/.env`. Never print a key or an id.

## Designed posts

1. **Pick the stories.** Real events and real numbers from the client's own sources only: their
   transcripts, episodes, newsletter, calls. Never invent a figure or a quote. A reel is the
   owner's own story in first person; never a news recap.
2. **Write `BATCH/concepts.json`.** Start from `$PLUGIN/modules/design/examples/concepts.json`.
   For each piece write the `aha` first, then the words on the image (lines broken by sense with
   ` / `), then the `payoff` (the few words that carry the aha). Pick a `look` from
   `design.looks` and a visual for every cover and every reel scene: a real picture of the
   subject (a cut out PNG the client provided, in BATCH or the project folder), a number band, a
   list or a motion graphic. Never a generated person or a stock photo standing in for a real one.
   Write the `caption` and its `captionShape` by `rules/captions.md`.
3. **Fonts once:** `node "$PLUGIN/modules/design/fonts.mjs" fetch --client <slug>`.
4. **Build and check:**
   `node "$PLUGIN/modules/design/build.mjs" BATCH --client <slug>`, then
   `node "$PLUGIN/modules/design/lint.mjs" BATCH --client <slug> --no-cold-read` and
   `node "$PLUGIN/scripts/caption-lint.mjs" BATCH/concepts.json --client <slug>`.
   Fix the words, never the check.
5. **The cold read.** `node "$PLUGIN/modules/design/cold-read.mjs" BATCH prompt`. Start a NEW
   subagent and give it the prompt file's text and nothing else (no brief, no captions, no aha).
   Save its JSON reply as `BATCH/cold-read-reply.json`, then
   `node "$PLUGIN/modules/design/cold-read.mjs" BATCH judge BATCH/cold-read-reply.json`.
   For each failed piece rewrite the words and read again with another new subagent. Three rounds
   at most, then drop the piece and say so.
6. **The full lint** (now with the cold read): `node "$PLUGIN/modules/design/lint.mjs" BATCH --client <slug>`.
7. **Render:** `node "$PLUGIN/scripts/ig-render.mjs" BATCH/index.html --client <slug>`.
8. **Look at every file.** `node "$PLUGIN/modules/design/phone.mjs" BATCH/render` and, for each
   reel, `node "$PLUGIN/modules/design/frames.mjs" BATCH/render/<id>.mp4`. Open the `-phone.png`
   files and the `-sheet.png` files and look: is every line readable at phone size, is the payoff
   the one thing that stands out, does the reel's hook move at frame 0, does every scene have its
   visual, does anything touch the shaded zones? Fix and render again until it is right.
9. **Bundle:** `node "$PLUGIN/modules/design/bundle.mjs" BATCH --zip`, and with `--gate <dir>`
   when the posts go to a review gate (it copies the files in and writes `gate-items.json`, the
   cards to add to the gate's `data.json`).

## Text posts

1. **Pick the words** from the client's own material and say where each came from
   (`source.label`) and how it was written (`voice`: `transcript`, `model` or `owner`). Never
   write it by hand and call it theirs.
2. **Write the cards** into the gate's `data.json` `creatives`, one per post, with the kind
   (`li-text`, `li-doc`, `x-text`, `x-thread`, `th-text` and the rest; see the rules file) and the
   files a kind needs (a deck PDF and its first page picture, a tall picture, a video).
   A LinkedIn deck is the week's carousel laid out again as 7 to 10 tall pages.
3. **Check:** `node "$PLUGIN/modules/text-posts/push.mjs" check <gate> --client <slug>`.
   Fix the cards, never the check.

## Book what was approved (`book <gate>`)

Only after the owner submitted the review page:

1. `node "$PLUGIN/modules/text-posts/push.mjs" plan <gate> --client <slug>`: show the calendar.
2. `node "$PLUGIN/modules/text-posts/push.mjs" dry <gate> --client <slug>`.
3. `node "$PLUGIN/modules/text-posts/push.mjs" real <gate> --client <slug>`. It refuses without
   the page's stamp. `--allow-chat-approval` only when the owner named the exact posts in this
   session. Designed posts are booked by the weekly run's `week-push.mjs`, not here.

## What to say when done

One short line per post: what it is, where the files are, and whether it passed the cold read.
Say which checks ran and anything that was dropped. Never say a post is booked unless `real`
printed its id.
