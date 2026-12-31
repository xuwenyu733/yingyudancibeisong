import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';

const root = fileURLToPath(new URL('../', import.meta.url));
let playwright;
try {
  playwright = await import(process.env.PET_ROOM_PLAYWRIGHT_MODULE
    ? pathToFileURL(resolve(process.env.PET_ROOM_PLAYWRIGHT_MODULE)).href : 'playwright');
} catch { /* Browser suite is optional in the logic-only test job. */ }

const suite = {skip: !playwright && 'Set PET_ROOM_PLAYWRIGHT_MODULE for the browser suite'};
async function launch() {
  return playwright.chromium.launch({
    headless: true, executablePath: process.env.PET_ROOM_CHROMIUM_EXECUTABLE,
    args: ['--use-angle=swiftshader', '--enable-webgl', '--enable-unsafe-swiftshader']
  });
}
async function localRoom(browser,settings) {
    const page = await browser.newPage({serviceWorkers:'block',...settings});
    const failures=[];
    page.on('pageerror', error=>failures.push(error.message));
    page.on('console', item=>{
      if (/GL_INVALID_|WebGL: INVALID_|SHADER_ERROR/.test(item.text())) failures.push(item.text());
    });
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!=='https://room.test')return route.abort();
      if(url.pathname==='/api/v1/status')return route.fulfill({json:{social:false}});
      const file=resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));
      if(!file.startsWith(resolve(root)+sep))return route.abort();
      try {
        const contentType=['.mjs','.js'].includes(extname(file))?'text/javascript':undefined;
        return await route.fulfill({path:file,contentType});
      }catch { return route.abort(); }
    });
    const enter=async()=>{
      await page.waitForFunction(()=>window.HamsterRoom?.getState().ready,null,{timeout:45000});
      await page.locator('.room-profile-level').waitFor();
    };
    await page.goto('https://room.test/?storage=local&preview=single');
    await enter();
    return {page,enter,failures};
}

