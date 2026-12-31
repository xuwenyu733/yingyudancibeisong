import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

let playwright;
try {
  const modulePath=process.env.PET_ROOM_PLAYWRIGHT_MODULE;
  playwright=await import(modulePath?pathToFileURL(resolve(modulePath)).href:'playwright');
} catch {}

const root=fileURLToPath(new URL('../',import.meta.url));
const origin='http://word-quest-house.test';
const fixture=`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <link rel="stylesheet" href="/life-ui.css"><link rel="stylesheet" href="/responsive-layout.css">
  <div id="app" style="width:100vw;height:100dvh"></div>
  <script type="module">
    import {mountPetHouse} from '/pet-house.js';
    import {createLifePanel} from '/life-ui.js';
    import {newLifeState} from '/life-engine.mjs';
    window.actions=[];
    window.evidence=[];
    window.mountRoom=async(guest=false)=>{
      window.panel?.dispose();
      window.room?.dispose();
      const visitMode=guest?{role:'guest',roomId:'room-1',selfPublicId:'PET-GUESTAAAAA',ownerPublicId:'PET-OWNERAAAAA'}:undefined;
      window.room=mountPetHouse({container:document.getElementById('app'),storageAdapter:null,initialPoints:100,quality:'low',visitMode});
      await room.ready;
      const state=newLifeState(),photos=[];
      const data=()=>({state,photos,ownedFurniture:[],placedFurniture:['floor-pot'],activeRoomId:'room-1',serverNow:Date.now()});
      window.panel=createLifePanel({
        client:{
          refresh:async()=>data(),
          act:async action=>{
            actions.push(action);
            if(action.type==='photo-save')photos.unshift({id:'private-fixture',title:action.title,image:action.image,roomId:'room-1'});
            return {...data(),message:'作品已保存到摄影相册'};
          },
        },
        getApi:()=>room.api,allowHouseholdPractice:!guest,
        lessonAccountKey:'room-household-fixture',lessonChildId:'child-a',
        onLessonEvidence:record=>evidence.push(record),
      });
    };
  </script>`;

async function complete(page,activity,choices) {
  await page.evaluate(id=>{panel.openLesson(id);},activity);
  const lesson=page.locator('.room-language');
  await lesson.getByRole('button',{name:'轻量场景'}).click();
  await lesson.getByRole('button',{name:'看中文提示'}).click();
  for(const id of choices)await lesson.locator('[data-choice="'+id+'"]').click();
  await lesson.getByRole('button',{name:'看任务小结'}).click();
  await lesson.getByRole('heading',{name:'任务完成'}).waitFor();
  return lesson;
}

