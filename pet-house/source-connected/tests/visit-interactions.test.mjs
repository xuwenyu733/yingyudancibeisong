import test from 'node:test';
import assert from 'node:assert/strict';
import {createVisitInteractions} from '../visit-interactions.mjs';
function fixture(role='host',starts=true){
 const calls=[],actor={ctrl:{x:0,z:0},root:{position:{x:0,y:.8,z:1},rotation:{y:.2},visible:true},shadow:{visible:true},desiredSeated:false,seatId:null,standUp(){calls.push('stand');this.seatId=null;},walkTo(p){calls.push(['walk',p]);},toggleSeat(id){calls.push(['seat',id]);this.seatId=id;this.desiredSeated=true;}};
 const runtime=createVisitInteractions({mode:{role,roomId:'room-1',selfPublicId:'PET-0000000001'},getActor:()=>actor,getFurniture:()=>new Map(),getNavigation:()=>({bounds:{minX:-5,maxX:5,minZ:-5,maxZ:5},obstacles:[]}),getSeatWorld:()=>null,getBusy:()=>false,getVisitors:()=>({set:rows=>calls.push(['roster',rows])}),runLocal:id=>{calls.push(['local',id]);return starts;},stopLocal:()=>calls.push('stop'),applyOwnerPet:pet=>calls.push(['pet',pet]),greetOwner:guest=>calls.push(['greet',guest])});return {runtime,actor,calls};
}
test('owner presence uses actual seated body position rather than the approach controller',()=>{const f=fixture();f.actor.desiredSeated=true;f.actor.seatId='sofa';for(const state of ['approaching','sitting-down']){f.actor.state=state;assert.equal(f.runtime.ownerState().seatId,null);}f.actor.state='seated';assert.deepEqual(f.runtime.ownerState().position,{x:0,z:1});assert.equal(f.runtime.ownerState().seatId,'sofa');});
test('guest projection stands the owner up even when the approach controller did not move',()=>{const f=fixture('guest');f.actor.desiredSeated=true;f.actor.seatId='sofa';f.runtime.apply({visitors:[],owner:{roomId:'room-1',seatId:null,action:null,position:{x:0,z:0}}});assert(f.calls.includes('stand'));assert.equal(f.actor.desiredSeated,false);});
test('guest furniture intent never drives the owner actor and rejection cannot start an action',async()=>{const f=fixture('guest'),sent=[];f.runtime.setTransport(async intent=>{sent.push(intent);return {visitors:[],owner:{roomId:'room-1'}};});assert(await f.runtime.furniture('table'));assert.deepEqual(sent,[{type:'furniture',targetId:'table'}]);assert(!f.calls.some(x=>Array.isArray(x)&&x[0]==='local'));f.runtime.setTransport(async()=>{throw Error('busy');});assert.equal(await f.runtime.request({type:'greet'}),false);});
test('host furniture starts only after a successful server preflight',async()=>{const f=fixture();let resolve;f.runtime.setTransport(()=>new Promise(r=>resolve=r));const pending=f.runtime.furniture('table');assert(!f.calls.some(x=>x?.[0]==='local'));resolve({visitors:[]});assert(await pending);assert(f.calls.some(x=>x?.[0]==='local'&&x[1]==='table'));});
test('greeting chooses the near side and shared paths avoid the owner body',()=>{const f=fixture();f.actor.root.position={x:0,y:.09,z:0};const plan=f.runtime.resolveAction({kind:'greet'},{x:0,z:-2});assert(plan.approach.z<0);const route=f.runtime.path({x:0,z:-2},{x:0,z:1.05},{kind:'greet',facing:{x:0,z:0}});assert(route?.length);assert(route.some(p=>Math.abs(p.x)>.6));for(const p of route)assert(!(Math.abs(p.x)<.6&&Math.abs(p.z)<.6));});
test('changing transport invalidates delayed commands before they can control the replacement scene',async()=>{const f=fixture();let finish;f.runtime.setTransport(()=>new Promise(r=>finish=r));const pending=f.runtime.furniture('table');f.runtime.setTransport(null);finish({visitors:[]});assert.equal(await pending,false);assert(!f.calls.some(x=>x?.[0]==='local'));});
test('a failed local seat start releases its accepted server reservation',async()=>{const f=fixture('host',false),sent=[];f.runtime.setTransport(async intent=>{sent.push(intent);return intent.type==='furniture'?{visitors:[],owner:{action:{id:'seat-1',kind:'seat',targetId:'sofa'}}}:{visitors:[],owner:{action:null}};});assert.equal(await f.runtime.furniture('sofa'),false);assert.deepEqual(sent,[{type:'furniture',targetId:'sofa'},{type:'cancel',actionId:'seat-1'}]);});
test('lost successful host reply reconciles once on the next canonical heartbeat',()=>{const f=fixture(),snapshot={visitors:[],owner:{action:{id:'seat-2',kind:'seat',targetId:'sofa'}}};f.runtime.apply(snapshot);f.runtime.apply(snapshot);assert.equal(f.calls.filter(x=>x?.[0]==='local').length,1);f.runtime.apply({visitors:[],owner:{action:null}});assert(f.calls.includes('stop'));});
test('a synchronous visitor rendering failure queues cancellation behind the accepted request',async()=>{const f=fixture('guest'),sent=[],action={id:'seat-failed',kind:'seat',targetId:'sofa'};f.runtime.setTransport(async intent=>{sent.push(intent);if(intent.type==='furniture')f.runtime.actionEvent('failed',action,{publicId:'PET-0000000001'});return {visitors:[]};});assert(await f.runtime.furniture('sofa'));await Promise.resolve();assert.deepEqual(sent,[{type:'furniture',targetId:'sofa'},{type:'cancel',actionId:'seat-failed'}]);});
test('adopting a seat occupied before the owner connection does not toggle it off',()=>{const f=fixture();f.actor.desiredSeated=true;f.actor.seatId='sofa';f.runtime.apply({visitors:[],owner:{action:{id:'already-seated',kind:'seat',targetId:'sofa'}}});assert.equal(f.actor.desiredSeated,true);assert(!f.calls.some(x=>x?.[0]==='local'));});
test('the host can use another piece of furniture after toggling the lamp',async()=>{
 const f=fixture(),sent=[];
 f.runtime.setTransport(async intent=>{
  sent.push(intent);
  const kind=intent.targetId==='lamp'?'lamp':'seat';
  const action=intent.type==='cancel'?null:{id:kind+'-1',kind,targetId:intent.targetId};
  return {visitors:[],owner:{action}};
 });
 assert(await f.runtime.furniture('lamp'));
 assert(await f.runtime.furniture('sofa'));
 assert.deepEqual(sent,[{type:'furniture',targetId:'lamp'},{type:'cancel',actionId:'lamp-1'},{type:'furniture',targetId:'sofa'}]);
 assert.deepEqual(f.calls.filter(call=>call[0]==='local'),[['local','lamp'],['local','sofa']]);
});