test('phone room keeps the profile above the HUD, a readable pet name and usable trial controls',suite,async()=>{
  const browser=await launch();
  try {
    const {page,enter,failures}=await localRoom(browser,{
      viewport:{width:385,height:740},hasTouch:true,isMobile:true,deviceScaleFactor:2,
    });
    const tap=selector=>page.locator(selector).first().tap();
    const name=page.locator('.pet-screen-label');
    const state=()=>page.evaluate(()=>({
      balance:HamsterRoom.getShop().balance,layout:HamsterRoom.getLayout(),
      pet:HamsterRoom.getShop().pets.active
    }));
    const profileEntry = page.getByRole('button',{name:'个人主页',exact:true});
    const mini = page.locator('.room-profile-entry-face');
    const checkCorner=async()=>page.evaluate(()=>{
      const selectors=['.room-profile-entry','.room-shop__wallet','[data-room-camera="resetView"]','[data-room-camera="findPet"]'];
      const hits=selectors.map(s=>document.querySelector(s));
      const [face,points,all,pet]=hits.map(el=>el.getBoundingClientRect());
      return {
        aligned:face.right<=points.left+1&&Math.abs(face.top-points.top)<5,
        neighbors:Math.abs(all.top-pet.top)<1&&Math.abs(pet.left-all.right)<2,
        compact:face.left<26&&Math.abs(all.left-face.left)<=5&&all.top-face.bottom<=14,
        hittable:hits.every(el=>{
          const r=el.getBoundingClientRect();
          return r.height>=40&&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        })
      };
    });
    for(const [width,height] of [[320,523],[568,275],[844,345],[768,1024],[1366,768],[385,740]]){
      await page.setViewportSize({width,height});
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      assert.deepEqual(await checkCorner(),{aligned:true,neighbors:true,compact:true,hittable:true},width+'x'+height);
    }
    await page.setViewportSize({width:320,height:523});
    await page.evaluate(()=>{document.querySelector('.pet-room-view').style.fontSize='19px';});
    const nudge=page.locator('.studio-guide-nudge');
    await nudge.waitFor();
    const guideBox=await nudge.boundingBox(), areaBox=await page.locator('.room-area').boundingBox();
    assert(guideBox.x+guideBox.width+4<=areaBox.x,'a large text setting must leave space for the room area');
    await tap('.room-shop__wallet');
    await page.locator('.room-shop__points-title').waitFor();
    assert.equal(await page.locator('.room-profile').isVisible(),false);
    await tap('.room-shop__close');
    await page.evaluate(()=>{document.querySelector('.pet-room-view').style.removeProperty('font-size');});
    await page.setViewportSize({width:385,height:740});
    await tap('[data-room-action="more"]');
    assert.equal(await page.locator('.room-mobile-more').getByText('个人主页',{exact:true}).count(),0);
    assert.equal(await page.locator('.room-mobile-more').getByText('朋友',{exact:true}).isVisible(),false);
    await profileEntry.tap();
    assert.equal(await page.locator('.room-mobile-more').isVisible(),false);
    assert.equal(await page.locator('.room-mobile-dock').isVisible(),false);
    assert.equal(await page.locator('.room-shop__wallet').isVisible(),false);
    assert.equal(await page.locator('.room-profile-account-id code').count(),0,'the local storage key is not a friend ID');
    const chosen=page.waitForEvent('filechooser');
    await tap('.room-profile-upload');
    const picker=await chosen;
    assert(!picker.isMultiple());
    const png=await readFile(resolve(root,'assets/products/previews/clover-planter.png'));
    await picker.setFiles({name:'photo.png',mimeType:'image/png',buffer:png});
    const staged=page.locator('.room-profile-choice img');
    await staged.waitFor({timeout:6000});
    await staged.evaluate(image=>image.decode());
    assert.equal(await mini.locator('img').count(),0);
    assert.equal(await page.evaluate(()=>HamsterRoom.getProfile().profile.avatar),null);
    await tap('.room-profile-choice-cancel');
    assert.equal(await staged.count(),0);
    assert.equal(await page.evaluate(()=>HamsterRoom.getProfile().profile.avatar),null);
    await page.getByLabel('选择头像图片',{exact:true}).setInputFiles({name:'photo.png',mimeType:'image/png',buffer:png});
    await staged.waitFor();await tap('.room-profile-close');assert.equal(await staged.count(),0);
    await profileEntry.tap();
    await page.getByLabel('选择头像图片',{exact:true}).setInputFiles({name:'photo.png',mimeType:'image/png',buffer:png});
    await staged.waitFor();
    const preview=await staged.getAttribute('src');
    await tap('.room-profile-choice-save');
    const photo=page.locator('.room-profile-avatar-photo');
    await photo.waitFor();
    await photo.evaluate(i=>i.decode());
    assert.equal(await photo.evaluate(i=>i.naturalWidth),192);
    const saved=await photo.getAttribute('src');assert.equal(saved,preview);
    const small=mini.locator('img');
    await small.evaluate(i=>i.decode());
    assert.equal(await small.getAttribute('src'),saved);
    assert.equal(await page.locator('.room-profile-entry').getAttribute('aria-expanded'),'true');
    await tap('.room-profile-close');
    assert(await page.evaluate(()=>HamsterRoom.updateCompanion({petName:'爱爱'}).ok));
    await page.reload();
    await enter();
    await small.waitFor();
    assert.equal(await small.getAttribute('src'),saved);
    await profileEntry.focus();
    await page.keyboard.press('Enter');
    await photo.waitFor();
    assert.equal(await photo.getAttribute('src'),saved);
    await page.keyboard.press('Escape');
    assert(await profileEntry.evaluate(el=>document.activeElement===el));
    assert.equal(await profileEntry.getAttribute('aria-expanded'),'false');
    await profileEntry.tap();
    await tap('.room-profile-reset-avatar');
    assert.equal(await small.getAttribute('src'),saved);
    await tap('.room-profile-choice-cancel');
    assert.equal(await small.getAttribute('src'),saved);
    await tap('.room-profile-reset-avatar');
    await tap('.room-profile-choice-save');
    await photo.waitFor({state:'detached'});
    assert.equal(await small.count(),0);
    const originalArt=await mini.innerHTML();
    await tap('.room-profile-gender[data-gender="female"]');
    await page.locator('[data-gender="female"][aria-pressed="true"]').waitFor();
    assert.notEqual(await mini.innerHTML(),originalArt);
    assert.equal(await mini.innerHTML(),await page.locator('.room-profile-avatar').innerHTML());
    await tap('.room-profile-close');
    assert(await page.evaluate(data=>HamsterRoom.setProfileAvatar(data).ok,saved));
    await small.waitFor();
    assert.equal(await small.getAttribute('src'),saved);
    await tap('.room-profile-level');
    await tap('.room-profile-close');
    await name.waitFor();
    assert.equal(await name.textContent(),'爱爱');
    const size=await name.evaluate(n=>[getComputedStyle(n).fontSize,getComputedStyle(n).pointerEvents,n.offsetHeight]);
    assert(parseInt(size[0])>=14 && size[1]==='none');
    await page.getByText('找宠物',{exact:true}).tap();
    assert.equal(await name.evaluate(n=>n.offsetHeight),size[2]);
    const original=await state();
    await tap('.room-mobile-dock button');
    const planter=page.locator('.room-shop__card:has([data-trial-sku="clover-planter"])');
    await planter.waitFor();
    const large=await page.addStyleTag({content:'.pet-room-view .room-shop__card :is(.room-shop__price,.room-shop__buy),.studio-trial .studio-primary {font-size:19px!important}'});
    await page.setViewportSize({width:690,height:315});
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    const fits=await planter.evaluate(card=>{
      const action=card.querySelector('.room-shop__buy');
      const button=action.getBoundingClientRect();
      const price=card.querySelector('.room-shop__price').getBoundingClientRect();
      const wish=card.querySelector('.room-shop__wish').getBoundingClientRect();
      return {inside:action.scrollWidth<=action.clientWidth+1, short:button.height<66,
        below:button.top>=Math.max(price.bottom,wish.bottom)-1, wide:button.width>price.width};
    });
    assert.deepEqual(fits,{inside:true,short:true,below:true,wide:true});
    await tap('[data-trial-sku="clover-planter"]');
    const confirmTrial=page.locator('.studio-trial .studio-primary');
    assert.equal(await confirmTrial.textContent(),'确认兑换 · 120 积分');
    assert(await confirmTrial.evaluate(b=>b.scrollWidth<=b.clientWidth+1&&b.scrollHeight<=b.clientHeight+1));
    await large.evaluate(el=>el.remove());
    await page.setViewportSize({width:385,height:740});
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    const valid=await page.evaluate(()=>HamsterRoom.getFurnitureTrial().valid);
    assert.equal(await confirmTrial.isEnabled(),valid && original.balance>=120);
    if(original.balance<120 && valid) {
      assert((await page.locator('.studio-trial output').innerText()).includes('还差 '+(120-original.balance)+' 积分'));
    }
    const pos=()=>page.evaluate(()=>HamsterRoom.getFurnitureTrial().placement);
    const marker=page.locator('.studio-trial-marker');
    const visible=await marker.boundingBox();
    assert(visible && visible.width>=28 && visible.height>=28);
    assert.equal(await marker.evaluate(el=>getComputedStyle(el).pointerEvents),'none');
    const before=await pos();
    await tap('.studio-trial [data-trial-move]');
    assert(Math.abs((await pos()).x-before.x+.2)<1e-6);
    assert((await marker.boundingBox()).x<visible.x);
    for(const [width,height] of [[320,523],[385,740],[568,275],[844,345],[1366,768]]){
      await page.setViewportSize({width,height});
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      const data=await page.locator('.studio-trial').evaluate(panel=>{
        const bounds=panel.getBoundingClientRect();
        const buttons=[...panel.querySelectorAll('button:not([hidden])')];
        const readable=buttons.every(b=>{
          const r=b.getBoundingClientRect();
          const target=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
          return b.contains(target)&&b.scrollWidth<=b.clientWidth+1&&b.scrollHeight<=b.clientHeight+1&&
            getComputedStyle(b).whiteSpace==='nowrap'&&r.height>=40;
        });
        return {readable,count:buttons.length,clear:bounds.top>=innerHeight*.60||bounds.left>=innerWidth*.45};
      });
      assert.deepEqual(data,{readable:true,count:7,clear:true},width+'x'+height);
    }
    await tap('.studio-cancel');
    assert.equal(await marker.count(),0);
    assert.deepEqual(await state(),original);
    await name.waitFor();
    assert.deepEqual(failures,[]);
  }finally{await browser.close();}
});

