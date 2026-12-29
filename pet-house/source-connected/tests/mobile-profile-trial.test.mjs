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

test('phone room keeps the profile above the HUD, a readable pet name and usable trial controls', {
  skip: !playwright && 'Set PET_ROOM_PLAYWRIGHT_MODULE for the browser suite'
}, async () => {
  const browser = await playwright.chromium.launch({
    headless: true, executablePath: process.env.PET_ROOM_CHROMIUM_EXECUTABLE,
    args: ['--use-angle=swiftshader', '--enable-webgl', '--enable-unsafe-swiftshader']
  });
  try {
    const page = await browser.newPage({
      viewport:{width:385,height:740}, hasTouch:true, isMobile:true, deviceScaleFactor:2,
      serviceWorkers:'block'
    });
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
    const tap=selector=>page.locator(selector).first().tap();
    const name=page.locator('.pet-screen-label');
    const state=()=>page.evaluate(()=>({
      balance:HamsterRoom.getShop().balance,layout:HamsterRoom.getLayout(),
      pet:HamsterRoom.getShop().pets.active
    }));
    await page.goto('https://room.test/?storage=local&preview=single');
    await enter();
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
    const chosen=page.waitForEvent('filechooser');
    await tap('.room-profile-upload');
    const picker=await chosen;
    assert(!picker.isMultiple());
    const png=await readFile(resolve(root,'assets/products/previews/clover-planter.png'));
    await picker.setFiles({name:'photo.png',mimeType:'image/png',buffer:png});
    const photo=page.locator('.room-profile-avatar-photo');
    await photo.waitFor();
    await photo.evaluate(i=>i.decode());
    assert.equal(await photo.evaluate(i=>i.naturalWidth),192);
    const saved=await photo.getAttribute('src');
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
