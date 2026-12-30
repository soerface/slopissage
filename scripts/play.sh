#!/usr/bin/env bash
# Starts the image server and the game together. Options as in image-server.sh, plus HOST for the
# game (0.0.0.0 to let others on the network play) and GAME_PORT (default 8765).
set -euo pipefail
cd "$(dirname "$0")/.."

scripts/image-server.sh &
trap 'kill $! 2>/dev/null' EXIT
SD_URL="http://127.0.0.1:${PORT:-7861}" PORT="${GAME_PORT:-8765}" node server.js