test('the guide only offers connected tasks and returns the keyboard to the real launcher',suite,async()=>{
  const browser=await launch();
  try{
    const {page,failures}=await localRoom(browser,{viewport:{width:390,height:772},hasTouch:true,isMobile:true});
    page.setDefaultTimeout(7000);
    const more=page.locator('[data-room-action="more"]'),guide=page.locator('.studio-guide');
    const focused=selector=>page.evaluate(s=>document.activeElement?.matches(s),selector);
    assert.equal(await page.evaluate(()=>typeof HamsterRoom.openLife),'undefined');
    await more.press('Enter');await page.locator('.studio-guide-launch').press('Enter');
    assert(await guide.isVisible());assert(await focused('.studio-guide button'));
    assert.equal(await guide.getByText('做一份小点心').count(),0);
    await page.keyboard.press('Escape');assert(await focused('[data-room-action="more"]'));
    await more.press('Enter');await page.locator('.studio-theme-launch').press('Enter');
    assert(await focused('.studio-panel:not([hidden]) button'));
    await page.getByRole('button',{name:'收起',exact:true}).click();assert(await focused('[data-room-action="more"]'));
    const steps=await page.evaluate(async()=>{
      const {notifyLifeSuccess}=await import('/room-interactivity.mjs');
      const owner=HamsterRoom.getShop().storageKey;
      let publicDetail;
      window.addEventListener('room-life-success',e=>{publicDetail=e.detail;});
      notifyLifeSuccess(window,'cook','another-child');
      const wrong=HamsterRoom.getCompanion().companion.studioSteps.includes('cook');
      notifyLifeSuccess(window,'cook',owner);
      return {wrong,confirmed:HamsterRoom.getCompanion().companion.studioSteps.includes('cook'),publicDetail};
    });
    assert.deepEqual(steps,{wrong:false,confirmed:true,publicDetail:{type:'cook'}});
    assert.deepEqual(failures,[]);
  }finally{await browser.close();}
});

