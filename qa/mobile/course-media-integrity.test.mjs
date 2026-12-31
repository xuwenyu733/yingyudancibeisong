import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const source = new URL('../../packages/learning-core/course-media.ts', import.meta.url);
const read = filename => readFileSync(new URL(filename, import.meta.url));
const { transformSync } = createRequire(new URL('../../uniapp-English/package.json', import.meta.url))('esbuild');
const { code } = transformSync(readFileSync(source, 'utf8'), { loader: 'ts', format: 'cjs', target: 'es2022' });

// Exercise the shared module with the actual cover, art and voice assets. Only
// CacheStorage and the network transport are replaced by in-memory fixtures.
function fixture(folder, route, lesson) {
  const prefix = 'https://school.invalid/' + route + 'course-packs/';
  const urls = [...new Set([lesson.cover, ...lesson.words.flatMap(w => [w.audio, w.exampleAudio, w.image?.src])].filter(Boolean))];
  const original = new Map(urls.map(name => [prefix + name, read(folder + name)]));
  const stored = new Map(original);
  const requests = [], writes = [];
  const response = (url, body) => new Response(body, { headers: { 'Content-Type': url.endsWith('.mp3') ? 'audio/mpeg' : 'image/webp' } });
  let dropWrites = false, concurrent = 0, peak = 0;
  const cache = {
    match: async url => stored.has(url) ? response(url, stored.get(url)) : undefined,
    put: async (url, value) => {
      writes.push(url);
      if(dropWrites)return;
      stored.set(url, Buffer.from(await value.arrayBuffer()));
    },
  };
  let badReply = false;
  const network = async (url, options) => {
    assert.equal(options.cache, 'reload');
    assert.equal(options.redirect, 'error');
    requests.push(url);
    concurrent++;
    peak=Math.max(peak,concurrent);
    await new Promise(done=>setImmediate(done));
    concurrent--;
    const bytes = original.get(url);
    return response(url, badReply ? bytes.subarray(0, 15) : bytes);
  };
  const module = { exports: {} };
  const load = path => {
    if (path === './learning-shell') return { learningCache: async () => cache };
    assert.match(path, /\.json$/);
    return JSON.parse(readFileSync(new URL(path, source), 'utf8'));
  };
  new Function('module', 'require', 'window', 'fetch', code)(module, load, { crypto: globalThis.crypto, setTimeout, clearTimeout }, network);
  const pack = { directory: prefix + lesson.id + '/', files: [...stored.keys()], receipt: null };
  return { ...module.exports, stored, original, pack, requests, writes, drop:()=>{dropWrites=true}, peak:()=>peak, fail: value => { badReply = value; } };
}

for (const [client, folder, route] of [
  ['PC', '../../frontend-English/public/course-packs/', ''],
  ['H5', '../../uniapp-English/src/static/course-packs/', 'static/'],
]) {
  const { lessons } = JSON.parse(read(folder + 'manifest.json'));
  test(client+' throttles simultaneous course downloads without omitting assets',async()=>{
    const f=fixture(folder,route,lessons[0]);
    f.stored.clear();
    await f.downloadMedia(f.pack);
    assert.ok(f.peak()>1 && f.peak()<=4,'peak media fetches '+f.peak());
    assert.equal(f.requests.length,f.pack.files.length);
    assert.equal(await f.offlineMediaReady(f.pack),true);
  });
  test(client+' a successful cache write promise alone is not an offline receipt',async()=>{
    const f=fixture(folder,route,lessons[0]);
    f.stored.delete(f.pack.files[0]);
    f.drop();
    await assert.rejects(f.downloadMedia(f.pack),/存储/);
    assert.equal(await f.offlineMediaReady(f.pack),false);
    assert.equal(f.requests.length,1);
  });
  test(client+' ignores a broken older picture when declaring a lesson offline-ready',async()=>{
    const f=fixture(folder,route,lessons[0]);
    const old=f.pack.directory+'earlier.webp';
    f.pack.receipt={words:[{courseImage:{src:old}}]};
    f.stored.set(old,Buffer.from('not a usable webp'));
    assert.equal(await f.offlineMediaReady(f.pack),false);
    f.stored.set(old,f.original.get(f.pack.files[0]));
    assert.equal(await f.offlineMediaReady(f.pack),true);
  });
  for (const lesson of lessons) test(client + ' ' + lesson.id + ' checks and repairs only damaged media', async () => {
    const f = fixture(folder, route, lesson);
    const legacy = f.pack.directory + 'earlier-cover.webp';
    f.stored.set(legacy, f.original.get(f.pack.files[0]));
    f.pack.receipt = { words: [
      { courseImage: { src: legacy } },
      { courseImage: { src: 'https://unrelated.invalid/photo.webp' } },
    ] };
    assert.equal(await f.offlineMediaReady(f.pack), true);
    await f.downloadMedia(f.pack);
    assert.deepEqual(f.requests, []);
    const targets = [...f.pack.files.filter(url => url.endsWith('.webp')), f.pack.files.find(url => url.endsWith('.mp3'))];
    for (const url of targets) {
      const original = f.original.get(url);
      const changed = Buffer.from(original);
      changed[changed.length - 1] ^= 1;
      for (const damaged of [original.subarray(0, 15), changed]) {
        f.stored.set(url, damaged);
        assert.equal(await f.offlineMediaReady(f.pack), false, url);
        f.fail(true);
        await assert.rejects(f.downloadMedia(f.pack), /课包还没下载完整/);
        assert.deepEqual(f.writes, []);
        f.fail(false);
        await f.downloadMedia(f.pack);
        assert.deepEqual(f.requests.splice(0), [url, url]);
        assert.deepEqual(f.writes.splice(0), [url]);
        assert.deepEqual(f.stored.get(url), original);
        assert.equal(await f.offlineMediaReady(f.pack), true);
      }
    }
  });
}
