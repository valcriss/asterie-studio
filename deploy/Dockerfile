FROM node:24-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4 AS build
WORKDIR /app
COPY package*.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/renderer/package.json packages/renderer/
COPY packages/server/package.json packages/server/
COPY packages/workers/package.json packages/workers/
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4 AS runtime
WORKDIR /app
LABEL org.opencontainers.image.source="https://github.com/valcriss/asterie-studio"
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist/packages ./dist/packages
COPY package.json ./
COPY migrations ./migrations
RUN mkdir /media-studio && chown node:node /media-studio
USER node
CMD ["node","dist/packages/server/src/main.js"]

FROM runtime AS operations
USER root
RUN apk add --no-cache postgresql17-client
USER node
ENTRYPOINT ["node","dist/packages/server/src/ops/main.js"]