test('choosing a wish is local and cannot make a subsequent online reward look conflicted',suite,async()=>{
  const browser=await launch();
  try{
    const {page,enter}=await localRoom(browser,{viewport:{width:390,height:812},hasTouch:true,isMobile:true});
    await page.locator('[data-room-action="shop"]').tap();
    await page.evaluate(async()=>{
      const {openDatabaseStorage}=await import('/database-sync.mjs');
      const storageKey=HamsterRoom.getShop().storageKey;
      const entries=Object.fromEntries(Object.entries(localStorage).filter(([key])=>key===storageKey||key.startsWith(storageKey+'-')));
      window.remote={ok:true,revision:2,entries};
      window.sync=await openDatabaseStorage({storageKey,storage:localStorage,
        fetcher:async()=>Response.json(window.remote)});
    });
    const wish=page.locator('.room-shop__card:has([data-trial-sku="clover-planter"]) .room-shop__wish');
    await wish.tap();assert.equal(await wish.getAttribute('aria-pressed'),'true');
    const receipt=await page.evaluate(()=>{
      try{return sync.acceptRemote({...remote,revision:3},2);}
      catch(error){return {ok:false,code:error.code};}
      finally{sync.dispose();}
    });
    assert.equal(receipt.ok,true,receipt.code);
    await page.reload();await enter();await page.locator('[data-room-action="shop"]').tap();
    await wish.waitFor();assert.equal(await wish.getAttribute('aria-pressed'),'true');
    await wish.tap();assert.equal(await wish.getAttribute('aria-pressed'),'false');
  }finally{await browser.close();}
});

