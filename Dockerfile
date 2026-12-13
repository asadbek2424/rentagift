FROM node:22-slim

# git — Developer AI uchun, ca-certificates — HTTPS uchun, ffmpeg — Stick War Video Studio (tahlil va montaj)
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates ffmpeg \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 1) Backend bog'liqliklari
COPY package.json package-lock.json ./
RUN npm ci

# 2) 3D dashboard bog'liqliklari
COPY dashboard/package.json dashboard/package-lock.json ./dashboard/
RUN npm ci --prefix dashboard

# 3) Kod va build
COPY tsconfig.json ./
COPY src ./src
COPY dashboard ./dashboard
RUN npm run build \
 && npm run build --prefix dashboard \
 && rm -rf dashboard/node_modules \
 && npm prune --omit=dev

ENV NODE_ENV=production \
    DATA_DIR=/data

EXPOSE 8080
CMD ["node", "dist/index.js"]
