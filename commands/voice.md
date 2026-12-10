---
description: Write in the person's own voice, checked against their real words, or read a script aloud in their ElevenLabs voice. Also builds the training data, trains and serves their writing model on the GPU box.
argument-hint: "<client slug> <revoice file | check file | speak file | train | serve | stop | status>"
---

# /voice

Arguments: `$ARGUMENTS`

- The first word is the client's slug. If it is missing, list the folders in the projects home and ask which one.
  Never guess.
- The second word is what to do. If it is missing, run `status` and offer the choices below.

`PLUGIN` = `${CLAUDE_PLUGIN_ROOT}`. If that is empty, find the folder holding `modules/voice/voice.mjs` under
`~/.claude/plugins/`. Every command below takes `--client <slug>`. Plain English to the user; they never run a
command themselves.

## status

`node "$PLUGIN/modules/voice/voice.mjs" status --client <slug>` says which writer is in use: the trained model (when
`VOICE_MODEL_URL` answers) or Claude with the brand's `voice.md`. Also run
`node "$PLUGIN/modules/voice/corpus.mjs" stats --client <slug>` and say in one line whether there is enough of
their speech to train.

## revoice <file>

Rewrite a script, caption or post in their voice, checked:

`node "$PLUGIN/modules/voice/voice.mjs" revoice <file> --client <slug>`

It writes `<file>.voice.md` and `<file>.voice.md.check.json`. Tell the user how many paragraphs were rewritten,
fixed, or kept as written, and quote the reason for any "not checked" paragraph: those need a human read. Never
present a rewrite as their voice without the check unless the user asked for `--unchecked`.

## check <file>

Judge text that is already written (by anyone) against their voice and the facts:

`node "$PLUGIN/modules/voice/check.mjs" judge <file> <file>.checked.md --client <slug>`

Exit code 2 means some paragraphs failed; show which and why.

## speak <file>

Read a finished script aloud in their ElevenLabs voice. Always dry run first and tell the user the character count
(that is what ElevenLabs bills):

`node "$PLUGIN/modules/voice/speak.mjs" --client <slug> --file <file> --dry-run`

Only with the user's go ahead:

`node "$PLUGIN/modules/voice/speak.mjs" --client <slug> --file <file> --out <file>.mp3`

## train

Walk through it one step at a time, checking each output before the next (docs/voice.md has the detail):

1. `corpus.mjs collect`, then `corpus.mjs stats`. If it says too little, stop and say what more to gather.
2. `corpus.mjs pairs --dry-run`: tell the user the cost. Run `corpus.mjs pairs` only after they agree.
3. `corpus.mjs dataset`.
4. `train.mjs plan`, then `train.mjs setup` (first time only), `train.mjs push`, `train.mjs start`. If start says
   the card is busy, say what is using it and stop: never stop someone else's job.
5. `train.mjs status` until it says "all done", then `train.mjs fetch` and report the loss and perplexity.
6. The blind test: `blind.mjs select`, `blind.mjs gen` (needs the model served, see serve), `blind.mjs quiz`,
   `blind.mjs metrics`. Hand the user `quiz.md`; keep `answer-key.md` back until they have answered.

## serve / stop

`node "$PLUGIN/modules/voice/train.mjs" serve --client <slug>` starts the model and prints the `VOICE_MODEL_URL` line
for the env file. `train.mjs stop` frees the card when the batch of writing is done. Leave nothing running that the
user did not ask for.

## Rules

- Their voice comes only from their own words. Never write "in their voice" by hand and call it theirs.
- A fact the input did not state never ships. The fact lock and the checker enforce it; do not route around them.
- Nothing here posts, sends or schedules anything.
