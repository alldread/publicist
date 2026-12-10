# Trend radar: the method

The radar is a daily sweep for short video trends (shared sounds, formats, interactive
trends) that the brand's host could join without looking like they borrowed a costume. Each
card on the board carries the trend, an example to watch, the sound's name, how the format
works and two or three takes written for this brand, ready to shoot.

`commands/radar.md` runs it. `radar-state.mjs` owns the files, the aging and the gates.
`radar-gates.mjs` holds the gates as code. This file is the judgment.

Examples below use the invented brand in `projects/example/` (Alex Sample, who runs Example
Garden Co and helps independent garden centers).

## 1. Real platform data first

Every card stands on real numbers from a real source, never a guess. In order of cost:

1. **The free teaser.** `radar-sources.mjs teaser`: the public TikTok trend page's top few
   hashtags and trending video creators. Logged out it shows about three rows. Three is
   normal, not a fault. When fewer than three are usable (news and memorial tags do not
   count), mark `"teaser": "thin"` in the run notes and fall through to the seed hashtags.
2. **Seed hashtags** (`research.radar.seed_hashtags`), two or three a run, oldest used first.
   Mine the meme layer, not the niche layer: a seed tag's only job is to return videos that
   share a sound. Fit is decided later, by the gates.
3. **The free sound harvest.** Two or more of the day's videos from different creators on
   the same sound IS a trending sound, found for nothing, with the example already in hand.
   `radar-sources.mjs render <tag or music page>` then `radar-sources.mjs groups <file>`.
4. **Paid mining, only when a key is set.** `radar-sources.mjs apify hashtag <tag>` groups a
   tag's top videos by sound (a few cents a call); `apify sound <music url>` confirms one
   sound. Caps per run: `research.radar.apify.max_hashtags` (default 4) and `max_sounds`
   (default 5). An `error` in the output means: carry on with the free path and stamp the
   run `degraded`.
5. **Outlier probes through vidIQ, when connected.** Take the next entries from the brand's
   query bank (`research.radar.query_bank`) in rotation. Each probe carries its
   `embeddingType` and the matching audience rescore (`research.radar.audience_rescore`):
   the `format` probes use the deliberately broad string, the `concept` probes use the
   brand's audience. Three settings matter more than the size of the bank:
   `excludeCreatorHandles` (the creators already carded, so a probe cannot return them),
   `datePostedAfter` 14 days ago, and `viewsMin` 250,000 on format probes. Keep a credit
   floor (`research.radar.vidiq.floor`, default 200) so the weekly run never starves, and a
   per run cap (`vidiq.per_run`, default 40 credits). No vidIQ: use WebSearch for the week's
   roundups and the creators' own profiles, and say in the run notes which numbers are missing.
6. **Understand the joke.** Watch the top example before writing a word about it (a video
   watching skill if installed, otherwise `yt-dlp` for the transcript and a few frames).
7. **Weekly audio roundups** from social media tool blogs (WebSearch) can open the audio
   lane: a sound a roundup names, plus one real example you found, plus the gates.

Save each raw output to the run folder (`<radar folder>/runs/YYYY-MM-DD/`).

## 2. What counts as a trend

A candidate becomes a card only when the same sound or format appears across **two or more
different creators** in real data, or it is on a chart with at least one found example, or
a roundup names it and you found a real example. A single creator's viral video is not a
trend.

Check the dedup index (`preflight`) first: known means a **reconfirmation** (more examples,
fresh numbers), archived means a **resurgence**, killed means **nothing, ever**.

A candidate that clears this filter goes to scoring as a six word mechanic plus its
examples, and nothing else. Do not name it, explain the joke or write takes yet. A drafted
candidate is a candidate nobody kills.

**Lanes.** `momentum` is only for a card with something that expires: a named shared sound
(two or more creators), or a dated hook (an event, a release, a season, a meme wave). Every
other format is `durable` and competes for the few durable slots, however new it is. When
unsure, durable. At least three momentum slots are kept for sound led cards
(`lanes.audioSlotsOpen` in preflight); while they are open, spend effort on the sound arm
before another text format.

**Momentum numbers** go on every card you touch: `obs` (real numbers only, such as
`hashtagViews`, `creators`, `topVideoViews`, `roundups`), `heat` 1 to 5 relative to today's
board, and a one line `note`. The script works out the direction from the series.

## 3. Score fit before anything is written

A fit score that never says no is worthless. These rules exist to make rejection a real
outcome.

**3.1 Name the mechanic** in six words or fewer: what the native videos actually do (the
camera, the cut, the text, the sound, the rule for joining in). "Items dropped into fixed
slots." "Sound plays, text carries the joke."

**3.2 Hard gates.** A hit is no card, logged and gone, never a point off:

- **G1 Banned mechanic.** The mechanic is on the brand's banned list
  (`research.radar.banned_mechanics`, default: dancing, pointing at floating text, lip sync
  played sincere, forced slang, explaining the joke, wealth flex played straight, punching
  down).
- **G2 Performance dependence.** It needs acting: two characters, big reactions, timing to
  a beat, a costume, a voice. If the joke dies when a non actor plays it flat in one take,
  it dies here.
