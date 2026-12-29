import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, relative, resolve, sep } from 'node:path';
import { chromium, devices, webkit } from 'playwright';
import { registerSwipeChecks } from './swipe-cases.mjs';
import { registerInterfaceChecks } from './interface-cases.mjs';
import { registerPocketRecovery } from './pocket-recovery-cases.mjs';
import { registerRoomOutbox } from './room-outbox-cases.mjs';
import { registerFamilySessions } from './family-session-cases.mjs';
import { registerLearningCloseout } from './learning-closeout-cases.mjs';

// Only loopback assets and synthetic family data are allowed in this suite.
const directory = resolve(process.argv[2] || 'uniapp-English/dist/build/h5');
const useWebKit = process.env.QA_H5_ENGINE === 'webkit';
const roomPreviewPath = process.env.QA_H5_ROOM_PATH || '/';
const recoveryOnly = process.argv.includes('--recovery');
const familyOnly = process.argv.includes('--family-sessions');
const outboxOnly = process.argv.includes('--room-outbox');
const closeoutOnly = process.argv.includes('--learning-closeout');
const interfaceOnly = process.argv.includes('--interface');
const swipeOnly = process.argv.includes('--swipe');
const desktopPreview = (outboxOnly || interfaceOnly || swipeOnly) && process.argv.includes('--desktop');
const mime = {
  '.html':'text/html', '.js':'text/javascript', '.css':'text/css',
  '.json':'application/json', '.png':'image/png', '.webp':'image/webp',
  '.svg':'image/svg+xml', '.mp3':'audio/mpeg', '.woff2':'font/woff2',
};
const child = { id:'fixture-child', nickname:'小小单词探险家', grade:2, newWordsPerDay:8, textbookId:'original-g2-home-v1' };
const older = { ...child, id:'fixture-older', nickname:'初中探险家', grade:7, textbookId:'original-g7-science-v1' };
const manifest = JSON.parse(await readFile(resolve(directory, desktopPreview ? 'course-packs/manifest.json' : 'static/course-packs/manifest.json'),'utf8'));
const lesson = manifest.lessons[0];
const unit = { id:lesson.unitId, title:'在花园里', order:1, free:true, locked:false, wordCount:8, learnedCount:lesson.words.length };
const book = { id:child.textbookId, name:'小小花园英语词书', publisher:'测试出版社', grade:2, volume:'上册', units:[unit] };
const junior = { ...book, id:older.textbookId, name:'校园科学英语词书', grade:7 };
const words = lesson.words.map(word => ({ ...word, unitId:unit.id, exercise:'read', wrongCount:1 }));
const packet = { childId:child.id, sessionId:'8f452b28-4020-4598-9d27-dbe8c97d950c', grade:2, title:unit.title, words };
const shop = { id:'fixture-chair', name:'测试小木椅', desc:'用于布局测试的家具', category:'furniture', price:10 };
const wallet = { childId:child.id, balance:36, ledger:[] };
const weekly = {
  child, daily:[{date:'2026-12-11',count:8}], wrongTop:[], studiedCount:8, accuracy:80,
  activeDays:1, streak:1, period:{start:'2026-12-05',end:'2026-12-11'},
  recallWindows:[], delayedRecall:{correct:0,total:0,accuracy:null}, practiceSuggestion:'回忆花园单词',
};
const api = {
  '/children':{currentChildId:child.id,items:[child,older]},
  '/study/today':{needChild:false,child,textbook:book,unit,words,studiedToday:0,dailyLimit:8,remaining:8,newRemaining:8,reviewDue:1,recallReady:1,recall30Ready:1,streak:1,member:false},
  '/study/practice':packet,
  '/study/review':{needChild:false,words,totalWrong:words.length},
  '/wrong-words':{items:words},
  ['/study/learned/'+unit.id]:{childId:child.id, items:words},
  '/textbooks':{items:[book,junior]},
  [`/units/${unit.id}/words`]:{words},
  '/reports/weekly':weekly,
  '/economy/wallet':wallet,
  '/economy/missions':{day:'2026-12-11',balance:36,checkIn:{done:false,streak:1,reward:10,rewardPreview:10},tasks:[]},
  '/economy/shop':{balance:36,items:[shop]},
  '/economy/inventory':{balance:36,items:[{...shop,owned:true}]},
  '/reminders/status':{enabled:false,accepted:false},
  '/auth/options':{browserEnabled:false},
};
const token = Buffer.from(JSON.stringify({sub:'fixture-family'})).toString('base64') + '.fixture';
const headers = {
  'Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Methods':'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers':'Content-Type, Authorization, X-Learning-Child',
};

