import {createFurniturePlayPanel} from './furniture-play-ui.js';
import {matchesLifeSuccess} from './room-interactivity.mjs';
import {ROOM_ART,STUDIO_STEPS} from './studio-art.mjs';

export function createStudioPanel({root,api}){
 const doc=root.ownerDocument,win=doc.defaultView,abort=new win.AbortController(),listen={signal:abort.signal};let disposed=false,showGuide=false,layoutAtStart=null,guideEvents=null;const furniturePlay=createFurniturePlayPanel({root,api});
 const el=(tag,text,parent,cls)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;if(tag==='button')n.type='button';parent?.append(n);return n;};
 const more=root.querySelector('.room-mobile-more')||root;
 const launch=el('button','主题工作室',more,'studio-theme-launch'),help=el('button','布置指南',more,'studio-guide-launch');
 const panel=el('section',null,root,'studio-panel');panel.hidden=true;panel.setAttribute('aria-label','主题工作室');
 const head=el('header',null,panel),copy=el('div',null,head);el('small','ROOM ATELIER',copy);el('h2','给小屋一种心情',copy);const close=el('button','收起',head);
 el('p','主题只改变配色与装饰，家具的位置、大小和自己的涂鸦都会保留。',panel,'studio-note');
 const themes=el('div',null,panel,'studio-theme-grid');
 const collection=el('div',null,panel,'studio-collection');
 const output=el('output','选择一个主题，随时都能换回来。',panel,'studio-status');output.setAttribute('role','status');
 function state(){return api.getCompanion?.().companion||{};}
 function complete(step){if(!STUDIO_STEPS.includes(step)||disposed)return;const steps=state().studioSteps||[];if(!steps.includes(step)){const result=api.updateCompanion({studioSteps:[...steps,step]});if(!result?.ok)return;}renderGuide();}
 function refreshThemes(){
  const selected=state().roomArt||'original',art=ROOM_ART.find(item=>item.id===selected)||ROOM_ART[0];
  for(const b of themes.children)b.setAttribute('aria-pressed',String(b.dataset.art===selected));
  collection.replaceChildren();
  const shop=api.getShop?.();if(!shop)return;
  el('strong',art.name+' · 搭配家具',collection);
  const row=el('div',null,collection,'studio-collection-items');
  for(const sku of art.furniture){
   const item=shop.catalog.find(product=>product.sku===sku);if(!item)continue;
   const b=el('button',null,row);
   const img=el('img',null,b);img.src=new URL(`./assets/products/previews/${sku}.png`,import.meta.url).href;img.alt='';
   const placed=Boolean(api.getFurniture?.('shop-'+sku));
   el('span',item.name,b);el('small',placed?'已在房间 · 去调整':shop.owned.includes(sku)?'已拥有 · 免费试摆':item.price+' 积分 · 先试摆',b);
   b.onclick=async()=>{b.disabled=true;try{if(placed){if(await api.setDecorationMode(true)){api.selectDecorationFurniture('shop-'+sku);panel.hidden=true;}else output.textContent='请先完成当前操作';return;}const result=await api.beginFurnitureTrial(sku);if(!result?.ok)output.textContent=result?.message||'暂时无法试摆';}catch(error){output.textContent=error.message;}finally{b.disabled=false;}};
  }
 }
 for(const art of ROOM_ART){const b=el('button',null,themes,'studio-theme-card');b.dataset.art=art.id;b.style.setProperty('--art-paper',art.colors[0]);b.style.setProperty('--art-wood',art.colors[1]);b.style.setProperty('--art-accent',art.colors[2]);const mini=el('span',null,b,'studio-room-mini');mini.setAttribute('aria-hidden','true');el('i',art.icon,mini,'studio-mini-picture');el('i','',mini,'studio-mini-desk');el('i','',mini,'studio-mini-stool');el('strong',art.name,b);el('small',art.subtitle,b);b.addEventListener('click',()=>{const result=api.updateCompanion({roomArt:art.id});output.textContent=result.ok?'已应用 '+art.name+'，当前楼层会保存这个主题':result.message;if(result.ok)complete('theme');refreshThemes();},listen);}
 const trial=el('section',null,root,'studio-trial');trial.hidden=true;trial.setAttribute('aria-label','购买前试摆');
 const trialTitle=el('strong','试摆',trial),trialStatus=el('output','',trial);trialStatus.setAttribute('role','status');
 const trialControls=el('div',null,trial,'studio-trial-controls');
 const action=(text,fn,cls)=>{const b=el('button',text,trialControls,cls);b.addEventListener('click',fn,listen);return b;};
 for(const [text,key,delta]of [['←','x',-.2],['→','x',.2],['↑','z',-.2],['↓','z',.2]]){const b=action(text,()=>{const t=api.getFurnitureTrial();const axis=t.category!=='wall'?key:key==='z'?'y':t.placement.wallSide==='left'?'z':'x';
    const value=t.placement[axis]+(axis==='y'?-delta:delta);
    api.moveFurnitureTrial({[axis]:axis==='y'?Math.max(.5,Math.min(4.8,value)):value});});b.setAttribute('aria-label',({'←':'试摆向左','→':'试摆向右','↑':'试摆向后','↓':'试摆向前'})[text]);b.dataset.trialMove='true';b.dataset.arrow=text;}
 const rotate=action('转90°',()=>{const t=api.getFurnitureTrial();api.moveFurnitureTrial(t.category==='wall'?{wallSide:t.placement.wallSide==='left'?'back':'left'}:{rotation:t.placement.rotation+Math.PI/2});});rotate.dataset.trialMove='true';
 const cancel=action('取消试摆',()=>api.cancelFurnitureTrial(),'studio-cancel');
 const confirm=action('确认兑换并摆放',async()=>{await api.confirmFurnitureTrial();},'studio-primary');
 function renderTrial(){
  const t=api.getFurnitureTrial();
  trial.hidden=!t;
  if(!t){root.removeAttribute('data-studio-trial-open');return;}
  root.dataset.studioTrialOpen='true';
  panel.hidden=true;
  const craft=t.mode==='craft';
  const balance=api.getShop?.()?.balance;
  const missing=!craft&&!t.owned&&Number.isFinite(balance)?Math.max(0,t.price-balance):0;
  trialTitle.textContent='试摆 · '+t.name;
  trialStatus.textContent=craft?t.message:missing&&t.valid
    ?`还差 ${missing} 积分，试摆和取消都不扣分`
    :t.message+' · 取消不扣积分';
  cancel.textContent=craft?'结束预览':'取消试摆';
  trial.dataset.valid=String(t.valid);
  rotate.textContent=t.category==='wall'?'换墙':'转90°';
  for(const item of trialControls.querySelectorAll('[data-arrow]')){
    const up=t.category==='wall'?'试摆向上':'试摆向后',down=t.category==='wall'?'试摆向下':'试摆向前';
    if(item.dataset.arrow==='↑'||item.dataset.arrow==='↓')item.setAttribute('aria-label',item.dataset.arrow==='↑'?up:down);
  }
  trial.dataset.floor=String(t.category==='flooring');
  for(const b of trialControls.children)b.disabled=t.busy;
  for(const b of trialControls.querySelectorAll('[data-trial-move]'))b.hidden=t.category==='flooring';
  confirm.disabled=t.busy||(!craft&&(!t.valid||missing>0));
  const label=craft?'返回工坊制作':t.busy?'正在保存…':t.owned?'确认免费摆放':`确认兑换 · ${t.price} 积分`;
  if(confirm.textContent!==label){
    if(craft||t.busy||t.owned)confirm.textContent=label;
    else {
      confirm.textContent='';
      el('span','确认兑换',confirm);
      el('span',` · ${t.price} 积分`,confirm);
    }
  }
 }
 const nudge=el('button','跟我学布置',root,'studio-guide-nudge');nudge.hidden=true;
 nudge.setAttribute('aria-label','跟我学布置，打开新手指南');
 const guide=el('section',null,root,'studio-guide');guide.hidden=true;guide.setAttribute('aria-label','我的布置指南');
 const gh=el('header',null,guide);el('strong','一步一步，布置自己的家',gh);const hideGuide=el('button','先自己玩',gh);
 const progress=el('small','',guide),steps=el('div',null,guide,'studio-guide-steps');
 const tasks=[['theme','挑一个喜欢的主题','从原木、森林、星空和海洋中，选一种小屋的心情。',()=>{guide.hidden=true;showGuide=false;panel.hidden=false;refreshThemes();close.focus();}],['trial','先试试，再决定','去商店点“放进家里试试”，预览不会扣除积分。',()=>root.querySelector('.room-shop__trigger:not(.room-shop__storage-trigger)')?.click()],['arrange','亲手摆好一件家具','进入装修，拖动家具或使用组合工具，然后完成装修。',()=>api.setDecorationMode(true)],['interact','发现家具的小秘密','选择已摆放的家具，让伙伴走过去阅读、喝茶或照顾盆栽。',()=>{guide.hidden=true;showGuide=false;root.querySelector('.studio-play-launch')?.click();}],['plant','种下第一颗种子','到种植园选择空地与种子，等它慢慢长大。',()=>api.openLife?.('garden')],['cook','做一份小点心','准备食材、放入碗中、搅拌，再确认制作。',()=>api.openLife?.('kitchen')]];
 function renderGuide(){
   if(disposed)return;
   guideEvents?.abort();guideEvents=new win.AbortController();
   const connected=tasks.filter(([id])=>!['plant','cook'].includes(id)||typeof api.openLife==='function');
   const done=state().studioSteps||[],learned=connected.filter(([id])=>done.includes(id)).length;
   progress.textContent='已学会 '+learned+' / '+connected.length+' 件小事 · 可以按自己的节奏来';
   steps.replaceChildren();
   const next=connected.find(([id])=>!done.includes(id))?.[0];
   for(const [index,[id,title,description,run]] of connected.entries()){
     const row=el('div',null,steps,'studio-guide-step');
     row.dataset.complete=String(done.includes(id));row.dataset.current=String(id===next);
     el('span',done.includes(id)?'✓':String(index+1),row);
     const text=el('div',null,row);el('strong',title,text);if(id===next||showGuide)el('p',description,text);
     if(!done.includes(id)){
       const go=el('button','去试试',row);go.setAttribute('aria-label','去试试 · '+title);
       go.addEventListener('click',async()=>{
         guide.hidden=true;showGuide=false;
         try{
           const opened=await run();
           if(opened!==false||disposed)return;
         }catch{if(disposed)return;}
         showGuide=true;guide.hidden=false;progress.textContent='请先完成手里的操作，再试一次。';hideGuide.focus();
       },{signal:guideEvents.signal});
     }
   }
 }
 function closeStudio(){
   panel.hidden=guide.hidden=true;showGuide=false;
   const target=root.querySelector('[data-room-action="more"]:not(:disabled)')||launch;
   target.focus({preventScroll:true});
 }
 launch.addEventListener('click',()=>{if(api.getFurnitureTrial())return;for(const n of root.querySelectorAll('.studio-play-panel'))n.hidden=true;panel.hidden=!panel.hidden;more.hidden=true;root.querySelector('[data-room-action="more"]')?.setAttribute('aria-expanded','false');guide.hidden=true;showGuide=false;refreshThemes();if(!panel.hidden)close.focus();},listen);
 const guideKey=()=>{const key=api.getShop?.()?.storageKey;return key&&'wq-room-guide:'+key;};
 function hideNudge(){nudge.hidden=true;try{const key=guideKey();if(key)win.localStorage.setItem(key,'1');}catch{}}
 function readyNudge(){const key=guideKey();let seen=false;try{seen=!!key&&win.localStorage.getItem(key)==='1';}catch{}nudge.hidden=seen||(state().studioSteps||[]).length>0;}
 nudge.addEventListener('click',()=>{hideNudge();help.click();},listen);
 help.addEventListener('click',()=>{hideNudge();for(const n of root.querySelectorAll('.studio-play-panel'))n.hidden=true;showGuide=true;guide.hidden=false;panel.hidden=true;more.hidden=true;root.querySelector('[data-room-action="more"]')?.setAttribute('aria-expanded','false');renderGuide();hideGuide.focus();},listen);
 close.addEventListener('click',closeStudio,listen);hideGuide.addEventListener('click',closeStudio,listen);
 root.addEventListener('pet-room-interaction',e=>{const {type,detail}=e.detail||{};if(type==='furniture-trial')renderTrial();if(type==='studio-step')complete(detail.step);if(type==='decoration-mode'&&detail.active)layoutAtStart=JSON.stringify(api.getLayout?.());if(type==='decoration-mode'&&!detail.active){if(detail.saved&&layoutAtStart!==null&&layoutAtStart!==JSON.stringify(api.getLayout?.()))complete('arrange');layoutAtStart=null;}if(type==='water-done'&&api.getState().ready)complete('interact');if(type==='ready'){refreshThemes();renderGuide();readyNudge();}},listen);
 win.addEventListener('room-life-success',e=>{
   if(!['plant','cook'].includes(e.detail?.type))return;
   const owner=api.getShop?.()?.storageKey;
   if(matchesLifeSuccess(e,owner))complete(e.detail.type);
 },listen);
 root.addEventListener('keydown',e=>{
   if(e.key!=='Escape'||e.defaultPrevented||e.isComposing||e.keyCode===229)return;
   if(!trial.hidden){e.preventDefault();api.cancelFurnitureTrial();}
   else if(!panel.hidden||!guide.hidden){e.preventDefault();closeStudio();}
 },listen);
 return {dispose(){disposed=true;guideEvents?.abort();furniturePlay.dispose();abort.abort();launch.remove();help.remove();nudge.remove();panel.remove();trial.remove();guide.remove();root.removeAttribute('data-studio-trial-open');}};
}
