# The game. The pictures come from the painter, see painter/Dockerfile.
FROM node:24-alpine
WORKDIR /app
COPY LICENSE NOTICE package.json *.js ./
COPY LICENSES LICENSES
COPY public public
RUN mkdir /shared /data && chown node:node /shared /data
USER node
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8765 TOKEN_FILE=/shared/painter-token DATA_DIR=/data
EXPOSE 8765
HEALTHCHECK --interval=30s --start-period=5s CMD wget -qO- http://127.0.0.1:8765/api/status || exit 1
CMD ["node", "server.js"]
