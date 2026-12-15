import {installDragScroll} from './drag-scroll.mjs';
import {mountPetHouse} from './pet-house.js';
import {mountPetEstate} from './estate-house.js';
import {grantDemoTestPoints} from './demo-points.mjs';
import {resolveDirectHome} from './direct-home.mjs';
import {loginAccount,readSession,readAccounts} from './account-session.mjs';
import {exportAccountTransfer} from './account-migration.mjs';
import {showDatabaseConflict} from './database-recovery-ui.js';

/** Shared standalone entry: an optional transport wraps each account separately. */
export function startDemo({openStorage,legacyStorageKey,legacyLinks=[],onlineAccount,directHomeKey,roomCanvas,extraApi={},designService,economyService,demo=true,initialPoints=1000,pointsLabel='体验积分',onReady,onGameEvent,onGraphicsUnavailable}={}){
  const params=new URLSearchParams(location.search),app=document.getElementById('app');
  const storage=(()=>{try{return globalThis.localStorage;}catch{return null;}})();
  let room=null,transport=null,alias=null,generation=0,lastKey=null,initialCanvas=roomCanvas;
  function disposeRoom(){
    room?.dispose();room=null;
    if(alias&&window.HamsterRoom===alias)delete window.HamsterRoom;
    alias=null;
  }
  async function mount(storageKey,retryEntry=true){
    lastKey=storageKey;
    const serial=++generation;
    disposeRoom();const previous=transport;transport=null;
    if(previous){try{await previous.flush();}finally{previous.dispose();}}
    if(serial!==generation)return;
    app.replaceChildren();
    const loading=document.createElement('p');loading.textContent='正在打开小屋…';app.append(loading);
    let next=null;
    try{
      next=await openStorage?.({storageKey,storage});
      if(serial!==generation){next?.dispose();return;}
      transport=next;
      const adapter=next?.adapter||storage;
      if(demo)grantDemoTestPoints({storageKey,storageAdapter:adapter});
      app.replaceChildren();
      const exportTransfer=()=>{
        if(serial!==generation||!room)return null;
        const session=readSession(storage);
        if(session.kind!=='account'||session.id!==storageKey)return null;
        const name=readAccounts(storage).list.find(a=>a.id===session.id)?.name||'小屋主人';
        return exportAccountTransfer({storageAdapter:adapter,storageKey,id:session.id,name});
      };
      const utilities={...extraApi,getAccountId:()=>storageKey,exportTransfer};
      const canvas=initialCanvas;initialCanvas=undefined;
      room=(params.get('preview')!=='single'?mountPetEstate:mountPetHouse)({
        container:app,storageKey,storageAdapter:adapter,designService,economyService,
        roomCanvas:canvas,
        quality:['low','balanced','high'].includes(params.get('quality'))?params.get('quality'):'auto',
        initialPoints,pointsLabel,demo,styles:false,
        bridge:{legacyName:'PetRoom',roomId:'pet-room-demo'},
        extendApi:core=>({...core,...utilities}),
        onEvent:type=>{if(serial===generation)void onGameEvent?.(type,room?.api);},
      });
      if(!Object.hasOwn(window,'HamsterRoom')){alias=room.api;window.HamsterRoom=alias;}
      Object.assign(room.api,utilities);
      const active=room;
      await active.ready;
      if(serial===generation)await onReady?.(active);
      if(serial===generation)await next?.flush();
    }catch(error){
      if(serial!==generation)return;
      disposeRoom();app.replaceChildren();
      if(error.code==='WEBGL_UNAVAILABLE'&&onGraphicsUnavailable){
        onGraphicsUnavailable();
        return;
      }
      next?.dispose();transport=null;
      // A visit can race another window between the initial load and the first server command.
      // Reopen through normal reconciliation once; pending local edits retain their recovery path.
      if(error.code==='ENTRY_VISIT_STALE'&&retryEntry)return mount(storageKey,false);
      if(error.code==='SYNC_CONFLICT'&&error.recovery){
        showDatabaseConflict({app,error,onRecovered:()=>mount(storageKey)});
        void onGameEvent?.('recovery-shown');
        return;
      }
      const box=document.createElement('section');box.className='room-entry-message';box.setAttribute('role','alert');
      const title=document.createElement('h1');title.textContent='小屋暂时没能打开';
      const message=document.createElement('p');message.textContent=error.message||'请检查连接后，再打开一次小屋。';
      const retry=document.createElement('button');retry.type='button';retry.textContent='重新打开';retry.onclick=()=>void mount(storageKey);
      box.append(title,message,retry);app.append(box);retry.focus({preventScroll:true});
    }
  }
  const stopPanelDrag=installDragScroll(document,{panelsOnly:true});
  let stopped=false;
  function stopDemo(event){
    if(event?.persisted||stopped)return;
    stopped=true;
    window.removeEventListener('pagehide',stopDemo);
    stopPanelDrag();
    ++generation;disposeRoom();const previous=transport;transport=null;
    if(previous)void previous.flush({keepalive:true}).finally(()=>previous.dispose());
  }
  window.addEventListener('pagehide',stopDemo);
  if(onlineAccount){loginAccount(storage,onlineAccount);void mount(onlineAccount);}
  else if(directHomeKey)void mount(directHomeKey);
  else if(legacyStorageKey)void mount(legacyStorageKey);
  else void mount(resolveDirectHome(storage));
  return {retry:()=>!stopped&&lastKey?mount(lastKey):undefined,dispose:stopDemo};
}
