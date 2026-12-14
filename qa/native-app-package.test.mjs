import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test from 'node:test';

const dist = resolve(process.env.QA_NATIVE_APP_DIST || 'uniapp-English/dist/build/app');
const room = join(dist, 'hybrid/html/room');
const manifest = JSON.parse(await readFile(join(dist, 'manifest.json'), 'utf8'));
const android = manifest.plus.distribute.google;

test('App resource bundle dispatches the native room to its local HTML entry', async () => {
  const service = await readFile(join(dist, 'app-service.js'), 'utf8');
  assert.match(service, /\/hybrid\/html\/room\/index\.html/);
  const html = await readFile(join(room, 'index.html'), 'utf8');
  const referenced = [...html.matchAll(/(?:href|src)="\.\/([^"?]+)(?:\?[^"]*)?"/g)];
  assert(referenced.length >= 20);
  for (const [, asset] of referenced) assert((await stat(join(room, asset))).isFile(), asset);
});

test('native room lesson logic and hosted WebView bridge are bundled', async () => {
  for (const path of ['bootstrap-app.js', 'protected-entry.js', 'host-credits.mjs',
    'room-language-lesson.mjs', 'room-language-scene.js', 'room-language-ui.js',
    'vendor/uni.webview.1.5.8.js', 'vendor/three/three.module.js']) {
    assert((await stat(join(room, path))).isFile(), path);
  }
});

for (const recording of ['compare', 'dry', 'explain', 'pick', 'put', 'record', 'share',
  'transfer-put', 'transfer-water', 'water']) {
  test('native room includes offline audio ' + recording, async () => {
    const path = join(room, 'assets/course-audio', 'room-' + recording + '.mp3');
    assert((await stat(path)).size > 1000);
  });
}

test('native learning includes the two local course manifests and imagery', async () => {
  const packs = join(dist, 'static/course-packs');
  for (const path of ['manifest.json', 'garden-v1/cover.webp', 'garden-v1/pictures.webp',
    'science-v1/cover.webp']) assert((await stat(join(packs, path))).size > 100);
});

test('debug tooling and developer notes are excluded from the App room', async () => {
  for (const path of ['serve-demo.mjs', 'serve.py', 'frameworks', 'validation',
    'browser-self-check.json', 'CHANGELOG.md', 'StartPreview.cmd', 'scripts']) {
    await assert.rejects(stat(join(room, path)), { code: 'ENOENT' });
  }
});

test('Android package configuration requests only normal network and vibration permissions', () => {
  assert.equal(android.custompermissions, true);
  assert.deepEqual(android.permissions, [
    'INTERNET', 'ACCESS_NETWORK_STATE', 'ACCESS_WIFI_STATE', 'VIBRATE',
  ].map(name => '<uses-permission android:name="android.permission.' + name + '"/>'));
});

test('Android package configuration disables storage and phone prompts and OAID', () => {
  assert.equal(android.permissionExternalStorage.request, 'none');
  assert.equal(android.permissionPhoneState.request, 'none');
  assert.equal(android.enableOAID, false);
});

test('every textbook and built-in lesson has its exact offline word and example recordings', async () => {
  const { createHash } = await import('node:crypto');
  const rows = JSON.parse(await readFile(new URL('../backend-English/src/data/pep-scenes-v1.json', import.meta.url), 'utf8'));
  const lessons = JSON.parse(await readFile(new URL('../backend-English/src/data/lesson-speech-v1.json', import.meta.url), 'utf8'));
  const ids = [...new Set([...rows, ...lessons].flatMap(row => [row[4],row[5]]))];
  assert(ids.length > 0);
  for (let i=0; i<ids.length; i+=16) {
    await Promise.all(ids.slice(i,i+16).map(async id => {
      assert.match(id,/^[a-f0-9]{24}$/);
      const data = await readFile(join(dist, 'static/pronunciation', id.slice(0,2), id + '.mp3'));
      assert.equal(createHash('sha256').update(data).digest('hex').slice(0,24), id);
    }));
  }
  assert((await readFile(join(dist, 'app-service.js'), 'utf8')).includes('/static/pronunciation/'));
});
