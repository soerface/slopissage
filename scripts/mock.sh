#!/usr/bin/env bash
# The game with colourful noise instead of an AI, to work on everything else.
set -euo pipefail
cd "$(dirname "$0")/.."

node server.js &
trap 'kill $(jobs -p) 2>/dev/null; wait' EXIT
trap 'exit 0' INT TERM
sleep 0.5
GAME_URL="http://127.0.0.1:${PORT:-8765}" PAINTER=mock node painter/worker.js &
wait -n
