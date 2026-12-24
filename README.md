# RADIO/FM

A single-station internet radio MVP focused on testing the listening experience and a simple music library.

## What works in this test build

- Public listening page with a shared live stream player.
- Independent playback of individual tracks.
- Admin panel protected by an admin password.
- Upload MP3, WAV, FLAC, OGG, AAC and M4A files (up to 200 MB each).
- Drag-and-drop upload, progress indicator, library search and track deletion.
- Automatic random playlist playback through Liquidsoap and Icecast.
- Crossfade between tracks.
- Filename convention `Artist - Track title.mp3` is used to fill artist/title metadata; FFprobe reads duration.

## Deploy on Render

The Render web service runs a single Docker container with the web UI/API, Icecast and Liquidsoap. It is intended as a low-cost functional test, not production broadcast hosting.

- Docker build: `apps/api/Dockerfile`
- Health endpoint: `/health`
- Public live stream: `/radio.mp3`
- Admin panel: button “Управление” on the public page.

Set `ADMIN_PASSWORD` to a strong private value in Render Environment. The same service also needs `ICECAST_SOURCE_PASSWORD`, `ICECAST_ADMIN_PASSWORD` and `ICECAST_RELAY_PASSWORD`.

## Important test limitations

The free Render web service uses an ephemeral filesystem and may spin down after inactivity. Music uploads and the JSON catalog can be lost on a restart, redeploy or sleep cycle. The free service is suitable for validating the interface and short listening tests only. Persistent music storage and uninterrupted 24/7 broadcast require a paid always-on service with a persistent disk or external object storage.

The test catalog is stored in a JSON file, not PostgreSQL, to avoid provisioning a separate paid database at this stage. This can be replaced with PostgreSQL when the project is funded.

Only upload music you own or have permission to broadcast publicly.
