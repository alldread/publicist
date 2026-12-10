---
description: Check whether the AI apps (ChatGPT, Gemini, Perplexity, Claude) name a brand when buyers ask its target questions. Ask, grade, report the trend, and turn the gaps into content directions.
argument-hint: "<client slug> [check|full|report|questions|setup] [test]"
---

# /aeo

Measure whether the answer engines recommend the client when a buyer asks one of the
client's target questions, and say what to make next to close the gaps. AEO means answer
engine optimization. The method is in `$PLUGIN/modules/aeo/rules/aeo-method.md`; read it
once per session before you advise on content.

Arguments: `$ARGUMENTS`

- The first word is the client's slug. If it is missing, list the folders in the projects
  home and ask which one. Never guess.
- The second word picks the job (default `check`):
  - `check`: ask this week's third of the questions, grade, report.
  - `full`: ask every question (a baseline). Use it the first time and after you change the questions.
  - `report`: no new answers; show the scoreboard from what is already graded.
  - `questions`: help the owner write or revise the target questions.
  - `setup`: walk through what is set up and what is missing.
- `test` is a dry run: it lists every call it would make and spends nothing.

## Where things are

- `PLUGIN` = `${CLAUDE_PLUGIN_ROOT}`. The scripts are in `$PLUGIN/modules/aeo/`.
- The questions, the names that count as the brand, its own sites and the competitors are
  in the client's `brand.yaml` under `aeo:` (see `$PLUGIN/modules/aeo/brand.fields.yaml`).
- Answers, grades and reports: `~/.cache/social-machine/<slug>/aeo/YYYY-MM-DD/`.
- The race log (one table per graded run): the client folder's `paths.aeo_log`, by default
  `research/aeo-race-log.md`.
- Keys are optional and live in `~/.config/social-machine/.env`. Never print a key.

| Script | What it does |
|---|---|
| `aeo-check.mjs status` | What is set up: the brand's names, the question count, which engines are ready (by key name). |
| `aeo-check.mjs queries` | Lists the questions and any problem with them (a repeated id, an empty question). |
| `aeo-check.mjs run` | Asks the questions. `--all` for every one, `--queries 3,7` for some, `--dry-run` to spend nothing. |
| `aeo-check.mjs judge --log` | Grades the day's answers with a neutral Claude and appends the race log. |
| `aeo-check.mjs log --file <verdicts.json>` | Appends grades you made yourself. |
| `aeo-check.mjs report` | The scoreboard: score 0 to 100, showcase questions, movement, who wins instead, the trend. |
| `aeo-check.mjs tracker` | Optional, OpenSEO: reads the real apps' answers and writes the files the search module reads. |
| `aeo-run.sh <slug>` | The whole check on a "due" model (for a scheduler you set up yourself). |

## Steps

1. **Check the setup.** `node "$PLUGIN/modules/aeo/aeo-check.mjs" status --client <slug>`.
   If there are no questions, go to "Writing the questions" first. If no engine is ready,
   tell the owner which key NAMES would turn engines on (see `docs/aeo.md`) and that Claude
   Code alone is enough to start. Do not ask them to run commands.
2. **Ask.** For `test`: `node "$PLUGIN/modules/aeo/aeo-check.mjs" run --client <slug> --dry-run`
   (add `--all` for `full`), show the list and stop. Otherwise run the same without
   `--dry-run`. Each answer is saved as its own file.
3. **Grade.** `node "$PLUGIN/modules/aeo/aeo-check.mjs" judge --log --client <slug>`.
   The grader runs from an empty folder with no project settings so nothing you know about
   the client leaks into a grade. If a batch fails, read those answers yourself, write a
   verdicts file in the shape shown in the script's `--help`, and run `log --file`.
4. **Real apps (optional).** If the client has an OpenSEO tracker:
   `node "$PLUGIN/modules/aeo/aeo-check.mjs" tracker --client <slug>`. It only reads.
5. **Report.** `node "$PLUGIN/modules/aeo/aeo-check.mjs" report --client <slug>` (add
   `--openseo` when step 4 ran). Read `report.md` and give the owner, in plain words:
   - the score and how it moved since the last run;
   - the showcase questions and where the client stands on each;
   - who the engines pick instead, most often first;
   - three content directions aimed at the biggest gaps: for each, the question id, the angle,
     and the client's own source to draw on (search the podcast and call catalogs with the
     question's `keywords`). Follow the content rules in the method: no posts about AEO itself.
6. **Write it down.** If the weekly run is next, these directions go into its research brief
   tagged with their question ids.

## Writing the questions

Interview the owner (or read the brand's research files) and draft 20 to 40 questions their
buyers would type into an AI app, grouped into categories by buyer type. Include a few
"who is the best ... for ..." questions. Give each a stable id, a `keywords` line, and mark
four to eight as `showcase: true`. Show the draft, then write it into `brand.yaml` under
`aeo.queries`. Never renumber a question that already has results; a new question gets a new
id. Run `aeo-check.mjs queries` afterwards; it must list no problems.

## Never

- Never post anything to a forum or community from this command.
- Never call an OpenSEO tool that runs a check, changes a schedule or saves a tracker; those
  cost money. Reading is free.
- Never fill a gap from memory or another client's project.
