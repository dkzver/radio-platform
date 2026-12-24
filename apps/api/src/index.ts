import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import pg from 'pg';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import fastifyStatic from '@fastify/static';

const app = Fastify({ logger: true, bodyLimit: 2 * 1024 * 1024 });
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined
});
const musicDir = process.env.MUSIC_DIR ?? '/var/data/music';
const adminPassword = process.env.ADMIN_PASSWORD ?? '';

await app.register(cors, { origin: true });
await app.register(fastifyStatic, { root: path.join('/app', 'public'), prefix: '/' });
await app.register(multipart, { limits: { fileSize: 200 * 1024 * 1024, files: 1 } });
await mkdir(musicDir, { recursive: true });

await pool.query(`
  CREATE EXTENSION IF NOT EXISTS pgcrypto;
  CREATE TABLE IF NOT EXISTS artists (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS albums (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    artist_id UUID REFERENCES artists(id) ON DELETE SET NULL,
    cover_url TEXT,
    release_year INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS tracks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    artist_id UUID REFERENCES artists(id) ON DELETE SET NULL,
    album_id UUID REFERENCES albums(id) ON DELETE SET NULL,
    genre TEXT,
    duration_seconds INTEGER,
    file_path TEXT NOT NULL,
    cover_url TEXT,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS playlists (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS playlist_tracks (
    playlist_id UUID NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    track_id UUID NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    position INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (playlist_id, track_id)
  );
  CREATE TABLE IF NOT EXISTS radio_queue (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    track_id UUID NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    position BIGINT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending', 'playing', 'played', 'skipped', 'failed')),
    scheduled_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS radio_queue_pending_idx
    ON radio_queue(position) WHERE status = 'pending';
  CREATE TABLE IF NOT EXISTS broadcast_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    track_id UUID REFERENCES tracks(id) ON DELETE SET NULL,
    started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    ended_at TIMESTAMPTZ,
    source TEXT NOT NULL DEFAULT 'autodj'
  );
  CREATE TABLE IF NOT EXISTS radio_state (
    id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    mode TEXT NOT NULL DEFAULT 'AUTO',
    is_live BOOLEAN NOT NULL DEFAULT TRUE,
    current_track_id UUID REFERENCES tracks(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  INSERT INTO radio_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
`);

function requireAdmin(request: any, reply: any, done: (error?: Error) => void) {
  if (!adminPassword || request.headers['x-admin-password'] !== adminPassword) {
    reply.code(401).send({ error: 'Неверный пароль администратора' });
    return;
  }
  done();
}

app.get('/health', async () => ({ ok: true, service: 'radio-platform' }));

app.get('/radio.mp3', async (_request, reply) => {
  try {
    const upstream = await fetch('http://127.0.0.1:8000/radio.mp3');
    if (!upstream.ok || !upstream.body) return reply.code(503).send({ error: 'Эфир пока не готов' });
    reply.header('Content-Type', 'audio/mpeg').header('Cache-Control', 'no-store').header('Access-Control-Allow-Origin', '*');
    return reply.send(Readable.fromWeb(upstream.body as any));
  } catch {
    return reply.code(503).send({ error: 'Поток временно недоступен' });
  }
});

app.get('/api/radio/status', async () => {
  const result = await pool.query(`
    SELECT rs.mode, rs.is_live, rs.updated_at, t.id AS track_id, t.title,
           a.name AS artist, t.cover_url, t.duration_seconds
    FROM radio_state rs
    LEFT JOIN tracks t ON t.id = rs.current_track_id
    LEFT JOIN artists a ON a.id = t.artist_id
    WHERE rs.id = 1
  `);
  const count = await pool.query('SELECT COUNT(*)::int AS count FROM tracks WHERE enabled = TRUE');
  return {
    ...(result.rows[0] ?? { mode: 'AUTO', is_live: true }),
    trackCount: count.rows[0].count,
    streamUrl: '/radio.mp3'
  };
});

app.get('/api/radio/queue', async () => {
  const result = await pool.query(`
    SELECT q.id, q.position, q.status, t.id AS track_id, t.title,
           a.name AS artist, t.duration_seconds, t.cover_url
    FROM radio_queue q
    JOIN tracks t ON t.id = q.track_id
    LEFT JOIN artists a ON a.id = t.artist_id
    WHERE q.status = 'pending'
    ORDER BY q.position ASC LIMIT 50
  `);
  return result.rows;
});

app.get('/api/radio/history', async () => {
  const result = await pool.query(`
    SELECT h.id, h.started_at, h.ended_at, t.title, a.name AS artist, t.cover_url
    FROM broadcast_history h
    LEFT JOIN tracks t ON t.id = h.track_id
    LEFT JOIN artists a ON a.id = t.artist_id
    ORDER BY h.started_at DESC LIMIT 50
  `);
  return result.rows;
});

