# YouTube visuals: the method

Code: `animatic/yt-graphics-core.mjs` (cue parsing, `checkPlan`), `animatic/yt-graphics.mjs` (render every graphic ahead
of the take), `animatic/yt-kit-map.mjs` (cues to kit pieces, punch ins, slide aside). Tests: `tests/yt-*.test.mjs`.
Drawn by the studio's `YTGraphic`, `YTKit` and `Animatic` compositions.

## The tool menu (what each visual is for)

| Visual | Where | How long | Use it when the speaker says |
|---|---|---|---|
| Map | full screen | 2.5 s | the video's sections as tiles, the current one lit. By 0:20, then at every section start |
| List | beside (2 to 4 short items) or full screen | as long as the list is spoken | any spoken list or steps; empty slots first, each filled on its word |
| Number | beside | 3 to 4 s | money, a multiple, a percentage, a result; counts up with one plain label |
| Deal card | full screen or beside | 4 to 6 s | the shape of one deal, values landing as they are said |
| Math | full screen | as long as the math | one line per step, the answer in the accent, then the punchline |
| Key line | full screen | 2 to 3 s | the land on line of a section, the key word in the accent; one per section at most |
| Proof | full screen | 4 to 6 s | a real public source: a real screenshot, the line marked |
| Story picture | full screen | 2 to 4 s | a story beat: a real photo or logo when the company is public, else a staged scene, slow push |
| Compare | full screen | 3 to 5 s | the wrong belief against the truth, or before and after |
| Lower third | bottom left | 4 s | the speaker's name and credential in the intro |

## Decision rules (read the script line, pick the tool; the first that fits wins)

1. A list: List. Two or more numbers in a chain: Math or a Deal card. One number: Number. A public claim with a source:
   Proof. A story beat: Story picture. The section's land on line: Key line. Belief against truth: Compare.
2. A personal moment stays on the face (a confession, the turn of a story). The face is the proof there.
3. Never two full screen inserts back to back: at least 4 s of face between them.
4. Every money number gets a graphic within 2 s of being said; aim for 60% or more of them on screen.
5. Lists build: empty slots first, each item on the word that names it.
6. Graphics never cover the face: beside graphics live in the right 38% of the frame.

## Every graphic earns its place

The targets are a floor for pace, not a quota. A number pop is for money, multiples, percentages and results, never
years, dates or counts of minor things. A list is 3 or more items said as a list. No graphic repeats the lower third or
the one before it. Beside graphics never stack. The checker flags years, two item lists and stacked beside graphics.

## Cadence (checked by `yt-graphics.mjs check`)

- First minute: about 8 to 12 visuals (more than 14 is clutter at a desk).
- Body: 4 to 7 a minute.
- Face time: 55% to 85% of the runtime.
- Map by 0:20 and at every section; numbers on screen for 60% or more of the money numbers.

## The kit look

Two looks alternate by chapter (`kit.looks`, default `night` and `paper`), built from the brand colours. Banned hues
(`brand.colors.never`) are refused by the palette check. Type is sized for a phone: labels about 30 to 38 px, body 44
to 54, headlines 74 to 150. Motion: the house ease `bezier(0.16, 1, 0.3, 1)` over 0.5 s; fade outs 0.35 s; list items
land on the second their word is spoken.

## Shoot notes (pass these to the person recording)

Frame the speaker left of centre so the right 35% to 40% is clean wall and desk. Shoot 4K so the edit can punch in.
No running captions. Read the script, or riff from the outline: the cue markers sit where each graphic lands.
