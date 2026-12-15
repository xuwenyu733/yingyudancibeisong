const ICON_PATHS = {
  shop: 'M4 11v8a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19v-8M3 8l2.5-4h13L21 8v1a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0V8zM9 9l1-5m5 5-1-5M10 20.5V15h4v5.5',
  storage: 'M4 9h16v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V9Zm-1-5h18v5H3zM10 13h4',
  decorate: 'm5 17 10-10 3 3-10 10H5v-3Zm8-8 3 3M4 4v6m-3-3h6M19 3v4m-2-2h4',
  life: 'M12 21v-8M12 16C6 16 4 13 4 7c5 0 8 3 8 9Zm0-3c0-6 3-9 8-9 0 6-3 9-8 9Z',
  friends: 'M15 20v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m17-11v6m-3-3h6M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z',
  play: 'M10 12V5.5a1.6 1.6 0 0 1 3.2 0V11l5.5.9c1.3.2 2 1.2 1.8 2.5l-1 5.3a2 2 0 0 1-2 1.6H11a3 3 0 0 1-2.2-1L4 14.8c-1-1.2.5-3.3 2.1-2.4L10 15v-3ZM4.5 6h1.8M6 2.1l1.5 1M17.5 2l-1.1 1.4M17 6h2',
  resetView: 'M3.5 11.5 12 4l8.5 7.5M5.8 10.5V19a1 1 0 0 0 1 1H10v-6h4v6h3.2a1 1 0 0 0 1-1v-8.5',
  findPet: 'M5.2 10.2c.7 1.8.2 3.1-1 3.1S2 12 1.8 10.8c-.8-3.4 2-4.1 3.4-.6ZM8.6 3.2C11 3.2 12 9.4 9 9.4S5.8 3.2 8.6 3.2Zm6.8 0c2.8 0 2.6 6.2-.4 6.2s-2-6.2.4-6.2Zm3.4 7c1.4-3.5 4.2-2.8 3.4.6-.2 1.2-1.2 2.5-2.4 2.5s-1.7-1.3-1-3.1ZM12 11c-2.8 0-3.8 2.8-5.6 4.7-2.4 2.5-1 5.6 2.1 5.1 2.4-.4 3.2-1.4 6.8 0 3.2 1.1 5.1-2.5 2.4-5.1C15.5 13.6 15 11 12 11Z',
  pets: 'M4 12V4l5 3a13 13 0 0 1 6 0l5-3v8c1 4-1 8-8 8s-9-4-8-8Zm5 0v1m6-1v1m-4 3h2',
  floors: 'm12 3 10 5-10 5L2 8l10-5ZM3 12l9 4.5 9-4.5M3 16l9 4.5 9-4.5',
  draw: 'm9 15 9-11a2 2 0 0 1 3 3L11 17M3 20c4 0 1-6 5-6a3 3 0 0 1 2 6c-2 1-5 1-7 0Z',
  book: 'M12 7C9 5 6 4 2 5v14c4-1 7 0 10 2 3-2 6-3 10-2V5c-4-1-7 0-10 2Zm0 0v14',
  design: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v4h4v3m0-7v.1M14 21h.1',
  study: 'm2 8 10-5 10 5-10 5L2 8Zm4 3v5q6 5 12 0v-5m4-3v8',
  backup: 'M8 18v2m8-2v2m-4-3V9m-3 3 3-3 3 3M5 17a4 4 0 0 1-.2-8 7.3 7.3 0 0 1 14.4 0 4 4 0 0 1-.2 8',
  screen: 'M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2ZM18.5 11v2',
  palette: 'M12 3a9 9 0 1 0 0 18c3 0 3-3 2-4s-.7-3 1-3h3C24 14 21 3 12 3ZM6 12h.8M9 8h.8M14 7h.8M17 10h.8',
  guide: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-5-4-2.5 5.5L8 16l2.5-5.5Z',
  more: 'M6 12h.01M12 12h.01M18 12h.01',
};

