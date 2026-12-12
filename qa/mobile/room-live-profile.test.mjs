// Run with the built PC and H5 directories via QA_PC_DIST and QA_H5_DIST. No account or live API is used.
import assert from 'node:assert/strict';
import { resolve, relative, isAbsolute } from 'node:path';
import { chromium, devices } from 'playwright';
import test from 'node:test';

const origin = 'http://127.0.0.1:49980';
const token = Buffer.from(JSON.stringify({sub:'room-fixture'})).toString('base64url') + '.fixture';
const key = 'wq-practice-child:room-fixture';
const generation = 'wq-child-selection-generation:room-fixture';
const authGeneration = 'wq-learning-session-generation-v1';
const headers = {'Access-Control-Allow-Origin':'*', 'Access-Control-Allow-Methods':'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers':'Content-Type, Authorization, X-Learning-Child'};
const child = id => ({id,nickname:id,grade:3});
const shell = '<!doctype html><title>第二个窗口</title>';
const browser = await chromium.launch({executablePath:process.env.QA_CHROMIUM_EXECUTABLE || undefined});
test.after(() => browser.close());

for (const mobile of [false,true]) {
  const label = mobile ? 'H5' : 'PC';
  const root = resolve(mobile ? process.env.QA_H5_DIST || 'uniapp-English/dist/build/h5'
                              : process.env.QA_PC_DIST || 'frontend-English/dist');
  for (const scenario of ['sibling','relogin','logout','pending']) {
    test(label + ' clears the previous room on ' + scenario,async t => {
      const context = await browser.newContext({
        ...mobile ? devices['Pixel 7'] : {viewport:{width:1320,height:810}},
        serviceWorkers:'block',
        storageState:{cookies:[], origins:[{origin,localStorage:[
          {name:'wq_token',value:token}, {name:key,value:'first'},
        ]}]},
      });
      const release = Promise.withResolvers();
      const ticketRequested = Promise.withResolvers();
      t.after(async () => {release.resolve();await context.close();});
      const tickets = [];
      const errors = [];
      let selected = 'first';
      await context.route('**/*', async route => {
        const req = route.request();
        const url = new URL(req.url());
        if (req.method() === 'OPTIONS') return route.fulfill({headers,status:204});
        if (url.pathname === '/api/v1/room-access/ticket') {
          const childId=req.postDataJSON().childId;
          tickets.push(childId);
          ticketRequested.resolve();
          if (scenario === 'pending' && tickets.length === 1) await release.promise;
          return route.fulfill({headers,json:{ticket:'f'.repeat(64),childId}});
        }
        if (url.pathname === '/api/children') return route.fulfill({headers,json:{
          currentChildId:selected,items:[child('first'),child('second')],
        }});
        if (url.pathname === '/api/auth/options') return route.fulfill({headers,json:{browserEnabled:true}});
        if (url.searchParams.get('host') === '1') return route.fulfill({
          contentType:'text/html; charset=utf-8',body:'<!doctype html><button>私人相册</button>',
        });
        if (url.origin !== origin) return route.abort();
        if (url.pathname === '/switch') return route.fulfill({contentType:'text/html; charset=utf-8',body:shell});
        const path = resolve(root,'.' + (req.isNavigationRequest() ? '/index.html' : url.pathname));
        if (relative(root,path).startsWith('..') || isAbsolute(relative(root,path))) return route.abort();
        return route.fulfill({path});
      });
      const page = await context.newPage();
      const second = await context.newPage();
      page.on('pageerror',e=>errors.push(e.message));
      page.setDefaultTimeout(4000);
      await second.goto(origin+'/switch');
      await page.goto(origin+(mobile?'/#/pages/room/index?activity=room-water':'/partner?activity=room-water'));
      await page.bringToFront();
      if(!mobile)await page.getByText('去小屋给小苗浇水',{exact:true}).click();
      await Promise.race([ticketRequested.promise,page.waitForTimeout(2000)]);
      assert.deepEqual(tickets,['first']);
      const frame = page.locator('iframe');
      if (scenario!=='pending') {
        await page.frameLocator('iframe').getByText('私人相册').waitFor();
        // Unrelated local progress changes must not dismiss the room.
        await second.evaluate(()=>localStorage.setItem('some-setting','1'));
        await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
        assert.equal(await frame.count(),1);
      }
      if (scenario==='sibling' || scenario==='pending') selected = 'second';
      await second.evaluate(({scenario,key,generation,authGeneration})=>{
        if(scenario==='logout') localStorage.removeItem('wq_token');
        else if(scenario==='relogin') localStorage.setItem(authGeneration,'new-session');
        else {
          localStorage.setItem(generation,'selected-second');
          localStorage.setItem(key,'second');
        }
      },{scenario,key,generation,authGeneration});
      release.resolve();
      await page.bringToFront();
      await frame.waitFor({state:'detached',timeout:2000});
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      assert.equal(await frame.count(),0);
      assert.equal(tickets.length,1,'do not enter another child’s room without an explicit action');
      if (scenario==='sibling'||scenario==='pending') {
        await page.getByText('进入我的小屋',{exact:true}).first().click();
        await page.frameLocator('iframe').getByText('私人相册').waitFor();
        assert.deepEqual(tickets,['first','second']);
        const src = new URL(await frame.getAttribute('src'));
        assert.equal(src.searchParams.get('activity'),null,'do not transfer the previous child’s task');
        assert.equal(new URLSearchParams(src.hash.slice(1)).get('roomChild'),'second');
      }
      assert.deepEqual(errors,[]);
    });
  }
}
