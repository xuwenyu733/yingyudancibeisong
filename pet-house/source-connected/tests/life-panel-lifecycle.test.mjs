import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

let playwright;
try {
  const modulePath = process.env.PET_ROOM_PLAYWRIGHT_MODULE;
  playwright = await import(modulePath ? pathToFileURL(resolve(modulePath)).href : 'playwright');
} catch {}

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'http://room-panel.test';
const html = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/life-ui.css">
  <div id="app"><button>房间按钮</button></div>
  <script type="module">
    import { createLifePanel } from '/life-ui.js';
    window.createLifePanel = createLifePanel;
    window.intervals = new Set();
    const set = window.setInterval.bind(window);
    const clear = window.clearInterval.bind(window);
    window.setInterval = (...args) => {
      const id = set(...args);
      window.intervals.add(id);
      return id;
    };
    window.clearInterval = (id) => {
      window.intervals.delete(id);
      clear(id);
    };
  </script>`;

test('life panel unmount restores controls and stops late async work', {
  skip: !playwright && 'Requires Playwright',
}, async (t) => {
  const browser = await playwright.chromium.launch({
    headless: true,
    ...(process.env.PET_ROOM_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PET_ROOM_CHROMIUM_EXECUTABLE } : {}),
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    // This is a browser lifecycle test. Serve real modules through Playwright so
    // other network-heavy room suites cannot drop a transient loopback request.
    await page.route(origin + '/**', async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
      const path = resolve(root, '.' + pathname);
      if (!path.startsWith(root.endsWith(sep) ? root : root + sep)) return route.abort('accessdenied');
      const extension = extname(path);
      if (!['.css', '.js', '.mjs'].includes(extension)) return route.fulfill({ status: 404 });
      try {
        const body = await readFile(path);
        await route.fulfill({ contentType: extension === '.css' ? 'text/css' : 'text/javascript', body });
      } catch (error) {
        errors.push(pathname + ' ' + (error.code || error.message));
        await route.fulfill({ status: 404 });
      }
    });
    await page.goto(origin);
    assert.deepEqual(errors, []);
    await page.waitForFunction(() => typeof window.createLifePanel === 'function');

    async function fixture(run) {
      await page.evaluate(() => {
        window.paused = false;
        window.life = createLifePanel({
          client: { refresh: () => new Promise((_resolve, reject) => { window.rejectRefresh = reject; }) },
          getApi: () => ({ setPresentationPaused: (value) => { window.paused = value; } }),
        });
      });
      try {
        await run(page);
        assert.deepEqual(errors, []);
      } finally {
        await page.evaluate(() => window.life?.dispose());
      }
    }

    await t.test('disposing an open panel restores the room and clears the opened flag', () => fixture(async (page) => {
      await page.evaluate(() => { window.opening = life.open('garden'); });
      assert(await page.evaluate(() => document.querySelector('#app').inert && paused));
      await page.evaluate(() => life.dispose());
      assert.deepEqual(await page.evaluate(() => ({
        inert: document.querySelector('#app').inert, paused, opened: life.opened, timers: intervals.size,
      })), { inert: false, paused: false, opened: false, timers: 0 });
    }));

    await t.test('a late failed refresh cannot create retry controls after disposal', () => fixture(async (page) => {
      const count = await page.evaluate(async () => {
        window.opening = life.open('garden');
        life.dispose();
        let nodes = 0;
        const original = document.createElement;
        document.createElement = function (...args) { nodes++; return original.apply(this, args); };
        try {
          rejectRefresh(Error('迟到的网络错误'));
          await opening;
          return nodes;
        } finally {
          document.createElement = original;
        }
      });
      assert.equal(count, 0);
    }));

    async function galleryFixture(page) {
      await page.evaluate(async () => {
        life.dispose();
        const {newLifeState} = await import('/life-engine.mjs');
        window.visibility = visible => {
          Object.defineProperty(document,'hidden',{value:!visible,configurable:true});
          document.dispatchEvent(new Event('visibilitychange'));
        };
        window.published = {id:'1',authorName:'好友',title:'好友已撤下的作品',reactions:0,
          image:'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='};
        window.requests = 0;
        window.client = {
          refresh: async () => ({state:newLifeState(),serverNow:Date.now(),photos:[],albumLoaded:true,activeRoomId:'room-1'}),
          gallery: async () => ({posts:++requests===1?[published]:[],nextCursor:null}),
        };
        window.life = createLifePanel({client,getApi:()=>({setPresentationPaused(){}})});
        await life.open('gallery');
      });
      await page.getByText('好友已撤下的作品',{exact:true}).waitFor();
    }

    await t.test('returning from another tab never restores a withdrawn gallery entry from cache', () => fixture(async page => {
      await galleryFixture(page);
      await page.locator('[data-life-subtab="photo"]').click();
      await page.locator('[data-life-subtab="gallery"]').click();
      assert.equal(await page.evaluate(()=>requests),2);
      assert.equal(await page.locator('.life-photo-thumb').count(),0);
    }));

    await t.test('a background gallery drops stale images and ignores a late pre-withdrawal result', () => fixture(async page => {
      await galleryFixture(page);
      await page.evaluate(()=>visibility(false));
      assert.equal(await page.locator('.life-photo-thumb').count(),0);
      assert.equal(await page.evaluate(()=>requests),1);
      await page.evaluate(()=>{
        client.gallery=async()=>new Promise(resolve=>{window.finishOld=resolve;});
        visibility(true);
      });
      await page.waitForFunction(()=>!!window.finishOld);
      await page.evaluate(()=>{
        visibility(false);
        client.gallery=async()=>({posts:[],nextCursor:null});
        visibility(true);
        finishOld({posts:[published],nextCursor:null});
      });
      await page.locator('.life-gallery-tail').filter({hasText:'这里还没有作品'}).waitFor();
      assert.equal(await page.locator('.life-photo-thumb').count(),0);
    }));

    await t.test('a denied interaction removes stale gallery contents', () => fixture(async page => {
      await galleryFixture(page);
      await page.evaluate(()=>{client.act=async()=>{throw Object.assign(Error('作品已撤下'),{status:404});};});
      await page.getByRole('button',{name:'为好友已撤下的作品送出好看'}).click();
      await page.locator('.life-status').filter({hasText:'作品已撤下'}).waitFor();
      assert.equal(await page.locator('.life-photo-thumb').count(),0);
    }));

    await t.test('repeated open and dispose leaves no controls, timers or paused state', () => fixture(async (page) => {
      const result = await page.evaluate(async () => {
        life.dispose();
        for (let i = 0; i < 30; i++) {
          const panel = createLifePanel({
            client: { refresh: async () => ({}) },
            getApi: () => ({ setPresentationPaused: (value) => { window.paused = value; } }),
          });
          const opening = panel.open('garden');
          panel.dispose();
          await opening;
        }
        return {
          panels: document.querySelectorAll('.room-life-shade').length, timers: intervals.size,
          inert: document.querySelector('#app').inert, paused,
        };
      });
      assert.deepEqual(result, { panels: 0, timers: 0, inert: false, paused: false });
    }));

    await t.test('disposing an unopened panel does not resume a separately paused room', () => fixture(async (page) => {
      await page.evaluate(() => { window.paused = true; life.dispose(); });
      assert.equal(await page.evaluate(() => paused), true);
    }));
  } finally {
    await browser.close();
  }
});
