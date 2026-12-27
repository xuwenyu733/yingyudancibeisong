import test from 'node:test';
import assert from 'node:assert/strict';
import {createLifeClient} from '../life-client.mjs';

function fixture(){
 let tick=1000,serverNow=1700000000000,reply=()=>({ok:true,serverNow,homeChanged:false});
 const calls=[],room={api:{getState:()=>({ready:true}),getEstate:()=>({estate:{activeRoomId:'room-1'}})}},transport={revision:7,flush:async()=>({ok:true})};
 const client=createLifeClient({monotonicNow:()=>tick,getRoom:()=>room,getTransport:()=>transport,fetcher:async(path,options)=>{
  const body=options.body?JSON.parse(options.body):null;calls.push({path,body});
  if(path.split('?')[0].endsWith('/state'))return Response.json({ok:true,serverNow,homeRevision:11,activeRoomId:'room-1',photos:Array(8).fill(null),state:{plants:[],materials:{seed:3}}});
  const result=await reply(body);return Response.json(result,{status:result.ok?200:result.status||409});
 }});
 return {client,calls,room,transport,get actions(){return calls.filter(x=>x.body);},advance:n=>tick+=n,server:n=>serverNow=n,respond:fn=>reply=fn};
}
const plant={type:'plant',slot:0,crop:'carrot'};

test('planting uses server epoch plus elapsed time, independent of the phone wall clock',async()=>{
 const f=fixture();await f.client.refresh();f.advance(3500);await f.client.act(plant);
 assert.equal(f.actions[0].body.issuedAt,1700000003500);assert(f.actions[0].body.requestId.startsWith((1700000003500).toString(36)+'_'));assert.equal(f.actions[0].body.baseRevision,7);
});
test('opening an action directly and waking after a minute both synchronize server time first',async()=>{
 const f=fixture();await f.client.act(plant);f.advance(120000);f.server(1700000120000);await f.client.act({...plant,slot:1});
 assert.equal(f.calls.filter(x=>x.path.endsWith('/state')).length,2);assert.equal(f.actions[1].body.issuedAt,1700000120000);
});
test('a lost response retries the same receipt',async()=>{
 const f=fixture();f.respond(()=>{throw new TypeError('network lost');});await assert.rejects(()=>f.client.act(plant),/network lost/);const original=f.actions[0].body;
 f.respond(()=>({ok:true,homeChanged:false,replayed:true}));await f.client.act(plant);assert.equal(f.actions[1].body.requestId,original.requestId);assert.equal(f.actions[1].body.issuedAt,original.issuedAt);
});
test('choosing another action after a lost reply resolves the old receipt first, then unlocks the next choice',async()=>{
 const f=fixture();f.respond(()=>{throw new TypeError('lost');});await assert.rejects(()=>f.client.act(plant));const first=f.actions[0].body;
 await f.client.refresh();f.room.api.getEstate=()=>({estate:{activeRoomId:'room-2'}});f.respond(()=>({ok:true,homeChanged:false,replayed:true}));
 await assert.rejects(()=>f.client.act({...plant,slot:1}),e=>!!e.recoveredState);assert.equal(f.actions[1].body.requestId,first.requestId);assert.deepEqual(f.actions[1].body.action,plant);assert.equal(f.actions[1].body.roomId,'room-1');
 f.respond(()=>({ok:true,homeChanged:false}));await f.client.act({...plant,slot:1});assert.notEqual(f.actions[2].body.requestId,first.requestId);assert.equal(f.actions[2].body.roomId,'room-2');
});
test('an old acknowledged reward receipt cannot overwrite newer decoration',async()=>{
 const f=fixture();f.transport.acceptRemote=()=>{throw Error('must not overwrite');};f.respond(()=>({ok:true,replayed:true,homeChanged:true,home:{revision:6,entries:{}}}));
 await assert.rejects(()=>f.client.act(plant),e=>!!e.recoveredState);f.respond(()=>({ok:true,homeChanged:false}));await f.client.act(plant);assert.notEqual(f.actions[0].body.requestId,f.actions[1].body.requestId);
});
test('expired requests refresh visible materials but require manual reconfirmation with a fresh receipt',async()=>{
 const f=fixture();f.respond(()=>({ok:false,code:'REQUEST_EXPIRED',message:'expired'}));
 await assert.rejects(()=>f.client.act(plant),error=>error.code==='REQUEST_EXPIRED'&&error.recoveredState.state.materials.seed===3);
 assert.equal(f.actions.length,1,'no automatic second POST');const first=f.actions[0].body;
 f.advance(1000);f.respond(()=>({ok:true,homeChanged:false}));await f.client.act(plant);assert.notEqual(f.actions[1].body.requestId,first.requestId);assert.equal(f.actions[1].body.issuedAt,first.issuedAt+1000);
});
test('definitive validation failures can be corrected and do not leave a pending-spend lock',async()=>{
 const f=fixture();f.respond(()=>({ok:false,status:400,message:'invalid slot'}));await assert.rejects(()=>f.client.act(plant),/invalid slot/);
 f.respond(()=>({ok:true,homeChanged:false}));await f.client.act({...plant,slot:1});assert.notEqual(f.actions[0].body.requestId,f.actions[1].body.requestId);
});
test('a duplicate tap while saving cannot create a second operation',async()=>{
 const f=fixture();let release;f.respond(()=>new Promise(resolve=>release=resolve));const first=f.client.act(plant);
 while(!release)await new Promise(resolve=>setImmediate(resolve));await assert.rejects(()=>f.client.act(plant),/上一项操作还在保存/);release({ok:true,homeChanged:false});await first;assert.equal(f.actions.length,1);
});
test('a successful reward whose local adoption fails keeps its original receipt for recovery',async()=>{
 const f=fixture();let attempts=0;f.transport.acceptRemote=()=>{if(!attempts++)throw Error('local save conflict');};f.room.api.reloadFromStorage=async()=>({ok:true});f.room.api.setPresentationPaused=()=>{};
 f.respond(()=>({ok:true,homeChanged:true,home:{revision:8,entries:{}}}));await assert.rejects(()=>f.client.act(plant),/local save conflict/);await f.client.act(plant);assert.equal(f.actions[0].body.requestId,f.actions[1].body.requestId);
});


