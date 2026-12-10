#!/bin/bash
# visitor-followup-run.sh: the nightly visitor follow up PLAN for one brand.
#
# Usage: bash modules/funnel/visitor-followup-run.sh <client slug> [--dry-run]
#
# It only plans: it sorts new visitors into types and puts the confident ones on a review page.
# Nothing is sent. After the owner approves and submits the page, sending is a separate,
# deliberate step: node modules/funnel/visitor-followup.mjs send --review <dir> --client <slug>
# This script installs nothing; call it from your own scheduler if you want it nightly.
# Holds a lock, and alerts through lib/notify.mjs after the second failure in a row.

set -u
SLUG="${1:-}"
DRY=""
[ "${2:-}" = "--dry-run" ] && DRY="--dry-run"
if [ -z "$SLUG" ] || [ "$SLUG" = "--help" ] || [ "$SLUG" = "-h" ]; then
  sed -n 2,10p "$0" | sed 's/^# \{0,1\}//'
  exit 0
fi

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
CACHE="$(node -e "import(process.argv[1]).then(m => console.log(m.cacheDir(process.argv[2])))" "$ROOT/lib/env.mjs" "$SLUG")" || exit 1
DIR="$CACHE/funnel"
STATE="$DIR/visitor-run-state.json"
LOCK="$DIR/visitor-run.lock"
mkdir -p "$DIR"

state_get() { node -e "try{console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))[process.argv[2]]||0)}catch{console.log(0)}" "$STATE" "$1"; }
state_put() { node -e "const fs=require('fs');let s={};try{s=JSON.parse(fs.readFileSync(process.argv[1],'utf8'))}catch{};s[process.argv[2]]=Number(process.argv[3]);fs.writeFileSync(process.argv[1],JSON.stringify(s,null,2))" "$STATE" "$1" "$2"; }

if ! mkdir "$LOCK" 2>/dev/null; then
  age=$(( $(date +%s) - $(stat -f %m "$LOCK" 2>/dev/null || stat -c %Y "$LOCK" 2>/dev/null || echo 0) ))
  if [ "$age" -lt 7200 ]; then echo "[visitors] another run is going. Exiting."; exit 0; fi
  rmdir "$LOCK" 2>/dev/null; mkdir "$LOCK" 2>/dev/null || exit 0
fi
trap 'rmdir "$LOCK" 2>/dev/null' EXIT

echo "[visitors] plan $(date) client=$SLUG ${DRY}"
node "$HERE/visitor-followup.mjs" plan --client "$SLUG" $DRY
rc=$?
[ -n "$DRY" ] && exit $rc
# 2 means not set up yet (no personas file): nothing to plan, not a failure.
[ $rc -eq 2 ] && { echo "[visitors] not set up yet, skipped"; exit 0; }

if [ $rc -ne 0 ]; then
  fails=$(( $(state_get consecutiveFailures) + 1 ))
  state_put consecutiveFailures "$fails"
  if [ "$fails" -ge 2 ]; then
    node "$ROOT/lib/notify.mjs" "Visitor follow up failed" "The visitor plan for $SLUG failed $fails times in a row. Run: bash modules/funnel/visitor-followup-run.sh $SLUG"
  fi
  exit 1
fi
state_put consecutiveFailures 0
