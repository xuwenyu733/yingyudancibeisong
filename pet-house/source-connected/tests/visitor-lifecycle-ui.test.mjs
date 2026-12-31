import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
let playwright;try{playwright=await import(process.env.PET_ROOM_PLAYWRIGHT_MODULE?pathToFileURL(resolve(process.env.PET_ROOM_PLAYWRIGHT_MODULE)).href:'playwright');}catch{}
const root=fileURLToPath(new URL('../',import.meta.url));
test('visitor lifecycle rejects late responses and reports recoverable failures',{skip:!playwright&&'Requires Playwright',timeout:45000},async t=>{
 const server=createServer(async(req,res)=>{try{const path=new URL(req.url,'http://local').pathname;if(path==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/social.css"><link rel="stylesheet" href="/visitor.css"><body></body>');return;}
 if(path==='/pet-house.js'){res.setHeader('Content-Type','text/javascript');res.end('export function mountPetHouse(){return {api:{setRoomVisitors(){}},ready:Promise.resolve(),dispose(){}};}');return;}
 const file=resolve(root,'.'+path);if(!file.startsWith(root))throw Error('path');res.setHeader('Content-Type',extname(file)==='.css'?'text/css':'text/javascript');res.end(await readFile(file));}catch{res.writeHead(404);res.end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{browser=await playwright.chromium.launch({headless:true,...process.env.PET_ROOM_CHROMIUM_EXECUTABLE?{executablePath:process.env.PET_ROOM_CHROMIUM_EXECUTABLE}:{}});const url='http://127.0.0.1:'+server.address().port;
 async function fixture(run){const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(8000);try{await page.goto(url,{waitUntil:'domcontentloaded'});await page.evaluate(()=>{window.now=100000;Date.now=()=>now;window.timers=new Map();let serial=0;window.setInterval=fn=>{timers.set(++serial,fn);return serial;};window.clearInterval=id=>timers.delete(id);window.tick=()=>{now+=3000;for(const fn of timers.values())fn();};window.guest={id:'a'.repeat(32),publicId:'PET-AAAAAAAAAA',name:'来访朋友',roomId:'room-2',floor:1};});await run(page);assert.deepEqual(errors,[]);}finally{await page.close();}}
 async function owner(page){await page.evaluate(async()=>{const {createVisitorPanel}=await import('/visitor-ui.js');window.polls=[];window.sceneGuests=[];window.ownerApi={getState:()=>({ready:true}),getEstate:()=>({estate:{activeRoomId:'room-1'}}),setRoomVisitors:value=>sceneGuests=value,selectEstateRoom:async()=>{throw Error('楼层暂时无法打开');}};window.visitorPanel=createVisitorPanel({client:{request:()=>new Promise(resolve=>polls.push(resolve)),post:async()=>({ok:true})},getApi:()=>ownerApi});polls[0]({visitors:[guest]});});await page.locator('.room-visitors').waitFor({state:'visible'});}
 await t.test('an old poll cannot revive a guest after the host ends the visit',()=>fixture(async page=>{await owner(page);await page.evaluate(()=>tick());await page.getByRole('button',{name:'结束来访朋友的参观'}).click();await page.locator('.room-visitors').waitFor({state:'hidden'});await page.evaluate(()=>polls[1]({visitors:[guest]}));assert(await page.locator('.room-visitors').isHidden());assert.equal(await page.evaluate(()=>sceneGuests.length),0);}));
 await t.test('a friend joining, leaving or changing floors cannot steal the remaining visitor control',()=>fixture(async page=>{
  await owner(page);
  const end=page.getByRole('button',{name:'结束来访朋友的参观'});
  await end.focus();
  await page.evaluate(()=>{
   window.kept=document.activeElement;
   window.other={...guest,id:'b'.repeat(32),publicId:'PET-0000000000',name:'新来的朋友'};
   tick();polls[1]({visitors:[guest,other]});
  });
  await page.getByText('新来的朋友',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>kept===document.activeElement),true);
  await page.evaluate(()=>{tick();polls[2]({visitors:[{...guest,roomId:'room-1',floor:0}]});});
  await page.getByText('1 楼 · 在这里').waitFor();
  assert.equal(await page.evaluate(()=>kept===document.activeElement),true);
 }));
 await t.test('a failed floor switch stays visible at phone landscape height and does not double-open',()=>fixture(async page=>{
  await page.setViewportSize({width:568,height:320});
  await owner(page);
  await page.evaluate(()=>{
   window.visits=0;
   ownerApi.selectEstateRoom=async()=>{visits++;await new Promise(r=>{window.releaseRoom=r});throw Error('请先完成当前装修');};
  });
  const go=page.getByRole('button',{name:'2 楼 · 去看看'}).first();
  await go.click();
  await page.evaluate(()=>{tick();polls[1]({visitors:[guest,{...guest,id:'b'.repeat(32),publicId:'PET-BBBBBBBBBB',name:'新朋友'}]});});
  await page.getByText('新朋友',{exact:true}).waitFor();
  const enabled=await go.isEnabled();
  await page.evaluate(()=>releaseRoom());
  const notice=page.locator('.room-visitors [role="status"]').filter({hasText:'请先完成当前装修'});
  await notice.waitFor({timeout:1800});
  assert.equal(enabled,false);
  assert.equal(await page.evaluate(()=>visits),1);
  assert(await go.isEnabled());
 }));

 await t.test('heartbeat ordering does not rebuild rows and steal keyboard focus',()=>fixture(async page=>{await owner(page);await page.evaluate(()=>{window.other={...guest,id:'b'.repeat(32),publicId:'PET-BBBBBBBBBB',name:'另一位朋友'};tick();polls[1]({visitors:[guest,other]});});await page.getByRole('button',{name:'结束来访朋友的参观'}).focus();await page.evaluate(()=>{window.focusBefore=document.activeElement;tick();polls[2]({visitors:[other,guest]});});assert.equal(await page.evaluate(()=>document.activeElement===focusBefore),true);}));
 await t.test('failed floor navigation is visible and does not reject an event handler',()=>fixture(async page=>{await owner(page);await page.getByRole('button',{name:'2 楼 · 去看看'}).click();await page.getByRole('status').filter({hasText:'楼层暂时无法打开'}).waitFor();assert(await page.locator('.room-visitors').isVisible());}));
 await t.test('switching floors starts a fresh heartbeat and ignores an old rejection',()=>fixture(async page=>{
  await page.evaluate(async()=>{const {openFriendVisit}=await import('/social-visit.js');window.beats=[];window.visitData={host:{name:'主人'},activePet:'apricot-fox',floors:[0,1].map(floor=>({id:'room-'+(floor+1),floor,name:(floor+1)+'楼',scene:{roomLevel:0,layout:null,stored:[],appearance:{wallColor:'cream',flooring:null}},decoration:{}}))};window.opened=openFriendVisit({id:'x',client:{identity:{publicId:'PET-AAAAAAAAAA',name:'访客'},visit:async()=>visitData,post:async(path,data)=>{if(path==='visit-presence'&&data.active){beats.push(data);if(beats.length===1)return new Promise((resolve,reject)=>window.rejectOld=()=>reject(Object.assign(Error('过期旧响应'),{status:403})));}return {ok:true};}}});});
  await page.waitForFunction(()=>beats.length===1);await page.getByRole('button',{name:'切换参观楼层'}).click();await page.getByRole('button',{name:'2 楼 · 2楼'}).click();await page.waitForFunction(()=>beats.some(b=>b.roomId==='room-2'));await page.evaluate(()=>rejectOld());await page.evaluate(()=>opened);assert(await page.locator('.social-visit').isVisible());assert.match(await page.locator('.social-visit-status').innerText(),/正在参观 2楼.*点击家具可以互动/);await page.getByRole('button',{name:'返回我的小屋'}).click();assert.equal(await page.evaluate(()=>timers.size),0);
 }));
 await t.test('a failed invitation load reopens the panel with its actionable error',()=>fixture(async page=>{
  await page.evaluate(async()=>{const {createFriendsPanel}=await import('/social-ui.js');window.paused=false;const invitation={id:'invite',direction:'received',state:'accepted',name:'朋友',expiresAt:new Date(Date.now()+60000).toISOString()};window.panel=createFriendsPanel({client:{identity:{publicId:'PET-AAAAAAAAAA'},overview:async()=>({friends:[],incoming:[],outgoing:[],blocks:[],invitations:[invitation]}),visit:async()=>{throw Error('参观加载失败，请重试');}},onVisiting:value=>paused=value});panel.open('invites');});await page.getByRole('button',{name:'再次参观'}).click();await page.locator('.social-status').filter({hasText:'参观加载失败，请重试'}).waitFor();assert(await page.locator('.social-panel').isVisible());assert.equal(await page.evaluate(()=>paused),false);
 }));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
