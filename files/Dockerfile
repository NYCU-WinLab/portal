# syntax=docker/dockerfile:1
# Built from the repo's root: the service shares the portal's lockfile.
FROM oven/bun:1 AS build
WORKDIR /app
COPY package.json bun.lock ./
COPY patches ./patches
RUN bun install --frozen-lockfile
COPY files ./files
RUN bun build files/main.ts --target node --outfile files.mjs

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080
COPY --from=build /app/files.mjs ./files.mjs
USER node
EXPOSE 8080
CMD ["node", "files.mjs"]