test('phone-size real household actions reuse the one pet, actual pot, and private bilingual photo pipeline',{
  skip:!playwright&&'Requires Playwright',timeout:55_000,
},async()=>{
  const browser=await playwright.chromium.launch({headless:true,
    ...(process.env.PET_ROOM_CHROMIUM_EXECUTABLE?{executablePath:process.env.PET_ROOM_CHROMIUM_EXECUTABLE}:{}),
    args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--enable-webgl']});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    const types={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.mp3':'audio/mpeg',
      '.png':'image/png','.jpg':'image/jpeg','.json':'application/json','.glb':'model/gltf-binary'};
    await page.route(origin+'/**',async route=>{
      const {pathname}=new URL(route.request().url());
      if(pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:fixture});
      const path=resolve(root,'.'+pathname);
      if(!path.startsWith(root.endsWith(sep)?root:root+sep))return route.abort('accessdenied');
      try{return await route.fulfill({contentType:types[extname(path)]||'application/octet-stream',body:await readFile(path)});}
      catch{return route.fulfill({status:404});}
    });
    await page.goto(origin);
    await page.waitForFunction(()=>typeof window.mountRoom==='function');
    await page.evaluate(()=>mountRoom());
    const baseline=await page.evaluate(()=>({points:room.api.getShop().balance,
      owned:room.api.getShop().pets.owned,active:room.api.getShop().pets.active}));

    const editBadge=await page.locator('.room-profile-entry>svg').evaluate(node=>{
      const box=node.getBoundingClientRect(),avatar=node.parentElement.getBoundingClientRect();
      return {width:box.width,height:box.height,top:box.top-avatar.top};
    });
    assert(editBadge.width<=20&&editBadge.height<=20&&editBadge.top>14,'profile edit badge must not displace the picture');
    const captured=await page.evaluate(()=>{
      const guest={publicId:'PET-BBBBBBBBBB',name:'森林朋友',pet:{sku:'apricot-fox',petName:'小叶'}};
      const original=room.api.captureRoomPhoto();
      room.api.setRoomVisitors([guest]);
      const visit=room.api.captureRoomPhoto();
      const present=room.api.getVisitSceneState().visitors.length;
      return {original:original.ok,withGuest:visit.ok,present,same:original.image===visit.image};
    });
    assert.deepEqual(captured,{original:true,withGuest:true,present:1,same:true});
    const tag=page.locator('.visitor-screen-label');
    await tag.waitFor({timeout:3800});
    assert.match(await tag.innerText(),/小叶/);
    assert(await tag.evaluate(node=>{
      const rect=node.getBoundingClientRect();
      return parseFloat(getComputedStyle(node).fontSize)>=13 && getComputedStyle(node).pointerEvents==='none' &&
        rect.x>=0 && rect.right<=innerWidth+1 && rect.y>=0 && rect.bottom<=innerHeight+1;
    }));
    await page.evaluate(()=>room.api.setRoomVisitors(['A','B','C'].map((v,i)=>({
      publicId:'PET-'+v.repeat(10),name:'来客'+i,pet:{petName:'云朵'+i},
    }))));
    await page.waitForFunction(()=>document.querySelectorAll('.visitor-screen-label:not([hidden])').length>=2);
    const boxes=await page.locator('.visitor-screen-label:visible,.pet-screen-label:visible').evaluateAll(tags=>tags.map(label=>label.getBoundingClientRect().toJSON()));
    for(const [i,a]of boxes.entries())for(const b of boxes.slice(i+1)){
      assert(a.right<=b.left || b.right<=a.left || a.bottom<=b.top || b.bottom<=a.top);
    }
    assert.equal(await page.locator('.visitor-screen-label').count(),3);
    await page.evaluate(()=>room.api.setRoomVisitors([]));
    await tag.waitFor({state:'detached'});
    await page.setViewportSize({width:1360,height:820});
    await page.locator('.creative-dock button').waitFor();
    assert(await page.evaluate(()=>{
      const tool=document.querySelector('.creative-dock button'),bounds=tool.getBoundingClientRect();
      const camera=document.querySelector('.room-camera-tools').getBoundingClientRect();
      return camera.right<bounds.left && document.elementFromPoint(bounds.left+bounds.width/2,bounds.top+5)===tool;
    }),'drawing shortcut must not be covered by camera tools');
    await page.setViewportSize({width:390,height:844});
    const gardenTrial=page.locator('.room-language[data-activity="garden"]');
    await page.evaluate(()=>{
      const native=Storage.prototype.setItem;
      window.failDraft=true;window.leaveCount=0;
      window.restorePicker=()=>{Storage.prototype.setItem=native;};
      window.nativeConfirm=window.confirm;
      window.confirm=()=>{window.leaveCount++;return false;};
      Storage.prototype.setItem=function(key,...args){
        if(window.failDraft&&String(key).startsWith('word-quest-room-lesson:'))return;
        return native.call(this,key,...args);
      };
      panel.openLesson('garden');
    });
    await gardenTrial.getByRole('button',{name:'轻量场景'}).click();
    await gardenTrial.getByRole('button',{name:'看中文提示'}).click();
    await gardenTrial.locator('[data-choice="can"]').click();
    const retry=gardenTrial.getByRole('button',{name:'再次保存进度'});
    assert(await retry.isVisible(),'a silent write failure must leave an in-place retry');
    await page.getByRole('button',{name:'关闭小屋生活'}).click();
    assert(await gardenTrial.isVisible());assert.equal(await page.evaluate(()=>window.leaveCount),1);
    await page.getByRole('tab',{name:'小花园'}).click();assert(await gardenTrial.isVisible());
    assert.equal(await page.evaluate(()=>window.leaveCount),2);
    await page.evaluate(()=>{window.failDraft=false;});
    await retry.click();assert(await retry.isHidden());
    await page.getByRole('button',{name:'关闭小屋生活'}).click();
    assert.equal(await page.evaluate(()=>window.leaveCount),2);
    await page.evaluate(()=>panel.openLesson('garden'));
    assert.match(await gardenTrial.locator('.room-language-prompt').innerText(),/水壶选好了/);
    await page.getByRole('button',{name:'关闭小屋生活'}).click();
    await page.evaluate(()=>{window.confirm=window.nativeConfirm;window.restorePicker();});
    const water=await complete(page,'room-water',['can','plant']);
    await water.getByRole('button',{name:'给这一层的盆栽浇水'}).click();
    await page.locator('.room-life-shade').waitFor({state:'hidden'});
    await page.waitForFunction(()=>room.api.getState().waterTarget==='floor-pot');

    const share=await complete(page,'room-share',['pet-place']);
    await share.getByRole('button',{name:'和自己的伙伴分享一口'}).click();
    await page.locator('.room-life-shade').waitFor({state:'hidden'});
    await page.getByText('谢谢，你把草莓点心递给我啦！',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>({points:room.api.getShop().balance,
      owned:room.api.getShop().pets.owned,active:room.api.getShop().pets.active})),baseline);
    assert.deepEqual(await page.evaluate(()=>actions),[]);
    assert.deepEqual(await page.evaluate(()=>evidence.map(x=>x.activity)),['room-water','room-share']);

    await page.evaluate(()=>{panel.openLesson('room-share');});
    await page.getByRole('button',{name:'做一张双语明信片'}).click();
    await page.getByRole('combobox',{name:'双语短句'}).waitFor();
    const title=page.getByLabel('作品标题',{exact:true});
    await title.focus();
    await title.dispatchEvent('keydown',{key:'Escape',isComposing:true,bubbles:true});
    assert(await title.isVisible(),'canceling a candidate must keep the postcard editor open');
    const sentence=page.locator('.life-photo-language');
    await sentence.getByText('Share the strawberries with your pet.',{exact:true}).waitFor();
    await sentence.getByText('和你的伙伴分享草莓。',{exact:true}).waitFor();
    await page.evaluate(()=>{
      window.paintText=[];
      const fillText=CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText=function(text,...rest){
        paintText.push(text);
        return fillText.call(this,text,...rest);
      };
    });
    const clip=page.waitForResponse(response=>response.url().endsWith('/room-share.mp3')&&response.ok());
    await page.getByRole('button',{name:'听这句英文'}).click();
    await clip;
    await page.getByRole('button',{name:'拍一张',exact:true}).click();
    await page.getByRole('button',{name:'保存到相册',exact:true}).click();
    await page.getByText('作品已保存到摄影相册',{exact:true}).waitFor();
    const photo=await page.evaluate(()=>actions.map(({type,image})=>({type,jpeg:image.startsWith('data:image/jpeg;base64,')})));
    assert.deepEqual(photo,[{type:'photo-save',jpeg:true}]);
    const painted=await page.evaluate(()=>paintText);
    assert(painted.includes('Share the strawberries with your pet.'));
    assert(painted.includes('和你的伙伴分享草莓。'));
    await page.getByRole('combobox',{name:'摄影室页面'}).selectOption('album');
    await Promise.all([
      page.waitForEvent('dialog',{timeout:7500}).then(dialog=>dialog.dismiss()),
      page.getByRole('button',{name:'发布展厅'}).click(),
    ]);
    assert.equal(await page.evaluate(()=>actions.length),1);

    await page.evaluate(()=>mountRoom());
    await page.evaluate(()=>{room.api.setLamp(false);panel.openLesson('home-lounge');});
    const lounge = page.locator('.room-language');
    await lounge.getByRole('button',{name:'轻量场景'}).click();
    for(const choice of ['sofa','lamp']){
      await lounge.getByRole('button',{name:'看中文提示'}).click();
      await lounge.locator('[data-choice="'+choice+'"]').tap();
      await lounge.getByRole('button',{name:choice==='sofa'?'下一步':'看任务小结',exact:true}).tap();
    }
    const reader=lounge.locator('.room-language-reading');
    await reader.getByText('和伙伴读个小故事',{exact:true}).tap();
    assert.equal(await reader.locator('[lang=en]').count(),3);
    await reader.getByText('Turn on the lamp.',{exact:true}).tap();
    await reader.getByText('把台灯打开。',{exact:true}).waitFor();
    await lounge.getByRole('button',{name:'点亮小屋的台灯'}).tap();
    await page.locator('.room-life-shade').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>room.api.getState().lampOn),true);
    // Repeating an instruction should not turn the light off or spend points.
    assert.equal(await page.evaluate(()=>room.api.previewHouseholdPractice('lamp')&&room.api.getState().lampOn),true);
    assert.equal(await page.evaluate(()=>room.api.hasHouseholdPractice('read')),false);
    assert.equal(await page.evaluate(()=>room.api.previewHouseholdPractice('bedtime')),true);
    await page.getByText(/Good night! 晚安！/).first().waitFor();
    assert.equal(await page.evaluate(()=>room.api.previewHouseholdPractice('cheer')),true);
    assert.deepEqual(await page.evaluate(()=>({points:room.api.getShop().balance,
      owned:room.api.getShop().pets.owned,active:room.api.getShop().pets.active})),baseline);
    assert.equal(await page.evaluate(()=>evidence.filter(record=>record.activity==='home-lounge').length),1);

    await page.evaluate(()=>mountRoom(true));
    assert.equal(await page.evaluate(()=>room.api.captureRoomPhoto().ok),false);
    assert.deepEqual(await page.evaluate(()=>['water','share','read','bedtime','lamp','cheer'].map(kind=>[
      room.api.hasHouseholdPractice(kind),room.api.previewHouseholdPractice(kind),
    ])),Array.from({length:6},()=>[false,false]));
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
