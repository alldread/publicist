#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
STUDIO="$ROOT/modules/studio"
CLIENT=""
KEEP=0
while [ $# -gt 0 ]; do
  case "$1" in
    --client) CLIENT="$2"; shift 2 ;;
    --keep) KEEP=1; shift ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 1 ;;
  esac
done
FFMPEG="${FFMPEG_PATH:-ffmpeg}"
command -v "$FFMPEG" >/dev/null || { echo "ffmpeg is not installed" >&2; exit 1; }
[ -d "$STUDIO/node_modules/@remotion/renderer" ] || { echo "installing the studio (one time)..."; (cd "$STUDIO" && npm install --no-audit --no-fund); }

OUT="$(mktemp -d "${TMPDIR:-/tmp}/sm-demo.XXXXXX")"
LINE="Most lawns die in August because they get watered at night."
echo "demo folder: $OUT"

if command -v say >/dev/null 2>&1; then
  say -o "$OUT/voice.aiff" "$LINE"
  AUDIO=(-i "$OUT/voice.aiff")
else
  AUDIO=(-f lavfi -i "sine=frequency=220:sample_rate=48000:duration=6")
fi
"$FFMPEG" -y -loglevel error -f lavfi -i "testsrc2=size=1080x1920:rate=30:duration=6" "${AUDIO[@]}" \
  -filter_complex "[1:a]apad=whole_dur=6,atrim=0:6[a]" -map 0:v -map "[a]" -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest "$OUT/demo.base.mp4"

node - "$OUT" "$LINE" <<'JS'
const [dir, line] = process.argv.slice(2);
const words = line.split(' ').map((w, i) => ({ word: w, start: +(0.3 + i * 0.42).toFixed(2), end: +(0.68 + i * 0.42).toFixed(2) }));
const plan = { slug: 'demo', base: 'demo.base.mp4', duration: 6, fps: 30, size: [1080, 1920], look: 'fullframe',
  hook: { text: 'Why your lawn dies *every August*', holdS: 2.2 }, words, captions: {}, cues: [], track: null };
require('fs').writeFileSync(`${dir}/demo.edit.json`, JSON.stringify(plan, null, 1));
JS

node "$STUDIO/render.mjs" "$OUT/demo.edit.json" --out "$OUT/demo.mp4" ${CLIENT:+--client "$CLIENT"}

for t in 0.8 2.0 4.2; do
  "$FFMPEG" -y -loglevel error -ss "$t" -i "$OUT/demo.mp4" -frames:v 1 -vf scale=540:-2 "$OUT/frame-$t.png"
done
echo "rendered: $OUT/demo.mp4"
ls "$OUT"/frame-*.png
if [ "$KEEP" = 0 ]; then echo "(look at the frames, then delete the folder; pass --keep to say you mean to keep it)"; fi
