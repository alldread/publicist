---
description: Comment replies for one client. Draft replies to YouTube comments in their voice, put them on the review page, and send only the approved ones at a human pace. Also shows the plan, the queue and the switch.
argument-hint: "<client slug> [draft|status|plan|dry|on|off]"
---

# /replies

Answer a client's YouTube comments the way they would, a few at a time, and only with replies a person approved
on the review page. The method is in `$PLUGIN/modules/loops/rules/replies.md`; read it before changing anything.

Arguments: `$ARGUMENTS`

- The first word is the client's slug. If it is missing, list the folders in the projects home and ask which one.
  Never guess.
- The second word is what to do. Nothing given means `status`.

## Where things are

- `PLUGIN` = `${CLAUDE_PLUGIN_ROOT}`. If that is not filled in, find the folder that holds `scripts/doctor.mjs`
  under `~/.claude/plugins/` and use it.
- The client's settings are the `replies:` block of their `brand.yaml` (every field and its default:
  `$PLUGIN/modules/loops/brand.fields.yaml`). Their voice file (`voice.file`, usually `voice.md`) is what
  every reply is written from. If it is empty, say so and stop: replies written without it sound generic.
- Keys live in `~/.config/social-machine/.env`. Never print a key or an id.

## Steps

1. **Status first.** Run `node "$PLUGIN/modules/loops/replies.mjs" status --client <slug>` and tell the owner in
   plain words: on or off, how many wait for review, how many are queued and when the next goes out, the last few
   sent.
2. **`draft`**: run `node "$PLUGIN/modules/loops/replies.mjs" draft --client <slug>`. It reads the comments of the
   last week, leaves out the bait and the share nobody answers, writes and checks a reply for the rest, and opens
   a review gate. Give the owner the command it prints to open the review page. Nothing is sent until they submit
   that page.
3. **`dry`**: run `node "$PLUGIN/modules/loops/replies.mjs" dry --client <slug>` to show what it would write for
   the comments waiting now, with no gate and no send. Use this to tune the voice file.
4. **`plan`**: run `node "$PLUGIN/modules/loops/replies.mjs" plan --client <slug> --days 7` and show the sittings.
5. **`on` / `off`**: run `node "$PLUGIN/modules/loops/replies.mjs" on --client <slug>` (or `off`). On means the
   scheduled job sends approved replies in the planned sittings and drafts a new batch every
   `replies.draft_every_hours`. Off empties the queue at once. Confirm with the owner before turning it on.
6. To check the send without sending, run
   `node "$PLUGIN/modules/loops/replies.mjs" tick --client <slug> --dry-run`.

## Rules

- Never write or send a reply by hand, never approve one in chat, never edit `selections.json`. The review page is
  the only approval; the send refuses anything else.
- Never answer a comment the script left unanswered. Silence is the safe choice.
- The scheduled job is `replies.mjs tick --client <slug>` every 2 minutes. If it is not installed, say so; do not
  install it from here.
