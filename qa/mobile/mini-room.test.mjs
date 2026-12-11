import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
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
