# Social Machine

A plugin for Claude Code that runs one client's whole week of social content in a single
pass. You type one command. Claude does the research, shows you the ideas in your browser,
makes the clips and the designed posts, writes the captions, shows you the finished
creatives in your browser, and schedules only the ones you approved to Buffer.

It is built for someone who does this work for several clients. Each client is one folder
with one settings file. The method is the same for all of them.

## What it does

1. **Research.** It looks at what your client's real competitors posted this week and what
   worked for them, at trends in the client's field and outside it, and at this week's
   news. It reads the client's newsletter. It searches the client's whole backlog of
   podcast episodes and recorded calls for moments that fit this week.
2. **Gate 1, in your browser.** A page opens with the research and a slate of 12 to 16
   directions. You approve the ones worth making and submit.
3. **Clips.** For each approved direction it cuts short vertical clips of your client
   talking: every um and dead pause removed, the strongest line first, a hook on screen
   from the first frame, word by word captions, clean sound. Clips render on your own
   computer.
4. **Designed posts.** Single images, carousels and animated text reels in the client's
   colors and fonts.
5. **Captions.** Written by Claude from the client's voice notes, in a mix of short,
   medium and one paragraph captions.
6. **Gate 2, in your browser.** A page opens with every finished creative. You approve,
   reject, or send one back with a note. You can fix a caption right on the card.
7. **Scheduling.** Only what you approved goes to Buffer, one post a day in the order you
   chose for that client, booked around anything already scheduled so no day is ever
   double booked. Finished files are archived to Google Drive and everything is
   written down in the client's ledger so nothing is ever posted twice.

Three things are built in and switched off until you turn them on for a client (see
"Extras you can turn on"): trial reels, the week that starts by itself, and starting
clips from posts that are already winning.

Nothing reaches Buffer without your choices at Gate 2. Saying "approved" in the chat is
not enough: the page stamps your choices when you press Submit, and the scheduling tool
refuses anything without that stamp. If you did not submit the page, Claude asks you
which ones.

## What you need before you start

- **Claude Code**, signed in.
- **A Mac** (it should also run on Linux; it has only been run on a Mac).
- **Node.js** version 20 or newer.
- **ffmpeg**, the free video tool. On a Mac: install Homebrew, then `brew install ffmpeg`.
- **Python** 3.11 or newer. It is used by the tool that finds the ums and the tool that
  finds a face to frame the shot.
- About **3 GB of free disk space**.

You do not need to know how any of these work. If one is missing, ask Claude Code to
install it for you.

## Install

In Claude Code, type these two lines, one at a time:

```
/plugin marketplace add alldread/social-machine
/plugin install social-machine@social-machine
```

Replace `OWNER` with the GitHub account this repository lives under. If the repository is
private, you need to be given access to it first, and your computer needs to be signed in
to GitHub.

Then type:

```
/social-setup
```

If Claude Code lists the commands with the plugin's name in front
(`/social-machine:social-setup` and `/social-machine:social-machine`), those are the same
two commands.

The first time, Claude sets up the tools the plugin needs. This downloads about 1 GB once
and takes a few minutes. Then it interviews you about your first client and writes their
folder.

## Keys you need

A key is a password that lets the plugin use a service on your behalf. All keys go in ONE
file on your computer:

```
~/.config/social-machine/.env
```

Setup creates that file for you with every name already in it and the values empty. You
paste each value after its `=` sign. **Never put a key in a client's folder, in a chat, or
anywhere in this repository.**

| Name in the file | What it is for | Where to get it |
|---|---|---|
| `BUFFER_API_KEY` | Scheduling posts | In Buffer, open your account settings and find the API section. Create a key. |
| `BUFFER_ORG_ID` | Reading what is already queued | Ask Claude: "look up my Buffer organization id". Optional. |
| `OPENAI_API_KEY` | Timing each spoken word for captions | platform.openai.com, under API keys. This costs a few cents per clip. |
| `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` | A place to hold each video or image until Buffer has posted it | Create a free project on the Supabase website. In the project's settings, under API, copy the project URL and the service role key. |
| `SUPABASE_BUCKET` | The name of the storage bucket | In your Supabase project, open Storage and create a PUBLIC bucket named `social-machine`. |
| `RIVERSIDE_API_KEY` | Podcast recordings | In Riverside, under your account settings. Riverside offers this on its business plans. Only needed if a client records on Riverside. |
| `VIMEO_ACCESS_TOKEN` | Recorded calls | developer.vimeo.com: create an app, then a personal access token that can read private videos and video files. Only needed if a client keeps calls on Vimeo. |
| `GROQ_API_KEY` | A backup for word timing | console.groq.com. Optional. |

