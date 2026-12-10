---
description: Turn picked long form ideas into full teleprompter scripts. A batch for the week, or one script for one idea on request. Checked for length, copied passages and voice; Google Docs only when the brand turns them on.
argument-hint: "<client slug> [YYYY-MM-DD | one <ideaId>] [upload]"
---

# /scripts

Write long form YouTube scripts a person can read straight down a teleprompter, with talking
points underneath for when they would rather riff. Two ways in:

- **A batch** (`/scripts <slug>` or `/scripts <slug> 2026-11-16`): every idea banked for that
  week gets a NEW script, each from its own angle, none repeating another.
- **One idea** (`/scripts <slug> one <ideaId>`): the script writer drafts it, has it reviewed
  against the fact lock and the QC method, and saves it. Same as the queue below.

Arguments: `$ARGUMENTS`

- The first word is the client's slug. If it is missing, list the folders in the projects
  home and ask which one. Never guess.
- `upload` makes Google Docs too, and only when the brand has `scripts.docs.enabled: true`.
  Without both, everything stays local and the tools say what they would have uploaded.

## Paths and tools

- `PLUGIN` = `${CLAUDE_PLUGIN_ROOT}`. The scripts are in `$PLUGIN/modules/scripts-writer`, the
  method in `$PLUGIN/modules/scripts-writer/rules.md` (the script format, then script QC).
- `PROJECT` = the client's project folder (`brand.yaml` and the voice file).
- `SCRIPTS` = `PROJECT/<paths.scripts>` (default `scripts/`): one folder per date
  (`SCRIPTS/YYYY-MM-DD/YouTube - YYYY-MM-DD - <Short Title>.md`), the topic ledger
  (`SCRIPTS/topic-ledger.md`), the request queue and the shelf page (`SCRIPTS/index.html`).
- Every script takes `--client <slug>` and has `--help`.

## A batch

1. **Date.** The argument, else the newest week folder under `PROJECT/<paths.output>/`. Every
   file this run writes is `SCRIPTS/<date>/YouTube - <date> - <Short Title>.md`.

2. **Read everything first.** The week's `research-brief.md` and idea list from
   `PROJECT/<paths.output>/<date>/`; the ideas bank
   (`node "$PLUGIN/modules/ideas/ideas-state.mjs" export-bank --client <slug> --json`, when the
   ideas module is installed); the brand's voice file (`voice.file`) and frameworks file
   (`scripts.frameworks_file`, if set); the QC and format parts of `rules.md`
   (the format and the angle table); and `SCRIPTS/topic-ledger.md` (every script ever written:
   query, angle, key beats).

3. **Slate check.** Every idea gets a NEW script; an old script is never re used. Look each
   idea's target query up in the topic ledger. If the query is already covered, keep the idea
   only with an angle the ledger has not recorded for it. If no unused angle is worth taking,
   swap the idea for a query the brand has not covered yet, and say so in the report.

4. **Plan the batch, then write.** First the plan: one line per script with its angle (no two
   share one) and its EXCLUSIVE claim on stories, numbers and framework beats. The canonical
   intro (`scripts.canonical_intro`) is the only passage allowed to repeat. Then write each
   script in the format of `rules.md` (the script format part), exactly: the `> Target query:` and
   `> Google Doc:` lines in the top block, the full read, `## SKELETON (riff this)`, the
   description block with the brand's link lines (`scripts.description_links`, `{slug}` = the
   short title lowercased with spaces turned into single hyphens), editor notes, status.
   Each close ends with ONE pointer from `scripts.close_pointers`, rotated so no two scripts in
   the batch share one. Facts only from the brief and the person's own words; never invent a
   story, a quote or a number. House style from brand.yaml (`voice.*`, `voice.no_hyphens`,
   `scripts.banned_patterns`). You may hand one script to each helper agent (give it the voice
   file, the QC method, the brief, its one idea, its angle and exclusive material, and one line
   on what the other scripts cover, "stay off their ground"); otherwise write them in turn.
   When the brand sets `scripts.revoice_command`, run each draft through it:
   the command with `{in}` replaced by the draft file and `{out}` by the output file.

