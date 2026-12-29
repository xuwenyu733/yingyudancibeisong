import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
let playwright;
try {
  const source=process.env.PET_ROOM_PLAYWRIGHT_MODULE;
  playwright=await import(source?pathToFileURL(resolve(source)).href:'playwright');
} catch {}

const root=fileURLToPath(new URL('../',import.meta.url));
const origin='http://paired-room.test';
const html=(await readFile(new URL('../index.html',import.meta.url),'utf8'))
  .replace('</head>','<meta name="wq-family-paired" content="1"></head>');

test('a lost pairing in the room frame explains reconnection and returns to the same host', {
  skip:!playwright&&'Requires Playwright', timeout:60000,
},async t=>{
  const browser=await playwright.chromium.launch({
    headless:true,...(process.env.PET_ROOM_CHROMIUM_EXECUTABLE?{executablePath:process.env.PET_ROOM_CHROMIUM_EXECUTABLE}:{}),
  });
  try {
    for(const phase of ['status','redeem','heartbeat','live']){
      await t.test(phase,async()=>{
        const page=await browser.newPage({viewport:{width:390,height:844}});
        try{
          const errors=[];
          page.on('pageerror',err=>errors.push(err.message));
          await page.addInitScript(()=>{
            if(location.pathname!=='/room/')return;
            const key='room-private-session:'+location.origin;
            sessionStorage.setItem(key,'c'.repeat(64));
            sessionStorage.setItem(key+':verified-child','{}');
          });
          let statuses=0;
          // All requests, including navigation and API calls, stay in the fixture.
          await page.route('**/*',async route=>{
            const url=new URL(route.request().url()),path=url.pathname;
            if(url.origin!==origin)return route.abort();
            if(path==='/')return route.fulfill({contentType:'text/html',body:
              '<script>window.received=[];addEventListener("message",e=>received.push(e.data))</script>'+
              '<iframe title="room" width="370" height="810" src="/room/?host=1&amp;roomHostId=qa-1#roomTicket='+'d'.repeat(64)+'&amp;roomChild=qa-child"></iframe>'});
            if(path==='/room/')return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
            if(path.startsWith('/api/v1/')){
              const stage=path.split('/').pop();
              if(stage==='status')statuses++;
              if(stage===phase||(phase==='live'&&statuses===2))return route.fulfill({status:428,json:{message:'配对已解除'}});
              if(stage==='status')return route.fulfill({json:{roomAccess:true}});
              const identity={accountKey:'learner-test'};
              if(stage==='redeem')return route.fulfill({json:{identity,childId:'qa-child',accessToken:'a'.repeat(64)}});
              if(stage==='me')return route.fulfill({json:{identity}});
              return route.fulfill({json:{ok:true}});
            }
            if(!path.startsWith('/room/')||!/\.(?:m?js|css)$/.test(path))return route.fulfill({status:404});
            const file=resolve(root,path.slice(6));
            if(!file.startsWith(root.endsWith(sep)?root:root+sep))return route.abort();
            return route.fulfill({path:file,contentType:path.endsWith('.css')?'text/css':'text/javascript'});
          });
          await page.goto(origin);
          const frame=page.frameLocator('iframe');
          await frame.getByText('这台设备需要重新配对',{exact:true}).waitFor({timeout:8000});
          assert.match(await frame.getByRole('alert').innerText(),/新配对码/);
          assert.equal(await frame.locator('canvas').count(),0);
          assert.equal(await frame.getByRole('button',{name:'重新连接'}).count(),0);
          assert.equal(await page.evaluate(()=>Object.keys(sessionStorage).some(k=>k.startsWith('room-private-session:'))),false);
          assert.equal(await page.evaluate(()=>document.querySelector('iframe').contentWindow.location.hash),'');
          await frame.getByRole('button',{name:'返回学习'}).click();
          await page.waitForFunction(()=>received.length>0);
          assert.deepEqual(await page.evaluate(()=>received.map(m=>[m.protocolVersion,m.event,m.hostId])),[[1,'room-access-exit','qa-1']]);
          assert.deepEqual(errors,[]);
        } finally {await page.close();}
      });
    }
  } finally {await browser.close();}
});
