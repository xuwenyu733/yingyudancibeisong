// Run with the built PC and H5 directories via QA_PC_DIST and QA_H5_DIST. No account or live API is used.
import assert from 'node:assert/strict';
import { resolve, relative, isAbsolute } from 'node:path';
import { chromium, devices } from 'playwright';
import test from 'node:test';

const origin = 'http://127.0.0.1:49980';
const token = Buffer.from(JSON.stringify({sub:'room-fixture'})).toString('base64url') + '.fixture';
const key = 'wq-practice-child:room-fixture';
const headers = {'Access-Control-Allow-Origin':'*', 'Access-Control-Allow-Methods':'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers':'Content-Type, Authorization, X-Learning-Child'};
const child = id => ({id,nickname:id,grade:3});
const browser = await chromium.launch({executablePath:process.env.QA_CHROMIUM_EXECUTABLE || undefined});
test.after(() => browser.close());

for (const mobile of [false,true]) {
  const label = mobile ? 'H5' : 'PC';
  const root = resolve(mobile ? process.env.QA_H5_DIST || 'uniapp-English/dist/build/h5'
                              : process.env.QA_PC_DIST || 'frontend-English/dist');

  for (const failure of ['pending','offline','ready','surface-before-credits','lightweight']) {
    test(label + ' recovers after ticket — ' + failure,async t => {
      const context = await browser.newContext({
        ...mobile ? devices['Pixel 7'] : {viewport:{width:1320,height:810}},
        serviceWorkers:'block',
        storageState:{cookies:[], origins:[{origin,localStorage:[
          {name:'wq_token',value:token}, {name:key,value:'first'},
        ]}]},
      });
      const release = Promise.withResolvers();
      const firstFrame = Promise.withResolvers();
      t.after(async () => {release.resolve();await context.close();});
      let tickets = 0;
      let frames = 0;
      const errors = [];
      await context.route('**/*', async route => {
        const req = route.request();
        const url = new URL(req.url());
        if (req.method() === 'OPTIONS') return route.fulfill({headers,status:204});
        if (url.pathname === '/api/v1/room-access/ticket') {
          tickets++;
          return route.fulfill({headers,json:{ticket:String(tickets).repeat(64),childId:'first'}});
        }
        if (url.pathname === '/api/children') return route.fulfill({headers,json:{
          currentChildId:'first',items:[child('first')],
        }});
        if (url.searchParams.get('host') === '1') {
          frames++;
          if (frames===1) {
            firstFrame.resolve();
            if(failure==='pending') {await release.promise; return route.abort();}
            if(failure==='offline') return route.abort('internetdisconnected');
          }
          const html = `<button>我的小屋</button>
          <script>parent.postMessage({protocolVersion:1,type:'event',event:'${failure==='surface-before-credits'?'room-surface-ready':failure==='lightweight'?'room-recovery-shown':'host-credits-applied'}',
            hostId:new URLSearchParams(location.search).get('roomHostId'),detail:{eventIds:[]}},'*')</script>`;
          return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
        }
        if (url.origin !== origin) return route.abort();
        const path = resolve(root,'.' + (req.isNavigationRequest() ? '/index.html' : url.pathname));
        if (relative(root,path).startsWith('..') || isAbsolute(relative(root,path))) return route.abort();
        return route.fulfill({path});
      });
      const page = await context.newPage();
      page.on('pageerror',e=>errors.push(e.message));
      page.setDefaultTimeout(4500);
      await page.clock.install();
      await page.goto(origin+(mobile?'/#/pages/room/index?activity=room-water':'/partner?activity=room-water'), {waitUntil:'domcontentloaded'});
      if(!mobile)await page.getByText('去小屋给小苗浇水',{exact:true}).click();
      await Promise.race([firstFrame.promise,page.waitForTimeout(2000)]);
      assert.equal(tickets,1);
      assert.equal(frames,1);
      const retry = page.getByRole('button',{name:'重新连接',exact:true});
      const picture = page.frameLocator('iframe').getByText('我的小屋');
      const initialReady=['ready','surface-before-credits','lightweight'].includes(failure);
      if (initialReady) await picture.waitFor();
      await page.clock.fastForward(14_000);
      if (!initialReady) {
        assert(await retry.isVisible(),'14 秒内没有重连入口，宿主页为 '+(await page.locator('body').innerText()).trim());
        await retry.click();
        release.resolve();
        await picture.waitFor();
        const src = new URL(await page.locator('iframe').getAttribute('src'));
        assert.equal(src.searchParams.get('activity'),'room-water');
        assert.equal(new URLSearchParams(src.hash.slice(1)).get('roomTicket'),'2'.repeat(64));
        await page.clock.fastForward(14_000);
      }
      assert.equal(await retry.count(),0);
      if (mobile) await page.locator('.room-page[data-entry-state="ready"]').waitFor();
      assert.equal(tickets,initialReady?1:2);
      assert.equal(frames,tickets);
      assert.deepEqual(errors,[]);
    });
  }
}