- **G3 and G4, the caps** (3.3).
- **G5 Ownership and earnings reveals.** The native payoff is showing what you own, earn or
  are worth.
- **G6 Native punch down.** The format's native target is someone lower on the ladder (the
  employee, the customer who cannot pay, the broke person), judged on the native videos, not
  on your intended rewrite.
- **G7 The noun test.** Picture the format with a generic person of the host's age and look
  in the host's place. Name the ONE thing the host brings that they do not. It must be a
  noun visible or audible in the first three seconds (a real number, a document only they
  would have, a named tool, a hobby with stakes). An adjective ("authority", "presence") or
  a promise ("the takes will be funnier") fails: the generic person has adjectives too.
  Then name three different real specifics from the host's world that fill the format's
  slot today. One is a single video, not a format.

**3.3 The caps.** Both ask: does the joke need the viewer to recognize the world it comes
from? If yes, the host doing it reads as a costume and fit is capped at 2 (no card). The
brand lists its caps in `research.radar.caps`, each with the creator worlds that signal it
and the punchline tells. The defaults are `niche` (formats native to a business niche close
to the host's own, where the joke depends on that niche's insider gripes) and `lifestyle`
(teen, beauty or lifestyle native formats whose joke depends on that context). A cap lifts
only when the mechanic survives stripping the world it came from. "Nobody in that world
is doing it" is never evidence of fit.

**3.4 The scale is a rank, not a rating.**

- 5: the format IS one of the host's native moves (`research.radar.native_moves`).
- 4: mainstream, mechanic first, and the host's world supplies the specifics with no setup line.
- 3: a genuinely viral mainstream format that works because the takes are good. **3 is the
  expected score.** A board of mostly 3s is healthy.
- 2: capped, or it needs a setup line. Not cardable.

Board quotas: at most two 5s and five 4s on the board, at most three new cards and one card
above 3 per run. To give a new card a 5 when the 5s are taken, demote one in `confirmed[]`.

**3.5 Write the case against before the score.** `fit` has four fields in this order:
`mechanic`, `against` (the strongest reason to drop it, a full sentence), `score`, `why`.
Banned in `why`: the absence of a problem ("no lifestyle cap applies"), who asked for it,
the takes (they do not exist yet), and adjectives standing in for specifics. `why` may cite
only the mechanic, the examples found this run, the native move it maps to, and the nouns
from the noun test.

**3.6 The rejection log is required.** Every run that adds a card logs at least three
rejected candidates in `notes.rejected[]` as `{ candidate, source, verdict, note }`, where
`verdict` is a gate (`G1` to `G7`), a cap (`cap:<id>`), `fit:2` or `evidence` (it was not
really trending). A run that cards nothing and logs six honest rejections is a good run.

**3.7 Re-audit one old card per run:** the card with the oldest audit goes through 3.1 to
3.4 again, and either gets a fresh `fit` (with `auditedAt`) through `confirmed[]` or is
retired: `radar-state.mjs retire <id> --why "re-audit: G2"`.

`radar-state.mjs check <run.json>` applies 3.4 to 3.6 mechanically before you commit.

## 4. The durable lane

A few slots (`limits.durable_cap`, default 5) are for evergreen formats (rankings, this or
that, math reveals, list formats). They cannot be pushed off by a spiking sound, they age on
a slower clock, and confirming one means fresh examples from new creators, not view
growth. After 45 days on the board a durable card rests for 14 days, then may come back
fresh. Whenever durable slots are open, point a couple of probes at evergreen categories.

## 5. Kills are the strongest signal

The owner can kill a card with a reason: `radar-state.mjs kill <id> --reason <r>`. A kill
is permanent (blocked by id and by name). Three kills of one reason turn into a rule the
next run applies before it writes anything:

| reason | what the next run does |
|---|---|
| `off-brand`, `too-young` | treat formats native to the killed card's creators as capped |
| `not-funny` | three on one card type: stop carding that type |
| `seen-it` | do not card a format in the same family for 30 days |
| `too-hard` | reject anything that needs real editing |
| `just-no` | that card only, no lesson drawn |

## 6. The example video

Every example carries a real numeric `views`. The first embed is the most viewed example;
after that it rotates every few days through the newest proven examples, so the board never
shows the same videos for weeks. Never store thumbnail links (they expire).

## 7. The takes

Two or three per card: `title`, `hook` (the first one or two seconds), `beats` (three to six
steps a phone can shoot), `onScreenText`, `caption` (one flat line, no explaining, no
engagement bait), and the card's `difficulty`: `phone`, `phone+text` or `edit`.

Check each take:

- **The intern test:** would an intern posting from a brand account write this line?
  Forced slang, explaining the joke: rewrite or kill. If every take for a card fails, the
  format should not have passed scoring; retire it.
- **The voice test:** read the brand's voice file. Deadpan beats performance; the joke lands
  on the host, never on staff or customers.
- **House rules** from brand.yaml (`voice.no_dashes`, `voice.never_words`,
  `voice.banned_phrases`); the gates check them in code too.

## 8. Commit

Write the run file, `radar-state.mjs check` until it passes, then `commit`. The board is a
page at `<radar folder>/radar.html`. Shoot cards marked rising or peaking, never fading.
