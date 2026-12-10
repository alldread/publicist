# Long form: the methods

## The long video's cut: the method

Code: `lib/edit.mjs` (`RULE_LONG`, `longWindows`, `tightenWindow`), run by `plan.mjs`. Tests: `tests/long-form.test.mjs`.

### Why the long cut is looser than a clip's

A vertical clip lives on pace: every pause over 0.3 s goes, with 0.08 s and 0.12 s pads (`RULE`). Used on a ten minute
talk that rule made a piece every 1.8 s and clipped words wherever the aligner was a little off. A long video keeps the
speaker's breaths, so it sounds like a person talking, and the cut only removes what a viewer would notice as dead.

### The numbers (`RULE_LONG`)

| Setting | Value | What it does |
|---|---|---|
| `GAPCUT` | 0.75 s | only dead air longer than this goes, trimmed to a natural pause |
| `LEAD` / `TAIL` | 0.18 s / 0.28 s | the pad before the first word and after the last word of a piece |
| `TAILEND` | 0.35 s | the pad at the very end of the video |
| `MINSEG` | 1.2 s | a piece shorter than this joins its neighbour |
| `MINFILLER` | 0.4 s | an um shorter than this stays (cutting it took the word next to it) |
| `KEEP_REPEATS` | true | "the the", "you know", "I mean" stay; cutting them mid phrase mangled the line |
| `JOIN_KEEP` | 0.6 s | two keep ranges less than this apart are joined (the dropped words stay) |
| `JOIN_PAD` | 0.15 s | at a real join the window reaches this far into the dropped part, never into a dropped word |
| `SAFE_FILLERS` | true | an um that overlaps a word is left alone |

### Checks

- Words must come out in order. The aligner now and then places a word before the one ahead of it; ingest puts such
  words back in the transcript's order before the plan runs.
- After every render the filler check (`scripts/filler-words.py --check`) listens to the finished sound for any um
  the cut missed, and the voice check (`lib/checks.py voice`) proves the sound still follows the base track.
- `LONG_FORM_RECUT=1 node plan.mjs <job>` rebuilds the cut from the saved plan without asking the planner again.

## The YouTube pace: the method

Code: `lib/edit.mjs` (`FORMULA`, `SLIDE_HOLD`, `planFraming`, `paceReport`, the beats), the camera in the studio's
`Long` composition. Tests: `tests/long-form.test.mjs`.

### Where the numbers come from

Ten outlier talking head business videos, coded frame by frame. Their "edited lane" (the ones with an editor) changes
something on screen every 3.8 s and runs busier in the first minute. Every number below is a brand neutral default;
the report after each render (`paceReport`) says where a video landed against it.

| Measure | Target |
|---|---|
| Visual changes a minute | 10.5 (13.6 in the first minute) |
| Face alone on screen | 45% to 85% of the runtime (story heavy videos sit near the top) |
| Full screen graphic, mean hold | 2.8 s (lists stay while they are spoken) |
| Card beside the speaker, mean hold | 4 s |
| Face between two full screen inserts | at least 4 s |
| Longest stretch with nothing changing | 6.5 s |

### Slides (the speaker's own deck, or the drawn second layer)

How long one stays up, by kind, in seconds: line 2.5 to 5 (its reading time), number 3 to 4, card 3 to 3.5, list 3.5
to 7, compare 4 to 6, math 4 to 8, call to action 3.5 to 5. Within that range it stays as long as the speaker talks
over it.

### Punch ins (the camera)

- Only at a breath (a gap of 0.25 s or more between two words); the punch starts on the next word.
- At least 30 s between two punches; never in the first 12 s or the last 10 s.
- Held to the next breath after 4 s, about 7 s at most, then a hard cut back to wide.
- Only on the face: no graphic from 0.3 s before a punch to 0.6 s after it (a lower third is the one exception).
- The cycle: 1.3x hard cut, 1.45x hard cut, a slow push to 1.18x, and round again.
- A webcam is cut like two cameras: in every stretch with only the face, the framing changes on a jump cut.

### The slide aside and the parallax

