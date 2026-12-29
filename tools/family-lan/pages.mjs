const shell = (title,body,script='') => `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#edf6ee"><title>${title} · 单词闯关</title><style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:radial-gradient(circle at 88% 0,#ffedc7 0,transparent 40%),linear-gradient(#eaf6ed,#fffcf5);font:16px/1.6 system-ui,"Microsoft Yahei",sans-serif;color:#183c38}
main{max-width:820px;margin:auto;padding:clamp(14px,4vw,40px)}header{display:flex;align-items:center;gap:10px;margin:8px 0 24px;font-weight:800;color:#0a654e}
svg{width:36px;height:36px}section{background:#fffefbf7;border:1px solid #dfeae0;box-shadow:0 16px 50px #1939310a;border-radius:26px;padding:clamp(18px,4vw,32px)}
h1{font-size:clamp(25px,3.9vw,31px);line-height:1.32;letter-spacing:.02em;margin:0 0 10px}
h2{font-size:18px;margin:14px 0 6px}p{color:#506862;margin:8px 0}small,.tip{font-size:14px;color:#49645e}
b{color:#006e59}a{color:#00614c}button,.cta{background:#087863;color:white;text-align:center;border:0;font-size:16px;font-weight:bold;padding:12px 22px;min-height:48px;border-radius:16px;cursor:pointer;text-decoration:none;display:inline-block;}
button:disabled{opacity:.55}button:focus-visible,input:focus-visible,a:focus-visible{outline:3px solid #e29318;outline-offset:3px}
input{border:2px solid #86bca4;border-radius:16px;display:block;width:100%;margin:10px 0 18px;font-size:26px;line-height:2;letter-spacing:4px;text-align:center}
#code{font-size:clamp(27px,5vw,40px);letter-spacing:.105em;line-height:1.4;font-variant-numeric:tabular-nums;display:block;font-weight:800;color:#086b59}
.qr{width:100%;max-width:226px;border:1px solid #dce9df;border-radius:18px;justify-self:center}
.grid{display:grid;grid-template-columns:1.4fr 1fr;gap:20px;align-items:center}
details{margin:18px 0 5px;padding:12px 16px;background:#f1f6f1;border-radius:14px;overflow-wrap:anywhere}summary{font-weight:bold;cursor:pointer}#state{color:#9c401e}#state:empty{display:none}
label{font-weight:700;display:block;margin-top:22px}.form{max-width:435px;margin:auto}.form button{width:100%}.badge{margin-left:auto;background:#d5edda;padding:4px 13px;font-weight:600;border-radius:24px;font-size:13px}.quiet{color:#376057;background:#e7f2eb;margin:10px 4px}
@media(max-width:580px){.grid{grid-template-columns:1fr;gap:8px}.qr{width:170px}header{margin-bottom:14px}}
</style></head><body><main>
<header><svg viewBox="0 0 50 50" aria-hidden="true"><rect x="1" y="1" width="48" height="48" rx="16" fill="#0a735b"/><path d="M10 16Q18 14 25 18Q32 14 40 16V36Q32 34 25 38Q18 34 10 36Z" fill="#fffefa"/><path d="M25 18V38" stroke="#0a735b" stroke-width="2"/><path d="M25 16Q24 6 36 7Q33 16 25 16" fill="#ffcf62"/></svg>单词闯关 <span class="badge">家庭联调版</span></header>
${body}</main><script>${script}</script></body></html>`;

