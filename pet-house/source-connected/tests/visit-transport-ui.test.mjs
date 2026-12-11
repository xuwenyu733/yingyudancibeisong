import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
let playwright;try{playwright=await import(process.env.PET_ROOM_PLAYWRIGHT_MODULE?pathToFileURL(resolve(process.env.PET_ROOM_PLAYWRIGHT_MODULE)).href:'playwright');}catch{}
const root=fileURLToPath(new URL('../',import.meta.url));

test('canonical guest and owner transport lifecycle',{skip:!playwright&&'Requires Playwright',timeout:45000},async t=>{
 const server=createServer(async(req,res)=>{try{const path=new URL(req.url,'http://local').pathname;if(path==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset="utf-8"><body></body>');return;}
 if(path==='/pet-house.js'){res.setHeader('Content-Type','text/javascript');res.end(`export function mountPetHouse(options){window.mountOptions=options;window.mountCount=(window.mountCount||0)+1;window.applied=[];const api={greetOwnerPet(){return window.transport?.({type:'greet'});},applyRoomVisitState(value){applied.push(value);},setVisitInteractionTransport(callback,options){window.transport=callback;window.transportOptions=options;}};return {api,ready:Promise.resolve(),dispose(){window.mountDisposed=true;}};}`);return;}
 const file=resolve(root,'.'+path);if(!file.startsWith(root+sep)&&!file.startsWith(root))throw Error('path');res.setHeader('Content-Type',extname(file)==='.css'?'text/css':'text/javascript');res.end(await readFile(file));}catch{res.writeHead(404);res.end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{browser=await playwright.chromium.launch({headless:true,...process.env.PET_ROOM_CHROMIUM_EXECUTABLE?{executablePath:process.env.PET_ROOM_CHROMIUM_EXECUTABLE}:{}});const url='http://127.0.0.1:'+server.address().port;
 async function fixture(run){const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(3000);try{await page.goto(url);await page.evaluate(()=>{window.now=100000;Date.now=()=>now;window.timers=new Map();let serial=0;window.setInterval=fn=>{timers.set(++serial,fn);return serial;};window.clearInterval=id=>timers.delete(id);window.tick=()=>{now+=3000;for(const fn of timers.values())fn();};window.hidden=false;Object.defineProperty(document,'hidden',{get:()=>hidden});window.hide=()=>{hidden=true;document.dispatchEvent(new Event('visibilitychange'));};window.owner={publicId:'PET-OWNERAAAAA',name:'主人',roomId:'room-1',busy:false,pet:{sku:'apricot-fox',petName:'团团',outfit:'default',growthStage:1}};window.self={id:'invite',publicId:'PET-GUESTAAAAA',name:'客人',roomId:'room-1',floor:0,pet:{sku:'cloud-cat',petName:'云朵',outfit:'default',growthStage:2}};window.snap=(revision=1)=>({ok:true,generation:7,revision,homeRevision:window.homeRevision||1,serverNow:100000+revision,owner,visitors:[self]});window.calls=[];});await run(page);assert.deepEqual(errors,[]);}finally{await page.close();}}
 async function guest(page){await page.evaluate(async()=>{const {openFriendVisit}=await import('/social-visit.js');window.client={identity:{publicId:self.publicId,name:self.name},visit:async()=>({homeRevision:window.homeRevision||1,host:owner,activePet:owner.pet.sku,floors:[{id:'room-1',floor:0,name:'一楼',scene:{roomLevel:0,layout:null,stored:[],appearance:{wallColor:'cream',flooring:null}},decoration:{}}]}),request:async(path,options)=>{calls.push({path,...options});if(path==='visit-presence'&&options.data.active&&window.deferBeat)return new Promise(resolve=>window.finishBeat=resolve);return snap(path==='visit-action'?3:1);},post:async()=>({ok:true})};window.visit=await openFriendVisit({client,id:'invite'});});}
 await t.test('a guest keeps one canonical pet and submits only server-recognized intent',()=>fixture(async page=>{
  await guest(page);assert.deepEqual(await page.evaluate(()=>mountOptions.visitMode),{role:'guest',roomId:'room-1',selfPublicId:'PET-GUESTAAAAA',ownerPublicId:'PET-OWNERAAAAA'});
  assert.equal(await page.evaluate(()=>applied.at(-1).visitors[0].pet.petName),'云朵');
  await page.evaluate(()=>transport({type:'furniture',targetId:'sofa',position:{x:99,z:99},pet:{sku:'forged'}}));
  const sent=await page.evaluate(()=>calls.find(x=>x.path==='visit-action').data);assert.equal(sent.generation,7);assert.equal(sent.roomId,'room-1');assert.match(sent.requestId,/^[a-zA-Z0-9_-]+$/);assert.deepEqual(sent.action,{type:'furniture',targetId:'sofa'});
  assert.equal(await page.evaluate(()=>calls.filter(x=>x.path==='visit-presence'&&x.data.active)[0].data.join),true);
  await page.evaluate(()=>visit.close());assert.equal(await page.evaluate(()=>timers.size),0);
 }));
 await t.test('an older heartbeat cannot undo an accepted furniture action',()=>fixture(async page=>{
  await guest(page);await page.evaluate(()=>{window.deferBeat=true;tick();});await page.waitForFunction(()=>typeof finishBeat==='function');await page.evaluate(()=>transport({type:'furniture',targetId:'sofa'}));await page.evaluate(()=>finishBeat(snap(2)));assert.equal(await page.evaluate(()=>applied.at(-1).revision),3);
  assert.equal(await page.evaluate(()=>calls.filter(x=>x.path==='visit-presence'&&x.data.active).at(-1).data.join),undefined);await page.evaluate(()=>visit.close());
 }));
 await t.test('a late guest action returns the current floor roster to the renderer',()=>fixture(async page=>{
  await guest(page);
  await page.evaluate(()=>{
   client.request=async path=>{
    if(path==='visit-action')return new Promise(resolve=>window.finishAction=resolve);
    return snap(9);
   };
   window.pendingAction=transport({type:'furniture',targetId:'sofa'});
   tick();
  });
  await page.waitForFunction(()=>applied.at(-1).revision===9);
  const result=await page.evaluate(async()=>{
   finishAction({...snap(5),visitors:[self,{publicId:'PET-OLDGUEST01',roomId:'room-1'}]});
   const rendered=await pendingAction;
   return {revision:rendered.revision,visitors:rendered.visitors.map(row=>row.publicId)};
  });
  assert.deepEqual(result,{revision:9,visitors:['PET-GUESTAAAAA']});
  await page.evaluate(()=>visit.close());
 }));
 await t.test('an unreceived action response reports uncertainty and reconciles through presence',()=>fixture(async page=>{
  await guest(page);
  const timing=await page.evaluate(async()=>{
   const setTimeoutOriginal=window.setTimeout;
   window.setTimeout=(callback,delay,...args)=>setTimeoutOriginal(callback,delay===10000?30:delay,...args);
   client.request=async(path,{signal})=>{
    if(path==='visit-action'){
     self.action={id:'confirmed-seat',kind:'seat',targetId:'sofa'};
     return new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('朋友连接暂时不可用，请稍后重试')),{once:true}));
    }
    return snap(9);
   };
   try{await transport({type:'furniture',targetId:'sofa'});return 'success';}
   catch(error){return error.message;}
  });
  assert.equal(timing,'暂时没收到互动结果，正在同步小屋状态…');
  await page.locator('.social-visit-status').filter({hasText:timing}).waitFor();
  await page.waitForFunction(()=>applied.at(-1).visitors[0].action?.id==='confirmed-seat');
  assert.equal(await page.getByRole('button',{name:'结束互动',exact:true}).isEnabled(),true);
  await page.evaluate(()=>visit.close());
 }));
 await t.test('keyboard focus enters the visit dialog, wraps and returns to the opener',()=>fixture(async page=>{
  await page.evaluate(()=>{
   window.visitOpener=document.createElement('button');visitOpener.textContent='打开参观';document.body.append(visitOpener);
   const other=document.createElement('button');other.textContent='小屋按钮';document.body.append(other);visitOpener.focus();
  });
  await guest(page);
  const modal=page.getByRole('dialog',{name:'好友房间参观'});
  assert.equal(await modal.getAttribute('aria-modal'),'true');
  const active=()=>page.evaluate(()=>({label:document.activeElement.getAttribute('aria-label'),inside:!!document.activeElement.closest('.social-visit')}));
  assert.deepEqual(await active(),{label:'返回我的小屋',inside:true});
  for(let i=0;i<4;i++){await page.keyboard.press('Tab');assert.equal((await active()).inside,true);}
  for(let i=0;i<4;i++){await page.keyboard.press('Shift+Tab');assert.equal((await active()).inside,true);}
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(()=>document.activeElement===visitOpener),true);
  assert.equal(await modal.count(),0);
 }));
 await t.test('Tab stays in the visit when the focused action button disappears',()=>fixture(async page=>{
  await guest(page);
  await page.evaluate(async()=>{
   let revision=10;
   client.request=async(path,options)=>{
    if(path==='visit-action')self.action=options.data.action.type==='cancel'?null:{id:'occupied-seat',kind:'seat',targetId:'sofa'};
    return snap(++revision);
   };
   await transport({type:'furniture',targetId:'sofa'});
  });
  const end=page.getByRole('button',{name:'结束互动',exact:true});
  await end.focus();await page.keyboard.press('Enter');await end.waitFor({state:'hidden'});
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(()=>!!document.activeElement.closest('.social-visit')),true);
  await page.evaluate(()=>visit.close());
 }));
 await t.test('keyboard greeting uses the same canonical intent and visible feedback',()=>fixture(async page=>{
  await guest(page);
  const greet=page.getByRole('button',{name:'和主人打招呼',exact:true});
  await greet.focus();await page.keyboard.press('Enter');
  await page.getByRole('status').filter({hasText:'正在和朋友打招呼'}).waitFor();
  assert.deepEqual(await page.evaluate(()=>calls.filter(call=>call.path==='visit-action').map(call=>call.data.action)),[{type:'greet'}]);
  await page.evaluate(()=>hide());
  assert.equal(await greet.getAttribute('aria-disabled'),'true');
  await page.evaluate(()=>visit.close());
 }));
 await t.test('hiding a guest removes actors, aborts polling and sends an inactive beacon',()=>fixture(async page=>{
  await guest(page);await page.evaluate(()=>{window.deferBeat=true;tick();});await page.waitForFunction(()=>typeof finishBeat==='function');await page.evaluate(()=>hide());assert.equal(await page.evaluate(()=>transport),null);assert.equal(await page.evaluate(()=>timers.size),0);assert.equal(await page.evaluate(()=>applied.at(-1).visitors.length),0);assert.equal(await page.evaluate(()=>calls.at(-1).data.active),false);assert.equal(await page.evaluate(()=>calls.at(-1).keepalive),true);await page.evaluate(()=>finishBeat(snap(9)));assert.equal(await page.evaluate(()=>applied.at(-1).visitors.length),0);await page.evaluate(()=>visit.close());
 }));
 await t.test('the guest can end a seat or switch furniture without waiting for lease expiry',()=>fixture(async page=>{
  await guest(page);await page.evaluate(()=>{window.actionRevision=10;client.request=async(path,options)=>{calls.push({path,...options});if(path==='visit-action'){const action=options.data.action;self.action=action.type==='cancel'?null:{id:'action-'+(++actionRevision),kind:'seat',targetId:action.targetId};}return snap(++actionRevision);};});
  await page.evaluate(()=>transport({type:'furniture',targetId:'sofa'}));assert.equal(await page.getByRole('button',{name:'结束互动',exact:true}).isEnabled(),true);
  await page.evaluate(()=>transport({type:'furniture',targetId:'sofa'}));assert.deepEqual(await page.evaluate(()=>calls.filter(x=>x.path==='visit-action').map(x=>x.data.action.type)),['furniture','cancel']);
  await page.evaluate(()=>transport({type:'furniture',targetId:'sofa'}));await page.evaluate(()=>transport({type:'furniture',targetId:'table'}));
  const last=await page.evaluate(()=>calls.filter(x=>x.path==='visit-action').slice(-2).map(x=>x.data.action));assert.equal(last[0].type,'cancel');assert.match(last[0].actionId,/^action-/);assert.deepEqual(last[1],{type:'furniture',targetId:'table'});
  await page.getByRole('button',{name:'结束互动',exact:true}).click();assert.equal(await page.getByRole('button',{name:'结束互动',exact:true,includeHidden:true}).isDisabled(),true);await page.evaluate(()=>visit.close());
 }));
 await t.test('a changed public floor refreshes once while unchanged snapshots keep the renderer',()=>fixture(async page=>{
  await guest(page);assert.equal(await page.evaluate(()=>mountCount),1);
  await page.evaluate(()=>{const previous=client.visit;client.visit=async(...args)=>{const value=await previous(...args);value.floors[0].name='新的布置';return value;};window.homeRevision=2;client.request=async(path,options)=>{calls.push({path,...options});return snap(2);};tick();});
  await page.waitForFunction(()=>mountCount===2);await page.locator('.social-visit-status').filter({hasText:'新的布置'}).waitFor();await page.evaluate(()=>tick());assert.equal(await page.evaluate(()=>mountCount),2);await page.evaluate(()=>visit.close());
 }));
 await t.test('host seat preflight publishes the current actor without accepting guest coordinates',()=>fixture(async page=>{
  await page.evaluate(async()=>{const {createVisitorPanel}=await import('/visitor-ui.js');window.ownerApplied=[];window.ownerApi={getState:()=>({ready:true}),getEstate:()=>({estate:{activeRoomId:'room-1'}}),getVisitActorState:()=>({position:{x:1,z:2},busy:false,seatId:null}),applyRoomVisitState:value=>ownerApplied.push(value),setRoomVisitors(){},setVisitInteractionTransport:callback=>window.hostTransport=callback};window.panel=createVisitorPanel({client:{identity:{publicId:owner.publicId},request:async(path,options)=>{calls.push({path,...options});return snap(options.data?.action?2:1);}},getApi:()=>ownerApi});});await page.waitForFunction(()=>typeof hostTransport==='function');
  await page.evaluate(()=>hostTransport({type:'furniture',targetId:'sofa',seatId:'sofa',position:{x:99,z:99}}));
  const call=await page.evaluate(()=>calls.at(-1));assert.equal(call.path,'host-presence');assert.deepEqual(call.data.position,{x:1,z:2});assert.equal(call.data.seatId,null);assert.deepEqual(call.data.action,{type:'furniture',targetId:'sofa',seatId:'sofa'});
  await page.evaluate(()=>panel.setAway(true));assert.equal(await page.evaluate(()=>hostTransport),null);assert.equal(await page.evaluate(()=>calls.at(-1).data.active),false);await page.evaluate(()=>panel.dispose());assert.equal(await page.evaluate(()=>timers.size),0);
 }));
 await t.test('host action sends the renderer visitors on the current floor only',()=>fixture(async page=>{
  await page.evaluate(async()=>{
   const {createVisitorPanel}=await import('/visitor-ui.js');
   window.ownerApplied=[];
   const homeApi={getState:()=>({ready:true}),getEstate:()=>({estate:{activeRoomId:'room-1'}}),getVisitActorState:()=>({position:{x:1,z:2}}),applyRoomVisitState:value=>ownerApplied.push(value),setRoomVisitors(){},setVisitInteractionTransport:callback=>window.hostTransport=callback};
   const upstairs={...self,id:'second-invite',publicId:'PET-SECOND001',roomId:'room-2',floor:1};
   window.panel=createVisitorPanel({client:{identity:{publicId:owner.publicId},request:async(_path,options)=>{
    const acting=!!options.data.action;
    return {...snap(acting?2:1),owner:{...owner,action:acting?{id:'seat-1',kind:'seat',targetId:'sofa'}:null},visitors:[self,upstairs]};
   }},getApi:()=>homeApi});
  });
  await page.waitForFunction(()=>typeof hostTransport==='function');
  const result=await page.evaluate(async()=>{
   const rendered=await hostTransport({type:'furniture',targetId:'sofa'});
   return {action:rendered.owner.action.id,projected:ownerApplied.at(-1).visitors.map(row=>row.publicId),renderer:rendered.visitors.map(row=>row.publicId)};
  });
  assert.deepEqual(result,{action:'seat-1',projected:['PET-GUESTAAAAA'],renderer:['PET-GUESTAAAAA']});
  await page.evaluate(()=>panel.dispose());
 }));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});

