import {createVisibleTicker} from './visible-ticker.mjs';
import {createRequestId} from './request-id.mjs';
import {setRoomInteractivity} from './room-interactivity.mjs';
export const ROOM_ENTRY_REOPEN_REQUIRED='ROOM_ENTRY_REOPEN_REQUIRED';
function reopenError(message){return Object.assign(new Error(message),{code:ROOM_ENTRY_REOPEN_REQUIRED});}
function pairingError(){
 return Object.assign(reopenError('请回到学习页，让家长用家庭电脑显示的新配对码重新连接。'),{pairingRequired:true});
}
/** Verified child identity and online statistics. No countdown or time-based lockout. */
export async function connectRoomAccess({apiBase=location.origin,doc=document,fetcher=fetch,isActive=()=>true,onExpired=()=>{}}={}){
 const win=doc.defaultView,base=new URL(apiBase);if(!['http:','https:'].includes(base.protocol)||base.username||base.password)throw new Error('小屋服务地址无效');
 const origin=base.origin,key='room-private-session:'+origin;
 // Only the same-origin, locally paired gateway needs its HTTP-only entry
 // cookie. All normal rooms keep using a room-only bearer without cookies.
 const paired=win.location?.origin===origin && doc.querySelector?.('meta[name="wq-family-paired"]')?.content==='1';
 // Only our same-origin family gateway uses 428 for a missing device pairing.
 // A regular room server can use this status for a different precondition.
 const pairingLost=response=>paired&&response.status===428;
 const hash=new URLSearchParams(win.location.hash.slice(1)),ticket=hash.get('roomTicket');
 const rewardPending=!!ticket&&hash.get('roomPending')==='1';
 const childKey=key+':verified-child';
 const validChild=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,160}$/.test(value);
 let token='',childBinding=null;
 try{token=win.sessionStorage.getItem(key)||'';childBinding=JSON.parse(win.sessionStorage.getItem(childKey)||'null');}catch{}
 // A new child may open in a different frame of this tab while an old
 // request is in flight. Only the active exchange may replace cached identity.
 const attemptKey=key+':opening',attempt=ticket?createRequestId(win.crypto):'';
 let observed=token,marked=false;
 if(attempt)try{win.sessionStorage.setItem(attemptKey,attempt);marked=true;}catch{}
 function superseded(){
  try{return (marked&&win.sessionStorage.getItem(attemptKey)!==attempt) ||
    (win.sessionStorage.getItem(key)||'')!==observed;}catch{return false;}
 }
 function releaseAttempt(){
  if(marked)try{if(win.sessionStorage.getItem(attemptKey)===attempt)win.sessionStorage.removeItem(attemptKey);}catch{}
  marked=false;
 }
 function requireActiveEntry(){
  if(superseded())throw reopenError('已切换小屋，请从当前档案重新进入。');
 }
 function forgetSession(){
  if(!superseded())try{win.sessionStorage.removeItem(key);win.sessionStorage.removeItem(childKey);}catch{}
  token='';childBinding=null;
 }
 function clearTicketFragment(){
  if (new URLSearchParams(win.location.hash.slice(1)).get('roomTicket') !== ticket) return;
  hash.delete('roomPending');hash.delete('roomTicket');hash.delete('roomChild');hash.delete('pending');
  const remaining=hash.toString();
  const suffix=remaining?'#'+remaining:'';
  try{win.history.replaceState(null,'',win.location.pathname+win.location.search+suffix);}
  catch{try{win.location.replace('#'+remaining);}catch{}}
 }
 async function raw(path,options={}){return fetcher(origin+path,{...options,credentials:paired?'same-origin':'omit',cache:'no-store',headers:{...options.headers,...(token&&path!=='/api/v1/room-access/redeem'?{Authorization:'Bearer '+token}:{})},signal:options.signal||AbortSignal.timeout(8000)});}
 let me,accountKey;
 try{
  if(ticket){
   // A one-use ticket is carried only in the URL fragment, never in HTTP URLs/logs.
   const childId=hash.get('roomChild');
   const redeem=data=>raw('/api/v1/room-access/redeem',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
   let verifiedChild=validChild(childId)?childId:null;
   let response=await redeem(verifiedChild?{ticket,childId:verifiedChild}:{ticket});
   requireActiveEntry();
   // Legacy room servers can reject the optional field before reading the ticket.
   // A verified child mismatch uses 403 and must never be retried without the child.
   if(verifiedChild&&response.status===400){verifiedChild=null;response=await redeem({ticket});}
   const value=await response.json().catch(()=>null);
   requireActiveEntry();
   if(!response.ok){
    if(pairingLost(response)){clearTicketFragment();forgetSession();throw pairingError();}
    if([400,401,403,410].includes(response.status)){
     clearTicketFragment();forgetSession();
     throw reopenError(value?.message||'入屋凭据已失效，请从学习页面重新打开');
    }
    throw new Error(value?.message||'暂时无法核验小屋身份，请稍后重新连接');
   }
   if(typeof value?.accessToken!=='string'||!/^[a-f0-9]{64}$/.test(value.accessToken)){
    clearTicketFragment();forgetSession();
    throw reopenError('没有收到有效的小屋凭据，请从学习页面重新打开');
   }
   token=value.accessToken;
   childBinding=verifiedChild&&value.childId===verifiedChild?{childId:verifiedChild,accountKey:value.identity?.accountKey,token}:null;
   try{win.sessionStorage.setItem(key,token);observed=token;if(childBinding)win.sessionStorage.setItem(childKey,JSON.stringify(childBinding));else win.sessionStorage.removeItem(childKey);}catch{}
   clearTicketFragment();
  }
  if(!/^[a-f0-9]{64}$/.test(token||''))throw reopenError('请返回学习页，选择孩子后打开对应的小屋存档');
  const meResponse=await raw('/api/v1/social/me');
  me=await meResponse.json().catch(()=>null);
  requireActiveEntry();
  if(pairingLost(meResponse)){forgetSession();throw pairingError();}
  accountKey=me?.identity?.accountKey;
  if([401,403].includes(meResponse.status)||(meResponse.ok&&(typeof accountKey!=='string'||!accountKey.startsWith('learner-')))){
   forgetSession();
   throw reopenError('小屋身份已失效，请从学习页面重新打开');
  }
  if(!meResponse.ok)throw new Error(me?.message||'小屋服务暂时不可用，请稍后重新连接');
 }finally{releaseAttempt();}
 let disposed=false,expired=null,sequence=0,current=null,pending=null,room=null;
 function expire(reason=reopenError('这台设备已退出或切换登录，请回学习页重新进入。')){
  if(disposed||expired)return;
  expired=reason;
  // A late heartbeat from a retired frame must not clear a newer login.
  try{if(win.sessionStorage.getItem(key)===token)forgetSession();}catch{}
  token='';childBinding=null;
  ticker.dispose();
  win.removeEventListener('pagehide',hide);
  if(attached)onExpired(reason);
 }
 function checkAccess(response){
  if(pairingLost(response))expire(pairingError());
  else if(response.status===401)expire();
  return response;
 }
 const sessionId=createRequestId(win.crypto).replaceAll('-','');
 function pause(){try{const inactive=setRoomInteractivity(doc,room?.api,'availability',!isActive());win.dispatchEvent(new win.CustomEvent('room-access-pause',{detail:{paused:inactive}}));}catch{}}
 async function beat(){
  if(disposed||expired)return current;if(pending)return pending;
  pending=(async()=>{try{
   const response=await raw('/api/v1/room-access/heartbeat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId,sequence:++sequence,active:doc.visibilityState==='visible'&&isActive()})});
   checkAccess(response);
   if(expired||disposed)return null;
   const value=await response.json();
   if(!response.ok||!value.ok)throw new Error('暂时无法同步在线记录');current=value;return value;
  }catch{return null;}finally{pending=null;}})();return pending;
 }
 const visible=()=>{pause();void (async()=>{if(pending)await pending;if(!disposed)await beat();})();};
 const hide=()=>{try{void raw('/api/v1/room-access/heartbeat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId,sequence:++sequence,active:false}),keepalive:true}).then(checkAccess).catch(()=>{});}catch{}};win.addEventListener('pagehide',hide);
 let attached=false;
 const ticker=createVisibleTicker({doc,interval:5000,onTick:()=>void beat(),onHidden:visible,onVisible:visible});await beat();
 if(superseded()&&!expired)expire();
 if(expired)throw expired;
 attached=true;
 const childId=childBinding?.token===token&&childBinding.accountKey===accountKey&&validChild(childBinding.childId)?childBinding.childId:null;
 return {identity:me.identity,childId,rewardPending,get allowed(){return !disposed&&!expired;},get status(){return current;},
  fetcher(input,options={}){
   if(expired||(disposed&&!options.keepalive))return Promise.reject(expired||reopenError('这台设备已退出家庭登录。'));
   const path=new URL(input,origin);
   if(path.origin!==origin||!path.pathname.startsWith('/api/v1/'))throw new Error('小屋凭据不能发送给其他服务');
   // A private action may encounter a revoked login before the next heartbeat.
   // Feature permissions (403) and connection errors are not session expiry.
   return raw(path.pathname+path.search,options).then(checkAccess);
  },
  attach(value){room=value;pause();},check:beat,async refreshActivity(){pause();if(pending)await pending;if(!disposed)return beat();},
  dispose(){if(disposed)return;if(!expired)hide();disposed=true;ticker.dispose();win.removeEventListener('pagehide',hide);setRoomInteractivity(doc,room?.api,'availability',false);},
 };
}
