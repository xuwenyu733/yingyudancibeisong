import {startProtectedHouse} from './protected-entry.js';
import {notifyHost} from './host-credits.mjs';

let roomExitDispatched = false;
let roomExitQueued = false;
let exitTimer=0;
function retryExit(hint) {
  clearTimeout(exitTimer);
  roomExitQueued=false;
  roomExitDispatched=false;
  const button=document.getElementById('wq-host-exit');
  if(button) {button.disabled=false;button.textContent='重试返回';}
  let note=document.getElementById('wq-host-status');
  if(!note){
    note=document.createElement('div');
    note.id='wq-host-status';note.setAttribute('role','status');
    document.body.appendChild(note);
  }
  note.textContent=hint;
}
function notifyAppHost(event, detail) {
  if (event !== 'room-access-exit' || !window.plus) {
    notifyHost(event, detail);
    return;
  }
  if (roomExitDispatched||roomExitQueued) return;
  const button=document.getElementById('wq-host-exit');
  if(button){button.disabled=true;button.textContent='返回中…';}
  document.getElementById('wq-host-status')?.remove();
  const failure=()=>retryExit('返回未完成，请重试或使用设备返回键。');
  roomExitDispatched=true;
  exitTimer=window.setTimeout(failure,6000);
  try {
    if(typeof window.uni?.navigateBack==='function') {
      const result=window.uni.navigateBack({delta:1,fail:failure});
      result?.catch?.(failure);
      return;
    }
  } catch { /* Synchronous failure permits one host-level fallback. */ }
  if (!window.UniAppJSBridge) {
    roomExitQueued=true;
    const ready=()=>{
      if(!roomExitQueued)return;
      clearTimeout(exitTimer);roomExitQueued=roomExitDispatched=false;
      notifyAppHost(event,detail);
    };
    document.addEventListener('UniAppJSBridgeReady',ready,{once:true});
    clearTimeout(exitTimer);
    exitTimer=window.setTimeout(()=>{document.removeEventListener('UniAppJSBridgeReady',ready);failure()},4500);
    return;
  }
  if(typeof window.uni?.postMessage!=='function' && window.parent===window){ failure();return; }
  try{notifyHost(event,detail)}catch{failure()}
}

// Native webviews need their own return control; the H5 host already has a bar.
function mountHostExit() {
  if (new URLSearchParams(location.search).get('host') !== '1' ||
      !window.plus || document.getElementById('wq-host-exit')) return;
  const button = document.createElement('button');
  button.id = 'wq-host-exit';
  button.className = 'wq-host-exit';
  button.type = 'button';
  button.textContent = '返回';
  button.addEventListener('click', () => {
    if (window.HamsterRoom?.returnToLearning) window.HamsterRoom.returnToLearning();
    else notifyAppHost('room-access-exit', {});
  });
  document.body.appendChild(button);
}

mountHostExit();
document.addEventListener('plusready', mountHostExit, {once: true});
let pendingStyles;
async function prepareRoomPage() {
  const template = document.getElementById('room-presentation');
  if(!template)return;
  if(pendingStyles)return pendingStyles;
  pendingStyles=(async()=>{
    const links=[...template.content.querySelectorAll('link')].map(link=>link.cloneNode(true));
    const ready=links.map(link=>new Promise((resolve,reject)=>{
      const critical=/\/(room|room-hud|room-navigation|responsive)\.css(?:\?|$)/.test(link.href);
      const timer=window.setTimeout(failed,7500);
      function failed(){
        clearTimeout(timer);
        if(critical)reject(new Error('小屋布局暂时没有准备好，请重试。'));
        else resolve();
      }
      link.addEventListener('load',()=>{clearTimeout(timer);resolve()},{once:true});
      link.addEventListener('error',failed,{once:true});
      document.head.appendChild(link);
    }));
    try{await Promise.all(ready);template.remove();}
    catch(e){links.forEach(link=>link.remove());pendingStyles=undefined;throw e;}
  })();
  return pendingStyles;
}

await startProtectedHouse({embedded:true,prepareRoomPage,notifyHost:notifyAppHost});
