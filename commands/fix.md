---
description: Fix the creatives held back at Gate 2 with a fix note (a crop, a caption, a design miss, a wrong card) in a fresh session, render them again, check them, and send them through a short review page of their own before anything is scheduled.
argument-hint: "<client slug> [YYYY-MM-DD of the week]"
---

# /fix

At the end of a long `/social-machine` run the session is tired, so anything that needed a small
change was held at **Gate 2** with a **Fix** note instead of being posted broken. This command
picks those items up with a clean session, makes the smallest change that answers each note,
renders and checks them again, and puts them in front of the reviewer on a small review page of
their own. Only what is approved on that page is scheduled. A "looks good" in chat is not an
approval.

Arguments: `$ARGUMENTS`

- The first word is the client's slug. If it is missing, list the folders in the projects home and
  ask which one. Never guess.
- The second word, when given, is the date of the week's run (`YYYY-MM-DD`). Without it, use the
  newest Gate 2 folder that has fix notes.

## Where things are

- `PLUGIN` = `${CLAUDE_PLUGIN_ROOT}`. `CACHE` = `~/.cache/social-machine/<slug>/`.
- `GATE2` = `CACHE/gates/<date>-gate2`: the week's creatives (`data.json`), the reviewer's choices
  (`selections.json`) and the media.
- `FIXGATE` = `CACHE/gates/<date>-gate2-fix-<n>`: the new review page for this round of fixes
  (`n` counts up: 1, 2, 3).
- The method: `$PLUGIN/rules/clips.md`, `captions.md`, `designed-posts.md`, `posting.md`, and the
  client's `brand.yaml` and `voice.md`.

## 1. Read the list

```
node "$PLUGIN/scripts/gate.mjs" read "$GATE2" --json
```

The `fixes` array holds each held item: its `id` and the reviewer's `note`, in their words.
Look each id up in `GATE2/data.json` for its kind, files, caption, scorecard and source.

Show the reviewer the list at a glance, one line per item: the id, the kind, their note. Change
nothing yet. If the list is empty, say so and stop.

## 2. Fix each one, the smallest change that answers the note

Work one item at a time. Do exactly what the note asks and nothing else.

- **Caption or hook words.** Edit the caption (or the hook text in the clip's render plan). Check a
  caption while you write it:
  `node "$PLUGIN/scripts/caption-lint.mjs" --text "..." --shape <shape> --client <slug>`
- **Crop, framing or timing on a clip.** Render again with the changed setting (the framing look,
  the face, the cut points). For a new cut, run the tight pass again first:
  `node "$PLUGIN/scripts/tight-edl.mjs" ...` then `node "$PLUGIN/scripts/coaching-clip.mjs" ...`
  with the same flags as the first render, changed only where the note asks.
- **A wrong or covering card on a clip.** Turn that card off in the clip's plan, or fix its brief, and
  render again.
- **Design on an image or carousel.** Change the one setting in the batch page and render it again:
  `node "$PLUGIN/scripts/ig-render.mjs" ...`. Keep to the brand's colors and fonts and
  `brand.colors.never`.
- **The other version of a pair.** If the reviewer now wants the other one, use it as it is.

Then check the result like the first time: the sound pass for a clip
(`node "$PLUGIN/scripts/clip-master.mjs" ...`), no leftover fillers when the cut changed, look at the
frames yourself, and update the scorecard. Write one line per item into `FIXGATE/qc-report.md`:
what the note asked, what changed, what you checked.

If a note cannot be done (the footage does not allow it), say so plainly for that item and leave it
out. Never post a half fix.

## 3. A review page for the fixed items

```
node "$PLUGIN/scripts/gate.mjs" init "$FIXGATE"
```

Write `FIXGATE/data.json` in the same shape as Gate 2 (`"mode": "creative"`), holding ONLY the
fixed items, each with its new files copied into `FIXGATE`, the same id plus `-fix<n>` (so the
ledger can tell the versions apart), and a `fixed` line saying what changed. Then:

```
node "$PLUGIN/scripts/gate.mjs" check "$FIXGATE" --client <slug>
node "$PLUGIN/scripts/review-server.mjs" "$FIXGATE" --port 7843
```

Tell the reviewer the page is open and what changed on each card. Wait for the submit. Then:

```
node "$PLUGIN/scripts/gate.mjs" read "$FIXGATE"
```

If `selections.json` is missing, nothing was submitted: ask them to submit the page. Items they
send back for another fix go round step 2 again with a new `FIXGATE` (`-fix2`).

## 4. Schedule only what was approved

The fixed items go on the calendar after what is already booked, exactly like the week's own
posts:

```
node "$PLUGIN/scripts/week-push.mjs" check "$FIXGATE" --client <slug>
node "$PLUGIN/scripts/week-push.mjs" plan  "$FIXGATE" --client <slug> --after-last
node "$PLUGIN/scripts/week-push.mjs" dry   "$FIXGATE" --client <slug> --after-last
node "$PLUGIN/scripts/week-push.mjs" real  "$FIXGATE" --client <slug> --after-last
```

`week-push.mjs` refuses anything the page did not stamp, and Buffer refuses any file that changed
after approval. Never use `--allow-chat-approval` here: the page is right there.

Then archive the files (`node "$PLUGIN/scripts/drive-archive.mjs" ...`) and add each one to the
ledger's posted list, with the fix noted.

## 5. Records

- Mark each item in the week's notes as fixed and booked, or as dropped with why.
- A fix that keeps coming up (the same crop, the same caption slip) is a setting to change in
  `brand.yaml` or a line for the client's notes, so the next week's run gets it right the first time.
  Say which in the final report.