Then there is a small set of ids **per client**. Setup tells you their exact names. They
go in the same file:

| Per client | What it is | Where to find it |
|---|---|---|
| Buffer channel ids (one per social account) | Which Buffer channel is this client's Instagram, Facebook, YouTube | Ask Claude: "look up the Buffer channel ids for this client". It lists them and tells you which line each goes on. |
| Riverside studio id | Which studio holds this client's podcast | In Riverside, open the studio. The id is in the web address. |
| Vimeo folder id | Which folder holds this client's calls | In Vimeo, open the folder. The id is the number in the web address. |
| Drive folder id | Where finished files are archived | In Google Drive, open the folder. The id is the last part of the web address. |

**Google Drive archive (optional).** Archiving uses Google's command line tool for
Workspace, called `gws`. If it is not installed and signed in, the plugin simply keeps the
finished files on your computer and tells you where.

To see what is set and what is missing at any time, ask Claude: "run the content week
doctor". It lists every key by name and says set or not set. It never shows a value.

## Add a client

Type `/social-setup`. Claude asks about the client in a few rounds (who they are,
their audience, how they talk, their colors and fonts, where their podcast and calls live,
their competitors, which channels, what time to post) and then writes a folder for them:

```
~/SocialMachine/projects/<client>/
  brand.yaml    everything about the client: names, handles, colors, sources, channels, calendar
  voice.md        how this person talks, with real sentences of theirs
  ledger.md       everything already watched, covered, clipped and posted
  research/       the running research memory
  catalogs/       the searchable index of their podcast episodes and calls
  weeks/          one folder per run
```

These are plain text files. You can open and edit them yourself. The sample client in
`projects/example/` in this repository shows every field filled in for an invented
business.

The single most useful thing you can do for quality is to fill `voice.md` with real
sentences the client actually said. Captions are only as good as that file.

## Run a week

```
/social-machine <client>
```

For example `/social-machine harbor-dental`. Then:

1. Wait while it researches. This is the long part.
2. A page opens in your browser: **Gate 1**. Read the research, approve the directions
   you like, press Submit.
3. Wait while it makes the clips and the posts.
4. A second page opens: **Gate 2**. Watch each clip, look at each post, fix captions on
   the card, then Approve, Fix or Reject each one and press Submit.
5. Claude builds the calendar, schedules the approved posts and tells you what will
   publish by itself, what is waiting for you, and what is in drafts.

Two variations:

- `/social-machine <client> test` does everything except touch Buffer, Drive or the ledger.
  Use it for your first run with a new client.
- `/social-machine <client> straight` skips Gate 1. Claude picks the directions itself and
  you only see Gate 2. Gate 2 can never be skipped.

**Silent reels and carousels wait for you.** They go to Buffer as reminders, because the
music has to be added by hand on Instagram. Clips and single images publish by themselves
at their time. You can change this per client in `brand.yaml`, including making
everything wait as a draft.

## Extras you can turn on

