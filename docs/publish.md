# Publishing

Publishing takes what you approved on the review page and puts it out: short clips and posts
through Buffer, long videos and comment replies on YouTube, reels straight to Instagram when you
want trial reels, podcast episodes to your podcast host and YouTube, and, if you like, a reel from a
spare iPhone with a trending song on it.

Every way of posting in this plugin follows one rule, and it is checked in code, not by trust:

> **Nothing goes out unless the review page approved that exact item.**

## The approval stamp

When you press Submit on the review page, the little review server writes `selections.json` and
signs it. The signature covers:

- what you approved, rejected and sent back for a fix, exactly as you submitted it,
- a fingerprint of the page's data (`data.json`),
- a fingerprint of every file of every item you approved,
- the time.

It is signed with a key that lives only on your computer
(`~/.config/social-machine/review-stamp.key`, made the first time you submit, readable only by you).

Every poster checks that signature before it sends anything. It refuses, in plain words, when:

- the gate was never submitted from the page ("it carries no stamp"),
- the file was typed or edited by hand, by a person or an AI ("written or changed by hand"),
- the page's data changed after you submitted it,
- the item was rejected, sent back for a fix, or simply not approved,
- the file it was asked to post is not one you approved, or was changed after you approved it.

Saying "approved" in a chat is not approval. There is one escape hatch, `--allow-chat-approval`,
for the rare case you really mean it. It prints a warning and writes every use to
`approvals-by-chat.jsonl` in the cache, so it can always be found later.

Every poster also has `--dry-run`: it shows exactly what would be sent, needs no keys, and checks
nothing against the stamp, so you can try anything safely.

Check a gate by hand any time:

```
node $PLUGIN/modules/publish/approval.mjs check <gate folder> [<item id>]
```

## What can be on the review page

Besides the usual clips, reels, carousels and images, the page shows four more kinds, each with
its own poster:

| Kind | What it is | Posted by |
|---|---|---|
| `long-video` | a long YouTube video with its title, description and thumbnail | `youtube.mjs schedule` |
| `episode` | a podcast episode (the audio plays on the page) | `/podcast` |
| `recut` | a new cut of a clip, made by the clip loop | the clip loop |
| `reply` | a reply to a comment, shown under the comment it answers | `replies.mjs` |

The weekly push (`week-push.mjs`) leaves these to their own posters and says so.

## Buffer (the usual way)

Short clips, reels and posts go through Buffer, as set up in the core (`docs/`). Nothing about that
changes except that `buffer-push.mjs` now needs `--gate` and `--id` for a real send and checks the
stamp and the file. `week-push.mjs` passes them for you.

**Reminders.** Some posts have to be finished by hand (a Buffer reminder post). With
`publish.reminders.enabled: true`, you get a phone note ten minutes before each one is due, with the
caption and the first comment, once.

## YouTube

`modules/publish/youtube.mjs` talks to the YouTube Data API directly. It uploads, schedules,
swaps a launch title and thumbnail, sets thumbnails, reads comments and posts replies.

**Setup, once:**

1. In Google Cloud, make a project, turn on the YouTube Data API v3, and make an OAuth client of
   type "Desktop app". Download its file and put the path in `YOUTUBE_CLIENT_SECRET_FILE` (or save it
   as `~/.config/social-machine/youtube-client.json`).
2. On the OAuth consent screen, set the app to "In production". In testing mode Google expires the
   sign in after a week.
3. Run `node $PLUGIN/modules/publish/youtube.mjs auth --client <slug>` and sign in as the brand's
   channel. `whoami` shows which channel you are signed in to.

**Cost:** free. Google gives each project a daily quota; an upload uses a large share of it, so a
few uploads a day is fine and many is not. Check Google's current quota page if you post a lot.

**One catch:** Google locks every upload from a project that has not passed YouTube's API audit to
Private. Scheduling still works the same way, but the video cannot go Public from the API until the
audit is done. Until then, either apply for the audit (free, takes a while) or use the optional
YouTube Studio clicker below.