export function pairPage() {
  return shell('连接家庭电脑',`<section class="form"><h1>连接家庭电脑</h1>
  <p>手机和电脑连接同一网络。在电脑的「连接手机」页面找到 8 位配对码。</p>
  <form id="form"><label for="pair">一次性配对码</label>
  <input id="pair" pattern="[0-9]{8}" minlength="8" maxlength="24" inputmode="numeric" required autocomplete="one-time-code" placeholder="8 位数字">
  <p role="alert" id="state"></p><button id="submit">配对并打开学习页</button></form>
  <details><summary>还没连上？先看这里</summary><p>① 在家庭电脑打开连接页，保持电脑唤醒。</p><p>② 核对两台设备使用同一个家庭 Wi-Fi，避免访客网络。如果地址变了，重新扫码。</p><p>③ 核对页面新显示的八位数字。无法确认家庭电脑身份时不要输入账号。</p></details>
  <p class="tip">配对后仍需家庭账号登录。请用专门的测试账号，别在不认识的电脑上输入密码。</p></section>`,
  `const f=document.querySelector('#form'), statusLine=document.querySelector('#state'), action=document.querySelector('#submit'),input=document.querySelector('#pair');
   let waitUntil=0;
   input.addEventListener('input',()=>{
     const digits=input.value.normalize('NFKC').replace(/[ \u3000-]/g,'');
     input.value=digits;
     input.setCustomValidity(digits&&!/^[0-9]{8}$/.test(digits)?'请填写电脑上的 8 位数字。':'');
   });
   const nextPage=()=>{
     const code=new URLSearchParams(location.search).get('design')||'';
     const dest=new URLSearchParams(location.search).get('return');
     const page=['home/index','pet/index','parent/index','report/index','child/create','auth/login'].includes(dest)?'#/pages/'+dest:'';
     location.replace((/^(?:[0-9]{4}|s[0-9a-f]{24})$/.test(code)?'/?design='+code:'/')+page);
   };
   const timed=async(url,opts={})=>{
     const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),8000);
     try{return await fetch(url,{...opts,signal:ctl.signal,cache:'no-store'});}finally{clearTimeout(timer);}
   };
   const isPaired=async()=>{const r=await timed('/connection');return r.ok&&(await r.json()).paired===true;};
   const wait=()=>{const left=Math.ceil((waitUntil-Date.now())/1000);action.disabled=left>0;
      if(left>0){statusLine.textContent='请等 '+left+' 秒再试，核对电脑上的新码。';setTimeout(wait,1000);}
      else{statusLine.textContent='现在可以输入新的配对码。';input.focus();}
   };
   f.onsubmit=async event=>{event.preventDefault();if(action.disabled)return;
     action.disabled=true;statusLine.textContent='正在核对家庭电脑…';
     try{
       const code=input.value;input.value='';
       const r=await timed('/connect',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code})});
       if(r.ok){
         if(await isPaired()){nextPage();return;}
         statusLine.textContent='没有保留设备配对。请检查站点存储，或改用系统浏览器。';return;
       }
       if(r.status===429){waitUntil=Date.now()+60000;wait();return;}
       statusLine.textContent=(await r.json()).message||'请查看电脑新码后重试。';
     }catch{
       try{if(await isPaired()){nextPage();return;}}catch{}
       statusLine.textContent='尚未确认配对。请确认电脑已连接，再查看电脑上的新码。';
     }finally{if(Date.now()>=waitUntil){action.disabled=false;input.focus();}}
   };`);
}

