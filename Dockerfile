FROM node:22-slim

# git — Developer AI, ca-certificates — HTTPS, ffmpeg — Stick War Video Studio (tahlil va montaj)
# python3 + pandas/matplotlib/openpyxl — Data/Analyst AI (CSV/Excel tahlili, grafiklar)
# LibreOffice + poppler — ARES yasagan slayd/hujjatni o'zi ochib tekshiradi; python-pptx/docx, reportlab — fayl yasash
# chromium + shriftlar — Browser AI (haqiqiy brauzer, playwright-core orqali)
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates ffmpeg \
    python3 python3-pip python3-venv python3-pandas python3-matplotlib python3-openpyxl \
    curl jq zip unzip procps poppler-utils libreoffice-impress libreoffice-writer libreoffice-calc \
    chromium fonts-dejavu-core fonts-noto-color-emoji \
 && rm -rf /var/lib/apt/lists/* \
 && pip3 install --no-cache-dir --break-system-packages python-pptx python-docx reportlab

# yt-dlp — video yuklash (TikTok/Instagram/YouTube). Rasmiy GitHub reliz; ishlash vaqtida o'zi yangilanadi (-U).
ADD https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp /usr/local/bin/yt-dlp
RUN chmod a+rx /usr/local/bin/yt-dlp && yt-dlp --version

# Tez yuklash (isitilgan yt-dlp) va videodagi qo'shiqni tanish — alohida muhitda (yuqoridagi pandas/numpy'ga tegmasin)
RUN python3 -m venv /opt/topish && /opt/topish/bin/pip install --no-cache-dir "shazamio>=0.9,<1" "yt-dlp[default,curl-cffi]" \
 && /opt/topish/bin/python -c "from shazamio import Shazam; import yt_dlp, curl_cffi"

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
    DATA_DIR=/data \
    CHROMIUM_PATH=/usr/bin/chromium \
    MPLBACKEND=Agg

EXPOSE 8080
CMD ["node", "dist/index.js"]