**The weekly slot.** Set `publish.youtube.day` and `time`. `youtube.mjs schedule <gate> --id <id>`
uploads an approved long video as Private with a publish time in the next free slot, in the brand's
time zone, daylight saving included.

**Launch title and thumbnail.** If the long video item has a `launch` pair (a punchier title and
thumbnail for the first hour), it goes up with those, and the `yt-swap` job changes it to the keeper
pair `launch_swap_minutes` after it is public. Both pairs are on the review page, so both were
approved.

**Replies** are posted only when the item is a `reply` you approved, to the comment it answers,
with exactly the words you approved.

**YouTube Studio clicker (optional).** `youtube-studio.mjs` signs into YouTube Studio in its own
browser and presses Visibility, Public, Save for one approved video, then asks the API whether it
really is public. It only ever changes visibility. Run `login` once; it uses real Google Chrome.

## Instagram (direct)

`modules/publish/instagram.mjs` posts a reel through the Instagram Graph API. You only need it for
**trial reels** (reels shown first to people who do not follow you), which Buffer cannot post.

Setup: an Instagram professional account linked to a Facebook page, an app in Meta for Developers
with `instagram_content_publish`, and a long lived token. Put the token and account id in the
variables named by `publish.instagram.token_env` and `user_id_env`. `instagram.mjs check` tells you
whether it can post.

`--trial manual` means Instagram never shares the trial to your followers by itself;
`--trial automatic` lets it share a trial that does well.

## A spare iPhone (optional, Mac only)

Some reels need something only the Instagram app adds, like a trending song. With
`publish.phone.enabled: true`, a reel you approved is made into an Instagram draft on a spare
iPhone (named like `0114 pricing`), `phone.mjs add` records it, and on the day the `phone` job opens
it through iPhone Mirroring, checks the caption, checks the approval again, and shares it.

It needs iPhone Mirroring set up with the phone, and Node allowed Screen Recording and
Accessibility in System Settings.

## Recordings coming in (optional)

With `intake.enabled: true`, the `intake` job watches the folder your recorder saves to. It waits
until a recording is finished, skips short tests, copies each new one (overnight, inside
`intake.window`), checks the copy, and can run a command of yours on it (`intake.on_new`).

## Keeping the finals (optional)

Set `archive.finals_folder`. A week after a long video is public, the finals (the long video and
its clips) are copied there and checked byte for byte, then the work files in the plugin's own cache
are deleted. Nothing outside the cache or the weeks folder is ever deleted, and nothing is touched
before the video is public.

## The daily check (optional)

With `publish.watch.enabled: true`, the `watch` job looks once a day for dropped balls and sends one
note per problem, never the same one twice:

- a Buffer post that failed or is late,
- a channel with nothing queued for a few days,
- no new recording in a while (with intake on),
- the long video slot coming up empty,
- a timed job that should be running but is not.

## Podcast

`/podcast <client>` publishes one episode: the audio to your podcast host (Captivate through its
API, or any other host by hand) and the video, or an audiogram for an audio only episode, to
YouTube. It finds the episode (a Riverside export or any file you drop in the podcast inbox
folder), writes the title, show notes and chapters from a fresh transcript, puts it on the review
page, stages it as a draft and as a Private video once approved, and a timer releases it on the
brand's release day. A Captivate account costs from about $19 a month; YouTube is free. The full
method is in `modules/publish/rules/podcast.md`, the settings are the `podcast:` block in
`modules/publish/brand.fields.yaml`.

## The timed jobs

Everything that runs by itself is listed, installed and removed with one script. See
`docs/loops.md`, "The timed jobs".

## Settings and keys

- Settings: `modules/publish/brand.fields.yaml` (merge into your `brand.yaml`).
- Key names: `modules/publish/env.example` (values go in your own `.env`, never in the repo).
