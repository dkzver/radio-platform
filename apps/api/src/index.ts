import Fastify from 'fastify';
import cors from '@fastify/cors';
import pg from 'pg';

const app = Fastify({ logger: true });
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ??
    'postgres://radio:change-me@localhost:5432/radio'
});

await app.register(cors, { origin: true });

app.get('/health', async () => ({ ok: true, service: 'radio-api' }));

app.get('/api/radio/status', async () => {
  const result = await pool.query(`
    SELECT rs.mode, rs.is_live, rs.updated_at,
           t.id AS track_id, t.title,
           a.name AS artist, t.cover_url, t.duration_seconds
    FROM radio_state rs
    LEFT JOIN tracks t ON t.id = rs.current_track_id
    LEFT JOIN artists a ON a.id = t.artist_id
    WHERE rs.id = 1
  `);
  return {
    ...result.rows[0],
    streamUrl: process.env.PUBLIC_STREAM_URL ?? 'http://localhost:8000/radio.mp3'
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
    ORDER BY q.position ASC
    LIMIT 50
  `);
  return result.rows;
});

app.get('/api/radio/history', async () => {
  const result = await pool.query(`
    SELECT h.id, h.started_at, h.ended_at, t.title, a.name AS artist,
           t.cover_url
    FROM broadcast_history h
    LEFT JOIN tracks t ON t.id = h.track_id
    LEFT JOIN artists a ON a.id = t.artist_id
    ORDER BY h.started_at DESC
    LIMIT 50
  `);
  return result.rows;
});

app.get('/api/tracks', async (request) => {
  const query = request.query as { q?: string; limit?: string };
  const limit = Math.min(Math.max(Number(query.limit ?? 50), 1), 100);
  const term = `%${query.q ?? ''}%`;
  const result = await pool.query(`
    SELECT t.id, t.title, t.genre, t.duration_seconds, t.cover_url,
           a.name AS artist
    FROM tracks t
    LEFT JOIN artists a ON a.id = t.artist_id
    WHERE t.enabled = TRUE AND (t.title ILIKE $1 OR a.name ILIKE $1)
    ORDER BY t.title ASC
    LIMIT $2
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

app.post('/api/radio/queue', async (request, reply) => {
  const body = request.body as { trackId?: string };
  if (!body?.trackId) return reply.code(400).send({ error: 'trackId is required' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const track = await client.query(
      'SELECT id FROM tracks WHERE id = $1 AND enabled = TRUE', [body.trackId]
    );
    if (!track.rowCount) {
      await client.query('ROLLBACK');
      return reply.code(404).send({ error: 'Track not found' });
    }
    const next = await client.query(
      "SELECT COALESCE(MAX(position), 0) + 1 AS position FROM radio_queue WHERE status = 'pending'"
    );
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

const port = Number(process.env.PORT ?? 3000);
await app.listen({ host: '0.0.0.0', port });
