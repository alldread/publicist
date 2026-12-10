# Research: trends, podcast topics and the weekly brief

Three systems that tell you what to make next, each with its own page you open in a
browser. None of them posts anything anywhere.

| Command | What it does | How often |
|---|---|---|
| `/radar <client>` | Short video trends the host could join, with takes ready to shoot | daily |
| `/podradar <client>` | Arguments other shows and communities are having, as talk cards | daily or a few times a week |
| `/research <client>` | Competitors, outliers, trends, news and the back catalog, written as the week's research brief | weekly, a day or two before `/social-week` |

## The trend radar (`/radar`)

Every day it looks for short video trends (a shared sound, a format, a join in trend) and
keeps a board of at most 15. A trend only counts when two or more different creators are
doing it in real data. Then it scores each candidate against your brand honestly: seven
hard gates (banned moves like dancing or pointing at floating text, formats that need
acting, formats whose joke needs a world your host is not from, and "name the one noun your
host brings"), and most candidates are meant to be turned away. Three is the normal score.
Each card that survives gets an example video to watch, the sound's name, how the format
works and two or three takes written in your voice, with copy buttons.

The page is `research/radar/radar.html` in the client's folder. Shoot cards marked rising
or peaking, never fading. Do not like one? `radar-state.mjs kill <id> --reason not-funny`
(or `off-brand`, `seen-it`, `too-hard`, `too-young`, `just-no`). It never comes back, and
three kills for the same reason turn into a rule for every later run.

**What it needs and costs.** Free on its own: a public TikTok trend page read through a
headless browser (Playwright, installed with the plugin) and web search. Better with:
vidIQ (an MCP connection; the radar spends about 35 to 40 credits a run and never goes
under a floor of 200) and an Apify token (`APIFY_TOKEN`, pay per use, usually well under
5 dollars a month). Without them the run says "degraded" and works on the free sources.

**The method** is in `modules/research/rules.md` (its trend radar part). Brand settings live under
`research.radar` in brand.yaml (see `projects/example/brand.yaml`): the query bank,
the host's native moves, the banned moves, the caps.

## The podcast topic radar (`/podradar`)

It finds what your audience is arguing about this week on other shows and in online
communities, and turns the best arguments into pick up and talk cards for your host.

You list the shows to watch in brand.yaml (`research.podradar.shows`). Each one needs a
YouTube channel, an Apple Podcasts id, or both; `podradar-sources.mjs resolve` finds the
ids for you. Add a few subreddits if you want the Reddit arm (read through Reddit's public
pages, no account).

Every run reads those shows for free. It flags episodes doing twice their own show's normal
views, reads the Apple charts, and spots words several shows suddenly started using. A
topic has to be a real conversation: two independent voices in the last two weeks, or one
breakout episode plus a live argument in its comments or on Reddit.

Each candidate then faces six gates: it must not repeat anything, must not be just news,
must fit your audience, must have two real sides, and must have a receipt from your host's
own episodes, calls, frameworks or newsletter. The last gate is the AI test: if a plain AI
answer already makes most of your host's points, there is no card. The script, not the
model, decides each card's status, the caps (10 cards in two lanes), aging, and what
retires once you record it.

Kill a card with a reason and the radar learns: too many "just news" kills ban names in
topic lines, and three kills from one show mute it for a month. The page is
`research/podradar/podradar.html`; `export-week` hands the best four to the weekly prep.

**What it needs and costs.** Free: Node and web access. Optional: `yt-dlp` (captions and
comments), vidIQ credits (capped per run), and `OPENAI_API_KEY` or `GROQ_API_KEY` only when
you ask it to transcribe a window that has no captions. The AI test runs Claude Code itself,
a few cents of model time a card. The method is in `modules/research/rules.md` (its podcast topic radar part).

## The research pass (`/research`)

The research half of the week, on its own: the competitors you list
(`sources.competitors`), videos at five times their own creator's normal views, trends in
your field and around it, the week's news taken five layers deep, your newsletter, your
podcast and call catalogs, and the standout videos actually watched. It writes
`WEEK/research-brief.md`. `/social-week` checks for a fresh brief first
(`research-brief.mjs status`) and builds on it instead of researching twice.

**Rules that never bend:** a number is measured or written as missing, never guessed;
competitors are read on their own profiles; the brief says what was watched and what was
only skimmed. With vidIQ connected the numbers are real (about 100 credits a pass); without
it, the pass reads profiles directly and says which outliers it could not measure. With a
video watching skill (such as `/watch`) the standouts are watched; without one, their
transcripts are read with `yt-dlp` and the brief says so.

The method is in `modules/research/rules.md` (its research part).

## Running them by themselves

Nothing installs a schedule for you. When you want a system to run unattended, point your
own scheduler (cron, launchd, Task Scheduler) at:

```
node modules/research/run-headless.mjs radar    --client <client>
node modules/research/run-headless.mjs podradar --client <client>
node modules/research/run-headless.mjs research --client <client>
```

Each skips when it ran recently, never overlaps itself, names the Claude model every time
(`PUBLICIST_MODEL`, default opus), gives the run only the tools it needs (that list is
also the spending fence), stops a run that hangs, and on failure marks the board failed and
notifies you. Add `--dry-run` to see exactly what it would run.

## What to check by eye

- Open each page on your phone. Every card should have a working example link, and every
  take should sound like your host, not like a brand account.
- On the trend radar, most runs should turn more away than they add. A board full of 4s and
  5s means the scoring has gone soft: kill a few with reasons.
- On the podcast radar, read the receipt on each card. If you do not recognize the episode
  or call it names, kill the card.
- In the brief, look for "not measured". That is honest. A number you cannot trace is not.
