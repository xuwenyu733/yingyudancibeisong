import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const pages = JSON.parse(await readFile(new URL('../../uniapp-English/src/pages.json', import.meta.url), 'utf8'));
const tabs = pages.tabBar.list.flatMap(item => [item.iconPath, item.selectedIconPath]);

async function fixture(t, client, files) {
  const root = await mkdtemp(join(tmpdir(), 'wq-shell-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('../../' + client + '/scripts/build-offline-shell.mjs', import.meta.url));
  async function put(name, body) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), body);
  }
  for (const file of ['index.html', ...files]) await put(file, file);
  async function build() {
    execFileSync(process.execPath, [script, root], { stdio: 'pipe', env: { ...process.env, WQ_LOCAL_VOICE_PORT: '' } });
    const shell = await readFile(join(root, 'course-worker.js'), 'utf8');
    return {
      version: /const VERSION = "([a-f0-9]+)";/.exec(shell)[1],
      files: JSON.parse(/const FILES = (.+);/.exec(shell)[1]),
    };
  }
  return { build, put };
}

test('mobile offline shell caches both states of each current tab and refreshes after icon updates', async t => {
  const art = ['xiaoyu-avatar', 'fox', 'home-primary', 'home-junior', 'parent-tip', 'study-card', 'study-play']
    .map(name => 'static/illustrations/' + name + '.png');
  const other = ['static/tab/unused.png', 'static/course-packs/water.mp3', 'api/profile.json', 'static/illustrations/unknown.png'];
  const { build, put } = await fixture(t, 'uniapp-English', [...tabs, ...art, ...other]);
  const { version, files } = await build();
  assert.deepEqual(files, ['index.html', ...tabs, ...art].sort());
  await put(tabs[1], 'updated');
  assert.notEqual((await build()).version, version);
});

test('missing selected tab art is caught before distributing a broken offline shell', async t => {
  const { build } = await fixture(t, 'uniapp-English', tabs.slice(0, -1));
  await assert.rejects(build, /缺少有效的导航图标/);
});

test('desktop offline shell retains its brand mark without unrelated large images', async t => {
  const { build } = await fixture(t, 'frontend-English', ['illustrations/fox.png', 'illustrations/home-primary.webp', 'illustrations/home-primary.png']);
  assert.deepEqual((await build()).files, ['illustrations/fox.png', 'illustrations/home-primary.webp', 'index.html']);
});
