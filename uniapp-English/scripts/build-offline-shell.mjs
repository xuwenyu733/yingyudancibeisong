import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(process.argv[2]);
const included = ['assets/', 'static/illustrations/', 'illustrations/'];
// Uni swaps the icon URL on selection. The inactive image can be the first
// request made after losing the connection, even for a tab visited online.
const pages = JSON.parse(await readFile(new URL('../src/pages.json', import.meta.url), 'utf8'));
const tabIcons = new Set(pages.tabBar.list.flatMap(item => [item.iconPath, item.selectedIconPath]));
const illustrations = new Set([
  'fox.png', 'xiaoyu-avatar.png', 'xiaoyu-avatar-sq.png', 'home-primary.png',
  'home-junior.png', 'parent-tip.png', 'study-card.png', 'study-play.png',
  'child-create.png','login-hero.png','shop-coats.jpg','shop-lights.jpg',
].map(name => 'static/illustrations/' + name));
const files = (await readdir(root, { recursive: true }))
  .map(path => path.replaceAll('\\', '/'))
  .filter(path => path === 'index.html' || path === 'icons.svg' || path === 'favicon.svg'
    || illustrations.has(path) || tabIcons.has(path)
    || (included.some(prefix => path.startsWith(prefix)) && /\.(?:js|css|webp|svg|woff2?)$/.test(path)))
  .sort();
if (!files.includes('index.html')) throw new Error('学习网页离线缓存缺少构建入口');
for (const icon of tabIcons) {
  if (!/^static\/tab\/[\w-]+\.png$/.test(icon) || !files.includes(icon)) {
    throw new Error('学习网页缺少有效的导航图标 ' + icon);
  }
}
// Only the local trial explicitly opts in. Never probe local ports from a public release.
const port = process.env.WQ_LOCAL_VOICE_PORT;
if (port && (!/^\d{4,5}$/.test(port) || +port < 1024 || +port > 65535)) throw Error('Invalid local voice port');
const html = resolve(root, 'index.html');
const previous = await readFile(html, 'utf8');
const clean = previous.replace(/<meta name="wq-local-voice" content="\d+">/g, '');
const next = port ? clean.replace('</head>', '<meta name="wq-local-voice" content="' + port + '"></head>') : clean;
const paired = process.env.VITE_PAIRED_LAN === '1' && !next.includes('name="wq-family-paired"')
  ? next.replace('</head>', '<meta name="wq-family-paired" content="1"></head>') : next;
if (previous !== paired) await writeFile(html, paired);
const digest = createHash('sha256');
for (const file of files) {
  digest.update(file).update('\0');
  digest.update(createHash('sha256').update(await readFile(resolve(root, file))).digest());
}
const tag = digest.digest('hex').slice(0, 18);
const worker = String.raw`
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
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== shellName).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  const url = new URL(request.url);
  const relative = request.url.slice(scope.length);
  if (/^(?:static\/)?course-packs\//.test(relative)) {
    event.respondWith((async () => {
      // An explicit repair must not replay an invalid cached response.
      if (request.cache === 'reload') return fetch(request);
      const cached = await (await caches.open(packName)).match(url.href);
      if (url.pathname.endsWith('/course-packs/manifest.json')) {
        const fresh = await fetch(request).catch(() => undefined);
        return fresh?.ok ? fresh : cached || fresh || Response.error();
      }
      if (!cached) return fetch(request);
      const range = request.headers.get('Range');
      if (!range) return cached;
      const bytes = await cached.arrayBuffer();
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      const start = match && !match[1] ? Math.max(0,bytes.byteLength-Number(match[2])) : Number(match?.[1]);
      const end = match?.[1] && match?.[2] ? Math.min(bytes.byteLength - 1, Number(match[2])) : bytes.byteLength - 1;
      if (!match || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + bytes.byteLength } });
      return new Response(bytes.slice(start, end + 1), { status: 206, headers: {
        'Content-Type': cached.headers.get('Content-Type') || 'audio/mpeg',
        'Content-Range': 'bytes ' + start + '-' + end + '/' + bytes.byteLength,
        'Content-Length': String(end - start + 1),
        'Accept-Ranges': 'bytes',
      } });
    })());
  } else if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const response = await fetch(request).catch(() => undefined);
      const isEntry = url.pathname === new URL(scope).pathname || url.pathname === new URL(indexUrl).pathname;
      const temporaryFailure = response && (response.status >= 500 || (isEntry && response.status === 404));
      if (response && !temporaryFailure) return response;
      return (await (await caches.open(shellName)).match(indexUrl)) || response || Response.error();
    })());
  } else if (entries.has(url.pathname)) {
    event.respondWith((async () => {
      const route = await (await caches.open(shellName)).match(url.origin + url.pathname);
      return route || fetch(request);
    })());
  }
});
`;
await writeFile(resolve(root, 'course-worker.js'), 'const VERSION = ' + JSON.stringify(tag) + ';\nconst FILES = ' + JSON.stringify(files) + ';\n' + worker);