app.get('/api/tracks', async (request) => {
  const query = request.query as { q?: string; limit?: string };
  const limit = Math.min(Math.max(Number(query.limit ?? 100), 1), 200);
  const term = `%${query.q ?? ''}%`;
  const result = await pool.query(`
    SELECT t.id, t.title, t.genre, t.duration_seconds, t.cover_url,
           a.name AS artist, '/media/' || t.id AS audio_url
    FROM tracks t LEFT JOIN artists a ON a.id = t.artist_id
    WHERE t.enabled = TRUE AND (t.title ILIKE $1 OR COALESCE(a.name, '') ILIKE $1)
    ORDER BY t.created_at DESC LIMIT $2
  `, [term, limit]);
  return result.rows;
});

app.get('/api/playlists', async () => {
  const result = await pool.query(`
    SELECT p.id, p.name, p.description, COUNT(pt.track_id)::int AS track_count
    FROM playlists p LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
    GROUP BY p.id ORDER BY p.name
  `);
  return result.rows;
});

app.post('/api/admin/upload', { preHandler: requireAdmin }, async (request, reply) => {
  const part = await request.file();
  if (!part) return reply.code(400).send({ error: 'Выберите аудиофайл' });
  const ext = path.extname(part.filename).toLowerCase();
  const allowed = new Set(['.mp3', '.wav', '.flac', '.ogg', '.aac', '.m4a']);
  if (!allowed.has(ext)) return reply.code(415).send({ error: 'Поддерживаются MP3, WAV, FLAC, OGG, AAC и M4A' });

  const id = randomUUID();
  const filename = `${id}${ext}`;
  const filePath = path.join(musicDir, filename);
  try {
    await pipeline(part.file, createWriteStream(filePath, { flags: 'wx' }));
    if (part.file.truncated) throw new Error('Файл превышает лимит 200 МБ');

    const original = path.basename(part.filename, ext);
    const split = original.split(' - ');
    const title = (split.length > 1 ? split.slice(1).join(' - ') : original).trim() || 'Без названия';
    const artistName = split.length > 1 ? split[0].trim() : 'Неизвестный исполнитель';
    const artist = await pool.query(
      'INSERT INTO artists(name) VALUES($1) ON CONFLICT(name) DO UPDATE SET name = EXCLUDED.name RETURNING id',
      [artistName]
    );
    const inserted = await pool.query(
      'INSERT INTO tracks(id, title, artist_id, file_path) VALUES($1, $2, $3, $4) RETURNING id, title',
      [id, title, artist.rows[0].id, filePath]
    );
    return reply.code(201).send({ ...inserted.rows[0], artist: artistName, audio_url: `/media/${id}` });
  } catch (error) {
    await unlink(filePath).catch(() => undefined);
    throw error;
  }
});

app.delete('/api/admin/tracks/:id', { preHandler: requireAdmin }, async (request, reply) => {
  const { id } = request.params as { id: string };
  const result = await pool.query('DELETE FROM tracks WHERE id = $1 RETURNING file_path', [id]);
  if (!result.rowCount) return reply.code(404).send({ error: 'Трек не найден' });
  await unlink(result.rows[0].file_path).catch(() => undefined);
  return { ok: true };
});

app.post('/api/radio/queue', async (request, reply) => {
  const body = request.body as { trackId?: string };
  if (!body?.trackId) return reply.code(400).send({ error: 'trackId is required' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const track = await client.query('SELECT id FROM tracks WHERE id = $1 AND enabled = TRUE', [body.trackId]);
    if (!track.rowCount) {
      await client.query('ROLLBACK');
      return reply.code(404).send({ error: 'Track not found' });
    }
    const next = await client.query("SELECT COALESCE(MAX(position), 0) + 1 AS position FROM radio_queue WHERE status = 'pending'");
    const queued = await client.query(
      "INSERT INTO radio_queue(track_id, position) VALUES ($1, $2) RETURNING id, position",
      [body.trackId, next.rows[0].position]
    );
    await client.query('COMMIT');
    return reply.code(201).send(queued.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

app.get('/media/:id', async (request, reply) => {
  const { id } = request.params as { id: string };
  const result = await pool.query('SELECT file_path FROM tracks WHERE id = $1 AND enabled = TRUE', [id]);
  if (!result.rowCount) return reply.code(404).send({ error: 'Track not found' });
  const filePath = result.rows[0].file_path as string;
  const range = request.headers.range;
  const { stat } = await import('node:fs/promises');
  const info = await stat(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const contentType: Record<string, string> = {
    '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.flac': 'audio/flac',
    '.ogg': 'audio/ogg', '.aac': 'audio/aac', '.m4a': 'audio/mp4'
  };
  reply.header('Accept-Ranges', 'bytes');
  reply.header('Content-Type', contentType[ext] ?? 'application/octet-stream');
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) return reply.code(416).send();
    const start = Number(match[1] || 0);
    const end = Math.min(Number(match[2] || info.size - 1), info.size - 1);
    if (start > end || start >= info.size) return reply.code(416).send();
    reply.code(206).header('Content-Range', `bytes ${start}-${end}/${info.size}`).header('Content-Length', end - start + 1);
    return reply.send(createReadStream(filePath, { start, end }));
  }
  reply.header('Content-Length', info.size);
  return reply.send(createReadStream(filePath));
});

const port = Number(process.env.API_PORT ?? 3000);
await app.listen({ host: '0.0.0.0', port });
