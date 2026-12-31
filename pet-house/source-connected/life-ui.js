import {createRequestId} from './request-id.mjs';
import {itemBaseSku} from './inventory-key.mjs';
import {typingCandidate} from './dom.mjs';
import {setRoomInteractivity,notifyLifeSuccess} from './room-interactivity.mjs';
import {createAdventureView} from './adventure-ui.js';
import {createCraftView} from './craft-ui.js';
import {createLifeStage} from './life-stage.js';
import {createRoomLanguageView} from './room-language-ui.js';
import {isRoomLesson,ROOM_LESSONS} from './room-language-lesson.mjs';
import {LIFE_CATALOG as C,starterKit,lifeItemName,careerLevel,careerGoalHint,currentLifeOrder,storyStep} from './life-catalog.mjs';
import {drawLifePhoto,photoJpeg,exportLifePhoto,recoverPhotoTransfers,LIFE_PHOTO_PHRASES,lifePhotoPhrase} from './life-photo.mjs';
const TABS=[['home','今天'],['lesson','英语情境'],['pet','我的伙伴'],['memories','成长纪念'],['quests','创作挑战'],['sets','家具图册'],['craft','蓝图制作'],['photo','摄影室'],['garden','种植园'],['gallery','好友展厅'],['kitchen','厨房订单'],['story','邻里故事'],['career','职业']];
const GROUPS=[['home','小屋生活',['home']],['lesson','英语情境',['lesson']],['quests','创作工坊',['quests','sets','craft','career']],['garden','小花园',['garden']],['kitchen','小厨房',['kitchen']],['pet','我的伙伴',['pet']],['photo','作品与纪念',['photo','memories','gallery']],['story','邻里故事',['story']]];
export function createLifePanel({doc=document,client,getApi,onWarehouse,onInvite,onDesign,lessonAccountKey,lessonChildId,onLessonEvidence,allowHouseholdPractice=false}={}){
 void recoverPhotoTransfers(doc.defaultView);
 const win=doc.defaultView,events=new win.AbortController(),listen={signal:events.signal};let disposed=false,opened=false,busy=false,active='home',data=null,gallery=null,galleryTail=null,favorites=false,sub='plots',photoMode='capture',photoImage=null,photoGeneration=0,returnFocus=null,loadGeneration=0;
 const el=(tag,text,parent,cls)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;if(tag==='button')n.type='button';parent?.append(n);return n;};
 const shade=el('section',null,doc.body,'room-life-shade');shade.hidden=true;shade.setAttribute('role','dialog');shade.setAttribute('aria-modal','true');shade.setAttribute('aria-label','小屋生活');
 const panel=el('div',null,shade,'room-life-panel'),header=el('header',null,panel,'life-header'),heading=el('div',null,header),title=el('h2','小屋生活',heading),summary=el('small','材料和进度两层共用 · 小屋星星与小屋积分分开',heading);
 const exit=el('button','关闭',header,'life-close');exit.setAttribute('aria-label','关闭小屋生活');const tabs=el('nav',null,panel,'life-tabs');tabs.setAttribute('aria-label','小屋生活功能');
 const toolbar=el('div',null,panel,'life-toolbar'),body=el('div',null,panel,'life-body');
 body.tabIndex=0;body.setAttribute('role','region');body.setAttribute('aria-label','生活内容，可滚动');
 const footer=el('footer',null,panel,'life-footer'),status=el('output','正在连接小屋生活…',footer,'life-status');status.setAttribute('role','status');
 let renderEvents=new win.AbortController();let stage=null,lessonView=null,chosenLesson=null,recentCook=null,adventureView=null,craftView=null,craftFilter='all',previewReturn=null;let stageSelection={slot:0,recipe:'cookies',preparations:{}};let preparationScope='';
 function restorePreparation(){
  const key=getApi()?.getShop?.()?.storageKey||'';
  if(key===preparationScope)return;
  preparationScope=key;recentCook=null;
  stageSelection={slot:0,recipe:'cookies',preparations:{}};
  if(!key)return;
  let saved;
  try{saved=JSON.parse(win.localStorage.getItem('wq-kitchen:'+key)||'{}');}catch{return;}
  if(!saved||typeof saved!=='object')return;
  if(Number.isInteger(saved.slot)&&saved.slot>=0&&saved.slot<3)stageSelection.slot=saved.slot;
  if(C.recipes.some(r=>r.id===saved.recipe))stageSelection.recipe=saved.recipe;
  if(C.crops.some(c=>c.id===saved.lastHarvest)&&Number.isSafeInteger(saved.harvestedAt)){
    stageSelection.lastHarvest=saved.lastHarvest;stageSelection.harvestedAt=saved.harvestedAt;
  }
  for(const {id,cost} of C.recipes){
    const bowl=saved.preparations?.[id];
    if(!bowl?.added)continue;
    const added={};
    for(const [ingredient,needed] of Object.entries(cost)){
      const amount=bowl.added[ingredient];
      if(Number.isInteger(amount)&&amount>0)added[ingredient]=Math.min(amount,needed);
    }
    stageSelection.preparations[id]={added,mixed:bowl.mixed===true};
  }
 }
 function savePreparation(){
  if(!preparationScope||getApi()?.getShop?.()?.storageKey!==preparationScope)return false;
  try{
    const raw=JSON.stringify(stageSelection),key='wq-kitchen:'+preparationScope;
    win.localStorage.setItem(key,raw);return win.localStorage.getItem(key)===raw;
  }catch{return false;}
 }
 function friendlyFailure(error){
   const text=error?.message;
   if(typeof text==='string'&&/[\u4e00-\u9fff]/.test(text)&&text.length<160&&!/https?:\/\/|\b(?:key|token|authorization)\b/i.test(text))return text;
   if(error?.name==='QuotaExceededError')return '本机空间可能不足，请腾出空间后再试。';
   return '暂时连不上小屋，请检查网络后重新连接。';
 }
 const tabButtons=new Map();for(const [id,label] of GROUPS){const b=el('button',label,tabs);b.setAttribute('role','tab');b.setAttribute('aria-selected','false');b.dataset.lifeTab=id;tabButtons.set(id,b);b.addEventListener('click',()=>navigate(id),listen);}
 let craftHandoff=false,materialGoal='',targetProduct='',targetBlueprint='';
 async function placeCrafted(sku){
  if(busy||disposed||craftHandoff)return;craftHandoff=true;close();
  try{
   const api=getApi(),base='shop-'+sku;
   if(!api?.getState().ready)throw new Error('房间还没准备好，请稍后再试');
   const id=api.getFurniture(base)?base:Object.keys(api.getLayout?.()?.furniture||{}).find(
     candidate=>itemBaseSku(candidate)===base&&api.getFurniture(candidate)
   )||base;
   if(!api.getFurniture(id)){const result=await api.unstoreFurniture(sku);if(!result?.ok)throw new Error(result?.message||'暂时摆不下，家具仍在仓库里');}
   if(disposed)return;if(!await api.setDecorationMode(true))throw new Error('家具已经保存，稍后可从装修中调整');
   if(!api.selectDecorationFurniture(id))throw new Error('没有选中这件家具，可从底部家具栏选择');
  }catch(error){if(!disposed){await open('craft');say(error.message,true);}}
  finally{craftHandoff=false;}
 }
 function navigate(id,options={}){if(busy||!TABS.some(x=>x[0]===id))return;if(id==='lesson')return openLesson(options.activity);if(!data||id==='photo'&&data?.albumLoaded===false)return open(id);if(lessonView?.canLeave?.()===false)return;active=id;body.scrollTop=0;sub=options.sub||(id==='garden'?'plots':id==='kitchen'?'recipes':sub);if(options.filter)craftFilter=options.filter;
 if(id==='garden'&&options.sub==='market'){materialGoal=options.blueprint||'';targetProduct=options.product||'';}
 if(id==='craft')targetBlueprint=options.blueprint||'';
 if(options.recipe)stageSelection.recipe=options.recipe;if(options.crop)stageSelection.crop=options.crop;if(Number.isInteger(options.slot))stageSelection.slot=options.slot;render();}
 const say=(text,error=false)=>{status.textContent=text;status.dataset.error=String(error);};
 function button(parent,text,action,{disabled=false,label}={}){const b=el('button',text,parent);b.disabled=disabled||busy;b.dataset.unavailable=String(disabled);if(label)b.setAttribute('aria-label',label);b.addEventListener('click',()=>void action(),{signal:renderEvents.signal});return b;}
 function field(parent,label,value='',max=40){const wrap=el('label',null,parent);el('span',label,wrap);const input=el('input',null,wrap);input.value=value;input.maxLength=max;input.setAttribute('aria-label',label);return input;}
 function select(parent,label,items,value){const wrap=el('label',null,parent);el('span',label,wrap);const input=el('select',null,wrap);input.setAttribute('aria-label',label);for(const [id,text]of items){const option=el('option',text,input);option.value=id;}input.value=value;return input;}
 function card(name,description,parent=body){const n=el('article',null,parent,'life-card');el('h3',name,n);if(description)el('p',description,n,'life-help');return n;}
 const materials=cost=>Object.entries(cost).map(([id,n])=>lifeItemName(id)+' × '+n).join(' · ');
 function pause(value){const inactive=setRoomInteractivity(doc,getApi(),'life',value);win.dispatchEvent(new win.CustomEvent('room-access-pause',{detail:{paused:inactive}}));}
 async function perform(action,prepare,{photoDraft,afterSave}={}){
  if(busy||disposed)return;
  if(action.type==='feed-pet'&&data?.state.inventory[action.id]===1&&currentLifeOrder(data.state).recipe===action.id&&!win.confirm('这是邻居订单需要的最后一份料理。仍要给伙伴吃吗？取消可保留给订单。'))return;
  const neighborAction=action.type==='accept-quest'||action.type==='claim-quest';
  const restoreFocus=neighborAction&&doc.activeElement?.matches?.(':focus-visible');
  const galleryKey=active==='gallery' && doc.activeElement?.matches?.(':focus-visible')
    ?doc.activeElement.dataset.galleryKey:undefined;
  busy=true;setBusy();let shared=null,neighborSaved=false;
  try{
   const harvested=action.type==='harvest'?data?.state.plots[action.slot]?.crop:null;
   await prepare?.();const result=await client.act(action,{photoDraft});
   const cleared=afterSave?.(result);
   if(disposed)return;
   data=received(result);say(result.replayed&&result.photoTitle&&result.photoTitle!==action.title.trim()?'这张明信片已保存到私人相册，标题是「'+result.photoTitle+'」。':result.message);shared=action.type==='feed-pet'?action.id:null;
   if(action.type==='cook'){recentCook=action.id;delete stageSelection.preparations[action.id];delete stageSelection.lastHarvest;savePreparation();}
   if(harvested){stageSelection.recipe=C.recipes.find(recipe=>recipe.cost[harvested])?.id||stageSelection.recipe;stageSelection.lastHarvest=harvested;stageSelection.harvestedAt=Date.now();savePreparation();}notifyLifeSuccess(win,action.type,preparationScope);
   if(action.type==='photo-save'&&cleared===false)say('相册已保存。本机草稿还有变动或未能移除，请在摄影室核对。',true);
   const currentPost=active==='gallery'&&gallery?.posts.get(action.id);
   if(currentPost&&['reaction','favorite','post-delete'].includes(action.type)){
    if(action.type==='reaction'){
     currentPost.reactions=Math.max(0,Number(currentPost.reactions)+Number(!!action.reaction)-Number(!!currentPost.reaction));
     currentPost.reaction=action.reaction;
    }
    if(action.type==='favorite')currentPost.favorite=action.enabled;
    if(action.type==='post-delete'||(favorites&&!currentPost.favorite))gallery.posts.delete(action.id);
    render();return result;
   }
   const loaded=Math.max(1,gallery?.nextPage||0);resetGallery();
   if(active==='gallery'){
    const current=gallery;
    try{while(current===gallery&&!doc.hidden&&current.nextPage<loaded&&current.nextPage<current.pages)await fetchGalleryPage(current);}
    catch(error){current.error=error.message;}
   }
   render();neighborSaved=neighborAction;return result;
  }catch(error){if(!disposed){
    if(error.recoveredState)data=received(error.recoveredState);
    if(active==='gallery'&&[401,403,404].includes(error.status))refreshGallery();
    else if(error.recoveredState)render();
    say(friendlyFailure(error),true);
  }}
  finally{busy=false;if(!disposed){setBusy();
    if(galleryKey&&opened&&active==='gallery'){
     const row=[...body.querySelectorAll('[data-gallery-post]')].find(n=>n.dataset.galleryPost===action.id);
     const key=[...(row?.querySelectorAll('[data-gallery-key]')||[])].find(n=>n.dataset.galleryKey===galleryKey);
     (key||toolbar.querySelector('button:enabled')||exit).focus({preventScroll:true});
    }
    if(neighborSaved&&opened&&active==='quests'){
     const row=[...body.querySelectorAll('[data-neighbor-quest]')].find(n=>n.dataset.neighborQuest===action.id);
     if(row){
      const target=row.querySelector('button:enabled')||row;
      if(restoreFocus)target.focus({preventScroll:true});
      target.scrollIntoView({block:'nearest',inline:'nearest'});
     }
    }
    if(shared){close();getApi()?.playWithPet?.('snack',{recipe:shared});}pause(opened);maybeLoadGallery();}}
 }
 function setBusy(){panel.dataset.busy=String(busy);for(const b of panel.querySelectorAll('button'))b.disabled=busy||b.dataset.unavailable==='true';for(const input of panel.querySelectorAll('input,select'))input.disabled=busy||(input.dataset.photoDraftPicker==='true'&&photoQuota);}
 function markUnavailable(b,disabled){b.dataset.unavailable=String(disabled);b.disabled=busy||disabled;return b;}
 function navButtons(label,rows,value,changed){const chosen=select(toolbar,label,rows,value);chosen.addEventListener('change',()=>{body.scrollTop=0;changed(chosen.value);},{signal:renderEvents.signal});}
 function render(){
  if(disposed||!opened)return;renderEvents.abort();renderEvents=new win.AbortController();lessonView?.dispose();lessonView=null;stage?.dispose();stage=null;adventureView?.dispose();adventureView=null;craftView?.dispose();craftView=null;stopPhraseAudio();const scrollTop=body.scrollTop;
  const neighborsOpen=active==='quests'&&body.querySelector('.life-neighbor-quests')?.open;
  // Friendship and publication can change on another device. The gallery is
  // scoped to one visible visit, including requests still fetching more cards.
  if(active!=='gallery'&&galleryTail)resetGallery();
  galleryTail=null;toolbar.replaceChildren();body.replaceChildren();body.className='life-body';for(const [id,b]of tabButtons)b.setAttribute('aria-selected',String(GROUPS.find(g=>g[0]===id)?.[2].includes(active)));
  panel.dataset.lifePage=active;
  if(active==='lesson'){
    body.classList.add('life-one');
    title.textContent='小屋英语情境课';
    summary.textContent='示范道具随时可用，可以暂停继续';
    const lesson=ROOM_LESSONS[chosenLesson],kind=lesson.household;
    const labels={water:'给这一层的盆栽浇水',share:'和自己的伙伴分享一口',lamp:'点亮小屋的台灯',read:'和伙伴去阅读架看书',bedtime:'和自己的伙伴说晚安',cheer:'和伙伴一起庆祝'};
    const household=allowHouseholdPractice&&labels[kind]&&getApi()?.hasHouseholdPractice?.(kind)===true
      ? {label:labels[kind],run:()=>practiceInRoom(kind)}
      : undefined;
    const onPostcard=allowHouseholdPractice&&lesson.photoPhrase?()=>openLessonPostcard(lesson.photoPhrase):undefined;
    lessonView=createRoomLanguageView({container:body,
      onSaveState:warning=>{summary.textContent=warning||'示范道具随时可用，可以暂停继续。';},activity:chosenLesson,accountKey:lessonAccountKey,childId:lessonChildId,onEvidence:onLessonEvidence,onClose:close,household,onPostcard,
      onProgress:phase=>say(phase==='expired'?'旧练习仅供回顾，重新练习可以记录新进度。':phase==='complete'?'遮住英文，试着把这句话说给伙伴听。':phase==='answered'?'做到了！可以再听一次。':phase==='continue'?'接着选，也可以再听一次。':'听指令，在场景里完成动作。')});
    body.scrollTop=scrollTop;
    setBusy();
    return;
  }
  if(!data){if(active==='photo'&&photoImage&&photoScope){renderPhoto();setBusy();}else card('正在连接','稍等一下，伙伴正在翻开生活记录。');return;}
  panel.dataset.lifePage=active;panel.dataset.ageMode=getApi()?.getCompanion?.().companion?.ageMode||'kindergarten';const s=data.state;title.textContent=(panel.dataset.ageMode==='junior'?'创作工作室 · ':'小屋生活 · ')+lifeItemName('stars')+' '+s.stars;summary.textContent='买材料不扣小屋积分 · 两层共用 · '+(data.activeRoomId==='room-2'?'二楼':'一楼');
  if((active==='garden'||active==='kitchen')&&starterKit(s))button(toolbar,'领取本单缺少的种子与辅料',()=>perform({type:'starter-kit'}));
  const group=GROUPS.find(g=>g[2].includes(active));if(group?.[2].length>1){const row=el('div',null,toolbar,'life-subtabs');for(const id of group[2]){const b=button(row,TABS.find(x=>x[0]===id)[1],()=>navigate(id));b.dataset.lifeSubtab=id;b.setAttribute('aria-pressed',String(id===active));}}
  const owned=new Set(data.ownedFurniture),placed=new Set(data.placedFurniture);
  if(['home','pet','memories'].includes(active)){
   if(active==='home'){
    button(toolbar,'去做英语情境任务',()=>openLesson());
    const places=Object.entries(ROOM_LESSONS).filter(([,lesson])=>lesson.area);
    navButtons('生活英语', [['','选一个场景'],...places.map(([id,lesson])=>[id,lesson.area+' · '+lesson.title])], '', id=>{if(id)openLesson(id);});
    if(allowHouseholdPractice){
     button(toolbar,'给小苗浇水',()=>openLesson('room-water'));
     button(toolbar,'和伙伴分享',()=>openLesson('room-share'));
    }
   }
   body.classList.add('life-one');adventureView=createAdventureView({container:body,mode:active,data,getApi,perform,navigate,close,say});
  }else if(active==='quests'){
   body.classList.add('life-one');adventureView=createAdventureView({container:body,mode:'quests',data,getApi,perform,navigate,close,say});
   const legacy=el('details',null,body,'life-neighbor-quests');legacy.open=!!neighborsOpen;el('summary','邻里委托 · 帮邻居做一件小事',legacy);
   button(toolbar,'找回已领奖品',()=>perform({type:'restore-rewards'}));
   el('span','布置当前楼层后验收；重复领奖不会重复发放。',toolbar);button(toolbar,'去仓库摆放',()=>{close();onWarehouse?.();});
   C.quests.forEach(q=>{
    const done=!!s.quests[q.id]?.completed,accepted=!!s.quests[q.id];
    const n=card(q.npc+' · '+q.name,q.text,legacy);
    n.dataset.neighborQuest=q.id;n.tabIndex=-1;
    if(q.requires)el('p',q.requires.map(id=>(placed.has(id)?'✓ ':'○ ')+(C.blueprints.find(x=>x.id===id)?.name||({table:'矮桌',lamp:'台灯','floor-pot':'地面盆栽'})[id]||'家具')).join(' · '),n,'life-checks');
    el('small','奖励：'+materials(q.reward)+' · '+q.gift,n);
    const missing=accepted&&!done&&q.requires?.find(id=>!placed.has(id));
    const plan=missing&&C.blueprints.find(item=>item.id===missing);
    if(plan&&!owned.has(missing))button(n,'去制作'+plan.name,()=>navigate('craft',{filter:'all',blueprint:missing}));
    else if(missing&&onWarehouse)button(n,'去仓库找家具',()=>{close();onWarehouse();});
    else button(n,done?'已完成':accepted?'验收并领奖':'接取委托',()=>perform({type:accepted?'claim-quest':'accept-quest',id:q.id}),{disabled:done});
   });
  }else if(active==='sets'){
   el('span','图册按拥有的家具点亮，不消耗已有家具。',toolbar);
   C.sets.forEach(set=>{const n=card(set.name);for(const id of set.items)el('p',(owned.has(id)?'✓ ':'○ ')+(C.blueprints.find(x=>x.id===id)?.name||id),n,'life-set-item');for(const id of set.items)if(!owned.has(id))button(n,'去制作'+(C.blueprints.find(b=>b.id===id)?.name||''),()=>navigate('craft',{filter:'all',blueprint:id}));const done=s.sets.includes(set.id);el('small','集齐奖励：'+set.gift+'、5颗小屋星星和2份星砂',n);markUnavailable(button(n,done?'奖励已领取':'领取套装奖励',()=>perform({type:'claim-set',id:set.id})),done||!set.items.every(x=>owned.has(x)));});
  }else if(active==='craft'){
   body.classList.add('life-one');button(toolbar,'我的材料包',()=>navigate('garden',{sub:'inventory'}));
   craftView=createCraftView({container:body,data,filter:craftFilter,setFilter:value=>{craftFilter=value;body.scrollTop=0;render();},perform,navigate,placeFurniture:placeCrafted,preview:async sku=>{previewReturn=sku;close();const result=await getApi()?.beginFurnitureTrial?.(sku,{mode:'craft'});if(!result?.ok){await open('craft');say(result?.message||'稍后再试试',true);}}});
  }else if(active==='garden'){
   navButtons('种植园页面',[['plots','种植格'],['market','材料铺'],['inventory','材料包']],sub,v=>{sub=v;render();});
   button(toolbar,'去厨房做点心',()=>navigate('kitchen'));
   if(sub==='plots'){
    if(stageSelection.lastHarvest&&s.inventory[stageSelection.lastHarvest]>0&&new Date(stageSelection.harvestedAt).toDateString()===new Date().toDateString()){const crop=stageSelection.lastHarvest,recipe=C.recipes.find(item=>item.cost[crop]);if(recipe){const banner=card('刚收获'+lifeItemName(crop),'收获已放进食材包 · '+recipe.name+'会用到它。');button(banner,'去厨房做'+recipe.name,()=>navigate('kitchen',{recipe:recipe.id}));}}
    stage=createLifeStage({container:body,kind:'garden',data,perform,isBusy:()=>busy,selection:stageSelection,navigate,art:getApi()?.getCompanion?.().companion?.roomArt});
   }
   else if(sub==='market'){
    const plan=C.blueprints.find(b=>b.id===materialGoal);
    const gap=id=>Math.max(0,(plan?.cost[id]||0)-(s.inventory[id]||0));
    if(plan){
     el('p','制作'+plan.name+' · 补齐材料需 '+C.market.reduce((total,item)=>total+gap(item.id)*item.price,0)+' 颗星星',toolbar);
     button(toolbar,'返回这张蓝图',()=>navigate('craft',{filter:'all',blueprint:plan.id}));
    }
    if(targetProduct)button(toolbar,targetProduct.startsWith('seed-')?'回原种植格':'回厨房',()=>navigate(targetProduct.startsWith('seed-')?'garden':'kitchen'));
    const rank=item=>item.id===targetProduct?2:gap(item.id)>0?1:0;
    [...C.market].sort((a,b)=>rank(b)-rank(a)).forEach(item=>{
     const missing=gap(item.id);
     const n=card(item.name+(missing?' · 缺 '+missing+' 份':''),'每份 '+item.price+' 颗小屋星星');
     const options=[...new Set([1,3,5,...missing?[missing]:[]])].sort((a,b)=>a-b).map(count=>[count,count+'份']);
     const amount=select(n,'购买'+item.name+'数量',options,missing||1),total=el('p','',n);
     const buy=button(n,'购买材料',()=>perform({type:'buy-material',id:item.id,quantity:Number(amount.value)}));
     const update=()=>{const cost=Number(amount.value)*item.price,after=s.stars-cost;
       total.textContent='合计 '+cost+' 颗星星 · '+(after<0?'还差 '+(-after):'买后剩 '+after);
       markUnavailable(buy,after<0);
     };
     amount.addEventListener('change',update,{signal:renderEvents.signal});update();
    });
   }
   else{body.classList.add('life-one');const n=card('我的材料包','小屋星星只用于生活玩法，不消耗小屋积分。'),grid=el('div',null,n,'life-inventory');for(const [id,count]of Object.entries(s.inventory))el('span',lifeItemName(id)+' × '+count,grid);for(const crop of C.crops)el('span',crop.name+'种子 × '+s.seeds[crop.id],grid);}
  }else if(active==='kitchen'){
   navButtons('厨房页面',[['recipes','做料理'],['orders','邻居订单'],['inventory','查看食材']],['recipes','orders','inventory'].includes(sub)?sub:'recipes',v=>{sub=v;render();});
   button(toolbar,'和伙伴分享',()=>navigate('pet'));
   if(sub==='orders'){body.classList.add('life-one');const order=currentLifeOrder(s),n=card(order.npc+'的订单','想要一份'+order.name);el('p','完成可得：'+materials(order.reward),n);el('p','已完成 '+s.stats.delivered+' 份订单',n);const available=s.inventory[order.recipe]>0;el('small','已有 '+s.inventory[order.recipe]+' 份'+order.name,n);markUnavailable(button(n,'送出1份料理并领奖',()=>perform({type:'deliver',id:order.id})),!available);if(!available)button(n,'去做这份料理',()=>navigate('kitchen',{recipe:order.recipe}));}
   else if(sub==='inventory'){body.classList.add('life-one');const n=card('食材和料理'),grid=el('div',null,n,'life-inventory');for(const id of ['carrot','berry','mint','flour','water','cookies','juice','tea'])el('span',lifeItemName(id)+' × '+s.inventory[id],grid);button(n,'前往材料铺',()=>{active='garden';sub='market';body.scrollTop=0;render();});}
   else stage=createLifeStage({container:body,kind:'kitchen',data,perform,isBusy:()=>busy,recentCook,selection:stageSelection,navigate,art:getApi()?.getCompanion?.().companion?.roomArt,onPreparation:savePreparation});
  }else if(active==='story'){
   body.classList.add('life-one');const chapter=C.chapters[s.story.chapter],step=storyStep(s.story);if(!step){card('我们的故事，已经写满三章','三份章节纪念摆件都保留在仓库里，可以继续装修和制作。');}
   else{const n=card(chapter.npc+' · 第'+(s.story.chapter+1)+'章 '+chapter.name,step.text);el('small','本章进度 '+(s.story.step+1)+' / '+chapter.steps.length+' · 已完成的选择和进度自动保存',n);if(step.choices){const choices=el('div',null,n,'life-actions');for(const choice of step.choices)button(choices,choice,()=>perform({type:'story-next',choice}));}else{if(step.require==='photo'){
      const entries=data.photos.filter(p=>p.roomId===data.activeRoomId);
      if(entries.length&&!data.albumLoaded)button(n,'选择本层的私人作品',async()=>{
       const serial=loadGeneration;
       try{const fresh=await client.refresh({album:true});if(opened&&active==='story'&&serial===loadGeneration&&!disposed){data=received(fresh);render();}}
       catch{say('暂时无法读取相册，请再试一次。',true);}
      });
      else if(entries.length){el('small','只用于本次故事，不向好友发布。',n);
       for(const p of entries)button(n,'选用「'+p.title+'」继续故事',()=>perform({type:'story-next',photoId:p.id}));
      }else el('small','先给这一层保存一张作品。',n);
    }else button(n,'完成目标，继续故事',()=>perform({type:'story-next'}));const destination=step.require==='quest'?'quests':step.require==='photo'?'photo':({harvested:'garden',delivered:'kitchen',crafted:'craft',sets:'sets',published:'photo'})[step.stat];if(destination)button(n,'去完成这个小目标',()=>{navigate(destination,step.stat==='delivered'?{sub:'orders'}:step.crop?{crop:step.crop}:{});if(step.require==='quest'){const detail=body.querySelector('.life-neighbor-quests');if(detail){detail.open=true;detail.scrollIntoView({block:'nearest'});}}});}}
  }else if(active==='career'){
   navButtons('当前职业',[...(s.job?[]:[["",'选择一个职业']]),...C.jobs.map(x=>[x.id,x.emoji+x.name])],s.job||'',v=>{if(v)void perform({type:'choose-job',id:v});});const job=C.jobs.find(x=>x.id===s.job);
   if(!job){body.classList.add('life-one');card('每一种喜欢，都能成为小职业','选择小设计师、小园艺师或小厨师；可以随时切换，各职业进度不会丢。');}
   else{
    const xp=s.xp[job.id];
    el('span',job.name+' Lv.'+careerLevel(xp,job.id)+' · 经验 '+xp,toolbar);
    if(s.outfits.includes(job.id))button(toolbar,'穿戴职业帽',()=>perform({type:'wear-career',id:job.id}));
    C.careerTasks.filter(x=>x.job===job.id).forEach(task=>{
     const done=s.careerClaims.includes(task.id),progress=s.stats[task.stat];
     const n=card(task.name,'进度 '+Math.min(progress,task.need)+' / '+task.need+' · 已有 '+xp+' 点经验，需要 '+task.xp+' 点');
     const missing=careerGoalHint(task,progress,xp);
     el('p',done?'这份奖励已放进小屋。':missing?missing+'。':'达标啦，可以领取奖励了！',n,'life-help');
     if(!done&&missing){
      const actions={
       crafted:['去制作家具','craft',{filter:'all'}],sets:['查看主题图册','sets'],
       harvested:['去花园收获','garden'],watered:['去给小苗浇水','garden'],
       cooked:['去做料理','kitchen'],delivered:['查看邻居订单','kitchen',{sub:'orders'}]
      };
      const [label,destination,options]=actions[task.stat];
      const next={...options};
      if(destination==='garden'){
       const now=data.serverNow+win.performance.now()-data._receivedAt;
       const candidate=s.plots.findIndex(p=>p&&(task.stat==='watered'?!p.watered:p.readyAt<=now));
       const waiting=s.plots.findIndex(p=>p),empty=s.plots.findIndex(p=>!p);
       next.slot=candidate>=0?candidate:task.stat==='harvested'&&waiting>=0?waiting:Math.max(0,empty);
      }
      button(n,label,()=>navigate(destination,next));
     }else button(n,done?'已领取':'领取职业奖励',()=>perform({type:'claim-career',id:task.id}),{disabled:done});
    });
   }
  }else if(active==='photo')renderPhoto();
  else if(active==='gallery')renderGallery();
  body.scrollTop=scrollTop;tick();setBusy();maybeLoadGallery();
  if(active==='craft'&&targetBlueprint){
   const target=[...body.querySelectorAll('[data-blueprint]')].find(n=>n.dataset.blueprint===targetBlueprint);
   targetBlueprint='';target?.scrollIntoView({block:'nearest'});target?.querySelector('button')?.focus({preventScroll:true});
  }
 }
 const hiddenPosts=new Set();
 function resetGallery(){gallery={posts:new Map(),nextPage:0,pages:1,loading:false,error:''};}
 async function fetchGalleryPage(current){
  const requestedAt=win.performance.now();
  const result=await client.gallery({page:current.nextPage,cursor:current.cursor,favorites});
  if(current!==gallery||disposed)return [];
  current.nextPage++;
  current.cursor=result.nextCursor;
  current.pages=Object.hasOwn(result,'nextCursor')?Math.min(101,current.nextPage+Number(!!result.nextCursor)):Math.min(result.pages,101);
  const added=[];
  for(const post of result.posts){
   // Time is relative to the service, not the date set on a child's phone.
   if(Number.isFinite(post.remainingMs)){
    post.visibleUntil=requestedAt+Math.min(post.remainingMs,7*86400000);
    if(post.visibleUntil<=win.performance.now()){current.expired=true;continue;}
   }
   if(!current.posts.has(post.id))added.push(post);
   current.posts.set(post.id,post);
  }
  return added;
 }
 function refreshGallery(){resetGallery();body.scrollTop=0;render();}
 function renderGallery(){
  button(toolbar,'刷新作品',refreshGallery);if(hiddenPosts.size)button(toolbar,'显示本次隐藏的作品',()=>{hiddenPosts.clear();refreshGallery();});
  navButtons('展厅范围',[['all','好友与自己的作品'],['favorites','我的收藏']],favorites?'favorites':'all',value=>{favorites=value==='favorites';refreshGallery();});
  button(toolbar,'邀请朋友参观',()=>{close();onInvite?.();});
  galleryTail=el('div',null,body,'life-gallery-tail');galleryTail.setAttribute('role','status');
  for(const post of gallery.posts.values())drawGalleryCard(post);
  updateGalleryTail();
 }
 function updateGalleryTail(){
  if(!galleryTail)return;
  galleryTail.replaceChildren();
  galleryTail.hidden=false;
  if(gallery.error){
   el('span',gallery.error,galleryTail);
   button(galleryTail,'重试加载',()=>{gallery.error='';void loadMoreGallery();});
  }else if(gallery.loading)galleryTail.textContent='正在读取作品…';
  else if(gallery.nextPage<gallery.pages)galleryTail.textContent='继续滑动查看更多作品';
  else if(gallery.posts.size&&[...gallery.posts.keys()].every(id=>hiddenPosts.has(id)))
    galleryTail.textContent='当前作品都已隐藏。点上方「显示本次隐藏的作品」可恢复。';
  else if(!gallery.posts.size&&gallery.expired)galleryTail.textContent='作品展示时间已结束。可以刷新看看其他作品。';
  else if(!gallery.posts.size)galleryTail.textContent=favorites?'还没有收藏。回到好友作品，点空心星就能收藏。':'这里还没有作品。可以到摄影室拍照并发布到展厅。';
  else galleryTail.hidden=true;
 }
 function maybeLoadGallery(){
  if(!opened||disposed||doc.hidden||busy||active!=='gallery'||!galleryTail||gallery.loading||gallery.error||gallery.nextPage>=gallery.pages)return;
  if(body.scrollHeight-body.clientHeight-body.scrollTop<=24)void loadMoreGallery();
 }
 async function loadMoreGallery(){
  const current=gallery;current.loading=true;updateGalleryTail();
  try{
   const added=await fetchGalleryPage(current);
   if(opened&&active==='gallery'&&current===gallery&&galleryTail){
    const scrollTop=body.scrollTop;
    for(const post of added)drawGalleryCard(post);
    body.scrollTop=scrollTop;
   }
  }catch(error){current.error=friendlyFailure(error);}
  finally{
   current.loading=false;
   if(opened&&active==='gallery'&&current===gallery){updateGalleryTail();maybeLoadGallery();}
  }
 }
 function drawGalleryCard(post){
  if(hiddenPosts.has(post.id))return;
  const n=card(post.title),image=el('img',null,n,'life-photo-thumb');image.loading='lazy';image.src=post.image;image.alt=post.title;el('small',post.authorName+' · '+(C.themes.find(x=>x.id===post.theme)?.name||'原创')+' · '+post.reactions+' 个表情',n);
  n.dataset.galleryPost=post.id;
  const row=el('div',null,n,'life-actions');
  if(post.mine)button(row,'撤下作品',()=>confirm('从展厅撤下这件作品？相册中的照片会保留。')&&perform({type:'post-delete',id:post.id}));
  else for(const [reaction,emoji,label]of [['like','👍','好看'],['creative','💡','有创意'],['cozy','💛','温馨']]){
   const chosen=post.reaction===reaction;
   const respond=button(row,(chosen?'✓':'')+emoji,()=>perform({type:'reaction',id:post.id,reaction:chosen?null:reaction}),
    {label:chosen?'取消为'+post.title+'送出的'+label:'为'+post.title+'送出'+label});
   respond.setAttribute('aria-pressed',String(chosen));
   respond.dataset.galleryKey=reaction;
  }
  const favorite=button(row,post.favorite?'★':'☆',()=>perform({type:'favorite',id:post.id,enabled:!post.favorite}),
    {label:post.favorite?'取消收藏'+post.title:'收藏'+post.title});
  favorite.setAttribute('aria-pressed',String(!!post.favorite));
  favorite.dataset.galleryKey='favorite';
  if(!post.mine)button(row,'本次隐藏',()=>{
   const keyboard=doc.activeElement?.matches?.(':focus-visible');
   hiddenPosts.add(post.id);render();say('作品已在本页隐藏，点上方按钮可以恢复。');
   if(keyboard)toolbar.querySelector('button:enabled')?.focus({preventScroll:true});
  });
   if(post.designCode)el('small','装修码指向当前最新布置，可能与拍照时不同。',n);
   if(post.designCode)button(n,'查看装修码 '+post.designCode,()=>{close();onDesign?.(post.designCode);});
  body.insertBefore(n,galleryTail);
 }
 let pose='front',photoTitle='我的小屋作品',caption='',phraseId='',frame='cream',sticker='⭐',zoom=1,editorCanvas=null,photoRoomId=null,phraseAudio=null;
 let photoScope='',photoDraft=null,photoQuota=false,photoDraftNote=null;
 // At most one unsaved image per visited floor in this panel. A system
 // storage refusal must not let switching floors discard a child's picture.
 const heldPhotos=new Map();
 function matchesLastSaved(scope,live){
  const saved=heldPhotos.get(scope)?.base;
  return !!saved&&saved.id===live?.id&&saved.updatedAt===live.updatedAt&&
   saved.signature===live.signature&&saved.source===live.source&&
   (saved.receipt?.requestId||'')===(live.receipt?.requestId||'');
 }
 win.addEventListener('beforeunload',event=>{
  if(!heldPhotos.size)return;
  event.preventDefault();event.returnValue=true;
 },listen);
 const photoEditor=()=>({title:photoTitle,caption,phraseId,frame,sticker,zoom,pose});
 const currentPhotoRoom=()=>getApi()?.getEstate?.()?.estate?.activeRoomId||data?.activeRoomId||null;

 function readPhotoDraft(key){
  try{
   const draft=JSON.parse(win.localStorage.getItem(key)||'null');
   if(draft?.sourceId===draft?.id&&draft?.id)draft.source=win.localStorage.getItem(key+':image');
   if(draft&&/^[0-9a-f]{32}$/.test(draft.id)&&typeof draft.source==='string'&&draft.source.length<=1_200_000&&/^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(draft.source))return draft;
  }catch{}
  return null;
 }
 const draftKey=(scope,id)=>scope+':'+id;
 function storedPhotoDraft(scope,id){
  const draft=readPhotoDraft(draftKey(scope,id))||readPhotoDraft(scope);
  return draft?.id===id?draft:null;
 }
 function photoDrafts(scope){
  const drafts=new Map();
  if(!scope)return [];
  try{
   for(const key of Object.keys(win.localStorage)){
    if(key!==scope&&(!key.startsWith(scope+':')||key.endsWith(':image')))continue;
    const draft=readPhotoDraft(key);
    if(draft&&(key===scope||key===draftKey(scope,draft.id))&&(!drafts.has(draft.id)||key!==scope))drafts.set(draft.id,draft);
   }
  }catch{}
  return [...drafts.values()].sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
 }
 function rememberPhotoSelection(scope,id){
  try{win.sessionStorage.setItem(scope,id||'');}catch{}
 }
 function usePhotoDraft(roomId,draft){
  photoDraft=draft;photoQuota=false;
  photoImage=draft?.source||null;photoRoomId=photoImage?roomId:null;
  photoTitle=String(draft?.title??'我的小屋作品').slice(0,26);
  caption=String(draft?.caption??'').slice(0,40);
  phraseId=lifePhotoPhrase(draft?.phraseId)?.id||'';
  frame=draft?.frame||'cream';sticker=draft?.sticker??'⭐';zoom=Number(draft?.zoom)||1;pose=draft?.pose||'front';
 }
 function syncPhotoContext(preferredPhrase){
  const roomId=currentPhotoRoom(),account=lessonAccountKey||getApi()?.getShop?.()?.storageKey;
  if(!roomId||!account)return;
  const scope='wq-life-photo-draft-v1:'+encodeURIComponent(JSON.stringify([account,lessonChildId||account,roomId]));
  if(scope!==photoScope){
   photoScope=scope;
   let selected=null;
   try{selected=win.sessionStorage.getItem(scope);}catch{}
   const draft=selected?storedPhotoDraft(scope,selected):null;
   const held=heldPhotos.get(scope);
   usePhotoDraft(roomId,held?.draft??(selected===''?null:draft||photoDrafts(scope)[0]||null));
   photoQuota=!!held;
  }
  if(photoImage&&preferredPhrase&&preferredPhrase!==phraseId&&!photoQuota&&confirm('为这节课新建明信片？原作品保留在本机草稿。取消则继续编辑旧作品。')){
   usePhotoDraft(roomId,null);rememberPhotoSelection(scope,'');
  }
  if(!photoImage&&preferredPhrase)phraseId=preferredPhrase;
 }
 function updatePhotoDraftNote(){
  if(!photoDraftNote)return;
  const picker=panel.querySelector('[data-photo-draft-picker]');
  if(picker)picker.disabled=busy||photoQuota;
  const recover=panel.querySelector('[data-save-local-photo]');
  if(recover)recover.hidden=!(photoImage&&photoQuota);
  photoDraftNote.hidden=!photoImage;
  photoDraftNote.textContent=photoQuota?'这台设备暂时保存不了草稿。照片还在本页，离开前请保存到相册或下载。':'这张草稿保存在本机。保存到相册后，只有你可以查看。';
 }
 function storePhotoDraft(patch={}){
  if(!photoImage||!photoScope||photoRoomId!==currentPhotoRoom())return false;
  const editor=photoEditor(),signature=JSON.stringify(editor);
  const previous=photoDraft;
  const same=previous?.signature===signature&&previous.source===photoImage;
  const existing=previous&&storedPhotoDraft(photoScope,previous.id);
  const changedElsewhere=existing&&!matchesLastSaved(photoScope,existing)&&
    (existing.signature!==previous.signature||existing.source!==previous.source);
  // Keep the other tab's version and any photo awaiting a confirmed response.
  const keepId=previous&&!changedElsewhere&&previous.source===photoImage&&(same||(!previous.receipt&&!existing?.receipt));
  if(Object.hasOwn(patch,'receipt')&&!keepId)return false;
  const id=keepId?previous.id:createRequestId(win.crypto).replaceAll('-','');
  const draft={id,source:photoImage,...editor,signature,jpeg:keepId&&same?previous.jpeg:null,
   receipt:keepId&&same?existing?.receipt||previous.receipt:null,updatedAt:Date.now(),...patch};
  photoDraft=draft;
  try{
   if(draft.source.length>1_200_000)throw new Error('照片超过本机草稿大小');
   const old=readPhotoDraft(photoScope);
   const key=draftKey(photoScope,id), sourceKey=key+':image';
   // Keep a stable large blob and write only the small fields while typing.
   const {source,...meta}=draft;
   const fresh=win.localStorage.getItem(sourceKey)===null;
   const serialized=JSON.stringify({...meta,sourceId:id});
   if(fresh)win.localStorage.setItem(sourceKey,source);
   try {
    if(fresh&&win.localStorage.getItem(sourceKey)!==source)throw Error('图片没有保存');
    win.localStorage.setItem(key,serialized);
    if(win.localStorage.getItem(key)!==serialized)throw Error('文字没有保存');
   }catch(error){
    if(fresh&&win.localStorage.getItem(key)===null)win.localStorage.removeItem(sourceKey);
    throw error;
   }
   if(old?.id===id)win.localStorage.removeItem(photoScope);
   rememberPhotoSelection(photoScope,id);
   heldPhotos.delete(photoScope);
   photoQuota=false;
  }catch{
   heldPhotos.set(photoScope,{draft,base:existing?.id===id&&!changedElsewhere?existing:null});
   photoQuota=true;
  }
  updatePhotoDraftNote();
  return !photoQuota;
 }
 function clearPhotoDraft(scope,id,expected=photoDraft){
  try{
   const live=storedPhotoDraft(scope,id);
   if(live&&expected&&!matchesLastSaved(scope,live)&&(live.signature!==expected.signature||live.source!==expected.source||live.updatedAt!==expected.updatedAt)){
    say('另一页已更新这张作品，已保留新版本。请重新打开摄影室核对。',true);
    return false;
   }
   function removeChecked(key){
    win.localStorage.removeItem(key);
    if(win.localStorage.getItem(key)!==null)throw Error('未移除');
   }
   const key=draftKey(scope,id);
   if(readPhotoDraft(key)?.id===id){
    removeChecked(key);
    removeChecked(key+':image');
   }else if(expected?.id===id&&win.localStorage.getItem(key)===null&&
            win.localStorage.getItem(key+':image')===expected.source)removeChecked(key+':image');
   if(readPhotoDraft(scope)?.id===id)removeChecked(scope);
  }catch{
   if(!disposed&&photoScope===scope)say('没能移除本机草稿，请检查设备存储后再试。',true);
   return false;
  }
  if(heldPhotos.get(scope)?.draft.id===id)heldPhotos.delete(scope);
  if(scope===photoScope&&photoDraft?.id===id){
   usePhotoDraft(currentPhotoRoom(),null);
   rememberPhotoSelection(scope,null);
  }
  return true;
 }
 function editPhoto(){if(photoImage)storePhotoDraft();void paint();}
 function stopPhraseAudio(){if(!phraseAudio)return;phraseAudio.onerror=null;phraseAudio.onended=null;phraseAudio.pause();phraseAudio=null;}
 function playPhotoPhrase(id){
  const phrase=lifePhotoPhrase(typeof id==='string'?id:phraseId);if(!phrase)return;stopPhraseAudio();
  try{
   const audio=new win.Audio(new URL(`./assets/course-audio/room-${phrase.id}.mp3`,import.meta.url).href);phraseAudio=audio;
   const unavailable=()=>{if(phraseAudio===audio){stopPhraseAudio();say('录音暂时无法播放，可以读下方的双语短句。',true);}};
   audio.onerror=unavailable;audio.onended=()=>{if(phraseAudio===audio)stopPhraseAudio();};
   Promise.resolve(audio.play()).catch(unavailable);
  }catch{say('录音暂时无法播放，可以读下方的双语短句。',true);}
 }
 function photoSnapshot(){return drawLifePhoto(doc.createElement('canvas'),{image:photoImage,title:photoTitle,caption,phraseId,frame,sticker,zoom});}
 async function paint(){
  if(!editorCanvas||!photoImage)return;
  const generation=++photoGeneration,canvas=editorCanvas;
  try{
   const buffer=await photoSnapshot();
   if(generation!==photoGeneration||canvas!==editorCanvas||!opened||disposed)return;
   canvas.width=buffer.width;canvas.height=buffer.height;canvas.getContext('2d').drawImage(buffer,0,0);
  }catch(error){if(generation===photoGeneration&&opened&&!disposed)say(error.message,true);}
 }
 function renderPhoto(){
  syncPhotoContext();const photos=data?.photos;
  navButtons('摄影室页面',[['capture','拍摄与编辑'],['album',photos?'我的相册（'+photos.length+'/8）':'我的相册']],photoMode==='album'?'album':'capture',v=>{photoMode=v;render();});
  if(photoMode==='album'){
   if(!photos||data?.albumLoaded===false){card('暂时连不上相册','恢复连接后即可查看相册作品。');button(body,'重新连接',()=>open('photo'));return;}
   el('span','相册作品默认只有自己可查看。',toolbar);
   /* Online album settings */
   const theme=data.sharingAllowed===false||!photos.length ? null :
    select(toolbar,'发布主题',C.themes.map(x=>[x.id,x.name]),'original');
   if(data.sharingAllowed===false)el('span','当前未开启好友分享，仍可保存和下载自己的作品。',toolbar);
   /* End online album settings */
   if(!photos.length){body.classList.add('life-one');card('相册还没有作品','拍摄、加上标题和边框，然后保存到相册。');return;}
   photos.forEach(p=>{const n=card(p.title),image=el('img',null,n,'life-photo-thumb');image.src=p.image;image.alt=p.title;const row=el('div',null,n,'life-actions');const phrase=lifePhotoPhrase(p.phraseId);
    if(phrase){el('p',phrase.english,n).lang='en';el('p',phrase.chinese,n);button(row,'听这句英文',()=>playPhotoPhrase(phrase.id));}
    /* Online album actions */
    const expiry=Date.parse(p.expiresAt);
    const end=Number.isFinite(expiry)?new Date(expiry+28800000).toISOString().slice(0,16).replace('T',' ')+'（北京时间）':'待核对';
    el('small',p.postId?'好友可见至 '+end:'仅自己可见',n);
    if(p.postId)button(row,'从展厅撤下',()=>confirm('从好友展厅撤下「'+p.title+'」？私人相册会保留。')&&perform({type:'post-delete',id:p.postId}));
    else if(theme){
     let attach=false;
     if(p.availableDesignCode){
      const toggle=button(row,'附上本层装修码',()=>{
       attach=!attach;
       toggle.setAttribute('aria-pressed',String(attach));
       toggle.textContent=attach?'已附装修码 · 点此取消':'附上本层装修码';
      });
      toggle.setAttribute('aria-pressed','false');
      el('small','默认只发作品。附上装修码后，好友可查看此楼层最新的分享方案。',n);
     }
     button(row,'发布展厅',()=>{
      const exposure=data.sharingAllowed===undefined?'旧服务可能同时附上已分享的同层装修码。':
        attach?'另附本层装修码，可查看最新分享方案。':'不附装修码。';
      if(!confirm('确认向好友展示「'+p.title+'」？好友可查看画面、标题和化名 7 天。'+exposure+'请确认没有真实姓名或联系方式。'))return;
      return perform({type:'publish',photoId:p.id,title:p.title,theme:theme.value,...(attach?{designCode:p.availableDesignCode}:{})});
     });
    }
    /* End online album actions */
    button(row,'下载',()=>void download(p.image,p.title));
    button(row,'删除',()=>confirm('删除相册里的「'+p.title+'」？如已发布，也将从好友展厅撤下。')&&perform({type:'photo-delete',id:p.id}));
   });
   return;
  }
  body.classList.add('life-photo-editor');const preview=el('div',null,body,'life-photo-preview');editorCanvas=el('canvas',null,preview);editorCanvas.setAttribute('aria-label','明信片预览');
  const controls=el('div',null,body,'life-photo-controls'),poses=select(controls,'下次拍摄动作',[['front','自然站立'],['tilt','可爱歪头'],['hop','跳起来']],pose);poses.addEventListener('change',()=>{pose=poses.value;if(photoImage)say('已选下次拍摄动作，点重新拍摄后才会更换画面。');},{signal:renderEvents.signal});
  button(controls,photoImage?'重新拍摄':'拍一张',()=>{
   if(photoImage&&(photoQuota||!storedPhotoDraft(photoScope,photoDraft?.id)))return say('先保存到相册或下载，再放弃这份未保存的草稿。',true);
   const r=getApi()?.captureRoomPhoto?.({pose});if(!r?.ok){say(r?.message||'房间还没准备好拍照',true);return;}if(photoImage)photoDraft=null;photoImage=r.image;photoRoomId=currentPhotoRoom();if(!storePhotoDraft())say('这张照片暂时只留在本页，请保存到相册或下载后再离开。',true);render();});

  const savedDrafts=photoDrafts(photoScope),otherDrafts=savedDrafts.filter(draft=>draft.id!==photoDraft?.id);
  if(savedDrafts.length){
   const list=el('details',null,controls,'life-draft-inventory');
   el('summary','本机本层草稿 '+savedDrafts.length+' 张 · 管理',list);
   for(const draft of savedDrafts){
    const item=el('div',null,list,'life-actions');
    el('small',draft.title+' · '+new Date(draft.updatedAt).toLocaleString('zh-CN'),item);
    button(item,'移除本机副本',()=>{
      if(!confirm('仅移除本机这张草稿？不影响相册。'))return;
      if(clearPhotoDraft(photoScope,draft.id,draft))render();
    });
   }
  }
  if(otherDrafts.length){
   const picker=select(controls,'其他本机草稿',[['','选择另一个作品'],...otherDrafts.map(draft=>[draft.id,draft.title||'未命名明信片'])],'');
   picker.disabled=photoQuota;
   picker.dataset.photoDraftPicker='true';
   picker.addEventListener('change',()=>{
    if(!picker.value||photoQuota)return;
    const draft=storedPhotoDraft(photoScope,picker.value);
    if(!draft){say('这张草稿已在其他页面处理，列表已更新。');render();return;}
    usePhotoDraft(currentPhotoRoom(),draft);
    rememberPhotoSelection(photoScope,draft.id);
    render();
   },{signal:renderEvents.signal});
  }
  const titleInput=field(controls,'作品标题',photoTitle,26),captionInput=field(controls,'一句话',caption,40);titleInput.addEventListener('input',()=>{photoTitle=titleInput.value;editPhoto();},{signal:renderEvents.signal});captionInput.addEventListener('input',()=>{caption=captionInput.value;editPhoto();},{signal:renderEvents.signal});
  if(allowHouseholdPractice){
   const picker=select(controls,'双语短句',[['','自己写一句'],...LIFE_PHOTO_PHRASES.map(phrase=>[phrase.id,phrase.chinese])],phraseId);
   const example=el('div',null,controls,'life-photo-language');
   const english=el('p','',example);english.lang='en';
   const chinese=el('p','',example);
   button(example,'听这句英文',playPhotoPhrase);
   function showPhrase(){
    const phrase=lifePhotoPhrase(phraseId);
    example.hidden=!phrase;
    captionInput.parentElement.hidden=!!phrase;
    english.textContent=phrase?.english||'';chinese.textContent=phrase?.chinese||'';
   }
   picker.addEventListener('change',()=>{stopPhraseAudio();phraseId=picker.value;showPhrase();editPhoto();},{signal:renderEvents.signal});
   showPhrase();
  }
  const border=select(controls,'边框',[['cream','奶油'],['forest','森林'],['stars','星空'],['candy','糖果']],frame),decor=select(controls,'照片贴纸',[['⭐','星星'],['🌸','小花'],['🎀','蝴蝶结'],['🍓','草莓'],['','不贴']],sticker),crop=select(controls,'照片缩放',[[1,'完整画面'],[1.2,'放大1.2倍'],[1.5,'放大1.5倍']],zoom);
  for(const input of [border,decor,crop])input.addEventListener('change',()=>{frame=border.value;sticker=decor.value;zoom=Number(crop.value);editPhoto();},{signal:renderEvents.signal});
  const row=el('div',null,controls,'life-actions');
  photoDraftNote=el('p','',controls,'life-help');photoDraftNote.setAttribute('role','status');
  const saveLocal=button(controls,'重新保存本机草稿',()=>{
   if(!storePhotoDraft())return say('本机仍未保存，可以先下载或保存到私人相册。',true);
   render();say('本机草稿已保存。');
   panel.querySelector('.life-photo-controls input')?.focus({preventScroll:true});
  });
  saveLocal.dataset.saveLocalPhoto='true';
  updatePhotoDraftNote();

  if((photos?.length??0)>=8){
   el('p','相册已满（8/8）。可以先下载明信片，或整理相册腾出一个位置。',controls,'life-help');
   button(controls,'打开相册整理',()=>{photoMode='album';body.scrollTop=0;render();});
  }
  button(row,'保存到相册',()=>{
   if(!photoImage)return say('先拍一张照片吧',true);
   if(!photoTitle.trim())return say('请填写作品标题，再保存到相册。',true);
   const action={type:'photo-save',title:photoTitle,...(phraseId?{phraseId}:{})},room=photoRoomId,scope=photoScope;
   const options={
    roomId:room,receipt:null,
    hasLocalCopy:()=>!photoQuota,
    rememberReceipt(receipt){
     if(disposed||scope!==photoScope||photoDraft?.id!==action.draftId)return false;
     storePhotoDraft({receipt});
     // A full device can still retry this receipt from the current editor.
     return photoDraft?.id===action.draftId&&photoDraft.receipt===receipt;
    },
   };
   return perform(action,async()=>{
    const signature=JSON.stringify(photoEditor());
    const image=photoDraft?.signature===signature&&photoDraft.source===photoImage&&photoDraft.jpeg
      ||photoJpeg(await photoSnapshot());
    if(disposed||scope!==photoScope||room!==currentPhotoRoom())throw new Error('楼层已切换，请回到拍摄时的楼层再保存');
    storePhotoDraft({jpeg:image});
    if(!photoDraft?.id||photoDraft.jpeg!==image)throw new Error('拍摄的照片暂未准备好，可以先下载明信片。');
    action.image=image;action.draftId=photoDraft.id;options.receipt=photoDraft.receipt;
   },{photoDraft:options,afterSave:()=>clearPhotoDraft(scope,action.draftId)});
  });
  if(photoImage)button(row,'放弃草稿',()=>{
   if(!confirm('放弃这张本机明信片草稿？'))return;
   if(!clearPhotoDraft(photoScope,photoDraft?.id))return;
   say('本机明信片草稿已清除。');render();
  });
  button(row,'下载明信片',async()=>{
   if(!photoImage)return say('先拍一张照片吧',true);
   const title=photoTitle;
   try{await download(photoJpeg(await photoSnapshot()),title,true);}catch(error){say(error.message,true);}
  });
  if(photoImage)void paint();else{editorCanvas.width=960;editorCanvas.height=600;const c=editorCanvas.getContext('2d');c.fillStyle='#f3eddf';c.fillRect(0,0,960,600);c.fillStyle='#7d8c6c';c.font='30px system-ui';c.textAlign='center';c.fillText('先给你的房间拍一张照片吧',480,300);}
 }
 async function download(image,name,draft=false){try{const result=await exportLifePhoto({image,title:name,doc,draft});say(result.message);}catch(error){say(error.message,true);}}
 body.addEventListener('scroll',maybeLoadGallery,{...listen,passive:true});
 function expireGallery(){
  if(active!=='gallery'||!gallery?.posts?.size)return;
  const now=win.performance.now();
  let changed=false;
  for(const [id,post]of gallery.posts){
   if(!Number.isFinite(post.visibleUntil)||now<post.visibleUntil)continue;
   gallery.posts.delete(id);hiddenPosts.delete(id);
   gallery.expired=changed=true;
  }
  if(!changed)return;
  for(const row of body.querySelectorAll('[data-gallery-post]')){
   if(gallery.posts.has(row.dataset.galleryPost))continue;
   if(row.contains(doc.activeElement))exit.focus({preventScroll:true});
   row.remove();
  }
  updateGalleryTail();maybeLoadGallery();
 }
 function tick(){if(!opened||!data||doc.hidden)return;expireGallery();const current=data.serverNow+(win.performance.now()-(data._receivedAt??win.performance.now()));adventureView?.tick?.(current);for(const timer of body.querySelectorAll('[data-life-ready-at]')){const seconds=Math.max(0,Math.ceil((Number(timer.dataset.lifeReadyAt)-current)/1000));timer.textContent=seconds?'约 '+Math.floor(seconds/60)+'分'+seconds%60+'秒后成熟':'已经成熟，可以收获啦';}}
 const timer=win.setInterval(tick,1000);const received=value=>{value._receivedAt=win.performance.now();return value;};
 function practiceInRoom(kind){
  const api=getApi();
  if(api?.hasHouseholdPractice?.(kind)!==true)return say('这间小屋暂时没有相应的物品，可以继续在示范场景练习。',true);
  if(close()===false)return;
  if(api.previewHouseholdPractice?.(kind)!==true){
   openLesson(chosenLesson);
   say('刚才没有在小屋播放这个动作，可以留在示范场景。',true);
  }
 }
 function openLessonPostcard(id){photoMode='capture';return open('photo',id);}
 function openLesson(activity){
  if(disposed||busy||lessonView?.canLeave?.()===false)return;
  const wasOpened=opened;
  if(!wasOpened)returnFocus=doc.activeElement;
  const age=getApi()?.getCompanion?.()?.companion?.ageMode;
  chosenLesson=isRoomLesson(activity)?activity:(chosenLesson||(age==='junior'?'garden-junior':'garden'));
  ++loadGeneration;
  opened=true;
  active='lesson';body.scrollTop=0;shade.hidden=false;pause(true);
  render();
  exit.focus({preventScroll:true});
 }
 async function open(tab='home',preferredPhrase){
  if(tab==='lesson')return openLesson();
  if(disposed||lessonView?.canLeave?.()===false)return;restorePreparation();const serial=++loadGeneration;active=TABS.some(x=>x[0]===tab)?tab:'home';body.scrollTop=0;resetGallery();data=null;const hadRoomBeforeLoad=active==='photo'&&currentPhotoRoom();if(hadRoomBeforeLoad)syncPhotoContext(preferredPhrase);sub=active==='kitchen'?'recipes':'plots';returnFocus=doc.activeElement;opened=true;shade.hidden=false;pause(true);exit.focus();render();say('正在同步房间和生活记录…');
  try{const refreshed=await client.refresh({album:active==='photo'});if(disposed||serial!==loadGeneration)return;data=received(refreshed);if(active==='photo')syncPhotoContext(hadRoomBeforeLoad?null:preferredPhrase);render();say(active==='photo'?'已连接私人相册':'生活进度已连接；材料与奖励会自动保存');}catch(error){if(!disposed&&serial===loadGeneration){if(active==='photo'&&photoImage&&photoScope){render();say(photoQuota?'暂时连不上相册。照片还在本页，可以先下载。':'暂时连不上相册。可以继续编辑或下载本机草稿。',true);return;}const reason=friendlyFailure(error);say(reason,true);body.replaceChildren();const n=card('暂时没有打开',reason);button(n,'重新连接',()=>open(active));}}
 }
 function close(){if(disposed)return;if(busy)return say('正在保存，请稍等一下');if(lessonView?.canLeave?.()===false)return false;opened=false;renderEvents.abort();lessonView?.dispose();lessonView=null;stage?.dispose();stage=null;adventureView?.dispose();adventureView=null;craftView?.dispose();craftView=null;stopPhraseAudio();++loadGeneration;shade.hidden=true;photoGeneration++;
  resetGallery();galleryTail=null;toolbar.replaceChildren();body.replaceChildren();data=null;
  pause(false);returnFocus?.focus?.({preventScroll:true});}
 exit.addEventListener('click',close,listen);shade.addEventListener('keydown',event=>{if(event.defaultPrevented||typingCandidate(event))return;if(event.key==='Escape'){event.preventDefault();close();}if(event.key==='Tab'){const all=[...panel.querySelectorAll('button,input,select,[tabindex="0"]')].filter(x=>!x.disabled&&x.getClientRects().length);if(!all.length)return;const first=all[0],last=all.at(-1);if(event.shiftKey&&doc.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&doc.activeElement===last){event.preventDefault();first.focus();}}},listen);
 doc.addEventListener('pet-room-interaction',event=>{const {type,detail}=event.detail||{};if(type!=='furniture-trial-end'||detail?.mode!=='craft'||detail.sku!==previewReturn)return;previewReturn=null;if(detail.reason==='return'&&!disposed){void open('craft').then(()=>{if(disposed||!opened||active!=='craft')return;const card=[...body.querySelectorAll('[data-blueprint]')].find(n=>n.dataset.blueprint===detail.sku);card?.scrollIntoView({block:'nearest'});card?.querySelector('button')?.focus({preventScroll:true});});}}, {...listen,capture:true});
 doc.addEventListener('visibilitychange',()=>{
  if(doc.hidden)stopPhraseAudio();else tick();
  if(!opened||active!=='gallery')return;
  if(doc.hidden)refreshGallery();
  else maybeLoadGallery();
 },listen);
 win.addEventListener('resize',maybeLoadGallery,listen);
 return {open,openLesson,close,get opened(){return opened;},dispose(){if(disposed)return;const wasOpened=opened;disposed=true;opened=false;heldPhotos.clear();++loadGeneration;++photoGeneration;renderEvents.abort();lessonView?.dispose();lessonView=null;stage?.dispose();stage=null;adventureView?.dispose();adventureView=null;craftView?.dispose();craftView=null;stopPhraseAudio();events.abort();win.clearInterval(timer);shade.remove();if(wasOpened)pause(false);}};
}
