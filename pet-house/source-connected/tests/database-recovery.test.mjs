import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabaseStorage} from '../database-sync.mjs';
import {listDatabaseRecoveries} from '../database-recovery.mjs';
test('a native quota DOMException fails safely before room upload and omits the private key',async()=>{
 const f=await fixture();
 f.transport.adapter.setItem(f.entry,'local unsent');
 const before=new Map(f.local.map),write=f.local.setItem;
 f.local.setItem=(key,value)=>{
  if(key===f.metaKey&&JSON.parse(value).upload)throw new DOMException('Could not write '+key,'QuotaExceededError');
  write(key,value);
 };
 const outcome=await f.transport.flush();
 assert.deepEqual(outcome,{ok:false,code:'SYNC_LOCAL_WRITE_FAILED',message:'本机暂时无法写入同步记录，原存档已保留'});
 assert.deepEqual((await f.transport.verifyCurrent()),outcome);
 assert.equal(f.transport.pending,true);
 assert.deepEqual(f.local.map,before);
 assert.equal(f.getRemote().entries[f.entry],'server original');
 f.transport.dispose();
});
function storage(){const map=new Map();return {map,get length(){return map.size;},key:i=>[...map.keys()][i]??null,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};}
test('recovery preflight checks the live server revision before applying a floor',async()=>{const f=await fixture();assert.equal((await f.transport.verifyCurrent()).ok,true);f.setRemote({revision:2,entries:{[f.entry]:'new wallet and furniture'}});const before=new Map(f.local.map),result=await f.transport.verifyCurrent();assert.equal(result.code,'SYNC_CONFLICT');assert.deepEqual(f.local.map,before);assert.equal(f.getRemote().entries[f.entry],'new wallet and furniture');f.transport.dispose();});
async function fixture(){const local=storage(),events={},win={setTimeout:()=>0,clearTimeout(){},addEventListener:(k,f)=>events[k]=f,removeEventListener:k=>delete events[k]},storageKey='recovery-user',entry=storageKey+'-estate-v1';let remote={revision:1,entries:{[entry]:'server original'}},writes=0;const fetcher=async(url,opts)=>{assert.equal(opts.method,'GET','recovery must never PUT over server progress');return Response.json({ok:true,...remote});};const open=()=>openDatabaseStorage({storageKey,storage:local,win,fetcher});const transport=await open();return {local,events,open,transport,storageKey,entry,metaKey:storageKey+'-mysql-sync-v1',setRemote:value=>remote=value,getRemote:()=>remote};}
test('a stale pending marker with unchanged content adopts the newer server save',async()=>{const f=await fixture();f.transport.adapter.setItem(f.entry,'temporary failed transaction');f.transport.adapter.setItem(f.entry,'server original');f.transport.dispose();f.setRemote({revision:2,entries:{[f.entry]:'new server save'}});const next=await f.open();assert.equal(next.state,'synced');assert.equal(f.local.getItem(f.entry),'new server save');assert.equal(listDatabaseRecoveries({storageKey:f.storageKey,storage:f.local}).length,0);next.dispose();});
test('real conflict exports both copies and backs up before loading the latest server version',async()=>{const f=await fixture();f.local.setItem('other-account','untouched');f.transport.adapter.setItem(f.entry,'my unsent furniture');f.transport.dispose();f.setRemote({revision:2,entries:{[f.entry]:'server changed'}});let cause;try{await f.open();}catch(error){cause=error;}assert.equal(cause.code,'SYNC_CONFLICT');assert.equal(cause.recovery.exportBackup().local.entries[f.entry],'my unsent furniture');assert.equal(cause.recovery.exportBackup().remote.entries[f.entry],'server changed');f.setRemote({revision:3,entries:{[f.entry]:'latest server furniture'}});await cause.recovery.backupAndLoadRemote();assert.equal(f.local.getItem(f.entry),'latest server furniture');assert.equal(f.local.getItem('other-account'),'untouched');const backups=listDatabaseRecoveries({storageKey:f.storageKey,storage:f.local});assert.equal(backups.length,1);assert.equal(backups[0].local.entries[f.entry],'my unsent furniture');assert.equal(backups[0].remote.entries[f.entry],'latest server furniture');const sync=await f.open();assert.equal(sync.revision,3);assert.equal(sync.adapter.length,1,'recovery data is excluded from active saves');sync.dispose();});
test('insufficient backup storage leaves both original saves untouched and still allows download',async()=>{const f=await fixture();f.transport.adapter.setItem(f.entry,'local unsent');f.transport.dispose();f.setRemote({revision:2,entries:{[f.entry]:'remote changed'}});let cause;try{await f.open();}catch(e){cause=e;}const before=new Map(f.local.map),write=f.local.setItem;f.local.setItem=(k,v)=>{if(k.startsWith('pet-room-recovery-v1:'))throw new Error('quota');write(k,v);};await assert.rejects(cause.recovery.backupAndLoadRemote(),{code:'SYNC_BACKUP_FAILED'});assert.deepEqual(f.local.map,before);assert.equal(cause.recovery.exportBackup().local.entries[f.entry],'local unsent');assert.equal(f.getRemote().entries[f.entry],'remote changed');});
test('failed hydration rolls back local content and preserves the verified backup',async()=>{const f=await fixture();f.transport.adapter.setItem(f.entry,'local unsent');f.transport.dispose();f.setRemote({revision:2,entries:{[f.entry]:'remote changed'}});let cause;try{await f.open();}catch(e){cause=e;}const meta=f.local.getItem(f.metaKey),write=f.local.setItem;f.local.setItem=(k,v)=>{if(k===f.entry&&v==='remote changed')throw new Error('write failure');write(k,v);};await assert.rejects(cause.recovery.backupAndLoadRemote(),{code:'SYNC_LOCAL_WRITE_FAILED'});assert.equal(f.local.getItem(f.entry),'local unsent');assert.equal(f.local.getItem(f.metaKey),meta);assert.equal(listDatabaseRecoveries({storageKey:f.storageKey,storage:f.local}).length,1);});
test('an older database snapshot cannot replace a newer local revision through recovery',async()=>{const f=await fixture();f.transport.dispose();f.setRemote({revision:0,entries:{[f.entry]:'old server'}});let cause;try{await f.open();}catch(e){cause=e;}const before=new Map(f.local.map);await assert.rejects(cause.recovery.backupAndLoadRemote(),{code:'SYNC_RECOVERY_UNAVAILABLE'});assert.deepEqual(f.local.map,before);});
test('other-window updates stop the stale room from writing or uploading',async()=>{const f=await fixture();f.local.setItem(f.entry,'other window furniture');f.events.storage({key:f.entry});assert.equal(f.transport.state,'conflict');assert.throws(()=>f.transport.adapter.setItem(f.entry,'stale old room'),{code:'SYNC_CONFLICT'});assert.equal(f.local.getItem(f.entry),'other window furniture');assert.equal((await f.transport.flush()).code,'SYNC_CONFLICT');f.transport.dispose();});
test('a newer shared metadata revision blocks a stale write even before storage events arrive',async()=>{const f=await fixture(),meta=JSON.parse(f.local.getItem(f.metaKey));f.local.setItem(f.metaKey,JSON.stringify({...meta,revision:2}));assert.throws(()=>f.transport.adapter.setItem(f.entry,'stale old room'),{code:'SYNC_CONFLICT'});assert.equal(f.local.getItem(f.entry),'server original');f.transport.dispose();});

test('accepted change tracking includes removed data and refuses stale snapshots',async()=>{
 const f=await fixture();
 try{
  const changes=f.transport.acceptRemote({revision:2,entries:{[f.storageKey+'-profile-v1']:'profile'}},1,{trackChanges:true}).changes;
  assert.deepEqual(changes,[
   {suffix:'-estate-v1',before:'server original',after:undefined},
   {suffix:'-profile-v1',before:undefined,after:'profile'},
  ]);
  assert.throws(()=>f.transport.acceptRemote({revision:3,entries:{}},1,{trackChanges:true}),e=>e.code==='SYNC_CONFLICT');
  assert.equal(f.local.getItem(f.storageKey+'-profile-v1'),'profile');
 }finally{f.transport.dispose();}
});
