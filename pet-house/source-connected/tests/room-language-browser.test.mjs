import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

let playwright;
try {
  const module = process.env.PET_ROOM_PLAYWRIGHT_MODULE;
  playwright = await import(module ? pathToFileURL(resolve(module)).href : 'playwright');
} catch {}

const root = fileURLToPath(new URL('../', import.meta.url));
const fixture = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <link rel="stylesheet" href="/life-ui.css"><main id="app"></main>
  <script type="module">
  import { createLifePanel } from '/life-ui.js';
  import { createRoomLanguageView } from '/room-language-ui.js';
  window.completed = [];
  window.openLesson = (activity, childId = 'learner-a') => {
    window.panel?.dispose();
    window.panel = createLifePanel({
      client: { refresh() { throw Error('The demo lesson must not call the regular inventory service'); } },
      getApi: () => null, lessonAccountKey: childId, lessonChildId: childId,
      onLessonEvidence: (value) => completed.push(value)
    });
    panel.openLesson(activity);
  };
  if (new URL(location.href).searchParams.has('lightOnly')) {
    createRoomLanguageView({ container: document.getElementById('app'), activity: 'room-water',
      accountKey:'learner-light', childId:'learner-light', lightOnly:true, closeLabel:'返回小屋说明',
      onClose: () => { window.returnedToGuide = true; }, onEvidence: value => completed.push(value) });
  } else {
    openLesson('garden');
  }
  </script>`;

test('room English lesson plays recorded audio, accepts a real 3D click, survives rotation and resumes per child', {
  skip: !playwright && 'Requires Playwright', timeout: 45000,
}, async () => {
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (url.pathname === '/') {
        response.setHeader('Content-Type', 'text/html; charset=utf-8');
        return response.end(fixture);
      }
      const path = resolve(root, '.' + url.pathname);
      if (!path.startsWith(root.endsWith(sep) ? root : root + sep)) throw Error('invalid path');
      const type = { '.css': 'text/css', '.mp3': 'audio/mpeg' }[extname(path)] || 'text/javascript';
      let content = await readFile(path);
      if (url.pathname === '/room-language-scene.js') {
        content = content.toString().replace('  return {\n    setChoices', '  window.lessonSceneFixture = { canvas, camera, targets };\n  return {\n    setChoices');
      }
      response.setHeader('Content-Type', type);
      response.end(content);
    } catch {
      response.writeHead(404).end();
    }
  });
  let browser;
  try {
    await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
    browser = await playwright.chromium.launch({
      headless: true,
      ...(process.env.PET_ROOM_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PET_ROOM_CHROMIUM_EXECUTABLE } : {}),
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-webgl'],
    });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true }); const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const base = 'http://127.0.0.1:' + server.address().port;
    await page.goto(base);
    const lesson = page.locator('.room-language');
    const choice = (id) => lesson.locator('[data-choice="' + id + '"]');
    await page.waitForFunction(() => window.lessonSceneFixture?.targets.has('can'));
    assert.equal(await choice('can').isDisabled(), true);
    const recording = page.waitForResponse((response) => response.url().endsWith('/room-water.mp3') && response.ok());
    await lesson.locator('.room-language-task .room-language-listen').click();
    await recording;
    await page.waitForFunction(() => !document.querySelector('[data-choice="can"]').disabled);
    const modelPoint = (id) => page.evaluate((id) => {
      const { canvas, camera, targets } = window.lessonSceneFixture;
      const vector = targets.get(id).position.clone();
      vector.y += 0.3;
      vector.project(camera);
      const box = canvas.getBoundingClientRect();
      return { x: box.left + (vector.x + 1) * box.width / 2, y: box.top + (1 - vector.y) * box.height / 2 };
    }, id);
    const point = await modelPoint('can');
    await page.mouse.click(point.x, point.y, { button:'right' });
    assert.equal(await choice('plant').count(), 0, 'A secondary mouse button must not choose an answer.');
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await page.mouse.move(point.x + 35, point.y);
    await page.mouse.move(point.x, point.y);
    await page.mouse.up();
    assert.equal(await choice('plant').count(), 0, 'A drag that returns to its starting point is still a drag.');
    await page.evaluate(({ x, y }) => {
      const { canvas } = window.lessonSceneFixture;
      function touch(type, pointerId, isPrimary) {
        canvas.dispatchEvent(new PointerEvent(type, { pointerType:'touch', pointerId, isPrimary,
          clientX:x, clientY:y, button:0, bubbles:true }));
      }
      touch('pointerdown', 10, true);
      touch('pointerdown', 11, false);
      touch('pointerup', 11, false);
      touch('pointerup', 10, true);
    }, point);
    assert.equal(await choice('plant').count(), 0, 'Two contacts must not choose either scene object.');
    await page.mouse.click(point.x, point.y);
    await choice('plant').waitFor();
    await page.reload();
    await choice('plant').waitFor();
    await page.waitForFunction(() => window.lessonSceneFixture?.targets.has('plant'));
    assert.equal(await choice('plant').isDisabled(), false, 'The previous correct tool selection unlocks the next action after reload.');
    assert.equal(await lesson.locator('.room-language-transcript').isVisible(), false);
    assert.match(await lesson.locator('.room-language-prompt').innerText(), /水壶选好了/);
    await lesson.locator('.room-language-task .room-language-listen').click();
    assert.equal(await choice('plant').isDisabled(), false, 'Replaying an already heard step must leave its choices available.');
    const plantPoint = await modelPoint('plant');
    await page.touchscreen.tap(plantPoint.x, plantPoint.y);
    await lesson.getByRole('button', { name: '下一步', exact: true }).waitFor();
    await lesson.locator('.room-language-task .room-language-listen').click();
    await page.waitForFunction(() => !document.querySelector('.room-language-task .room-language-listen').innerText.includes('正在播放'));
    assert.match(await lesson.locator('.room-language-feedback').innerText(), /完成啦/);
    assert.doesNotMatch(await lesson.locator('.room-language-prompt').innerText(), /接下来/);
    await page.setViewportSize({ width: 760, height: 390 });
    await lesson.getByRole('button', { name: '轻量场景' }).click();
    await lesson.getByRole('button', { name: '下一步', exact: true }).click();
    assert.equal(await lesson.locator('.room-language-progress').innerText(), '第 2 / 4 步');

    await page.reload();
    await lesson.locator('.room-language-progress').waitFor();
    assert.equal(await lesson.locator('.room-language-progress').innerText(), '第 2 / 4 步');

    assert.equal(await choice('berries-2').isDisabled(), true, 'A new instruction must be heard or deliberately revealed.');
    const sameChildTab = await page.context().newPage();
    await sameChildTab.goto(base);
    assert.equal(await sameChildTab.locator('.room-language-progress').innerText(), '第 2 / 4 步');
    await lesson.getByRole('button', { name: '显示英文字幕' }).click();
    await choice('berries-2').click();
    await lesson.getByRole('button', { name: '下一步', exact: true }).click();
    await sameChildTab.getByText('第 3 / 4 步', { exact: true }).waitFor();
    assert.equal(await sameChildTab.locator('[data-choice="berries-2"]').count(), 0);
    await sameChildTab.close();

    await page.evaluate(() => openLesson('garden', 'learner-b'));
    assert.equal(await lesson.locator('.room-language-progress').innerText(), '第 1 / 4 步');
    await page.evaluate(() => openLesson('garden-transfer', 'learner-b'));
    assert.equal(await lesson.locator('.room-language-progress').innerText(), '第 1 / 2 步');
    await lesson.getByRole('button', { name: '看中文提示' }).click();
    await lesson.getByRole('button', { name: '收起中文提示' }).click();
    assert.equal(await lesson.locator('.room-language-cue').isVisible(), false);
    assert.equal(await lesson.locator('.room-language-transcript').isVisible(), false);
    await lesson.getByRole('button', { name: '显示英文字幕' }).click();
    assert.equal(await lesson.locator('.room-language-transcript').isVisible(), true);
    await lesson.getByRole('button', { name: '收起英文字幕' }).click();
    assert.equal(await lesson.locator('.room-language-transcript').isVisible(), false);
    assert.equal(await choice('blue-pot').isDisabled(), false);
    await choice('blue-pot').click();
    assert.ok(await lesson.locator('.room-language-transcript').isVisible());
    assert.ok(await lesson.locator('.room-language-help').isHidden());
    await lesson.getByRole('button', { name: '下一步', exact: true }).click();
    await lesson.getByRole('button', { name: '显示英文字幕' }).click();
    await choice('plate').click();
    await lesson.getByRole('button', { name: '看任务小结' }).click();
    const result = await page.evaluate(() => completed[0]);
    assert.equal(result.activity, 'garden-transfer');
    assert.equal(result.childId, 'learner-b');
    assert.deepEqual(result.steps.map((record) => record.assisted), [true, true]);
    const cards = lesson.locator('.room-language-review');
    assert.equal(await cards.count(), 2);
    assert.match(await lesson.locator('.room-language-done').innerText(), /借提示完成 2 步/);
    const last = cards.last();
    await last.locator('[data-review-recall]').click();
    assert.ok(await last.locator('[lang="en"]').isHidden());
    assert.ok(await last.getByText('把熟透的草莓放到盘子上。', {exact:true}).isVisible());
    await cards.first().locator('[data-review-listen]').click();
    await last.locator('[data-review-listen]').click();
    assert.equal(await cards.first().locator('[data-review-listen]').getAttribute('aria-busy'), null);
    await page.waitForFunction(() => !document.querySelector('[data-review-listen][aria-busy]'));
    assert.ok(await last.locator('[lang="en"]').isHidden());
    await last.locator('[data-review-recall]').click();
    assert.ok(await last.locator('[lang="en"]').isVisible());
    assert.deepEqual(await page.evaluate(() => completed), [result], 'recall is optional and never submits another completion');
    assert.deepEqual(errors, []);

    // Warm the same service worker shipped with the room, then play an untouched prompt offline.
    await page.evaluate(() => navigator.serviceWorker.register('/sw.js'));
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.evaluate(() => openLesson('garden-junior', 'learner-b'));
    await page.context().setOffline(true);
    const cachedRange = await page.evaluate(async () => {
      const response = await fetch('/assets/course-audio/room-dry.mp3', { headers: { Range: 'bytes=0-14' } });
      return { status: response.status, range: response.headers.get('Content-Range'), length: (await response.arrayBuffer()).byteLength };
    });
    assert.equal(cachedRange.status, 206);
    assert.equal(cachedRange.length, 15);
    assert.match(cachedRange.range, /^bytes 0-14\/\d+$/);
    await lesson.locator('.room-language-task .room-language-listen').click();
    await page.waitForFunction(() => !document.querySelector('[data-choice="dry"]').disabled);
    assert.equal(await lesson.locator('.room-language-transcript').isHidden(), true);
    await choice('dry').click();
    await lesson.getByRole('button', { name: '下一步', exact: true }).click();
    assert.equal(await lesson.locator('.room-language-progress').innerText(), '第 2 / 4 步');
    await page.context().setOffline(false);

    // No WebGL and no available audio should still provide the same scene choices.
    const fallback = await browser.newPage({ viewport: { width: 320, height: 660 }, hasTouch: true });
    await fallback.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (name, ...args) {
        return String(name).startsWith('webgl') ? null : original.call(this, name, ...args);
      };
      Object.defineProperty(window, 'speechSynthesis', { value: undefined });
    });
    await fallback.route('**/assets/course-audio/*.mp3', (route) => route.abort());
    await fallback.goto(base);
    await fallback.getByText('3D 暂不可用', { exact: false }).waitFor();
    await fallback.locator('.room-language-task .room-language-listen').click();
    await fallback.getByText('暂时无法播放音频，可读字幕后继续。').waitFor();
    assert.equal(await fallback.locator('.room-language-transcript').innerText(), 'Water the plant.');
    await fallback.locator('[data-choice="can"]').click();
    await fallback.locator('[data-choice="plant"]').click();
    const fallbackRecord = await fallback.evaluate(() => {
      const saved = JSON.parse(localStorage.getItem('word-quest-room-lesson:learner-a:garden:v1'));
      return saved.steps[0];
    });
    assert.deepEqual(fallbackRecord, { stepId: 'water', firstCorrect: true, assisted: true });
    assert.equal(await fallback.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    // Some speech providers immediately report end without producing audio.
    const silent = await browser.newPage({ viewport:{ width:360, height:700 }, hasTouch:true });
    await silent.addInitScript(() => {
      window.Audio = class { play(){ return Promise.reject(new Error('missing')); } pause(){} };
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices:() => [{ localService:true,lang:'en' }], speak(item){ item.onend?.(); }, cancel(){},
      }});
      window.SpeechSynthesisUtterance = class {};
    });
    await silent.goto(base + '/?lightOnly=1');
    const silentLesson = silent.locator('.room-language');
    await silentLesson.locator('.room-language-listen').first().tap();
    await silentLesson.locator('.room-language-transcript').waitFor({ timeout:3000 });
    await silentLesson.locator('[data-choice="can"]').tap();
    await silentLesson.locator('[data-choice="plant"]').tap();
    await silentLesson.getByRole('button', { name:'看任务小结' }).tap();
    assert.deepEqual(await silent.evaluate(() => completed[0].steps), [{stepId:'water',firstCorrect:true,assisted:true}]);
    await silent.close();

    const forced = await browser.newPage({ viewport:{ width:320, height:660 }, hasTouch:true });
    const sceneImports = [];
    forced.on('request', request => {
      if (new URL(request.url()).pathname === '/room-language-scene.js') sceneImports.push(request.url());
    });
    await forced.addInitScript(() => localStorage.setItem('word-quest-room-lesson-view','3d'));
    await forced.goto(base + '/?lightOnly=1');
    const forcedLesson = forced.locator('.room-language');
    assert.equal(await forcedLesson.getAttribute('data-view'), 'light');
    assert.equal(await forcedLesson.getByRole('button', { name:'3D 场景' }).count(), 0);
    assert.equal(await forcedLesson.getByRole('button', { name:'轻量场景' }).count(), 0);
    await forcedLesson.getByRole('button', { name:'看中文提示' }).tap();
    await forcedLesson.locator('[data-choice="can"]').tap();
    await forcedLesson.locator('[data-choice="plant"]').tap();
    await forcedLesson.getByRole('button', { name:'看任务小结' }).tap();
    const forcedRecord = await forced.evaluate(() => ({ evidence:completed[0], mode:localStorage.getItem('word-quest-room-lesson-view') }));
    assert.equal(forcedRecord.mode, '3d');
    assert.deepEqual(forcedRecord.evidence.steps, [{ stepId:'water', firstCorrect:true, assisted:true }]);
    assert.deepEqual(sceneImports, []);
    await forcedLesson.getByRole('button', { name:'返回小屋说明' }).tap();
    assert.equal(await forced.evaluate(() => window.returnedToGuide), true);
  } finally {
    await browser?.close();
    await new Promise((done) => server.close(done));
  }
});
