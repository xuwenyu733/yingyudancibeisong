import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {loadConfig} from './config.mjs';
import {createAppServer} from './server.mjs';
import {createEstateStore} from '../../source-connected/estate-state.mjs';

test('guardian visit pause revokes existing invitations and blocks only that child',{skip:process.env.PET_ROOM_SOCIAL_INTEGRATION!=='1'},async()=>{
 const ids=Array.from({length:3},()=>randomBytes(16).toString('hex'));
 const families=new Map(ids.map(childId=>[randomBytes(20).toString('hex'),childId]));
 const config={...await loadConfig(),roomAccessEnabled:true};
 const approvals=new Map();
 const learningFetcher=async(url,options)=>{
  if(new URL(url).pathname.endsWith('/auth/room-approval')){
   const approved=approvals.get(options.headers.Authorization);
   approvals.delete(options.headers.Authorization);
   if(!approved)return new Response('{}',{status:403});
   assert.deepEqual(JSON.parse(options.body),approved);
   assert(!Object.hasOwn(options.headers,'X-Learning-Child'));
   return Response.json({childId:approved.childId},{status:201});
  }
  const childId=families.get(options.headers.Authorization.slice(7));
  if(!childId)return new Response('{}',{status:401});
  if(options.headers['X-Learning-Child'] && options.headers['X-Learning-Child']!==childId)return new Response('{}',{status:404});
  const path=new URL(url).pathname;
  if(path.endsWith('/auth/family/confirm')){
   if(JSON.parse(options.body).password!=='qa-guardian-password')return new Response('{}',{status:403});
   return Response.json({childId});
  }
  if(path.endsWith('/wallet'))return Response.json({childId,ledger:[],nextCursor:0,hasMore:false});
  return Response.json({currentChildId:childId,items:[{id:childId,nickname:'参观权限测试'}]});
 };
 let guardClock=0;
 const app=await createAppServer(config,{learningFetcher,admissionClock:()=>guardClock+=15000});
 const actors=[];
 try{
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+app.server.address().port;
  async function call(token,path,data,status=200){
   const response=await fetch(base+'/api/v1/'+path,{method:data===undefined?'GET':'POST',
    headers:{Authorization:token.startsWith('RoomGuardian ')?token:'Bearer '+token,...(data===undefined?{}:{'Content-Type':'application/json'})},
    body:data===undefined?undefined:JSON.stringify(data)});
   const body=await response.json();
   assert.equal(response.status,status,JSON.stringify(body));
   return body;
  }
  for(const [token,childId] of families){
   const {ticket}=await call(token,'room-access/ticket',{childId});
   const actor=await call(token,'room-access/redeem',{ticket,childId});
   actors.push({...actor.identity, roomToken:actor.accessToken, token, childId});
   const store=new Map();
   const storageAdapter={getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key)};
   const estate=createEstateStore({storageAdapter,storageKey:actor.identity.accountKey,initialPoints:0});
   assert(estate.exportArchive().ok);
   assert((await app.repository.save(actor.identity.accountKey,0,Object.fromEntries(store),{trustedAuthority:true})).ok);
  }
  const [host,guest,other]=actors;
  for(const friend of [guest,other]){
   await call(host.roomToken,'social/request',{peerId:friend.publicId});
   await call(friend.roomToken,'social/respond',{peerId:host.publicId,accept:true});
  }
  const auth=(actor,options)=>({username:'qa-parent',password:'qa-guardian-password',childId:actor.childId,...options});
  const before=await call(guest.token,'room-access/guardian',auth(guest));
  assert.equal(before.visitsEnabled,true);
  const active=await call(host.roomToken,'social/invite',{peerId:guest.publicId});
  await call(guest.roomToken,'social/invitation',{id:active.id,action:'accept'});
  await call(guest.roomToken,'social/visit?id='+active.id);
  await call(guest.token,'room-access/guardian',auth(other,{visitsEnabled:false}),404);
  await call(guest.token,'room-access/guardian',auth(guest,{password:'bad-password-123',visitsEnabled:false}),403);
  const paused=await call(guest.token,'room-access/guardian',auth(guest,{visitsEnabled:false}));
  assert.equal(paused.visitsEnabled,false);
  await call(guest.roomToken,'social/visit?id='+active.id,undefined,403);
  await call(host.roomToken,'social/invite',{peerId:guest.publicId},403);
  const stillAllowed=await call(host.roomToken,'social/invite',{peerId:other.publicId});
  await call(other.roomToken,'social/invitation',{id:stillAllowed.id,action:'accept'});
  await call(other.roomToken,'social/visit?id='+stillAllowed.id);
  await call(guest.token,'room-access/guardian',auth(guest,{visitsEnabled:true}));
  await call(guest.roomToken,'social/visit?id='+active.id,undefined,403);
  const updated=await call(host.roomToken,'social/invite',{peerId:guest.publicId});
  assert.notEqual(updated.id,active.id);
  assert.equal(before.sharingEnabled,false);
  assert.equal(before.enabled,false);
  assert.match(host.name,/^森林伙伴[A-F0-9]{4}$/);
  assert.notEqual(host.name,'参观权限测试');
  const policy=(who,data,status=200)=>{
   const authorization='RoomGuardian '+randomBytes(32).toString('hex');
   const action={childId:who.childId,...data};
   approvals.set(authorization,action);
   return call(authorization,'room-access/guardian',action,status);
  };
  await policy(host,{enabled:true,sharingEnabled:true});
  await policy(guest,{enabled:true});
  const message=id=>call(host.roomToken,'social/messages',{peerId:guest.publicId,text:'一起读书吧',clientId:id});
  const history=()=>call(guest.roomToken,'social/messages?peerId='+host.publicId);
  const first=(await message('one')).message;
  const unread=async()=> (await call(guest.roomToken,'social/overview')).friends.find(f=>f.publicId===host.publicId).unread;
  assert.equal(await unread(),1);
  for(const actor of [host,guest]){
   await policy(actor,{enabled:false});
   assert.equal(await unread(),0,'Revoking either family permission hides unread counts');
   await call(guest.roomToken,'social/messages?peerId='+host.publicId,undefined,403);
   await policy(actor,{enabled:true});
   assert.equal(await unread(),1,'Hidden messages are not marked read');
  }
  assert.equal((await history()).messages.length,1);
  assert.equal(await unread(),1);
  const markRead=ids=>call(guest.roomToken,'social/messages-read',{peerId:host.publicId,ids});
  await markRead([first.id]);
  assert.equal(await unread(),0);
  const batch=Array.from({length:105},(_,index)=>[host.accountKey,guest.accountKey,'qa-hist-'+index,'hello '+index]);
  await app.pool.query('INSERT INTO social_messages(sender_key,recipient_key,client_id,body) VALUES ?', [batch]);
  assert.equal(await unread(),105);
  const current=await history();
  assert.equal(current.messages.length,100);assert(current.hasOlder);
  await markRead(current.messages.map(m=>m.id));
  assert.equal(await unread(),5);
  const earlier=await call(guest.roomToken,'social/messages?peerId='+host.publicId+'&before='+current.messages[0].id);
  assert.equal(earlier.messages.length,6);assert.equal(earlier.hasOlder,false);
  assert.equal(earlier.messages.filter(m=>m.unread).length,5);
  await markRead(earlier.messages.filter(m=>m.unread).map(m=>m.id));
  assert.equal(await unread(),0);
  await policy(guest,{clearChat:true});
  assert.equal((await history()).messages.length,0);
  assert.equal((await call(guest.roomToken,'social/messages?peerId='+host.publicId+'&after='+first.id)).reset,true);
  await message('two');
  await call(guest.roomToken,'social/clear-chat',{peerId:host.publicId});
  assert.equal((await history()).messages.length,0);
  await message('three');
  await app.pool.execute('UPDATE social_messages SET created_at=DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 31 DAY) WHERE sender_key=?',[host.accountKey]);
  assert.equal((await history()).messages.length,0);
  await message('four');
  await call(host.roomToken,'social/remove',{peerId:guest.publicId});
  await call(host.roomToken,'social/request',{peerId:guest.publicId});
  await call(guest.roomToken,'social/respond',{peerId:host.publicId,accept:true});
  assert.equal((await history()).messages.length,0);
  const roomId='room-1';
  const publish=()=>call(host.roomToken,'designs/publish',{roomId});
  const design=await publish();
  assert.equal((await call(guest.roomToken,'designs/'+design.code)).authorName,host.name);
  await call(host.roomToken,'designs/revoke',{roomId});
  await call(guest.roomToken,'designs/'+design.code,undefined,404);
  const replacement=await publish();
  assert.notEqual(replacement.code,design.code);
  await app.pool.execute('UPDATE social_room_designs SET updated_at=DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 8 DAY) WHERE owner_key=?',[host.accountKey]);
  await call(guest.roomToken,'designs/'+replacement.code,undefined,404);
  const otherBefore=await app.repository.load(other.accountKey);
  const held=await call(host.token,'room-access/ticket',{childId:host.childId});
  const second=await call(host.token,'room-access/redeem',{ticket:held.ticket,childId:host.childId});
  await call(host.token,'room-access/guardian',auth(other,{eraseRoom:true}),403);
  await call(host.token,'room-access/guardian',auth(host,{eraseRoom:true}),403);
  await call(host.token,'room-access/guardian',auth(host,{eraseRoom:true,password:'wrong-password'}),403);
  await policy(host,{eraseRoom:true,clearChat:true},400);
  for(let i=0;i<2;i++)assert.deepEqual(await policy(host,{eraseRoom:true}),{ok:true,childId:host.childId,roomErased:true});
  await call(host.roomToken,'social/me',undefined,401);
  await call(second.accessToken,'social/me',undefined,401);
  await call(host.token,'room-access/ticket',{childId:host.childId},409);
  assert.equal((await app.repository.load(host.accountKey)).entries,null);
  assert.deepEqual(await app.repository.load(other.accountKey),otherBefore);
  assert.equal((await call(guest.roomToken,'social/overview')).friends.some(friend=>friend.publicId===host.publicId),false);
 }finally{
  for(const actor of actors){
   await app.pool.execute('DELETE FROM room_share_policy WHERE account_key=?',[actor.accountKey]);
   await app.pool.execute('DELETE FROM room_chat_policy WHERE account_key=?',[actor.accountKey]);
   await app.pool.execute('DELETE FROM room_visit_policy WHERE account_key=?',[actor.accountKey]);
   await app.pool.execute('DELETE FROM sys_save_slots WHERE namespace=?',[actor.accountKey]);
   await app.pool.execute('DELETE FROM usr_accounts WHERE account_key=?',[actor.accountKey]);
   await app.pool.execute('DELETE FROM social_accounts WHERE account_key=?',[actor.accountKey]);
  }
  await app.close();
 }
});