const pages = [
  ['onboarding','auth/login','进入学习','.family-form',false],
  ['profile','child/create?from=parent','📋 创建学习档案','.form'],
  ['today','home/index','我的冒险路线','.hero'],
  ['partner','pet/index','学习赚积分，装扮伙伴小屋','.hero'],
  ['guardian','parent/index','切换孩子','.child-card'],
  ['store','shop/index','测试小木椅','.card.item'],
  ['bag','bag/index','测试小木椅','.room-btn'],
  ['report','report/index','学习周报','.page-head'],
  ['practice',`study/play?unitId=${unit.id}`,'看单词，选中文','.choices'],
  ['result','study/result?correct=4&total=4&earned=6','答对 4 / 4','.card.result'],
  ['room','room/index','学习小屋','.room-page iframe'],
];
const splitScreen = process.env.QA_H5_SPLIT_SCREEN === '1';
const viewports = splitScreen ? [
  ['split-narrow',375,760], ['split-half',592,760], ['split-wide',760,810], ['tablet-full',834,1110],
] : [
  ['compact',320,640], ['short',375,667], ['standard',390,844],
  ['large',430,932], ['tablet',768,1024],
];

async function createPreview() {
  const server = createServer(async (request,response) => {
    try {
      const url = new URL(request.url,'http://127.0.0.1');
      let path = resolve(directory,'.' + decodeURIComponent(url.pathname));
      const local = relative(directory,path);
      if (local === '..' || local.startsWith('..' + sep)) return response.writeHead(403).end();
      if (url.pathname === '/' || (desktopPreview && !extname(url.pathname))) path = resolve(directory,'index.html');
      if (!(await stat(path)).isFile()) return response.writeHead(404).end();
      return response.writeHead(200, {'Content-Type':mime[extname(path)] || 'application/octet-stream'}).end(await readFile(path));
    } catch {
      return response.writeHead(404).end();
    }
  });
  await new Promise((done,reject) => { server.once('error',reject); server.listen(0,'127.0.0.1',done); });
  return { server, origin:'http://127.0.0.1:' + server.address().port };
}

const preview = await createPreview();
let browser, browserServer, webkitWorkerExited = false;
const results = [];
const only = process.env.QA_H5_VIEWPORT_CASE ? new RegExp(process.env.QA_H5_VIEWPORT_CASE) : undefined;

async function check(name, run, { width=390,height=844, signedIn=true, intercept } = {}) {
  if (only && !only.test(name)) return;
  const context = await browser.newContext({
    ...(desktopPreview ? {} : devices[useWebKit ? (splitScreen ? 'iPad Pro 11' : 'iPhone 13') : 'Pixel 7']),
    viewport:{width,height}, screen:splitScreen ? height>834?{width:834,height:1194}:{width:1194,height:834} : {width,height}, serviceWorkers:'block',
  });
  const unknown = [];
  const errors = [];
  let current = child;
  try {
    if (signedIn) {
      await context.addInitScript(({ token, id, origin }) => {
        if (location.origin !== origin || localStorage.getItem('wq_token') ||
            sessionStorage.getItem('fixture-signed-in-once')) return;
        sessionStorage.setItem('fixture-signed-in-once','1');
        localStorage.setItem('wq_token', token);
        localStorage.setItem('wq-practice-child:fixture-family', id);
      }, { token,id:child.id,origin:preview.origin });
    }
    await context.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === preview.origin && !url.pathname.startsWith('/api/')) return route.continue();
      if (!['localhost','127.0.0.1'].includes(url.hostname)) return route.abort();
      if (request.method() === 'OPTIONS') return route.fulfill({status:204,headers});
      if (url.pathname === '/api/v1/room-access/ticket') {
        return route.fulfill({headers, json:{ticket:'a'.repeat(64),childId:child.id}});
      }
      if (url.pathname === roomPreviewPath && request.isNavigationRequest()) {
        return route.fulfill({headers, contentType:'text/html',body:'<!doctype html><title>室内测试页面</title><main>室内测试页面</main>'});
      }
      const key = url.pathname.slice(4);
      const replacement = await intercept?.(key,current,request);
      if (replacement?.abort) return route.abort(replacement.abort);
      if (replacement) return route.fulfill({headers,...replacement});
      if (key === '/children/fixture-older/current' && request.method() === 'POST') {
        current = older;
        return route.fulfill({headers, json:{currentChildId:older.id,child:older}});
      }
      if (key === '/children') return route.fulfill({headers,json:{currentChildId:current.id,items:[child,older]}});
      if (!url.pathname.startsWith('/api/') || !Object.hasOwn(api,key)) {
        unknown.push(request.method() + ' ' + url.pathname);
        return route.fulfill({status:404,headers,json:{message:'测试缺少接口响应'}});
      }
      return route.fulfill({headers,json:api[key]});
    });
    const page = await context.newPage();
    page.setDefaultTimeout(6500);
    page.on('pageerror', error => errors.push(error.message));
    const go = path => page.goto(preview.origin + (desktopPreview ? (interfaceOnly || swipeOnly ? '/' + path : '/home') : '/#/pages/' + path), {waitUntil:'domcontentloaded'});
    await run(page,go);
    assert.deepEqual(unknown,[],'unhandled fixture calls');
    assert.deepEqual(errors,[],'unhandled application errors');
    results.push({name,status:'passed',kind:'browser'});
  } catch (error) {
    results.push({name,status:'failed',kind:'browser',error:String(error.message),unknown,errors});
  } finally {
    await context.close();
  }
}