When a card shows beside the speaker, the picture slides left so the speaker stays balanced in the room left over:
420 px, starting 0.15 s before the card, over 0.5 s on the house ease, and back when the card ends. Two cards closer
than 1.2 s are one stretch, so the speaker never slides back into the second card. On a cutout look the room plate
moves 0.35x of the slide and takes 0.6x of a punch in while the person moves the full amount: true parallax, the
person looks nearer than the room. On plain footage the whole frame moves as one piece.

When a fast hand leaves a half transparent trail in the mask, or the mask grabs a thin thing in the room, sliding the
person off the plate shows it. `shakyShifts` in `lib/core.mjs` scores every sideways beat and render.mjs keeps the speaker
centred there (the card is dropped).

## The graphics draft: the method

Code: `overlays.mjs`, rules and checks in `lib/edit.mjs` (`LIMITS`, `GAP`, `buildOverlayPrompt`,
`checkOverlays`). Tests: `tests/long-form.test.mjs`. Turned on by `long_form.overlays: auto` in brand.yaml.

One headless Claude call places the overlays on word numbers; code checks every limit and the spacing and sends the
problems back (three tries). Nothing is drawn that the speaker does not say.

| Kind | What it is | How many |
|---|---|---|
| hook | the cold open typed out behind the speaker's head, from word 0 to where the opening thought ends (2 to 30 s) | exactly one |
| define | a jargon word on its first use: term up to 18 characters, meaning up to 110 | 3 to 7 |
| line | the quotable line of a section, up to 56 characters, the last 1 to 3 words underlined | 3 to 5 |
| phone | an everyday example that is a list of interruptions, as notifications with a counter (3 to 6 items) | at most one |
| map | where the speaker announces the parts ("three steps"): 2 to 5 rows, labels up to 8 characters | at most two, never repeating a slide |

### Spacing

- Never two overlays at once; 6 s from one's end to the next one's start.
- 4 s of room around the speaker's own slides; a map never repeats a list a slide already shows.
- A card that lands while one of the second layer's graphics is up is dropped.
- A typed side card holds 18 characters; longer text is refused by the check, never cut silently at render.

### Brand settings

- `long_form.drop_card_kinds` (default `[type]`): planner card kinds a brand never wants.
- The house rules from `voice.house_rules` and `long_form.no_dashes` go into the prompt and the check (no dashes when
  the brand says so).
- `long_form.avoid_topics`: stories the planner must never keep.

## YouTube visuals: the method

Code: `animatic/lib.mjs` (cue parsing, `checkPlan`, cues to kit pieces, punch ins, slide aside), `animatic/yt-graphics.mjs`
(render every graphic ahead of the take). Tests: `tests/animatic.test.mjs`.
Drawn by the studio's `YTGraphic`, `YTKit` and `Animatic` compositions.

### The tool menu (what each visual is for)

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

### Decision rules (read the script line, pick the tool; the first that fits wins)

1. A list: List. Two or more numbers in a chain: Math or a Deal card. One number: Number. A public claim with a source:
   Proof. A story beat: Story picture. The section's land on line: Key line. Belief against truth: Compare.
2. A personal moment stays on the face (a confession, the turn of a story). The face is the proof there.
3. Never two full screen inserts back to back: at least 4 s of face between them.
4. Every money number gets a graphic within 2 s of being said; aim for 60% or more of them on screen.
5. Lists build: empty slots first, each item on the word that names it.
6. Graphics never cover the face: beside graphics live in the right 38% of the frame.

### Every graphic earns its place

The targets are a floor for pace, not a quota. A number pop is for money, multiples, percentages and results, never
years, dates or counts of minor things. A list is 3 or more items said as a list. No graphic repeats the lower third or
the one before it. Beside graphics never stack. The checker flags years, two item lists and stacked beside graphics.

### Cadence (checked by `yt-graphics.mjs check`)

- First minute: about 8 to 12 visuals (more than 14 is clutter at a desk).
- Body: 4 to 7 a minute.
- Face time: 55% to 85% of the runtime.
- Map by 0:20 and at every section; numbers on screen for 60% or more of the money numbers.

