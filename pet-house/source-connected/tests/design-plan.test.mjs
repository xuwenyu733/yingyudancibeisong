import test from 'node:test';
import assert from 'node:assert/strict';
import {createEconomy} from '../economy.mjs';
import {createEstateStore} from '../estate-state.mjs';
import {createPublishedDesign,quoteDesign} from '../design-plan.mjs';
const setup=(points=5000)=>{const store=createEstateStore({storageAdapter:null,storageKey:'design-test',initialPoints:points});return {store,adapter:store.storageForRoom('room-1')};};
const snapshot=()=>{const {store}=setup();return store.exportRoomWorld('room-1').archive.snapshot;};
const furniture={position:[1,0,1],rotation:[0,0,0],scale:[1,1,1]},definition={boxes:[{center:[0,.5,0],size:[.5,1,.5]}]};
function design(){const value=snapshot();value.scene.layout={version:3,furniture:{'shop-cloud-table':furniture},definitions:{'shop-cloud-table':definition},lampSupport:null};value.scene.layouts={'0':value.scene.layout};value.scene.appearance.flooring='tile-honey-grid';return value;}
test('public designs contain only the current room and no private extras/photos/hidden layouts',()=>{const value=design();value.extras={'design-test':'private'};value.companion.photos=[];value.scene.layouts['1']={version:3,furniture:{},definitions:{}};const out=createPublishedDesign(value);assert.deepEqual(out.extras,{});assert.deepEqual(out.companion.photos,[]);assert.deepEqual(Object.keys(out.scene.layouts),['0']);assert.equal(quoteDesign(out).total,270);});
test('copy requires explicit purchase, backs up, preserves floor/name/profile, is durable and idempotent',()=>{const {store,adapter}=setup();const before=store.exportArchive().archive;let result=store.applyRoomDesign('room-1',{snapshot:design(),buyMissing:false,requestId:'copy-1'});assert.equal(result.code,'DESIGN_PURCHASE_REQUIRED');assert.deepEqual(store.exportArchive().archive.estate,before.estate);result=store.applyRoomDesign('room-1',{snapshot:design(),buyMissing:true,requestId:'copy-1'});assert.equal(result.ok,true,JSON.stringify(result));assert.equal(result.spent,270);let out=store.exportArchive().archive;assert.equal(out.estate.bank.balance,4730);assert.equal(out.estate.rooms[0].name,before.estate.rooms[0].name);assert.equal(out.estate.rooms[0].world.checkpoints.length,1);assert.equal(out.estate.rooms[0].scene.layout.furniture['shop-cloud-table'].position[0],1);result=store.applyRoomDesign('room-1',{snapshot:design(),buyMissing:true,requestId:'copy-1'});assert.equal(result.unchanged,true);assert.equal(store.exportArchive().archive.estate.bank.balance,4730);const reload=createEstateStore({storageAdapter:null,storageKey:'reload'});assert.equal(reload.importArchive(out).ok,true);assert.equal(JSON.parse(adapter.getItem('design-test-account-v1')).balance,4730);});
test('low balance and full backups never charge or alter scene',()=>{for(const full of [false,true]){const {store}=setup(full?5000:1);if(full)for(let i=0;i<5;i++)assert.equal(store.saveRoomWorld('room-1').ok,true);const before=store.exportArchive().archive.estate;const result=store.applyRoomDesign('room-1',{snapshot:design(),buyMissing:true,requestId:'copy-2'});assert.equal(result.ok,false);assert.equal(result.code,full?'ROOM_WORLD_LIMIT':'INSUFFICIENT_POINTS');assert.deepEqual(store.exportArchive().archive.estate,before);}});
test('larger room upgrades are quoted and paid cumulatively; other floor scene remains intact',()=>{const {store}=setup();assert.equal(store.createRoom().ok,true);const before=store.exportArchive().archive.estate.rooms[1];const value=design();value.scene.roomLevel=2;value.scene.layouts={'2':value.scene.layout};const q=store.previewRoomDesign('room-1',value);assert.equal(q.total,2370);assert.equal(q.upgrades.length,2);const result=store.applyRoomDesign('room-1',{snapshot:value,buyMissing:true,requestId:'large-copy'});assert.equal(result.ok,true,JSON.stringify(result));const out=store.exportArchive().archive.estate;assert.equal(out.bank.balance,2030);assert.equal(out.rooms[0].scene.maxRoomLevel,2);assert.equal(out.rooms[1].scene.layout,before.scene.layout);assert.ok(out.rooms[1].scene.stored.includes('cloud-table'));});
test('changed preview and request id reuse reject without spending',()=>{const {store}=setup();assert.equal(store.applyRoomDesign('room-1',{snapshot:design(),buyMissing:true,requestId:'preview',expectedFingerprint:'changed'}).code,'DESIGN_CHANGED');assert.equal(store.applyRoomDesign('room-1',{snapshot:design(),buyMissing:true,requestId:'same'}).ok,true);const changed=design();changed.scene.appearance.wallColor='mint';assert.equal(store.applyRoomDesign('room-1',{snapshot:changed,buyMissing:true,requestId:'same'}).code,'REQUEST_ID_REUSED');});
test('personal achievement skins are excluded from the public design and cannot be acquired by copying',()=>{const value=design();value.companion.furnitureStyles={'shop-cloud-table':{achievementSkin:true,skinId:'first-purchase',color:'#abcdef'}};const out=createPublishedDesign(value);assert.deepEqual(out.companion.furnitureStyles['shop-cloud-table'],{color:'#abcdef'});});
test('a friend’s second table reuses one free table and follows its appearance and lighting references',()=>{
 const other=design(),id='shop-cloud-table--copy-2';
 other.scene.appearance.flooring=null;
 other.scene.layout={version:3,furniture:{[id]:furniture},definitions:{[id]:definition},lampSupport:id};
 other.scene.layouts={'0':other.scene.layout};
 other.companion.furnitureStyles={[id]:{color:'#aaffcc'}};
 const q=quoteDesign(other,{owned:['cloud-table'],balance:0});
 assert.equal(q.total,0);assert.equal(q.canApply,true);
 assert.deepEqual(q.snapshot.scene.layout.furniture['shop-cloud-table'],furniture);
 assert.equal(q.snapshot.scene.layout.lampSupport,'shop-cloud-table');
 assert.equal(q.snapshot.companion.furnitureStyles['shop-cloud-table'].color,'#aaffcc');
 assert.equal(other.scene.layout.lampSupport,id);
});
test('an exact multi-piece purchase places each instance once and keeps it stored on the other floor',()=>{
 const {store}=setup();assert(store.createRoom().ok);
 const layout=design();layout.scene.appearance.flooring=null;
 const id='shop-cloud-table--copy-2';layout.scene.layout.furniture[id]={...furniture,position:[-1,0,1]};layout.scene.layout.definitions[id]=definition;
 const q=store.previewRoomDesign('room-1',layout);assert.equal(q.total,360);
 const applied=store.applyRoomDesign('room-1',{snapshot:layout,buyMissing:true,expectedFingerprint:q.fingerprint,requestId:'two-tables'});
 assert(applied.ok,applied.message);
 const after=store.exportArchive().archive.estate;
 assert.equal(after.bank.balance,4040);
 assert.equal(Object.keys(after.rooms[0].scene.layout.furniture).length,2);
 assert(after.rooms[1].scene.stored.includes('cloud-table--copy-2'));
});
test('another floor’s item is protected while a matching free copy can be used',()=>{
 const {store}=setup();assert(store.createRoom().ok);
 const source=design();source.scene.appearance.flooring=null;
 const first=createEconomy({storageAdapter:store.storageForRoom('room-1'),storageKey:'design-test-account-v1'});
 assert(first.purchase('cloud-table',{layout:source.scene.layout}).ok);
 const blocked=store.previewRoomDesign('room-2',source);
 assert.equal(blocked.canApply,false);assert.equal(blocked.total,0);assert.match(blocked.unavailable[0].reason,/另一层/);
 const second=createEconomy({storageAdapter:store.storageForRoom('room-2'),storageKey:'design-test-account-v1'});
 assert(second.purchase('cloud-table--copy-2').ok);
 const q=store.previewRoomDesign('room-2',source);
 assert.equal(q.canApply,true);assert.equal(q.total,0);
 const applied=store.applyRoomDesign('room-2',{snapshot:source,buyMissing:false,expectedFingerprint:q.fingerprint,requestId:'second-free'});
 assert.equal(applied.ok,true,applied.message);
 const [a,b]=store.exportArchive().archive.estate.rooms;
 assert(a.scene.layout.furniture['shop-cloud-table']);assert(b.scene.layout.furniture['shop-cloud-table--copy-2']);
});
test('a later inventory change invalidates the quote instead of spending a different amount',()=>{
 const {store,adapter}=setup();
 const offered=design(),q=store.previewRoomDesign('room-1',offered);assert(q.total>0);
 const wallet=createEconomy({storageAdapter:adapter,storageKey:'design-test-account-v1'});
 assert(wallet.purchase('cloud-table').ok);
 const before=store.exportArchive().archive.estate;
 const result=store.applyRoomDesign('room-1',{snapshot:offered,buyMissing:true,expectedFingerprint:q.fingerprint,requestId:'stale-table'});
 assert.equal(result.code,'DESIGN_CHANGED');
 assert.deepEqual(before,store.exportArchive().archive.estate);
});

