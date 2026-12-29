import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';

const desktop = 'frontend-English/public/course-packs';
const mobile = 'uniapp-English/src/static/course-packs';
const roomAudio = 'pet-house/source-connected/assets/course-audio';
const appRoomAudio = 'uniapp-English/hybrid/html/room/assets/course-audio';
const bytes = await readFile(join(desktop, 'manifest.json'));
const manifest = JSON.parse(bytes);
assert.deepEqual(bytes, await readFile(join(mobile, 'manifest.json')));
assert.equal(manifest.version, 1);
assert.deepEqual(manifest.lessons.map(({ grade }) => grade).sort(), [2, 7]);

const hashes = new Map();
async function verifyPair(left, right, path) {
  assert(path === posix.normalize(path) && /^[a-z0-9/-]+\.(?:webp|mp3)$/.test(path), path);
  const body = await readFile(join(left, path));
  assert.deepEqual(body, await readFile(join(right, path)), '资源版本不一致 ' + path);
  assert(body.length > 512 && body.length <= 196_608, '资源大小不符合课包要求 ' + path);
  hashes.set(left + '/' + path, createHash('sha256').update(body).digest('hex'));
}
const seed = await readFile('backend-English/src/data/seed.ts', 'utf8');
for (const lesson of manifest.lessons) {
  assert.equal(lesson.words.length, 8);
  assert(seed.includes(lesson.unitId.split('-').slice(0, -1).join('-')));
  const files = new Set([lesson.cover]);
  for (const [index, word] of lesson.words.entries()) {
    assert.equal(word.id, lesson.unitId + '-w' + String(index + 1).padStart(2, '0'));
    assert(seed.includes("['" + [word.spelling, word.phonetic, word.meaning, word.example].join("', '") + "']"));
    files.add(word.audio);
    files.add(word.exampleAudio);
    if (word.image) {
      assert(word.image.column >= 0 && word.image.column < word.image.columns);
      assert(word.image.row >= 0 && word.image.row < word.image.rows);
      files.add(word.image.src);
    }
  }
  for (const file of files) await verifyPair(desktop, mobile, file);
}
const prompts = ["sit-down","light-up","bed-time","soft-pillow","wear-hat","wear-shoes","find-book","shelf-book","take-basket","choose-apple","say-hello","serve-plate","rain-ready","sun-ready","birthday-cake","birthday-gift", 'water', 'pick', 'put', 'share', 'dry', 'compare', 'record', 'explain', 'transfer-water', 'transfer-put'];
for (const key of prompts) await verifyPair(roomAudio, appRoomAudio, 'room-' + key + '.mp3');
assert.equal((await readdir(roomAudio)).filter(name => /^room-.*\.mp3$/.test(name)).length, prompts.length);
const imageIndex = 'packages/learning-core/course-images.json';
const images = Object.fromEntries([...hashes.keys()].filter(key =>
  key.startsWith(desktop + '/') && key.endsWith('.webp')
).sort().map(key => [key.slice(desktop.length + 1), hashes.get(key)]));
if (process.argv.includes('--write-images')) {
  await writeFile(imageIndex, JSON.stringify(images, null, 2) + '\n', 'utf8');
}
assert.deepEqual(JSON.parse(await readFile(imageIndex, 'utf8')), images,
  '校对两端课包图片后，运行 node qa/check-course-assets.mjs --write-images 更新离线校验清单。');
console.log('Validated two versioned course packs, ' + hashes.size + ' mirrored media files, and stable seed IDs.');
