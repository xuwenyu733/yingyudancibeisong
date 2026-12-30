/* 宠物小屋离线服务工作者（清单110 PWA）：
 * 纯本地静态资源缓存策略——缓存优先回退到网络，安装时预缓存核心壳。
 * 本地模式可离线使用；联网账号、好友和MySQL同步需要服务器。
 * 只缓存静态文件，登录、私聊、存档和数据库接口不进入缓存。
 */
const ROOM_PATH = new URL(self.registration.scope).pathname;
const ROOM_SCOPE = ROOM_PATH === '/' ? '' : '@' + ROOM_PATH;
const CACHE = 'pet-room-v2420-quality-35' + ROOM_SCOPE;
const ownRoomCache = name => name.startsWith('pet-room-v') &&
  (ROOM_SCOPE ? name.endsWith(ROOM_SCOPE) : !name.includes('@'));
const ROOM_AUDIO = ['water','pick','put','share','dry','compare','record','explain','transfer-water','transfer-put']
  .map(id => './assets/course-audio/room-' + id + '.mp3');
const isRoomAudio = url => /\/assets\/course-audio\/room-[a-z-]+\.mp3$/.test(url.pathname);

const SHELL = [
  './index.html',
  './register-worker.js',
  './economy-client.mjs',
  './visible-ticker.mjs',
  './visit-notices.mjs',
  './room-backups.mjs',
  './pet-actor.mjs',
  './frame-systems.mjs',
  './request-id.mjs',
  './recovery-preview.mjs',
  './furniture-groups.mjs',
  './inventory-key.mjs',
  './pet-preview.js',
  './room.css?v=2.30.8',
  './room-hud.css?v=2.42.0-ui7',
  './profile-upgrade.css?v=2.42.0-ui7',
  './themes.css?v=2.30.5',
  './companion-ui.css',
  './companion-fx.css',
  './estate-ui.css',
  './design-ui.css',
  './room-access.css',
  './room-access.mjs',
  './room-interactivity.mjs',
  './room-graphics-recovery.js',
  './room-navigation.css?v=2.42.0-ui7',
  './room-navigation.js',
  './responsive-layout.mjs',
  './responsive-layout.css?v=2.42.0-ui7',
  './pet-settings-ui.js',
  './database-recovery.mjs',
  './database-recovery-ui.js',
  './database-sync.mjs',
  './demo-app.js',
  './drag-scroll.mjs',
  './room.js',
  './room-landscape.mjs?v=2.42.0',
  './room-landscape.css?v=2.42.0-ui7',
  './life-ui.css?v=2.42.0-ui7',
  './life-ui.js',
  './room-language-lesson.mjs',
  './room-word-focus.mjs',
  './room-language-ui.js',
  './assets/course-audio/room-sit-down.mp3',
  './assets/course-audio/room-light-up.mp3',
  './assets/course-audio/room-bed-time.mp3',
  './assets/course-audio/room-soft-pillow.mp3',
  './assets/course-audio/room-wear-hat.mp3',
  './assets/course-audio/room-wear-shoes.mp3',
  './assets/course-audio/room-find-book.mp3',
  './assets/course-audio/room-shelf-book.mp3',
  './assets/course-audio/room-take-basket.mp3',
  './assets/course-audio/room-choose-apple.mp3',
  './assets/course-audio/room-say-hello.mp3',
  './assets/course-audio/room-serve-plate.mp3',
  './assets/course-audio/room-rain-ready.mp3',
  './assets/course-audio/room-sun-ready.mp3',
  './assets/course-audio/room-birthday-cake.mp3',
  './assets/course-audio/room-birthday-gift.mp3',
  './room-language-scene.js',
  './garden-scenery.js',
  './studio.css?v=2.42.0-ui7',
  './studio-art.mjs',
  './studio-scene.js',
  './room-surround.mjs',
  './furniture-activity.mjs',
  './furniture-play-ui.js',
  './furniture-hints-ui.js',
  './activity-content.mjs',
  './adaptive-quality.mjs',
  './placement-assist.mjs',
  './visual-style.mjs',
  './cozy-props.mjs',
  './blueprint-progress.mjs',
  './craft-ui.js',
  './studio-ui.js',
  './life-stage.js',
  './adventure.css?v=2.42.0',
  './adventure-ui.js',
  './room-adventures.mjs',
  './life-client.mjs',
  './life-catalog.mjs',
  './life-engine.mjs',
  './life-photo.mjs',
  './protected-entry.js?v=2.42.0&bridge=2&gate=1',
  './host-credits.mjs?bridge=2',
  './design-ui.js',
  './design-plan.mjs',
  './companion-tutorial.css',
  './moving-ceremony.css',
  './bootstrap.js?v=2.42.0&bridge=2&gate=1&shell=35',
  './creative-ui.css',
  './social.css',
  './visitor.css',
  './visitor-ui.js',
  './visitor-scene.mjs',
  './visitor-avatar.mjs',
  './visit-interactions.mjs',
  './visit-sync.mjs',
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    try { await cache.addAll(SHELL); } catch { /* 预缓存失败不影响 SW 安装，后续按需缓存 */ }
    // The room shell still installs if an optional audio file isn't available yet.
    await Promise.allSettled(ROOM_AUDIO.map(path => cache.add(path)));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => ownRoomCache(k) && k !== CACHE).map(k => caches.delete(k)));
    self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // 只缓存同源本地资源，不拦截第三方
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/database')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // A new entry must see its matching shell before any unversioned modules.
    // Do not accumulate a copy of index.html for every unique embedded visit.
    if (request.mode === 'navigate') {
      try {
        const response = await fetch(request);
        if (response.ok && response.headers.get('content-type')?.includes('text/html') &&
            (url.pathname === ROOM_PATH || url.pathname === ROOM_PATH + 'index.html')) {
          await cache.put('./index.html', response.clone()).catch(() => {});
        }
        return response;
      } catch (error) {
        const fallback = await cache.match('./index.html');
        if (fallback) return fallback;
        throw error;
      }
    }
    const range = isRoomAudio(url) ? request.headers.get('range') : null;
    const cached = await cache.match(range ? url.href : request);
    if (range && cached) {
      const bytes = await cached.arrayBuffer();
      const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
      const suffix = match && !match[1] && match[2] ? Number(match[2]) : 0;
      const start = suffix ? Math.max(0, bytes.byteLength - suffix) : match?.[1] ? Number(match[1]) : -1;
      const end = match?.[1] && match[2] ? Math.min(Number(match[2]), bytes.byteLength - 1) : bytes.byteLength - 1;
      if (start < 0 || start > end || start >= bytes.byteLength) {
        return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + bytes.byteLength } });
      }
      return new Response(bytes.slice(start, end + 1), {
        status: 206,
        headers: {
          'Accept-Ranges': 'bytes', 'Content-Range': 'bytes ' + start + '-' + end + '/' + bytes.byteLength,
          'Content-Length': String(end - start + 1), 'Content-Type': cached.headers.get('content-type') || 'audio/mpeg',
        },
      });
    }
    if (cached) {
      // 后台静默更新（stale-while-revalidate）
      fetch(request).then(response => {
        if (response && response.ok && response.status !== 206) return cache.put(request, response.clone());
      }).catch(() => { /* 离线时忽略网络失败 */ });
      return cached;
    }
    const response = await fetch(request);
    if (response.ok && response.status !== 206) await cache.put(request, response.clone()).catch(() => {});
    return response;
  })());
});