// Inputs are generated by the local launcher. No request parameter, device
// name, child nickname, login or raw URL is interpolated into this document.
export function dashboard({ip,port,desktop,mobile,qr,fingerprint,rootExpires,ticket}) {
  return shell('连接手机',`<section><div class="grid"><div>
  <h1>和电脑接着学</h1><p>手机连同一个 Wi-Fi。安卓打开「单词闯关联机版」，iPhone 用相机扫码后在 Safari 打开。</p>
  <h2>手机地址</h2>
  <b id="mobileLink" style="overflow-wrap:anywhere">https://<span id="hostIp">${ip}</span>:${port}/</b>
  <div><button type="button" class="quiet" id="copyLink">复制手机地址</button>
  <button type="button" class="quiet" id="copyIp">只复制 IP</button></div>
  <small id="copyStatus" role="status" aria-live="polite"></small>
  <h2>一次性配对码</h2>
  <output id="code" aria-label="一次性配对码">—</output>
  <button id="show" type="button">显示配对码</button>
  <button id="retry" type="button">刷新状态</button>
  <small id="time">每配对一台设备会换一个码，最多有效十分钟。</small></div>
  <img class="qr" src="${qr}" alt="扫码在手机打开家庭配对页"></div>
  <p id="state" role="alert"></p>
  <details><summary>本机配对设备</summary>
  <p>配对七天有效。解除将停止该设备的家庭连接，不会清除它已下载的资料。还需在家长中心单独撤销家庭登录。</p>
  <div id="devices"></div></details>
  <h2>选同一个家庭、同一个孩子</h2>
  <p>先在电脑创建家庭或为已有体验档案绑定账号。在手机登录同一账号。答题后等到「已同步」，再换设备。关闭这台电脑后，手机无法在线同步。</p>
  <a class="cta" href="http://127.0.0.1:${desktop}/" target="_blank" rel="noopener">打开电脑版</a>
  <a class="cta quiet" href="http://127.0.0.1:${mobile}/" target="_blank" rel="noopener">预览手机界面</a>
  <p id="certificate" role="status">家庭证书到期时间 · ${rootExpires?new Date(rootExpires).toLocaleDateString('zh-CN'):'请在电脑上核对'}${Date.parse(rootExpires)<Date.now()+30*86400000?' · 请提前更新家庭证书并重建安卓与苹果联机版，保留原档案。':''}</p>
  <details><summary>网络与证书检查</summary><p>仅限信任的家庭网络和测试资料。此联调版使用本机独立证书。若浏览器无法验证，先核对地址和下方 SHA-256 指纹。不能核对或不匹配时不要输入账号，请改用电脑预览。无需给手机安装根证书。</p><small>${fingerprint}</small>
  <p>换网络后请重新打开桌面「启动家庭联调」。手机连不上时，检查是否为访客 Wi-Fi、是否允许同一网络设备互访。不要关闭防火墙。</p></details>
  <p class="tip">配对码只给身边的测试设备，不要转发。原离线版数据仍留在原设备中。</p></section>`,
  `const addr='${ip}', byId=id=>document.getElementById(id),code=byId('code'),time=byId('time'),notice=byId('state'),show=byId('show'),devices=byId('devices');
   let ticket=null,shown=false,syncId=0,lastDevices='',inflight=false;
   let copyGeneration=0;
   async function copyAddress(id,label){
     const turn=++copyGeneration,target=byId(id);
     try{
       await navigator.clipboard.writeText(target.textContent);
       if(turn===copyGeneration)byId('copyStatus').textContent=label+'已复制，不含配对码。';
     }catch{
       if(turn!==copyGeneration)return;
       const range=document.createRange(),selection=window.getSelection();
       range.selectNodeContents(target);
       selection?.removeAllRanges();selection?.addRange(range);
       byId('copyStatus').textContent='请手动复制选中的'+label+'，无需复制配对码。';
     }
   }
   byId('copyLink').onclick=()=>copyAddress('mobileLink','手机地址');
   byId('copyIp').onclick=()=>copyAddress('hostIp','电脑 IP');
   const paint=()=>{
     const remain=ticket?Math.ceil((ticket.expires-Date.now())/1000):0;
     code.textContent=shown&&remain>0?ticket.code:'—';
     time.textContent=remain>0?'剩余 '+Math.floor(remain/60)+' 分 '+(remain%60)+' 秒，使用后自动换码。':'配对码暂不可用，请刷新状态。';
     show.textContent=shown?'遮挡配对码':'显示配对码';
   };
   const renderDevices=rows=>{
     const tag=JSON.stringify(rows);if(lastDevices===tag)return;lastDevices=tag;devices.replaceChildren();
     if(!rows.length)devices.textContent='暂无本机配对设备。';
     for(const item of rows){
       const row=document.createElement('p'),stop=document.createElement('button');
       row.textContent='设备 '+item.id.slice(-6)+' · '+new Date(item.since).toLocaleString('zh-CN')+' 配对 · '+new Date(item.expires).toLocaleString('zh-CN')+' 到期 ';
       if(item.pendingRemoval)row.append('当前连接已断开，但电脑尚未保存。重启前请检查空间并重试。 ');
       stop.textContent=item.pendingRemoval?'重试解除':'解除配对';stop.onclick=async()=>{
        if(!confirm('解除设备 '+item.id.slice(-6)+' 的配对？其他设备不受影响。'))return;
         stop.disabled=true;
         const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),8000);
         try{const r=await fetch('/forget-device',{method:'POST',headers:{'x-family-device':item.id},signal:ctl.signal});if(!r.ok)throw Error();await refresh(true);}
         catch{await refresh(true);notice.textContent='解除结果未确认，请重新核对设备列表。';}
         finally{clearTimeout(timer);stop.disabled=false;}
       };
       row.append(stop);devices.append(row);
     }
   };
   const refresh=async(force=false)=>{
     if(document.hidden||inflight&&!force)return;
     const id=++syncId,ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),5000);inflight=true;
     try{
       const r=await fetch('/current',{cache:'no-store',signal:ctl.signal});if(!r.ok)throw Error();
       const row=await r.json();if(syncId!==id||document.hidden)return;
       if(row.ip!==addr){location.reload();return;}
       ticket=row;renderDevices(row.devices||[]);notice.textContent='';paint();
     }catch{if(syncId===id){ticket=null;paint();notice.textContent='暂时读不到配对状态，正在重试。若持续未连接，请检查电脑上的启动入口。';}}
     finally{clearTimeout(timer);if(syncId===id)inflight=false;}
   };
   show.onclick=()=>{shown=!shown;if(shown){ticket=null;void refresh(true);}paint();};
   byId('retry').onclick=()=>refresh(true);
   window.addEventListener('blur',()=>{shown=false;paint();});
   document.addEventListener('visibilitychange',()=>{ticket=null;shown=false;paint();if(!document.hidden)void refresh(true);});
   setInterval(paint,1000);setInterval(()=>refresh(),3000);refresh();`);
}
