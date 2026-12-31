import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createEstateStore} from '../../source-connected/estate-state.mjs';
import {createValidator,stableEntries} from './validation.mjs';
import {createSaveRepository} from './repository.mjs';
import {createEconomicAuthority} from './economic-authority.mjs';
import {projectArchive} from './projection.mjs';
import {createHash} from 'node:crypto';

import {openDatabaseStorage} from '../../source-connected/database-sync.mjs';

const sourceRoot=fileURLToPath(new URL('../../source-connected',import.meta.url)),account='learner-authority-test';
const validate=await createValidator(sourceRoot);
function entries(points=0){const map=new Map();createEstateStore({storageAdapter:{getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)},storageKey:account,initialPoints:points});return Object.fromEntries(map);}
function fixture(){let slots=new Map(),requests=new Map(),backup,now=Date.UTC(2026,10,11,4);const conn={async beginTransaction(){backup=structuredClone({slots,requests});},async commit(){},async rollback(){({slots,requests}=backup);},release(){},async execute(sql,p=[]){
 if(sql.startsWith('INSERT INTO sys_save_slots')){if(!slots.has(p[0]))slots.set(p[0],{revision:0,extras:{entries:null}});return [{}];}
 if(sql.startsWith('SELECT revision'))return [[...(slots.has(p[0])?[slots.get(p[0])]:[])]];
 if(sql.startsWith('UPDATE sys_save_slots')){slots.set(p[4],{revision:p[0],archive:JSON.parse(p[1]),extras:JSON.parse(p[2])});return [{}];}
 if(sql.startsWith('SELECT account_key FROM social_accounts'))return [[{account_key:p[0]}]];
 if(sql.startsWith('SELECT body_hash,response'))return [[...(requests.has(p[1])?[requests.get(p[1])]:[])]];
 if(sql.startsWith('INSERT INTO room_life_requests')){requests.set(p[1],{body_hash:p[2],response:JSON.parse(p[3])});return [{}];}
 return [[],[]];
 }};const pool={execute:conn.execute.bind(conn),getConnection:async()=>conn},repository=createSaveRepository(pool,validate,{sourceRoot});return {pool,repository,clock:()=>now,advance:ms=>now+=ms};}
test('an online makeup stamp is bound to the requested Beijing date and has a replayable cost receipt',async()=>{
 const f=fixture();await f.repository.save(account,0,entries(1000),{trustedAuthority:true});
 const service=await createEconomicAuthority(f.pool,{repository:f.repository,validate,sourceRoot,clock:f.clock});
 let serial=0;
 async function request(action){return {requestId:f.clock().toString(36)+'_'+(++serial),issuedAt:f.clock(),roomId:'room-1',baseRevision:(await f.repository.load(account)).revision,action};}
 const stamp=await service.act(account,await request({type:'check-in'}));
 assert.equal(stamp.points,3);assert.equal(stamp.exp,5);
 f.advance(Date.parse('2026-11-13T15:59:59Z')-f.clock());
 const stale=await request({type:'makeup-check-in',target:'2026-11-12'});
 const oldClient=await request({type:'makeup-check-in'});
 const before=await f.repository.load(account);f.advance(2000);
 for(const pending of [stale,oldClient])await assert.rejects(service.act(account,pending),{code:'MAKEUP_DAY_CHANGED'});
 const same=await f.repository.load(account);assert.equal(same.revision,before.revision);
 const current=await request({type:'makeup-check-in',target:'2026-11-13'});
 const paid=await service.act(account,current);
 assert.equal(paid.makeup,'2026-11-13');assert.equal(paid.cost,100);assert.equal(paid.pointsApplied,true);
 const replay=await service.act(account,current);
 assert.equal(replay.replayed,true);assert.equal(replay.cost,100);
 const balance=v=>validate(account,v.entries).archive.estate.bank.balance;
 assert.equal(balance(replay.home),balance(same)-100);
 const duplicate=await service.act(account,await request(current.action));
 assert.equal(duplicate.unchanged,true);assert.equal(duplicate.cost,0);assert.equal(balance(duplicate.home),balance(replay.home));
});

