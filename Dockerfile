# syntax=docker/dockerfile:1
FROM oven/bun:1 AS build
WORKDIR /app
COPY package.json bun.lock ./
COPY patches ./patches
RUN bun install --frozen-lockfile
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# ci's check job runs the typecheck; a second one here took 22 s.
RUN SKIP_TYPECHECK=1 bun run build \
 && bun build scripts/migrate.ts --target node --external pg-native --outfile migrate.mjs \
 && bun build scripts/pdf-worker.ts --target node --outfile pdf-worker.mjs \
 && bun build scripts/text-worker.ts --target node --outfile text-worker.mjs

FROM node:24-slim
# ffmpeg re-encodes album videos and takes their poster frame. pdftotext
# (poppler-utils, with poppler-data for Chinese fonts) reads the words of
# cloud PDFs for search.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg poppler-utils poppler-data \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
# glibc's per-thread arenas keep what sharp frees: a 12 MP photo left the
# server 300 MB bigger after each upload. 2 arenas hold it flat (issue 519).
ENV MALLOC_ARENA_MAX=2
# The build corner tips the time and links the run. Last, so a new run
# reuses every layer above; the commit comes from PORTAL_VERSION at run time.
ARG BUILD_TIME BUILD_URL
ENV BUILD_TIME=$BUILD_TIME BUILD_URL=$BUILD_URL
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/migrate.mjs ./migrate.mjs
COPY --from=build /app/pdf-worker.mjs ./pdf-worker.mjs
COPY --from=build /app/text-worker.mjs ./text-worker.mjs
COPY --from=build /app/drizzle ./drizzle
USER node
EXPOSE 3000
# web by default; compose's migrate service runs `node migrate.mjs`.
CMD ["node", "server.js"]
