import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {connectRoomAccess} from '../room-access.mjs';
test('online recording sends the final inactive update, stops hidden polling and resumes immediately',async()=>{
 const timers=new Map(),events=new Map(),beats=[];let serial=0,release;
 const win={location:{hash:''},crypto:webcrypto,sessionStorage:{getItem:()=> 'a'.repeat(64)},setInterval:fn=>{timers.set(++serial,fn);return serial;},clearInterval:id=>timers.delete(id),addEventListener:()=>{},removeEventListener:()=>{},dispatchEvent:()=>{},CustomEvent:class{}};
 const doc={defaultView:win,hidden:false,visibilityState:'visible',querySelector:()=>null,getElementById:()=>null,addEventListener:(name,fn)=>events.set(name,fn),removeEventListener:name=>events.delete(name)};
 const fetcher=async(url,options)=>{if(url.endsWith('/social/me'))return Response.json({identity:{accountKey:'learner-test'}});const body=JSON.parse(options.body);beats.push(body);if(beats.length===2)await new Promise(resolve=>release=resolve);return Response.json({ok:true});};
 const access=await connectRoomAccess({apiBase:'http://localhost',doc,fetcher});assert.equal(beats.length,1);assert.equal(timers.size,1);
 for(const fn of timers.values())fn();await Promise.resolve();assert.equal(beats.length,2);
 doc.hidden=true;doc.visibilityState='hidden';events.get('visibilitychange')();assert.equal(timers.size,0);release();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(beats.length,3);assert.equal(beats.at(-1).active,false);
 events.get('visibilitychange')();await Promise.resolve();assert.equal(beats.length,3);
 doc.hidden=false;doc.visibilityState='visible';events.get('visibilitychange')();await new Promise(resolve=>setImmediate(resolve));assert.equal(timers.size,1);assert.equal(beats.length,4);assert.equal(beats.at(-1).active,true);
 access.dispose();assert.equal(timers.size,0);assert.equal(events.size,0);
});
test('an explicit revoked login pauses the active room once, but a temporary failure does not log the child out',async()=>{
 const timers=new Set(),events=new Map(),storage=new Map([['room-private-session:http://localhost','b'.repeat(64)]]);
 const win={location:{hash:''},crypto:webcrypto,sessionStorage:{getItem:k=>storage.get(k),removeItem:k=>storage.delete(k)},setInterval(fn){timers.add(fn);return fn},clearInterval:fn=>timers.delete(fn),addEventListener:()=>{},removeEventListener:()=>{},dispatchEvent:()=>{},CustomEvent:class{}};
 const doc={defaultView:win,hidden:false,visibilityState:'visible',querySelector:()=>null,getElementById:()=>null,addEventListener:(name,fn)=>events.set(name,fn),removeEventListener:name=>events.delete(name)};
 let status=200,exits=0;
 const fetcher=async url=>url.endsWith('/social/me')?Response.json({identity:{accountKey:'learner-test'}}):Response.json({ok:status===200},{status});
 const access=await connectRoomAccess({apiBase:'http://localhost',doc,fetcher,onExpired:()=>exits++});
 status=503;
 await access.check();assert.equal(access.allowed,true);assert.equal(storage.size,1);assert.equal(exits,0);
 status=401;
 await Promise.all([access.check(),access.check()]);
 assert.equal(exits,1);assert.equal(access.allowed,false);assert.equal(storage.size,0);
 assert.equal(timers.size,0);assert.equal(events.size,0);
 await assert.rejects(access.fetcher('/api/v1/social/me'),{code:'ROOM_ENTRY_REOPEN_REQUIRED'});
 access.dispose();
});
test('an expired room request clears the current page immediately and leaves a newer login untouched',async()=>{
 const origin='http://localhost',key='room-private-session:'+origin;
 for(const switched of [false,true]){
  const old='a'.repeat(64),fresh='b'.repeat(64);
  const storage=new Map([[key,old],[key+':verified-child','{}']]);
  const win={location:{hash:''},crypto:webcrypto,sessionStorage:{getItem:k=>storage.get(k),removeItem:k=>storage.delete(k)},
   setInterval:()=>7,clearInterval(){},addEventListener(){},removeEventListener(){}};
  const doc={defaultView:win,hidden:false,visibilityState:'visible',addEventListener(){},removeEventListener(){}};
  let exits=0,beats=0;
  const fetcher=async url=>{
   if(url.endsWith('/social/me'))return Response.json({identity:{accountKey:'learner-test'}});
   if(url.endsWith('/heartbeat')){beats++;return Response.json({ok:true});}
   const status=url.endsWith('/gallery')?403:url.endsWith('/action')?503:401;
   return Response.json({ok:false},{status});
  };
  const access=await connectRoomAccess({apiBase:origin,doc,fetcher,onExpired:()=>exits++});
  assert.equal((await access.fetcher('/api/v1/life/gallery')).status,403);
  assert.equal((await access.fetcher('/api/v1/life/action')).status,503);
  assert.equal(exits,0);
  assert.equal(access.allowed,true);
  const requests=[access.fetcher('/api/v1/life/state'),access.fetcher('/api/v1/social/overview')];
  if(switched){storage.set(key,fresh);storage.set(key+':verified-child','new');}
  assert.deepEqual((await Promise.all(requests)).map(r=>r.status),[401,401]);
  assert.equal(exits,1);
  assert.equal(access.allowed,false);
  assert.equal(beats,1);
  assert.equal(storage.get(key),switched?fresh:undefined);
  assert.equal(storage.get(key+':verified-child'),switched?'new':undefined);
  await assert.rejects(access.fetcher('/api/v1/social/overview'),{code:'ROOM_ENTRY_REOPEN_REQUIRED'});
  access.dispose();
 }
});

