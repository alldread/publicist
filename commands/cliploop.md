---
description: "/cliploop: the clip loop's round maker. Render any edit plan rounds, look at the frames of every made round, skip the bad ones, and put the good ones up for review. Never posts."
---

# /cliploop: check the rounds the clip loop made

You may run headless (the clip loop's `tick` starts you with `claude -p`, nobody watching) or by hand. The top of your input names the brand slug and the plugin folder; below, `$PLUGIN` is the plugin folder and `$CLIENT` the brand slug. When run by hand, ask for the brand if it is not given.

The engine `$PLUGIN/modules/loops/clip-loop.mjs` has already judged every lineage, written one file per round in `<cache>/$CLIENT/cliploop/rounds/<round>.json`, and made every round it could by itself (`make`). Your job is the part that needs eyes. **You never post anything.** Approved rounds are booked by the engine after a person approves them on the review page. Method: `$PLUGIN/modules/loops/rules/clip-loop.md`.

Rules that never bend: one change per round and nothing else; a round is never longer than the cut it came from and never over 60 seconds; a round you cannot make cleanly is skipped, never shipped. Plain text, no dashes in anything you write. Never print or read a key, token or `.env` file.

**Dry run:** when `CLIPLOOP_DRY` is `1`, look and report only: no `make --file`, no `skip`, no `checked`, no `gate`.

## 0. What is waiting

```zsh
cd "$PLUGIN"
node modules/loops/clip-loop.mjs report --client $CLIENT
```

The `waiting` lines say what each round needs: `needs the round maker` (an edit plan to render), `made` (frames to check), `in review` (nothing for you). Read each round file for the details: `roundId`, `bestId` (the cut it was built from), `change`, `why`, `keep` (the keep map in the best cut's seconds), `hookText`, `rendered.file`, `plan` (for an edit plan round). If nothing is waiting, print `no rounds waiting` and stop.

## 1. Render edit plan rounds (only when `needsRender` is set)

`make` already wrote `<round>.edit.json` and `<round>.words.clip.json` beside the round file, with the one change applied (words and cues shifted, a cue that was cut away dropped). Render it with the same tool that made the original (its name is in the best cut's registry row, `render.tool`; `node modules/loops/clip-lab.mjs recipe <bestId> --client $CLIENT` prints how the original was built). This repo ships no edit plan renderer: if that tool is not installed here, skip the round with that reason. Then register the result:

```zsh
node modules/loops/clip-loop.mjs make <round> --file <the rendered mp4> --client $CLIENT
```

## 2. The checks (for every round whose state is `made`)

Take stills with ffmpeg and Read each png:

```zsh
ffmpeg -nostdin -y -loglevel error -ss 0.1 -i <mp4> -frames:v 1 /tmp/<round>-f0.png
ffmpeg -nostdin -y -loglevel error -sseof -0.2 -i <mp4> -frames:v 1 /tmp/<round>-flast.png
ffprobe -v error -show_entries format=duration -of csv=p=0 <mp4>
```

1. Frame 0: the speaker (or the show's title card) is on screen, the hook is readable, nothing in a color the brand bans (`brand.colors.never`).
2. The last frame: the speaker, and the last words in `<round>.words.clip.json` end a sentence.
3. Duration: at most 60 seconds and never more than the best cut's duration plus 0.5.
4. At every new cut (each word marked `br` in the words file): a still 0.3 seconds after it shows captions on the right words and the face not mid blink or mid jump.

A round that passes:

```zsh
node modules/loops/clip-loop.mjs checked <round> --why "frames ok" --client $CLIENT
```

A round that fails any check:

```zsh
node modules/loops/clip-loop.mjs skip <round> --why "<which check, in one plain line>" --client $CLIENT
```

Never try a second change in the same run; the engine picks the next change at its next tick.

## 3. Put them up for review

```zsh
node modules/loops/clip-loop.mjs gate --client $CLIENT
```

It copies every made round (and any winner due) into one review gate, checks it, and tells the owner. Nothing is posted until the owner approves an item on the review page.

## 4. Report

One block per round, plain text:

```
<lineage> round <n>: <change> because <why>
  built from <bestId> (<s> s) to <round>.mp4 (<s> s)
  checks: frame 0 ok · last frame ok · duration ok · cuts ok
  result: in review at <gate folder>        (or: skipped: <why>)
```

End with one line: `rounds checked: <n>, skipped: <n>, sent to review: <n>`.
