// Both learning web clients prepend their build-specific VERSION and FILES.
const scope = self.registration.scope;
const shellName = 'wq-learning-shell-v1:' + scope + ':' + VERSION;
const packName = 'wq-course-assets-v1:' + scope;
const indexUrl = new URL('index.html', scope).href;
const entries = new Set(FILES.map(file => new URL(file, scope).pathname));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(shellName).then(cache => cache.addAll(FILES.map(file => new URL(file, scope).href))));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const prefix = 'wq-learning-shell-v1:' + scope + ':';
    try {
      const keys = await caches.keys();
      await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== shellName).map(key => caches.delete(key)));
    } catch { /* A locked old cache must not block online learning. */ }
    await self.clients.claim();
  })());
});

async function readCached(name, key) {
  try {
    const stored = await (await caches.open(name)).match(key);
    if (stored?.status === 200) return stored;
  } catch { /* Storage may become unavailable after installation. */ }
}

async function courseFile(request, url) {
  // A requested repair must never replay the damaged cache.
  if (request.cache === 'reload') return fetch(request);
  const cached = await readCached(packName, url.href);
  if (url.pathname.endsWith('/course-packs/manifest.json')) {
    const fresh = await fetch(request).catch(() => undefined);
    return fresh?.ok ? fresh : cached || fresh || Response.error();
  }
  if (!cached) return fetch(request);
  const range = request.headers.get('Range');
  if (!range) return cached;
  let bytes;
  try { bytes = await cached.arrayBuffer(); } catch { return fetch(request); }
  const size = bytes.byteLength;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
  const suffix = match && !match[1];
  const last = Number(match?.[2]);
  const start = suffix ? Math.max(0, size - last) : Number(match?.[1]);
  const end = !match || suffix || !match[2] ? size - 1 : Math.min(size - 1, last);
  if (!match || !Number.isSafeInteger(start) || !Number.isSafeInteger(last) || start > end || start >= size) {
    return new Response(null, {status:416, headers:{
      'Accept-Ranges':'bytes','Content-Length':'0','Content-Range':'bytes */'+size,
    }});
  }
  return new Response(bytes.slice(start, end+1), {status:206, headers:{
    'Content-Type':cached.headers.get('Content-Type') || 'audio/mpeg',
    'Content-Range':'bytes '+start+'-'+end+'/'+size,
    'Content-Length':String(end-start+1),
    'Accept-Ranges':'bytes',
  }});
}

async function navigate(request,url) {
  const response = await fetch(request).catch(() => undefined);
  const isEntry = url.pathname === new URL(scope).pathname || url.pathname === new URL(indexUrl).pathname;
  if (response && response.status < 500 && !(isEntry && response.status === 404)) return response;
  return (await readCached(shellName,indexUrl)) || response || Response.error();
}

self.addEventListener('fetch', event => {
  const {request} = event;
  const head = request.method === 'HEAD';
  if ((!head && request.method !== 'GET') || !request.url.startsWith(scope)) return;
  const url = new URL(request.url);
  const relative = request.url.slice(scope.length);
  if (/^(?:static\/)?course-packs\//.test(relative)) {
    const result = courseFile(request,url);
    event.respondWith(head ? result.then(response => response.status === 0 ? response :
      new Response(null,{status:response.status,headers:response.headers})) : result);
  } else if (!head && request.mode === 'navigate') {
    event.respondWith(navigate(request,url));
  } else if (!head && entries.has(url.pathname)) {
    event.respondWith(readCached(shellName, url.origin+url.pathname).then(file => file || fetch(request)));
  }
});
