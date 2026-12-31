# The painter: stable-diffusion.cpp plus the worker that asks the game for work.
# Build from the repository's root: docker build -f painter/Dockerfile .
ARG SD_IMAGE=ghcr.io/leejet/stable-diffusion.cpp:master-vulkan@sha256:6f0b67137afe2dc21a698be97f438cdd7928898a152aec5537323df035fe7fc1

FROM node:24-slim AS node

FROM ${SD_IMAGE}
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY LICENSE NOTICE package.json token.js ./
COPY LICENSES LICENSES
COPY painter painter
ENV SD_SERVER=/sd-server MODEL_DIR=/models TOKEN_FILE=/shared/painter-token GAME_URL=http://game:8765
VOLUME /models
ENTRYPOINT ["/app/painter/start.sh"]
