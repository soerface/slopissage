#!/usr/bin/env bash
# Runs the image server and the worker. Ends when either of them does, to be restarted together.
set -euo pipefail
cd "$(dirname "$0")"

./image-server.sh &
node worker.js &
trap 'kill $(jobs -p) 2>/dev/null; wait' EXIT
trap 'exit 0' INT TERM
wait -n
exit 1
