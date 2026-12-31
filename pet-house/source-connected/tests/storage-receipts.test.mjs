import test from 'node:test';
import assert from 'node:assert/strict';
import {createProfile} from '../profile.mjs';
import {createEconomy} from '../economy.mjs';
import {createEstateStore} from '../estate-state.mjs';
import {createCompanionStore} from '../companion-state.mjs';
import {addBackup,removeBackup} from '../backup.mjs';
import {openDatabaseStorage} from '../database-sync.mjs';

function store(){
  const values=new Map();
  return {
    values,ignore:false,get length(){return values.size;},key(i){return [...values.keys()][i]??null;},
    getItem:key=>values.get(key)??null,
    setItem(key,value){if(!this.ignore)values.set(key,value);},
    removeItem(key){if(!this.ignore)values.delete(key);}
  };
}
test('standalone profile does not report a successful rename when a host swallows the write',()=>{
  const local=store(),profile=createProfile({storageAdapter:local});
  const original=profile.getState().name;
  local.ignore=true;
  assert.equal(profile.setName('晨光').ok,false);assert.equal(profile.getState().name,original);
  local.ignore=false;assert.equal(profile.setName('晨光').ok,true);
  assert.equal(createProfile({storageAdapter:local}).getState().name,'晨光');
});
test('standalone wallet does not consume points until a purchase has been read back',()=>{
  const local=store(),wallet=createEconomy({storageAdapter:local,initialBalance:500});
  const pay=()=>wallet.purchase('cloud-table',{requestId:'buy:retained'});
  local.ignore=true;assert.equal(pay().ok,false);assert.equal(wallet.getState().balance,500);
  local.ignore=false;assert.equal(pay().ok,true);assert.equal(pay().ok,true);
  assert.equal(createEconomy({storageAdapter:local}).getState().balance,320);
});
test('the small shop view excludes layouts, ledger IDs and study history and stays detached after purchases',()=>{
  const local=store(),wallet=createEconomy({storageAdapter:local,initialBalance:500});
  assert.equal(wallet.purchase('cloud-table',{requestId:'buy:receipt'}).ok,true);
  const display=wallet.getShopState();
  for(const key of ['claims','layouts','layout','learningEvents'])assert.equal(Object.hasOwn(display,key),false);
  assert.equal(display.balance,320);
  display.owned.length=0;display.pets.owned.length=0;display.appearance.wallColor='changed';
  const next=wallet.getShopState();assert.equal(next.balance,320);
  assert.deepEqual(next.owned,['cloud-table']);assert.equal(next.pets.owned.length,1);
  assert.notEqual(next.appearance.wallColor,'changed');
});

test('projected rewards remain fresh after another writer changes the estate; consumers cannot mutate them',()=>{
  const local=store(),init=()=>createEstateStore({storageAdapter:local,storageKey:'rewards'});
  const ledger=()=>createCompanionStore({adapter:init().storageForRoom('room-1'),key:'rewards-companion-v1'});
  const a=ledger(),b=ledger();
  assert.deepEqual(a.getRewards(),[]);
  assert(b.checkin(3).ok);
  const x=a.getRewards();assert.equal(x.length,1);
  x[0].name='changed';assert.notEqual(a.getRewards()[0].name,'changed');
  assert(b.checkin(7).ok);
  assert.equal(a.getRewards().length,2);
});

test('manual backup and removal both require a local receipt',()=>{
  const local=store(),save=()=>addBackup({adapter:local,key:'my-room',archive:{label:'房间一'},note:'手动备份'});
  local.ignore=true;assert.equal(save().ok,false);
  local.ignore=false;const {backups}=save();assert.equal(backups.length,1);
  local.ignore=true;assert.equal(removeBackup(local,'my-room',backups[0].id).ok,false);
  local.ignore=false;assert.equal(removeBackup(local,'my-room',backups[0].id).ok,true);
});
const key='qa-room', entry=key+'-estate', meta=key+'-mysql-sync-v1';
test('a historic local wish survives re-entry but leaves the uploaded room snapshot',async()=>{
  const local=store(),wish=key+'-wish-v1',old=JSON.stringify({furniture:'clover-planter'});
  const fake={revision:1,entries:{[entry]:'shell',[wish]:old}},posts=[];
  const open=()=>openDatabaseStorage({storageKey:key,storage:local,win:{},fetcher:async(_,options)=>{
    if(options.method==='GET')return Response.json({ok:true,...fake});
    const {entries}=JSON.parse(options.body);posts.push(entries);
    fake.entries=entries;fake.revision++;
    return Response.json({ok:true,revision:fake.revision});
  }});
  local.setItem(entry,'shell');local.setItem(wish,old);
  let db=await open();assert.equal(db.state,'synced');
  db.adapter.setItem(entry,'chair');
  assert.equal((await db.flush()).ok,true);db.dispose();
  assert.deepEqual(posts,[{[entry]:'chair'}]);assert.equal(local.getItem(wish),old);
  db=await open();assert.equal((await db.verifyCurrent()).ok,true);
  db.dispose();
});