test('find interactions waters a numbered planter and stopping a second trip clears the target',suite,async()=>{
  const browser=await launch();
  try {
    const {page,enter,failures}=await localRoom(browser,{viewport:{width:390,height:844},hasTouch:true,isMobile:true});
    for(const n of [1,2]){
      assert.equal(await page.evaluate(async n=>(await HamsterRoom.purchaseFurnitureCopy('clover-planter','second-pot-'+n)).ok,n),true);
    }
    const id='shop-clover-planter--copy-2';
    await page.locator('[data-room-action="play"]').tap();
    const second=page.locator('[data-furniture-play="'+id+'"]');
    assert.match(await second.innerText(),/第2件/);
    await second.tap();
    await page.waitForFunction(id=>HamsterRoom.getState().waterTarget===id,id);
    await page.waitForFunction(()=>HamsterRoom.getState().watering);
    await page.waitForFunction(()=>!HamsterRoom.getState().watering);
    assert.equal(await page.evaluate(()=>HamsterRoom.getState().waterTarget),null);
    await page.reload();await enter();
    assert.equal(await page.evaluate(id=>HamsterRoom.interactFurniture(id),id),true);
    const canvas=page.locator('[data-room-control="room"]');await canvas.focus();await page.keyboard.press('Space');
    assert.equal(await page.evaluate(()=>HamsterRoom.getState().waterTarget),null);
    assert.deepEqual(failures,[]);
  }finally{await browser.close();}
});

test('keyboard editing and inventory transfers keep focus in the current room',suite,async t=>{
  const browser=await launch();
  try{
    for(const mobile of [false,true])await t.test(mobile?'phone with keyboard':'desktop',async()=>{
      const {page,enter,failures}=await localRoom(browser,{
        viewport:mobile?{width:390,height:788}:{width:1366,height:768},hasTouch:mobile,isMobile:mobile,
      });
      try{
        page.setDefaultTimeout(10000);
        const control=name=>page.locator('[data-room-control="'+name+'"]');
        const trigger=(action,desktop)=>page.locator(mobile?'[data-room-action="'+action+'"]':desktop);
        const edit=trigger('decorate','[data-room-control="decorate"]');
        const shop=trigger('shop','.room-shop__trigger:not(.room-shop__storage-trigger)');
        const storage=trigger('storage','.room-shop__storage-trigger');
        const focused=loc=>loc.evaluate(el=>el===document.activeElement);
        const editing=active=>page.waitForFunction(on=>HamsterRoom.getState().decoration===on,active);
        const dialog=page.locator('.room-shop__sheet');
        // Exercise the keyboard starting from a real shortcut, without
        // refocusing the page for Escape or Tab after the action.
        await edit.press('Enter');await editing(true);
        assert(await focused(control('room')));
        await page.keyboard.press('Escape');await editing(false);
        assert(await focused(edit));
        await page.keyboard.press('Enter');await editing(true);
        await control('finish-decoration').press('Enter');await editing(false);
        assert(await focused(edit));
        await shop.press('Enter');await dialog.waitFor();
        await page.locator('[data-shop-tab="room"]').press('Enter');
        await page.getByRole('button',{name:'收回地面盆栽'}).press('Enter');
        await page.waitForFunction(()=>HamsterRoom.getShop().stored.includes('floor-pot')&&
          document.querySelector('.room-shop__sheet').getAttribute('aria-busy')==='false');
        assert(await dialog.evaluate(el=>el.contains(document.activeElement)&&document.activeElement.matches('button:enabled')));
        await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
        assert(await focused(shop));
        await storage.press('Enter');await dialog.waitFor();
        await dialog.locator('.room-shop__body .room-shop__buy:visible').first().press('Enter');
        await page.locator('.room-shop__adjust-placed').waitFor();
        assert(await focused(page.locator('.room-shop__adjust-placed')));
        await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
        assert(await focused(storage));
        // Pointer activation should not transfer keyboard focus to the canvas.
        await (mobile?edit.tap():edit.click());await editing(true);
        assert.equal(await focused(control('room')),false);
        const toggle=control('toggle-decoration-panel');
        if(mobile){
          const gap=await page.evaluate(()=>document.querySelector('.storage-strip').getBoundingClientRect().top-
            document.querySelector('[data-room-control="decoration-panel"]').getBoundingClientRect().bottom);
          assert(gap>320,'a full room must be visible between the phone controls on entry');
          assert.equal(await toggle.getAttribute('aria-expanded'),'false');
          await toggle.tap();
        }
        await page.locator('[data-wall-color="mint"]').click();
        await page.locator('[data-strip-sku="floor-pot"]').press('Enter');
        await control('store-furniture').press('Enter');
        await page.waitForFunction(()=>HamsterRoom.getShop().stored.includes('floor-pot')&&
          document.activeElement===document.querySelector('[data-room-control="room"]'));
        await page.keyboard.press('Escape');await editing(false);
        assert(await focused(edit));
        assert.match(await control('edit-feedback').innerText(),/配色和收纳仍保留/);
        await page.reload();await enter();
        assert.deepEqual(await page.evaluate(()=>[HamsterRoom.getShop().appearance.wallColor,
          HamsterRoom.getShop().stored.includes('floor-pot')]),['mint',true]);
        assert.deepEqual(failures,[]);
      }finally{await page.close();}
    });
  }finally{await browser.close();}
});

