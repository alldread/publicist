# Designed text reels: the method

A silent vertical video of words and motion graphics, no face. Built by `build.mjs` from the
same `concepts.json` as the stills, drawn by `reels/engine.js` (plain CSS and the Web Animations
API, no animation library) and rendered frame by frame by `scripts/ig-render.mjs`.

## What a reel is about

- The owner's own story, in first person, with the real number and what to do about it. A news
  recap is not a reel.
- It opens on a hook in a proven shape: two numbers that should not be equal, the verdict first,
  or "never" plus a common move.

## How it moves

- **The hook is already typing at frame 0.** The first two words are in on the first frame, so a
  thumbnail or a paused frame is never empty, and the rest follow at `reels.hook_word_ms` (160 ms).
- **Words land one at a time** (`reels.word_ms`, 190 ms), each coming in over 260 ms with an ease
  out and flashing in the accent colour for about half a second before it settles. The payoff
  stays in the accent.
- **A line holds** 350 ms plus 60 ms a word (at least 600 ms) after its last word. A scene leaves
  in 260 ms.
- **A visual in every scene:** a motion graphic (`count` a number counting, `bar` a bar filling to
  a goal, `rows` a small table, `chart` a line drawing itself, `versus` two panels with one picked,
  `stack` cards with a stamp, `pic` a picture) or a background picture or clip (`bg`).
  The build gives each graphic at least the time its own motion needs plus time to read it.
- **Everything plays once.** A background shared by several scenes plays straight through, never
  restarting its zoom. Nothing loops.
- **No blend modes** on anything that fades (they flicker).
- **14 to 20 seconds** (`reels.seconds`). Cut words before you cut hold time.

## Where it may sit

Inside the platform's safe zone (`reels.safe_zone`): the top 14% and the bottom 35% stay clear
(the header, the caption rows), and 150 px on the right (the like, comment and share column). On
1080 x 1920 the content box is x 72 to 930 and y 330 to 1248. `ig-render.mjs` seeks every scene
and fails any word or graphic outside it; `frames.mjs` shades the zone on the contact sheet.

## Checking it

Look at the contact sheet (`frames.mjs`): frame 0, half a second, then every two seconds and the
last frame. Check the hook is moving at frame 0, every scene has its visual, no graphic is cut off
before it finishes, and nothing touches the shaded zone. The cold reader sees each graphic as words
("a number counting from 46% to 31%"), so a graphic a stranger cannot read fails there.
