// Standalone browser tests. Only bundled assets and intercepted fixture APIs are used.
import assert from 'node:assert/strict';
import { resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium, devices } from 'playwright';
import test from 'node:test';

const origin = 'http://127.0.0.1:49991';
const token = sub => Buffer.from(JSON.stringify({sub})).toString('base64url') + '.fixture';
const headers = {'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'*',
  'Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
const childKey = 'wq-practice-child:alpha';
const browser = await chromium.launch({executablePath:process.env.QA_CHROMIUM_EXECUTABLE || undefined});
test.after(() => browser.close());

async function launch(t,mobile,api,withProfile = true) {
  const root = resolve(mobile ? process.env.QA_H5_DIST || 'uniapp-English/dist/build/h5'
                              : process.env.QA_PC_DIST || 'frontend-English/dist');
  const ctx = await browser.newContext({
    ...mobile ? devices['Pixel 7'] : {viewport:{width:1320,height:810}},
    serviceWorkers:'block',
    storageState:{cookies:[],origins:[{origin,localStorage:withProfile ? [
      {name:'wq_token',value:token('alpha')},{name:childKey,value:'first'},
    ] : []}]},
  });
  t.after(() => ctx.close());
  ctx.setDefaultTimeout(7500);
  await ctx.route('**/*',async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({status:204,headers});
    if (url.pathname.startsWith('/api/')) {
      const json = await api(req,url.pathname.slice(4));
      return route.fulfill({headers,json:json ?? {}});
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/blank') return route.fulfill({contentType:'text/html',body:'<title>switch</title>'});
    const path = resolve(root,'.' + (req.isNavigationRequest() ? '/index.html' : url.pathname));
    if (relative(root,path).startsWith('..') || isAbsolute(relative(root,path))) return route.abort();
    return route.fulfill({path});
  });
  return ctx;
}

for (const mobile of [false,true]) {
  const label = mobile ? 'H5' : 'PC';
  for (const failure of ['pending','invalid']) {
    test(label + ' recovers from weekly report failure (' + failure + ') without changing the child',async t => {
      const profile = {id:'first',nickname:'学生甲',grade:3};
      const ready = Promise.withResolvers();
      const release = Promise.withResolvers();
      let requests = 0;
      const ctx = await launch(t,mobile,async (req,path) => {
        if (path === '/children') return {currentChildId:'first',items:[profile]};
        if (path === '/textbooks') return {items:[]};
        if (path === '/reports/weekly') {
          if (++requests === 1) {
            ready.resolve();
            if (failure === 'pending') await release.promise;
            else return '<html>gateway unavailable</html>';
          }
          return {child:profile,daily:[],wrongTop:[],studiedCount:3,accuracy:75,activeDays:1,streak:1,
            period:{start:'2026-12-05',end:'2026-12-11'},recallWindows:[],delayedRecall:{correct:0,total:0,accuracy:null}};
        }
      });
      const page = await ctx.newPage();
      try {
        await page.goto(origin + (mobile ? '/#/pages/parent/index' : '/parent'));
        await Promise.race([ready.promise,page.waitForTimeout(3500)]);
        assert.equal(requests,1);
        await page.getByText(failure === 'pending' ? /网络响应较慢/ : /数据暂时没读完整/).first().waitFor({timeout:18000});
        assert.equal(requests,1);
        await page.getByText('重新加载',{exact:true}).first().click();
        await page.getByText('学习词次',{exact:true}).first().waitFor();
        assert.equal(requests,2);
        assert.equal(await page.evaluate(k=>localStorage.getItem(k),childKey),'first');
      } finally { release.resolve(); }
    });
  }
  const study = origin + (mobile ? '/#/pages/study/play' : '/study');
  for (const preview of [true,false]) {
    test(label + ' ignores a late ' + (preview ? 'trial' : 'family') + ' login after a different sign-in',async t => {
      const held = Promise.withResolvers();
      t.after(() => held.resolve());
      const ctx = await launch(t,mobile,async (req,path) => {
        if (path === '/auth/options') return {browserEnabled:true};
        if (path === '/children' || path === '/textbooks') return {items:[],currentChildId:null};
        if (path.endsWith('/login') || path.endsWith('/browser')) {
          const old = req.frame().page() === first;
          if (old) await held.promise;
          return {token:token(old ? 'alpha' : 'bravo'),user:{},deviceKey:old ? 'a'.repeat(64) : undefined};
        }
      },false);
      const first = await ctx.newPage();
      const second = await ctx.newPage();
      async function login(page,trial) {
        await page.bringToFront();
        await page.goto(origin+(mobile ? '/#/pages/auth/login' : '/login'));
        if (!trial) {
          const fields = page.locator('.family-form input');
          await fields.nth(0).fill('fixture-only');
          await fields.nth(1).fill('UI-only-test-123');
        }
        const requested = page.waitForRequest(r=>r.method()==='POST' && r.url().includes('/auth/'));
        await page.getByRole('button',{name:trial ? '本机体验' : '进入学习',exact:true}).click();
        await requested;
      }
      try {
        await login(first,preview);
        await login(second,false);
        await second.waitForFunction(t=>localStorage.getItem('wq_token')===t,token('bravo'));
        await first.bringToFront();
        held.resolve();
        await first.getByText(/登录档案已切换/).first().waitFor();
        assert.equal(await first.evaluate(()=>localStorage.getItem('wq_token')),token('bravo'));
        assert.equal(await first.evaluate(()=>localStorage.getItem('wq_browser_device_key')),null);
      } finally { held.resolve(); }
    });
  }

  test(label + ' pauses private answers, resumes only the original child and shows the confirmed result on a full device',async t => {
    const sessionId = randomUUID();
    const submissions = [];
    const ctx = await launch(t,mobile,(req,path) => {
      if (path === '/children') return {currentChildId:'first',items:[{id:'first',nickname:'学生甲',grade:3},{id:'second',nickname:'学生乙',grade:4}]};
      if (path === '/study/practice') return {sessionId,childId:'first',grade:3,title:'写单词',
        words:[{id:'water',spelling:'water',meaning:'水',exercise:'write'}]};
      if (path === '/study/sessions') {
        submissions.push(req.postDataJSON());
        return {correct:0,total:1,mode:'normal',retryWords:1,earnedPoints:0,balance:20,learned:1,reviewed:0};
      }
    });
    const page = await ctx.newPage();
    const other = await ctx.newPage();
    await other.goto(origin + '/blank');
    const choose = id => other.evaluate(([key,id])=>localStorage.setItem(key,id),[childKey,id]);
    await page.bringToFront();
    // Advance only the performance clock. Four background minutes with the
    // sibling active must not count towards this child's receipt.
    await page.addInitScript(() => {
      let tick = 0;
      window.advancePractice = milliseconds => { tick += milliseconds; };
      Object.defineProperty(window.performance, 'now', { value: () => tick });
    });
    await page.goto(study);
    const button = name=>page.getByText(name,{exact:true}).first();
    await page.locator('.write-box input').fill('waetr');
    await page.evaluate(() => window.advancePractice(7400));
    await button('提交').click();
    await page.getByText(/「et」顺序反了/).first().waitFor();
    await choose('second');
    await button('学习档案已切换').waitFor();
    assert.equal(await page.locator('.quiz').count(),0);
    assert.equal(await button('继续这组练习').count(),0);
    await page.evaluate(() => window.advancePractice(240000));
    await choose('first');
    await button('继续这组练习').click();
    await button('下一题').click();
    await page.locator('.write-box input').fill('water');
    await page.evaluate(() => window.advancePractice(2900));
    await button('提交').click();
    await page.evaluate(()=>{
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key,value) {
        if (key.startsWith('wq-practice-recap-v1:')) throw new DOMException('Device full','QuotaExceededError');
        return write.call(this,key,value);
      };
    });
    await button('完成练习').click();
    await button('答对 0 / 1').waitFor();
    await button('再试时自己改对 1 词 · water').waitFor();
    await button('过一会儿，试着拼出「水」的英文。').waitFor();
    await button('首次作答 · 正确率 0%').waitFor();
    assert.equal(await page.locator('.score').count(),0);
    await page.getByText(/本机空间不足，刷新后可能无法回看/).first().waitFor();
    assert.deepEqual(submissions,[{sessionId,activeSeconds:10,answers:[{wordId:'water',answer:'waetr'}]}]);
    assert.deepEqual([...new URLSearchParams(page.url().split('?').at(-1))],[['receipt',sessionId]]);
    if (!mobile) await page.locator('.mistakes summary').click();
    await page.getByText(/第一次答了「waetr」/).first().waitFor();
    await page.reload();
    await button('答对 0 / 1').waitFor();
    assert.equal(submissions.length,1);
    assert(await page.evaluate(key=>Object.keys(localStorage).some(k=>k.startsWith('wq-practice-recap-v1:alpha:first') && JSON.parse(localStorage.getItem(k)).some(r=>r.sessionId===key)),sessionId));
    await choose('second');
    await button('还没有练习结果').waitFor();
    assert(!(await page.locator('body').innerText()).includes('waetr'));
  });
}
