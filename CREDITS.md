# Credits

Publicist is MIT licensed (see [LICENSE](LICENSE)). It stands on a lot of other people's work, listed here with each
license. **None of the code, models or fonts below are copied into this repository.** They arrive one of three ways:

- **Installed** by `node scripts/doctor.mjs --install` (npm and pip, from the public registries).
- **Fetched on first use** into `~/.config/publicist/models` or `~/.cache/publicist`.
- **Brought by you**: tools you install yourself, models you load into your own ComfyUI, and accounts you already have.

Each one keeps its own license and terms. Licenses were checked on 2026-12-09 against the project's repository,
package or model card; check again before you rely on one for a business.

## Node packages (installed with npm)

| Package | What Publicist uses it for | License |
|---|---|---|
| [yaml](https://github.com/eemeli/yaml) | reading brand and look files | ISC |
| [Playwright](https://github.com/microsoft/playwright) | review pages, post renders, captions, previews, research pages; it downloads its own Chromium | Apache 2.0 (Chromium under its own licenses) |
| [Buffer CLI](https://www.npmjs.com/package/@bufferapp/cli) (`@bufferapp/cli` 1.x, and 2.x as `buffer-cli-2`) | booking approved posts in Buffer | ISC |
| [googleapis](https://github.com/googleapis/google-api-nodejs-client) (optional) | YouTube description changes | Apache 2.0 |
| [Remotion](https://www.remotion.dev) (`remotion`, `@remotion/*`, in `modules/studio`) | the renderer for every clip and long video | [Remotion License](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md), see below |
| [React](https://github.com/facebook/react) and React DOM | Remotion compositions | MIT |
| [@chenglou/pretext](https://github.com/chenglou/pretext) | measuring caption text | MIT |
| [TypeScript](https://github.com/microsoft/TypeScript) (dev only) | type checking the studio | Apache 2.0 |
| [mcp-remote](https://github.com/geelen/mcp-remote) (run through `npx` when used) | reaching the Beehiiv MCP server | MIT |

**Remotion is not free for every company.** It is free for individuals, companies with up to 3
employees, nonprofits, and for evaluation. A larger company run for profit needs a
[Remotion Company License](https://www.remotion.dev/pricing) to render with it. Publicist renders every video
through Remotion, so if that is you, buy the license before you use the video parts.

## Python packages (installed with pip from `scripts/requirements.txt`)

| Package | Used for | License |
|---|---|---|
| [NumPy](https://numpy.org) | everything numeric | BSD 3 Clause |
| [opencv-python-headless](https://github.com/opencv/opencv-python) | face framing, mattes, frames | MIT (wrapper), [OpenCV](https://github.com/opencv/opencv) Apache 2.0 |
| [Pillow](https://github.com/python-pillow/Pillow) | images and thumbnails | MIT-CMU (HPND) |
| [SciPy](https://github.com/scipy/scipy) | signal and image filters | BSD 3 Clause |
| [MediaPipe](https://github.com/google-ai-edge/mediapipe) | the local person matte and face landmarks | Apache 2.0 |
| [rembg](https://github.com/danielgatis/rembg) | still cutouts without a GPU | MIT |
| [ONNX Runtime](https://github.com/microsoft/onnxruntime) | runs the rembg model | MIT |
| [PyTorch](https://github.com/pytorch/pytorch) and [torchaudio](https://github.com/pytorch/audio) | the um cut (forced alignment) and speaker checks | BSD 3 Clause and BSD 2 Clause |
| [python-soundfile](https://github.com/bastibe/python-soundfile) | audio files | BSD 3 Clause |
| [SpeechBrain](https://github.com/speechbrain/speechbrain) | telling the speaker's voice from a guest's | Apache 2.0 |

Only when you train or serve the writing model, or transcribe on your own GPU box, and installed by you there:
[faster-whisper](https://github.com/SYSTRAN/faster-whisper) (MIT), [Unsloth](https://github.com/unslothai/unsloth)
(Apache 2.0), [TRL](https://github.com/huggingface/trl), [PEFT](https://github.com/huggingface/peft),
[Datasets](https://github.com/huggingface/datasets) and [safetensors](https://github.com/huggingface/safetensors)
(all Apache 2.0), and [llama.cpp](https://github.com/ggml-org/llama.cpp) with its `gguf` package (MIT).

## Models

| Model | Used for | How it arrives | License |
|---|---|---|---|
| MediaPipe [selfie segmenter and face landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter) | local matte, thumbnail face picks | fetched on first use from Google's storage | Apache 2.0 per Google's model cards |
| [U²-Net](https://github.com/xuebinqin/U-2-Net) (through rembg) | still cutouts | rembg fetches it on first use | Apache 2.0 |
| wav2vec 2.0 base 960h (torchaudio's `WAV2VEC2_ASR_BASE_960H`, from [fairseq](https://github.com/facebookresearch/fairseq)) | timing every word for the um cut | torchaudio fetches it on first use | MIT (fairseq) |
| [SpeechBrain ECAPA speaker model](https://huggingface.co/speechbrain/spkrec-ecapa-voxceleb) | voice prints | fetched on first use | Apache 2.0 |
| RNNoise model `bd.rnnn` from [rnnoise-models](https://github.com/GregorR/rnnoise-models) | noise reduction through ffmpeg's `arnndn` | fetched by `--install` | the repository states the models are not subject to copyright; [RNNoise](https://github.com/xiph/rnnoise) itself is BSD 3 Clause |
| [Whisper](https://github.com/openai/whisper) | transcription on your own machine (faster-whisper, whisper.cpp) | brought by you | MIT |
| [Qwen3 14B](https://huggingface.co/Qwen/Qwen3-14B), as [Unsloth's 4 bit build](https://huggingface.co/unsloth/Qwen3-14B-unsloth-bnb-4bit) | default base of the writing model (any Unsloth model id works) | downloaded when you train | Apache 2.0 |
| [SAM 3](https://github.com/facebookresearch/sam3) (Meta) | the video and still matte on a GPU box | brought by you into your own ComfyUI | [SAM License](https://github.com/facebookresearch/sam3/blob/main/LICENSE), see below |
| [Z-Image Turbo](https://huggingface.co/Tongyi-MAI/Z-Image-Turbo) and its Qwen3 4B text encoder | painted backgrounds | brought by you into ComfyUI | Apache 2.0 |
| [Qwen-Image-Edit](https://huggingface.co/Qwen/Qwen-Image-Edit) | the empty room plate | brought by you into ComfyUI | Apache 2.0 (check the card of the exact checkpoint you load) |
| [CorridorKey](https://github.com/nikopueringer/CorridorKey) (Corridor Digital) | optional cleaner hair edges | brought by you | see below |

**SAM 3 is not open source in the usual sense.** Meta's SAM License is royalty free but carries conditions: access to
the checkpoints is requested on Hugging Face, uses such as military, weapons and other trade controlled end uses are
prohibited, anyone redistributing it must include the agreement, and Meta can change the terms. Publicist never
downloads or ships SAM 3; it only calls the ComfyUI you point it at. Read the license before you load it. Without a
GPU box, MediaPipe and rembg do the cutouts instead.

**CorridorKey: bring your own, never bundled.** The open CorridorKey model is under Corridor Digital's own license, a
variation of CC BY-NC-SA 4.0: you may use what it produces in commercial work, but you may not resell the tool or
offer it as a paid API, and building it into a commercial product needs an agreement with Corridor. CorridorKey 2 is
sold by Corridor separately. Publicist only runs a CorridorKey you installed (`CORRIDORKEY_PYTHON`,
`CORRIDORKEY_MODELS`); it is off unless you set those.

## Fonts

All from [Google Fonts](https://fonts.google.com), fetched when a page or video renders (or saved once with
`modules/studio/fetch-fonts.mjs`), never committed.

| Fonts | License |
|---|---|
| Fraunces, Montserrat, Inter, Anton, Geist, Geist Mono, Bricolage Grotesque, Space Mono, Figtree, Bebas Neue, Oswald, Playfair Display, Poppins | [SIL Open Font License 1.1](https://openfontlicense.org) |
| Permanent Marker | Apache 2.0 |

A brand can name any other Google Fonts family; it carries its own license.

## Tools you install

| Tool | Used for | License |
|---|---|---|
| [Claude Code](https://claude.com/claude-code) | runs every command | Anthropic's commercial terms |
| [Node.js](https://nodejs.org) 20 or newer | the scripts | MIT |
| [Python](https://www.python.org) 3.11 or newer | the Python tools | PSF License |
| [FFmpeg](https://ffmpeg.org) | every cut, encode and loudness pass | LGPL 2.1 or later (GPL for some builds) |
| [yt-dlp](https://github.com/yt-dlp/yt-dlp) | captions and public video info for research | Unlicense |
| [gitleaks](https://github.com/gitleaks/gitleaks) | the key check in `scripts/check-clean.mjs` | MIT |
| [Google Workspace CLI](https://github.com/googleworkspace/cli) (`gws`, optional) | Drive archive, script Docs | Apache 2.0 |
| [ComfyUI](https://github.com/comfyanonymous/ComfyUI) (optional, on a GPU box) | SAM 3, Z-Image, Qwen-Image-Edit | GPL 3.0 (reached over HTTP, not bundled) |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) (optional) | free local transcription | MIT |

## Services (your own accounts, under their own terms)

Every outside service is optional except Claude Code and OpenAI for a first run, and each is used only with your own
key. What each one receives is listed in the README under "What it sends where".
[Anthropic](https://www.anthropic.com) (through Claude Code), [OpenAI](https://openai.com/policies),
[Groq](https://groq.com), [Google Gemini API](https://ai.google.dev/gemini-api/terms),
[Perplexity API](https://www.perplexity.ai), [ElevenLabs](https://elevenlabs.io/terms-of-use),
[Buffer](https://buffer.com/legal), [Supabase](https://supabase.com), [Beehiiv](https://www.beehiiv.com),
[ManyChat](https://manychat.com), [Meta Instagram Graph API](https://developers.facebook.com/docs/instagram-platform),
[YouTube Data API](https://developers.google.com/youtube/v3), [Google Drive and Docs](https://workspace.google.com),
[Captivate](https://www.captivate.fm), [Riverside](https://riverside.com), [Vimeo](https://developer.vimeo.com),
[Apify](https://apify.com), [vidIQ](https://vidiq.com), [OpenSEO](https://github.com/every-app/open-seo),
[PostHog](https://posthog.com), [Pushover](https://pushover.net), [ntfy](https://ntfy.sh).

## Ideas

- **BM25** (Robertson and Spärck Jones) finds the person's own passages on the same topic for the voice checker.
- **QLoRA** (Dettmers et al., 2023) is how the writing model is trained on a single 24 GB card.
- **Instagram trial reels** and **Meta's Reels safe zone** shape the trial loop and the designed reels.
- **Outlier search**, the habit of studying videos that beat their creator's usual views by a wide margin, is the
  start of the Outlier Remix method in `rules.md`.

Publicist was built by Ryan Frasier ([@alldread](https://github.com/alldread)), first to run Roland Frasier's
content.
