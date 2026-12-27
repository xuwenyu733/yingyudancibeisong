import {watchVisitChanges} from './visit-notices.mjs';
export function createSocialClient({fetcher=globalThis.fetch,apiBase=globalThis.location?.origin}={}){
 let identity=null;
 async function request(path,{method='GET',data,signal,keepalive=false}={}){
  let response;try{response=await fetcher('/api/v1/social/'+path,{method,credentials:'same-origin',cache:'no-store',keepalive,signal:signal||AbortSignal.timeout(10000),headers:{Accept:'application/json',...(data!==undefined?{'Content-Type':'application/json'}:{})},...(data!==undefined?{body:JSON.stringify(data)}:{})});}catch{throw new Error('朋友连接暂时不可用，请稍后重试');}
  let value;try{value=await response.json();}catch{throw new Error('服务器暂时没有响应，请稍后再试');}
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('服务器返回的内容无法读取，请稍后重试');
  if(!response.ok||value.ok===false){const error=new Error(value.message||'操作没有完成');error.status=response.status;error.code=value.code;throw error;}
  if(value.identity)identity=value.identity;return value;
 }
 const post=(path,data)=>request(path,{method:'POST',data});
 const listeners=new Set();let stop;
 function subscribe(doc,callback){
  listeners.add(callback);
  stop??=watchVisitChanges({doc,base:apiBase,issue:()=>post('updates-ticket',{}),onUpdate(){for(const cb of listeners)cb();}});
  return ()=>{listeners.delete(callback);if(!listeners.size){stop?.();stop=null;}};
 }
 return {request,post,subscribe,get identity(){return identity;},enter:options=>request('enter',{...options,method:'POST',data:{}}),overview:()=>request('overview'),search:id=>request('search?'+new URLSearchParams({id})),messages:(peerId,after,before)=>request('messages?'+new URLSearchParams({peerId,...(after?{after}:{}),...(before?{before}:{})})),markRead:(peerId,ids)=>post('messages-read',{peerId,ids}),send:(peerId,text,clientId)=>post('messages',{peerId,text,clientId}),visit:(id,options)=>request('visit?'+new URLSearchParams({id}),options)};
}
