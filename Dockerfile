FROM node:24-alpine
# ffmpeg/ffprobe for metadata, posters and proxies; exiftool for photo + camera metadata.
RUN apk add --no-cache ffmpeg exiftool tini \
 && mkdir -p /opt/geo && wget -qO /tmp/c.zip https://download.geonames.org/export/dump/cities15000.zip \
 && unzip -q /tmp/c.zip -d /opt/geo && rm /tmp/c.zip
WORKDIR /app
COPY package.json ./
COPY src ./src
ENV HANGAR_CITIES=/opt/geo/cities15000.txt NODE_ENV=production
VOLUME ["/data", "/library", "/cache", "/ingest"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "--disable-warning=ExperimentalWarning", "src/main.ts"]
