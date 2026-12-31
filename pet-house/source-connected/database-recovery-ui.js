import {listDatabaseRecoveries,removeDatabaseRecovery,saveDatabaseRecovery,verifyDatabaseRecovery} from './database-recovery.mjs';
import {WISH_KEY_SUFFIX} from './shop-tools.mjs';
import {recoveryFloors,compareFloor,renderFloorPlan,readRecoveryPlans} from './recovery-preview.mjs';
function node(doc,tag,text,parent){const n=doc.createElement(tag);if(text)n.textContent=text;if(tag==='button')n.type='button';parent?.append(n);return n;}
function download(doc,backup){const win=doc.defaultView,url=win.URL.createObjectURL(new win.Blob([JSON.stringify(backup,null,2)],{type:'application/json'})),a=node(doc,'a');a.href=url;a.download='仓鼠屋存档备份-'+new Date(backup.createdAt).toISOString().replace(/[:.]/g,'-')+'.json';a.click();win.setTimeout(()=>win.URL.revokeObjectURL(url),1000);}
export function showDatabaseConflict({app,error,onRecovered}){
 const doc=app.ownerDocument,box=node(doc,'section',null,app);box.className='room-entry-message room-sync-recovery';box.setAttribute('role','region');box.setAttribute('aria-label','存档恢复');
 // This page already offers both recovery actions. The floating room retry
 // covers its title on a phone and would just take the child back here.
 doc.getElementById?.('database-sync-status')?.remove();
 node(doc,'h1','发现两份不同的存档',box);
 node(doc,'p','这台设备和服务器上的小屋不一样。两边的装修都还在。',box);
 node(doc,'p','备份可能含昵称和头像，请交给家长保管。备份后会打开服务器上的小屋。要找回这台设备的布置，可以在「更多」里打开「存档备份」。',box);
 const status=node(doc,'output','',box);status.setAttribute('role','status');const enter=node(doc,'button','备份两份存档并进入小屋',box),exportButton=node(doc,'button','仅下载备份，暂不切换',box);
 let busy=false;async function run(action){if(busy)return;busy=true;enter.disabled=exportButton.disabled=true;status.textContent='正在检查并保留存档…';try{await action();}catch(cause){status.textContent=cause.message||'暂时无法恢复，原存档仍保留，请重试。';}finally{busy=false;enter.disabled=exportButton.disabled=false;}}
 enter.addEventListener('click',()=>void run(async()=>{await error.recovery.backupAndLoadRemote();await onRecovered();}));
 exportButton.addEventListener('click',()=>void run(async()=>{download(doc,error.recovery.exportBackup());status.textContent='已请求下载两份副本，请确认文件已保存。当前小屋没有切换。';}));
 box.tabIndex=-1;
 box.focus?.({preventScroll:true});
 return box;
}
export function showDatabaseBackups({storageKey,storage=globalThis.localStorage,doc=globalThis.document,getApi=()=>null,flush=async()=>({ok:true}),beforeRestore=flush}){
 if(doc.querySelector('.room-sync-backups'))return;
 const win=doc.defaultView,previous=doc.activeElement,events=new win.AbortController(),{signal}=events;
 const shade=node(doc,'div',null,doc.body);shade.className='room-sync-backups';
 const panel=node(doc,'section',null,shade);panel.className='room-entry-message';
 panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label','存档备份');
 const head=node(doc,'header',null,panel);node(doc,'h1','存档备份',head);
 const close=node(doc,'button','关闭备份',head);
 const list=node(doc,'div',null,panel);list.className='room-sync-backup-list';
 const result=node(doc,'output','',panel);result.setAttribute('role','status');
 let busy=false,listEvents;
 const finish=()=>{
   if(busy)return;
   events.abort();listEvents?.abort();shade.remove();
   const target=previous?.getClientRects?.().length?previous:doc.querySelector('[data-room-action="more"]');
   target?.focus?.({preventScroll:true});
 };
 close.addEventListener('click',finish,{signal});
 function message(error){
   result.textContent=error?.name==='Error'&&typeof error?.message==='string'&&/[\u4e00-\u9fa5]/.test(error.message)
     ?error.message:'这次操作没有完成，请检查设备空间和网络后再试。';
 }
 function preview(backup,parent,safety,signal,plans=null){
   const grid=node(doc,'div',null,parent);grid.className='recovery-versions';
   if(safety)grid.classList.add('one-version');
   for(const side of safety?['local']:['local','remote']){
     const column=node(doc,'section',null,grid);
     node(doc,'h3',side==='local'?'本机装修':'服务器装修',column);
     let floors;
     try{
       floors=plans?plans[side]:recoveryFloors(backup,side);
       if(!floors.length)throw new Error();
     }
     catch{node(doc,'p','这份副本没有可预览的楼层，仍可下载原始备份。',column);continue;}
     for(const floor of floors){
       const card=node(doc,'article',null,column);
       const label=floor.id.replace('room-','第 ')+' 层 · '+floor.name;
       node(doc,'strong',label,card);
       node(doc,'small','保存于 '+new Date(floor.updatedAt).toLocaleString('zh-CN'),card);
       card.append(renderFloorPlan(doc,floor.archive.snapshot));
       const current=getApi()?.exportRoomWorld?.(floor.id);
       const available=Boolean(current?.ok&&current.archive?.snapshot);
       if(available){
         const diff=compareFloor(floor.archive.snapshot,current.archive.snapshot);
         const manual=floor.archive.snapshot?.scene?.layout&&current.archive.snapshot?.scene?.layout;
         node(doc,'p',manual?'与当前摆放相比，增加 '+diff.added+' 件，收起 '+diff.removed+' 件，移动或转向 '+diff.moved+' 件。':'含初始布局，实际以恢复后的摆放为准。',card);
       }else node(doc,'p','当前小屋没有可替换的这一层，仍可预览。',card);
       const restore=node(doc,'button','恢复这一层…',card);restore.disabled=!available;
       const confirmation=node(doc,'div',null,card);confirmation.hidden=true;
       node(doc,'p','只替换「'+label+'」的装修。当前积分、宠物和其他楼层的家具不变。恢复前会另外备份。',confirmation);
       const yes=node(doc,'button','确认恢复这一层',confirmation),no=node(doc,'button','取消恢复',confirmation);
       restore.addEventListener('click',()=>{
         if(busy||!available)return;
         confirmation.hidden=false;no.focus();
       },{signal});
       no.addEventListener('click',()=>{if(!busy){confirmation.hidden=true;restore.focus();}},{signal});
       yes.addEventListener('click',async()=>{
         if(busy||!available||confirmation.hidden)return;
         busy=true;close.disabled=true;
         const enabled=[...list.querySelectorAll('button:enabled')];
         for(const button of enabled)button.disabled=true;
         panel.setAttribute('aria-busy','true');
         result.textContent='正在检查并保留当前装修…';
         let applied=false;
         try{
           const synced=await beforeRestore();
           if(!synced?.ok)throw new Error(synced?.message||'请先连接网络或处理存档冲突。');
           if(backup)verifyDatabaseRecovery({storageKey,storage,backup});
           const api=getApi(),now=api?.exportRoomWorld?.(floor.id);
           if(!now?.ok||JSON.stringify(now.archive?.snapshot)!==JSON.stringify(current.archive.snapshot)){
             throw new Error('这一层刚刚有变化，请重新打开备份比较。');
           }
           const entries=Object.create(null);
           for(let i=0;i<storage.length;i++){
             const key=storage.key(i);
             if(key!==storageKey&&!key?.startsWith(storageKey+'-')||key===storageKey+'-mysql-sync-v1'||key===storageKey+WISH_KEY_SUFFIX)continue;
             const value=storage.getItem(key);if(value!==null)entries[key]=value;
           }
           // The preflight verified these two copies are identical. Store the data once.
           saveDatabaseRecovery({storageKey,storage,local:entries,remote:{revision:synced.revision??0,entries:null},metadata:{reason:'before-floor-restore'}});
           const restored=await api.importRoomWorld?.(floor.id,floor.archive);
           if(!restored?.ok)throw new Error(restored?.message||'请先完成装修，再恢复楼层。');
           applied=true;
           const saved=await flush();
           result.textContent=saved?.ok?'这一层已恢复并同步。原布置已留在本机备份中。':
             saved?.code==='SYNC_CONFLICT'?'已在本机恢复，服务器也有更新。请重新进入核对。':'已在本机恢复，仍需联网同步。';
         }catch(error){
           if(applied)result.textContent='已在本机恢复，仍需核对同步结果。';
           else message(error);
         }finally{
           busy=false;close.disabled=false;panel.removeAttribute('aria-busy');
           if(applied){render();close.focus({preventScroll:true});}
           else{for(const button of enabled)button.disabled=false;yes.focus();}
         }
       },{signal});
     }
   }
 }
 function render(){
   listEvents?.abort();listEvents=new win.AbortController();
   const {signal}=listEvents;
   list.replaceChildren();
   node(doc,'p','这些副本只在本机保留。下载可能包含昵称、头像和房间资料，请交给家长保管。',list);
   const openFile=node(doc,'button','从下载文件预览装修',list);
   const picker=node(doc,'input',null,list);
   picker.type='file';picker.hidden=true;picker.accept='.json,application/json,text/plain,application/octet-stream';
   picker.setAttribute('aria-label','选择冲突备份文件');
   const slot=node(doc,'div',null,list);
   let fileEvents;
   signal.addEventListener('abort',()=>fileEvents?.abort(),{once:true});
   openFile.addEventListener('click',()=>{
     if(busy)return;
     try{picker.click();}catch{result.textContent='文件选择器暂时不可用，请换浏览器再试。';}
   },{signal});
   picker.addEventListener('change',async()=>{
     const file=picker.files?.[0];picker.value='';
     if(!file||busy)return;
     fileEvents?.abort();slot.replaceChildren();
     if(!Number.isSafeInteger(file.size)||file.size<1||file.size>40*1024*1024||file.name&&!/\.json$/i.test(file.name)){
       result.textContent='请选择小屋下载的 JSON 备份，最大 40 MB。';return;
     }
     fileEvents=new win.AbortController();
     const reading=fileEvents.signal;
     result.textContent='正在本机检查文件…';
     try{
       const text=await file.text();
       if(reading.aborted||signal.aborted||busy)return;
       const {plans,safety}=readRecoveryPlans(text,storageKey);
       const view=node(doc,'section',null,slot);view.setAttribute('aria-label','文件中的布置');view.tabIndex=-1;
       node(doc,'p','只在本机预览装修。选中具体楼层并确认后才会替换原布置，文件里的积分和头像不会导入。',view);
       const hide=node(doc,'button','关闭文件预览',view);
       hide.addEventListener('click',()=>{
         if(!busy){fileEvents.abort();slot.replaceChildren();openFile.focus();result.textContent='已关闭预览。';}
       },{signal:reading});
       preview(null,view,safety,reading,plans);
       result.textContent='已打开文件中的布置，当前小屋没有改变。';
       view.focus({preventScroll:true});view.scrollIntoView({block:'start'});
     }catch(error){if(!reading.aborted&&!signal.aborted)message(error);}
   },{signal});
   let backups;
   try{backups=listDatabaseRecoveries({storageKey,storage});}
   catch{node(doc,'p','本机备份暂时无法读取，请检查浏览器存储。',list);return;}
   if(!backups.length)node(doc,'p','本机暂无可用的备份。',list);
   for(const backup of backups){
     const item=node(doc,'article',null,list);
     const safety=backup.local?.metadata?.reason==='before-floor-restore';
     const at=new Date(backup.createdAt).toLocaleString('zh-CN');
     node(doc,'strong',at,item);
     node(doc,'p',safety?'恢复楼层前的原布置':'本机副本和服务器副本 · 版本 '+(backup.remote?.revision??'未知'),item);
     const options={storageKey,storage,backup};
     const button=node(doc,'button','下载这份备份',item);
     button.addEventListener('click',()=>{
       if(busy)return;
       try{verifyDatabaseRecovery(options);download(doc,backup);result.textContent='已请求下载，请检查浏览器的下载记录。';}catch(error){message(error);}
     },{signal});
     const del=node(doc,'button','删除这份备份',item),ask=node(doc,'div',null,item);
     ask.hidden=true;
     node(doc,'p','只从本机移除 '+at+' 这份备份。删除后无法找回，不改变当前小屋。',ask);
     const remove=node(doc,'button','确认删除备份',ask),keep=node(doc,'button','保留备份',ask);
     del.addEventListener('click',()=>{if(!busy){ask.hidden=false;keep.focus();}},{signal});
     keep.addEventListener('click',()=>{if(!busy){ask.hidden=true;del.focus();}},{signal});
     remove.addEventListener('click',()=>{
       if(busy||ask.hidden)return;
       try{
         removeDatabaseRecovery(options);
         render();result.textContent='已删除选中的本机备份。当前小屋未改动。';
         close.focus({preventScroll:true});
       }catch(error){message(error);}
     },{signal});
     const details=node(doc,'details',null,item);node(doc,'summary','预览并恢复一层装修',details);
     let rendered=false;
     details.addEventListener('toggle',()=>{
       if(details.open&&!rendered&&!busy){rendered=true;preview(backup,details,safety,signal);}
     },{signal});
   }
 }
 render();
 win.addEventListener('storage',event=>{
   if(event.storageArea&&event.storageArea!==storage)return;
   if(event.key===null||event.key?.startsWith('pet-room-recovery-v1:'+encodeURIComponent(storageKey)+':')){
     if(!busy){render();close.focus({preventScroll:true});result.textContent='本机备份列表已更新。';}
   }
 },{signal});
 shade.addEventListener('keydown',event=>{
   if(event.key==='Escape'){event.preventDefault();finish();return;}
   if(event.key!=='Tab')return;
   const items=[...panel.querySelectorAll('button,summary')].filter(n=>!n.disabled&&n.getClientRects().length),first=items[0],last=items.at(-1);
   if(!first){event.preventDefault();return;}
   if(event.shiftKey&&doc.activeElement===first){event.preventDefault();last.focus();}
   else if(!event.shiftKey&&doc.activeElement===last){event.preventDefault();first.focus();}
 },{signal});
 close.focus({preventScroll:true});
}