All three are off for a new client. Ask Claude to turn one on ("turn on trial reels for
harbor-dental") or change the client's `brand.yaml` yourself.

**Trial reels** (`trials.enabled: true`). Instagram can show a reel to people who do not
follow the account before followers see it. With this on, every scheduled clip goes out
up to three more times that way: the day before its main post, zoomed in a little a week
later, and with a different hook a week after that. One thing changes each time, so you
learn what the change did. Followers never see the trials, and they do not take a day on
your calendar. It roughly triples the reels Buffer publishes on Instagram for that
client, so start with one client.

**The week that starts by itself** (`auto.enabled: true`, then ask Claude to "install auto
start for harbor-dental"). A small job on your computer checks the client's Buffer
calendar. Four days before the last scheduled post it runs the whole week with nobody at
the keyboard, skips Gate 1, and notifies you when Gate 2 is ready. You approve on the
page; only then is anything scheduled, starting the day after the last post already
there. Posts you send back with Fix are listed for you to fix in a normal session.
Things to know:
- Your computer has to be on and awake for it to run.
- By default the notification appears on that computer and the review opens at
  `http://localhost:7850/` on it. To be told on your phone, set `SOCIAL_MACHINE_NOTIFY_CMD`
  in the env file to a command of your own. To review from your phone, set up your own
  private address for that port and put it in `auto.review_url`. Never put the review
  page on the open internet: it has no sign in.
- It uses your Claude plan like any other run. Run one normal week by hand for a client
  before you turn this on, so you know the result is what you want unattended.
- To stop it: "remove auto start for harbor-dental".

**Starting from what is already winning.** This one is always on, because it only changes
research: each week Claude looks for short videos in your client's field that got five
times their creator's usual views, works out what made each one travel, and matches it
to something your client has actually said on camera. It borrows the shape, never the
words. It needs real view counts, so it does more when a research tool for Instagram or
TikTok is connected to Claude Code, and says so in the brief when it could not get them.
The method is in `rules/outlier-remix.md`.

## How updates arrive

When the plugin is improved, the change is published to the same GitHub repository. To
get it, type:

```
/plugin marketplace update social-machine
```

and then update the plugin from the `/plugin` screen (or turn on automatic updates there).
Your clients' folders, your keys and your cache live outside the plugin, so an update
never touches them. After an update the next run reinstalls the plugin's small helper
packages by itself, which takes under a minute.

## What is in the box

| Folder | What it holds |
|---|---|
| `commands/` | The two commands: `/social-machine` and `/social-setup`. |
| `rules/` | The method, in plain language: how clips are cut, how captions are written, how designed posts are made, how the week is framed, how clips start from posts that are already winning, how posts go out. Read these to understand why it does what it does. Change them to change the method for every client. |
| `scripts/` | The tools the commands call. Each one explains itself with `--help`. |
| `templates/` | The starting page for designed posts. |
| `projects/example/` | A fully filled in sample client (invented). |

## What is not included

This is the weekly run by itself. These pieces of the system it came from are not part of
it:

- **The trained writing model and the cloned voice.** Captions here are written by Claude
  from `voice.md`.
- **Rendering on a separate studio computer.** Everything here renders on the computer you
  run it on.
- **Pictures placed beside the speaker inside a clip** (article screenshots, logos, proof
  cards) and the renderer that draws them. Clips here carry the hook and captions only.
- **The two host podcast layout** that switches between speakers by who is talking. Use
  the composed track of a recording, which already shows both.
- **The clip loop**: the job that reads how long viewers watched each clip and cuts a new
  version of the weak spot.
- **Reading trial reel results.** Trial reels are booked for you; how each one did is read
  in Instagram, by hand.
- **The results job**: the nightly check of reach, comments and keyword replies per post,
  and the tracked links behind it. Add what worked to the ledger by hand, under "What
  worked"; the next run reads it.
- **The live status page** the client could open to watch the week come together.
- **The checker for how AI answer engines mention the client.**
- **The articles engine**, the **trend radar**, the **podcast topic radar** and the
  **video idea job**.
- **Third party clip services.**
- **Phone alerts** before a reminder post is due. (Auto start can notify a phone if you
  give it a command of your own, see "Extras you can turn on".)

## If something goes wrong

Ask Claude: "run the content week doctor for <client>". It checks the tools, the keys (by
name) and the client's file, and says what to fix in one line each.

Common ones:

- **"missing key"**: the name it prints needs a value in `~/.config/social-machine/.env`.
- **The gate page does not open**: go to `http://localhost:7842/` in your browser.
- **A clip still has an um in it**: the render now stops when it finds one, so this should
  be rare. If one slips through, send it back with Fix at Gate 2 and say where.
- **"selections.json was not submitted from the review page"**: press Submit on the Gate 2
  page. Scheduling only trusts choices that came from the page.
- **Auto start is stuck**: ask Claude "what is the auto start status for <client>".
- **Posts did not publish**: Buffer fetches each video when it posts, so the hosted file
  must still exist. Keep `SUPABASE_TTL_DAYS` longer than your longest posting window.
