#!/usr/bin/env bash
# Download a Piper voice into /voices (or $VOICES_DIR).
#
# Usage:
#   download_voice.sh <lang>/<country>/<voice>/<quality>
#   download_voice.sh es/es_MX/ald/medium
#   download_voice.sh en/en_US/amy/medium
set -euo pipefail

VOICES_DIR="${VOICES_DIR:-/voices}"
BASE="https://huggingface.co/rhasspy/piper-voices/resolve/main"

if [[ $# -ne 1 ]]; then
  echo "usage: $0 <lang>/<country>/<voice>/<quality>" >&2
  exit 2
fi

path="$1"
# Derive flat filename: es_MX-ald-medium from es/es_MX/ald/medium
country="$(echo "$path" | cut -d/ -f2)"
voice="$(echo "$path" | cut -d/ -f3)"
quality="$(echo "$path" | cut -d/ -f4)"
flat="${country}-${voice}-${quality}"

mkdir -p "$VOICES_DIR"
echo "Downloading ${flat} into ${VOICES_DIR}…"
curl -fsSL -o "${VOICES_DIR}/${flat}.onnx"      "${BASE}/${path}/${flat}.onnx"
curl -fsSL -o "${VOICES_DIR}/${flat}.onnx.json" "${BASE}/${path}/${flat}.onnx.json"
echo "Done: ${VOICES_DIR}/${flat}.onnx"
