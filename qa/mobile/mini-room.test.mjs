import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const dist = resolve(process.env.QA_MINI_APP_DIST || 'uniapp-English/dist/build/mp-weixin');
const file = name => readFile(resolve(dist,name),'utf8');
const json = async name => JSON.parse(await file(name));

test('WeChat build keeps business-domain checks enabled', async () => {
  const project = await json('project.config.json');
  assert.equal(project.setting.urlCheck,true);
});
test('WeChat routes the child to a compiled room WebView with message and load error handling', async () => {
  const app = await json('app.json');
  assert(app.pages.includes('pages/room/index'));
  assert.match(await file('pages/room/index.wxml'), /<web-view\b[^>]*\bsrc=[^>]*\bbindmessage=[^>]*\bbinderror=/);
});
test('WeChat room can rotate while study retains its portrait orientation', async () => {
  assert.equal((await json('pages/room/index.json')).pageOrientation,'auto');
  const app = await json('app.json');
  const study = await json('pages/study/play.json');
  assert.equal(study.pageOrientation ?? app.window.pageOrientation ?? 'portrait','portrait');
});
test('WeChat shows a recoverable failure if its room WebView cannot load', async () => {
  assert.match(await file('pages/room/index.js'),/小屋网页未能打开/);
  assert.match(await file('pages/room/index.wxml'),/>刷新<\/button>/);
});

test('mini program tooling decodes local image buffers used by the QR reader', async () => {
  // The plugin reads the QR code as bytes. Jimp 0.10 does not provide a
  // compatible remote URL reader with the fixed HTTP dependency.
  const fromApp = createRequire(new URL('../../uniapp-English/package.json', import.meta.url));
  const bytes = await readFile(new URL('../../uniapp-English/src/static/tab/book-v2.png', import.meta.url));
  for (const platform of ['weixin', 'baidu']) {
    const fromPlugin = createRequire(fromApp.resolve('@dcloudio/uni-mp-' + platform + '/package.json'));
    const { bitmap } = await fromPlugin('jimp').read(bytes);
    assert.equal(bitmap.width, bytes.readUInt32BE(16));
    assert.equal(bitmap.height, bytes.readUInt32BE(20));
    assert.equal(bitmap.data.length, bitmap.width * bitmap.height * 4);
  }
});