/** Keep room-only controls reachable on touch screens; no host app navigation is changed. */
export function createRoomNavigation({root,api}){
 const doc=root.ownerDocument,win=doc.defaultView,events=new win.AbortController(),listen={signal:events.signal};
 const node=(tag,text,cls)=>{const n=doc.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
 const dock=node('nav',null,'room-mobile-dock');dock.setAttribute('aria-label','仓鼠屋快捷操作');root.append(dock);
 const more=node('section',null,'room-mobile-more');more.hidden=true;more.setAttribute('aria-label','更多小屋功能');root.append(more);
 function symbol(key){
  const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');
  svg.setAttribute('fill',key==='findPet'?'currentColor':'none');
  svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width',key==='findPet'?'0':key==='more'?'3':'1.8');
  svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');
  const path=doc.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',ICON_PATHS[key]);
  svg.append(path);return svg;
 }
 // Both camera controls travel with the wallet, including safe-area and zoom changes.
 const topbar=root.querySelector('.room-shop__topbar');
 const cameraTools=node('div',null,'room-camera-tools');
 cameraTools.setAttribute('role','group');cameraTools.setAttribute('aria-label','视野工具');
 for(const [text,method]of [['看全屋','resetView'],['找宠物','findPet']]){
  if(typeof api[method]!=='function')continue;
  const button=node('button');
  button.type='button';button.dataset.roomCamera=method;
  button.append(symbol(method),node('span',text));
  button.addEventListener('click',()=>{closeMore();api[method]();},listen);
  cameraTools.append(button);
 }
 if(cameraTools.childElementCount)(topbar||root).append(cameraTools);
 const all=[];
 const unified=typeof api.openLife==='function';
 if(unified)root.dataset.roomToolbar='true';
 function action(key,label,text,run){
  const button=node('button',null,'room-mobile-action');
  button.type='button';button.dataset.roomAction=key;button.setAttribute('aria-label',label);
  const icon=node('span',null,'room-mobile-icon');icon.setAttribute('aria-hidden','true');
  icon.append(symbol(key));button.append(icon,node('span',text,'room-mobile-label'));
  button.addEventListener('click',()=>{for(const panel of root.querySelectorAll('.studio-panel,.studio-guide'))panel.hidden=true;run();},listen);dock.append(button);all.push(button);
  return button;
 }
 function dismissShopLoading(){root.querySelector('.room-shop[data-style-state] [data-shop-style-cancel]')?.click();}
 function activate(selector,global=false){const target=(global?doc:root).querySelector(selector);if(!target||target.disabled)return;dismissShopLoading();more.hidden=true;moreButton.setAttribute('aria-expanded','false');for(const close of root.querySelectorAll('.room-shop[data-open="true"] .room-shop__close,.companion-panel:not([hidden]) .companion-close,.estate-panel:not([hidden]) .estate-close,.creative-panel:not([hidden]) header button,.room-profile:not([hidden]) .room-profile-close'))if(close!==target)close.click();target.click();}
 for(const [key,label,selector]of [
  ['shop','商店','.room-shop__trigger:not(.room-shop__storage-trigger)'],
  ['storage','仓库','.room-shop__storage-trigger'],
  ['decorate','装修','[data-room-control="decorate"]'],
 ])action(key,label,label,()=>activate(selector));
 if(typeof api.interactFurniture==='function')action('play','找家具互动','找互动',()=>activate('.studio-play-launch'));
 if(typeof api.openLife==='function')action('life','小屋生活','生活',()=>{dismissShopLoading();closeMore();api.openLife();});
 if(typeof api.inviteFriends==='function')action('friends','邀请朋友参观','邀好友',()=>{dismissShopLoading();closeMore();api.inviteFriends();});
 function closeMore(){more.hidden=true;moreButton.setAttribute('aria-expanded','false');}
 function prepareMore(){
  // Hosts append tools after the navigation is mounted. Resolve their presence
  // on opening, so a local-only room never advertises a missing friends panel.
  for(const button of more.querySelectorAll(':scope > button')){
   const key=button.dataset.moreIcon || (button.classList.contains('studio-guide-launch')?'guide':
     button.classList.contains('studio-theme-launch')?'palette':
     button.classList.contains('studio-play-launch')?'play':null);
   if(key==='friends')button.hidden=!doc.querySelector('.social-trigger');
   if(key && !button.firstElementChild?.matches('svg'))button.prepend(symbol(key));
  }
 }
 const moreButton=action('more','更多小屋功能','更多',()=>{
  if(more.hidden)prepareMore();
  more.hidden=!more.hidden;moreButton.setAttribute('aria-expanded',String(!more.hidden));
 });
 moreButton.setAttribute('aria-expanded','false');
 root.addEventListener('click',event=>{
  if(!more.hidden && !more.contains(event.target) && !moreButton.contains(event.target))closeMore();
 },{...listen,capture:true});
 dock.addEventListener('keydown',dismissMore,listen);
 more.addEventListener('keydown',dismissMore,listen);
 function dismissMore(event){
   if(event.key!=='Escape'||more.hidden)return;
   event.preventDefault();closeMore();moreButton.focus({preventScroll:true});
 }
 dock.style.setProperty('--room-action-count',String(all.length));
 const petButton=node('button','我的宠物');petButton.type='button';petButton.dataset.moreIcon='pets';
 petButton.addEventListener('click',()=>{
   activate('.room-shop__trigger:not(.room-shop__storage-trigger)');
   root.querySelector('[data-shop-tab="pets"]')?.click();
 },listen);more.append(petButton);
 for(const [text,selector,key,global]of [
  ['城堡楼层','.estate-trigger','floors'],['涂鸦墙','.creative-dock button','draw'],
  ['朋友','.social-trigger','friends',true],['伙伴手册','.companion-handbook-trigger','book']
 ]){
  const button=node('button',text);button.type='button';button.dataset.moreIcon=key;
  button.addEventListener('click',()=>activate(selector,global),listen);more.append(button);
 }
 if(typeof api.openDesignPanel==='function'){
   const designs=node('button','装修码');
   designs.type='button';designs.dataset.moreIcon='design';
   designs.addEventListener('click',()=>{
     dismissShopLoading();
     closeMore();
     moreButton.focus({preventScroll:true});
     void api.openDesignPanel('share');
   },listen);
   more.append(designs);
 }
 if(typeof api.returnToLearning==='function'){const back=node('button','返回学习');back.type='button';back.dataset.moreIcon='study';back.addEventListener('click',()=>api.returnToLearning(),listen);more.append(back);}
 if(typeof api.openSyncBackups==='function'){const backup=node('button','存档备份');backup.type='button';backup.dataset.moreIcon='backup';backup.addEventListener('click',()=>{dismissShopLoading();closeMore();api.openSyncBackups();},listen);more.append(backup);}
 if(typeof api.enterRoomLandscape==='function'){const fullscreen=node('button');fullscreen.type='button';fullscreen.dataset.moreIcon='screen';fullscreen.dataset.roomOrientation='true';fullscreen.append(node('span','全屏横屏'),node('span','退出横屏模式'));fullscreen.addEventListener('click',()=>{closeMore();void api.enterRoomLandscape();},listen);more.append(fullscreen);}
 const themes=root.querySelector('.room-theme-controls');
 if(unified&&themes)more.append(themes);
 return {update(state){for(const button of all)button.disabled=!state?.ready;},dispose(){events.abort();cameraTools.remove();dock.remove();more.remove();if(unified)delete root.dataset.roomToolbar;}};
}
