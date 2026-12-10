# Posting and channel rules

How an approved batch goes out: which channel, which Buffer mode, the calendar, and which
posts are scheduled versus left as drafts. `/social-machine` reads this file before it builds
the calendar and before it pushes anything. The numbers and names that differ per client
(posting time, timezone, calendar order, clip channels, skip days) come from the project's
`posting:` block; where this file and the project disagree, the project wins.

## 1. Nothing is scheduled without the gate's own record

An approval typed in chat ("looks good, schedule them") never means everything. The
second gate writes `selections.json`, and the review page stamps it as really submitted.
`gate.mjs read` prints exactly what was approved, what was sent back to fix, what was
rejected and what was left undecided.

- Only ids listed as approved are scheduled. Undecided is not approved.
- **`week-push.mjs` refuses a `selections.json` that does not carry the page's stamp.**
  That is on purpose: a file written by hand from a chat message is not the reviewer's
  pick list.
- If `selections.json` does not exist, stop and ask which numbers were approved and which
  were rejected. Push nothing until that is answered. Only when the owner then names the
  exact ones in this session may the picks be written by hand and pushed with
  `--allow-chat-approval`.
- The reviewer's edits on the page (caption, channel, lead magnet) are used word for word.

**One script does all of scheduling: `week-push.mjs`.** It builds the calendar, applies the
keyword rules, writes the text each channel gets, checks every call (`dry`), books it
(`real`) and reads Buffer back. Never work a calendar out by hand or call `buffer-push.mjs`
post by post for a batch; that is how a rejected post or a double booked day gets through.

## 2. The three Buffer modes

| Mode | Flag on `buffer-push.mjs` | What happens |
|---|---|---|
| Draft | none | A draft dated for a time. It never publishes until someone approves it in Buffer. |
| Auto | `--auto` | Publishes by itself at the time. |
| Reminder | `--notify` | Buffer reminds the owner at the time to finish and post it by hand. |

Every post has a time. Never "share now", never an undated queue add.

Which mode a creative gets is the audio test: **anything silent that could carry a song on
Instagram (an animated text reel, a carousel) is a reminder post, because the owner adds
the music by hand. Anything with its own sound, or a single image, publishes by itself.**
If you are not sure a video is silent, check for an audio stream with ffprobe.

Who approves: by default the owner presses the last button. If the project's
`posting.matrix` says `draft` for a kind, push it as a draft even where the table below
says auto.

## 3. Channel matrix

The default matrix. A project can change any cell in `posting.matrix`.

| Creative | Instagram | Facebook | YouTube | TikTok |
|---|---|---|---|---|
| Clip (a person talking, has sound) | reel, auto | auto | Short, auto | only if the project lists it in `posting.clip_channels` |
| Silent animated reel | reminder | none | none | none |
| Carousel | reminder | auto | none | none |
| Single image | auto | auto | none | none |

- **Every new clip goes to all of the project's `clip_channels` on the same day, at the
  same time.** The default is Instagram, Facebook and YouTube Shorts.
- **A silent reel goes to Instagram only.** The owner adds the music there and cross posts
  it to Facebook from Instagram; a separate Facebook copy would publish without the song.
