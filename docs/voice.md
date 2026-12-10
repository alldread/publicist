# Voice

Two things that make content sound like the person behind the brand:

1. **Their written voice.** A writing model trained on their own words rewrites any script, caption or post into
   the way they actually talk. A checker reads every paragraph against their real words and blocks anything
   invented.
2. **Their spoken voice.** ElevenLabs reads a finished script in their cloned voice, for mock videos and voiceovers.

You can use the first one on day one without training anything: with no trained model, Claude writes from the
brand's `voice.md` and the same fact lock and checker run on what it writes. Training makes it sound more like them;
the checker makes either one safe.

## How the checker stops invented facts

Every rewrite goes through two locks before you see it.

- **The fact lock (no AI involved).** Every number, amount, percentage, name and company in the input is listed, and
  the rewrite must say the same ones. "$2M" and "two million dollars" match; "$2M" and "$3M" do not. A new number, a
  new name or a dropped one means the paragraph is written again (three tries, cooler each time). If it still
  fails, the original paragraph is kept and the report says why. Editor cues and graphics lines pass through byte
  for byte; when the rewrite moves the words a graphic hangs on, the graphic moves with the words.
- **The checker (Claude reading).** Each paragraph is judged next to the person's real words on the same topic
  (found with a word statistics search over their passages) and the voice method. It answers: does this sound like
  them, is anything stated that the input did not say, does it break a house rule (banned phrases, dashes, anything
  in `voice.house_rules`). A failing paragraph gets the smallest fix and is judged again, up to four rounds. A
  paragraph the checker could not judge (Claude down, a timeout) is reported as "not checked", never as passed.

The report (`<file>.check.json`) lists every paragraph: rewritten, fixed in round N, or kept as written, with the
reasons. The method behind all of this is in `modules/voice/rules/method.md`.

## What it needs

**To rewrite (no training):** Node.js 20+, the Claude command line tool signed in, and a `voice.md` in the brand
folder. Cost: your Claude plan.

**To train the writing model:**

- **Their words.** Long stretches of them talking or writing (45 seconds or 120 words or more at a time), from:
  text you drop in the brand's `voice-corpus/` folder, the podcast catalog's speaker labelled transcripts, the
  footage library's transcripts their voice print confirms, or any audio run through `corpus.mjs audio` (mixed
  audio, kept by voice print) or `corpus.mjs tracks` (separate mic tracks, kept where their mic is the loud one).
  - Under 40,000 words (about 4 hours of them talking): do not train yet; use the Claude writer.
  - 100,000 words (about 10 hours): a good model.
  - 300,000+ words (30 hours and up): the best results. The model this was built from used about 38 hours.
- **A GPU with 24 GB of video memory** (an RTX 3090 or 4090 class card), on this computer or a Windows or Linux box
  you reach over ssh (`GPU_HOST`, `GPU_HOST_OS`, `GPU_WORKDIR` in the env file; see `lib/gpu.mjs`).
- **Python on the box.** `train.mjs setup` builds the environment there (`modules/voice/gpu/requirements-gpu.txt`:
  torch, Unsloth, TRL, PEFT, about 10 GB of downloads including the base model).
- **For the voice print** (optional, to sort their voice from others): Python on this computer with
  `modules/voice/requirements.txt` (SpeechBrain, CPU is fine; the speaker model is about 80 MB, downloaded once).

**Costs**

| Step | Cost |
|---|---|
| Transcribing audio (OpenAI whisper-1) | about $0.36 an hour of audio (Groq: about $0.04 an hour; local whisper.cpp: free) |
| Training pairs (`corpus.mjs pairs`, OpenAI gpt-4.1-mini) | about $1.50 per 2,000 passages; capped at $15 unless you raise `--cap`. Without an OpenAI key, Claude makes them on your plan |
| Training | your own electricity: about 45 minutes for 38 hours of speech on a 24 GB card (2 epochs, rank 32 QLoRA on Qwen3-14B); about an hour for half again as much data |
| Serving | your own card, about 13 GB of video memory while it is up |
| ElevenLabs (spoken voice) | your ElevenLabs plan, billed by character (a 10 minute script is about 9,000 characters) |

## How to run it

Every command takes `--client <slug>`. `$PLUGIN` is the plugin folder.

**Rewrite a script in their voice (works today):**

```
node "$PLUGIN/modules/voice/voice.mjs" status --client <slug>
node "$PLUGIN/modules/voice/voice.mjs" revoice script.md --client <slug>
```