test('a host can leave a stool for a tea party or plant without releasing anyone else',async()=>{
 const f=fixture(),sent=[];
 let active=null;
 f.runtime.setTransport(async intent=>{
  sent.push(intent);
  if(intent.type==='cancel'){
   assert.equal(intent.actionId,active.id);
   active=null;
  }else{
   assert.equal(active,null,'must release the old action before starting a new one');
   active={kind:intent.targetId==='ottoman-b'?'seat':intent.targetId==='table'?'tea':'water',id:intent.targetId+'-1',targetId:intent.targetId};
  }
  return {owner:{action:active},visitors:[]};
 });
 for(const id of ['ottoman-b','table','floor-pot'])assert(await f.runtime.furniture(id));
 assert.deepEqual(sent.map(i=>i.type==='cancel'?i.actionId:i.targetId),['ottoman-b','ottoman-b-1','table','table-1','floor-pot']);
 assert.equal(f.calls.filter(c=>c==='stop').length,2);
});
test('a late release for an old seat never starts the next action in a new session',async()=>{
 const f=fixture();let finish;
 const release=new Promise(resolve=>{finish=resolve;});
 f.runtime.setTransport(async intent=>intent.type==='cancel'?release:{owner:{action:{id:'old',kind:'seat',targetId:'sofa'}},visitors:[]});
 assert(await f.runtime.furniture('sofa'));
 const switching=f.runtime.furniture('floor-pot');
 let calls=0;f.runtime.setTransport(async()=>{calls++;return {owner:{action:null},visitors:[]};});
 finish({owner:{action:null},visitors:[]});
 assert.equal(await switching,false);assert.equal(calls,0);
 assert.deepEqual(f.calls.filter(c=>c[0]==='local'),[['local','sofa']]);
});
test('an updated owner action or greeting cannot be cleared by a stale furniture switch',async()=>{
 const f=fixture(),sent=[];
 const greeting={id:'other',kind:'greet'};
 f.runtime.setTransport(async intent=>{
  sent.push(intent);
  return {owner:{action:intent.type==='cancel'?greeting:{id:'first',kind:'seat',targetId:'sofa'}},visitors:[]};
 });
 assert(await f.runtime.furniture('sofa'));
 assert.equal(await f.runtime.furniture('lamp'),false);
 assert.deepEqual(sent.map(i=>i.targetId||i.actionId),['sofa','first']);
});
