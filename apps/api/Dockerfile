FROM node:22-bookworm-slim
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends icecast2 liquidsoap supervisor ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY apps/api/package.json ./package.json
RUN npm install
COPY apps/api/src ./src
COPY apps/web/public ./public
RUN npx tsc --target ES2022 --module NodeNext --moduleResolution NodeNext --esModuleInterop --skipLibCheck --outDir dist src/index.ts
COPY infrastructure/icecast/icecast.xml.template /etc/icecast2/icecast.xml.template
COPY infrastructure/liquidsoap/radio.liq /etc/liquidsoap/radio.liq
COPY infrastructure/supervisor/supervisord.conf /etc/supervisor/conf.d/radio.conf
COPY infrastructure/start.sh /app/start.sh
RUN chmod +x /app/start.sh && mkdir -p /var/data/music /run/icecast2
ENV NODE_ENV=production PORT=10000 API_PORT=10000 MUSIC_DIR=/tmp/radio-music
EXPOSE 10000
CMD ["/app/start.sh"]