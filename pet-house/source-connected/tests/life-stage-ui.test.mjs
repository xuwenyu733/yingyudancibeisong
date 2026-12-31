import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath,pathToFileURL} from 'node:url';
let playwright;try{playwright=await import(process.env.PET_ROOM_PLAYWRIGHT_MODULE?pathToFileURL(resolve(process.env.PET_ROOM_PLAYWRIGHT_MODULE)).href:'playwright');}catch{}
test('life stage frames its first view, accepts real touch and drag, and cleans interrupted preparation',{skip:!playwright&&'Set PET_ROOM_PLAYWRIGHT_MODULE for browser checks'},async t=>{
const {chromium}=playwright;
const root=fileURLToPath(new URL('../',import.meta.url));
const html=`<!doctype html><link rel="stylesheet" href="/studio.css"><div id="mount" style="width:900px"></div><script type="module">import {createLifeStage} from '/life-stage.js';import {newLifeState} from '/life-engine.mjs';window.actions=[];window.data={state:newLifeState(),serverNow:Date.now(),_receivedAt:performance.now()};Object.assign(data.state.inventory,{carrot:3,flour:4});window.openStage=(kind,selection={})=>{window.stage?.dispose();window.stage=createLifeStage({container:document.getElementById('mount'),kind,data,selection,perform:async action=>actions.push(action)});};openStage('kitchen');</script>`;
const server=createServer(async(req,res)=>{try{if(req.url==='/'){res.setHeader('Content-Type','text/html');return res.end(html);}const path=new URL(req.url,'http://local').pathname;const file=resolve(root,'.'+path);if(!file.startsWith(root))throw Error('path');let body=await readFile(file);if(path==='/life-stage.js')body=Buffer.from(body.toString().replace(' return {dispose(){',' window.__stage={camera,scene,canvas,targets,renderer,updateGarden,motion:()=>({reducedMotion,mixing,mixed})};return {dispose(){'));res.setHeader('Content-Type',extname(file)==='.css'?'text/css':'text/javascript');res.end(body);}catch{res.writeHead(404).end();}});let browser;
try{await new Promise(r=>server.listen(0,'127.0.0.1',r));browser=await chromium.launch({headless:true,...(process.env.PET_ROOM_CHROMIUM_EXECUTABLE?{executablePath:process.env.PET_ROOM_CHROMIUM_EXECUTABLE}:{}),args:['--use-angle=swiftshader','--enable-webgl']});const context=await browser.newContext({viewport:{width:1050,height:800},hasTouch:true}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.__stage);
 const assertFraming=async()=>{const value=await page.evaluate(async()=>{const T=await import('/vendor/three/three.module.js'),b=new T.Box3().setFromObject(__stage.scene),v=new T.Vector3();let extent=0;for(const x of [b.min.x,b.max.x])for(const y of [b.min.y,b.max.y])for(const z of [b.min.z,b.max.z]){v.set(x,y,z).project(__stage.camera);extent=Math.max(extent,Math.abs(v.x),Math.abs(v.y));}return extent;});assert(value>.65&&value<1.05,'3D stage must be readable and contained: '+value);};await assertFraming();
 const project=async coordinates=>page.evaluate(([x,y,z])=>{const {scene,camera,canvas}=__stage,r=canvas.getBoundingClientRect(),v=scene.position.clone().set(x,y,z).project(camera);return {x:r.left+(v.x+1)*r.width/2,y:r.top+(1-v.y)*r.height/2};},coordinates);
 await t.test('the kitchen keyboard follows the next needed ingredient, mixing and plating',async()=>{
   const carrot=page.locator('[data-ingredient="carrot"]'),flour=page.locator('[data-ingredient="flour"]');
   const active=el=>el.evaluate(node=>document.activeElement===node);
   try{
     await page.evaluate(()=>openStage('kitchen'));
     await carrot.press('Enter');assert(await active(carrot));
     await carrot.press('Space');assert(await active(flour));
     await flour.press('Enter');
     const stir=page.getByRole('button',{name:'搅拌食材',exact:true});assert(await active(stir));
     await stir.press('Enter');await page.waitForTimeout(900);
     assert(await active(page.getByRole('button',{name:/装盘并制作/})));
   }finally{await page.evaluate(()=>openStage('kitchen'));}
 });

 await t.test('a recipe points to a mature plant before a growing one and keyboard plot navigation stays on the plot',async()=>{
   try{
     await page.evaluate(()=>{
       const now=data.serverNow;
       data.state.plots=[{crop:'berry',plantedAt:now-2000,readyAt:now+60000,watered:false},null,{crop:'berry',plantedAt:now-120000,readyAt:now-1000,watered:true}];
       openStage('garden',{crop:'berry'});
     });
     const active=page.locator('.life-stage-tabs [aria-pressed=true]');
     assert.match(await active.innerText(),/3/);
     const first=page.getByRole('button',{name:'种植格 1',exact:true});
     await first.press('Enter');assert(await first.evaluate(el=>document.activeElement===el));
   }finally{await page.evaluate(()=>{data.state.plots=[null,null,null];openStage('kitchen');});}
 });
 await t.test('releasing a drag beyond the work surface does not add an ingredient',async()=>{const start=await project([1.15,1.32,-1.1]);try{await page.mouse.move(start.x,start.y);await page.mouse.down();const result=await page.evaluate(async x=>{const T=await import('/vendor/three/three.module.js'),r=__stage.canvas.getBoundingClientRect(),ray=new T.Raycaster();ray.setFromCamera(new T.Vector2((x-r.left)/r.width*2-1,1-(-10000-r.top)/r.height*2),__stage.camera);const misses=ray.ray.intersectPlane(new T.Plane(new T.Vector3(0,1,0),-1.3),new T.Vector3())===null;__stage.canvas.dispatchEvent(new PointerEvent('pointerup',{pointerId:1,clientX:x,clientY:-10000,bubbles:true}));return misses;},start.x);assert(result);assert.match(await page.locator('[data-ingredient="flour"]').innerText(),/0 \/ 1/);}finally{await page.mouse.up();await page.evaluate(()=>openStage('kitchen'));}});
 await t.test('garden maturity advances without an injected receipt timestamp, including timestamp zero',async()=>{try{for(const receipt of [null,0]){const enabled=await page.evaluate(receipt=>{window.stageClock=1000;Object.defineProperty(performance,'now',{configurable:true,value:()=>stageClock});data.serverNow=10000;if(receipt===null)delete data._receivedAt;else data._receivedAt=receipt;data.state.plots[0]={crop:'carrot',plantedAt:10000,readyAt:15000,watered:false};openStage('garden');stageClock=7000;__stage.updateGarden();return !document.querySelector('[data-stage-harvest]').disabled;},receipt);assert(enabled,'crop should mature for receipt '+receipt);}}finally{await page.evaluate(()=>{delete performance.now;data.state.plots[0]=null;data.serverNow=Date.now();data._receivedAt=performance.now();openStage('kitchen');});}});
 await t.test('a live change of motion preference stops preparation without consuming materials',async()=>{
  try{
   await page.emulateMedia({reducedMotion:'no-preference'});
   await page.evaluate(()=>openStage('kitchen'));
   await page.waitForFunction(()=>!__stage.motion().reducedMotion);
   const wasMixing=await page.evaluate(()=>{
    for(const id of ['carrot','carrot','flour'])document.querySelector('[data-ingredient="'+id+'"]').click();
    [...document.querySelectorAll('button')].find(x=>x.textContent==='搅拌食材').click();
    return __stage.motion().mixing;
   });
   assert(wasMixing);
   await page.emulateMedia({reducedMotion:'reduce'});
   await page.waitForFunction(()=>__stage.motion().reducedMotion&&__stage.motion().mixed);
   assert.equal(await page.evaluate(()=>actions.length),0);
   await page.evaluate(()=>openStage('garden'));
   await page.waitForFunction(()=>__stage.motion().reducedMotion);
   await page.emulateMedia({reducedMotion:'no-preference'});
   await page.waitForFunction(()=>!__stage.motion().reducedMotion);
  }finally{
   await page.emulateMedia({reducedMotion:'no-preference'});
   await page.evaluate(()=>openStage('kitchen'));
  }
 });
 const from=await project([1.15,1.32,-1.1]),to=await project([0,1.3,0]);await page.mouse.move(from.x,from.y);await page.mouse.down();await page.mouse.move(to.x,to.y,{steps:12});assert(await page.evaluate(()=>!!__stage.scene.getObjectByName('kitchen-drag-ingredient')));await page.mouse.up();assert.equal(await page.evaluate(()=>!!__stage.scene.getObjectByName('kitchen-drag-ingredient')),false);assert.match(await page.locator('[data-ingredient="flour"]').innerText(),/1 \/ 1/);assert.equal(await page.evaluate(()=>actions.length),0);
 await page.evaluate(()=>window.oldIngredient=document.querySelector('[data-ingredient="carrot"]'));await page.locator('[data-ingredient="carrot"]').tap();await page.evaluate(()=>oldIngredient.click());assert.match(await page.locator('[data-ingredient="carrot"]').innerText(),/1 \/ 2/,'detached ingredient controls must not act after a redraw');await page.locator('[data-ingredient="carrot"]').tap();await page.getByRole('button',{name:'搅拌食材',exact:true}).tap();assert.equal(await page.evaluate(()=>actions.length),0);await page.getByRole('button',{name:/装盘并制作/}).tap();assert.deepEqual(await page.evaluate(()=>actions),[{type:'cook',id:'cookies'}]);
 
 await page.evaluate(()=>openStage('kitchen'));
 for(const id of ['carrot','carrot','flour'])await page.locator('[data-ingredient="'+id+'"]').tap();
 await page.getByRole('button',{name:'搅拌食材',exact:true}).tap();
 await page.getByRole('button',{name:'重新准备',exact:true}).tap();
 await page.waitForTimeout(850);
 assert(await page.getByRole('button',{name:/装盘并制作/}).isDisabled());
 assert.match(await page.locator('[data-ingredient="carrot"]').innerText(),/0 \/ 2/);
 assert.equal(await page.evaluate(()=>actions.length),1);
 for(const id of ['carrot','carrot','flour'])await page.locator('[data-ingredient="'+id+'"]').tap();
 await page.getByRole('button',{name:'搅拌食材',exact:true}).tap();
 await page.evaluate(()=>openStage('garden'));
 await page.waitForTimeout(850);
 assert.equal(await page.locator('[data-ingredient]').count(),0);
 assert.equal(await page.evaluate(()=>actions.length),1);
 await assertFraming();
 const bed=await project([2.05,.4,0]);await page.touchscreen.tap(bed.x,bed.y);assert.match(await page.locator('.life-stage-controls>strong').innerText(),/第 3 格/);await page.getByRole('button',{name:/胡萝卜 · 种子/}).tap();assert.deepEqual(await page.evaluate(()=>actions.at(-1)),{type:'plant',slot:2,crop:'carrot'});await page.evaluate(()=>{window.previewExtension=__stage.renderer.getContext().getExtension('WEBGL_lose_context');previewExtension.loseContext();});await page.locator('.life-stage-fallback').waitFor();await page.getByRole('button',{name:'种植格 2',exact:true}).tap();assert.match(await page.locator('.life-stage-controls>strong').innerText(),/第 2 格/);await page.getByRole('button',{name:/胡萝卜 · 种子/}).tap();assert.equal(await page.evaluate(()=>actions.at(-1).slot),1);await page.evaluate(()=>previewExtension.restoreContext());await page.locator('.life-stage-fallback').waitFor({state:'hidden'});await assertFraming();
 for(let i=0;i<12;i++){await page.evaluate(i=>{window.oldPreviewGL=__stage.renderer.getContext();openStage(i%2?'garden':'kitchen');},i);await page.waitForFunction(()=>oldPreviewGL.isContextLost());await assertFraming();}await page.evaluate(()=>stage.dispose());assert.equal(await page.locator('canvas').count(),0);assert.deepEqual(errors,[]);console.log('PASS actual 3D ingredient drag, touch plot picking, preparation without consumption, cook confirmation and scene cleanup.');
}finally{await browser?.close();await new Promise(r=>server.close(r));}

});
