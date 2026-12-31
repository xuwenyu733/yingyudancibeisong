import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createRoomLifeService} from './room-life-service.mjs';
import {createSessionMaintenance} from './session-maintenance.mjs';
import {loadConfig} from './config.mjs';
import {createAppServer} from './server.mjs';
import {createEstateStore} from '../../source-connected/estate-state.mjs';
import {createEconomy} from '../../source-connected/economy.mjs';

test('real MySQL life: atomic rewards, all nine activities, privacy, restart and recovery', {skip:process.env.PET_ROOM_SOCIAL_INTEGRATION!=='1'},async()=>{
 const suffix=randomBytes(8).toString('hex'),ids=['a','b','c'].map(x=>'life-qa-'+x+'-'+suffix),actors=[];
 let admissionTime=0;
 let selected=ids[0],now=Date.UTC(2026,10,7,4),app,base,sequence=0;
 const config={...await loadConfig(),lifeEnabled:true,roomAccessEnabled:true},learningFetcher=async(url,opts)=>url.endsWith('/auth/family/confirm')?Response.json({childId:opts.headers['X-Learning-Child']}):Response.json({currentChildId:selected,items:ids.map((id,i)=>({id,nickname:'生活测试'+i}))});
 const jpeg='data:image/jpeg;base64,'+(await readFile(new URL('../../source-connected/tests/fixtures/life.jpg',import.meta.url))).toString('base64');
 async function start(){app=await createAppServer(config,{roomClock:()=>now,learningFetcher,admissionClock:()=>admissionTime+=1000});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+app.server.address().port;}
 async function call(actor,path,data){const r=await fetch(base+path,{method:data===undefined?'GET':'POST',headers:{...(actor?{Authorization:'Bearer '+actor.accessToken}:{}),...(data===undefined?{}:{'Content-Type':'application/json'})},body:data===undefined?undefined:JSON.stringify(data)});return {status:r.status,body:await r.json()};}
 const good=r=>{assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.ok,true);return r.body;};
 const state=a=>call(a,'/api/v1/life/state').then(good);
 async function envelope(a,action){const s=await state(a);return {requestId:now.toString(36)+'_life-qa-'+(++sequence),issuedAt:now,baseRevision:s.homeRevision,roomId:s.activeRoomId,action};}
 async function act(a,action){return good(await call(a,'/api/v1/life/action',await envelope(a,action)));}
 try{
  await start();assert.equal((await call(null,'/api/v1/life/state')).status,401);
  for(const id of ids){selected=id;const ticket=good(await call({accessToken:'a'.repeat(40)},'/api/v1/room-access/ticket',{})).ticket,a=good(await call(null,'/api/v1/room-access/redeem',{ticket}));actors.push(a);const map=new Map(),adapter={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)},estate=createEstateStore({storageAdapter:adapter,storageKey:a.identity.accountKey,initialPoints:10000});assert.equal(estate.createRoom().ok,true);good({status:200,body:await app.repository.save(a.identity.accountKey,0,Object.fromEntries(map),{trustedAuthority:true})});}
  const [a,b,c]=actors,key=a.identity.accountKey;let s=await state(a);assert.equal(s.stars,undefined);assert.equal(s.state.stars,12);assert.equal(s.activeRoomId,'room-1');
  await act(a,{type:'accept-quest',id:'welcome'});const once=await envelope(a,{type:'claim-quest',id:'welcome'}),repeated=await Promise.all([0,1].map(()=>call(a,'/api/v1/life/action',once)));repeated.forEach(good);assert.equal(repeated.filter(x=>x.body.replayed).length,1);s=await state(a);assert.equal(s.state.stats.quests,1);
  const stars=s.state.stars;await act(a,{type:'claim-quest',id:'welcome'});assert.equal((await state(a)).state.stars,stars);
  assert.equal((await call(a,'/api/v1/life/action',{...once,action:{type:'plant',slot:0,crop:'carrot'}})).status,409);
  assert.equal((await call(a,'/api/v1/life/action',{...await envelope(a,{type:'craft',id:'cloud-table'}),account_key:b.identity.accountKey})).status,400);
  // New optional state migrates old records without resetting the actual account.
  await app.pool.execute("UPDATE room_life_accounts SET state=JSON_REMOVE(state,'$.adventures') WHERE account_key=?",[b.identity.accountKey]);assert.equal((await state(b)).state.adventures.pet.meals,0);
  // Unlock alternatives use server-owned activity, never a client-reported counter.
  assert.equal((await call(b,'/api/v1/life/action',await envelope(b,{type:'craft',id:'star-lamp',stats:{crafted:1}}))).status,400);
  await act(b,{type:'craft',id:'clover-planter'});await act(b,{type:'craft',id:'star-lamp'});assert.equal((await state(b)).state.story.completed.length,0);
  assert.equal((await call(b,'/api/v1/life/action',await envelope(b,{type:'craft',id:'candy-tree'}))).status,400);
  await act(b,{type:'plant',slot:0,crop:'carrot'});await act(b,{type:'water',slot:0});now+=120001;await act(b,{type:'harvest',slot:0});await act(b,{type:'cook',id:'cookies'});await act(b,{type:'craft',id:'candy-tree'});
  const directUnlock=await state(b);assert.equal(directUnlock.state.story.completed.length,0);assert.equal(directUnlock.state.stats.crafted,3);assert.equal(directUnlock.state.stats.cooked,1);assert(directUnlock.ownedFurniture.includes('candy-tree'));assert.equal(directUnlock.state.inventory.wood,2);
  s=await act(a,{type:'focus-challenge',id:'cozy'});assert.equal(s.state.adventures.focus,'cozy');assert.equal(s.challenges.find(x=>x.id==='cozy').complete,true);
  const creative=await envelope(a,{type:'claim-challenge',id:'cozy'}),claimed=await Promise.all([0,1].map(()=>call(a,'/api/v1/life/action',creative)));claimed.forEach(good);assert.equal(claimed.filter(x=>x.body.replayed).length,1);assert.equal(Object.keys((await state(a)).state.adventures.completed).length,1);
  await act(a,{type:'collect-stamp',id:'first-home'});await act(a,{type:'collect-stamp',id:'first-home'});assert.deepEqual((await state(a)).state.adventures.stamps,['first-home']);assert.deepEqual((await state(b)).state.adventures.completed,{});
  assert.equal((await call(a,'/api/v1/life/action',await envelope(a,{type:'claim-challenge',id:'space',roomArt:'space'}))).status,400);
  assert.equal((await call(a,'/api/v1/life/action',await envelope(a,{type:'feed-pet',id:'cookies'}))).status,400);
  const before=await state(a),homeBefore=await app.repository.load(key),save=app.repository.saveWithin;app.repository.saveWithin=async()=>{throw Object.assign(new Error('injected storage failure'),{status:500});};
  const rejected=await call(a,'/api/v1/life/action',await envelope(a,{type:'craft',id:'cloud-table'}));assert.equal(rejected.status,500,JSON.stringify(rejected.body));app.repository.saveWithin=save;
  assert.deepEqual((await state(a)).state,before.state);assert.deepEqual(await app.repository.load(key),homeBefore);
  await act(a,{type:'choose-job',id:'designer'});
  for(const id of ['clover-planter','cloud-table','reading-shelf'])await act(a,{type:'craft',id});
  s=await act(a,{type:'claim-set',id:'forest'});assert.equal(s.state.sets.length,1);assert.equal(s.state.stats.crafted,3);
  const house=await app.repository.load(key),map=new Map(Object.entries(house.entries)),estate=createEstateStore({storageAdapter:{getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)},storageKey:key}),archive=estate.exportArchive().archive;
  assert(archive.estate.bank.owned.includes('cloud-table'));assert(archive.estate.rooms[1].scene.stored.includes('cloud-table'));assert.equal(archive.estate.bank.balance,9400,'life rewards must not consume or mint learning points');
  s=await act(a,{type:'claim-career',id:'designer-craft'});assert(s.state.outfits.includes('designer'));await act(a,{type:'wear-career',id:'designer'});
  assert.equal((await call(a,'/api/v1/life/action',await envelope(a,{type:'photo-save',title:'拒绝SVG',image:'data:image/svg+xml,<svg/>'}))).status,400);
  s=await act(a,{type:'photo-save',title:'新家照片',image:jpeg});const photo=s.photos[0];assert.equal((await state(b)).photos.length,0);
  const ordinary=await state(a);
  assert.equal(ordinary.albumLoaded,false);assert.equal(ordinary.photos.length,1);assert(!JSON.stringify(ordinary).includes(jpeg));
  const album=good(await call(a,'/api/v1/life/state?album=1'));
  assert.equal(album.photos[0].image,jpeg);
  assert.equal(album.sharingAllowed,false);
  const authorize=sharingEnabled=>call({accessToken:'a'.repeat(40)},'/api/v1/room-access/guardian',{username:'family-test',password:'fixture-only-password',childId:ids[0],sharingEnabled}).then(good);
  assert.equal((await call(a,'/api/v1/designs/publish',{roomId:s.activeRoomId})).status,403);
  assert.equal((await call(a,'/api/v1/life/action',await envelope(a,{type:'publish',photoId:photo.id,title:'森林小屋',theme:'forest'}))).status,403);
  assert.equal((await authorize(true)).sharingEnabled,true);
  const code=good(await call(a,'/api/v1/designs/publish',{roomId:s.activeRoomId})).code;
  const afterGrant=good(await call(a,'/api/v1/life/state?album=1'));
  assert.equal(afterGrant.sharingAllowed,true);
  assert.equal(afterGrant.photos[0].availableDesignCode,code);
  const publish={type:'publish',photoId:photo.id,title:'森林小屋',theme:'forest'};
  await act(a,publish);
  const noCode=good(await call(a,'/api/v1/life/gallery')).posts[0];
  assert.equal(noCode.designCode,null);
  await act(a,{type:'post-delete',id:noCode.id});
  const staleCode=code==='0001'?'0002':'0001';
  assert.equal((await call(a,'/api/v1/life/action',await envelope(a,{...publish,designCode:staleCode}))).status,409);
  assert.equal(good(await call(a,'/api/v1/life/gallery')).total,0);
  s=await act(a,{...publish,designCode:code});let g=good(await call(a,'/api/v1/life/gallery'));assert.equal(g.posts[0].designCode,code);assert.equal(g.total,1);assert.equal(good(await call(b,'/api/v1/life/gallery')).total,0);
  const [left,right]=[key,b.identity.accountKey].sort();await app.pool.execute("INSERT INTO social_friendships(user_a,user_b,requester,state) VALUES(?,?,?,'accepted')",[left,right,key]);
  g=good(await call(b,'/api/v1/life/gallery'));assert.equal(g.total,1);const post=g.posts[0].id;
  const [[clock]]=await app.pool.query('SELECT TIMESTAMPDIFF(MINUTE,UTC_TIMESTAMP(),CURRENT_TIMESTAMP()) AS zoneMinutes');
  assert(g.posts[0].remainingMs>0 && g.posts[0].remainingMs<=7*86400000,
    'initial visibility duration ms='+g.posts[0].remainingMs+', database UTC offset minutes='+clock.zoneMinutes);
  for(const field of ['authorKey','authorId','roomId','marker'])assert.equal(field in g.posts[0],false);
  assert(g.posts[0].authorName);
  const publishedAt=Date.parse(g.posts[0].createdAt);
  const publishedAlbum=good(await call(a,'/api/v1/life/state?album=1'));
  assert.equal(Date.parse(publishedAlbum.photos[0].expiresAt)-publishedAt,7*86400000);
  const [[clockCheck]]=await app.pool.execute('SELECT UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000 AS clockMs');
  assert(Math.abs(Number(clockCheck.clockMs)-publishedAt)<60000);
  console.log(JSON.stringify({zoneMinutes:clock.zoneMinutes,visibilityMs:g.posts[0].remainingMs,sevenDayAlbum:true}));
  await act(b,{type:'reaction',id:post,reaction:'like'});await act(b,{type:'reaction',id:post,reaction:'cozy'});await act(b,{type:'favorite',id:post,enabled:true});g=good(await call(b,'/api/v1/life/gallery?favorites=1'));assert.equal(g.total,1);assert.equal(Number(g.posts[0].reactions),1);
  assert.equal((await call(c,'/api/v1/life/action',await envelope(c,{type:'reaction',id:post,reaction:'like'}))).status,404);
  await app.pool.execute('INSERT INTO social_blocks(owner_key,peer_key) VALUES(?,?)',[key,b.identity.accountKey]);assert.equal(good(await call(b,'/api/v1/life/gallery')).total,0);await app.pool.execute('DELETE FROM social_blocks WHERE owner_key=? AND peer_key=?',[key,b.identity.accountKey]);
  // Exercise the exact existing production boundary in this disposable
  // fixture, without changing the server clock or any global time zone setting.
  const agePost=seconds=>app.pool.execute('UPDATE room_life_posts SET created_at=FROM_UNIXTIME(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))-?) WHERE owner_key=? AND post_id=?',[seconds,key,post]);
  await agePost(7*86400-60);
  const lastMinute=good(await call(b,'/api/v1/life/gallery'));
  assert(lastMinute.posts[0].remainingMs>0 && lastMinute.posts[0].remainingMs<=60000);
  await agePost(7*86400);
  assert.equal(good(await call(b,'/api/v1/life/gallery')).total,0);
  assert.equal(good(await call(b,'/api/v1/life/gallery?favorites=1')).posts.length,0);
  assert.equal((await call(b,'/api/v1/life/action',await envelope(b,{type:'favorite',id:post,enabled:true}))).status,404);
  const privateOnly=good(await call(a,'/api/v1/life/state?album=1'));
  assert(privateOnly.photos.some(item=>item.id===photo.id && !item.postId && item.image===jpeg));
  await agePost(0);
  const local=await app.pool.getConnection();
  try{
   const [[saved]]=await local.query('SELECT @@session.time_zone AS tz');
   const zones=['+00:00','-05:00','+05:30','+08:00'];
   const service=await createRoomLifeService(local,{
    sourceRoot:fileURLToPath(new URL('../../source-connected/',import.meta.url)),managedSharing:true,
   });
   const timed=()=>service.gallery(b.identity.accountKey,{favorites:true});
   const cleaner=createSessionMaintenance({execute:(sql)=>sql.startsWith('DELETE FROM room_life_posts WHERE ')
    ?local.execute(sql.replace(' LIMIT 200',' AND post_id=? AND owner_key=? LIMIT 1'),[post,key]):Promise.resolve([])},
    {life:true,intervalMs:3600000});
   try{
    for(const zone of zones){
     // A private uncommitted fixture only. No global clock or schema changes.
     await local.query('SET SESSION time_zone=?',[zone]);
     await local.beginTransaction();
     const advance=seconds=>local.execute('UPDATE room_life_posts SET created_at=FROM_UNIXTIME(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))-?) WHERE post_id=? AND owner_key=?',[seconds,post,key]);
     await advance(7*86400-60);
     await cleaner.run();
     const live=await timed();
     assert.equal(live.total,1,zone);
     assert(live.posts[0].remainingMs>0 && live.posts[0].remainingMs<=60000,zone);
     await advance(7*86400);
     assert.equal((await timed()).total,0,zone);
     await cleaner.run();
     const [[physical]]=await local.execute('SELECT COUNT(*) AS n FROM room_life_posts WHERE post_id=? AND owner_key=?',[post,key]);
     assert.equal(Number(physical.n),0,zone);
     await local.rollback();
    }
    console.log(JSON.stringify({expiredVisibilityAndCleanup:zones,originalPhotoRetained:true}));
   }finally{
    await cleaner.close();
    await local.rollback();
    await local.query('SET SESSION time_zone=?',[saved.tz]);
   }
  }finally{local.release();}
  await act(a,{type:'choose-job',id:'gardener'});for(const [slot,crop]of ['carrot','berry','mint'].entries()){await act(a,{type:'plant',slot,crop});await act(a,{type:'water',slot});}
  const planted=(await state(a)).state;assert.equal((await call(a,'/api/v1/life/action',await envelope(a,{type:'harvest',slot:0}))).status,400);assert.deepEqual((await state(a)).state,planted);
  now+=120001;for(let slot=0;slot<3;slot++)await act(a,{type:'harvest',slot});await act(a,{type:'claim-career',id:'gardener-water'});await act(a,{type:'choose-job',id:'chef'});
  for(const [i,id]of ['cookies','juice','tea'].entries()){await act(a,{type:'cook',id});await act(a,{type:'deliver',id:'order-'+i});}s=await act(a,{type:'claim-career',id:'chef-order'});assert(s.state.outfits.includes('chef'));
  await act(a,{type:'plant',slot:1,crop:'carrot'});await act(a,{type:'water',slot:1});now+=120001;await act(a,{type:'harvest',slot:1});await act(a,{type:'cook',id:'cookies'});
  const meal=await envelope(a,{type:'feed-pet',id:'cookies'}),mealStars=(await state(a)).state.stars,meals=await Promise.all([0,1].map(()=>call(a,'/api/v1/life/action',meal)));meals.forEach(good);assert.equal(meals.filter(x=>x.body.replayed).length,1);s=await state(a);assert.equal(s.state.adventures.pet.meals,1);assert.equal(s.state.inventory.cookies,0);assert.equal(s.state.stars,mealStars);assert.equal((await state(b)).state.adventures.pet.meals,0);
  assert.equal((await call(a,'/api/v1/life/action',await envelope(a,{type:'feed-pet',id:'cookies'}))).status,400);await act(a,{type:'collect-stamp',id:'first-share'});await act(a,{type:'collect-stamp',id:'three-recipes'});s=await act(a,{type:'claim-challenge',id:'tea'});assert.equal(s.state.adventures.completed.tea.roomId,'room-1');
  await act(a,{type:'story-next',choice:'先布置阅读角'});await act(a,{type:'story-next'});await act(a,{type:'story-next'});
  await act(a,{type:'story-next',choice:'甜甜的草莓'});await act(a,{type:'story-next'});await act(a,{type:'story-next'});for(let i=0;i<3;i++)s=await act(a,{type:'story-next'});assert.equal(s.state.story.completed.length,3);
  await act(a,{type:'cook',id:'cookies'});const race=[await envelope(a,{type:'feed-pet',id:'cookies'}),await envelope(a,{type:'feed-pet',id:'cookies'})];const racing=await Promise.all(race.map(input=>call(a,'/api/v1/life/action',input)));assert.deepEqual(racing.map(r=>r.status).sort(),[200,400]);s=await state(a);assert.equal(s.state.adventures.pet.meals,2);assert.equal(s.state.inventory.cookies,0);
  for(const type of ['claim-challenge','collect-stamp'])assert.equal((await call(a,'/api/v1/life/action',await envelope(a,{type,id:'unknown'}))).status,400);
  const progress=s.state,photoId=photo.id;await app.close();await start();assert.deepEqual((await state(a)).state,progress);assert.equal((await state(a)).photos[0].id,photoId);
  // Restoring decoration must recover earned items without issuing materials again.
  const current=await app.repository.load(key);assert.equal((await app.repository.save(key,current.revision,homeBefore.entries,{trustedAuthority:true})).ok,true);s=await act(a,{type:'restore-rewards'});assert.deepEqual(s.state,progress);assert(s.ownedFurniture.includes('cloud-table'));
  const [views]=await app.pool.execute('SELECT * FROM `新手_14_小屋生活进度` WHERE `账号编号`=?',[key]);assert.equal(views[0]['当前职业'],'邻里小厨师');
  const [adventureView]=await app.pool.execute('SELECT * FROM `新手_16_创作与伙伴纪念` WHERE `账号编号`=?',[key]);assert.equal(adventureView[0]['已完成创作数'],2);assert.equal(adventureView[0]['分享料理次数'],2);assert.equal(adventureView[0]['已收藏印章数'],3);
  const floorHome=await app.repository.load(key),floorMap=new Map(Object.entries(floorHome.entries)),floors=createEstateStore({storageAdapter:{getItem:k=>floorMap.get(k)??null,setItem:(k,v)=>floorMap.set(k,v),removeItem:k=>floorMap.delete(k)},storageKey:key});assert(floors.selectRoom('room-2').ok);assert((await app.repository.save(key,floorHome.revision,Object.fromEntries(floorMap))).ok);const onSecondFloor=await state(a);assert.equal(onSecondFloor.activeRoomId,'room-2');assert.equal(onSecondFloor.challenges.find(x=>x.id==='forest').checks.find(x=>x.key==='photo').done,false);assert.equal(onSecondFloor.state.adventures.completed.cozy.roomId,'room-1');
  assert.equal((await state(a)).photos.some(x=>x.id===photo.id),true);
  await act(a,{type:'photo-delete',id:photo.id});
  assert.equal((await state(a)).photos.some(x=>x.id===photo.id),false);
  assert.equal(good(await call(b,'/api/v1/life/gallery')).posts.some(p=>p.id===post),false);
  assert.equal((await authorize(false)).sharingEnabled,false);
  assert.equal((await call(b,'/api/v1/designs/'+code)).status,404);
  assert.equal((await authorize(true)).sharingEnabled,true);
  assert.equal((await call(b,'/api/v1/designs/'+code)).status,404);
  const copyUser=c.identity.accountKey,copyHome=await app.repository.load(copyUser);
  const copyData=new Map(Object.entries(copyHome.entries));
  const copyStore=createEstateStore({storageKey:copyUser,storageAdapter:{getItem:k=>copyData.get(k)??null,setItem:(k,v)=>copyData.set(k,v),removeItem:k=>copyData.delete(k)}});
  const wallet=createEconomy({storageKey:copyUser+'-account-v1',storageAdapter:copyStore.storageForRoom('room-1')});
  assert(wallet.purchase('clover-planter').ok);
  assert(wallet.purchase('clover-planter--copy-2').ok);
  assert(wallet.storeFurniture('clover-planter').ok);
  assert(wallet.purchase('reading-shelf').ok);
  assert((await app.repository.save(copyUser,copyHome.revision,Object.fromEntries(copyData),{trustedAuthority:true})).ok);
  const appearance=await state(c);
  assert.equal(appearance.placedFurniture.filter(s=>s==='clover-planter').length,1);
  await act(c,{type:'accept-quest',id:'forest'});
  assert.equal((await act(c,{type:'claim-quest',id:'forest'})).state.quests.forest.completed,true);
  console.log(JSON.stringify({secondPlanter:true,creativeRewardsAndStamps:true,realMealInventory:true,concurrentMealSafe:true,perFloorPhotoEvidence:true,readableAdventureView:true,lifeNineActivities:true,atomicRollback:true,exactlyOnce:true,twoFloorInventory:true,learningPointsUnchanged:true,friendsOnlyGallery:true,realDesignCode:true,restartPersistence:true,recoverWithoutDuplicateRewards:true}));
 }finally{if(app){for(const a of actors){const key=a.identity.accountKey;await app.pool.execute('DELETE FROM room_share_policy WHERE account_key=?',[key]);await app.pool.execute('DELETE FROM usr_accounts WHERE account_key=?',[key]);await app.pool.execute('DELETE FROM sys_save_slots WHERE namespace=?',[key]);await app.pool.execute('DELETE FROM social_accounts WHERE account_key=?',[key]);}await app.close();}}
});