**Build the training data:**

```
node "$PLUGIN/modules/voice/corpus.mjs" collect --client <slug>          # cut their words into passages, hold some out
node "$PLUGIN/modules/voice/corpus.mjs" stats --client <slug>            # is it enough?
node "$PLUGIN/modules/voice/corpus.mjs" pairs --dry-run --client <slug>  # what the pairs will cost
node "$PLUGIN/modules/voice/corpus.mjs" pairs --client <slug>
node "$PLUGIN/modules/voice/corpus.mjs" dataset --client <slug>
```

Optional, to add audio that has other people in it: first make a voice print from two or more clean clips of them
alone (`python modules/voice/speaker.py enroll --wav a.wav --wav b.wav --out ~/.cache/social-machine/<slug>/voice/voiceprint.json`,
16 kHz mono wavs), then `corpus.mjs audio <files...>` (mixed) or `corpus.mjs tracks --mine me.wav --others guest.wav`.

**Train and serve on the GPU box:**

```
node "$PLUGIN/modules/voice/train.mjs" plan --client <slug>     # where, how long, how much memory
node "$PLUGIN/modules/voice/train.mjs" setup --client <slug>    # once
node "$PLUGIN/modules/voice/train.mjs" push --client <slug>
node "$PLUGIN/modules/voice/train.mjs" start --client <slug>    # refuses if the card is busy; never stops another job
node "$PLUGIN/modules/voice/train.mjs" status --client <slug>   # until it says "all done"
node "$PLUGIN/modules/voice/train.mjs" fetch --client <slug>    # the loss and the perplexity check
node "$PLUGIN/modules/voice/train.mjs" serve --client <slug>    # prints VOICE_MODEL_URL=... for the env file
node "$PLUGIN/modules/voice/train.mjs" stop --client <slug>     # frees the card
```

**Serving, in general.** The writer only needs a URL in `VOICE_MODEL_URL`. Anything that answers there works:

- `train.mjs serve` (llama.cpp's `llama-server` with the adapter when `VOICE_LLAMA_SERVER` and `VOICE_BASE_GGUF` are
  set on the box, else `serve-hf.py` straight from the adapter). Both answer `GET /health` and `POST /completion`.
- Any OpenAI style server (vLLM, LM Studio, Ollama's OpenAI endpoint) with the adapter merged in: set
  `VOICE_MODEL_API=chat` and `VOICE_MODEL_NAME`. It must apply the same chat template the model was trained with.
- A model on another machine is fine as long as this computer can reach the URL (an ssh tunnel is what `serve`
  sets up). When the URL does not answer, the writer falls back to Claude and says so.

The base model is a setting (`voice.writing_model.base_model`, any Unsloth model id). Qwen3-14B is the default
because it trained and served well on one 24 GB card; a smaller model (8B) trains faster and sounds a little less
like them. Change `template` and `gguf_arch` with it.

**Their spoken voice (ElevenLabs):**

```
node "$PLUGIN/modules/voice/speak.mjs" --client <slug> --file script.md --dry-run      # pieces and character count, nothing sent
node "$PLUGIN/modules/voice/speak.mjs" --client <slug> --file script.md --out voice.mp3
```

It needs `ELEVENLABS_API_KEY` and the brand's voice id in the env variable named by `voice.elevenlabs.voice_id_env`.
Headings and cue lines are dropped, money is said in words, and long scripts are read in pieces stitched so the
read flows as one.

## What to check by eye

- **After `collect`:** open a few lines of `passages.jsonl`. Every passage should be only them, in their words. A
  host's question or a guest's answer in there means the speaker label or the voice print needs fixing.
- **After `pairs`:** read three drafts next to their passages. The draft should have the same facts in tidy plain
  English; if a draft added a fact, raise it before training.
- **After training:** `train.mjs fetch` prints the perplexity on held out words: trained should be clearly lower
  than base. Then run the blind test: `blind.mjs select`, `blind.mjs gen`, `blind.mjs quiz`, and give `quiz.md` to
  someone who knows them. If they cannot reliably pick the real words out, the model is ready. `blind.mjs metrics`
  backs that up with numbers.
- **Every rewrite:** read the `.check.json`. Paragraphs "kept as written" are fine to ship as they are; a
  paragraph "not checked" needs your eyes before it goes out.
- **Spoken voice:** listen to the first and last piece of a long read for a change in tone at the seams.
