# run-train.ps1: train, then the perplexity check and the llama.cpp adapter. Started detached by train.mjs start
# (a process of its own, so it survives the ssh session). Progress: out\status.txt and out\train.log.
$ErrorActionPreference = 'Continue'
$root = if ($env:VOICE_ROOT) { $env:VOICE_ROOT } else { $PSScriptRoot }
if (Test-Path "$root\settings.env") { Get-Content "$root\settings.env" | Where-Object { $_ -match '^[A-Z_]+=' } | ForEach-Object { $k, $v = $_ -split '=', 2; if (-not (Test-Path "env:$k")) { Set-Item "env:$k" $v } } }
$env:VOICE_ROOT = $root
$env:HF_HOME = "$root\cache\huggingface"; $env:TEMP = "$root\cache\tmp"; $env:TMP = "$root\cache\tmp"
$env:TRITON_CACHE_DIR = "$root\cache\triton"; $env:TORCHINDUCTOR_CACHE_DIR = "$root\cache\torchinductor"
$env:UNSLOTH_CACHE_DIR = "$root\cache\unsloth"; $env:PYTHONIOENCODING = 'utf-8'; $env:PYTHONUNBUFFERED = '1'
New-Item -ItemType Directory -Force "$root\out" | Out-Null
"start $(Get-Date -Format o)" | Out-File "$root\out\status.txt"
# an idle ComfyUI keeps models in video memory; ask it to let go (it keeps running)
try { Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8188/free -ContentType 'application/json' -Body '{"unload_models":true,"free_memory":true}' | Out-Null } catch {}
Set-Location $root
& "$root\venv\Scripts\python.exe" "$root\train.py" *> "$root\out\train.log"
"train exit $LASTEXITCODE $(Get-Date -Format o)" | Out-File -Append "$root\out\status.txt"
if ((Test-Path "$root\out\lora\adapter_model.safetensors") -and (Test-Path "$root\data\ppl-input.jsonl")) {
  & "$root\venv\Scripts\python.exe" "$root\ppl.py" *> "$root\out\ppl.log"
  $arch = if ($env:VOICE_GGUF_ARCH) { $env:VOICE_GGUF_ARCH } else { 'qwen3' }
  & "$root\venv\Scripts\python.exe" "$root\lora2gguf.py" "$root\out\lora" "$root\out\voice-lora.gguf" --arch $arch *> "$root\out\convert.log"
}
"all done" | Out-File -Append "$root\out\status.txt"
