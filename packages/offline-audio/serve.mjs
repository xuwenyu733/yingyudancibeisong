// Optional, for locally installed PC/H5 trials only. Some native media
// engines don't understand Blob URLs, Web Audio or service workers. Serve
// only public recordings from disk, even with the app and API stopped.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { recordings } from './recordings.mjs';

const read = path => readFileSync(new URL(path, import.meta.url));
function library() {
  const root = fileURLToPath(new URL('../../backend-English/src/pronunciation/media/', import.meta.url));
  const clips = new Map(recordings(root));
  function add(id, bytes) {
    if (createHash('sha256').update(bytes).digest('hex').slice(0,24) !== id) throw Error('Recording mismatch ' + id);
    clips.set(id, bytes);
  }
  for (const [name,id] of Object.entries(JSON.parse(read('clips.json')))) {
    add(id,read('../../frontend-English/public/course-packs/'+name));
  }
  return clips;
}

export function createOfflineAudio() {
  const clips = library();
  return createServer((req, res) => {
    if (req.headers.host !== '127.0.0.1:' + req.socket.localPort) return res.writeHead(403).end();
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405, {Allow:'GET, HEAD'}).end();
    const {origin,range} = req.headers;
    if (origin && !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) return res.writeHead(403).end();
    if (origin) res.setHeader('Access-Control-Allow-Origin',origin);
    const id = /^\/voice\/([a-f0-9]{24})\.mp3$/.exec(req.url)?.[1];
    const clip = clips.get(id);
    if (!clip) return res.writeHead(404).end();
    const n = clip.length;
    const match = range && /^bytes=(\d*)-(\d*)$/.exec(range);
    const start = !match ? 0 : match[1] ? Number(match[1]) : Math.max(0,n-Number(match[2]));
    const end = match && match[1] && match[2] ? Math.min(n-1,Number(match[2])) : n-1;
    if (range && (!match || start > end)) return res.writeHead(416, {'Content-Range':'bytes */'+n}).end();
    if (range) res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+n);
    res.writeHead(range ? 206 : 200, {
      'Accept-Ranges':'bytes','Content-Type':'audio/mpeg','Content-Length':end-start+1,
      'X-Content-Type-Options':'nosniff','Cache-Control':'no-store',
    });
    res.end(req.method === 'HEAD' ? undefined : clip.subarray(start,end+1));
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2]);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Specify a local port');
  createOfflineAudio().listen(port,'127.0.0.1',()=>console.log('Local recordings ready on '+port));
}
