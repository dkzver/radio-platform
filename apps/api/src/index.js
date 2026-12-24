import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, writeFile, unlink, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const app = Fastify({ logger: true, bodyLimit: 2 * 1024 * 1024 });
const execFileAsync = promisify(execFile);
const musicDir = process.env.MUSIC_DIR ?? '/tmp/radio-music';
const dataFile = process.env.DATA_FILE ?? '/tmp/radio-library.json';
const adminPassword = process.env.ADMIN_PASSWORD ?? '';
await mkdir(musicDir, { recursive: true });
await app.register(cors, { origin: true });
await app.register(multipart, { limits: { fileSize: 200 * 1024 * 1024, files: 1 } });
await app.register(fastifyStatic, { root: path.join('/app', 'public'), prefix: '/' });

async function readStore() {
  try { return JSON.parse(await readFile(dataFile, 'utf8')); }
  catch { return { tracks: [], history: [] }; }
}
async function writeStore(store) {
  const tmp = dataFile + '.tmp';
  await writeFile(tmp, JSON.stringify(store, null, 2));
  await import('node:fs/promises').then(fs => fs.rename(tmp, dataFile));
}
function requireAdmin(request, reply, done) {
  if (!adminPassword || request.headers['x-admin-password'] !== adminPassword) {
    reply.code(401).send({ error: 'Неверный пароль администратора' });
    return;
  }
  done();
}
function safeTrack(t) {
  return { id:t.id, title:t.title, artist:t.artist, genre:t.genre ?? null,
    duration_seconds:t.duration_seconds ?? null, cover_url:null, audio_url:'/media/'+t.id };
}
app.get('/health', async () => ({ ok:true, service:'radio-platform' }));
app.get('/radio.mp3', async (_request, reply) => {
  try {
    const upstream = await fetch('http://127.0.0.1:8000/radio.mp3');
    if (!upstream.ok || !upstream.body) return reply.code(503).send({ error:'Эфир пока не готов' });
    reply.header('Content-Type','audio/mpeg').header('Cache-Control','no-store').header('Access-Control-Allow-Origin','*');
    return reply.send(Readable.fromWeb(upstream.body));
  } catch { return reply.code(503).send({ error:'Поток временно недоступен' }); }
});
app.get('/api/radio/status', async () => {
  const store=await readStore();
  return { mode:'AUTO', is_live:true, trackCount:store.tracks.length, streamUrl:'/radio.mp3' };
});
app.get('/api/tracks', async request => {
  const q=String(request.query?.q ?? '').toLowerCase();
  const limit=Math.min(Math.max(Number(request.query?.limit ?? 100),1),200);
  const store=await readStore();
  return store.tracks.filter(t=>(t.title+' '+t.artist).toLowerCase().includes(q)).slice(0,limit).map(safeTrack);
});
app.get('/api/radio/queue', async () => []);
app.get('/api/radio/history', async () => []);
app.get('/api/playlists', async () => []);
app.post('/api/admin/upload', { preHandler:requireAdmin }, async (request,reply) => {
  const part=await request.file();
  if(!part) return reply.code(400).send({error:'Выберите аудиофайл'});
  const ext=path.extname(part.filename).toLowerCase();
  if(!new Set(['.mp3','.wav','.flac','.ogg','.aac','.m4a']).has(ext))
    return reply.code(415).send({error:'Поддерживаются MP3, WAV, FLAC, OGG и M4A'});
  const id=randomUUID(), filePath=path.join(musicDir,id+ext);
  try {
    await pipeline(part.file,createWriteStream(filePath,{flags:'wx'}));
    if(part.file.truncated) throw new Error('Файл превышает лимит 200 МБ');
    const basename=path.basename(part.filename,ext);
    const split=basename.split(' - ');
    const artist=split.length>1?split[0].trim():'Неизвестный исполнитель';
    const title=(split.length>1?split.slice(1).join(' - '):basename).trim()||'Без названия';
    let duration_seconds=null;
    try { const {stdout}=await execFileAsync('ffprobe',['-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',filePath]); duration_seconds=Math.round(Number(stdout.trim()))||null; } catch {}
    const store=await readStore();
    const track={id,title,artist,duration_seconds,file_path:filePath,created_at:new Date().toISOString()};
    store.tracks.unshift(track); await writeStore(store);
    return reply.code(201).send(safeTrack(track));
  } catch(error) {
    await unlink(filePath).catch(()=>undefined);
    throw error;
  }
});
app.delete('/api/admin/tracks/:id',{preHandler:requireAdmin},async(request,reply)=>{
  const {id}=request.params;
  const store=await readStore(), index=store.tracks.findIndex(t=>t.id===id);
  if(index<0) return reply.code(404).send({error:'Трек не найден'});
  const [track]=store.tracks.splice(index,1); await writeStore(store);
  await unlink(track.file_path).catch(()=>undefined);
  return {ok:true};
});
app.get('/media/:id',async(request,reply)=>{
  const store=await readStore(), track=store.tracks.find(t=>t.id===request.params.id);
  if(!track) return reply.code(404).send({error:'Трек не найден'});
  const info=await stat(track.file_path), ext=path.extname(track.file_path).toLowerCase();
  const types={'.mp3':'audio/mpeg','.wav':'audio/wav','.flac':'audio/flac','.ogg':'audio/ogg','.aac':'audio/aac','.m4a':'audio/mp4'};
  reply.header('Accept-Ranges','bytes').header('Content-Type',types[ext]??'application/octet-stream');
  const range=request.headers.range;
  if(range){
    const m=/^bytes=(\d*)-(\d*)$/.exec(range);
    if(!m)return reply.code(416).send();
    const start=Number(m[1]||0),end=Math.min(Number(m[2]||info.size-1),info.size-1);
    if(start>end||start>=info.size)return reply.code(416).send();
    reply.code(206).header('Content-Range',`bytes ${start}-${end}/${info.size}`).header('Content-Length',end-start+1);
    return reply.send(createReadStream(track.file_path,{start,end}));
  }
  reply.header('Content-Length',info.size);
  return reply.send(createReadStream(track.file_path));
});
const port=Number(process.env.PORT??process.env.API_PORT??10000);
await app.listen({host:'0.0.0.0',port});
