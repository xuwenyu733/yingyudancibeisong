// The install manifest contains the application and core artwork, not recordings
// for the entire catalogue. A fetched recording is kept whole for later seeking.
const staticRoot='wordquest-static-';
const voices='wordquest-trial-audio-v1';
const manifestKey='/__wordquest-installed__';
const route=(url)=>url.pathname==='/'?'/index.html':url.pathname==='/room/'?'/room/index.html':url.pathname;
async function complete(cache) {
  if(!await cache.match(manifestKey))return false;
  for(const url of essential)if(!await cache.match(url))return false;
  return true;
}
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(cacheName);
  for(let i=0;i<essential.length;i+=20)await cache.addAll(essential.slice(i,i+20));
  await cache.put(manifestKey,new Response('complete'));
  if(!await complete(cache))throw Error('离线资源未准备完成');
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  const cache=await caches.open(cacheName);
  if(!await complete(cache))return;
  // Keep one prior shell for a page resuming after an upgrade.
  const older=(await caches.keys()).filter(k=>k.startsWith(staticRoot)&&k!==cacheName);
  for(const key of older.slice(0,-1))await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('message',event=>{
  if(event.data==='trial-status')event.waitUntil(
    Promise.resolve().then(()=>caches.open(cacheName)).then(complete).catch(()=>false)
      .then(ready=>event.source?.postMessage({kind:'trial-status',ready})));
});
function partial(bytes,header,type){
  const size=bytes.byteLength;
  const match=/^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  const suffix=match&&!match[1];
  const start=!match?size:suffix?Math.max(0,size-Number(match[2])):Number(match[1]);
  const end=!match||suffix||!match[2]?size-1:Math.min(size-1,Number(match[2]));
  if(!match || start>end || start>=size || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
      !Number.isSafeInteger(Number(match[2])))return new Response(null,{status:416,headers:{
    'Accept-Ranges':'bytes','Content-Length':'0','Content-Range':'bytes */'+size
  }});
  return new Response(bytes.slice(start,end+1),{status:206,headers:{
    'Content-Type':type||'audio/mpeg','Content-Length':String(end-start+1),
    'Accept-Ranges':'bytes','Content-Range':'bytes '+start+'-'+end+'/'+size
  }});
}
async function localFile(request,path){
  const audio=/\.mp3$/i.test(path);
  let cache,response;
  try {
    cache=await caches.open(audio?voices:cacheName);
    response=await cache.match(path);
    if(!response&&!audio){
      const old=(await caches.keys()).filter(k=>k.startsWith(staticRoot)&&k!==cacheName).at(-1);
      if(old)response=await (await caches.open(old)).match(path);
    }
  }catch{ /* Private mode or temporary cache failure. Try the online copy. */ }
  if(!response){
    response=await fetch(path,{credentials:'omit'});
    if(cache&&response.status===200&&(!audio||/^audio\//.test(response.headers.get('content-type')||''))){
      try{
        await cache.put(path,response.clone());
        if(audio){
          const keys=await cache.keys();
          for (const key of keys.slice(0,-250))await cache.delete(key);
        }
      }catch{ /* A full device must still be able to play online. */ }
    }
  }
  if(response.status===200&&request.headers.has('range')){
    return partial(await response.arrayBuffer(),request.headers.get('range'),response.headers.get('content-type'));
  }
  return response;
}
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  const head=event.request.method==='HEAD';
  if((!head && event.request.method!=='GET')||url.origin!==location.origin)return;
  const pathname=route(url);
  if(!/^\/(?:assets\/|static\/|room\/|api\/pronunciation\/|index\.html$|app\.webmanifest$|offline-study\.js$|phone-install\.js$)/.test(pathname))return;
  const resource=localFile(event.request,pathname);
  event.respondWith(head?resource.then(response=>new Response(null,{
    status:response.status,headers:response.headers
  })):resource);
});
