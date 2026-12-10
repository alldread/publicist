# Publishing a podcast episode: the method

One episode, two places: the AUDIO goes to the podcast host (Captivate sends it on to Apple Podcasts,
Spotify and the rest), the VIDEO goes to YouTube. Both carry the same title, number, show notes and chapters.
Where the brand file sets a value, the brand file wins.

## The order, and why

1. **Prepare** (by hand with `/podcast`, or the autopilot's check pass): find the episode, download the
   exact file that will be published, transcribe it, check it, write the metadata, build the review gate.
2. **Review** (the owner, on the review page): the title, the show notes, the start and the end of the
   audio, the thumbnail. Nothing leaves the computer before the page is submitted with the episode approved.
3. **Stage** (`release.mjs stage`): the audio to the host as a DRAFT, the video to YouTube as PRIVATE, then
   the release queue. Nobody outside can see it yet.
4. **Release** (`release.mjs run`, on a timer): on the release day at the release time the oldest due
   episode goes live on both. One episode per release day; a hold stops it.

Staging and going live are separate jobs on purpose: a bad stage can never go live the same minute, and a
hold is always possible between them.

## Find the episode

- Riverside: a "Magic Episode" is an edit; a downloadable file is an export. Audio (MP3) and video (1080p)
  are separate exports of the same edit, and YouTube needs the video. The API can list and download exports
  but cannot start one: export by hand in the editor, or turn on the optional Riverside maker.
- Any other recorder: drop the finished audio (and video, same base name) in the brand's podcast inbox
  folder (`podcast.autopilot.inbox`).
- Check the ledger first: the same export is never published twice.

## Check the file before anything ships (never skip)

YouTube cannot replace the file on an existing video, so a mistake found after upload means delete and
upload again. Catch it before.

- Transcribe the downloaded file itself, never the raw recording's transcript: the edit moves every time.
- Read the first and last 90 seconds. Junk at the edges: chatter before the real welcome, false starts
  ("take two", "start over", "hold on"), anything after the clear sign off.
- Sweep the whole transcript for lines aimed at the editor ("cut that", "edit that out", "scratch that",
  "off the record") and dead air banter ("what should we talk about next", "are we recording").
- A spicy passage the hosts said on purpose is not a trim. Flag it for the owner's listen.
- Trims: place each cut about half a second past the last kept word, in the middle of the silence. An end
  trim is lossless (`ffmpeg -i in.mp4 -t <cut> -c copy out.mp4`); a start trim re encodes
  (`ffmpeg -ss <cut> -i in.mp4 -c:v libx264 -crf 18 -c:a aac out.mp4`), because stream copy snaps to a
  keyframe and can clip a word. Make the SAME cut in the audio. A start trim moves every chapter: redo them.
- After trimming: check the length, transcribe the new edge again, look at the first and last frame.

## The metadata

- **Title:** under 100 characters, the topic first. Check two or three recent episodes on the channel and
  match their pattern. The number lives in the host's own episode number field; `captivate.mjs` takes a
  leading "E123" off the host's title for you, so pass the same title to both.
- **Show notes** (plain text; the host gets them as HTML with the links and chapters kept):
  - a one to three sentence hook first: search and AI answer engines read it first;
  - a chapters block: the first line exactly `0:00`, at least three chapters, six to twelve for a 20 to 40
    minute episode, ascending and at least 10 seconds apart, each a plain statement of what is covered;
  - the brand's links block last (`podcast.links`). A co host gets equal billing.
  - No separate chapter entry anywhere: every podcast app and YouTube read the chapters from the notes.
- **Tags:** five to ten topic terms plus the show and host names.
- **Thumbnail:** a hook that may be punchier than the title, approved at the review like everything else.

## Audio only episodes and old audio

- An episode with no video still goes to YouTube as an audiogram (`audiogram.mjs`): the card, a waveform,
  and optionally a glow on whoever is speaking. A wrong glow is worse than none, so it is dropped whenever
  the speaker report is unsure.
- Old or rough audio gets `master.mjs` first: slight noise removal, light de essing, 2:1 compression, the
  quieter host brought up to the louder one, and -16 LUFS. Listen to a before and after sample. Feed the
  FLAC it writes to the audiogram (exact length, no second lossy pass).

## Reruns (optional)

When nothing new was recorded, an old episode can run again with the next number: 18 to 30 months old,
evergreen, never rerun before, any baked in ad or dead offer cut, old jingles that no longer match trimmed,
fresh show notes (the old ones carry dead links), the original title kept.

## Release

- One episode per release day (`podcast.release.weekday` and `.time`, in the brand's time zone), oldest
  first. After every release the later ones are moved so a long hold never dumps the backlog at once.
- The host: Captivate answers a save from Draft to Published with "Scheduled" and flips it a few minutes
  later, so the release saves once and then reads the real status for up to five minutes.
- YouTube: uploads from an API project that has not passed Google's audit stay private and the API cannot
  make them public. So by default (`go_public: manual`) the release sends you a one tap link to YouTube
  Studio on release day. With an audited project, or the optional Studio clicker, set `go_public: auto`.
- A half done release (the podcast live, YouTube not) is retried every run without publishing the podcast
  twice, and tells you once a day.
- Undo: set the host episode back to Draft and the video back to Private.

## Other podcast hosts

Only Captivate has a built in uploader. For any other host (Buzzsprout, Transistor, Spotify for Creators,
a plain RSS feed) set `podcast.host_platform: manual`: staging leaves the approved audio and the show notes
in the work folder and tells you where, and on release day you get a note to publish the draft there.
YouTube, the queue, the review and the hold all work the same.
