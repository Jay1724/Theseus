# Theseus control plane. Verification steps that execute repository code must
# use THESEUS_RUNNER=docker with a separate, socket-proxied Docker daemon or the
# platform sandbox (ADR 0007); never mount production credentials.
FROM node:22-alpine AS build
WORKDIR /app
RUN apk add --no-cache git
COPY package.json package-lock.json ./
COPY apps apps
COPY packages packages
COPY services services
COPY adapters adapters
COPY transformation-packs transformation-packs
RUN npm ci && npm run build -w @theseus/web

FROM node:22-alpine
RUN apk add --no-cache git && addgroup -S theseus && adduser -S theseus -G theseus
WORKDIR /app
COPY --from=build --chown=theseus:theseus /app /app
USER theseus
ENV NODE_ENV=development THESEUS_DATA_DIR=/data HOST=0.0.0.0 PORT=4310
VOLUME ["/data"]
EXPOSE 4310
CMD ["npx", "tsx", "apps/api/src/server.ts"]
