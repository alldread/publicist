#!/usr/bin/env bash
# demo.sh: render the example brand's batch offline (one carousel, one designed text reel, one still)
# and leave everything in a temp folder, never in the repo.
#
#   bash modules/design/demo.sh [outDir]
#
# Needs: node, the root `npm install` (Playwright), `npx playwright install chromium` once, ffmpeg.
# The fonts are fetched from Google Fonts on the first run (the only network use) and cached.
# The cold read is skipped here (it needs a fresh reader); see docs/design.md.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
OUT="${1:-$(mktemp -d "${TMPDIR:-/tmp}/sm-design-demo.XXXXXX")}"
mkdir -p "$OUT"

cp "$HERE/examples/concepts.json" "$OUT/"
node "$HERE/examples/art.mjs" "$OUT"                                   # the drawings, written from code
node "$HERE/fonts.mjs" fetch --client example                          # brand fonts into the cache (once)
node "$HERE/build.mjs" "$OUT" --client example                         # concepts.json -> index.html
node "$HERE/lint.mjs" "$OUT" --client example --no-cold-read           # the words, the page, the browser checks
node "$ROOT/scripts/caption-lint.mjs" "$OUT/concepts.json" --client example
node "$ROOT/scripts/ig-render.mjs" "$OUT/index.html" --client example  # PNG and MP4, plus spill, floor and safe zone checks
for mp4 in "$OUT"/render/*.mp4; do node "$HERE/frames.mjs" "$mp4"; done   # contact sheet per reel, safe zone shaded
node "$HERE/phone.mjs" "$OUT/render"                                   # 390 wide previews with the grid and safe zone guides
node "$HERE/bundle.mjs" "$OUT" --zip                                   # per post folders, captions, alt text, gate cards

echo
echo "Done. Look at these before anything else:"
echo "  $OUT/render/*-phone.png        (phone size, with guides)"
echo "  $OUT/render/*-sheet.png        (every reel as one picture)"
echo "  $OUT/bundle/                   (what gets handed over)"
