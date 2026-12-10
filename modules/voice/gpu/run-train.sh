#!/bin/sh
ROOT="${VOICE_ROOT:-$(cd "$(dirname "$0")" && pwd)}"
if [ -f "$ROOT/settings.env" ]; then set -a; . "$ROOT/settings.env"; set +a; fi
export VOICE_ROOT="$ROOT" HF_HOME="$ROOT/cache/huggingface" PYTHONUNBUFFERED=1
mkdir -p "$ROOT/out"
echo "start $(date -u +%FT%TZ)" > "$ROOT/out/status.txt"
"$ROOT/venv/bin/python" "$ROOT/train.py" > "$ROOT/out/train.log" 2>&1
echo "train exit $? $(date -u +%FT%TZ)" >> "$ROOT/out/status.txt"
if [ -f "$ROOT/out/lora/adapter_model.safetensors" ] && [ -f "$ROOT/data/ppl-input.jsonl" ]; then
  "$ROOT/venv/bin/python" "$ROOT/train.py" ppl > "$ROOT/out/ppl.log" 2>&1
  "$ROOT/venv/bin/python" "$ROOT/train.py" gguf "$ROOT/out/lora" "$ROOT/out/voice-lora.gguf" --arch "${VOICE_GGUF_ARCH:-qwen3}" > "$ROOT/out/convert.log" 2>&1
fi
echo "all done" >> "$ROOT/out/status.txt"