test('private album refresh and mutations recover a current revision without reopening detached decoration writes',async()=>{
 const f=fixture();
 f.transport.flush=async()=>({ok:false,code:'SYNC_CONFLICT'});
 f.transport.acceptRemote=()=>assert.fail('the album must leave the room snapshot alone');
 const state=await f.client.refresh();
 assert.equal(state.homeRevision,11);
 let receipt;
 const options={roomId:'room-1',receipt:null,rememberReceipt:value=>{receipt=value;return true;}};
 const action={type:'photo-save',title:'第一次浇水',image:'jpeg test',draftId:'a'.repeat(32)};
 await f.client.act(action,{photoDraft:options});
 assert.equal(receipt.baseRevision,11);
 await f.client.act({type:'photo-delete',id:'old'});
 assert.equal(f.actions[1].body.baseRevision,11);
 await assert.rejects(()=>f.client.act(plant),/等待装修同步/);
 assert.equal(f.actions.length,2);
});

test('an album capacity response refreshes the count and keeps the photo available for a fresh retry',async()=>{
 const f=fixture();
 const photo={type:'photo-save',title:'小屋明信片',image:'jpeg test',draftId:'b'.repeat(32)};
 let receipt;
 const rememberReceipt=value=>{receipt=value;return true;};
 f.respond(()=>({ok:false,status:400,message:'相册最多保存8张作品，请先下载或删除一张'}));
 await assert.rejects(
  ()=>f.client.act(photo,{photoDraft:{roomId:'room-1',receipt,rememberReceipt}}),
  error=>error.status===400&&error.recoveredState.photos.length===8&&/草稿已保存在本机/.test(error.message),
 );
 assert.equal(receipt,null);
 f.respond(()=>({ok:true,homeChanged:false}));
 await f.client.act(photo,{photoDraft:{roomId:'room-1',receipt,rememberReceipt}});
 assert.notEqual(f.actions[0].body.requestId,f.actions[1].body.requestId);
 assert.deepEqual(f.actions[0].body.action,f.actions[1].body.action);
});

