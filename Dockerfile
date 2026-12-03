# The sync server as an image: `memhole sync serve` on port 8787, with its accounts and vaults in /data.
# deploy/compose.yaml runs it behind Caddy, and docs/REFERENCE.md "Run the server with Docker" walks through it.
# Built from the repo, so the image holds the tagged commit and needs no published package.

# glibc (Debian), so better-sqlite3 and the other native packages install their prebuilt binaries.
FROM node:22.23.4-bookworm-slim AS build
WORKDIR /app
# onnxruntime-node fetches the CUDA libraries from NuGet on linux/x64 unless told not to; the server never runs a model.
ENV ONNXRUNTIME_NODE_INSTALL=skip
COPY package.json package-lock.json tsconfig.json ./
# scripts/build.mjs bundles every program core/entries.mjs names, and some of them live in scripts/.
COPY scripts scripts
COPY bin bin
COPY core core
COPY integrations integrations
COPY server server
# `prepare` bundles dist/ during npm ci, while esbuild is still installed.
RUN npm ci && npm prune --omit=dev

FROM node:22.23.4-bookworm-slim
# Links the image on ghcr.io to this repository, so whoever can read the repository can pull it.
LABEL org.opencontainers.image.source=https://github.com/nanafy/memhole
ENV NODE_ENV=production MEMHOLE_HOME=/data
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/dist dist
# /data is made here, owned by node, so a new named volume starts with that owner. memsearch is the
# command's name before 1.7.0, kept for scripts that still call it; 2.0.0 drops it (TODO 176).
RUN ln -s /app/dist/memhole.mjs /usr/local/bin/memhole && ln -s /app/dist/memsearch.mjs /usr/local/bin/memsearch \
  && mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8787
# While it starts, the check runs every 2 s (Docker Engine 25 and later), so `healthy` shows within seconds.
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8787/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# The server stops on SIGTERM itself and closes the vault files first, so `docker stop` cuts no write in half.
CMD ["memhole", "sync", "serve", "--host", "0.0.0.0"]