test('untrusted saves cannot mint points, ownership, pets, floors, gifts or roll back a trusted bank',async()=>{const {repository}=fixture();await assert.rejects(repository.save(account,0,entries(999999)),{code:'ECONOMY_AUTHORITY_REQUIRED'});const first=entries(1000);await repository.save(account,0,first,{trustedAuthority:true});for(const edit of [e=>e.bank.balance++,e=>e.bank.owned.push('clover-planter'),e=>{e.bank.petOwned=['cloud-bunny'];e.bank.activePet='cloud-bunny';},e=>e.rooms[0].scene.maxRoomLevel++,e=>e.companion.lastGiftDay='2020-01-01',e=>e.rooms[0].scene.requests.push({id:'fake-set',operation:'set-room',level:0}),e=>e.rooms[0].companion.furnitureStyles.sofa={achievementSkin:true,skinId:'expand-2'},e=>e.rooms[0].scene.layout={version:3,furniture:{'shop-clover-planter':{position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]}},definitions:{'shop-clover-planter':{boxes:[{center:[0,0,0],size:[1,1,1]}]}},lampSupport:null}]){const payload=structuredClone(first),estate=JSON.parse(payload[account+'-estate-v1']);edit(estate);payload[account+'-estate-v1']=JSON.stringify(estate);await assert.rejects(repository.save(account,1,payload),{code:'ECONOMY_AUTHORITY_REQUIRED'});}const cosmetic=structuredClone(first),estate=JSON.parse(cosmetic[account+'-estate-v1']);estate.rooms[0].name='我的新房间';cosmetic[account+'-estate-v1']=JSON.stringify(estate);assert.equal((await repository.save(account,1,cosmetic)).ok,true);assert.equal(validate(account,(await repository.load(account)).entries).archive.estate.bank.balance,1000);});
test('authority charges exact catalog price, deduplicates retries, rejects changed replay and restores decoration without assets rollback',async()=>{const f=fixture();await f.repository.save(account,0,entries(1000),{trustedAuthority:true});const service=await createEconomicAuthority(f.pool,{repository:f.repository,validate,sourceRoot,clock:f.clock});let sequence=0;async function envelope(action){return {requestId:f.clock().toString(36)+'_'+(++sequence),issuedAt:f.clock(),roomId:'room-1',baseRevision:(await f.repository.load(account)).revision,action};}const before=validate(account,(await f.repository.load(account)).entries).archive,request=await envelope({type:'purchase',sku:'clover-planter'}),result=await service.act(account,request);assert.equal(validate(account,result.home.entries).archive.estate.bank.balance,880);assert.equal((await service.act(account,request)).replayed,true);await assert.rejects(service.act(account,{...request,action:{type:'purchase',sku:'cloud-table'}}),{code:'REQUEST_ID_REUSED'});await assert.rejects(service.act(account,{...await envelope({type:'purchase',sku:'cloud-table'}),baseRevision:0}),{code:'SAVE_CONFLICT'});const restored=await service.act(account,await envelope({type:'restore-decoration',archive:before}));const bank=validate(account,restored.home.entries).archive.estate.bank;assert.equal(bank.balance,880);assert(bank.owned.includes('clover-planter'));const check=await envelope({type:'check-in'}),checked=await service.act(account,check),checkedBank=validate(account,checked.home.entries).archive.estate.bank;assert(checkedBank.balance>bank.balance);assert.equal((await service.act(account,check)).replayed,true);const second=await service.act(account,await envelope({type:'check-in'}));assert.equal(validate(account,second.home.entries).archive.estate.bank.balance,checkedBank.balance);await service.act(account,await envelope({type:'visit'}));const secret=await service.act(account,await envelope({type:'redeem-secret',code:'星光回家'}));assert(validate(account,secret.home.entries).archive.estate.companion.rewards.some(x=>x.id==='secret-star'));f.advance(300001);await assert.rejects(service.act(account,request),{code:'REQUEST_EXPIRED'});});
test('incremental projection avoids rewriting a thousand historical receipts for one room rename',async()=>{const data=entries(1000),raw=JSON.parse(data[account+'-estate-v1']);raw.bank.claims.rewards=Array.from({length:1000},(_,i)=>({id:'old-'+i,points:1}));data[account+'-estate-v1']=JSON.stringify(raw);const before=validate(account,data).archive,after=structuredClone(before);after.estate.rooms[0].name='改名';const calls=[];await projectArchive({execute:async(sql,p)=>{calls.push({sql,p});return [[]];}},account,after,{sourceRoot,entries:data,previousArchive:before,previousEntries:data});assert(calls.length<5);assert.equal(calls.some(x=>x.sql.includes('wallet_receipts')),false);assert.equal(calls.some(x=>x.sql.startsWith('DELETE FROM usr_accounts')),false);});
test('paid floor creation selects the new floor and safely preserves fresh shared bank during follow-up operations',async()=>{const f=fixture();await f.repository.save(account,0,entries(2000),{trustedAuthority:true});const service=await createEconomicAuthority(f.pool,{repository:f.repository,validate,sourceRoot,clock:f.clock});let seq=0;const act=async action=>service.act(account,{issuedAt:f.clock(),requestId:f.clock().toString(36)+'_floor'+(++seq),baseRevision:(await f.repository.load(account)).revision,action});const created=await act({type:'create-room',name:'新楼层'}),first=validate(account,created.home.entries).archive;assert.equal(first.estate.activeRoomId,'room-2');assert.equal(first.estate.bank.balance,1400);const purchased=await act({type:'purchase',sku:'cloud-table'});assert.equal(validate(account,purchased.home.entries).archive.estate.bank.balance,1220);const fake=structuredClone(first);fake.estate.bank.balance=999999;fake.estate.rooms[0].scene.maxRoomLevel=2;fake.estate.rooms[0].scene.roomLevel=2;const restored=await act({type:'restore-decoration',archive:fake}),final=validate(account,restored.home.entries).archive;assert.equal(final.estate.bank.balance,1220);assert.equal(final.estate.rooms[0].scene.maxRoomLevel,0);assert.equal(final.estate.rooms[0].scene.roomLevel,0);assert.equal(final.estate.rooms.length,2);});
test('multiple upstream ledger credits verify child identity, exact amounts and duplicate IDs without trusting client amounts',async()=>{const f=fixture(),learningApi='http://127.0.0.1:3010/api',childId='wallet-child',key='learner-'+createHash('sha256').update(learningApi+'|'+childId).digest('hex').slice(0,48);const ledger=[{eventId:'study:'+childId+':1',delta:500,activeSeconds:43},{eventId:'study:'+childId+':2',delta:100},{eventId:'study:'+childId+':2',delta:100},{eventId:'study:other:3',delta:9999},{eventId:'buy:other',delta:-100}];const service=await createEconomicAuthority(f.pool,{repository:f.repository,validate,sourceRoot,clock:f.clock,learningApi,learningFetcher:async()=>Response.json({childId,ledger})});assert.equal((await service.syncLearning(key,'Bearer '+'a'.repeat(40))).credited,2);assert.equal(validate(key,(await f.repository.load(key)).entries).archive.estate.bank.balance,600);assert.equal(validate(key,(await f.repository.load(key)).entries).archive.profile.totalStudySeconds,43);assert.equal(validate(key,(await f.repository.load(key)).entries).archive.estate.companion.learningSeconds,43);assert.equal((await service.syncLearning(key,'Bearer '+'a'.repeat(40))).credited,0);assert.equal(validate(key,(await f.repository.load(key)).entries).archive.estate.bank.balance,600);await assert.rejects(service.syncLearning(account,'Bearer '+'a'.repeat(40)),{code:'LEARNING_UNVERIFIED'});const home=await f.repository.load(key);await assert.rejects(service.act(key,{requestId:f.clock().toString(36)+'_forged',issuedAt:f.clock(),baseRevision:home.revision,action:{type:'claim-learning',eventId:'fake'}}),{code:'LEARNING_UNVERIFIED'});const result=await service.act(key,{requestId:f.clock().toString(36)+'_verified',issuedAt:f.clock(),baseRevision:home.revision,action:{type:'claim-learning',eventId:ledger[0].eventId}});assert.equal(result.code,'ALREADY_CLAIMED');assert.equal(validate(key,result.home.entries).archive.estate.bank.balance,600);});
test('server companion gifts and check-ins use Beijing dates while preserving absolute timestamps',async()=>{const f=fixture();f.advance(Date.UTC(2026,11,31,16,30)-f.clock());await f.repository.save(account,0,entries(),{trustedAuthority:true});const service=await createEconomicAuthority(f.pool,{repository:f.repository,validate,sourceRoot,clock:f.clock});let seq=0;const act=async action=>service.act(account,{issuedAt:f.clock(),requestId:f.clock().toString(36)+'_calendar'+(++seq),baseRevision:(await f.repository.load(account)).revision,action});await act({type:'visit'});await act({type:'check-in'});const result=await act({type:'redeem-secret',code:'新年快乐'}),archive=validate(account,result.home.entries).archive;assert.equal(archive.profile.lastCheckIn,'2027-01-01');assert(archive.estate.companion.visitDates.includes('2027-01-01'));assert.equal(archive.estate.companion.lastVisit,'2026-12-31T16:30:00.000Z');assert(archive.estate.companion.rewards.some(x=>x.id==='lantern-2027'));});

