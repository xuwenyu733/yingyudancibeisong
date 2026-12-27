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
  <link rel="stylesheet" href="/life-ui.css">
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
    const dismiss=new Promise(resolve=>page.once('dialog',dialog=>{void dialog.dismiss().then(resolve);}));
    await page.getByRole('button',{name:'发布展厅'}).click();
    await dismiss;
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
    assert.deepEqual(await page.evaluate(()=>['water','share','read','bedtime','lamp','cheer'].map(kind=>[
      room.api.hasHouseholdPractice(kind),room.api.previewHouseholdPractice(kind),
    ])),Array.from({length:6},()=>[false,false]));
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