test('paired gateway removal stops a live room on entry, resume or a private action, only for this pairing',async t=>{
 const origin='https://localhost',key='room-private-session:'+origin;
 for(const phase of ['entry','resume','action','newer','ordinary','cross-origin']){
  const storage=new Map([[key,'a'.repeat(64)],[key+':verified-child','{}']]);
  const win=new EventTarget(),doc=new EventTarget(),exits=[],timers=new Set();
  Object.assign(win,{
   crypto:webcrypto,location:{origin:phase==='cross-origin'?'https://another.invalid':origin,hash:''},CustomEvent,
   sessionStorage:{getItem:k=>storage.get(k),removeItem:k=>storage.delete(k)},
   setInterval(fn){timers.add(fn);return fn;},clearInterval(fn){timers.delete(fn);},
  });
  Object.assign(doc,{
   defaultView:win,hidden:false,visibilityState:'visible',
   querySelector:s=>phase!=='ordinary'&&s.includes('wq-family-paired')?{content:'1'}:null,
  });
  let status=phase==='entry'?428:200;
  const fetcher=async url=>url.endsWith('/me')?Response.json({identity:{accountKey:'learner-test'}}):Response.json({ok:status===200},{status});
  const opening=connectRoomAccess({apiBase:origin,doc,fetcher,onExpired:reason=>exits.push(reason)});
  if(phase==='entry'){
   await assert.rejects(opening,{code:'ROOM_ENTRY_REOPEN_REQUIRED',pairingRequired:true,message:/配对码/});
   assert.equal(storage.size,0);assert.equal(timers.size,0);assert.equal(exits.length,0);continue;
  }
  const access=await opening;t.after(()=>access.dispose());
  status=503;await access.check();assert.equal(access.allowed,true);
  status=403;await access.check();assert.equal(access.allowed,true);
  if(phase==='resume'){
   doc.hidden=true;doc.visibilityState='hidden';doc.dispatchEvent(new Event('visibilitychange'));
   await new Promise(r=>setImmediate(r));
   assert.equal(timers.size,0);
   status=428;doc.hidden=false;doc.visibilityState='visible';doc.dispatchEvent(new Event('visibilitychange'));
   await new Promise(r=>setImmediate(r));
  }else{
   status=428;
   const action=access.fetcher('/api/v1/life/state');
   if(phase==='newer'){storage.set(key,'b'.repeat(64));storage.set(key+':verified-child','new');}
   assert.equal((await action).status,428);
  }
  await access.check();
  if(phase==='ordinary'||phase==='cross-origin'){
   assert.equal(access.allowed,true);assert.equal(exits.length,0);assert.equal(storage.size,2);
  }else{
   assert.equal(access.allowed,false);assert.equal(timers.size,0);assert.equal(exits.length,1);
   assert.equal(exits[0].pairingRequired,true);
   assert.equal(storage.get(key),phase==='newer'?'b'.repeat(64):undefined);
   assert.equal(storage.get(key+':verified-child'),phase==='newer'?'new':undefined);
   await assert.rejects(access.fetcher('/api/v1/life/state'),{code:'ROOM_ENTRY_REOPEN_REQUIRED',message:/配对码/});
  }
 }
});
