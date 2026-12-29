// Visible only in the standalone trial, served from its own HTTPS origin.
const label=document.createElement('div');
let attempt=0,hideTimer,waitTimer;
label.role='status';
label.style.cssText='position:relative;padding:6px 12px;font:14px/1.4 sans-serif;text-align:center;color:#164333;background:#fff4d8';
function status(message,retry=false){
 clearTimeout(hideTimer);
 clearTimeout(waitTimer);
 label.replaceChildren(document.createTextNode(message));
 if(retry){
   const button=document.createElement('button');button.textContent='重新准备';button.onclick=start;label.append(button);
 }
 if(!label.isConnected)document.body.prepend(label);
}
function verify(){
 try{navigator.serviceWorker.controller?.postMessage('trial-status')}
 catch{status('暂时无法核对离线资源，可以联网学习。',true)}
}
async function start(){
 if(!('serviceWorker' in navigator)||location.protocol!=='https:'){status('当前只能在线打开。请在支持离线功能的浏览器中使用安全网址。');return}
 const current=++attempt;
 status('正在准备离线学习页…');
 // Registration and serviceWorker.ready can remain pending after an interrupted download.
 waitTimer=setTimeout(()=>status('还没确认离线资源是否完整。可先联网学习，或重新准备。',true),30000);
 try {
   const registration=await navigator.serviceWorker.register('/phone-worker.js');
   if(current!==attempt)return;
   const pending=registration.installing;
   if(pending){
     const changed=()=>{
       if(pending.state==='activated'||pending.state==='redundant')pending.removeEventListener('statechange',changed);
       if(current===attempt&&pending.state==='redundant')status('离线资源未更新，请联网重试。',true);
     };
     pending.addEventListener('statechange',changed);
     changed();
   }else{
     // A working previous install can confirm its cache even if the network stalls.
     void registration.update().catch(()=>{});
   }
   await navigator.serviceWorker.ready;
   if(current===attempt)verify();
 }catch{if(current===attempt)status('离线学习页尚未准备好，联网时仍可使用。',true)}
}
if('serviceWorker' in navigator){
 navigator.serviceWorker.addEventListener('controllerchange',verify);
 navigator.serviceWorker.addEventListener('message',e=>{
   if(e.data?.kind!=='trial-status'||!e.source||e.source!==navigator.serviceWorker.controller)return;
   if(!e.data.ready){status('离线资源不完整，请联网重试。',true);return}
   status('学习页已备好。录音需先在线听过。');
   hideTimer=setTimeout(()=>label.remove(),4000);
 });
}
start();
