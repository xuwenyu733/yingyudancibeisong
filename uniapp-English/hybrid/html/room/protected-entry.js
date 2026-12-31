import {applyPendingCredits as applyHostCredits,notifyHost as sendHostEvent} from './host-credits.mjs?bridge=2';
import {connectRoomAccess,ROOM_ENTRY_REOPEN_REQUIRED} from './room-access.mjs';
import {createRoomLandscape} from './room-landscape.mjs?v=2.42.0';

export async function startProtectedHouse({embedded=new URLSearchParams(location.search).get('host')==='1',applyPendingCredits=applyHostCredits,notifyHost=sendHostEvent,prepareRoomPage}={}){
 let access=null,transport=null,preparedStorage=null,started=false,bootReady=false,mountRoom=async()=>{},roomController=null,lifePanel=null,visitors=null,friends=null,disposed=false,graphics=null,demoRoom=null,learningWeb='';
 const params=new URLSearchParams(location.search),apiBase=embedded?(params.get('roomApi')||location.origin):location.origin;
 const exit=()=>{
  landscape.dispose();
  if(embedded){notifyHost?.('room-access-exit',{});return;}
  try{
   const learning=new URL('/partner',learningWeb);
   if(/^https?:$/.test(learning.protocol)&&!learning.username&&!learning.password){location.assign(learning.href);return;}
  }catch{/* An absent learning URL still leaves the browser's normal history. */}
  if(history.length>1){history.back();return;}
  const text=document.createElement('p');text.textContent='请从学习页面重新打开小屋。';document.body.append(text);
 };
 const landscape=createRoomLandscape({allowPortrait:true,onExit:exit,onChange:()=>{if(!access)return;void access.refreshActivity().then(()=>{if(bootReady&&!started)void mountRoom();});}});
 function dispose(){
  if(disposed)return;
  disposed=true;window.removeEventListener('pagehide',pageHidden);
  if(preparedStorage)void preparedStorage.then(value=>value?.flush({keepalive:true}).finally(()=>value.dispose()));
  graphics?.dispose();visitors?.dispose();friends?.dispose?.();lifePanel?.dispose();access?.dispose();landscape.dispose();
 }
 function pageHidden(event){if(!event.persisted)dispose();}
 window.addEventListener('pagehide',pageHidden);
 function showStatus(value){let badge=document.getElementById('database-sync-status');if(!badge){badge=document.createElement('output');badge.id='database-sync-status';badge.className='social-sync-status';badge.setAttribute('role','status');document.body.append(badge);}badge.replaceChildren();badge.append(document.createTextNode(({synced:'装修已保存',pending:'正在保存装修',offline:'网络中断，装修已保留在本机',conflict:'发现不同版本的存档'})[value.state]||value.message));if(value.state==='conflict'){const retry=document.createElement('button');retry.type='button';retry.textContent='重新进入并检查';retry.onclick=()=>location.reload();badge.append(retry);}badge.dataset.state=value.state;}
 try{
  access=await connectRoomAccess({apiBase,isActive:()=>!landscape.blocked,onExpired(reason){
   if(disposed)return;
   try{dispose();demoRoom?.dispose();}finally{
    const message=document.createElement('section');message.className='room-entry-message';
    message.setAttribute('role','alert');
    const title=document.createElement('h1');title.textContent=reason?.pairingRequired?'这台设备需要重新配对':'这台设备已退出家庭登录';
    const detail=document.createElement('p');detail.textContent=reason?.pairingRequired?reason.message:'回到学习页重新登录后，可以再进小屋。';
    const back=document.createElement('button');back.type='button';back.textContent='返回学习';back.onclick=exit;
    if(reason?.pairingRequired&&!embedded){back.textContent='重新配对';back.onclick=()=>location.assign('/');}
    message.append(title,detail,back);
    document.body.replaceChildren(message);back.focus();
   }
  }});
  if(disposed){access.dispose();return;}
  const [
   {openDatabaseStorage},{isRoomLesson},{createRoomGraphicsRecovery},{createRoomLanguageView},{resolveQuality},capabilities,
  ]=await Promise.all([
   import('./database-sync.mjs'),import('./room-language-lesson.mjs'),import('./room-graphics-recovery.js'),
   import('./room-language-ui.js'),import('./runtime.mjs'),
   access.fetcher('/api/v1/status').then(r=>r.ok?r.json():{}).catch(()=>({})),
   prepareRoomPage?.(),
  ]);
  if(disposed)return;
  learningWeb=capabilities.learningWeb||'';
  const activity=params.get('activity');
  const lessonEvidence=detail=>{if(embedded)notifyHost?.('room-lesson-completed',detail);};
  const connectStorage=({storageKey,storage})=>openDatabaseStorage({storageKey,storage,onStatus:showStatus,fetcher:access.fetcher});
  function prepareLightStorage(){
   if(preparedStorage||transport)return;
   preparedStorage=Promise.resolve().then(()=>connectStorage({storageKey:access.identity.accountKey,storage:window.localStorage})).catch(()=>null);
   void preparedStorage.then(value=>{if(!disposed&&preparedStorage){transport=value;graphics.refresh();}});
  }
  graphics=createRoomGraphicsRecovery({
   getApi:()=>roomController?.api,getTransport:()=>transport,retryRoom:()=>demoRoom?demoRoom.retry():launchRoom(),leaveRoom:exit,
   makeLesson:(container,onClose)=>createRoomLanguageView({
    container,activity:isRoomLesson(activity)?activity:roomController?.api.getCompanion?.()?.companion?.ageMode==='junior'?'garden-junior':'garden',
    accountKey:access.identity.accountKey,childId:access.childId,onEvidence:lessonEvidence,lightOnly:true,closeLabel:'返回小屋说明',onClose,
   }),
  });

  async function launchRoom(){
   if(disposed)return;
   const canvas=document.createElement('canvas');
   const preset=params.get('quality');
   const requestedQuality=['low','balanced','high'].includes(preset)?preset:'auto';
   const quality=resolveQuality(requestedQuality,{coarsePointer:matchMedia('(pointer: coarse)').matches,deviceMemory:navigator.deviceMemory});
   let gl;
   // Three.js will use the same canvas and reuse this context on the first mount.
   try{gl=canvas.getContext('webgl2',{alpha:true,antialias:true,powerPreference:quality.profile==='low'?'low-power':'default'});}catch{}
   if(!gl){
    graphics.show('unavailable');if(embedded)notifyHost?.('room-recovery-shown',{});
    prepareLightStorage();
    return;
   }
   let modules;
   try{
    modules=await Promise.all([
     import('./demo-app.js'),import('./economy-client.mjs'),import('./social-client.mjs'),import('./social-ui.js'),
     import('./visitor-ui.js'),import('./life-client.mjs'),import('./life-ui.js'),import('./database-recovery-ui.js'),
    ]);
   }catch(error){gl.getExtension('WEBGL_lose_context')?.loseContext();throw error;}
   if(disposed){gl.getExtension('WEBGL_lose_context')?.loseContext();return;}
   const [{startDemo},{createEconomyClient},{createSocialClient},{createFriendsPanel},{createVisitorPanel},
    {createLifeClient},{createLifePanel},{showDatabaseBackups}]=modules;
  async function request(path,data){const res=await access.fetcher('/api/v1/designs/'+path,{method:data?'POST':'GET',headers:data?{'Content-Type':'application/json'}:undefined,body:data?JSON.stringify(data):undefined});const value=await res.json();if(!res.ok||!value.ok)throw value;return value;}
  let showedRewards=false;
  const client=createSocialClient({fetcher:access.fetcher,apiBase});await client.enter();if(disposed)return;
  visitors=createVisitorPanel({client,getApi:()=>roomController?.api});
  friends=createFriendsPanel({client,beforeOpen:()=>{if(lifePanel?.opened)lifePanel.close();return !lifePanel?.opened;},beforeInvite:async()=>{if(window.HamsterRoom?.getState().decoration||window.HamsterRoom?.hasUnsavedDrawing?.())throw new Error('先完成装修和保存手绘，再邀请朋友来参观吧');const saved=await transport?.flush();if(!saved?.ok)throw new Error('请等待装修同步完成后再邀请');},onVisiting:value=>{visitors.setAway(value);window.HamsterRoom?.setPresentationPaused?.(value);}});
  const economyService=createEconomyClient({fetcher:access.fetcher,getRoom:()=>roomController,getTransport:()=>transport});
  const life=createLifeClient({fetcher:access.fetcher,getRoom:()=>roomController,getTransport:()=>transport});
  lifePanel=createLifePanel({client:life,lessonAccountKey:access.identity.accountKey,lessonChildId:access.childId,allowHouseholdPractice:true,onLessonEvidence:lessonEvidence,getApi:()=>roomController?.api,onWarehouse:()=>document.querySelector('.pet-room-view .room-shop__storage-trigger')?.click(),onInvite:()=>friends.open('friends'),onDesign:async code=>{const opened=await roomController?.api.openDesignPanel('copy');if(!opened?.ok)return;const input=document.querySelector('.design-overlay input[aria-label="4位装修码"]');if(input){input.value=code;for(const button of document.querySelectorAll('.design-overlay button'))if(button.textContent==='查看装修')button.click();}}});
  const designs={alias:()=>client.identity.name,current:roomId=>request('current?roomId='+encodeURIComponent(roomId)),revoke:roomId=>request('revoke',{roomId}),publish:async (roomId,scope)=>{const saved=await transport?.flush();if(!saved?.ok)throw new Error('请先同步装修再发布');return request('publish',{...scope,roomId,expectedRevision:saved.revision});},get:code=>request(code)};
   demoRoom=startDemo({onlineAccount:access.identity.accountKey,roomCanvas:canvas,demo:false,initialPoints:0,pointsLabel:'小屋积分',designService:designs,economyService,
    extraApi:{openSyncBackups:()=>showDatabaseBackups({storageKey:access.identity.accountKey,getApi:()=>roomController?.api,flush:()=>transport.flush(),beforeRestore:()=>transport.verifyCurrent()}),getAvailableAgeModes:()=>capabilities.juniorStyle?['kindergarten','primary','junior']:['kindergarten','primary'],getSocialIdentity:()=>client.identity,openFriends:()=>friends.open(),inviteFriends:()=>friends.open('friends'),openLife:tab=>lifePanel.open(tab),getLifeState:()=>life.data,returnToLearning:exit,enterRoomLandscape:()=>landscape.enter()},
    openStorage:async input=>{const prepared=preparedStorage;preparedStorage=null;transport=await prepared||await connectStorage(input);return transport;},
    onGraphicsUnavailable:()=>{roomController=null;access.attach(null);graphics.show('unavailable');if(embedded)notifyHost?.('room-recovery-shown',{});},
    onReady:async room=>{
     roomController=room;access.attach(room);
     // A usable canvas can precede credit sync by several seconds. The host
     // must stop offering a destructive reconnect as soon as editing is possible.
     if(embedded)notifyHost?.('room-surface-ready',{});
     if(access.rewardPending&&!showedRewards){
      showedRewards=true;
      const note=document.createElement('output');
      note.setAttribute('role','status');
      note.style.cssText='position:fixed;inset: auto 6% 26%;margin:auto;width:fit-content;max-width:88%;padding:10px 14px;background:#25483e;color:white;border-radius:14px;z-index:2020;pointer-events:none;font-size:14px';
      document.body.append(note);
      note.textContent='小屋积分还在路上，下次进屋会再核对。可以先布置小屋。';
      setTimeout(()=>note.remove(),6500);
     }
     if(room.api.getState().ready&&graphics.recovering)graphics.restored();
     const hasGraphics=()=>room.api.getState().lifecycle!=='context-lost'||graphics.waitForRestore();
     if(!await hasGraphics())return;
     const profile=room.api.getProfile?.();if(profile?.ok&&!profile.profile.name)await room.api.setProfileName(access.identity.name);
     await transport?.flush();
     if(disposed||!await hasGraphics())return;
     const visit=await economyService.execute({type:'visit'});if(!visit.ok){
      const stale=visit.code==='SAVE_CONFLICT'||(visit.code==='SYNC_CONFLICT'&&!visit.recovery);
      throw Object.assign(new Error(visit.message||'存档有更新，请重新打开以核对最新版本。'),{code:stale?'ENTRY_VISIT_STALE':visit.code,recovery:visit.recovery});
    }if(embedded&&applyPendingCredits){const summary=await applyPendingCredits(room.api);notifyHost?.('host-credits-applied',summary);}await transport?.flush();const code=params.get('design');if(/^(?:\d{4}|s[0-9a-f]{24})$/.test(code||'')){await room.api.openDesignPanel('copy');const input=document.querySelector('.design-overlay input[aria-label="4位装修码"]');if(input){input.value=code;[...document.querySelectorAll('.design-overlay button')].find(button=>button.textContent==='查看装修')?.click();}}else if(isRoomLesson(activity)&&!graphics.lessonOpen&&!lifePanel.opened){lifePanel.openLesson(activity);}},
    onGameEvent:async(type,api)=>{
     if(type==='recovery-shown'){if(embedded)notifyHost?.('room-recovery-shown',{});return;}
     if(type==='context-lost'){graphics.show('lost');return;}
     if(type==='context-restored'){graphics.restored();return;}
     // Personal profile edits never change or transmit the public alias.
    },
   });
  }
  async function mount(){
   if(disposed||started||!access?.allowed||landscape.blocked)return;
   started=true;
   await launchRoom();
  }
  mountRoom=mount;bootReady=true;if(access.allowed)await mount();
 }catch(error){
  if(disposed)return;
  dispose();const app=document.getElementById('app');app.replaceChildren();const box=document.createElement('section');box.className='room-entry-message';const title=document.createElement('h1');title.textContent='从学习页面打开仓鼠屋';const text=document.createElement('p');text.textContent=error.message||'暂时无法连接小屋，请稍后再试';const hint=document.createElement('p');hint.textContent='小屋需要联网核验孩子身份，已有装修会保留。';box.append(title,text,hint);
  if(error.pairingRequired){
   title.textContent='这台设备需要重新配对';hint.remove();
   box.setAttribute('role','alert');
  }
  if(error.code!==ROOM_ENTRY_REOPEN_REQUIRED){const retry=document.createElement('button');retry.type='button';retry.textContent='重新连接';retry.onclick=()=>location.reload();box.append(retry);}
  if(embedded){const back=document.createElement('button');back.type='button';back.textContent='返回学习';back.onclick=exit;box.append(back);}
  else if(error.pairingRequired){const back=document.createElement('button');back.type='button';back.textContent='重新配对';back.onclick=()=>location.assign('/');box.append(back);}
  else{
   try{
    const info=await fetch('/api/v1/status',{signal:AbortSignal.timeout(3000)}).then(response=>response.json());
    const learning=new URL('/partner',info.learningWeb);
    if(/^https?:$/.test(learning.protocol)&&!learning.username&&!learning.password){
     const code=params.get('design');if(/^(?:\d{4}|s[0-9a-f]{24})$/.test(code||''))learning.searchParams.set('design',code);
     const back=document.createElement('button');back.textContent='返回学习页';back.onclick=()=>location.assign(learning.href);box.append(back);
    }
   }catch{/* The entry instructions remain available. */}
  }
  app.append(box);
 }
}
