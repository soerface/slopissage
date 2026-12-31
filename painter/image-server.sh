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

if [ ! -f "$model" ]; then
  echo "downloading SD-Turbo (2.3 GB), licensed under the Stability AI Community License"
  mkdir -p "$dir"
  curl -L --fail --silent --show-error --retry 5 -C - -o "$model.part" "$url"
  if ! echo "$sha256  $model.part" | sha256sum --check --quiet; then
    rm "$model.part"
    exit 1
  fi
  mv "$model.part" "$model"
fi

exec "${SD_SERVER:-sd-server}" \
  -m "$model" --listen-ip 127.0.0.1 --listen-port "${SD_PORT:-7861}" \
  ${DEVICE:+--backend "$DEVICE"}