async function checkViewports() {
  for (const [device,width,height] of viewports) {
    for (const [name,path,visible,main,signedIn] of pages) {
      await check(`${name}-${device}-${width}`, async (page,go) => {
        await go(path);
        await page.getByText(visible,{exact:true}).first().waitFor();
        const control = page.locator(main).first();
        await control.waitFor();
        await control.scrollIntoViewIfNeeded();
        const size = await control.boundingBox();
        const widths = await page.evaluate(() => ({
          document:document.documentElement.scrollWidth, body:document.body.scrollWidth, available:window.innerWidth,
          overflow:document.body.scrollWidth > window.innerWidth + 1
            ? [...document.querySelectorAll('body *')].filter(el=>el.getBoundingClientRect().right > window.innerWidth + 1)
              .slice(-7).map(el=>[el.tagName,el.className,Math.round(el.getBoundingClientRect().right)])
            : [],
        }));
        assert(Math.abs(widths.available - width) <= 1, "mobile viewport was expanded: " + JSON.stringify(widths));
        if (widths.document > width + 1 && process.env.QA_H5_LAYOUT_EVIDENCE) {
          console.error(await page.evaluate(()=>JSON.stringify([...document.querySelectorAll('body *')]
            .filter(el=>el.scrollWidth>el.clientWidth + 1 && el.clientWidth>0)
            .map(el=>[el.tagName,el.className?.toString(),el.clientWidth,el.scrollWidth,getComputedStyle(el).overflowX]).slice(0,32))));
          await page.screenshot({path:resolve(process.env.QA_H5_LAYOUT_EVIDENCE, name+'-'+device+'.png'), fullPage:true});
        }
        assert(widths.document <= width + 1 && widths.body <= width + 1, JSON.stringify(widths));
        assert(size.x >= -1 && size.x + size.width <= width + 1, JSON.stringify(size));
        if (name === 'room') {
          assert(size.height > 120,'room stage must reserve height for the embedded view');
          const source = await control.getAttribute('src');
          assert(source && !source.includes(token) && !source.includes(encodeURIComponent(token)));
          assert.equal(new URL(source).hash.includes('roomTicket='),true);
        }
      }, {width,height,signedIn});
    }
  }

  await check('navigation-portrait-and-room-landscape', async (page,go) => {
    await go('pet/index');
    await page.getByText('学习赚积分，装扮伙伴小屋').waitFor();
    await page.setViewportSize({width:844,height:390});
    await page.getByText('请将设备转回竖屏').waitFor();
    assert.equal(await page.locator('#app').getAttribute('inert'),'');
    assert(await page.locator('.learning-portrait-guard').evaluate(el=>el === document.activeElement));
    await page.setViewportSize({width:390,height:844});
    await page.getByText('请将设备转回竖屏').waitFor({state:'hidden'});
    await page.getByText('🏠 进入学习小屋',{exact:true}).tap();
    await page.locator('.room-page iframe').waitFor();
    await page.setViewportSize({width:844,height:390});
    await page.getByText('学习小屋',{exact:true}).waitFor();
    assert(await page.getByText('请将设备转回竖屏').isHidden());
    // switchTab can remove the room without a hashchange or another resize.
    await page.locator('.room-page .page-back').tap();
    await page.waitForURL('**/#/pages/pet/index');
    await page.getByText('请将设备转回竖屏').waitFor();
    assert(await page.locator('#app').evaluate(el => el.inert));
    await page.setViewportSize({width:390,height:844});
    await page.getByText('请将设备转回竖屏').waitFor({state:'hidden'});
    assert.equal(await page.locator('#app').evaluate(el => el.inert), false);
    await page.getByText('🏠 进入学习小屋',{exact:true}).tap();
    await page.locator('.room-page iframe').waitFor();
  });

  await check('guardian-child-sheet-keyboard', async (page,go) => {
    async function focused(selector) {
      await page.waitForFunction(css => document.activeElement?.matches(css), selector, {timeout:2200})
        .catch(async error => {
          const active=await page.evaluate(() => document.activeElement?.outerHTML.slice(0,160));
          throw new Error('Expected keyboard focus on ' + selector + ', got ' + active + ' (' + error.message + ')');
        });
    }
    await go('parent/index');
    const open = page.getByRole('button',{name:'切换孩子'});
    await open.focus();
    await page.keyboard.press('Enter');
    const sheet = page.getByRole('dialog',{name:'选择孩子'});
    await sheet.waitFor();
    await focused('.sheet-close');
    await page.keyboard.press('Shift+Tab');
    await focused('#switch-child-sheet .btn-line');
    assert.equal(await page.evaluate(()=>document.activeElement?.textContent?.trim()),'添加孩子');
    await page.keyboard.press('Tab');
    await focused('.sheet-close');
    await page.keyboard.press('Escape');
    await sheet.waitFor({state:'hidden'});
    await focused('#switch-child-trigger');
  });

  await check('guardian-switch-child-with-touch', async (page,go) => {
    await go('parent/index');
    await page.getByText('切换孩子',{exact:true}).tap();
    await page.getByRole('dialog',{name:'选择孩子'}).getByText(older.nickname,{exact:true}).tap();
    await page.locator('.profile-name').filter({hasText:older.nickname}).waitFor();
    assert(await page.getByRole('dialog',{name:'选择孩子'}).isHidden());
  });

  await check('keyboard-navigation-tabs', async (page,go) => {
    await go('home/index');
    const parentTab = page.locator('uni-tabbar').getByRole('button',{name:'家长中心'});
    await parentTab.focus();
    await page.keyboard.press('Space');
    await page.getByText('切换孩子',{exact:true}).waitFor();
  });

  await check('disabled-keyboard-form-action', async (page,go) => {
    await go('auth/login');
    const enter = page.getByRole('button',{name:'进入学习',exact:true});
    await enter.waitFor();
    assert.equal(await enter.getAttribute('aria-disabled'),'true');
    assert.equal(await enter.getAttribute('tabindex'),'-1');
    await page.locator('#family-username input').fill('fixture-family');
    await page.locator('#family-password input').fill('sample-password');
    await page.waitForFunction(() => {
      const element = document.querySelector('.family-form uni-button');
      return element?.getAttribute('tabindex') === '0' && !element.hasAttribute('aria-disabled');
    });
  }, {signedIn:false});

  await check('room-back-keyboard', async (page,go) => {
    await go('room/index');
    await page.locator('.room-page iframe').waitFor();
    await page.getByRole('button',{name:'返回'}).press('Enter');
    await page.waitForURL(/\/pet\/index/);
  });

  await check('library-search-compact', async (page,go) => {
    await go('home/index');
    await page.locator('.pick-book').tap();
    const search=page.locator('.hub-search input');
    await search.fill('不存在的测试教材');
    await page.getByText('没有找到，换个关键词试试。').waitFor();
    await search.fill('小小花园');
    await page.locator('.hub-selects select').first().waitFor();
  }, {width:320,height:640});

  if (process.env.QA_H5_POCKET_RECOVERY === '1') {
    await registerPocketRecovery(check,{child,older,wallet,normalToday:api['/study/today']});
  }
}

