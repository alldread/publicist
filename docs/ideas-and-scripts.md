# Long form ideas and scripts

Two steps that turn the host's own stories into long videos: `/ideas` fills a bank of video
ideas every week, and `/scripts` turns the ideas someone picks into teleprompter scripts.
Nothing is published, uploaded or shared unless you switch it on.

## Ideas (`/ideas <client>`)

Once a week it writes up to four video ideas for the host, one of each type: the question
the viewer did not know to ask, the judgment call, what only shows up from the inside, and
the mistake that looks like a good idea (the types are brand settings). Every idea has to
teach something a plain AI chat answer cannot, and is built on at least two stories the host
really told on a recorded call or podcast episode. Each quote is checked against the
transcript.

**The AI test.** For each candidate, a plain model is asked the viewer's question twice, and
two strict graders mark whether its answer already covers the idea's points. If it does,
the idea is dropped: nobody needs a video that repeats what any AI answer says.

**What it needs.** A tagged catalog of podcast episodes or recorded calls (build one with
`scripts/catalog-episodes.mjs` or `scripts/catalog-coaching.mjs`, as `/social-week` does)
and Claude Code. No paid keys. The AI test costs a few cents of model time per candidate,
roughly a dollar or two for a full week.

**What you get.** `research/ideas/ideas.html` in the client's folder: one page in the
brand's colors that works on a phone. This week's ideas sit on top, older ideas that are
still good sit below, and each idea leaves after eight weeks. Each card shows the promise,
a real quote, what a plain AI already says and what it misses, the skeleton, questions to
ask instead, and copy buttons.

**Turning one down:** `node modules/ideas/ideas-state.mjs kill <id> --reason not-fun --client <client>`
(or `off-brand`, `done-it`, `too-basic`, `too-hard`, `just-no`). It never comes back, and
three kills for the same reason raise the bar for every later week.

The method is in `modules/ideas/rules/youtube-lane.md`; the settings are under `ideas:` in
`modules/ideas/brand.fields.yaml`.

## Scripts (`/scripts <client>`)

The scripts writer turns ideas someone has chosen into full long form scripts. The whole
word for word read sits on top, so the host can read straight down the teleprompter; the
same sections come again underneath as talking points, for days they would rather riff.
Nothing is written until a person picks an idea.

**What it needs.** Claude Code, which drafts and reviews each script (plan on one long draft
and one review per script). A voice file in the brand folder, plus, if you like, a self
introduction said word for word, close pointers (one per script, rotated), link lines and a
frameworks file (see `modules/scripts-writer/brand.fields.yaml`). If the host has a trained
writing model, set `scripts.revoice_command` and every draft goes through it; without it the
step is skipped and the report says so.

**Google Docs are optional and off by default.** Turn on `scripts.docs.enabled`, install
and sign in to the free `gws` tool, and pass `--upload`. Docs stay private unless you set
`scripts.docs.share` to `reader` or `writer`. Without that, scripts stay as files on your
computer, under `scripts/<date>/` in the client's folder.

**How to run it.**

- A whole week: `/scripts <client>`.
- One idea: `node modules/scripts-writer/script-on-demand.mjs request <ideaId> --client <client>`,
  then `node modules/scripts-writer/script-on-demand.mjs run --client <client>`.
- Rehearse first: `script-on-demand.mjs write <ideaId> --dry-run --client <client>` prints
  every step and changes nothing.
- Before anyone records: `scripts-upload.mjs length --date <date> --client <client>` (spoken
  words and minutes per script) and `scripts-upload.mjs overlap --date <date> --client <client>`
  (no paragraph, story or number run shared between two scripts).
- The shelf page: `scripts-archive.mjs build --client <client>`, then open `scripts/index.html`.

**What it guarantees.** Every number, name and story must be in the idea's brief or the
host's own words; the reviewer throws away anything else. It makes at most three small
fixes, each a cut or a swap for the host's own words. It redrafts once, then marks the idea
failed with a plain reason.

The method is in `modules/scripts-writer/rules/script-qc.md` (the five review passes, the
length and pace pass, the voice pass) and `rules/script-format.md`.

## What to check by eye

- Does each quote sound like the host, and is the story really theirs?
- Would the host enjoy shooting it?
- No names from private calls, anywhere.
- Read each script's hook aloud: does it answer the question in the first lines, in their voice?
- Is the self introduction word for word and said once? Do you recognize every number and
  story? Does each close have one pointer, different across the batch?

## Running them by themselves

`node modules/research/run-headless.mjs ideas --client <client>` (weekly; it skips when the
last success was under six days ago) and, for the request queue,
`node modules/scripts-writer/script-on-demand.mjs run --client <client>`. Point your own
scheduler at them; nothing installs one for you.
