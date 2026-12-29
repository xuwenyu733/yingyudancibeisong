import {createRequestId} from './request-id.mjs';
import {setRoomInteractivity} from './room-interactivity.mjs';

// The companion store reads the current storage projection on each getState.
// An ordinary visit only updates this calendar. Any other change (even a
// welcome gift or another floor) still goes through the full reload path.
export function onlyVisitDatesChanged(changes){
 if(!Array.isArray(changes)||changes.length!==1||changes[0]?.suffix!=='-estate-v1')return false;
 try{
  const previous=JSON.parse(changes[0].before),next=JSON.parse(changes[0].after);
  if(previous.version!==1||next.version!==1||!previous.companion||!next.companion)return false;
  if(!Number.isFinite(Date.parse(next.companion.lastVisit))||!Number.isFinite(Date.parse(next.companion.firstVisit))||
     !Array.isArray(next.companion.visitDates)||!next.companion.visitDates.every(day=>typeof day==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(day)))return false;
  for(const key of ['firstVisit','lastVisit','visitDates']){
   delete previous.companion[key];delete next.companion[key];
  }
  return JSON.stringify(previous)===JSON.stringify(next);
 }catch{return false;}
}

/** Online transactions are commands: only the server may change assets. */
export function createEconomyClient({fetcher,getRoom,getTransport,doc=globalThis.document,clock=Date.now}={}){
 let busy=false,pending=null;
 const completed=new Map();
 // A lost reply is neither a rejection nor a clean base for an automatic
 // snapshot. Let the same request confirm its server revision first.
 const deferred=new Set();
 function deferUntilSettled(callback){
  if(!busy&&!pending)return;
  deferred.add(callback);
  return ()=>deferred.delete(callback);
 }
 const fail=(code,message)=>({ok:false,code,message});
 async function execute(action,{placement=null,requestId=null,requestScope=null}={}){
  const callerKey=typeof requestId==='string'&&requestId.length<=128?requestId:null;
  const scope=requestScope||JSON.stringify(action),prior=callerKey&&completed.get(callerKey);
  if(prior)return prior.scope===scope?{...prior.result,unchanged:true,replayed:true,state:getRoom()?.api.getShop?.()}:fail('REQUEST_ID_REUSED','这个操作编号已用于其他内容');
  if(busy)return fail('ECONOMY_BUSY','上一项兑换正在保存，请稍等');
  const room=getRoom(),transport=getTransport();
  if(!room?.api?.getState().ready||!transport)return fail('NOT_READY','房间还没准备好，请稍后再试');
  if(room.api.hasUnsavedDrawing?.())return fail('UNSAVED_DRAWING','先保存手绘，再进行兑换');
  busy=true;
  let restorePanels=false;
  const wasShop=!!doc?.querySelector('.room-shop[data-open="true"]'),wasProfile=!!doc?.querySelector('.room-profile:not([hidden])');
  const shopTab=doc?.querySelector('.room-shop__tab[aria-selected="true"]')?.dataset.shopTab;
  setRoomInteractivity(doc,room.api,'economy',true);
  try{
   const saved=await transport.flush();if(!saved.ok)return saved;
   const fingerprint=scope,now=clock();
   if(pending&&pending.fingerprint!==fingerprint)return fail('ECONOMY_UNCONFIRMED','上一项操作还没有确认，请先重试同一项，或重新进入小屋核对结果');
   if(!pending)pending={fingerprint,issuedAt:now,requestId:now.toString(36)+'_'+createRequestId()};
   const baseRevision=transport.revision;
   const response=await fetcher('/api/v1/economy/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId:pending.requestId,issuedAt:pending.issuedAt,baseRevision,roomId:room.api.getEstate().estate.activeRoomId,action})});
   const result=await response.json();
   if(!response.ok||!result.ok){if(response.status<500&&response.status!==429)pending=null;return fail(result.code||'ECONOMY_REJECTED',result.message||'这次操作没有完成');}
   const isVisit=action.type==='visit';
   const accepted=transport.acceptRemote(result.home,baseRevision,{trackChanges:isVisit});
   pending=null;
   const reuse=isVisit&&!wasShop&&!wasProfile&&getRoom()?.api===room.api&&room.api.getState().ready&&
    onlyVisitDatesChanged(accepted?.changes);
   if(!reuse){
    const refreshed=await room.api.reloadFromStorage();if(!refreshed.ok)return fail('ECONOMY_RELOAD','兑换已在服务器保存，请重新进入查看');
   }
   // Ownership is already committed. Place through the fresh scene controller,
   // which validates collisions and persists the layout without spending again.
   if(action.type==='purchase'&&room.api.getShop?.().stored?.includes(action.sku)){
    try {
    const placed=await room.api.purchaseFurniture(action.sku,undefined,placement);
    if(!placed.ok)result.message='兑换成功，家具已放入仓库。'+(placed.message||'整理出空位后就能摆放');
    else {const layoutSaved=await transport.flush();if(!layoutSaved.ok)result.message='兑换成功，摆放尚未同步；请保留此页面并重试保存';}
    }catch{result.message='兑换已成功，摆放结果未确认。请核对房间和仓库，别重复购买。';result.placementPending=true;}
   }
   // reloadFromStorage mounted fresh controls. Restore them after releasing the
   // transaction so the new shop does not snapshot a stale busy flag.
   restorePanels=wasShop||wasProfile;
   const status=doc?.getElementById('database-sync-status');if(status)status.textContent=result.message||'操作已保存';
   const answer={...result,state:room.api.getShop?.(),balance:room.api.getShop?.().balance};
   if(callerKey){completed.set(callerKey,{scope,result:{...answer,home:undefined}});if(completed.size>100)completed.delete(completed.keys().next().value);}
   return answer;
  }catch(error){return {...fail(error.code||'ECONOMY_NETWORK',(/[^\x00-\x7F]/u.test(error.message||'')?error.message:'')||'尚未确认服务器结果，请重试同一项；不会重复扣分'),...(error.code==='SYNC_CONFLICT'&&error.recovery?{recovery:error.recovery}:{})};}
  finally{
   busy=false;
   if(!pending&&deferred.size){
    const ready=[...deferred];deferred.clear();
    for(const resume of ready)try{resume();}catch{/* A timer must not reverse a confirmed purchase. */}
   }
   const current=getRoom()?.api;
   setRoomInteractivity(doc,current||room.api,'economy',false);
   if(restorePanels&&current===room.api){
    if(wasShop&&!doc?.querySelector('.room-shop[data-open="true"]')){
     doc?.querySelector('.room-shop__trigger')?.click();
     if(shopTab)doc?.querySelector(`[data-shop-tab="${shopTab}"]`)?.click();
    }
    if(wasProfile&&!doc?.querySelector('.room-profile:not([hidden])'))doc?.querySelector('.room-profile-level')?.click();
   }
  }
 }
 return {execute,deferUntilSettled,get busy(){return busy;}};
}
