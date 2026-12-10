# setup.ps1: the training and serving environment on a Windows GPU box (one NVIDIA card, 24 GB). Run once.
# Everything lands inside VOICE_ROOT (this folder): venv\, cache\. Needs uv (https://docs.astral.sh/uv/) or Python 3.11.
# Undo: delete the folder.
$ErrorActionPreference = 'Continue'
$root = if ($env:VOICE_ROOT) { $env:VOICE_ROOT } else { $PSScriptRoot }
$env:HF_HOME = "$root\cache\huggingface"; $env:PIP_CACHE_DIR = "$root\cache\pip"; $env:UV_CACHE_DIR = "$root\cache\uv"
$env:TEMP = "$root\cache\tmp"; $env:TMP = "$root\cache\tmp"; $env:TRITON_CACHE_DIR = "$root\cache\triton"
New-Item -ItemType Directory -Force "$root\cache\tmp", "$root\data", "$root\out" | Out-Null
$uv = (Get-Command uv -ErrorAction SilentlyContinue).Source
if (-not (Test-Path "$root\venv")) { if ($uv) { & $uv venv --python 3.11 "$root\venv" } else { python -m venv "$root\venv" } }
$py = "$root\venv\Scripts\python.exe"
if ($uv) {
  & $uv pip install --python $py torch==2.8.0 --index-url https://download.pytorch.org/whl/cu128
  & $uv pip install --python $py "unsloth[windows]" unsloth_zoo bitsandbytes triton-windows trl peft datasets accelerate sentencepiece protobuf hf_transfer gguf --extra-index-url https://download.pytorch.org/whl/cu128 --index-strategy unsafe-best-match
} else {
  & $py -m pip install torch==2.8.0 --index-url https://download.pytorch.org/whl/cu128
  & $py -m pip install "unsloth[windows]" unsloth_zoo bitsandbytes triton-windows trl peft datasets accelerate sentencepiece protobuf hf_transfer gguf
}
& $py -c "import torch; print('torch', torch.__version__, 'cuda', torch.cuda.is_available())"
"setup done"