test('a lost first room PUT followed by learning rewards reloads the verified layout without another PUT',async()=>{
 const f=fixture(),learningApi='http://127.0.0.1:3010/api',childId='reopen-child';
 const key='learner-'+createHash('sha256').update(learningApi+'|'+childId).digest('hex').slice(0,48);
 const map=new Map(),storage={
  get length(){return map.size;},key:i=>[...map.keys()][i]??null,
  getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)
 };
 const win={setTimeout:()=>0,clearTimeout(){}};
 let puts=0;
 const load=()=>f.repository.load(key,{includePlayerReceipt:true});
 const fetcher=async(_url,opts)=>{
   if(opts.method!=='PUT')return Response.json(await load());
   const body=JSON.parse(opts.body);
   puts++;
   assert.deepEqual(await f.repository.save(key,body.baseRevision,body.entries),{ok:true,revision:1});
   throw Error('reply lost on navigation');
 };
 let sync=await openDatabaseStorage({storageKey:key,storage,fetcher,win});
 const estate=createEstateStore({storageAdapter:sync.adapter,storageKey:key,initialPoints:0});
 const before=JSON.parse(map.get(key+'-estate-v1')),saved=Object.fromEntries([...map].filter(([k])=>!k.endsWith('-mysql-sync-v1')));
 assert.equal(estate.getState().activeRoomId,before.activeRoomId);
 assert.equal((await sync.flush()).code,'SYNC_OFFLINE');
 sync.dispose();
 const receipt={revision:1,sha256:createHash('sha256').update(stableEntries(saved)).digest('hex')};
 assert.deepEqual((await load()).playerReceipt,receipt);
 assert.equal((await f.repository.load(key)).playerReceipt,undefined);
 const ledger=[{eventId:'study:'+childId+':1',delta:30,activeSeconds:12}];
 const service=await createEconomicAuthority(f.pool,{repository:f.repository,validate,sourceRoot,clock:f.clock,learningApi,learningFetcher:async()=>Response.json({childId,ledger})});
 assert.equal((await service.syncLearning(key,'Bearer '+'b'.repeat(40))).credited,1);
 assert.deepEqual((await load()).playerReceipt,receipt);
 assert.equal((await load()).revision,2);
 sync=await openDatabaseStorage({storageKey:key,storage,fetcher,win});
 const after=JSON.parse(sync.adapter.getItem(key+'-estate-v1'));
 assert.deepEqual(after.rooms,before.rooms);
 assert.equal(after.bank.balance,30);
 assert.equal(sync.revision,2);
 assert.equal(sync.pending,false);
 assert.equal((await sync.flush()).ok,true);
 assert.equal(puts,1);
 sync.dispose();
 const next=await load();
 const latest=structuredClone(next.entries);
 const nextHome=JSON.parse(latest[key+'-estate-v1']);
 nextHome.rooms[0].name='我的新布置';
 latest[key+'-estate-v1']=JSON.stringify(nextHome);
 assert.equal((await f.repository.save(key,2,latest)).ok,true);
 assert.equal((await load()).playerReceipt.revision,3);
 assert.notEqual((await load()).playerReceipt.sha256,receipt.sha256);
});
