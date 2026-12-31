import {setRoomInteractivity} from './room-interactivity.mjs';

/** A room session can keep its storage and English task when it has no 3D surface. */
export function createRoomGraphicsRecovery({doc=document,getApi,getTransport,retryRoom,leaveRoom,makeLesson}){
 const win=doc.defaultView,events=new win.AbortController(),listen={signal:events.signal};
 const previousFocus=()=>doc.activeElement;
 const add=(tag,text,parent)=>{const element=doc.createElement(tag);if(text)element.textContent=text;parent.append(element);return element;};
 const button=(text,action,parent)=>{
  const element=add('button',text,parent);element.type='button';element.addEventListener('click',action,listen);return element;
 };
 const overlay=add('section','',doc.body);overlay.className='room-graphics-overlay';overlay.hidden=true;
 overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label','仓鼠屋画面与英语任务');
 const panel=add('div','',overlay);panel.className='room-graphics-panel';
 const title=add('h1','',panel);title.tabIndex=-1;
 const context=add('p','',panel);context.className='room-graphics-context';
 const actions=add('div','',panel);actions.className='room-graphics-actions';
 const start=button('继续英语任务',openLesson,actions);start.className='room-graphics-primary';
 const save=button('同步已保存的布置',()=>void syncRoom(),actions);
 const retry=button('再试一次 3D 画面',tryRoom,actions);
 const closeTask=button('暂停任务',closeLesson,actions);closeTask.hidden=true;
 const back=button('返回学习',askToLeave,actions);
 const exercise=add('div','',panel);exercise.hidden=true;
 const choices=add('div','',panel);choices.className='room-graphics-actions';choices.hidden=true;
 const cancel=button('留在小屋',()=>{confirming=false;render();back.focus();},choices);
 button('仍返回学习',leave,choices);
 const status=add('p','',panel);status.className='room-graphics-status';status.setAttribute('role','status');
 const notice=add('p','',doc.body);notice.className='room-graphics-brief';notice.hidden=true;notice.setAttribute('role','status');

 let reason='',lesson=null,retrying=false,saving=false,confirming=false,disposed=false,focusBefore=null,hideNotice=0;
 const waiting=new Set();
 const otherOpen=()=>!!doc.querySelector('.room-life-shade:not([hidden])');
 const unconfirmed=()=>{const api=getApi();return !!(api?.hasUnsavedDrawing?.()||api?.getFurnitureTrial?.()||api?.getState?.().decoration);};

 function render(){
  if(disposed)return;
  const open=!!reason||!!lesson;
  overlay.hidden=!open;
  overlay.dataset.graphics=reason||'ready';
  actions.hidden=confirming;
  exercise.hidden=!lesson||confirming;
  choices.hidden=!confirming;
  start.hidden=save.hidden=!!lesson;
  closeTask.hidden=!lesson;
  closeTask.textContent=reason?'暂停任务':'回到 3D 小屋';
  save.disabled=saving||!getTransport();
  retry.disabled=retrying;
  retry.hidden=!!lesson||!reason;
  title.textContent=confirming?'要返回学习吗？':reason==='unavailable'?'这台设备暂时打不开 3D 小屋':
   reason==='lost'?'小屋画面暂时中断':'3D 小屋画面已恢复';
  context.textContent=confirming?'还有正在布置或试摆的内容。返回后，这些尚未确认的改动可能丢失。':
   reason==='unavailable'?'可以用按钮继续同一个英语任务。已有的家具和相册仍会保留。':
   reason==='lost'?(unconfirmed()?'先等画面恢复，再确认手头的布置。你也可以先继续英语任务。':
    '画面恢复后会继续显示。也可以先做英语任务，已保存的布置会保留。'):'可以做完当前任务，再回到小屋。';
  const inactive=setRoomInteractivity(doc,getApi(),'graphics',open);
  win.dispatchEvent(new win.CustomEvent('room-access-pause',{detail:{paused:open||inactive}}));
 }

 function openLesson(){
  if(lesson||disposed)return;
  win.clearTimeout(hideNotice);notice.hidden=true;
  status.textContent='';
  lesson=makeLesson(exercise,closeLesson);
  render();
  exercise.querySelector('h3')?.focus({preventScroll:true});
 }

 function closeLesson(){
  if(lesson?.canLeave?.()===false)return;
  lesson?.dispose();lesson=null;render();
  if(reason)start.focus({preventScroll:true});
  else restoreFocus();
 }

 function restoreFocus(){
  if(otherOpen())return;
  if(focusBefore?.isConnected&&focusBefore!==doc.body)focusBefore.focus({preventScroll:true});
  else doc.querySelector('[data-room-control="room"]')?.focus({preventScroll:true});
 }

 async function syncRoom(quiet=false){
  const transport=getTransport();
  if(saving||!transport)return false;
  saving=true;
  if(!quiet)status.textContent='正在同步已保存的布置…';
  render();
  try{
   const result=await transport.flush({keepalive:quiet});
   if(disposed)return false;
   if(result?.ok&&transport.state!=='offline'){
    if(!quiet)status.textContent=unconfirmed()?'已确认的布置已同步。手上未确认的改动还需要等画面恢复。':'已保存的布置同步好了。';
    return true;
   }
   if(!quiet)status.textContent=transport.state==='conflict'?'发现另一处更新。这台设备上的存档保留，重新进入后可核对。':'暂时无法同步。已写入这台设备的布置会留在这里。';
  }catch{if(!disposed&&!quiet)status.textContent='暂时无法同步，可以稍后再试。';}
  finally{saving=false;render();}
  return false;
 }

 async function tryRoom(){
  if(retrying||disposed)return;
  if(unconfirmed()){
   status.textContent='还有布置或试摆没确认。请等画面恢复后再接着做。';
   return;
  }
  retrying=true;status.textContent='正在试着打开 3D 画面…';render();
  try{await syncRoom(true);if(!disposed&&reason)await retryRoom();}
  catch{if(!disposed)status.textContent='这次还没能打开画面。可以留在轻量任务，或稍后再试。';}
  finally{if(!disposed){retrying=false;render();}}
 }

 function askToLeave(){
  if(lesson?.canLeave?.()===false)return;
  if(unconfirmed()){
   confirming=true;render();cancel.focus();
  }else leave();
 }

 function leave(){void syncRoom(true);leaveRoom();}

 function show(next){
  if(disposed)return;
  const fresh=!reason;
  if(fresh)focusBefore=previousFocus();
  reason=next;
  retrying=false;
  status.textContent=next==='unavailable'?'英语任务不需要 3D，也能继续完成。':'';
  render();
  if(otherOpen()){
   notice.textContent='小屋的 3D 画面中断了，可以继续编辑当前内容；拍照请等画面恢复。';
   notice.hidden=false;
  }else if(fresh&&!lesson)start.focus({preventScroll:true});
 }

 function restored(){
  if(disposed)return;
  const wasOpen=!!reason;
  reason='';retrying=false;confirming=false;
  status.textContent='';
  for(const resolve of waiting)resolve(true);
  waiting.clear();
  render();
  if(wasOpen&&!lesson){
   restoreFocus();
   notice.textContent='3D 小屋画面已恢复。';notice.hidden=false;
   win.clearTimeout(hideNotice);hideNotice=win.setTimeout(()=>{notice.hidden=true;},4500);
  }
 }

 overlay.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&confirming){event.preventDefault();cancel.click();return;}
  if(event.key!=='Tab')return;
  const items=[...panel.querySelectorAll('button:not(:disabled)')].filter(item=>item.getClientRects().length);
  if(!items.length)return;
  if(event.shiftKey&&doc.activeElement===items[0]){event.preventDefault();items.at(-1).focus();}
  if(!event.shiftKey&&doc.activeElement===items.at(-1)){event.preventDefault();items[0].focus();}
 },listen);

 return {
  show,restored,refresh:render,get lessonOpen(){return !!lesson;},get recovering(){return !!reason;},
  waitForRestore(){return disposed?Promise.resolve(false):reason?new Promise(resolve=>waiting.add(resolve)):Promise.resolve(true);},
  dispose(){
   if(disposed)return;
   disposed=true;events.abort();win.clearTimeout(hideNotice);lesson?.dispose();
   for(const resolve of waiting)resolve(false);
   waiting.clear();overlay.remove();notice.remove();
   setRoomInteractivity(doc,getApi(),'graphics',false);
  },
 };
}
