---
description: Set up a new brand for Publicist. A short interview in rounds, then it writes the brand folder (brand.yaml and voice.md), checks it, and lists the keys to add.
argument-hint: "[brand slug]"
---

# /social-setup

Make the folder for one new brand so every Publicist command can run for it.
Arguments: `$ARGUMENTS` (an optional slug).

`PLUGIN` = `${CLAUDE_PLUGIN_ROOT}` (if empty, the folder holding `scripts/doctor.mjs` under `~/.claude/plugins/`).

## Rules

- **Never ask for, accept or write a key, token or id.** brand.yaml holds only variable NAMES. If one is
  pasted in chat, do not repeat or save it; tell the user to put it in `~/.config/publicist/.env` themselves.
- **Never invent facts.** Unknown means the field is left out or marked `TODO`, and listed at the end.
- Plain words. Run every command yourself; never ask the user to.
- A few questions per round. Accept "skip" and "not now".
- **Play everything back** as a short list and get a yes before writing anything.

## Step 1: Check the machine

Run `node "$PLUGIN/scripts/doctor.mjs"`. If packages are missing, say the first install downloads about 1 GB
and takes a few minutes, then run it with `--install`. Read `$PLUGIN/projects/example/brand.yaml` and
`voice.md`: that is the shape you fill.

## Step 2: The interview

**Round 1, who and audience.** The person on camera and the business behind them; a slug (lowercase,
dashes); website; handles (Instagram, Facebook, YouTube, TikTok, LinkedIn, X, Threads); the watermark;
one line on who they help. Who the audience is, what they want, what the content must never do in front
of them.

**Round 2, voice.** Real material only: transcripts, posts they wrote, lines they always say. Words they
never say, banned phrases, off limits topics. Dashes: none (default) or allowed; hyphens inside words
allowed (default) or not. Offer, for later, a writing model trained on their own words (needs a GPU box; module `voice_model`).

**Round 3, look.** Ask only: their own look now, a starter look, or later. Now: run `/look <slug>` (its
interview, samples and revisions) right after this folder is written. A starter: run `/look <slug> use starter
<name>`. Later: write `brand.look: starter:house` and tell them `/look <slug>` changes it any time.

**Round 4, sources.** A podcast (name, host, Riverside or not, where it is published). Recorded calls or
workshops (name, Vimeo folder or not, members on camera means private: no member names ever). Footage
folders for the media library (any drive). A newsletter (name, archive address).

**Round 5, channels.** For each platform they post to: a Buffer channel. YouTube long videos straight
from here (needs a Google Cloud OAuth client). Instagram API for direct reels and real numbers (needs a
business account linked to a Facebook page).

**Round 6, modules.** Read the list and ask which to switch on. Default on: research, ideas, scripts,
clips, designed_posts, text_posts.

| Module | What it does | Needs | Rough cost |
|---|---|---|---|
| research | trend radar, podcast radar, weekly research | vidIQ (optional), Apify (optional) | credits; Apify cents a call |
| ideas, scripts | weekly long video ideas and teleprompter scripts | Claude Code | your Claude plan |
| clips | short vertical clips with captions | OpenAI key; Gemini key for callouts | under a cent a minute of audio |
| designed_posts | stills, carousels, word reels | nothing | free |
| text_posts | LinkedIn, X and Threads posts | Buffer | Buffer plan |
| long_form | edits a long talk, shorts from it | a transcriber; GPU box helps | free locally, else under a cent a minute |
| thumbnails | six per video from a real frame | GPU box for painted backgrounds | free on your own box |
| library | catalogs and tags footage folders | a transcriber | free locally, else under a cent a minute |
| voice_model | writing model in their voice, plus a checker | GPU box; ElevenLabs for speech | ElevenLabs plan |
| search | site articles, YouTube descriptions, rank numbers | the site's content folder; OpenSEO optional | OpenSEO credits |
| aeo | how AI assistants answer the buyer's questions | at least one of OpenAI, Gemini, Perplexity keys | about a dollar a week for 30 questions |
| funnel | comment keyword to DM to email | ManyChat Pro, Beehiiv | about 15 and 40 dollars a month |
| youtube | long videos and the launch hour swap | Google OAuth client | free |
| podcast, podcast_autopilot | release day, show notes, YouTube copy | Captivate, or upload by hand | Captivate plan |
| trials, formats, clip_loop | trial reels, format tests, TikTok retention loop | Buffer; Instagram API for numbers | free beyond the accounts |
| auto, intake, watch, reminders | starts the week, picks up recordings, daily check, alerts | an alert route (Pushover, ntfy or your own) | free |

Never install a timed job during setup. When they ask later, run
`node "$PLUGIN/modules/loops/schedule-jobs.mjs" install --client <slug>` for them.

**Round 7, GPU box (optional).** A Windows or Linux computer with a graphics card reachable by ssh, with
ComfyUI if they have it. No box is fine: work runs here or falls back.

**Round 8, research seeds.** Three to six competitors (name, YouTube, Instagram, website); trade outlets
worth reading weekly; search seed phrases; content pillars and personal interests; the reach to core mix
(default 3 to 1).

**Round 9, site (only if search or aeo is on).** The site's address and the folder its Markdown posts live
in; the contact page every article links to. For AEO: five to ten questions buyers ask AI, each with a
category.

**Round 10, lead magnets and funnel (only if funnel is on).** Each free thing: label, one keyword, page,
which posts it fits, two ways to say the line. The ManyChat flow prefix; whether DMs speak as the brand or
as the person; the Beehiiv automation each magnet starts.

**Round 11, posting.** Timezone, time, days to skip; the calendar order (default text, clip, clip); which
channels every clip goes to; what publishes by itself and what waits as a draft; the Facebook link.

## Step 3: Write the brand

1. `node "$PLUGIN/scripts/new-project.mjs" <slug> --name "<name>"`. It copies the sample to
   `~/PublicistHome/projects/<slug>/` and renames the variable names for this brand.
2. Rewrite `brand.yaml` from the interview. Set `modules:` to their answers. Delete the blocks of modules
   that are off and of sources they do not have. Keep every `_env` field a variable NAME. Keep all paths
   inside the brand folder.
3. Write `voice.md` in the sample's sections with their real sentences. None yet: say so in the file.

## Step 4: Check and hand over

1. `node "$PLUGIN/scripts/doctor.mjs" --client <slug>`. Fix anything it reports about the brand file.
2. `node "$PLUGIN/scripts/schedule.mjs" --client <slug> --clips 6 --text 3`; show the sample calendar.
3. Tell the user, in a short list:
   - where the folder is;
   - the variable NAMES to fill in `~/.config/publicist/.env` (new-project prints them; group them by the
     modules that are on, using the sections of `$PLUGIN/.env.example`). Only `OPENAI_API_KEY` is needed for
     a first test run; Buffer and Supabase before anything is scheduled. Offer to look up Buffer channel ids
     once the Buffer key is in: `node "$PLUGIN/scripts/buffer-cli.mjs" channels list --output json`. Never
     write an id yourself;
   - anything left `TODO`;
   - the first command: `/social-week <slug> test` (a full run that posts nothing).
