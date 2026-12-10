#!/bin/bash
# search-run.sh: one entry point for the search jobs of one brand, safe to call from any scheduler.
#
#   modules/search/search-run.sh <slug> articles [--dry-run]   one articles round: pick, draft, check, stage a review (never publishes)
#   modules/search/search-run.sh <slug> state [--dry-run]      search numbers, the AEO tracker read and the brief
#   modules/search/search-run.sh <slug> yt-desc [--dry-run]    plan YouTube description links and answer blocks (opens reviews, writes nothing)
#   modules/search/search-run.sh <slug> episodes [--dry-run]   write the next episode articles and stage them for review
#   modules/search/search-run.sh <slug> ranks [--dry-run]      the monthly rank check (SPENDS OpenSEO credits unless --dry-run)
#
# This script installs nothing: hook it to cron, launchd or a Claude Code routine yourself if you want
# it unattended. Every outbound step still waits for a human yes on a review page.
# Log: <cache>/<slug>/search/run.log. A failure is sent through lib/notify.mjs.
set -uo pipefail
SLUG="${1:-}"; JOB="${2:-}"
if [ -z "$SLUG" ] || [ -z "$JOB" ] || [ "$SLUG" = "--help" ] || [ "$SLUG" = "-h" ]; then sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0; fi
shift 2
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
DIR="$(node --input-type=module -e "import { cacheDir } from '$ROOT/lib/env.mjs'; console.log(cacheDir(process.argv[1]))" "$SLUG")/search"
mkdir -p "$DIR"
LOG="$DIR/run.log"
log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $1" | tee -a "$LOG"; }
LOCK="$DIR/run-$JOB.lock"
if ! mkdir "$LOCK" 2>/dev/null; then log "skip $JOB: another run holds the lock ($LOCK)"; exit 0; fi
trap 'rmdir "$LOCK" 2>/dev/null' EXIT

case "$JOB" in
  articles) CMD=(node "$HERE/articles-engine.mjs" run --client "$SLUG" "$@") ;;
  state)    CMD=(node "$HERE/search-state.mjs" run --client "$SLUG" "$@") ;;
  yt-desc)  CMD=(sh -c 'node "$0/yt-desc-links.mjs" --client "$1" "${@:2}" && node "$0/yt-desc-answers.mjs" --client "$1" "${@:2}"' "$HERE" "$SLUG" "$@") ;;
  episodes) CMD=(sh -c 'node "$0/episode-articles.mjs" write --next "${EPISODE_BATCH:-3}" --client "$1" "${@:2}" && node "$0/episode-articles.mjs" stage --client "$1" "${@:2}"' "$HERE" "$SLUG" "$@") ;;
  ranks)    CMD=(node "$HERE/rank-check-monthly.mjs" --client "$SLUG" "$@") ;;
  *) echo "unknown job $JOB (articles, state, yt-desc, episodes, ranks)"; exit 1 ;;
esac

log "start $JOB $*"
if "${CMD[@]}" >>"$LOG" 2>&1; then log "done $JOB"; exit 0; fi
code=$?
log "FAILED $JOB (exit $code)"
node --input-type=module -e "import { notify } from '$ROOT/lib/notify.mjs'; await notify({ title: 'Search job failed', body: process.argv[1], kind: 'failed' })" "$SLUG $JOB failed (exit $code). Log: $LOG" || true
exit "$code"