async function checkRecovery() {
  const release = Promise.withResolvers();
  let held = false;
  const youngerToday = api['/study/today'];
  const olderUnit = { ...unit, id:'fixture-junior-unit', title:'校园科学实验' };
  const olderToday = { ...youngerToday, child:older, textbook:junior, unit:olderUnit, reviewDue:0 };
  async function openReviewUnit(page, go) {
    await go('home/index');
    await page.locator('.hub-card.learned').tap();
    await page.locator('.hub-word').first().waitFor();
  }

  await check('review-remaining-count-without-weekly-report', async (page,go) => {
    await openReviewUnit(page,go);
    await page.getByText('今天还可计入 2 个复习词，其余只作巩固，不重复发积分。',{exact:true}).waitFor();
    assert.equal(await page.locator('.hub-word').count(),words.length);
    assert.equal(await page.locator('.counters .star').count(),0);
    assert.equal(await page.locator('.hero .heading').innerText(), '待复习 1 个词');
    assert.equal((await page.locator('.hero .wq-start').innerText()).trim(), '先复习 1 个词');
  }, {width:320,height:640, intercept:key => {
    if (key === '/reports/weekly') return {status:503,json:{message:'周报暂不可用'}};
    if (key === '/study/today') return {json:{...youngerToday,reviewRemaining:2}};
  }});

  await check('completed-review-keeps-the-list-readable', async (page,go) => {
    await openReviewUnit(page,go);
    await page.getByText(/今天还可计入 0 个复习词/).waitFor();
    assert.equal(await page.locator('.hub-word').count(),words.length);
    assert.ok(await page.getByText(/开始复习 ·/).isEnabled());
    assert.equal(await page.getByText(/复习今天到期/).count(),0);
  }, {intercept:key => key === '/study/today' ? {json:{...youngerToday,reviewRemaining:0,reviewDue:0}} : undefined});

  await check('review-reloads-on-sibling-switch-in-another-tab', async (page,go) => {
    await openReviewUnit(page,go);
    const second = await page.context().newPage();
    try {
      await second.goto(preview.origin + '/#/pages/parent/index');
      await second.getByRole('button',{name:'切换孩子'}).tap();
      await second.getByRole('dialog',{name:'选择孩子'}).getByText(older.nickname,{exact:true}).tap();
      await second.locator('.profile-name').filter({hasText:older.nickname}).waitFor();
      await page.bringToFront();
      await page.locator('.hub-word').first().waitFor({state:'hidden'});
      await page.locator('.brand-child').filter({hasText:older.nickname}).waitFor();
      assert.equal(await page.locator('.hub-word').count(),0);
      assert.equal(await page.getByText(words[0].spelling,{exact:true}).count(),0);
    } finally { await second.close(); }
  }, {intercept:(key,current) => {
    if (current.id !== older.id) return;
    if (key === '/study/today') return {json:olderToday};
    if (key === '/wrong-words') return {json:{items:[]}};
    if (key === '/textbooks') return {json:{items:[{...junior,units:[{...olderUnit,learnedCount:0}]}]}};
  }});

  try {
    await check('today-discards-late-data-after-child-switch', async (page,go) => {
      const firstRequest = page.waitForRequest(request => request.url().endsWith('/study/today') && request.method() === 'GET');
      await go('home/index');
      const stale = await firstRequest;
      await page.locator('uni-tabbar').getByRole('button',{name:'家长中心'}).tap();
      await page.getByRole('button',{name:'切换孩子'}).tap();
      await page.getByRole('dialog',{name:'选择孩子'}).getByText(older.nickname,{exact:true}).tap();
      await page.locator('.profile-name').filter({hasText:older.nickname}).waitFor();
      await page.locator('uni-tabbar').getByRole('button',{name:'今日冒险'}).tap();
      const hero = page.locator('.hero .heading');
      await hero.filter({hasText:olderUnit.title}).waitFor();
      const delivered = page.waitForResponse(response => response.request() === stale);
      release.resolve();
      await delivered;
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      assert.equal(await hero.innerText(),olderUnit.title);
    }, { intercept:async (key,current) => {
      if (key !== '/study/today') return undefined;
      if (!held) {
        held = true;
        await release.promise;
        return {json:youngerToday};
      }
      return {json:current.id === older.id ? olderToday : youngerToday};
    }});
  } finally {
    release.resolve();
  }

  let attempts = 0;
  await check('weekly-report-recovers-after-network-failure', async (page,go) => {
    await go('report/index');
    const retry = page.getByRole('button',{name:'重新加载周报'});
    await retry.waitFor();
    assert(await page.getByText('最近没有反复出错的词。',{exact:true}).isHidden());
    assert(await page.getByText('0%',{exact:true}).isHidden());
    await retry.focus();
    await page.keyboard.press('Enter');
    await page.getByText(child.nickname + '的学习周报',{exact:true}).waitFor();
    assert.equal(attempts,2);
    assert(await retry.isHidden());
    assert(await page.getByText('80%',{exact:true}).isVisible());
  }, { width:320,height:640, intercept:(key) => {
    if (key !== '/reports/weekly') return undefined;
    attempts++;
    return attempts === 1 ? {abort:'internetdisconnected'} : {json:weekly};
  }});
}

