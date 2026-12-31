#!/usr/bin/env bash
# Runs SD-Turbo on the sd-server of stable-diffusion.cpp. Downloads the model if it is missing.
#
#   SD_SERVER  the program, default sd-server
#   DEVICE     vulkan0, vulkan1, cuda0, … or cpu (default: the server's own choice)
#   MODEL_DIR  where the model is or goes, default ~/.cache/slopissage/models
#   SD_PORT    default 7861
set -euo pipefail

dir=${MODEL_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/slopissage/models}
model=$dir/sd-turbo-q8_0.gguf
url=https://huggingface.co/gpustack/stable-diffusion-v2-1-turbo-GGUF/resolve/main/stable-diffusion-v2-1-turbo-Q8_0.gguf
sha256=b5216f49d888da0e7d33c1c5b0bbb84947c3bd105a7294a56204a910d0c24079

size=2322705024

downloaded() { stat -c %s "$model.part" 2>/dev/null || echo 0; }

# One line every few seconds, as curl's progress bar is lost in the logs of a container.
download() {
  curl -L --fail --silent --show-error --retry 5 -C - -o "$model.part" "$url" &
  local curl=$! before now
  trap 'kill $curl 2>/dev/null' EXIT
  before=$(downloaded)
  while sleep 5 && kill -0 $curl 2>/dev/null; do
    now=$(downloaded)
    echo "downloading: $((now / 1000000)) of $((size / 1000000)) MB ($((now * 100 / size)) %, $(((now - before) / 5000000)) MB/s)"
    before=$now
  done
  wait $curl
  trap - EXIT
}

if [ ! -f "$model" ]; then
  echo "downloading SD-Turbo (2.3 GB), licensed under the Stability AI Community License"
  mkdir -p "$dir"
  # An interrupted download goes on where it stopped.
  [ "$(downloaded)" -ge $size ] || download
  echo "checking the download"
  if ! echo "$sha256  $model.part" | sha256sum --check --quiet; then
    rm "$model.part"
    exit 1
  fi
  mv "$model.part" "$model"
  echo "the model is complete"
fi

exec "${SD_SERVER:-sd-server}" \
  -m "$model" --listen-ip 127.0.0.1 --listen-port "${SD_PORT:-7861}" \
  ${DEVICE:+--backend "$DEVICE"}
