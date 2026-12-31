#!/usr/bin/env bash
# Runs everything without containers, with sd-server from Nix. Options as in painter/image-server.sh,
# plus HOST for the game (0.0.0.0 to let others on the network play) and PORT (default 8765).
set -euo pipefail
cd "$(dirname "$0")/.."

unset LD_LIBRARY_PATH
SD_SERVER=$(nix build --no-link --print-out-paths nixpkgs#stable-diffusion-cpp-vulkan)/bin/sd-server
export SD_SERVER

DATA_DIR=${DATA_DIR:-.data} node server.js &
trap 'kill $(jobs -p) 2>/dev/null; wait' EXIT
trap 'exit 0' INT TERM
until [ -f "${TOKEN_FILE:-.painter-token}" ] || [ -n "${PAINTER_TOKEN:-}" ]; do sleep 0.2; done
GAME_URL="http://127.0.0.1:${PORT:-8765}" painter/start.sh &
wait -n
