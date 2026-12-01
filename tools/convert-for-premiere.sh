#!/bin/bash
# Makes edit-ready copies of the videos in a campaign folder (downloaded from Drive):
# H.264 + AAC, constant 30 fps. This fixes WebM/VP9 files and the variable frame rate that
# browser recordings can have. Shape is kept: vertical takes → 1080x1920, everything else → 1920x1080.
#
# Usage (Terminal):  ./tools/convert-for-premiere.sh "/path/to/Employee of the Year 2026"
# Needs ffmpeg:      brew install ffmpeg
set -euo pipefail
SRC="${1:?Drag a campaign folder onto this command}"
OUT="$SRC/_edit-ready"
mkdir -p "$OUT"
shopt -s nullglob
for f in "$SRC"/*.mp4 "$SRC"/*.webm "$SRC"/*.mov; do
  name="$(basename "${f%.*}")"
  dims="$(ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=p=0:s=x "$f" | head -1)"
  w="${dims%%x*}"; rest="${dims#*x}"; h="${rest%%x*}"
  rot="$(ffprobe -v error -select_streams v:0 -show_entries stream_side_data=rotation -of default=nw=1:nk=1 "$f" | head -1)"
  if [[ "$rot" == "90" || "$rot" == "-90" || "$rot" == "270" || "$rot" == "-270" ]]; then t="$w"; w="$h"; h="$t"; fi
  if [[ "$name" == *"(vertical)"* ]] || (( h > w )); then W=1080; H=1920; else W=1920; H=1080; fi
  echo "→ $name (${W}x${H})"
  ffmpeg -hide_banner -loglevel error -y -i "$f" \
    -vf "fps=30,scale=$W:$H:force_original_aspect_ratio=decrease,pad=$W:$H:(ow-iw)/2:(oh-ih)/2" \
    -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p \
    -c:a aac -b:a 192k -ar 48000 -movflags +faststart "$OUT/$name.mp4"
done
echo "Done. Edit-ready files are in: $OUT"
