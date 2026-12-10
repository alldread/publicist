#!/bin/bash

set -u
SLUG="${1:-}"
if [ -z "$SLUG" ] || [ "$SLUG" = "--help" ] || [ "$SLUG" = "-h" ]; then
  sed -n 2,9p "$0" | sed 's/^# \{0,1\}//'
  exit 0
fi

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
KEY() { node -e "import(process.argv[1]).then(m => console.log(m.getKey(process.argv[2], process.argv[3])))" "$ROOT/lib/env.mjs" "$1" "$2"; }
MODEL="$(KEY PUBLICIST_MODEL opus)"
[ -n "$MODEL" ] || MODEL=opus
CLAUDE="$(KEY CLAUDE_BIN claude)"
command -v "$CLAUDE" >/dev/null 2>&1 || { echo "[visitors-refresh] the claude command was not found (set CLAUDE_BIN)"; exit 1; }

PROMPT="$(awk 'NR==1 && /^---$/ {fm=1; next} fm && /^---$/ {fm=0; next} !fm' "$ROOT/commands/visitors.md")"
PROMPT="${PROMPT//\$ARGUMENTS/$SLUG}"
PROMPT="${PROMPT//\$\{CLAUDE_PLUGIN_ROOT\}/$ROOT}"

cd "$ROOT" || exit 1
CLAUDE_PLUGIN_ROOT="$ROOT" "$CLAUDE" -p "$PROMPT" --model "$MODEL" \
  --allowedTools "Read" "Grep" "Glob" "Write" \
    "Bash(node $HERE/visitors-refresh.mjs:*)" "Bash(node \"$HERE/visitors-refresh.mjs\":*)" \
    "Bash(node $HERE/links.mjs:*)" "Bash(node \"$HERE/links.mjs\":*)" \
    "Bash(node $ROOT/lib/notify.mjs:*)" "Bash(node \"$ROOT/lib/notify.mjs\":*)"
