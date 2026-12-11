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
