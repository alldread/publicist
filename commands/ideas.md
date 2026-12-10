---
description: Write this week's long form video ideas for one client. Four ideas a week, one of each type, each one tested for real against a plain AI, scored, and written as a full card with a skeleton the host can riff from. Nothing is posted anywhere.
argument-hint: "<client slug>"
---

# /ideas

Write this week's long form ideas: ideas and skeletons the host can riff on, that teach from
their own calls and episodes the things a plain AI answer cannot give. Each idea is tested for
real against a plain model, scored on the 35 point grid, and written as a full card. The result
is a board and a page (`ideas.html`) in the client's folder. Nothing here posts, uploads or
writes a script.

Arguments: `$ARGUMENTS`. The first word is the client's slug (the name of their project folder).
If it is missing, list the folders in the projects home and ask which one. Never guess.

- `PLUGIN` = `${CLAUDE_PLUGIN_ROOT}` (this plugin's folder).
- `IDEAS` = the state folder preflight prints as `stateDir` (the brand's `paths.ideas`, by default
  `<brand folder>/research/ideas/`). Written only by `ideas-state.mjs`; never edit its files by hand.
- `RUN` = `IDEAS/runs/<today>/` for this run's own files.

**Read first, every run:** `$PLUGIN/modules/ideas/rules/youtube-lane.md` (the whole method), the
brand's `brand.yaml` (`audience`, `content.pillars`, `content.avoid`, `voice`, `ideas`), the voice
file it names (`voice.file`), and `$PLUGIN/rules/content-direction.md`.

## 1. Preflight

```
node "$PLUGIN/modules/ideas/ideas-state.mjs" preflight --client <slug> > /tmp/ideas-preflight.json
```

Then make `RUN` and move the file there. It prints `today`, the `week` this run writes for (a
Sunday run writes for the Monday after), the mode, the types, the board, `slotsOpen` (the types
this week still needs), `promoted`, `gates` (the floors, raised by kills), `feedback` (the kills
and their notes), `dedup` (every id, title and tested question, the resting stories) and
`sources` (what catalogs exist on this machine).

- `slotsOpen` empty: this week already has its ideas. Run
  `node "$PLUGIN/modules/ideas/ideas-state.mjs" refresh --client <slug>` and stop.
- Both catalogs missing: there is nothing to teach from. Say so, point at
  `scripts/catalog-episodes.mjs` and `scripts/catalog-coaching.mjs` (build and tag a catalog
  first), and stop. Never write ideas from memory.
- **Learn from the kills.** Read every recent kill and its note before you pick a story. Never
  pitch a close cousin of a killed idea.
- Anything in `dedup` is taken. A candidate in `recentRejected` comes back only when the reason
  it died is fixed.

## 2. Mine the raw material

For each open type, pull 15 to 30 candidate moments:

```
node "$PLUGIN/modules/ideas/ideas-state.mjs" mine --client <slug> --fresh --q "<regex>" --limit 30
node "$PLUGIN/modules/ideas/ideas-state.mjs" mine --client <slug> --fresh --sample 60 --titles
```

Starting points for `--q`, never the only ones:
- `unasked`: `question|ask (them|him|her)|what I ask|nobody asks|the first thing I`
- `judgment`: `should I|when to|walk away|say no|keep or|worth it`
- `inside-view`: `last minute|the night before|behind the scenes|nobody sees|what really happens`
- `good-looking-mistake`: `mistake|never|trap|looks like|seems smart|wish I had`

(When the brand renames the types, write your own patterns.) `--sample` is a seeded random draw
so every week sees new corners of the archive. `--wide` also searches each recording's keywords,
`--source coaching|episode` narrows it.

## 3. Build the candidate list

8 to 12 candidates, at least two for every open type. For each:

1. Read every story passage first:
   `node "$PLUGIN/modules/ideas/ideas-state.mjs" story <ref> --client <slug> --pad 30`
   (add `--minutes 4` to read on). On a recorded call the member asks and the host answers. In
   an episode, check the speaker: a guest's story is never quoted as the host's.
2. Write the viewer's question the way an owner would type it into a chat box.
3. Write the three key beats from what the host actually said in those passages.
4. List two or more real stories (refs).

Save the list to `RUN/candidates.json` as `[{key, type, question, beats: [3], refs: [...]}]`.

## 4. The AI test, run for real

For every candidate:

```
node "$PLUGIN/modules/ideas/ideas-state.mjs" aitest --client <slug> --question "<question>" --beats "<beat 1>|<beat 2>|<beat 3>"
```

It asks a plain model cold, twice, and has two graders compare the answers with the beats.
Coverage at or over `gates.coverLimit` is a reject. Each call takes a minute or two; run up to
three at a time. Keep every `testId`. Log each reject in `rejected[]` with gate `aitest`. A
candidate may be recut once with sharper beats that are still the host's words.

## 5. Score, then pick

For each survivor, in this order: write `score.against` first, then the grid (`talk`, `pull`,
`title`, `onlyHost`, `shoot`, 1 to 5 each) and the fun factor with a why. Apply every gate in
the method (with preflight's raised floors). Pick the best candidate for each open type. **If no
candidate passes for a type, leave that slot empty** and log why.

## 6. Write the cards

Every field in section 7 of the method, the story layer first. `stories[].url` is empty for a
private recorded call. `quote` is the host's words from the transcript: filler may be cut, words
may not be changed. `namesOk` lists only public names the card really needs; a private member's
name is never on it and never on the card.

**Card QC (rewrite or kill every failure):** every fact traces to a passage you read this run;
the video spends its time on the misses, not on what the plain answer covered; the beats read
like the host's prompt cards; you can picture the set; nothing off limits; the brand's house
rules on every line.

## 7. Check and commit

Write `RUN/run.json`:

```json
{
  "result": "ok",
  "candidates": 10,
  "ideas": [ "<full cards>" ],
  "rejected": [ { "candidate": "<key>: <the idea in a line>", "type": "<type>", "gate": "aitest|score|fun|onlyhost|stories|core-cap|type-slot|off-limits|dedup", "note": "<why>", "testId": "<id or null>" } ]
}
```

```
node "$PLUGIN/modules/ideas/ideas-state.mjs" check RUN/run.json --client <slug>
```

Fix every error and check again until it prints `"ok": true`. Then:

```
node "$PLUGIN/modules/ideas/ideas-state.mjs" commit RUN/run.json --client <slug>
```

`commit` applies the kills, archives aged and promoted ideas, validates every card again (the AI
test record, the quotes against the transcripts, the story rest, the caps, the names, the house
rules), puts this week's ideas on top of up to eight older ones, writes the board and renders
`IDEAS/ideas.html`. A card rejected at commit leaves the board saved: fix it and commit a run file
with just that card. If nothing passed, still commit a run file with `"ideas": []` and the full
`rejected[]`, so the last run time stays honest and the next run learns from the log.

Finish with one short message: how many ideas, their titles, and the path to `ideas.html`.

## Other things the engine does

- Thumbs down an idea (permanent, by id and title):
  `node "$PLUGIN/modules/ideas/ideas-state.mjs" kill <id> --reason not-fun|off-brand|done-it|too-basic|too-hard|just-no --note "<why>" --client <slug>`.
  Undo: `unkill <id>`.
- Swap this week's idea of one type: commit a run file with the new card and `--replace`.
- Promote an idea to a storyboard: `storyboard <id>` prints a block to paste into a note in the
  brand's `paths.storyboards` folder; the idea leaves the board at the next `refresh`.
- Give the weekly content run this week's ideas: `export-bank --with-meta`. It exports nothing
  when the last good run is more than 8 days old.
- Scripts are written only on demand, by the script writer (`/scripts`). Never set or clear an
  idea's `script` stamp yourself.

## Running it unattended

```
node "$PLUGIN/modules/research/run-headless.mjs" ideas --client <slug> --every-hours 144
```

It runs this command headless with the model in `SOCIAL_MACHINE_MODEL`, skips itself when the
last good run is under six days old, and holds a lock so two runs never overlap. If it fails,
mark the board so the page says so:
`node "$PLUGIN/modules/ideas/ideas-state.mjs" mark-failed --client <slug>`. Installing it on a
schedule (cron, launchd, a task scheduler) is up to you; nothing here installs a job.

## Rules that never bend

- Nothing here posts, uploads, schedules or writes a full script.
- Never edit `ideas.json`, `archive.json` or `killed.json` by hand.
- If something breaks that you cannot fix (no catalogs, the plain model will not answer, commit
  keeps failing), stop with an error. A failed week is better than four weak ideas.