### The kit look

Two looks alternate by chapter (`kit.looks`, default `night` and `paper`), built from the brand colours. Banned hues
(`brand.colors.never`) are refused by the palette check. Type is sized for a phone: labels about 30 to 38 px, body 44
to 54, headlines 74 to 150. Motion: the house ease `bezier(0.16, 1, 0.3, 1)` over 0.5 s; fade outs 0.35 s; list items
land on the second their word is spoken.

### Shoot notes (pass these to the person recording)

Frame the speaker left of centre so the right 35% to 40% is clean wall and desk. Shoot 4K so the edit can punch in.
No running captions. Read the script, or riff from the outline: the cue markers sit where each graphic lands.

## The mock video (animatic): the runbook

Code: `animatic/` (`art.mjs`, `voice-video.mjs`, `yt-animatic.mjs`, `yt-graphics.mjs`, `lib.mjs`,
`speakable` in `modules/voice/lib.mjs`). Drawn by the studio's `Animatic` composition (`modules/studio/render.mjs --props`).

A mock YouTube video from a script, before anyone records: sketched poses of the speaker over a painted room, a voice
reading the script, and every graphic landing on the second its words are spoken. After the take, the same tool re-times
the same graphics onto the real recording.

### Steps

1. **Script.** A markdown script with one cue line before each line a graphic lands on, for example
   `[EDITOR: G07 · number · on "eighteen grand" · $18,000 | first consult, wired the same day]` (`animatic/lib.mjs`).
   `node animatic/yt-graphics.mjs check <script.md>` reports the pace against the YouTube visuals section above.
2. **Money as words.** `speakable` in `modules/voice/lib.mjs` turns "$4.2M" and "3x" into what a voice should say.
3. **Art.** `node animatic/art.mjs sketch <videoDir> <photo...>`: each REAL photo or frame of the speaker becomes a
   pencil sketch (ComfyUI image edit on the GPU box), cut out. `node animatic/art.mjs room <videoDir> <photo>`: the room
   as a watercolor painting. Never a generated person: every pose is a redrawing of a real picture.
4. **Voice.** The brand's cloned voice: `node animatic/voice-video.mjs <videoDir> --client <slug>` (ElevenLabs,
   `ELEVENLABS_API_KEY`, the voice id from `voice.elevenlabs.voice_id_env`). A stock preview voice:
   `yt-animatic.mjs voice` (OpenAI TTS). Both have `--dry-run` (prints the text and its length, calls nothing). These
   are paid APIs: run them only when the owner asked for the preview.
5. **Word timing.** `yt-animatic.mjs words` (Whisper API, the script's capitalised names as the prompt).
6. **Build.** `yt-animatic.mjs build <videoDir> --kit`: cues to kit pieces, the punch ins and the slide aside.
7. **Render.** `yt-animatic.mjs render <videoDir>` (or `--seconds 30` for the opening only).
8. **After the take.** `yt-animatic.mjs all <videoDir> --take <video> --kit`: the real take is the base.

### The parallax (the layers)

```
 top   | corner tag ("SKETCH PREVIEW", "AI VOICE PREVIEW")
       | kit graphics: beside cards, full screen cuts, lower third      (never move with the camera)
       |================== camera: slide aside + punch in ==================
 base  | sketch of the speaker        1.0x of the shift, 1.0x of the zoom
       | painted room                 0.35x of the shift, 0.6x of the zoom (starts at 1.3x so it has room)
       | or the real take             moves as one piece
```

The room moving less than the person is true parallax: the speaker reads nearer than the room.

### Without a GPU box

- Sketch: the real photo is cut out with rembg on this computer (the animatic shows photo poses, not drawings).
- Room: the photo softened, or `art.mjs room <videoDir> --gradient --client <slug>` for the brand gradient.
- Icons for lists: the built in icon set, picked by keywords (`yt-icons.mjs` only paints new ones with ComfyUI).

### Gotchas

- Every picture a cue names (proof, story, a strip's items) must exist; the render stages each one.
- The graphics never get film grain; a film look goes on the picture only.
