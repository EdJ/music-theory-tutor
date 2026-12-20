#!/bin/sh
# Download the Salamander Grand Piano samples (about 30 MP3s, ~2-3 MB) used by the app's piano sound.
# Salamander Grand Piano by Alexander Holm, CC-BY 3.0 (https://archive.org/details/SalamanderGrandPianoV3),
# MP3 versions as hosted by Tone.js. Usage: PIANO_DIR=<dir> tools/fetch-piano.sh
# Default dir: $THEORY_LAB_DATA/samples/piano (or ./data/samples/piano). Point the server at it with
# THEORY_LAB_SAMPLES=<dir> if it isn't the default.
set -eu
BASE="https://tonejs.github.io/audio/salamander"
DIR="${PIANO_DIR:-${THEORY_LAB_DATA:-$(dirname "$0")/../data}/samples/piano}"
mkdir -p "$DIR"
NAMES="A0 C8"
for o in 1 2 3 4 5 6 7; do NAMES="$NAMES C$o Ds$o Fs$o A$o"; done
for n in $NAMES; do
  f="$DIR/$n.mp3"
  [ -s "$f" ] && continue
  curl -fsSL -o "$f.part" "$BASE/$n.mp3" && mv "$f.part" "$f"
  printf '.'
done
echo " $(ls "$DIR"/*.mp3 | wc -l | tr -d ' ') samples in $DIR"
