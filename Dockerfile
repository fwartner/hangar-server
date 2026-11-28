# Compile on the build machine's own platform: the output is plain JS, and prisma generate fails under QEMU emulation.
FROM --platform=$BUILDPLATFORM node:26-alpine AS build
RUN apk add --no-cache openssl
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY prisma ./prisma
COPY prisma.config.ts tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# Production dependencies for the target platform (Prisma's schema engine is a native binary).
FROM node:26-alpine AS deps
RUN apk add --no-cache openssl
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:26-alpine
# ffmpeg/ffprobe for metadata, posters and proxies; exiftool for photo + camera metadata; openssl for Prisma's schema engine.
RUN apk add --no-cache ffmpeg exiftool tini openssl \
 && mkdir -p /opt/geo && wget -qO /tmp/c.zip https://download.geonames.org/export/dump/cities15000.zip \
 && unzip -q /tmp/c.zip -d /opt/geo && rm /tmp/c.zip
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json prisma.config.ts ./
COPY prisma ./prisma
COPY scripts ./scripts
ENV HANGAR_CITIES=/opt/geo/cities15000.txt NODE_ENV=production
VOLUME ["/data", "/library", "/cache", "/ingest"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
# Apply pending migrations (waiting for Postgres if it is still starting), then run the server.
CMD ["sh", "-c", "until node_modules/.bin/prisma migrate deploy; do echo 'Waiting for the database…'; sleep 3; done && exec node dist/main.js"]
