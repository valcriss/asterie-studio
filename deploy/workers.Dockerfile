# Images des workers réels. À construire sur l'hôte et à ne pas publier :
# elles embarquent Claude Code, dont la redistribution n'est pas prévue ici.
FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS build
WORKDIR /app
COPY package*.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/renderer/package.json packages/renderer/
COPY packages/server/package.json packages/server/
COPY packages/workers/package.json packages/workers/
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS worker
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
LABEL org.opencontainers.image.source="https://github.com/valcriss/asterie-studio"
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist/packages ./dist/packages
COPY package.json ./
CMD ["node","dist/packages/workers/src/main.js"]

# Versions vérifiées en P0.
FROM worker AS text-worker
RUN npm install -g @anthropic-ai/claude-code@2.1.346
USER node

FROM worker AS image-worker
RUN npm install -g @openai/codex@0.177.4
USER node
