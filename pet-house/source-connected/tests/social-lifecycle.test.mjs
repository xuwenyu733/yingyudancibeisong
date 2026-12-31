import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
let playwright;try{playwright=await import(process.env.PET_ROOM_PLAYWRIGHT_MODULE?pathToFileURL(resolve(process.env.PET_ROOM_PLAYWRIGHT_MODULE)).href:'playwright');}catch{}
const root=fileURLToPath(new URL('../',import.meta.url));
test('friend chat drafts and asynchronous view lifecycle',{skip:!playwright&&'Requires Playwright',timeout:60000},async t=>{
 const server=createServer(async(req,res)=>{try{const path=new URL(req.url,'http://local').pathname;if(path==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/social.css"><body></body>');return;}
 if(path==='/pet-house.js'){res.setHeader('Content-Type','text/javascript');res.end('export function mountPetHouse(){let done;const ready=new Promise(resolve=>done=resolve);window.finishMount=done;return {ready,dispose(){done();}};}');return;}
 const file=resolve(root,'.'+path);if(!file.startsWith(root+sep)&&!file.startsWith(root))throw Error('path');res.setHeader('Content-Type',extname(file)==='.css'?'text/css':'text/javascript');res.end(await readFile(file));}catch{res.writeHead(404);res.end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{browser=await playwright.chromium.launch({headless:true,...(process.env.PET_ROOM_CHROMIUM_EXECUTABLE?{executablePath:process.env.PET_ROOM_CHROMIUM_EXECUTABLE}:{})});const url='http://127.0.0.1:'+server.address().port;
 async function pageFor(run,{hold=false,delaySend=false}={}){const page=await browser.newPage();try{await page.goto(url);await page.evaluate(async({hold,delaySend})=>{
  const {createFriendsPanel}=await import('/social-ui.js');window.histories=[];window.sent=[];let verified=false;const friends=[{publicId:'PET-AAAAAAAAAA',name:'甲',unread:0},{publicId:'PET-BBBBBBBBBB',name:'乙',unread:0}];window.client={identity:{publicId:'PET-CCCCCCCCCC'},overview:async()=>({friends,incoming:[],outgoing:[],invitations:[],blocks:[]}),messages:async id=>{if(hold&&verified)return new Promise(resolve=>histories.push({id,resolve}));verified=true;return {messages:[]};},send:async(id,text,clientId)=>{sent.push({id,text,clientId});const result={message:{id:'10',text,mine:true,sentAt:new Date().toISOString()}};return delaySend?new Promise(resolve=>window.finishSend=()=>resolve(result)):result;}};window.panel=createFriendsPanel({client});panel.open();
 },{hold,delaySend});await page.getByLabel('我的好友列表').getByRole('button',{name:'聊天',exact:true}).first().waitFor();await run(page);}finally{await page.close();}}
 async function chat(page,index=0){await page.locator('.social-panel nav').getByRole('button',{name:'好友',exact:true}).click();await page.getByLabel('我的好友列表').getByRole('button',{name:'聊天',exact:true}).nth(index).click();
  await page.waitForFunction(()=>!document.querySelector('.social-panel textarea').disabled);
  await page.evaluate(()=>{panel.open('chat');});
 }
 await t.test('a child can mask contact details locally and cannot send an invisible draft',()=>pageFor(async page=>{
  await chat(page);
  const field=page.getByLabel('聊天消息');
  const send=page.getByRole('button',{name:'发送',exact:true});
  const hide=page.getByRole('button',{name:'隐去联系方式'});
  await field.fill('和我玩，邮箱 friend@example.invalid，电话 138 0000 0000');
  await hide.click();
  assert.equal(await field.inputValue(),'和我玩，邮箱 （已隐去邮箱），电话 （已隐去电话）');
  assert.equal(await page.evaluate(()=>sent.length),0);
  await field.fill('\u200B\u2800');
  await send.click();
  await page.getByText(/请输入看得见的内容/).waitFor();
  assert.equal(await page.evaluate(()=>sent.length),0);
  await field.fill('⭐'.repeat(1001));
  await page.getByText('还有 1 个字符需要删减。',{exact:true}).waitFor();
  await send.click();
  assert.equal(await page.evaluate(()=>sent.length),0);
  await field.fill('我学会了一个词');
  assert(await hide.isHidden());
  await send.click();
  await page.getByRole('log').getByText('我学会了一个词',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>sent.length),1);
 }));

 await t.test('a retained chat expires individual rows even without a new message from the server',()=>pageFor(async page=>{
  await page.evaluate(()=>{
    client.messages=async(_peer,after)=>({messages:after?[]:[
      {id:'1',text:'短时样例',mine:false,remainingMs:1000,sentAt:new Date().toISOString()},
      {id:'2',text:'保留样例',mine:false,remainingMs:60000,sentAt:new Date().toISOString()},
    ]});
  });
  await chat(page);
  const log=page.getByRole('log');
  await log.getByText('短时样例').waitFor({timeout:950});
  await log.getByText('短时样例').waitFor({state:'detached',timeout:5600});
  assert.equal(await log.getByText('保留样例').count(),1);
 }));
 await t.test('one report at a time, without disclosing a late response in another chat',()=>pageFor(async page=>{
  await page.evaluate(()=>{
   window.posts=[];
   client.messages=async id=>({messages:[{id:id.endsWith('A')?'1':'2',text:'练习消息',mine:false,sentAt:new Date().toISOString()}]});
   client.post=(name,data)=>{posts.push([name,data]);return new Promise(resolve=>window.confirmedReport=resolve)};
  });
  await chat(page);
  await page.getByText('举报消息',{exact:true}).first().click();
  await page.getByText('索要个人信息',{exact:true}).first().click();
  const pending=await page.getByText('不友善内容',{exact:true}).first().isDisabled();
  await chat(page,1);
  await page.evaluate(()=>window.confirmedReport({ok:true}));
  await page.waitForTimeout(30);
  assert.equal(await page.getByText(/举报已提交/).count(),0);
  assert.equal(pending,true);
  assert.deepEqual(await page.evaluate(()=>posts),[['report',{messageId:'1',reason:'privacy'}]]);
 }));
 await t.test('incoming messages keep the focused report option and a failed report can be retried',()=>pageFor(async page=>{
  await page.evaluate(()=>{
   window.reportCount=0;
   const rows=[{id:'1',text:'原内容',mine:false,sentAt:new Date().toISOString()}];
   client.messages=async(_id,after)=>({messages:after?[]:rows});
   client.post=async()=>{if(++reportCount===1)throw Error('等一下再试');return {ok:true}};
  });
  await chat(page);
  await page.getByText('举报消息',{exact:true}).first().click();
  const reason=page.getByText('不友善内容',{exact:true}).first();
  await reason.focus();
  await page.evaluate(()=>{client.messages=async()=>({messages:[{id:'2',text:'新内容',mine:false,sentAt:new Date().toISOString()}]});});
  await page.getByText('新内容',{exact:true}).waitFor({timeout:6500});
  assert(await reason.evaluate(n=>document.activeElement===n));
  await reason.press('Enter');
  await page.getByText('等一下再试',{exact:true}).waitFor();
  assert(await reason.isEnabled());
  await reason.press('Enter');
  await page.getByText(/举报已提交/).waitFor();
  assert.equal(await page.evaluate(()=>reportCount),2);
 }));

 await t.test('opening 105 unread messages acknowledges only rendered batches, including older pages',()=>pageFor(async page=>{
  await page.evaluate(()=>{
   window.seenIds=[];
   const list=Array.from({length:105},(_,i)=>({id:String(i+1),text:'第'+(i+1)+'条',unread:true,mine:false,sentAt:new Date().toISOString()}));
   client.markRead=async(_peer,ids)=>seenIds.push([...ids]);
   client.messages=async(_peer,after,before)=>before?{messages:list.slice(0,5),hasOlder:false}:
     after?{messages:[]}:{messages:list.slice(5),hasOlder:true};
  });
  await chat(page);
  assert.equal(await page.getByRole('log').getByText('第1条',{exact:true}).count(),0);
  assert(await page.evaluate(()=>seenIds.flat().length<100 && !seenIds.flat().includes('6')));
  await page.getByRole('log').evaluate(node=>{node.scrollTop=0});
  await page.waitForFunction(()=>seenIds.flat().includes('6'));
  await page.getByText('查看更早的消息',{exact:true}).click();
  await page.getByRole('log').getByText('第1条',{exact:true}).waitFor();
  await page.getByRole('log').evaluate(node=>{node.scrollTop=0});
  await page.waitForFunction(()=>seenIds.flat().includes('1'));
  const seen=await page.evaluate(()=>seenIds.flat());
  assert.equal(new Set(seen).size,seen.length);
 }));
 await t.test('failed or stale searches cannot use the prior add action',()=>pageFor(async page=>{
  await page.evaluate(()=>{
   client.search=async id=>{
    if(id.endsWith('2'))throw Error('没有找到这个ID');
    if(id.endsWith('3'))await new Promise(resolve=>window.release=resolve);
    return {user:{publicId:id,name:'目标'+id.slice(-1)}};
   };
  });
  const input=page.getByLabel('朋友的账号ID'),button=page.getByRole('button',{name:'搜索ID'});
  const add=page.getByRole('button',{name:'添加朋友',exact:true});
  await input.fill('PET-1111111111');await button.click();await add.waitFor();
  await input.fill('PET-2222222222');await button.click();await page.getByText('没有找到这个ID').waitFor();
  assert.equal(await add.count(),0);
  await input.fill('PET-3333333333');await button.click();
  await input.fill('PET-4444444444');await button.click();await page.evaluate(()=>release());
  await page.getByText(/目标4/).waitFor();assert.equal(await page.getByText(/目标3/).count(),0);
 }));
 await t.test('a friend update preserves open controls and keeps keyboard focus inside the panel',()=>pageFor(async page=>{
  await page.setViewportSize({width:390,height:844});
  await page.keyboard.press('Shift+Tab');
  assert(await page.evaluate(()=>document.querySelector('.social-panel').contains(document.activeElement)));
  const more=page.locator('.social-person details').first();await more.locator('summary').click();
  await more.getByText('移除好友').focus();
  await page.evaluate(async()=>{const data=await client.overview();data.friends[1].unread=3;});
  await page.getByText('乙 · 3条新消息').waitFor();
  assert(await more.evaluate(x=>x.open));assert.equal(await page.evaluate(()=>document.activeElement.textContent),'移除好友');
  for(let i=0;i<35;i++){
   await page.keyboard.press(i<17?'Tab':'Shift+Tab');
   assert(await page.evaluate(()=>document.querySelector('.social-panel').contains(document.activeElement)));
  }
 }));
 await t.test('reopened chat remains hidden and disabled until the same pair is authorized',()=>pageFor(async page=>{
  await page.evaluate(()=>{client.messages=async()=>({messages:[{id:'1',text:'仅可见于校验后',mine:false,sentAt:new Date()}]});});
  await chat(page);
  const draft=page.getByLabel('聊天消息');
  await draft.fill('仅当前好友草稿');
  for(const approve of [true,false]){
   await page.evaluate(()=>{panel.close();client.messages=async()=>new Promise((resolve,reject)=>window.ack=ok=>ok?resolve({messages:[{id:'1',text:'仅可见于校验后',mine:false,sentAt:new Date()}]}):reject(Object.assign(Error('未允许私聊'),{status:403})));panel.open('chat');});
   await page.waitForFunction(()=>!!window.ack);
   await page.waitForTimeout(5000);
   assert.equal(await page.getByRole('log').innerText(),'');assert.equal(await draft.inputValue(),'');assert(await draft.isDisabled());
   await page.evaluate(ok=>{ack(ok);window.ack=null;},approve);
   if(approve){await page.getByText('仅可见于校验后').waitFor();assert.equal(await draft.inputValue(),'仅当前好友草稿');}
   else{await page.locator('.social-status').filter({hasText:'未允许私聊'}).waitFor();assert(await draft.isDisabled());assert.equal(await draft.inputValue(),'');}
  }
 }));
 await t.test('background chat hides messages and drafts until renewed consent, even with a late history response',()=>pageFor(async page=>{
  await page.evaluate(()=>{
   window.visible=v=>{
    Object.defineProperty(document,'hidden',{value:!v,configurable:true});
    document.dispatchEvent(new Event('visibilitychange'));
   };
   window.authorized=message=>({messages:[{id:'1',text:message,mine:false,sentAt:new Date()}]});
   client.messages=async()=>authorized('旧消息');
  });
  await chat(page);
  const field=page.getByLabel('聊天消息'),log=page.getByRole('log');
  await field.fill('未发送的练习');
  await log.getByText('旧消息').waitFor();
  await page.evaluate(()=>{
   window.replies=[];
   client.messages=async()=>new Promise((resolve,reject)=>replies.push({resolve,reject}));
   panel.open('chat');
  });
  await page.waitForFunction(()=>replies.length===1);
  await page.evaluate(()=>visible(false));
  assert.equal(await log.innerText(),'');
  assert.equal(await field.inputValue(),'');
  assert(await field.isDisabled());
  await page.evaluate(()=>{visible(true);replies[0].resolve(authorized('迟到的消息'));});
  await page.waitForFunction(()=>replies.length===2);
  assert.equal(await log.innerText(),'');
  assert.equal(await field.inputValue(),'');
  assert(await field.isDisabled());
  await page.evaluate(()=>replies[1].resolve(authorized('新核对的消息')));
  await log.getByText('新核对的消息').waitFor();
  assert.equal(await field.inputValue(),'未发送的练习');
  await page.evaluate(()=>{
   visible(false);
   client.messages=async()=>{throw Object.assign(Error('家长已关闭私聊'),{status:403});};
   visible(true);
  });
  await page.locator('.social-status').filter({hasText:'家长已关闭'}).waitFor();
  assert.equal(await log.innerText(),'');
  assert.equal(await field.inputValue(),'');
  assert(await field.isDisabled());
  await page.evaluate(()=>{client.messages=async()=>({messages:[]});panel.open('chat');});
  await page.waitForFunction(()=>!document.querySelector('.social-panel textarea').disabled);
  assert.equal(await field.inputValue(),'');
 }));
 await t.test('a removed friend cannot remain selected after the friends tab refreshed',()=>pageFor(async page=>{
  await chat(page);
  await page.getByLabel('聊天消息').fill('未发的草稿');
  await page.evaluate(()=>{
   client.overview=async()=>({friends:[],incoming:[],outgoing:[],invitations:[],blocks:[]});
   panel.open('friends');
  });
  await page.getByText('还没有好友，先搜索对方的ID吧。',{exact:true}).waitFor();
  await page.getByRole('navigation').getByRole('button',{name:'聊天',exact:true}).click();
  assert.equal(await page.getByLabel('聊天消息').inputValue(),'');
  assert(await page.getByLabel('聊天消息').isDisabled());
  assert.equal(await page.locator('.social-chat strong').innerText(),'先在好友列表选择“聊天”');
 }));
 await t.test('canceling a keyboard candidate keeps the current chat open',()=>pageFor(async page=>{
  await chat(page);
  const input=page.getByLabel('聊天消息');
  await input.fill('还在打字');
  await input.dispatchEvent('keydown',{key:'Escape',isComposing:true,bubbles:true});
  assert(await input.isVisible());assert.equal(await input.inputValue(),'还在打字');
  await input.press('Escape');assert(!(await input.isVisible()));
  assert.deepEqual(await page.evaluate(()=>sent),[]);
 }));
 await t.test('drafts belong to their selected friend',()=>pageFor(async page=>{await chat(page);await page.getByLabel('聊天消息').fill('给甲的草稿');await chat(page,1);assert.equal(await page.getByLabel('聊天消息').inputValue(),'');await page.getByLabel('聊天消息').fill('给乙的草稿');await chat(page);assert.equal(await page.getByLabel('聊天消息').inputValue(),'给甲的草稿');}));
 await t.test('a successful send preserves text typed while awaiting the response',()=>pageFor(async page=>{await chat(page);await page.getByLabel('聊天消息').fill('先发送');await page.getByRole('button',{name:'发送',exact:true}).click();await page.getByLabel('聊天消息').fill('下一条还在写');await page.evaluate(()=>finishSend());await page.getByRole('log').getByText('先发送',{exact:true}).waitFor();assert.equal(await page.getByLabel('聊天消息').inputValue(),'下一条还在写');},{delaySend:true}));
 await t.test('permission withdrawal locks the current chat until a successful manual check',()=>pageFor(async page=>{
  await chat(page);
  const input=page.getByLabel('聊天消息'),send=page.getByRole('button',{name:'发送',exact:true});
  await input.fill('发送前已撤回');
  await chat(page,1);
  await input.fill('另一个好友的草稿');
  await chat(page);
  assert.equal(await input.inputValue(),'发送前已撤回');
  await page.evaluate(()=>{window.denials=0;client.send=client.messages=async()=>{denials++;throw Object.assign(new Error('双方家庭开启私聊后才能聊天'),{code:'CHAT_DISABLED',status:403});};});
  await send.click();
  await page.locator('.social-status').filter({hasText:'双方家庭'}).waitFor();
  assert(await input.isDisabled());assert(await send.isDisabled());
  assert.equal(await input.inputValue(),'');
  await page.evaluate(()=>{document.querySelector('.social-panel textarea').form.requestSubmit();panel.close();});
  assert.equal(await page.evaluate(()=>denials),1);
  await page.evaluate(()=>{client.messages=async()=>({messages:[]});panel.open('chat');});
  await page.waitForFunction(()=>!document.querySelector('.social-panel textarea').disabled);
  assert(await send.isEnabled());assert.equal(await input.inputValue(),'');
  await chat(page,1);assert.equal(await input.inputValue(),'另一个好友的草稿');
  await chat(page);assert.equal(await input.inputValue(),'');
 }));

 await t.test('a canceled clear keeps the chat, a confirmed clear drops stale history for that friend',()=>pageFor(async page=>{
  await chat(page);
  await page.getByLabel('聊天消息').fill('请保留这句');
  await page.getByRole('button',{name:'发送',exact:true}).click();
  const line=page.getByRole('log').getByText('请保留这句',{exact:true});
  await line.waitFor();
  await page.evaluate(()=>{window.clears=[];client.post=async(path,body)=>{clears.push([path,body.peerId]);return {ok:true}};});
  const clear=page.getByRole('button',{name:'清空对话'});
  page.once('dialog',d=>d.dismiss());await clear.click();
  assert(await line.isVisible());
  assert.deepEqual(await page.evaluate(()=>clears),[]);
  page.once('dialog',d=>d.accept());await clear.click();
  await page.getByText('已清空双方的聊天记录。',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>clears),[['clear-chat','PET-AAAAAAAAAA']]);
  await page.evaluate(()=>histories[0].resolve({messages:[{id:'9',text:'清空前的消息',mine:false,sentAt:new Date().toISOString()}]}));
  assert.equal(await page.getByRole('log').innerText(),'');
 },{hold:true}));
 await t.test('a delayed send is acknowledged after switching away and back',()=>pageFor(async page=>{await chat(page);await page.getByLabel('聊天消息').fill('发送后切回甲');await page.getByRole('button',{name:'发送',exact:true}).click();await chat(page,1);await chat(page);await page.evaluate(()=>finishSend());await page.getByRole('log').getByText('发送后切回甲',{exact:true}).waitFor();assert.equal(await page.getByLabel('聊天消息').inputValue(),'');await page.getByRole('button',{name:'发送',exact:true}).click();assert.equal(await page.evaluate(()=>sent.length),1);},{delaySend:true}));
 await t.test('late history cannot erase a message already sent',()=>pageFor(async page=>{await chat(page);await page.getByLabel('聊天消息').fill('刚发送的新消息');await page.getByRole('button',{name:'发送',exact:true}).click();await page.getByRole('log').getByText('刚发送的新消息',{exact:true}).waitFor();await page.evaluate(()=>histories[0].resolve({messages:[{id:'1',text:'以前的历史',mine:false,sentAt:new Date().toISOString()}]}));await page.getByRole('log').getByText('以前的历史',{exact:true}).waitFor();assert.equal(await page.getByRole('log').getByText('刚发送的新消息',{exact:true}).count(),1);},{hold:true}));
 await t.test('leaving a visit during loading releases its permission timer',async()=>{const page=await browser.newPage();try{await page.goto(url);await page.evaluate(async()=>{window.intervals=new Set();const set=window.setInterval.bind(window),clear=window.clearInterval.bind(window);window.setInterval=(fn,ms)=>{const id=set(fn,ms);intervals.add(id);return id;};window.clearInterval=id=>{intervals.delete(id);clear(id);};const {openFriendVisit}=await import('/social-visit.js');window.openedVisit=openFriendVisit({client:{visit:async()=>({host:{name:'好友'},activePet:'apricot-fox',floors:[{id:'room-1',floor:0,name:'一楼',scene:{roomLevel:0,layout:null,stored:[],appearance:{wallColor:'cream',flooring:null}},decoration:{}}]}),post:async()=>({ok:true})},id:'test'});});await page.getByRole('button',{name:'返回我的小屋'}).click();await page.evaluate(()=>openedVisit);assert.equal(await page.evaluate(()=>intervals.size),0);assert.equal(await page.locator('.social-visit').count(),0);}finally{await page.close();}});
 await t.test('a canceled pending invitation never mounts a late overlay',async()=>{const page=await browser.newPage();try{await page.goto(url);await page.evaluate(async()=>{const {openFriendVisit}=await import('/social-visit.js');window.keepVisit=true;window.pendingVisit=openFriendVisit({client:{visit:()=>new Promise(resolve=>window.finishVisit=resolve)},id:'test',isActive:()=>keepVisit}).catch(error=>error.message);keepVisit=false;finishVisit({host:{name:'好友'},floors:[]});});assert.equal(await page.evaluate(()=>pendingVisit),'参观已取消');assert.equal(await page.locator('.social-visit').count(),0);assert.equal(await page.evaluate(()=>typeof finishMount),'undefined');}finally{await page.close();}});
 await t.test('disposing the friends panel immediately cancels a still-loading visit',async()=>{const page=await browser.newPage();try{await page.goto(url);await page.evaluate(async()=>{window.intervals=new Set();const set=window.setInterval.bind(window),clear=window.clearInterval.bind(window);window.setInterval=(fn,ms)=>{const id=set(fn,ms);intervals.add(id);return id;};window.clearInterval=id=>{intervals.delete(id);clear(id);};const {createFriendsPanel}=await import('/social-ui.js');window.panel=createFriendsPanel({client:{identity:{publicId:'PET-AAAAAAAAAA'},overview:async()=>({friends:[],incoming:[],outgoing:[],blocks:[],invitations:[{id:'test',name:'朋友',direction:'received',state:'accepted',expiresAt:new Date().toISOString()}]}),visit:async()=>({host:{name:'好友'},activePet:'apricot-fox',floors:[{id:'room-1',floor:0,name:'一楼',scene:{roomLevel:0,layout:null,stored:[],appearance:{wallColor:'cream',flooring:null}},decoration:{}}]}),post:async()=>({ok:true})}});panel.open('invites');});await page.getByRole('button',{name:'再次参观'}).click();await page.waitForFunction(()=>typeof finishMount==='function');await page.evaluate(()=>panel.dispose());assert.equal(await page.locator('.social-visit').count(),0);assert.equal(await page.evaluate(()=>intervals.size),0);}finally{await page.close();}});
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
