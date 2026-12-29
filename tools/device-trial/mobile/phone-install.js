// Visible only in the standalone trial, served from its own HTTPS origin.
const label=document.createElement('div');
label.role='status';
label.style.cssText='position:relative;padding:6px 12px;font:14px/1.4 sans-serif;text-align:center;color:#164333;background:#fff4d8';
function status(message,retry=false){
 label.replaceChildren(document.createTextNode(message));
 if(retry){
   const button=document.createElement('button');button.textContent='重新准备';button.onclick=start;label.append(button);
 }
 if(!label.isConnected)document.body.prepend(label);
}
function verify(){navigator.serviceWorker.controller?.postMessage('trial-status')}
async function start(){
 if(!('serviceWorker' in navigator)||location.protocol!=='https:'){status('当前只能在线打开。请在支持离线功能的浏览器中使用安全网址。');return}
 status('正在准备离线学习页…');
 try {
   const registration=await navigator.serviceWorker.register('/phone-worker.js');
   await registration.update().catch(()=>{});
   const pending=registration.installing;
   pending?.addEventListener('statechange',()=>{if(pending.state==='redundant')status('离线资源未更新，请联网重试。',true)});
   await navigator.serviceWorker.ready;
   verify();
 }catch{status('离线学习页尚未准备好，联网时仍可使用。',true)}
}
if('serviceWorker' in navigator){
 navigator.serviceWorker.addEventListener('controllerchange',verify);
 navigator.serviceWorker.addEventListener('message',e=>{
   if(e.data?.kind!=='trial-status')return;
   if(!e.data.ready){status('离线资源不完整，请联网重试。',true);return}
   status('学习页已备好。录音需先在线听过。');
   setTimeout(()=>label.remove(),4000);
 });
}
start();
