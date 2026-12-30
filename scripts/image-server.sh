#!/usr/bin/env bash
# Runs SD-Turbo on stable-diffusion.cpp as an image server for the game (needs Nix).
#
#   DEVICE  vulkan0, vulkan1, … or cpu (default: the server's own choice)
#   PORT    default 7861
#   MODEL   path of the model, downloaded if it is missing
set -euo pipefail

model=${MODEL:-${XDG_CACHE_HOME:-$HOME/.cache}/slopissage/models/sd-turbo-q8_0.gguf}
url=https://huggingface.co/gpustack/stable-diffusion-v2-1-turbo-GGUF/resolve/main/stable-diffusion-v2-1-turbo-Q8_0.gguf

if [ ! -f "$model" ]; then
  mkdir -p "$(dirname "$model")"
  curl -L --fail -C - -o "$model.part" "$url"
  mv "$model.part" "$model"
fi

unset LD_LIBRARY_PATH
exec nix shell nixpkgs#stable-diffusion-cpp-vulkan -c sd-server \
  -m "$model" --listen-ip 127.0.0.1 --listen-port "${PORT:-7861}" \
  ${DEVICE:+--backend "$DEVICE"}
