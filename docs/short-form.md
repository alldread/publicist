# Short form editing

Short form editing turns any video of your client talking into a finished vertical clip,
ready for Reels, TikTok and Shorts. You give it a video and the moment you want. It does
the rest:

1. **Times every word** the person says.
2. **Cuts every um, uh, "you know", false start and dead pause.** It counts them before
   and after, so you know the cut is clean.
3. **Frames the shot.** Vertical footage fills the frame. A 16:9 call or podcast recording
   gets a face centered crop between black bars, the look everyone scrolling recognizes.
4. **Puts the hook on screen from the very first frame,** with the key phrase in your
   client's accent color.
5. **Adds word by word captions,** the spoken word lit up as it is said, never a caption
   that runs across a cut.
6. **Adds proof cards where they help (optional).** When the person mentions a real
   article, a company or a thing, a real picture of it can appear beside their head, tucked
   behind their shoulder, up just long enough to read.
7. **Cleans up the sound** to the same loudness every time.
8. **Checks its own work** and hands you a preview, a frame sheet and a report.

Nothing is posted from here. A finished clip goes to the weekly review page like
everything else, and only what you approve there is ever scheduled.

The clips are drawn by Reel Studio, the video renderer in `modules/studio/` (see
`docs/studio.md`). It renders on your own computer.

## Your own look

The frame, the caption and the hook style come from the brand look: `clips.frame_vertical` and
`clips.frame_16x9` name a built in frame (`full`, `bars`, `coaching`) or one the brand defines in
`look/look.yaml` (`frames:`), and `captions:` and `hook:` there set the fonts, weight, case, hook box
and words per caption. See `docs/looks.md`.

## What it needs

**On your computer**

- **Node.js** 20 or newer.
- **ffmpeg** (on a Mac: `brew install ffmpeg`).
- **Python** 3.11 or newer, with the packages in `scripts/requirements.txt`.
  They find the ums, the face, the pointing finger and how the camera moved. Setup
  installs them into the plugin's own Python.
- **Playwright's Chromium**, the headless browser used to capture web pages for proof
  cards. Setup installs it.
- **No graphics card needed.** Everything runs on a normal laptop.

**Keys** (all in `~/.config/publicist/.env`, never anywhere else)

| Name | What for | Rough cost |
|---|---|---|
| `OPENAI_API_KEY` | Timing each spoken word | A few cents a clip |
| `GROQ_API_KEY` | A backup for word timing | Optional; free tier is often enough |
| `RIVERSIDE_API_KEY` | Pulling a moment straight from a Riverside recording | Only if your client records there |
| `VIMEO_ACCESS_TOKEN` | Pulling a moment from a recorded call on Vimeo | Only if your client keeps calls there |

**Optional: a GPU box.** If you have a second machine with an NVIDIA card (set `GPU_HOST`
in the env file), the step that cuts the person out of the background for proof cards runs
faster and cleaner there. Without one, a softer cutout is made on your computer, and when
no good cutout can be proven the cards simply sit in front instead of behind the person.

**From the brand file** (`brand.yaml`): the colors (`brand.colors`), the fonts
(`brand.fonts`), any colors the brand never uses (`brand.colors.never`), the clip length
aim and ceiling (`clips.*`), the framed show card for podcast clips (`show_card.*`), and
which sources count as credible for proof cards (`clips.credible_sources`,
`clips.exclude_sources`, `clips.youtube_brands`).

## How to run it

In Claude Code, type:

```
/clip <client> <the video> <the moment>
```

For example: `/clip example ~/Movies/talk.mp4 from 2:10 to 3:05`, or point it at a
recording on Riverside or Vimeo, a Google Drive file, or a link to a video file. You can
also describe the moment ("the part about pricing for the slow season") and Claude will
read the transcript and find it.

Claude writes the hook if you did not give one: the person's own words, the key phrase
marked to light up. On a 16:9 call it is at most 6 words.

A clip takes a few minutes. You get back the clip, a smaller preview, a frame sheet and a
short report: how long it runs, how many fillers were cut, which proof cards showed.

**Want a change?** Just say it ("make the hook shorter", "drop the second card", "start a
sentence later"). Small changes are an edit and a quick re render; a different cut runs
the whole thing again.

**Have a reel whose style you like?** Share the link. If Claude can watch it, it writes a
short style note (how many cards, how many words per caption group, how long the hook
holds) and uses it. If not, describe what you like about it.

## What to check by eye

Claude checks all of this before showing you anything, but it is worth a look:

- **The frame sheet** (four small frames from the start, a third in, two thirds in and the
  end). The hook is readable on the very first frame. The last frame is the person, not a
  stray frame of something else.
- **No caption runs across a cut.** Watch the moments right after a jump cut.
- **Cards never sit on the face.** A card should be beside the head or behind a shoulder,
  and the person should be in front of it.
- **The fillers report** says 0 left, or lists the few it was not sure of for you to hear.
- **The length** sits inside your brand's aim (18 to 32 seconds by default, never over 40
  unless it is the batch's one long clip, never over 90).
- **Nothing important in the bottom fifth of the frame**, where Instagram and TikTok draw
  their own buttons and caption.
- **The sound** is clear and at the same loudness as your other clips.

If something looks off, say so. The fix is usually one line in the clip's edit file and a
re render.

## Where things are

- Clips land in `~/.cache/publicist/<client>/clips/<today>/`, with every working file
  beside them (the cut footage, the edit plan, the word timings, the cues).
- The method Claude follows is in `modules/short-form/rules.md` (the clip recipe, how
  Reel Studio thinks, the short form method, captions) and the repo's own
  `rules.md` (The clip recipe).
