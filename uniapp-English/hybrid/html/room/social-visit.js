import {mountPetHouse} from './pet-house.js';
import {createEconomy} from './economy.mjs';
import {defaultCompanion} from './companion-state.mjs';
import {giftProduct} from './gift-catalog.mjs';
import {createRequestId} from './request-id.mjs';
import {createVisibleTicker} from './visible-ticker.mjs';
import {visitAction,postVisit,createVisitSnapshotGate,applyVisitSnapshot} from './visit-sync.mjs';

/** Render public decoration in memory. The owner's storage and save endpoint never enter this view. */
export async function openFriendVisit({client,id,doc=document,onClose=()=>{},isActive=()=>true,signal}){
 const win=doc.defaultView,returnFocus=doc.activeElement;const entering=new win.AbortController();
 const cancelEntry=()=>entering.abort();
 signal?.addEventListener('abort',cancelEntry,{once:true});
 const timeout=win.setTimeout(cancelEntry,10000);
 let data;
 try{data=await client.visit(id,{signal:entering.signal});}
 catch(error){if(entering.signal.aborted&&!signal?.aborted)throw new Error('连接朋友家较慢，已返回邀请页，可以重试。');throw error;}
 finally{win.clearTimeout(timeout);signal?.removeEventListener('abort',cancelEntry);}if(signal?.aborted||!isActive())throw new Error('参观已取消');
 if(!Array.isArray(data.floors)||!data.floors.length)throw new Error('这间小屋暂时没有可以参观的楼层');
 const overlay=doc.createElement('section');overlay.className='social-visit';overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label','好友房间参观');
 const title=doc.createElement('strong'),status=doc.createElement('span'),floors=doc.createElement('nav'),stage=doc.createElement('div'),controls=doc.createElement('div');
 function iconButton(label,path){const button=doc.createElement('button');button.type='button';button.setAttribute('aria-label',label);button.title=label;const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg'),shape=doc.createElementNS(svg.namespaceURI,'path');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');shape.setAttribute('d',path);svg.append(shape);button.append(svg);controls.append(button);return button;}
 const back=iconButton('返回我的小屋','M10 6 4 12l6 6M4 12h10a6 6 0 0 1 6 6'),floorToggle=iconButton('切换参观楼层','m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5');
 const greet=iconButton('和主人打招呼','M20 11.5a7.5 7.5 0 0 1-8 7.5 9 9 0 0 1-2.8-.4L5 20l1.3-3.6A7 7 0 0 1 4 11.5 7.5 7.5 0 0 1 12 4a7.5 7.5 0 0 1 8 7.5Z');
 greet.className='social-visit-greet';greet.setAttribute('aria-disabled','true');const greetText=doc.createElement('span');greetText.textContent='打招呼';greet.append(greetText);
 const endInteraction=iconButton('结束互动','M7 7h10v10H7Z');
 const hostCard=doc.createElement('div'),hostMessage=doc.createElement('span'),follow=doc.createElement('button');
 hostCard.className='social-visit-host-floor';hostCard.hidden=true;hostMessage.setAttribute('role','status');follow.type='button';follow.textContent='去主人所在楼层';hostCard.append(hostMessage,follow);
 const retry=doc.createElement('button');retry.type='button';retry.textContent='重新打开这一层';retry.hidden=true;hostCard.append(retry);
 let failedFloor=null,retryMessage='';
 title.className='social-visit-title';title.textContent=data.host.name+' 的家 · 好友参观';status.className='social-visit-status';status.setAttribute('role','status');stage.className='social-visit-stage';controls.className='social-visit-controls';controls.setAttribute('aria-label','参观控制');floors.className='social-visit-floors';floors.setAttribute('aria-label','参观楼层');floors.hidden=true;floorToggle.setAttribute('aria-expanded','false');endInteraction.hidden=true;overlay.append(title,stage,status,hostCard,floors,controls);doc.body.append(overlay);back.focus({preventScroll:true});
 let noticeUntil=0;
 let lastShownGreeting;
 function announce(text,notice=false){
  if(!notice&&Date.now()<noticeUntil)return;
  noticeUntil=notice?Date.now()+6000:0;
  if(status.textContent!==text)status.textContent=text;
  if(status.dataset.notice!==String(notice))status.dataset.notice=String(notice);
 }
 function toggleFloors(show){
  const restoreFocus=!show&&floors.contains(doc.activeElement);
  floors.hidden=!show;floorToggle.setAttribute('aria-expanded',String(show));refreshControls();
  if(restoreFocus)floorToggle.focus({preventScroll:true});
 }
 let mounted=null,closed=false,connected=false,renderGeneration=0,checking=null,acting=null,refreshing=null,following=null,activeFloor=null,sequence=0,requestSequence=0,lastGood=Date.now(),sessionGeneration=null,snapshot=null,homeRevision=data.homeRevision;
 const sessionId=createRequestId(win.crypto).replaceAll('-',''),gate=createVisitSnapshotGate();
 let announced=false;
 function presence(active,options={},followHost=false){
  if(!active&&!announced)return Promise.resolve();
  // A hidden page may emit visibilitychange, pagehide and disposal together.
  // Mark the join before awaiting it so an interrupted first join still leaves.
  announced=active;
  return postVisit(client,'visit-presence',{id,sessionId,sequence:++sequence,active,...(activeFloor?{roomId:activeFloor.id}:{}),...(active&&sessionGeneration===null?{join:true}:{}),...(followHost?{followHost:true,generation:sessionGeneration}:{})},options);
 }
 const cancelCheck=()=>{if(checking){win.clearTimeout(checking.timeout);checking.controller.abort();checking=null;}};
 const cancelAction=()=>{acting?.controller.abort();acting=null;};
 const cancelRefresh=()=>{if(refreshing){win.clearTimeout(refreshing.timeout);refreshing.controller.abort();refreshing=null;}};
 const cancelFollow=()=>{following?.controller.abort();following=null;};
 const selfAction=()=>snapshot?.visitors?.find(row=>row.publicId===client.identity?.publicId)?.action;
 const hostHere=()=>!!snapshot?.owner&&(!snapshot.owner.roomId||snapshot.owner.roomId===activeFloor?.id);
 const hostBusy=()=>hostHere()&&!!snapshot.owner.busy;
 const hostDestination=()=>connected&&snapshot?.hostFloor&&data.floors.find(floor=>floor.id===snapshot.hostFloor.roomId&&floor.id!==activeFloor?.id);
 function setFlag(node,key,value){if(node[key]!==value)node[key]=value;}
 function refreshControls(){
  const destination=hostDestination(),away=connected&&snapshot?.hostFloor===null,busy=hostBusy();
  const ended=!selfAction(),unavailable=String(!connected||!hostHere()||busy||!!acting||!!following);
  setFlag(endInteraction,'hidden',ended);setFlag(endInteraction,'disabled',ended||!!acting||!!following);
  if(greet.getAttribute('aria-disabled')!==unavailable)greet.setAttribute('aria-disabled',unavailable);
  setFlag(retry,'hidden',!failedFloor);setFlag(retry,'disabled',!!refreshing);
  setFlag(hostCard,'hidden',!floors.hidden||(!failedFloor&&!destination&&!away&&!busy));setFlag(follow,'hidden',!destination);setFlag(follow,'disabled',!!following||!!acting);
  if(failedFloor){
   const message=refreshing?'正在确认参观邀请…':retryMessage;
   if(hostMessage.textContent!==message)hostMessage.textContent=message;
   return;
  }
  const message=following?'正在确认主人所在楼层…':destination?'主人在 '+(destination.floor+1)+' 楼。':busy?'主人正在忙，可以先逛逛，等会儿再打招呼。':'暂时找不到主人，可以先逛逛。';
  if(hostMessage.textContent!==message)hostMessage.textContent=message;
 }
 const clearActors=()=>{connected=false;snapshot=null;mounted?.api?.setVisitInteractionTransport?.(null);applyVisitSnapshot(mounted?.api,{visitors:[],owner:null});refreshControls();};
 const hide=()=>{cancelCheck();cancelAction();cancelRefresh();cancelFollow();clearActors();void presence(false,{keepalive:true}).catch(()=>{});};
 const current=(serial,floor)=>!closed&&!doc.hidden&&renderGeneration===serial&&activeFloor===floor;
 function receive(value,request){
  if(!gate.accept(value,request))return false;
  if(value.generation!==undefined)sessionGeneration=value.generation;snapshot=value;
  applyVisitSnapshot(mounted?.api,value,{roomId:activeFloor?.id});
  if(value.homeRevision!==undefined){if(homeRevision===undefined)homeRevision=value.homeRevision;else if(value.homeRevision!==homeRevision)void refreshHome();}
  refreshControls();return true;
 }
 function connect(){mounted?.api?.setVisitInteractionTransport?.(interact,{role:'guest',selfPublicId:client.identity?.publicId});connected=true;refreshControls();}
 const close=async(leave=true,message='')=>{
  if(closed)return;closed=true;renderGeneration++;cancelCheck();cancelAction();cancelRefresh();cancelFollow();unsubscribe?.();ticker.dispose();win.removeEventListener('pagehide',hide);doc.removeEventListener('keydown',visitKeydown);signal?.removeEventListener('abort',abortVisit);clearActors();void presence(false,{keepalive:true}).catch(()=>{});mounted?.dispose();overlay.remove();onClose(message);
  if(returnFocus?.isConnected&&!returnFocus.closest('[hidden], [inert]'))returnFocus.focus({preventScroll:true});
  if(leave)try{await client.post('invitation',{id,action:'leave'});}catch{if(isActive())onClose('已经回家，邀请状态暂未确认。请打开参观邀请核对。');}
 };
 const closeUnavailable=()=>close(false,'参观已结束，已回到自己的小屋。');
 const abortVisit=()=>void close(false);signal?.addEventListener('abort',abortVisit,{once:true});win.addEventListener('pagehide',hide);
 back.onclick=()=>void close();floorToggle.onclick=()=>toggleFloors(floors.hidden);endInteraction.onclick=()=>void interact({type:'cancel'}).catch(()=>{});
 greet.onclick=()=>{if(connected&&hostHere()&&!hostBusy()&&!acting&&!following&&!closed&&!doc.hidden)void mounted?.api?.greetOwnerPet?.();};
 follow.onclick=()=>void followHostFloor();
 retry.onclick=()=>void retryFloor();
 overlay.addEventListener('pointerdown',event=>{if(!floors.contains(event.target)&&!controls.contains(event.target))toggleFloors(false);});
 function visitKeydown(event){
  if(event.key==='Escape'){
   event.stopPropagation();
   if(!floors.hidden){toggleFloors(false);floorToggle.focus({preventScroll:true});}else void close();
  }
  if(event.key!=='Tab')return;
  const focusable=[...overlay.querySelectorAll('button:not(:disabled), [tabindex="0"]')].filter(node=>!node.closest('[hidden], [inert]')&&node.getClientRects().length);
  const first=focusable[0],last=focusable.at(-1);
  const active=doc.activeElement;
  if(!focusable.includes(active)||(event.shiftKey?active===first:active===last)){
   event.preventDefault();
   (event.shiftKey?last:first)?.focus({preventScroll:true});
  }
 }
 doc.addEventListener('keydown',visitKeydown);
 async function render(floor,{joined=false}={}){
  if(closed||signal?.aborted||!isActive())return;
  failedFloor=null;
  const serial=++renderGeneration;cancelCheck();cancelAction();cancelRefresh();cancelFollow();clearActors();activeFloor=null;if(!joined)void presence(false).catch(()=>{});mounted?.dispose();mounted=null;stage.replaceChildren();toggleFloors(false);announce('正在打开 '+floor.name+'…',true);
  for(const button of floors.children)button.setAttribute('aria-pressed',String(button.dataset.roomId===floor.id));
  try{
  const key='friend-visit',baseline=createEconomy({storageAdapter:null}).getState(),account=JSON.parse(JSON.stringify(baseline));
  for(const name of ['valid','writable','error','catalog','tiers','nextTier','pets'])delete account[name];
  const layout=floor.scene.layout,placed=[...new Set([...Object.keys(layout?.furniture||{}).filter(name=>name.startsWith('shop-')).map(name=>name.slice(5)),...(Array.isArray(floor.scene.displayedItems)?floor.scene.displayedItems:[])])];
  account.owned=[...new Set([...placed,...(floor.scene.appearance.flooring?[floor.scene.appearance.flooring]:[])])];account.petOwned=[data.activePet];account.activePet=data.activePet;
  account.roomLevel=floor.scene.roomLevel;account.maxRoomLevel=floor.scene.roomLevel;account.layout=layout;account.layouts=layout?{[String(floor.scene.roomLevel)]:layout}:{};account.stored=floor.scene.stored;account.appearance=floor.scene.appearance;
  const rewards=placed.map(sku=>giftProduct(sku)).filter(Boolean).map(gift=>({id:gift.rewardId,kind:gift.giftKind,name:gift.name,at:null,expiresAt:null}));
  const companion={...defaultCompanion(),...floor.decoration,rewards,roomName:floor.name,petName:data.host.name+'的伙伴',tourDone:true,sound:{muted:true,volume:'quiet'},photos:[]};
  const values=new Map([[key+'-account-v1',JSON.stringify(account)],[key+'-companion-v1',JSON.stringify(companion)],...(layout?[[key,JSON.stringify(layout)]]:[])]);
  const adapter={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
  function onRoomEvent(type,detail){
   if(type!=='visit-greeting-confirmed'||!current(serial,floor)||detail.actionId===lastShownGreeting)return;
   lastShownGreeting=detail.actionId;
   announce('主人向你点点头，打招呼成功啦。',true);
  }
   const next=mountPetHouse({container:stage,storageKey:key,storageAdapter:adapter,quality:'auto',panels:false,controls:false,styles:true,demo:false,bridge:false,onEvent:onRoomEvent,visitMode:{role:'guest',roomId:floor.id,selfPublicId:client.identity?.publicId,ownerPublicId:data.host.publicId}});
   stage.querySelector('canvas[data-room-control="room"]')?.setAttribute('aria-label','好友房间。双指缩放视野。点家具可以互动，也可以用下方的打招呼按钮向主人问好。');
   mounted=next;await next.ready;if(serial!==renderGeneration||closed){next.dispose();return;}activeFloor=floor;applyVisitSnapshot(next.api,{owner:null,visitors:[]});noticeUntil=0;announce('正在参观 '+floor.name+' · 点击宠物或家具可以互动');await check();
  }
  catch{
   if(serial!==renderGeneration||closed)return;
   mounted?.dispose();mounted=null;stage.replaceChildren();activeFloor=null;
   void presence(false).catch(()=>{});
   failedFloor=floor;retryMessage='这一层暂时没打开，可以重试或先回家。';
   noticeUntil=0;announce('');refreshControls();
  }
 }
 async function retryFloor(){
  if(!failedFloor||refreshing||closed||doc.hidden||signal?.aborted||!isActive())return;
  const attempt={controller:new win.AbortController(),serial:renderGeneration,floor:failedFloor};
  const valid=()=>!closed&&!doc.hidden&&!signal?.aborted&&isActive()&&refreshing===attempt&&
    attempt.serial===renderGeneration&&failedFloor===attempt.floor;
  attempt.timeout=win.setTimeout(()=>attempt.controller.abort(),10000);
  refreshing=attempt;refreshControls();
  try{
   // The owner may have ended the visit or changed the floor during a failed mount.
   const latest=await client.visit(id,{signal:attempt.controller.signal});
   if(!valid())return;
   if(attempt.controller.signal.aborted)throw Error('timeout');
   if(!Array.isArray(latest?.floors)||!latest.floors.length||!latest.host)return void closeUnavailable();
   const floor=latest.floors.find(f=>f.id===attempt.floor.id)||latest.floors[0];
   data=latest;homeRevision=latest.homeRevision;paintFloors();
   title.textContent=data.host.name+' 的家 · 好友参观';
   win.clearTimeout(attempt.timeout);refreshing=null;
   if(doc.activeElement===retry||doc.activeElement===doc.body)back.focus({preventScroll:true});
   await render(floor);
  }catch(error){
   if(!valid())return;
   if([401,403,404,410].includes(error?.status))return void closeUnavailable();
   retryMessage='暂时没连上朋友的小屋，请稍后重试。';
  }finally{
   win.clearTimeout(attempt.timeout);
   if(refreshing===attempt){refreshing=null;refreshControls();}
  }
 }
 async function followHostFloor(){
  if(!hostDestination()||following||acting||closed||doc.hidden||sessionGeneration===null)return;
  cancelCheck();cancelRefresh();
  const attempt={controller:new win.AbortController(),serial:renderGeneration,floor:activeFloor,request:++requestSequence};following=attempt;refreshControls();
  const valid=()=>current(attempt.serial,attempt.floor)&&following===attempt;
  const timeout=win.setTimeout(()=>attempt.controller.abort(),10000);
  try{
   const value=await presence(true,{signal:attempt.controller.signal},true);
   if(!valid())return;
   if(!value.followedRoomId||value.followedRoomId===attempt.floor.id){receive(value,attempt.request);lastGood=Date.now();if(hostHere())greet.focus();return;}
   let floor=data.floors.find(candidate=>candidate.id===value.followedRoomId);
   if(!floor||value.homeRevision!==homeRevision){
    const latest=await client.visit(id,{signal:attempt.controller.signal});if(!valid())return;
    floor=latest.floors?.find(candidate=>candidate.id===value.followedRoomId);
    if(!floor)throw new Error('暂时没有可以前往的楼层，请稍后再试');
    data=latest;homeRevision=latest.homeRevision;paintFloors();
   }
   sessionGeneration=value.generation;following=null;await render(floor,{joined:true});
   if(!closed&&activeFloor===floor)greet.focus();
  }catch(error){if(valid()){clearActors();announce(error.message||'暂时无法前往，请稍后重试',true);if([401,403,404].includes(error.status))void closeUnavailable();}}
  finally{win.clearTimeout(timeout);if(following===attempt){following=null;refreshControls();}}
 }
 function paintFloors(){floors.replaceChildren();floorToggle.hidden=data.floors.length<2;for(const floor of data.floors){const button=doc.createElement('button');button.type='button';button.dataset.roomId=floor.id;button.textContent=(floor.floor+1)+' 楼 · '+floor.name;button.setAttribute('aria-pressed',String(activeFloor?.id===floor.id));button.onclick=()=>void render(floor);floors.append(button);}}
 async function refreshHome(){
  if(refreshing||closed||doc.hidden||!activeFloor)return;
  const attempt={controller:new win.AbortController(),serial:renderGeneration,floor:activeFloor};refreshing=attempt;attempt.timeout=win.setTimeout(()=>attempt.controller.abort(),10000);
  try{const next=await client.visit(id,{signal:attempt.controller.signal});if(!current(attempt.serial,attempt.floor)||refreshing!==attempt)return;if(!Array.isArray(next.floors)||!next.floors.length)throw new Error('主人的房间正在调整，请稍后再来');
   const nextFloor=next.floors.find(floor=>floor.id===attempt.floor.id)||next.floors[0],changed=JSON.stringify(nextFloor)!==JSON.stringify(attempt.floor);data=next;homeRevision=next.homeRevision??snapshot?.homeRevision;title.textContent=data.host.name+' 的家 · 好友参观';paintFloors();
   if(changed){win.clearTimeout(attempt.timeout);refreshing=null;await render(nextFloor);}
  }catch(error){if(current(attempt.serial,attempt.floor)&&refreshing===attempt){if([401,403,404].includes(error.status))void closeUnavailable();else announce(error.message||'主人的新布置还在同步，请稍等',true);}}
  finally{win.clearTimeout(attempt.timeout);if(refreshing===attempt)refreshing=null;}
 }
 paintFloors();
 async function interact(intent){
  if(closed||doc.hidden||!activeFloor||sessionGeneration===null)throw new Error('正在连接朋友的小屋，请稍等');
  if(intent.type==='greet'&&!hostHere())throw new Error('主人暂时不在这一层，可以先逛逛。');
  if(intent.type==='greet'&&hostBusy())throw new Error('主人正在忙，等一会儿再打招呼吧。');
  if(acting&&intent.type!=='cancel')throw new Error('上一个互动还在同步，请稍等');
  const previous=selfAction();
  if(intent.type!=='cancel'&&previous){const floor=activeFloor,serial=renderGeneration,cancelled=await interact({type:'cancel',actionId:previous.id});if(!current(serial,floor))throw new Error('这次互动已取消');if(intent.type==='furniture'&&previous.targetId===intent.targetId)return cancelled;}
  if(intent.type==='cancel')cancelAction();
  const attempt={controller:new win.AbortController(),floor:activeFloor,serial:renderGeneration,request:++requestSequence};acting=attempt;refreshControls();
  const timeout=win.setTimeout(()=>attempt.controller.abort(),10000);
  try{
   const action=visitAction(intent);if(action.type==='cancel'&&!action.actionId){const actionId=selfAction()?.id;if(actionId)action.actionId=actionId;}
   const value=await postVisit(client,'visit-action',{id,sessionId,generation:sessionGeneration,requestId:createRequestId(win.crypto),roomId:attempt.floor.id,action},{signal:attempt.controller.signal});
   if(!current(attempt.serial,attempt.floor)||acting!==attempt)throw new Error('这次互动已取消');
   // The 3D interaction consumes this result too. Keep it on the same accepted snapshot as the controls.
   receive(value,attempt.request);lastGood=Date.now();announce(intent.type==='greet'?'正在和朋友打招呼':'正在参观 '+attempt.floor.name+' · 点击家具可以互动');return snapshot;
  }catch(error){
   if(current(attempt.serial,attempt.floor)&&acting===attempt){
    if(attempt.controller.signal.aborted){error=new Error('暂时没收到互动结果，正在同步小屋状态…');void check();}
    announce(error.message||'互动暂时没连上，请重试',true);
    if(error.code==='VISIT_OWNER_OFFLINE'&&intent.type==='greet')void check();
    if([401,403,404].includes(error.status))void closeUnavailable();
   }
   throw error;
  }finally{win.clearTimeout(timeout);if(acting===attempt){acting=null;refreshControls();}}
 }
 async function check(){
  if(closed||checking||following||doc.hidden||!activeFloor)return;
  const attempt={controller:new win.AbortController(),floor:activeFloor,serial:renderGeneration,request:++requestSequence};checking=attempt;attempt.timeout=win.setTimeout(()=>attempt.controller.abort(),10000);
  const valid=()=>current(attempt.serial,attempt.floor)&&checking===attempt;
  try{const value=await presence(true,{signal:attempt.controller.signal});if(!valid())return;receive(value,attempt.request);connect();lastGood=Date.now();announce('正在参观 '+attempt.floor.name+(hostHere()?' · 主人可以看到你来访':' · 点击家具可以互动'));}
  catch(error){if(!valid())return;if([401,403,404,409].includes(error.status))await closeUnavailable();else if(Date.now()-lastGood>20000)await close(false,'参观连接中断，已回到自己的小屋。');else{clearActors();announce('连接稍慢，正在重新同步来访状态…',true);}}
  finally{win.clearTimeout(attempt.timeout);if(checking===attempt)checking=null;}
 }
 const unsubscribe=client.subscribe?.(doc,()=>void check());
 const ticker=createVisibleTicker({doc,interval:3000,onTick:()=>void check(),onHidden:hide,onVisible:()=>{
  // Background time is not a failed connection attempt.
  lastGood=Date.now();void check();
 }});
 await render(data.floors[0]);return {close};
}
