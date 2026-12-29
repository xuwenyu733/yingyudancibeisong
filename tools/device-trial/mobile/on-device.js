import {openAndroidProfile} from './profile-storage.mjs';
import {createRoomLandscape} from './room-landscape.mjs';
import {applyPendingCredits,notifyHost} from './host-credits.mjs';
import {createRoomGraphicsRecovery} from './room-graphics-recovery.js';
import {createRoomLanguageView} from './room-language-ui.js';
import {isRoomLesson} from './room-language-lesson.mjs';
import {newLifeState,validateLifeState,applyLifeAction} from './life-engine.mjs';
import {HOME_CHALLENGES,evaluateHomeChallenge} from './room-adventures.mjs';
import {LIFE_CATALOG} from './life-catalog.mjs';
import {createLifePanel} from './life-ui.js';
import {BUILTIN_STORAGE,SHOP_CATALOG} from './economy.mjs';

const params=new URLSearchParams(location.search),childId=params.get('childId'),activity=params.get('activity');
const region=document.getElementById('app');
const key='local-'+childId;
const exit=()=>notifyHost('room-access-exit',{});
const evidence=record=>notifyHost('room-lesson-completed',record);
let room,controller,life,graphics;
const storageId=key+':life-v1';
let previous;
function storeForRoom(){
 let connection;
 const native=location.hostname==='appassets.androidplatform.net',vault=window.QuestVault;
 const albumSlot='album-'+childId,lifeSlot='life-'+childId;
 const stateId=storageId+':state-v2';
 let cachedAlbum;
 async function openDb(){
   if(connection)return connection;
   connection=await new Promise((ok,no)=>{
     const r=indexedDB.open('wordquest-local-album',1);
     r.onupgradeneeded=()=>r.result.createObjectStore('works');
     r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);
     r.onblocked=()=>no(Error('请先关闭其他相册页面再重试。'));
   });
   connection.onversionchange=()=>{connection.close();connection=undefined};
   return connection;
 }
 async function databaseRead(id){
   const db=await openDb();
   return new Promise((ok,no)=>{
     const q=db.transaction('works').objectStore('works').get(id);
     q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error);
   });
 }
 function nativeRead(name){
   const raw=vault.read(name);
   if(!raw)return;
   const i=raw.indexOf('\n');
   if(i<1)throw Error('本机档案暂时无法读取，请勿删除应用。');
   return {...JSON.parse(raw.slice(i+1)),version:Number(raw.slice(0,i))};
 }
 function saveNative(slot,value){
   if(!vault.write(slot,value.version||0,JSON.stringify(value))){cachedAlbum=undefined;throw Error('本机写入未完成，请检查空间并重新核对。')}
 }
 return {
   async read(){
     if(native&&!cachedAlbum){
       cachedAlbum=nativeRead(albumSlot);
       if(!cachedAlbum){
         const prior=await databaseRead(storageId);
         if(prior){
           saveNative(albumSlot,{...prior,version:0});
           const verified=nativeRead(albumSlot);
           if(!verified||JSON.stringify({...verified,version:prior.version})!==JSON.stringify(prior))throw Error('原相册已保留，迁移核对失败。');
           cachedAlbum=verified;
           const tx=connection.transaction('works','readwrite'),box=tx.objectStore('works'),q=box.get(storageId);
           q.onsuccess=()=>{if(q.result?.version===prior.version && JSON.stringify(q.result)===JSON.stringify(prior))box.delete(storageId)};
         }
       }
     }
     const pictures=native?cachedAlbum:await databaseRead(storageId);
     const life=native?nativeRead(lifeSlot):await databaseRead(stateId);
     return {...(life||pictures||{state:newLifeState()}),version:life?.version||0,photos:[...(pictures?.photos||[])],photoVersion:pictures?.version||0};
   },
   async write(item,photosChanged=false){
     const {photos,photoVersion,...life}=item;
     if(native){
       // Establish current state before splitting a legacy, all-in-one record.
       if(!photosChanged||!life.version)saveNative(lifeSlot,life);
       if(photosChanged){
         saveNative(albumSlot,{photos,version:photoVersion});
         cachedAlbum={photos,version:photoVersion+1};
       }
       return;
     }
     const db=await openDb();
     const tx=db.transaction('works','readwrite',{durability:'strict'}),box=tx.objectStore('works');
     await new Promise((ok,no)=>{
       const state=box.get(stateId),images=photosChanged?box.get(storageId):null;
       (images||state).onsuccess=()=>{
         if((state.result?.version||0)!==life.version||(images&&(images.result?.version||0)!==photoVersion)){tx.abort();return}
         box.put({...life,version:life.version+1},stateId);
         if(photosChanged)box.put({photos,version:photoVersion+1},storageId);
       };
       tx.oncomplete=ok;tx.onabort=()=>no(Error('档案已变化或空间不足，请重新打开后核对。'));
     });
   }
 };
}
const album=storeForRoom();
function contextFor(item){
 const api=room.api, estate=api.getEstate().estate, shop=api.getShop(), companion=api.getCompanion()?.companion;
 const active=estate.rooms.find(r=>r.id===estate.activeRoomId);
 const owned=shop.owned,stored=new Set(shop.stored||[]);
 const placed=[...new Set([...BUILTIN_STORAGE.map(f=>f.id),...owned.filter(s=>SHOP_CATALOG.some(v=>v.sku===s))])].filter(id=>!stored.has(id));
 const roomId=estate.activeRoomId, roomName=active?.name||shop.roomName;
 return {now:Date.now(),placed,owned,roomId,roomName,roomArt:companion?.roomArt||'original',hasDrawing:!!companion?.wallDrawing?.strokes?.length,photoCount:item.photos.length,roomPhotoCount:item.photos.filter(p=>p.roomId===roomId).length};
}
const service={
  async refresh(){
    const item=await album.read(),ctx=contextFor(item);
    if(item.awaitingReward) {
     room.api.receiveCraftedReward(item.awaitingReward);delete item.awaitingReward;
     await album.write(item);item.version++;
    }
    const state=validateLifeState(item.state);
    const challenges=HOME_CHALLENGES.map(c=>evaluateHomeChallenge(c.id,{state,...ctx}));
    previous={ok:true,catalog:LIFE_CATALOG,state,photos:item.photos,challenges,roomName:ctx.roomName,roomArt:ctx.roomArt,activeRoomId:ctx.roomId,lifeRevision:item.version,homeRevision:0,ownedFurniture:ctx.owned,placedFurniture:ctx.placed,serverNow:ctx.now};
    return previous;
  },
  get data(){return previous},
  async act(action){
    const item=await album.read(),ctx=contextFor(item);
    if(previous&&previous.activeRoomId!==ctx.roomId)throw Error('楼层已切换，请重新打开生活面板。');
    let message='已保存在本机',photoTitle;
    if(action.type==='photo-save'){
      const old=item.photos.find(i=>i.id===action.draftId);
      if(old)return {...await this.refresh(),replayed:true,photoTitle:old.title,message:'相册已有这张明信片。'};
      if(item.photos.length>=8)throw Error('相册已有 8 张照片。请先下载作品，或整理相册后再保存。');
      if(!action.draftId||!action.image?.startsWith('data:image/jpeg;base64,')||action.image.length>2000000)throw Error('请重拍一张清晰的照片。');
      photoTitle=action.title.trim();
      item.photos.unshift({id:action.draftId,title:photoTitle,roomId:ctx.roomId,image:action.image,caption:action.caption||'',phraseId:action.phraseId||'',frame:action.frame||'',createdAt:new Date().toISOString()});
      message='明信片已保存到这台设备的私人相册。';
    }else if(action.type==='photo-delete'){
      item.photos=item.photos.filter(p=>p.id!==action.id);
      message='已删除所选照片。';
    }else{
      const result=applyLifeAction(item.state,action,ctx);item.state=result.state;message=result.message;
      if(result.grants.length||result.gifts.length||result.outfitHat)item.awaitingReward={grants:result.grants,gifts:result.gifts,outfitHat:result.outfitHat};
    }
   await album.write(item,action.type==='photo-save'||action.type==='photo-delete');
   return {...await this.refresh(),message,photoTitle};
  },
  async gallery(){throw Error('本机测试版仅开放私人相册。')}
};
async function start(){
 if(!/^[a-f0-9-]{36}$/.test(childId||''))throw Error('请从学习档案进入自己的小屋。');
 const template=document.getElementById('room-presentation');
 document.head.append(template.content);template.remove();
 const landscape=createRoomLandscape({allowPortrait:true,onExit:exit,onChange:()=>{}});
 const api=()=>room?.api;
 graphics=createRoomGraphicsRecovery({
   getApi:api,getTransport:()=>null,retryRoom:()=>controller?controller.retry():location.reload(),leaveRoom:exit,
   makeLesson:(container,onClose)=>createRoomLanguageView({
      container,activity:isRoomLesson(activity)?activity:Number(params.get('grade'))>=7?'garden-junior':'garden',
      accountKey:key,childId,onEvidence:evidence,lightOnly:true,closeLabel:'返回小屋说明',onClose
   })
 });
 function pendingRewards(){
   try{const count=JSON.parse(params.get('pending')||'[]').length;if(!count||document.getElementById('wq-credit-note'))return;
     const bar=document.createElement('p');bar.id='wq-credit-note';bar.setAttribute('role','status');bar.textContent='还有 '+count+' 笔小屋积分待核对，恢复三维画面后会再次尝试。';bar.style.cssText='padding:6px 10px;border-radius:12px;text-align:center;background:#fff4dc;color:#60420a';const panel=document.querySelector('.room-graphics-panel .room-graphics-context');if(panel)panel.after(bar);else document.body.append(bar)
   }catch{}
 }
 if(!window.WebGL2RenderingContext){pendingRewards();graphics.show('unavailable');return;}
 const {startDemo}=await import('./demo-app.js');
 life=createLifePanel({client:service,lessonAccountKey:key,lessonChildId:childId,allowHouseholdPractice:true,onLessonEvidence:evidence,
 getApi:api,onWarehouse:()=>document.querySelector('.pet-room-view .room-shop__storage-trigger')?.click(),onInvite:()=>{},onDesign:()=>{}});
 controller=startDemo({
   openStorage:location.hostname==='appassets.androidplatform.net'
     ? options=>openAndroidProfile(options,window.QuestVault) : undefined,
   directHomeKey:key,demo:false,initialPoints:0,pointsLabel:'小屋积分',
   extraApi:{getAvailableAgeModes:()=>['kindergarten','primary','junior'],openLife:tab=>life.open(tab),getLifeState:()=>service.data,returnToLearning:exit,enterRoomLandscape:()=>landscape.enter()},
   onReady:async current=>{
          room=current;document.getElementById('wq-credit-note')?.remove();
     if(graphics.recovering)graphics.restored();
     const profile=api().getProfile?.();
     if(profile?.ok&&!profile.profile.name)await api().setProfileName(window.parent.questTrialDisplay?.(params.get('roomHostId'))||'小主人');
     const summary=await applyPendingCredits(api()); notifyHost('host-credits-applied',summary);
     if(isRoomLesson(activity)&&!graphics.lessonOpen&&!life.opened)life.openLesson(activity);
   },
   onGameEvent:async type=>{if(type==='context-lost')graphics.show('lost');if(type==='context-restored')graphics.restored();},
   onGraphicsUnavailable:()=>{room=null;pendingRewards();graphics.show('unavailable')}
 });
 window.addEventListener('pagehide',()=>{graphics.dispose();life?.dispose?.();room?.dispose?.();},{once:true});
}
region.textContent='正在打开你的小屋…';
start().catch(e=>{console.error(e);region.textContent='小屋暂时打不开，可以返回学习，稍后再试。';});