5. **QC until clean.** Run the QC method (the script QC part of `rules.md`, all five passes plus the voice
   pass) on every draft and apply the fixes. Then:
   - `node "$PLUGIN/modules/scripts-writer/scripts-upload.mjs" length --date <date> --client <slug>`
     until nothing is THIN or LONG (a count near zero means the SKELETON heading is missing);
   - `node "$PLUGIN/modules/scripts-writer/scripts-upload.mjs" overlap --date <date> --client <slug>`
     until there is no FAIL. Add `--against <earlier date>` when a query is being revisited.

6. **Optional: Google Docs.** Only when the person asked for `upload` AND the brand has
   `scripts.docs.enabled: true`:
   `node "$PLUGIN/modules/scripts-writer/scripts-upload.mjs" upload --date <date> --client <slug> --upload`.
   Check each .md got its `> Google Doc:` link written back. The Docs stay private to the owner
   unless `scripts.docs.share` says otherwise. Without both, run it without `--upload` to show
   what would happen; nothing leaves the computer.

7. **Ledger.** Add one row per script to `SCRIPTS/topic-ledger.md`: date, title, target query,
   angle, key beats (the stories, numbers and frameworks it claimed).

8. **Shelf page.** `node "$PLUGIN/modules/scripts-writer/scripts-archive.mjs" build --client <slug>`
   writes `SCRIPTS/index.html`, one page with every script, newest first. Open it and look.

9. **Ideas bank.** For each idea that now has a script:
   `node "$PLUGIN/modules/ideas/ideas-state.mjs" script <ideaId> --status ready --file "<path to the .md>" --client <slug>`
   (add `--doc-url <link>` when it has a Doc).

10. **Report.** One line per script: title, angle, spoken words, minutes, the Doc link or the
    file, and the target query. Then any idea swapped for an uncovered query (and why), and the
    path of the shelf page.

## One idea (the queue)

Nothing writes a script by itself; someone picks the idea first.

1. Queue it: `node "$PLUGIN/modules/scripts-writer/script-on-demand.mjs" request <ideaId> --client <slug>`
   (at most twelve wait at once; `cancel <ideaId>` takes one off).
2. Rehearse when unsure (no model, no files): 
   `node "$PLUGIN/modules/scripts-writer/script-on-demand.mjs" write <ideaId> --client <slug> --dry-run`
3. Write everything waiting, oldest first:
   `node "$PLUGIN/modules/scripts-writer/script-on-demand.mjs" run --client <slug>` (add `--upload` for Docs).
   Each request: the idea is stamped `writing`, a brief is built from the idea and the
   transcript behind each of its stories, Claude drafts, the brand's voice step runs if set,
   Claude reviews against the fact lock and the QC method (at most three small fixes, each a
   cut or a swap for the person's own words from the brief), one redraft if it fails, then the
   file is saved, a ledger row added and the idea stamped `ready` (or `failed` with a short
   reason after two tries).
4. See where things stand: `node "$PLUGIN/modules/scripts-writer/script-on-demand.mjs" status --client <slug>`.

To work the queue unattended, run it from your own scheduler (it is safe to run often; an empty
queue does nothing): `node "$PLUGIN/modules/scripts-writer/script-on-demand.mjs" run --client <slug>`.
For a whole batch on a schedule use the headless runner:
`node "$PLUGIN/modules/research/run-headless.mjs" scripts --client <slug>`.

## What to check by eye

- Read the hook aloud. It should answer the target query in the first few lines, in the
  person's words.
- The canonical intro is word for word, and only once.
- Every number and story is one you recognize from the brief or the person's own recordings.
- No member or customer names from private calls.
- The close has one pointer, and no two scripts in the batch share it.
