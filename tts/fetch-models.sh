#!/bin/sh
# Download the Kokoro-82M model files (~325 MB full model + ~27 MB voices) into $KOKORO_DIR (default: this folder).
# Set KOKORO_MODEL=int8 to fetch the smaller int8 model (~88 MB) instead of the full one.
set -eu
DIR="${KOKORO_DIR:-$(cd "$(dirname "$0")" && pwd)}"
BASE=https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0
MODEL=kokoro-v1.0.onnx
[ "${KOKORO_MODEL:-}" = int8 ] && MODEL=kokoro-v1.0.int8.onnx
mkdir -p "$DIR"
for f in "$MODEL" voices-v1.0.bin; do
  if [ -f "$DIR/$f" ]; then echo "have $f"; else echo "fetching $f"; curl -fL --progress-bar -o "$DIR/$f" "$BASE/$f"; fi
done
