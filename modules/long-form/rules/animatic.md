# The mock video (animatic): the runbook

Code: `animatic/` (`art.mjs`, `voice-video.mjs`, `yt-animatic.mjs`, `yt-graphics.mjs`, `yt-kit-map.mjs`,
`modules/voice/spoken.mjs`). Drawn by the studio's `Animatic` composition (`modules/studio/render.mjs --props`).

A mock YouTube video from a script, before anyone records: sketched poses of the speaker over a painted room, a voice
reading the script, and every graphic landing on the second its words are spoken. After the take, the same tool re-times
the same graphics onto the real recording.

## Steps

1. **Script.** A markdown script with one cue line before each line a graphic lands on, for example
   `[EDITOR: G07 · number · on "eighteen grand" · $18,000 | first consult, wired the same day]` (`yt-graphics-core.mjs`).
   `node animatic/yt-graphics.mjs check <script.md>` reports the pace against `rules/youtube-visuals.md`.
2. **Money as words.** `modules/voice/spoken.mjs` turns "$4.2M" and "3x" into what a voice should say.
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

## The parallax (the layers)

```
 top   | corner tag ("SKETCH PREVIEW", "AI VOICE PREVIEW")
       | kit graphics: beside cards, full screen cuts, lower third      (never move with the camera)
       |================== camera: slide aside + punch in ==================
 base  | sketch of the speaker        1.0x of the shift, 1.0x of the zoom
       | painted room                 0.35x of the shift, 0.6x of the zoom (starts at 1.3x so it has room)
       | or the real take             moves as one piece
```

The room moving less than the person is true parallax: the speaker reads nearer than the room.

## Without a GPU box

- Sketch: the real photo is cut out with rembg on this computer (the animatic shows photo poses, not drawings).
- Room: the photo softened, or `art.mjs room <videoDir> --gradient --client <slug>` for the brand gradient.
- Icons for lists: the built in icon set, picked by keywords (`yt-icons.mjs` only paints new ones with ComfyUI).

## Gotchas

- Every picture a cue names (proof, story, a strip's items) must exist; the render stages each one.
- The graphics never get film grain; a film look goes on the picture only.
