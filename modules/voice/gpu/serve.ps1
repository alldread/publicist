# serve.ps1: run the writing model on 127.0.0.1 (port VOICE_PORT, default 8191). Two ways:
#   llama.cpp (fast, about 13 GB): set VOICE_LLAMA_SERVER to llama-server.exe and VOICE_BASE_GGUF to the base model GGUF
#     (for Qwen3-14B a Q6_K file); the adapter is out\voice-lora.gguf.
#   otherwise: serve-hf.py straight from out\lora (slower, no conversion).
# Refuses to start when the card is short of memory: it never fights another job.
$ErrorActionPreference = 'Continue'
$root = if ($env:VOICE_ROOT) { $env:VOICE_ROOT } else { $PSScriptRoot }
if (Test-Path "$root\settings.env") { Get-Content "$root\settings.env" | Where-Object { $_ -match '^[A-Z_]+=' } | ForEach-Object { $k, $v = $_ -split '=', 2; if (-not (Test-Path "env:$k")) { Set-Item "env:$k" $v } } }
$port = if ($env:VOICE_PORT) { $env:VOICE_PORT } else { '8191' }
function FreeMiB { [int]((nvidia-smi --query-gpu=memory.free --format=csv,noheader,nounits) | Select-Object -First 1) }
$free = FreeMiB
if ($free -lt 14000) {
  try { Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8188/free -ContentType 'application/json' -Body '{"unload_models":true,"free_memory":true}' | Out-Null } catch {}
  Start-Sleep 3; $free = FreeMiB
}
if ($free -lt 13000) { Write-Output "GPU busy: only $free MiB free, the writing model needs about 13000."; exit 2 }
if ($env:VOICE_LLAMA_SERVER -and $env:VOICE_BASE_GGUF -and (Test-Path "$root\out\voice-lora.gguf")) {
  & $env:VOICE_LLAMA_SERVER -m $env:VOICE_BASE_GGUF --lora "$root\out\voice-lora.gguf" -ngl 99 -c 8192 -np 1 --host 127.0.0.1 --port $port --flash-attn on --no-webui
} else {
  $env:VOICE_ROOT = $root; $env:HF_HOME = "$root\cache\huggingface"
  & "$root\venv\Scripts\python.exe" "$root\serve-hf.py" "$root\out\lora" $port
}
