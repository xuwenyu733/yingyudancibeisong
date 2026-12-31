import {ACTIVITY_CHOICES,activityChoice} from './activity-content.mjs';
import {furnitureActivityKind} from './furniture-activity.mjs';
import {itemBaseSku,itemCopyNumber} from './inventory-key.mjs';
const ACTIONS=[
 ['shop-reading-shelf','reading-shelf','阅读书架','走过去，翻开小故事'],['table','table','小桌茶会','到桌旁坐坐、喝杯茶'],['shop-cloud-table','cloud-table','云朵茶会','到桌旁坐坐、喝杯茶'],
 ['sofa','sofa','软软沙发','走过去坐下，再点可起身'],['ottoman-a','ottoman-a','黄色软凳','坐下来歇一会儿'],['ottoman-b','ottoman-b','绿色软凳','走过去坐坐'],
 ['floor-pot','floor-pot','照顾盆栽','走近小苗，给它浇水'],['shop-clover-planter','clover-planter','四叶草盆栽','给四叶草浇点水'],['lamp','lamp','暖暖台灯','轻轻点亮或关灯'],
 ['shop-star-lamp','star-lamp','星星夜灯','和伙伴一起看星光'],['shop-rocket-toy','rocket-toy','小火箭','走近后启动探索引擎']
];
export function createFurniturePlayPanel({root,api}){
 const doc=root.ownerDocument,win=doc.defaultView,abort=new win.AbortController(),listen={signal:abort.signal};let disposed=false,cardEvents=null,activityTimer=0;
 const el=(tag,text,parent,cls)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;if(tag==='button')n.type='button';parent?.append(n);return n;};
 const variants={read:'forest',tea:'garden'};
 const more=root.querySelector('.room-mobile-more')||root,launch=el('button','家具小玩法',more,'studio-play-launch');
 const panel=el('section',null,root,'studio-panel studio-play-panel');panel.hidden=true;panel.setAttribute('aria-label','找家具互动');const header=el('header',null,panel);el('h2','这一层能玩什么？',header);const close=el('button','收起',header);
 const note=el('p','',panel,'studio-note');const cards=el('div',null,panel,'furniture-play-grid'),message=el('output','',panel,'studio-status');message.setAttribute('role','status');
 const status=el('section',null,root,'furniture-activity-status');status.hidden=true;const text=el('output','',status);text.setAttribute('role','status');const stop=el('button','结束互动',status);stop.addEventListener('click',()=>api.cancelFurnitureActivity(),listen);
 const freeLabel='不消耗积分或食材。';
 function showListHint(){
  const more=cards.scrollHeight>cards.clientHeight+1;
  message.textContent=(more?'上下滑动看更多。':'')+freeLabel;
 }
 win.addEventListener('resize',()=>{if(!panel.hidden&&message.textContent.endsWith(freeLabel))showListHint();},listen);
 function refresh(){cardEvents?.abort();cardEvents=new win.AbortController();cards.replaceChildren();const layout=api.getLayout();const rows=Object.keys(layout?.furniture||{}).flatMap(id=>{
   const action=ACTIONS.find(([base])=>base===itemBaseSku(id));
   return action&&api.getFurniture?.(id)?[[id,...action.slice(1)]]:[];
  });
  const lampOn=api.getState?.().lampOn;
  note.textContent=rows.length?'这层有 '+rows.length+' 件能玩的家具，点一下让伙伴过去。':'这层还没有能玩的家具。';
  for(const [kind,label]of [['read','今天读什么'],['tea','今天的茶会']]){if(!rows.some(([id])=>furnitureActivityKind(id)===kind))continue;const line=el('label',label,cards,'furniture-variant');const picker=el('select',null,line);picker.setAttribute('aria-label',label);for(const choice of ACTIVITY_CHOICES[kind]){const op=el('option',choice.name,picker);op.value=choice.id;}picker.value=variants[kind];picker.addEventListener('change',()=>variants[kind]=picker.value,{signal:cardEvents.signal});}
  for(const [id,sku,name,help]of rows){
   const action=api.seatAction?.(id);
   const hint=action==='adjust'?'通道太窄，去挪一挪':action==='stand'?'正坐在这里，点一下起身':
    action==='cancel'?'正在过去，点一下取消':id==='lamp'&&typeof lampOn==='boolean'?(lampOn?'灯亮着，点一下关灯':'灯关着，点一下开灯'):help;
   const b=el('button',null,cards,'furniture-play-card');b.dataset.furniturePlay=id;const img=el('img',null,b);img.src=new URL(`./assets/products/previews/${sku}.png`,import.meta.url).href;img.alt='';img.draggable=false;const copy=el('span',null,b);const index=itemCopyNumber(id);
   const repeated=rows.some(([otherId])=>otherId!==id&&itemBaseSku(otherId)===itemBaseSku(id));
   el('strong',index>1||repeated?name+' · 第'+index+'件':name,copy);el('small',hint,copy);
   if(action)b.dataset.seatAction=action;
   b.addEventListener('click',async()=>{
   b.disabled=true;
   try{
    if(action==='adjust'){
     if(api.seatAction?.(id)!=='adjust'){refresh();return;}
     message.textContent='等伙伴站稳，就可以调整座椅了。';
     if(await api.setDecorationMode(true)){
      if(!disposed)api.selectDecorationFurniture(id);
     }else if(!disposed)message.textContent='暂时无法调整，等伙伴停下来再试一次。';
     return;
    }
    const variant=variants[furnitureActivityKind(id)];if(await api.interactFurniture(id,variant?{variant}:{})){panel.hidden=true;root.querySelector('[data-room-action="play"]')?.focus();}
   else if(!disposed)message.textContent='这次没能开始互动。等伙伴停下来，再点一次试试。';}
   catch(error){if(!disposed)message.textContent=error.message||'这次互动没有开始';}
   finally{if(!disposed)b.disabled=false;}
  },{signal:cardEvents.signal});}
  if(!rows.length)el('p','去仓库摆上桌子或盆栽吧。',cards);
  showListHint();
 }
 function renderActivity(){
  win.clearTimeout(activityTimer);activityTimer=0;
  if(disposed)return;
  const a=api.getFurnitureActivity?.();
  status.hidden=!a;root.toggleAttribute('data-furniture-activity',!!a);
  if(!a){text.textContent='';return;}
  const choice=activityChoice(a.kind,a.variant);
  const page=Math.min(2,Math.floor(a.elapsed/2));
  const line=a.phase==='approach'?'正在走过去 · '+a.label:
    choice?.pages?.[page]||choice?.line||choice?.name||a.label;
  if(text.textContent!==line)text.textContent=line;
  // Changes of phase are event-driven. Only an unfinished story needs a clock.
  if(a.phase==='playing'&&choice?.pages?.[page+1]&&!doc.hidden)
   activityTimer=win.setTimeout(renderActivity,Math.max(180,Math.round((2*(page+1)-a.elapsed)*1000)));
 }
 doc.addEventListener('visibilitychange',renderActivity,listen);
 renderActivity();
 launch.addEventListener('click',()=>{for(const n of root.querySelectorAll('.studio-panel,.studio-guide'))n.hidden=true;more.hidden=true;root.querySelector('[data-room-action="more"]')?.setAttribute('aria-expanded','false');panel.hidden=false;refresh();cards.scrollTop=0;close.focus();},listen);close.addEventListener('click',()=>{panel.hidden=true;(root.querySelector('[data-room-action="play"]')||launch).focus();},listen);
 panel.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();close.click();}},listen);
 root.addEventListener('pet-room-interaction',e=>{const {type,detail}=e.detail||{};if(type==='furniture-activity')renderActivity();if(type==='furniture-trial'&&detail.active||type==='decoration-mode'&&detail.active)panel.hidden=true;if(!panel.hidden&&['layout-change','furniture-stored','furniture-placed','ready'].includes(type))refresh();},listen);
 return {dispose(){if(disposed)return;disposed=true;win.clearTimeout(activityTimer);cardEvents?.abort();abort.abort();launch.remove();panel.remove();status.remove();root.removeAttribute('data-furniture-activity');}};
}
