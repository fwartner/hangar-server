# Compile on the build machine's own platform: the output is plain JS, and prisma generate fails under QEMU emulation.
# Debian, not Alpine: the scene-search model runs on onnxruntime, which needs glibc.
FROM --platform=$BUILDPLATFORM node:26-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY prisma ./prisma
COPY prisma.config.ts tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build
# The scene-search model (CLIP), shipped in the image so the server never downloads it.
RUN HANGAR_MODELS=/app/models node -e "import('./dist/scenes/scenes.module.js').then((m) => m.prefetch())"

# Production dependencies for the target platform (Prisma's schema engine is a native binary).
FROM node:26-slim AS deps
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev \
 # onnxruntime: keep only this platform's native library; transformers.js bundles its own copy of onnxruntime-web.
 && rm -rf node_modules/onnxruntime-web node_modules/onnxruntime-node/bin/napi-v*/darwin node_modules/onnxruntime-node/bin/napi-v*/win32 \
 && find node_modules/onnxruntime-node/bin/napi-v*/linux -mindepth 1 -maxdepth 1 ! -name "$(node -p process.arch)" -exec rm -rf {} +

FROM node:26-slim
# ffmpeg/ffprobe for metadata, posters and proxies; exiftool for photo + camera metadata; openssl for Prisma's schema engine.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libimage-exiftool-perl tini openssl wget unzip ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /opt/geo && wget -qO /tmp/c.zip https://download.geonames.org/export/dump/cities15000.zip \
 && unzip -q /tmp/c.zip -d /opt/geo && rm /tmp/c.zip
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/models ./models
COPY package.json prisma.config.ts ./
COPY prisma ./prisma
COPY scripts ./scripts
ENV HANGAR_CITIES=/opt/geo/cities15000.txt HANGAR_MODELS=/app/models NODE_ENV=production
VOLUME ["/data", "/library", "/cache", "/ingest"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1
ENTRYPOINT ["/usr/bin/tini", "--"]
# Apply pending migrations (waiting for Postgres if it is still starting), then run the server.
CMD ["sh", "-c", "until node_modules/.bin/prisma migrate deploy; do echo 'Waiting for the database…'; sleep 3; done && exec node dist/main.js"]
