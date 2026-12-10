# <img src="assets/publicist-icon.svg" width="48" height="48" alt="Publicist icon: a megaphone with a teal approval seal"> Publicist

**Your whole social media team, inside Claude Code. Nothing posts until you say yes.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-d97757.svg)](https://code.claude.com/docs/en/plugins)
[![Tests](https://img.shields.io/badge/tests-594%20passing-brightgreen.svg)](tests)

Built by Ryan Frasier ([@alldread](https://github.com/alldread))

![Publicist demo: one command makes the week, you approve or reject each piece on the review page, and only the approved posts get scheduled](https://raw.githubusercontent.com/alldread/publicist/media/hero.gif)

Publicist is a Claude Code plugin that runs a person's social media from their own footage and their own words:
research, short and long form editing, thumbnails, designed posts, text posts, SEO, funnels and scheduling. You
approve every piece on a review page in your browser. Only what you approved goes out.

## Where it came from

I built it to run a real creator's content: 89 post slots a week across the big platforms.
Then I took the brand, the looks and the accounts out of it so anyone can run it for their own brand, or for a
client's. I run my own accounts on it now.

## What it does

**Research**
- Competitor and outlier research: what worked for real competitors this week, and short videos that beat their
  creator's usual views, matched to something the host actually said.
- A daily trend radar with hard gates, a podcast topic radar, and a weekly research brief.
- Long form video ideas tested against a plain AI, and full teleprompter scripts.

**Short form**
- Any talking video into a finished vertical clip: the um and dead pause cut, a hook from the first frame, word by
  word captions, callouts and proof cards beside the speaker, even loudness.
- Cutouts without a green screen, and parallax stage looks with the speaker over a set.

**Long form and thumbnails**
- A recording into a finished YouTube video with punch ins, graphics, chapters, title, description and vertical shorts.
- Six thumbnails per video from a real frame of the speaker, never a generated person, plus a launch hour title and
  thumbnail swap.

**Designed posts and text posts**
- Single images, carousels and text reels where the words land one at a time, checked at phone size and inside the
  Reels safe zone.
- LinkedIn, X and Threads posts, each checked against what that platform rewards.

**Voice**
- A writing model trained on the person's own words, with a fact lock that blocks any new number or name and a
  checker that reads every paragraph against their real words. With no trained model, Claude writes from `voice.md`
  under the same checks.
- Optional spoken voice through ElevenLabs for mock videos.

**Library**
- Every recording you already have, transcribed, checked for whose voice it is, and tagged with clip ready moments.

**Search**
- SEO articles for the brand's own site, written from its talks and podcast, plus YouTube description and show notes
  links.
- AEO checks: the brand's buyer questions asked of ChatGPT, Claude, Perplexity and Gemini, graded, and tracked over
  time.

**Funnels**
- ManyChat keyword DMs to tracked links to a Beehiiv newsletter, counted end to end, with visitor follow up.

**Growth loops**
- Instagram trial reels, format tests, and the TikTok retention loop that recuts a clip where viewers leave.

**Scheduling**
- A calendar built around what is already booked, posted through Buffer or your own tool, recorded so nothing goes
  out twice.

## The human gate

Every week has two review pages that open in your browser. Gate 1 is the directions. Gate 2 is every finished clip,
post and caption. You approve, reject, or send one back with a note.

When you press Submit, the page signs your choices with a key that lives only on your computer. The signature covers
what you approved, a fingerprint of the page, and a fingerprint of every approved file. Every poster, plug and hook
checks it before anything leaves, and refuses when:

- the page was never submitted,
- the choices were written or edited by hand, by a person or an AI,
- an approved file or caption changed after you approved it,
- the item was rejected or held for a fix.

Typing "approved" in the chat is not approval. Check any gate with
`node modules/publish/approval.mjs check <gate folder>`. The method is in [docs/publish.md](docs/publish.md).

## Your own look

Nothing is locked to the designs it was built with. `/look <brand>` interviews you, writes the brand's look folder
(type, corners, caption and hook styles, clip frames, stage sets, thumbnail templates), renders samples and revises
until you approve. Two starter looks ship (`house`, bold and high contrast, and `bright`, clean and minimal), plus
built in post looks, stage sets, clip frames and thumbnail styles you can mix. Colours and fonts live in one place,
`brand.yaml`. See [docs/looks.md](docs/looks.md).

## Plugs into what you already use

| Part | Built in | Or bring your own |
|---|---|---|
| Posting | Buffer | Any tool through a small plug file or shell command (Postiz, n8n, Make, Zapier, your own server) |
| Newsletter | Beehiiv | Kit or any tool with `subscribe` and `enroll` |
| Storage for media links | Supabase | A local folder with a public address, or your own uploader |
| Transcription | OpenAI or Groq Whisper | whisper.cpp on your machine, transcripts beside the files, or your own |
| Hooks | | `approved`, `scheduled`, `published` and `week_done` events to a URL (signed with your secret) or a command |
| Export | | `scripts/export-week.mjs` writes a manifest of every approved item, with files, captions per channel and its stamp id |
| Alerts | Pushover, ntfy, or a Mac notification | `PUBLICIST_NOTIFY_CMD` |

Every plug and hook runs only after the approval stamp check. The installing AI starts at [AGENTS.md](AGENTS.md);
the full contracts are in [docs/integrate.md](docs/integrate.md).

## Install

**As a Claude Code plugin.** In a terminal:

```bash
claude plugin marketplace add alldread/publicist
claude plugin install publicist@publicist
```

Or inside Claude Code: `/plugin marketplace add alldread/publicist`, then `/plugin install publicist@publicist`.

**Or let your own AI do it.** Paste this into Claude Code:

```
Install the Claude Code plugin at https://github.com/alldread/publicist, read its AGENTS.md, run its doctor, then help me set up my first brand with /social-setup.
```

**You need:** Claude Code signed in, Node.js 20 or newer, a full build of ffmpeg, Python 3.11 or newer, yt-dlp, and
about 3 GB of free disk. It is built and run on a Mac; Linux should work and is less tested. The first setup
downloads about 1 GB of packages (Remotion, Playwright's Chromium, the Python tools) and checks everything with
`scripts/doctor.mjs`.

To update: `/plugin marketplace update publicist`, then update the plugin from `/plugin`. Brand folders, keys and
caches live outside the plugin, so an update never touches them.

## Your first 10 minutes

1. Run `/social-setup`. It checks your machine, interviews you about one brand, and writes its folder in
   `~/PublicistHome/projects/<brand>/` (`brand.yaml`, `voice.md`, a ledger). Commands may also show as
   `/publicist:social-setup`.
2. Put an OpenAI key in `~/.config/publicist/.env` as `OPENAI_API_KEY`. Setup creates that file with every name
   empty. Keys never go in a brand folder, the repo or a chat.
3. Paste ten real sentences the person said into `voice.md`. Everything written in their voice is only as good as
   this file.
4. Run `/clip <brand> <a video of them talking>`. A finished vertical clip comes back in the session. Nothing is
   posted.
5. When you like it, run `/social-week <brand> test`: a full week with both review pages that schedules, sends and
   records nothing.

## Commands

| Command | What it does |
|---|---|
| `/social-setup` | Set up a brand from a short interview |
| `/look` | Give a brand its own look across every output |
| `/social-week` | The whole week: research, Gate 1, making, Gate 2, scheduling |
| `/fix` | Redo the items sent back at Gate 2, then review them again |
| `/research` | Competitors, outliers, trends, news and the back catalog, as one brief |
| `/radar` | Daily short video trends with takes ready to shoot |
| `/podradar` | What the audience is arguing about on other shows, as talk cards |
| `/ideas` | Four long form video ideas a week, each tested and scored |
| `/scripts` | Teleprompter scripts from picked ideas |
| `/clip` | One finished vertical clip from any video |
| `/long-video` | A finished YouTube video, its shorts, chapters and thumbnails |
| `/thumbs` | Six thumbnails from the speaker's real cutout |
| `/cliploop` | Check and queue the TikTok retention loop's new cuts |
| `/podcast` | Publish an episode to the podcast host and YouTube on release day |
| `/posts` | Designed posts, carousels, text reels, LinkedIn, X and Threads |
| `/voice` | Write or check in the person's voice; train and serve the writing model |
| `/library` | Build and search the tagged media library |
| `/articles` | SEO articles, episode articles, YouTube descriptions and show notes links |
| `/aeo` | Check whether AI apps name the brand, and turn gaps into content |
| `/funnel` | Run and count the comment to DM to email funnel |
| `/visitors` | Review the visitor types and their follow up emails |

Every module can be switched off in `brand.yaml`. An off module never runs, books or asks for a key. Each one has a
page in [docs/](docs).

## What it will not do

- No email campaigns, ads, Instagram stories or dubbed versions. Your own tools do those; connect them with a plug or
  a hook.
- No generated people. Thumbnails, clips and cutouts use real footage of the real person.
- Nothing posts, sends or publishes without the signed approval from the review page.
- The review page has no sign in. Keep it on your own machine or a private network, never the open internet.

## What it sends where

Each service is used only when its module is on and you added its key. Nothing reports back to me: no telemetry, no
analytics.

| Destination | What it receives | When |
|---|---|---|
| Anthropic, through Claude Code | What Claude reads in a session: brand files, transcripts, drafts, frames it inspects | Every command |
| OpenAI | Audio for word timing and transcripts; AEO questions; voice passages for training pairs; script text for mock video speech | Clips, library, long form, AEO, voice |
| Groq | Audio for transcription | When chosen or OpenAI is down |
| Google Gemini API | The clip video and transcript, for callouts and proof cards (the upload is deleted after); AEO questions | Clips with callouts, AEO |
| Perplexity | AEO questions | AEO |
| ElevenLabs | Script text to read aloud | Voice, mock videos |
| Buffer | Approved captions, times and media links | Scheduling |
| Supabase | Approved media files in a public bucket until posted (`SUPABASE_TTL_DAYS`); optional funnel and loop tables | Scheduling, funnel, loops |
| Meta Instagram Graph API | Approved trial reels; reads post numbers and comments | Trials, funnel |
| YouTube Data API, and YouTube Studio in your browser | Approved videos, titles, thumbnails, descriptions; reads | YouTube, podcast, search |
| TikTok Studio in your browser | Nothing; reads your own retention numbers | Clip loop, format tests |
| ManyChat | Tags, fields and approved messages | Funnel |
| Beehiiv | Approved subscriber emails, tags and automation enrollments | Funnel |
| Captivate | Approved episode audio and show notes | Podcast |
| Riverside, Vimeo | Nothing; downloads your recordings | Sources |
| Google Drive and Docs (`gws`) | Finished files to archive; scripts as Docs | Archive, scripts (off by default) |
| Apify, vidIQ | Search terms, hashtags and channel names | Research |
| OpenSEO, PostHog | Read queries for rank, AI visibility and visit numbers | Search, AEO, funnel |
| Pushover, ntfy, your notify command | Alert title, text and link | Alerts |
| Your hooks and plugs | The approved item or manifest you configured | Only after the stamp check |
| Your GPU box (optional) | Footage and frames for cutouts, renders and training, over your own ssh | Long form, thumbnails, voice |
| Public pages, no account | Requests to Reddit, YouTube, Apple Podcasts charts, TikTok Creative Center, Bing, DuckDuckGo, competitor and news sites | Research |
| Downloads | npm, PyPI, Google Fonts, Google storage (MediaPipe models), Hugging Face and PyTorch (speech models), GitHub (an RNNoise model) | Install and first use |

## What it costs to run

The minimum is **Claude Code on your plan plus an OpenAI key**. Word timing for clips costs a few cents a clip;
transcription is about $0.36 an hour of audio. Everything else is optional. Rough figures from each module's docs;
prices change, so check each provider.

| Add on | Rough cost |
|---|---|
| Groq for transcription | about $0.04 an hour of audio |
| whisper.cpp or a GPU box of your own | free beyond electricity |
| Buffer, Supabase | Buffer's plan for your channel count; Supabase's free tier usually covers it |
| AEO | about a dollar a week for 30 questions |
| Gemini for callouts | cents a clip; its free tier often covers a weekly AEO check |
| ElevenLabs | your plan, billed by character (a 10 minute script is about 9,000) |
| ManyChat Pro and Beehiiv | from about $15 and $40 a month |
| Captivate | from about $19 a month |
| Apify, vidIQ, OpenSEO | usually under $5 a month; vidIQ credits from your plan; OpenSEO well under a dollar a month |

**Remotion's license:** every video renders through [Remotion](https://www.remotion.dev). It is free for
individuals, nonprofits and companies of up to 3 people; larger companies that run for profit need a Remotion Company
License. SAM 3, used only on an optional GPU box, carries its own terms. Details in
[CREDITS.md](CREDITS.md).

## FAQ

**Does it post on its own?** Only items you approved on the review page, at the times on the calendar. Silent reels
and carousels go to Buffer as reminders, because the music is added by hand. `posting.matrix` can make any kind of
post a reminder, and text posts can go in as drafts.

**Do I need a GPU?** No. Everything runs on your computer. A GPU box (Windows or Linux, over ssh) adds SAM 3 cutouts,
painted backgrounds, faster renders and training the writing model.

**Can I run it for clients?** Yes. Each brand is one folder with one `brand.yaml`. The method is shared; the look,
voice, channels and keys are per brand.

**I use another scheduler.** Write a posting plug (about 15 lines, example in [AGENTS.md](AGENTS.md)) or take the
export manifest. Buffer is only the default.

**Will it make things up?** The writing checks lock every number and name to the source, and the article checks
reject invented stories and quotes. Anything the checker could not judge is reported as not checked, never as passed.

**How do I try it without risk?** `/social-week <brand> test` runs both gates and builds the calendar but schedules
nothing. Every posting script has `--dry-run`, which needs no keys and sends nothing.

## Work with me

I build systems like this for creators and businesses, and I am open to jobs, podcasts and sponsorships.
Write to me at [frasierstudio.com/hello](https://frasierstudio.com/hello). I read every message myself.

## Credits and license

Publicist stands on Remotion, Playwright, FFmpeg, MediaPipe, rembg, Whisper, SAM 3 and many more. Every library,
model, font and service is listed with its license in [CREDITS.md](CREDITS.md). Changes are in
[CHANGELOG.md](CHANGELOG.md).

MIT, copyright 2026 Ryan Frasier. See [LICENSE](LICENSE).