- **YouTube** needs a title (100 characters or fewer; the phrase a person would search,
  plus the client's name where it fits), a category (`posting.youtube_category_id`) and a
  vertical video of 3 minutes or less. Only clips go to YouTube.
- **Facebook has no "link in bio".** On the Facebook copy, replace any such line with the
  real link (`posting.facebook_link`, or the post's own source).
- **Facebook has no carousel type in Buffer.** The Facebook copy of a carousel is a normal
  post with several images.

## 4. The calendar

- **One post a day**, at `posting.time` in `posting.timezone`. A bigger batch covers more
  days. It never puts two posts on one day unless the owner asks for a denser week.
- **The order repeats `posting.calendar_order`.** The default is text, clip, clip: the
  feed is mostly the person on camera, and never a run of text posts with nobody in them.
  A clip is a video of the person actually talking. A designed post that only uses their
  photo counts as text.
- **Skip `posting.skip_days`.**
- **The batch books around what is already scheduled.** `week-push.mjs` reads the Buffer
  queue first. It starts the day after the run and steps over any day that already holds
  a post, so nothing is ever double booked and nothing already scheduled is moved.
- **`--after-last`** starts the day after the last post already scheduled instead. The run
  that starts by itself uses it, because it begins while the old batch still has days to
  run.
- **Stale leftovers are the owner's call.** When posts from an earlier run are still
  scheduled, `week-push.mjs plan` says through which day. If one of them is news that has
  gone stale, say so in the final report; do not delete or move it without being asked.
- If the batch cannot follow the order (too few clips or too few text posts), keep going
  with what there is and say so on the second gate and in the final report.

`week-push.mjs plan` prints this calendar, each time with the right offset for the date,
so daylight saving is never worked out by hand. (`schedule.mjs` prints the same order
without reading Buffer, for a quick look before anything is approved.)

## 5. Scheduled versus extras

Make more than the week needs. Then:

- **The best fit creatives are scheduled** on the calendar above.
- **The extras become plain drafts dated for the last scheduled day**, on the same
  channels, for the owner to post whenever. A draft dated in the past gets buried in
  Buffer's phone app, so never date one earlier than that.

## 6. Captions, hashtags and calls to action per channel

Captions follow `rules/captions.md`. Per channel:

| Channel | The keyword call to action, when a post carries one |
|---|---|
| Instagram | The keyword sentence in the caption (never a link), and the same sentence as the first comment (`--first-comment`). |
| Facebook | The keyword sentence replaced by a line with the lead magnet's real link (`landing_url`). |
| YouTube Short | The lead magnet's link as the last line of the description. |
| TikTok | The plain web address in words; links are not clickable there. |

Keyword rules across the scheduled calendar, after the reviewer's edits (`week-push.mjs`
applies them and lists every keyword it dropped):

- About one scheduled post in three carries a keyword, spread across the project's lead
  magnets, and only where the fit is real.
- Never the same keyword on two posts in a row. Never two keyword posts back to back.
- Never on a silent reel. Extras carry none unless the reviewer set one.
- The reviewer's choice at the gate wins: none means strip the sentence; a different
  magnet means swap in one of its lines.
- When a rule drops a keyword from a post, remove the sentence everywhere it appears and
  list the drop in the final report so the owner can put it back by hand.

## 7. Trial reels (off unless the project turns them on)

Instagram can show a reel to people who do not follow the account before followers ever
see it: a trial reel. With `trials.enabled: true` in the project, every scheduled clip gets
up to three more shots that way, built around its main post:

| Step | What goes out | When |
|---|---|---|
| first | the clip as shipped | the day before its main post (a trial posted after the main copy gets held back) |
| zoom | the same clip zoomed in 1.05x | a week after the main post (`trials.zoom_after_days`) |
| hook | the same clip with its second hook (`hookAlt`) on screen | a week after that (`trials.hook_after_days`) |

- **One change per step**, so a better number can be put down to that one change
  (`rules/outlier-remix.md`, section 4).
- Trial reels go out at `trials.times` (two a day by default), never on a skip day.
- `trials.graduation: manual` (the default) means Instagram never shares a trial to
  followers by itself; the main post is already booked. `automatic` lets Instagram do it.
- `buffer-push.mjs --trial` reads every trial back from Buffer and deletes it if the trial
  setting was not stored, so a trial can never go out as a normal reel.
- **A trial reel is not a post.** It holds no day on the calendar and is not counted when
  the run works out how much content is left. Never move, edit or delete one in Buffer.
- `trial-ladder.mjs` books them. `week-push.mjs real` runs it after every batch, the weekly
  run ticks it at the start of every run, and the auto start job ticks it once a day, so
  the later steps go out without anyone remembering them.
- The hook step needs the second version of the clip (`<slug>-hookalt.mp4`, rendered by the
  tight pass when the plan has `hookAlt`). Keep the week's clip folder for at least three
  weeks after its last post. A clip with no second version skips that step and says so.

## 8. Known Buffer behavior

- Changing a queued post from reminder to auto (or back) by editing does not stick: delete
  it and create it again with the same media links.
- Editing a scheduled post replaces it whole: the edit must carry the id, the mode, the
  time, the text, the media and the channel details, or it is refused.
- Buffer refuses a custom thumbnail on a video.
- A reminder post the owner opens and shares shows as sent even if they back out of the
  app. A correction after that is a new post.
- Buffer fetches the media when the post publishes, so a hosted file must outlive its
  post date (`SUPABASE_TTL_DAYS`).
