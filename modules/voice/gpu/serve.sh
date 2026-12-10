#!/bin/sh
ROOT="${VOICE_ROOT:-$(cd "$(dirname "$0")" && pwd)}"
if [ -f "$ROOT/settings.env" ]; then set -a; . "$ROOT/settings.env"; set +a; fi
PORT="${VOICE_PORT:-8191}"
if [ -n "${VOICE_LLAMA_SERVER:-}" ] && [ -n "${VOICE_BASE_GGUF:-}" ] && [ -f "$ROOT/out/voice-lora.gguf" ]; then
  exec "$VOICE_LLAMA_SERVER" -m "$VOICE_BASE_GGUF" --lora "$ROOT/out/voice-lora.gguf" -ngl 99 -c 8192 -np 1 --host 127.0.0.1 --port "$PORT" --flash-attn on --no-webui
fi
export VOICE_ROOT="$ROOT" HF_HOME="$ROOT/cache/huggingface"
exec "$ROOT/venv/bin/python" "$ROOT/train.py" serve "$ROOT/out/lora" "$PORT"
