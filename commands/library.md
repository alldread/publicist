---
description: Build or refresh the brand's tagged media library (footage transcribed, voice checked and tagged with clip-ready moments) and search it, along with the podcast and coaching catalogs, for moments on a topic.
argument-hint: "<client slug> <refresh | search \"topic\" | status | bank <id>>"
---

# /library

Arguments: `$ARGUMENTS`

- The first word is the client's slug. If it is missing, list the folders in the projects home and ask which one.
  Never guess.
- Then `refresh`, `search "topic"`, `status` or `bank <footage id>`. With nothing else, run `status`.

`PLUGIN` = `${CLAUDE_PLUGIN_ROOT}`. If that is empty, find the folder holding `modules/library/footage.mjs` under
`~/.claude/plugins/`. Every command takes `--client <slug>`. The user never runs a command themselves.

## status

`node "$PLUGIN/modules/library/footage.mjs" stats --client <slug>`: files, hours, transcribed, tagged. If there is
no inventory yet and `library.roots` is empty in brand.yaml, ask where their footage lives and write the folders into
brand.yaml (`modules/library/brand.fields.yaml` shows the fields).

## refresh

Build the catalog, or bring it up to date. Each step only does what is new.

1. `footage.mjs scan`. Report the files, duplicates and hours per source in one or two lines. A root that is not
   found means a drive is not connected: say so and carry on with the rest.
2. `footage.mjs transcribe --dry-run`, then tell the user the hours and the cost. Run `footage.mjs transcribe` when
   they agree (free engines, `local` or `sidecar`, need no agreement).
3. If a voice print exists (`~/.cache/social-machine/<slug>/voice/voiceprint.json`), run `footage.mjs speaker`.
4. `node "$PLUGIN/modules/library/tag.mjs" footage --client <slug>`. Report how many passed and list any that
   failed with their first error.
5. `footage.mjs build`. Then `footage.mjs stats --audit` and mention any weak transcripts.
6. If the podcast or coaching catalogs have untagged items (`tag.mjs podcast --dry-run`, `tag.mjs coaching --dry-run`),
   offer to tag them too, then run that catalog's `build` (`scripts/catalog-episodes.mjs build`,
   `scripts/catalog-coaching.mjs build`).

## search "topic"

`node "$PLUGIN/modules/library/search.mjs" "<topic>" --client <slug>`

Show the top hits as a short list: the moment's title, the file and the minutes. Offer to cut the best one
(short-form clip) or to read the transcript around it.

## bank <footage id>

`node "$PLUGIN/modules/library/bank.mjs" build <id> --client <slug>` cuts every tagged moment of that video into
clips (and a 3 to 5.5 minute wide section when chapters are given with `--chapters`). `bank.mjs list` shows what is
not used yet.

## Rules

- Never move, rename or delete the footage. The catalog only points at it.
- Edit tags in the tag files, never in the catalog note; the note is rebuilt from them.
- Event footage has audience members on camera: no member is ever named in a tag, a title or a caption.
