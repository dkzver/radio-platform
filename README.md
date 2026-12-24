# Radio Platform

Self-hosted single-station internet radio MVP. The first release broadcasts music only: no presenters, AI voice, ads, jingles, or spoken inserts.

## Architecture

- React + TypeScript public site and admin panel
- Node.js + Fastify API
- PostgreSQL for catalog, playlists, queue and broadcast history
- Liquidsoap for continuous playback, crossfade and silence fallback
- Icecast for the shared live stream
- FFmpeg media worker for inspection and transcoding
- Docker Compose for local development

The live player connects to one Icecast mount, so every listener hears the same timeline. Individual track listening uses separate HTTP media URLs and never affects the live broadcast.

## Local development

Requirements: Docker Compose, Node.js 22+, pnpm 9+.

1. `cp .env.example .env`
2. `docker compose up -d --build`
3. `corepack enable && pnpm install && pnpm dev`
4. Public site: http://localhost:5173; admin: http://localhost:5174; API: http://localhost:3000/health; Icecast: http://localhost:8000/radio.mp3.

## MVP scope

Music library, playlists, persistent queue, shuffle/rotation, repeat protection, 24/7 live stream, public player, track-level listening, admin controls, broadcast history and service monitoring.

Not in MVP: AI announcer, live presenters, advertisements, jingles, news, shows, archive, mobile apps, recommendations or multi-station support. Future queue item types may include `voice`, `jingle`, `advertisement`, `news`, `program` and `live`, but only `track` is implemented initially.

## Production note

Run Liquidsoap and Icecast on an always-on VPS with predictable bandwidth. Host API and web apps separately. Use S3-compatible object storage/CDN for media. Only broadcast music for which you hold the necessary public performance and streaming rights.