test('compact shop labels, touch targets and idle status remain usable at phone sizes',suite,async()=>{
  const browser=await launch();
  try{
    const {page,failures}=await localRoom(browser,{viewport:{width:320,height:494},hasTouch:true,isMobile:true});
    const idle=await page.evaluate(async()=>{
      const canvas=document.querySelector('[data-room-control="room"]'),status=document.querySelector('[data-room-control="scene-status"]');
      const changes=[];
      const observer=new MutationObserver(records=>changes.push(...records.filter(r=>r.target===canvas&&r.oldValue===canvas.getAttribute(r.attributeName))));
      observer.observe(canvas,{attributes:true,attributeOldValue:true,attributeFilter:['data-pet-state','data-lamp-on','data-lifecycle']});
      await new Promise(r=>setTimeout(r,1450));
      observer.disconnect();
      return [changes.length,Object.keys(JSON.parse(status.textContent)).sort(),!!HamsterRoom.getState().shop.storageKey];
    });
    assert.deepEqual(idle,[0,['decoration','lampOn','lifecycle','petState','ready'],true]);
    await page.locator('[data-room-action="shop"]').tap();
    await page.locator('.room-shop__sheet').waitFor();
    await page.addStyleTag({content:'.pet-room-view .room-shop__tab{font-size:19px!important}'});
    const tabs=await page.locator('[data-shop-tab]').evaluateAll(nodes=>nodes.map(n=>n.scrollWidth<=n.clientWidth+1&&n.scrollHeight<=n.clientHeight+1));
    assert.equal(tabs.length,8);
    assert(tabs.every(Boolean));
    await page.locator('.room-shop__close').tap();
    await page.locator('[data-room-action="decorate"]').tap();
    await page.locator('.storage-strip').waitFor();
    for(const [width,height] of [[320,494],[385,740],[568,266],[667,287],[852,349]]){
      await page.setViewportSize({width,height});
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      const hits=await page.locator('[data-strip-filter]').evaluateAll(nodes=>nodes.filter(n=>{
        const box=n.getBoundingClientRect();
        return box.height>=30&&box.width>=32&&n.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
      }).length);
      assert.equal(hits,4,width+'x'+height);
    }
    assert.deepEqual(failures,[]);
  }finally{await browser.close();}
});