try {
  if (useWebKit && process.platform === 'win32') {
    // Windows WebKit can hang on browser.close() after all contexts finish.
    // Own the worker explicitly, as in check-browser-journeys, so teardown
    // cannot hide a completed test report or touch a user's browser.
    browserServer = await webkit.launchServer({ host:'127.0.0.1' });
    browser = await webkit.connect(browserServer.wsEndpoint());
  } else {
    browser = useWebKit ? await webkit.launch() : await chromium.launch({executablePath:process.env.QA_CHROMIUM_EXECUTABLE || undefined});
  }
  if (swipeOnly) await registerSwipeChecks(check,{desktop:desktopPreview, child, unit, useWebKit});
  else if (interfaceOnly) await registerInterfaceChecks(check,{desktop:desktopPreview, api, book, unit, words});
  else if (outboxOnly) await registerRoomOutbox(check,{child,older});
  else if (familyOnly) await registerFamilySessions(check,{child,older,normalToday:api['/study/today']});
  else if (closeoutOnly) await registerLearningCloseout(check,{child,older,normalToday:api['/study/today'],unit});
  else if (recoveryOnly) await checkRecovery();
  else await checkViewports();
} finally {
  if (browserServer) {
    // On Windows, WebKit can exit normally while a child still holds a copy of
    // its stdio pipes. Node then never fires 'close'. Only use this fallback
    // for this runner's own child, after its successful OS exit.
    const worker = browserServer.process();
    const exited = new Promise((resolve, reject) => {
      const onExit = (code, signal) => {
        if (code !== 0 || signal) return reject(new Error('WebKit exited unexpectedly: '+(signal || code)));
        setTimeout(() => resolve(true), 1500).unref();
      };
      if (worker.exitCode !== null || worker.signalCode !== null) onExit(worker.exitCode, worker.signalCode);
      else worker.once('exit', onExit);
    });
    await browser?.close();
    webkitWorkerExited = await Promise.race([browserServer.close().then(() => false), exited]);
  } else await browser?.close();
  await new Promise(done=>{
    preview.server.close(done);
    preview.server.closeAllConnections();
  });
}

const passed = results.filter(result=>result.status === 'passed').length;
const suite = swipeOnly ? (desktopPreview ? 'desktop-swipe' : 'mobile-h5-swipe')
  : interfaceOnly ? (desktopPreview ? 'desktop-interface' : 'mobile-interface')
  : outboxOnly ? (desktopPreview ? 'desktop-room-outbox' : 'mobile-h5-room-outbox')
  : familyOnly ? 'mobile-h5-family-sessions' : closeoutOnly ? 'mobile-h5-learning-closeout'
  : recoveryOnly ? 'mobile-h5-recovery' : 'mobile-h5-viewport';
const report = JSON.stringify({suite,engine:useWebKit ? 'webkit' : 'chromium',fixture:preview.origin,passed,total:results.length,results},null,2);
if (!results.length || passed !== results.length) process.exitCode = 1;
// Do not cut a large redirected report short. Test/transport errors keep
// their actual non-zero exit status; a thrown test never reaches this point.
await new Promise((resolve, reject) => process.stdout.write(report + '\n', error => error ? reject(error) : resolve()));
if (webkitWorkerExited) process.exit(process.exitCode ?? 0);
