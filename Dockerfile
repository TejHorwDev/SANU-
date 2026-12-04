FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    python3 \
    curl \
    ca-certificates \
    fonts-dejavu-core \
  && curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp \
  && chmod a+rx /usr/local/bin/yt-dlp \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 1. Build SANU Discord Bot backend
COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
RUN npm run build && npm prune --omit=dev

# 2. Build SANU Web Control Console (Next.js)
COPY web/package.json web/package-lock.json ./web/
RUN cd web && npm ci

COPY web/next.config.ts web/postcss.config.mjs web/tsconfig.json ./web/
COPY web/src ./web/src
RUN cd web && npm run build && rm -rf .next/cache

ENV NODE_ENV=production
ENV ENABLE_HEALTH_SERVER=true
ENV BOT_INTERNAL_PORT=3000

CMD ["node", "scripts/start-combined.mjs"]