const base=()=>Response.json({ok:true,entries:{[entry]:'first'},revision:2});
async function transport(){
  const local=store(),events={},requests=[];
  let finish;const win={setTimeout:()=>0,clearTimeout(){},addEventListener:(k,f)=>events[k]=f,removeEventListener:k=>delete events[k]};
  const fetcher=async(url,options)=>{
    requests.push(options.method);if(options.method==='GET')return base();
    if(requests.length>2)throw new Error('unexpected second save');
    return new Promise(resolve=>{finish=()=>resolve(Response.json({ok:true,revision:3}));});
  };
  const db=await openDatabaseStorage({storageKey:key,storage:local,win,fetcher});
  return {db,local,events,requests,finish:()=>finish()};
}
test('a tab that receives a storage clear cannot re-create the old family or upload an empty save',async()=>{
  const {db,local,events,requests}=await transport();
  db.adapter.setItem(entry,'new chair');local.values.clear();events.storage({key:null,storageArea:local});
  assert.equal(db.state,'conflict');assert.throws(()=>db.adapter.setItem(entry,'old chair'));
  assert.equal((await db.flush()).code,'SYNC_CONFLICT');assert.equal(local.values.size,0);assert.deepEqual(requests,['GET']);
  db.dispose();
});
test('metadata removal is noticed before the storage event is delivered',async()=>{
  const {db,local,requests}=await transport();
  local.values.clear();assert.throws(()=>db.adapter.setItem(entry,'old'),e=>e.code==='SYNC_CONFLICT');
  assert.equal(local.values.size,0);assert.deepEqual(requests,['GET']);db.dispose();
});
for(const action of ['dispose','clear'])test('late PUT after '+action+' leaves the next session untouched',async()=>{
  const {db,local,events,finish}=await transport();
  db.adapter.setItem(entry,'child A');const sending=db.flush();
  if(action==='dispose')db.dispose();
  local.values.clear();if(action==='clear')events.storage({key:null,storageArea:local});
  local.setItem('unrelated','other');
  finish();const result=await sending;
  assert.equal(result.code,action==='dispose'?'SYNC_DISPOSED':'SYNC_CONFLICT');
  assert.equal(local.getItem(meta),null);assert.equal(local.values.size,1);db.dispose();
});
test('remote hydration never overwrites a new local edit during a failed write rollback',async()=>{
  const {db,local}=await transport();const other=key+'-profile',set=local.setItem.bind(local);
  local.setItem=(k,v)=>{if(k===other){set(entry,'later choice');throw new Error('write refused');}set(k,v);};
  assert.throws(()=>db.acceptRemote({revision:3,entries:{[entry]:'new server',[other]:'avatar'}},2),/未能完整还原/);
  assert.equal(local.getItem(entry),'later choice');assert.equal(local.getItem(other),null);db.dispose();
});
test('a silent rollback failure is disclosed even when storage does not throw',async()=>{
  const {db,local}=await transport();const other=key+'-profile',set=local.setItem.bind(local);
  local.setItem=(k,v)=>{if(k===other)local.ignore=true;set(k,v);};
  assert.throws(()=>db.acceptRemote({revision:3,entries:{[entry]:'new server',[other]:'avatar'}},2),/未能完整还原/);
  assert.equal(local.getItem(entry),'new server');assert.equal(db.state,'conflict');db.dispose();
});