test('a full local store uses server revisions for the private album and preserves original photo receipts',async()=>{
 const f=fixture(),raw="Failed to set private-account-mysql-sync-v1: QuotaExceededError";
 f.transport.flush=async()=>({ok:false,code:'SYNC_LOCAL_WRITE_FAILED',message:raw});
 f.transport.acceptRemote=()=>assert.fail('album must not adopt a room save');
 await assert.rejects(()=>f.client.refresh(),error=>error.code==='SYNC_LOCAL_WRITE_FAILED'&&!error.message.includes('private-account'));
 const current=await f.client.refresh({album:true});
 assert.equal(current.homeRevision,11);
 let receipt;
 const options=()=>({photoDraft:{roomId:'room-1',receipt,hasLocalCopy:()=>false,rememberReceipt:value=>{receipt=value;return true;}}});
 const photo={type:'photo-save',title:'房间留影',image:'jpeg fixture',draftId:'a'.repeat(32)};
 f.respond(()=>{throw new TypeError('lost connection');});
 await assert.rejects(()=>f.client.act(photo,options()),/照片还在本页/);
 assert.equal(receipt.baseRevision,11);
 assert.equal(receipt.roomId,'room-1');
 f.respond(()=>({ok:true,homeChanged:false,replayed:true}));
 await f.client.act(photo,options());
 assert.deepEqual(f.actions[1].body,f.actions[0].body);
 await f.client.act({type:'photo-delete',id:'own-photo'});
 assert.equal(f.actions[2].body.baseRevision,11);
 await assert.rejects(()=>f.client.act(plant),/装修存档已保留/);
 await assert.rejects(()=>f.client.act({type:'publish',photoId:'own-photo'}),/装修存档已保留/);
 assert.equal(f.actions.length,3);
});

test('a new photo cannot use a server revision from a different floor',async()=>{
 const f=fixture();
 f.transport.flush=async()=>({ok:false,code:'SYNC_LOCAL_WRITE_FAILED'});
 f.room.api.getEstate=()=>({estate:{activeRoomId:'room-2'}});
 const draft={roomId:'room-2',receipt:null,hasLocalCopy:()=>false,rememberReceipt:()=>assert.fail('no receipt should be created')};
 await assert.rejects(()=>f.client.act({type:'photo-save',title:'二楼明信片',image:'jpeg fixture',draftId:'a'.repeat(32)},{photoDraft:draft}),/返回拍摄这张明信片的楼层/);
 await assert.rejects(()=>f.client.act({type:'photo-delete',id:'own-photo'}),/楼层已切换/);
 assert.equal(f.actions.length,0);
});

for(const reached of [false,true])test('deleting a photo never republishes it after '+(reached?'a lost acknowledgement':'an undelivered publish'),async()=>{
 const issued=[];let post=false,photo=true;
 const room={api:{getState:()=>({ready:true}),getEstate:()=>({estate:{activeRoomId:'room-1'}})}};
 const transport={revision:1,flush:async()=>({ok:true})};
 const client=createLifeClient({getRoom:()=>room,getTransport:()=>transport,fetcher:async(path,options)=>{
  if(!options.body){
   if(path.includes('receipt='))issued.push('receipt');
   return Response.json({ok:true,serverNow:Date.now(),recorded:post,photos:[]});
  }
  const {action}=JSON.parse(options.body);issued.push(action.type);
  if(action.type==='publish'){post=reached;throw Error('offline');}
  if(action.type==='photo-delete'){post=photo=false;}
  return Response.json({ok:true,homeChanged:false,photos:[]});
 }});
 await assert.rejects(client.act({type:'publish',photoId:'sample'}),/offline/);
 await client.act({type:'photo-delete',id:'sample'});
 assert.deepEqual(issued,['publish','receipt','photo-delete']);
 assert.equal(post,false);assert.equal(photo,false);
});
