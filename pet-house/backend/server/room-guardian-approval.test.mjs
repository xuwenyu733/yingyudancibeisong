import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createRoomEntryService,roomLearningKey} from './room-entry-service.mjs';

const childId='fixture-child',erase={childId,eraseRoom:true};
const delegated='RoomGuardian '+randomBytes(32).toString('hex');
const legacy='Bearer '+randomBytes(32).toString('hex');
const credentials={username:'fixture-owner',password:'test-only-fixture'};
const learningApi='http://127.0.0.1:38403/api';
function harness(respond=()=>Response.json({childId},{status:201})){
 const calls=[],writes=[];
 let locks=0;
 const pool={async getConnection(){
  locks++;
  return {
   async beginTransaction(){},async commit(){},async rollback(){},release(){},
   async execute(sql,args){
    if(sql.startsWith('SELECT'))return [[]];
    writes.push({sql,args});
    return [{affectedRows:1}];
   }
  };
 }};
 const fetcher=async(url,options)=>{calls.push({url,...options,body:JSON.parse(options.body)});return respond(calls.at(-1));};
 const tables=new Set(['room_share_policy','room_retired_codes','room_erasure_guards']);
 const service=createRoomEntryService(pool,{learningApi,fetcher,managedVisits:true,tables});
 return {calls,writes,guardian:service.guardian,get locks(){return locks;}};
}
test('an ordinary browser login may manage policy but cannot erase even with correct family credentials',async()=>{
 const h=harness();
 await assert.rejects(h.guardian(legacy,{...credentials,...erase}),{status:403});
 await assert.rejects(h.guardian(legacy,erase),{status:403});
 assert.equal(h.calls.length,0);assert.equal(h.locks,0);
 await h.guardian(legacy,{...credentials,childId,enabled:false});
 const [call]=h.calls;
 assert.equal(call.url,learningApi+'/auth/family/confirm');
 assert.deepEqual(call.body,credentials);assert.equal(call.headers['X-Learning-Child'],childId);
 assert.equal(h.writes.some(x=>x.sql.includes('room_chat_policy')),true);
});
test('only a bound, exact erasure action is accepted and no user credentials cross the delegated boundary',async()=>{
 const h=harness();
 const result=await h.guardian(delegated,erase);
 assert.deepEqual(result,{ok:true,childId,roomErased:true});
 assert.equal(h.calls.length,1);
 const [call]=h.calls;
 assert.equal(call.method,'POST');assert.equal(call.redirect,'error');
 assert.equal(call.url,learningApi+'/auth/room-approval');
 assert.deepEqual(call.headers,{Authorization:delegated,'Content-Type':'application/json'});
 assert.deepEqual(call.body,erase);
 const removals=h.writes.filter(x=>x.sql.startsWith('DELETE'));
 assert(removals.some(x=>x.sql.includes('sys_save_slots')));
 assert(removals.every(x=>x.args[0]===roomLearningKey(learningApi,childId)));
});
test('permission reads, enable, disable and clear preserve all provided fields, including false',async()=>{
 for(const policy of [{},{enabled:false},{visitsEnabled:false},{sharingEnabled:false},{clearChat:true},{enabled:false,visitsEnabled:true,sharingEnabled:false}]){
  const h=harness();
  const action={childId,...policy};
  await h.guardian(delegated,action);
  assert.deepEqual(h.calls[0].body,action);
  assert.equal(h.calls[0].url,learningApi+'/auth/room-approval');
  assert.equal(h.writes.some(x=>x.sql.includes('sys_save_slots')),false);
 }
});
test('a malformed delegation or mixed request never reaches the learning service or database',async()=>{
 const h=harness();
 for(const auth of [undefined,'RoomGuardian ','RoomGuardian '+'0'.repeat(63),'RoomGuardian '+'0'.repeat(65),'RoomGuardian '+'g'.repeat(64)]){
  await assert.rejects(h.guardian(auth,erase),{status:401});
 }
 for(const action of [null,[],{}, {...erase,enabled:false},{...erase,clearChat:true},{...credentials,...erase},{childId,eraseRoom:false},{childId,clearChat:false},{childId,enabled:1},{childId,action:'erase'}]){
  await assert.rejects(h.guardian(delegated,action),{status:400});
 }
 assert.equal(h.calls.length,0);assert.equal(h.locks,0);
});
test('wrong subject, absent approval, invalid response and replay fail before any database access',async()=>{
 for(const response of [
   ()=>Response.json({childId:'other-child'},{status:201}),
   ()=>Response.json({childId}),()=>Response.json(null,{status:201}),
   ()=>new Response('bad reply',{status:201}),()=>Response.json({childId},{status:403}),
   ()=>{throw Error('offline');},
 ]){
  const h=harness(response);
  await assert.rejects(h.guardian(delegated,erase),e=>[403,503].includes(e.status));
  assert.equal(h.locks,0);
 }
 let used=false;
 const h=harness(()=>{const status=used?403:201;used=true;return Response.json({childId},{status});});
 await h.guardian(delegated,{childId});
 await assert.rejects(h.guardian(delegated,erase),{status:403});
 assert.equal(h.locks,1);assert.equal(h.writes.length,0);
});
