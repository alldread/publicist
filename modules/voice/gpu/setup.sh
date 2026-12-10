#!/bin/sh
# setup.sh: the training and serving environment on a Linux GPU box (one NVIDIA card, 24 GB). Run once.
# Everything lands inside VOICE_ROOT (this folder): venv/, cache/. Undo: delete the folder.
set -e
ROOT="${VOICE_ROOT:-$(cd "$(dirname "$0")" && pwd)}"
export HF_HOME="$ROOT/cache/huggingface" PIP_CACHE_DIR="$ROOT/cache/pip"
mkdir -p "$ROOT/cache" "$ROOT/data" "$ROOT/out"
[ -d "$ROOT/venv" ] || python3 -m venv "$ROOT/venv"
PY="$ROOT/venv/bin/python"
"$PY" -m pip install -q --upgrade pip
"$PY" -m pip install -q torch==2.8.0 --index-url https://download.pytorch.org/whl/cu128
"$PY" -m pip install -q unsloth unsloth_zoo bitsandbytes trl peft datasets accelerate sentencepiece protobuf hf_transfer gguf
"$PY" -c "import torch; print('torch', torch.__version__, 'cuda', torch.cuda.is_available())"
echo "setup done"