test('storage failures before or after write roll back money, ownership, layout and checkpoint together',()=>{for(const afterWrite of [false,true]){const values=new Map();let armed=false;const adapter={getItem:key=>values.get(key)??null,setItem(key,value){if(armed&&!afterWrite){armed=false;throw new Error('disk full');}values.set(key,value);if(armed){armed=false;throw new Error('lost acknowledgement');}},removeItem:key=>values.delete(key)};const store=createEstateStore({storageAdapter:adapter,storageKey:'fault-design',initialPoints:5000}),before=store.exportArchive().archive.estate;armed=true;const failed=store.applyRoomDesign('room-1',{snapshot:design(),buyMissing:true,requestId:'storage-retry'});assert.equal(failed.ok,false);assert.deepEqual(store.exportArchive().archive.estate,before);const retry=store.applyRoomDesign('room-1',{snapshot:design(),buyMissing:true,requestId:'storage-retry'});assert.equal(retry.ok,true);assert.equal(retry.spent,270);assert.equal(store.exportArchive().archive.estate.bank.balance,4730);}});
test('unowned and expired limited gifts are unavailable and never charged',()=>{const value=snapshot(),sku='gift-star-test-gift';value.scene.layout={version:3,furniture:{['shop-'+sku]:furniture},definitions:{['shop-'+sku]:definition},lampSupport:null};value.scene.layouts={'0':value.scene.layout};for(const args of [{},{owned:[sku],rewards:[{id:'test-gift',kind:'star',expiresAt:'2000-01-01T00:00:00Z'}]}]){const q=quoteDesign(value,{balance:5000,...args});assert.equal(q.canApply,false);assert.equal(q.unavailable.length,1);assert.equal(q.total,0);}const {store}=setup();const before=store.exportArchive().archive.estate;assert.equal(store.applyRoomDesign('room-1',{snapshot:value,buyMissing:true,requestId:'gift-copy'}).code,'DESIGN_LOCKED');assert.deepEqual(store.exportArchive().archive.estate,before);});
