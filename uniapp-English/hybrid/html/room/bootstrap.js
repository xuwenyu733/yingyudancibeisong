const params=new URLSearchParams(location.search);
const enabled=params.get('storage')!=='local';
const embedded=params.get('host')==='1';
async function prepareRoomPage(){
  const template=document.getElementById('room-presentation');
  if(template){
    const links=[...template.content.querySelectorAll('link')];
    const loaded=links.map(link=>new Promise(resolve=>{
      link.addEventListener('load',resolve,{once:true});
      link.addEventListener('error',resolve,{once:true});
    }));
    document.head.append(template.content);
    template.remove();
    await Promise.all(loaded);
  }
  void import('./register-worker.js').catch(()=>{});
}
// The local gateway can revoke pairing before it even serves the entry
// modules. Show a usable exit here without relying on another network load.
const pairingRequired=Symbol();
async function readRoomStatus(){
  const paired=document.querySelector('meta[name="wq-family-paired"]')?.content==='1';
  const sessionKey='room-private-session:'+location.origin;
  let previousSession;
  if(paired)try{previousSession=sessionStorage.getItem(sessionKey);}catch{}
  const response=await fetch('/api/v1/status',{cache:'no-store',signal:AbortSignal.timeout(1500)}).catch(()=>null);
  if(!paired||response?.status!==428)return response?.ok?response.json().catch(()=>null):null;
  try{
    if(previousSession===sessionStorage.getItem(sessionKey)&&!sessionStorage.getItem(sessionKey+':opening')){
      sessionStorage.removeItem(sessionKey);
      sessionStorage.removeItem(sessionKey+':verified-child');
    }
  }catch{}
  return pairingRequired;
}
const status=await readRoomStatus();
if(status===pairingRequired){
  const url=new URL(location.href),fragment=new URLSearchParams(url.hash.slice(1));
  for(const key of ['roomTicket','roomChild','roomPending','roomWord','pending'])fragment.delete(key);
  url.hash=fragment.toString();
  try{history.replaceState(null,'',url);}catch{}
  const box=document.createElement('section');box.className='room-entry-message';box.setAttribute('role','alert');
  const title=document.createElement('h1');title.textContent='这台设备需要重新配对';
  const detail=document.createElement('p');detail.textContent='请回到学习页，让家长用家庭电脑显示的新配对码重新连接。';
  const back=document.createElement('button'),hostId=params.get('roomHostId');
  back.type='button';back.textContent=embedded?'返回学习':'重新配对';
  back.onclick=()=>{
    if(embedded&&window.parent!==window&&/^[a-z0-9]{1,20}-[a-z0-9]{1,20}$/.test(hostId||'')){
      window.parent.postMessage({protocolVersion:1,type:'event',event:'room-access-exit',hostId},location.origin);
    }else location.assign('/');
  };
  box.append(title,detail,back);document.getElementById('app').replaceChildren(box);back.focus();
}else if(status?.roomAccess){
  // An older active worker can still serve cached dependencies on the first online visit after an upgrade.
  const build=new URL(import.meta.url).searchParams;
  const release=build.get('v')?.replaceAll('.','');
  const shell=build.get('shell');
  if(release&&shell&&navigator.serviceWorker?.controller&&globalThis.caches){
    try{
      const names=await caches.keys();
      const path=new URL('.',import.meta.url).pathname;
      const scope=path==='/'?'':'@'+path;
      const owned=name=>name.startsWith('pet-room-v')&&(scope?name.endsWith(scope):!name.includes('@'));
      await Promise.all(names.filter(name=>owned(name)&&name!==`pet-room-v${release}-quality-${shell}${scope}`).map(name=>caches.delete(name)));
    }catch{/* The browser may restrict Cache Storage in an embedded frame. */}
  }
  const {startProtectedHouse}=await import('./protected-entry.js?v=2.42.0&bridge=2&gate=1');await startProtectedHouse({embedded,prepareRoomPage});
}else if(embedded||!status){
  const message=document.createElement('p');message.className='room-entry-message';message.textContent='暂时无法核验仓鼠屋身份，请联网后从学习页面重新打开。';message.setAttribute('role','status');document.getElementById('app').append(message);
}else if(enabled&&status?.social!==false){
  await prepareRoomPage();
  await import('./online-entry.js');
}else{
await prepareRoomPage();
const [{startDemo},{openDatabaseStorage}]=await Promise.all([import('./demo-app.js'),import('./database-sync.mjs')]);
let badge;
function showStatus(value){
  if(!badge){
    badge=document.createElement('output');badge.id='database-sync-status';badge.setAttribute('role','status');
    badge.style.cssText='position:fixed;bottom:8px;left:50%;transform:translateX(-50%);z-index:1100;font:12px/1.4 system-ui;background:#fff9e9ed;color:#436753;padding:5px 12px;border-radius:12px;max-width:70%;pointer-events:none';document.body.append(badge);
  }
  badge.textContent=value.message;badge.dataset.state=value.state;
}
// Explicit legacy links retain their original namespace. New sessions use the
// same account/guest gate as the current standalone release.
const legacy=params.get('preview');
const legacyStorageKey=params.get('legacy')==='default'?'hamster-room-layout-v3':legacy==='qa'?'original-pet-room-qa-v3':legacy==='estate'?'original-pet-room-estate-qa-v1':legacy==='single'?'hamster-room-layout-v3':undefined;
startDemo({
  ...(enabled?{openStorage:({storageKey,storage})=>openDatabaseStorage({storageKey,storage,onStatus:showStatus})}:{}),
  legacyLinks:[
    {label:'继续旧版默认小屋',href:'/?legacy=default&storage='+ (enabled?'mysql':'local')},
    {label:'继续旧版体验小屋',href:'/?preview=qa&storage='+ (enabled?'mysql':'local')},
    {label:'继续旧版多房间小屋',href:'/?preview=estate&storage='+ (enabled?'mysql':'local')},
  ],
  ...(legacyStorageKey?{legacyStorageKey}:{}),
});
}
