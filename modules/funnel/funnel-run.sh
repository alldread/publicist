#!/bin/bash

set -u
SLUG="${1:-}"
DRY=""
[ "${2:-}" = "--dry-run" ] && DRY="--dry-run"
if [ -z "$SLUG" ] || [ "$SLUG" = "--help" ] || [ "$SLUG" = "-h" ]; then
  sed -n 2,13p "$0" | sed 's/^# \{0,1\}//'
  exit 0
fi

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
CACHE="$(node -e "import(process.argv[1]).then(m => console.log(m.cacheDir(process.argv[2])))" "$ROOT/lib/env.mjs" "$SLUG")" || exit 1
DIR="$CACHE/funnel"
STATE="$DIR/run-state.json"
LOCK="$DIR/run.lock"
mkdir -p "$DIR"

state_get() { node -e "try{console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))[process.argv[2]]||0)}catch{console.log(0)}" "$STATE" "$1"; }
state_put() { node -e "const fs=require('fs');let s={};try{s=JSON.parse(fs.readFileSync(process.argv[1],'utf8'))}catch{};s[process.argv[2]]=Number(process.argv[3]);fs.writeFileSync(process.argv[1],JSON.stringify(s,null,2))" "$STATE" "$1" "$2"; }

echo "[funnel] start $(date) client=$SLUG ${DRY}"

if [ -z "$DRY" ] && [ -z "${FUNNEL_FORCE:-}" ]; then
  last=$(state_get lastSuccess); now=$(date +%s)
  if [ $((now - last)) -lt 72000 ]; then
    echo "[funnel] ran $(((now - last) / 3600))h ago, not due yet."
    exit 0
  fi
fi

if ! mkdir "$LOCK" 2>/dev/null; then
  age=$(( $(date +%s) - $(stat -f %m "$LOCK" 2>/dev/null || stat -c %Y "$LOCK" 2>/dev/null || echo 0) ))
  if [ "$age" -lt 7200 ]; then echo "[funnel] another run is going. Exiting."; exit 0; fi
  rmdir "$LOCK" 2>/dev/null; mkdir "$LOCK" 2>/dev/null || exit 0
fi
trap 'rmdir "$LOCK" 2>/dev/null' EXIT

node "$HERE/ig-metrics.mjs" all --client "$SLUG" $DRY
ig=$?
node "$HERE/funnel-state.mjs" run --client "$SLUG" $DRY
st=$?

[ -n "$DRY" ] && { echo "[funnel] dry run done (instagram exit $ig, report exit $st)"; exit 0; }

if [ $st -ne 0 ]; then
  fails=$(( $(state_get consecutiveFailures) + 1 ))
  state_put consecutiveFailures "$fails"
  echo "[funnel] report step failed ($fails in a row)"
  if [ "$fails" -ge 2 ]; then
    node "$ROOT/lib/notify.mjs" "Funnel job failed" "The nightly funnel for $SLUG failed $fails times in a row. Run: bash modules/funnel/funnel-run.sh $SLUG"
  fi
  exit 1
fi

state_put consecutiveFailures 0
state_put lastSuccess "$(date +%s)"
if [ $ig -ne 0 ]; then echo "[funnel] done, Instagram partial (exit $ig)"; exit 3; fi
echo "[funnel] done $(date)"
