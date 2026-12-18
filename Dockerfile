# syntax=docker/dockerfile:1

# Node 26 "Lithium" is the Active LTS line. Rebuilding the image picks up the
# newest 26.x patch release, so security fixes arrive with every deploy.
ARG NODE_IMAGE=node:26-slim

FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json index.ts ./
COPY scripts ./scripts
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM ${NODE_IMAGE}
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build ./build
COPY package.json ./
# Files stay owned by root; the app runs as the unprivileged `node` user.
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/api/user/').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# The last argument is the number of cluster workers (was `instances: 2` in PM2).
CMD ["node", "build/index.js", "2"]
