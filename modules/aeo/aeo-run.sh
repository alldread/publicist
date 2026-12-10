#!/bin/bash
# aeo-run.sh: the AI answers check for one brand, safe to call as often as you like.
#
#   modules/aeo/aeo-run.sh <slug>            run the check if the last one is older than AEO_EVERY_HOURS (default 160, about weekly)
#   modules/aeo/aeo-run.sh <slug> --force    run it now
#   modules/aeo/aeo-run.sh <slug> --dry-run  say what it would ask, spend nothing
#
# Steps: ask a third of the questions (run), grade the answers (judge --log), write the report,
# and read the OpenSEO tracker when one is set up. It runs on a "due" model instead of a strict
# clock, so a missed day catches up by itself. This script installs nothing: hook it to your own
# scheduler (cron, launchd, a Claude Code routine) if you want it to run unattended.
#
# State and log: <cache>/<slug>/aeo/run-state.json and run.log. Failures go through lib/notify.mjs.
set -uo pipefail
SLUG="${1:-}"
if [ -z "$SLUG" ] || [ "$SLUG" = "--help" ] || [ "$SLUG" = "-h" ]; then sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0; fi
shift
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
# the same cache folder the scripts use (it may be set in the env file, so ask lib/env.mjs)
DIR="$(node --input-type=module -e "import { cacheDir } from '$ROOT/lib/env.mjs'; console.log(cacheDir(process.argv[1]))" "$SLUG")/aeo"
STATE="$DIR/run-state.json"
LOG="$DIR/run.log"
EVERY_HOURS="${AEO_EVERY_HOURS:-160}"
log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $1" | tee -a "$LOG"; }

if [[ " $* " == *" --dry-run "* ]]; then
  node "$HERE/aeo-check.mjs" run --client "$SLUG" --dry-run
  exit $?
fi

mkdir -p "$DIR"
LOCK="$DIR/run.lock"
if ! mkdir "$LOCK" 2>/dev/null; then log "skip: another run holds the lock ($LOCK)"; exit 0; fi
trap 'rmdir "$LOCK" 2>/dev/null' EXIT

now=$(date +%s)
last=$(node -e "try{console.log(JSON.parse(require('fs').readFileSync('$STATE','utf8')).last_check||0)}catch{console.log(0)}")
if [[ " $* " != *" --force "* ]] && (( now - last < EVERY_HOURS * 3600 )); then
  log "not due: last check $(( (now - last) / 3600 ))h ago (every ${EVERY_HOURS}h)"
  exit 0
fi

log "check: starting for $SLUG"
if node "$HERE/aeo-check.mjs" run --client "$SLUG" >> "$LOG" 2>&1 \
   && node "$HERE/aeo-check.mjs" judge --log --label "scheduled check" --client "$SLUG" >> "$LOG" 2>&1; then
  node -e "require('fs').writeFileSync('$STATE', JSON.stringify({ last_check: $now }))"
  node "$HERE/aeo-check.mjs" tracker --client "$SLUG" >> "$LOG" 2>&1 || log "tracker read skipped (optional)"
  node "$HERE/aeo-check.mjs" report --client "$SLUG" >> "$LOG" 2>&1 || log "report failed (see above)"
  log "check: done"
else
  log "check: FAILED (see above)"
  node "$ROOT/lib/notify.mjs" "AI answers check failed" "Brand $SLUG. See $LOG" >/dev/null 2>&1 || true
  exit 1
fi
