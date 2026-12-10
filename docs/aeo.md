# AI answers (AEO)

More and more buyers ask ChatGPT, Gemini, Perplexity or Google's AI instead of searching.
AEO, answer engine optimization, is making sure that when they ask a question in your
client's field, the answer names your client. This module measures it: it asks the AI apps
your client's target questions, grades every answer, and keeps the trend, so you can see
whether the content is working and what to make next.

## What it does

1. **Asks.** It puts each target question to up to five answer engines: ChatGPT with web
   search, ChatGPT from memory (what it learned in training), Claude with web search,
   Perplexity, and Gemini with Google Search. Each answer is saved word for word.
2. **Grades.** A neutral Claude reads every answer and gives it one of four verdicts:
   **Recommended** (your client is the top pick), **Considered** (one of several),
   **Mentioned** (in passing) or **Absent**. It also notes who the answer picked instead and
   quotes the line that proves it. The grader works from an empty folder with no settings, so
   nothing your own notes say about the client can sneak into an answer or a grade.
3. **Keeps score.** A score from 0 (absent everywhere) to 100 (recommended everywhere), which
   answers moved up or down since last time, the names that keep winning instead, and a
   dated table per run in the client's race log.
4. **Optionally, the real apps.** The engines above are the developer versions of the apps.
   If you also run OpenSEO with an AI visibility tracker, the module reads what the real
   ChatGPT and Gemini apps and Google AI Overviews said, and which pages they quoted. The
   search module uses that to pick articles where the client is missing.

The method behind it (how to write the questions, how to aim content at them, what never to
do) is in `modules/aeo/rules/aeo-method.md`.

## What it needs

Nothing is required beyond Claude Code: with no keys at all, the Claude engine still runs.
Each extra engine turns on when its key is in `~/.config/social-machine/.env`.

| Key | Turns on | Where to get it | Rough cost |
|---|---|---|---|
| (none) | Claude with web search | Your Claude Code sign in | Part of your Claude plan |
| `OPENAI_API_KEY` | ChatGPT with web search, and from memory | platform.openai.com, API keys | A few cents per question; about 1 to 3 dollars for 30 questions on both OpenAI engines |
| `PPLX_API_KEY` | Perplexity | perplexity.ai, API settings | About 1 to 2 cents per question |
| `GEMINI_API_KEY` | Gemini with Google Search | aistudio.google.com, Get API key | The free tier covers a weekly check; it may slow down when it hits its rate limit |
| `OPENSEO_MCP_URL`, and the project id variable named in the brand file | The real app tracker | Your own OpenSEO (self hosted or hosted) | OpenSEO charges per tracked question: in practice well under a dollar a month for about 50 questions checked weekly |

Prices change; check each provider's page. A weekly check asks a third of the questions, so
a 30 question set costs about a third of the figures above per week.

## Set it up for a client

Add an `aeo:` block to the client's `brand.yaml`. The example with every field is in
`modules/aeo/brand.fields.yaml`. The parts that matter most:

- `queries`: 20 to 40 questions buyers really ask, each with a stable id. Never renumber one
  you keep, or the trend breaks. `/aeo <client> questions` helps write them.
- `names`, `aliases`, `domains`: everything that counts as the client (the person, the
  business, the show, the newsletter, the website).
- `competitors`: the names to watch for. The client's `sources.competitors` are watched too.

## How to run it

In Claude Code: `/aeo <client>` for this week's check, `/aeo <client> full` for every
question, `/aeo <client> report` for the scoreboard, `/aeo <client> test` to see what it
would ask without spending anything.

To run it on a schedule, point your own scheduler (cron, launchd, or a Claude Code routine)
at `modules/aeo/aeo-run.sh <client>`. It runs only when the last check is older than a week
(`AEO_EVERY_HOURS`, default 160), so calling it daily is fine and a missed day catches up. It
installs nothing by itself.

## What to check by eye

- **The first run's answers.** Open two or three answer files in
  `~/.cache/social-machine/<client>/aeo/<date>/` and the matching rows in the race log. Does
  the verdict match what you read? If the client is called something the module does not
  know (a nickname, an old business name), add it to `aliases`.
- **Who wins instead.** The names that keep winning are your competitor research. Are they
  real competitors, or directories and associations? Both are worth knowing.
- **The trend, not one run.** Answers change from day to day. Judge progress over four to
  six runs.
- **The questions.** If every answer is Absent and names nobody, the questions may be too
  general ("how do I price my products"). Add a few "who is the best ... for ..." questions,
  which are the answers that name people.
