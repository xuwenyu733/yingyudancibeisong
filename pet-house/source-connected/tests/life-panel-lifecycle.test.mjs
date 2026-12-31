import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

let playwright;
try {
  const modulePath = process.env.PET_ROOM_PLAYWRIGHT_MODULE;
  playwright = await import(modulePath ? pathToFileURL(resolve(modulePath)).href : 'playwright');
} catch {}

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'http://room-panel.test';
const html = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/life-ui.css">
  <div id="app"><button>房间按钮</button></div>
  <script type="module">
    import { createLifePanel } from '/life-ui.js';
    window.createLifePanel = createLifePanel;
    window.intervals = new Set();
    const set = window.setInterval.bind(window);
    const clear = window.clearInterval.bind(window);
    window.setInterval = (...args) => {
      const id = set(...args);
      window.intervals.add(id);
      return id;
    };
    window.clearInterval = (id) => {
      window.intervals.delete(id);
      clear(id);
    };
  </script>`;

test('life panel unmount restores controls and stops late async work', {
  skip: !playwright && 'Requires Playwright',
}, async (t) => {
  const browser = await playwright.chromium.launch({
    headless: true,
    ...(process.env.PET_ROOM_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PET_ROOM_CHROMIUM_EXECUTABLE } : {}),
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    // This is a browser lifecycle test. Serve real modules through Playwright so
    // other network-heavy room suites cannot drop a transient loopback request.
    await page.route(origin + '/**', async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
      const path = resolve(root, '.' + pathname);
      if (!path.startsWith(root.endsWith(sep) ? root : root + sep)) return route.abort('accessdenied');
      const extension = extname(path);
      if (!['.css', '.js', '.mjs'].includes(extension)) return route.fulfill({ status: 404 });
      try {
        const body = await readFile(path);
        await route.fulfill({ contentType: extension === '.css' ? 'text/css' : 'text/javascript', body });
      } catch (error) {
        errors.push(pathname + ' ' + (error.code || error.message));
        await route.fulfill({ status: 404 });
      }
    });
    await page.goto(origin);
    assert.deepEqual(errors, []);
    await page.waitForFunction(() => typeof window.createLifePanel === 'function');

    async function fixture(run) {
      await page.evaluate(() => {
        window.paused = false;
        window.life = createLifePanel({
          client: { refresh: () => new Promise((_resolve, reject) => { window.rejectRefresh = reject; }) },
          getApi: () => ({ setPresentationPaused: (value) => { window.paused = value; } }),
        });
      });
      try {
        await run(page);
        assert.deepEqual(errors, []);
      } finally {
        await page.evaluate(() => window.life?.dispose());
      }
    }

    await t.test('adjusting a crafted product uses its visible copy instead of bringing another piece across floors',async()=>{
      const result=await page.evaluate(async()=>{
        const {newLifeState}=await import('/life-engine.mjs');
        const calls=[];
        const sku='shop-clover-planter--copy-2';
        const api={getState:()=>({ready:true}),getShop:()=>({storageKey:'craft-copy'}),
          getLayout:()=>({furniture:{[sku]:{}}}),getFurniture:id=>id===sku,
          unstoreFurniture:async()=>{calls.push('wrong piece');return {ok:true};},setDecorationMode:async()=>true,
          selectDecorationFurniture:id=>{calls.push(id);return true;}};
        const p=createLifePanel({getApi:()=>api,client:{refresh:async()=>({state:newLifeState(),
          ownedFurniture:['clover-planter','clover-planter--copy-2'],placedFurniture:['clover-planter'],serverNow:Date.now()})}});
        try{
          await p.open('craft');const item=document.querySelector('.craft-card button');
          item.click();await new Promise(r=>setTimeout(r,0));return calls;
        }finally{p.dispose();}
      });
      assert.deepEqual(result,['shop-clover-planter--copy-2']);
    });

    await t.test('career routes open the right work surface; a failed assembly stays retryable without repeating inputs',async()=>{
      await page.evaluate(async()=>{
        const {newLifeState}=await import('/life-engine.mjs');
        const {LIFE_CATALOG}=await import('/life-catalog.mjs');
        const state=newLifeState();state.job='designer';
        window.workCalls=[];
        const data={state,catalog:LIFE_CATALOG,ownedFurniture:['clover-planter'],placedFurniture:[],serverNow:Date.now()};
        window.workshop=createLifePanel({getApi:()=>({getShop:()=>({storageKey:'craft-qa'})}),
          client:{refresh:async()=>data,act:async action=>{
            workCalls.push(action);
            if(workCalls.length===1)throw new TypeError('Failed to fetch');
            state.crafted=['clover-planter'];return {...data,message:'练习组装完成。'};
          }}});
        await workshop.open('career');
      });
      try{
        const go=page.getByRole('button',{name:'去制作家具',exact:true});
        assert(await go.isVisible());await go.click();
        const card=page.locator('.craft-card').first();
        await card.getByText('练习组装 · 不扣材料',{exact:true}).click();
        await card.getByText('木板',{exact:true}).click();await card.getByText('颜料',{exact:true}).click();
        const retry=card.getByRole('button',{name:'重新确认组装',exact:true});
        assert(await retry.isVisible());await retry.click();
        await page.getByText('练习组装完成。',{exact:true}).waitFor({timeout:2000});
        const calls=await page.evaluate(()=>workCalls);
        assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);
        assert.equal(await card.getByText('练习组装 · 不扣材料',{exact:true}).count(),0);
      }finally{await page.evaluate(()=>workshop.dispose());}
    });

    await t.test('the live berry suggestion acknowledges watering, follows the ripe plot and does not change ingredients',async()=>{
      await page.evaluate(async()=>{
        const {newLifeState}=await import('/life-engine.mjs');
        const {LIFE_CATALOG}=await import('/life-catalog.mjs');
        window.berryClicks=0;
        const api={getShop:()=>({storageKey:'qa-berries'}),setPresentationPaused(){}};
        window.br=createLifePanel({getApi:()=>api,client:{refresh:async()=>{
          const state=newLifeState(),now=Date.now();
          state.plots[0]={crop:'mint',readyAt:now+8000,plantedAt:now-20000,watered:false};
          state.plots[2]={crop:'berry',readyAt:now+1600,plantedAt:now-88400,watered:true};
          return {state,catalog:LIFE_CATALOG,serverNow:now,ownedFurniture:[],placedFurniture:[]};
        },act:()=>{window.berryClicks++;}}});
        await br.open('home');
      });
      try{
        const primary=page.locator('.adventure-next').first().getByRole('button').first();
        assert.match(await primary.innerText(),/已浇过水/);
        await primary.focus();
        await page.waitForFunction(()=>document.activeElement?.textContent?.includes('Pick'),null,{timeout:5000});
        await page.keyboard.press('Enter');
        assert.match(await page.locator('.life-stage-tabs [aria-pressed=true]').innerText(),/3/);
        assert.equal(await page.evaluate(()=>berryClicks),0);
      }finally{await page.evaluate(()=>br.dispose());}
    });

    await t.test('switching a kitchen profile does not reuse another child’s partly filled bowl',async()=>{
      const record=await page.evaluate(async()=>{
        const {newLifeState}=await import('/life-engine.mjs');
        const {LIFE_CATALOG}=await import('/life-catalog.mjs');
        let id='qa-cook-one';
        const read=()=>document.querySelector('[data-ingredient=carrot]')?.innerText;
        const api={getShop:()=>({storageKey:id}),setPresentationPaused(){}};
        const panel=createLifePanel({getApi:()=>api,client:{refresh:async()=>{
          const state=newLifeState();state.inventory.carrot=4;
          return {state,catalog:LIFE_CATALOG,serverNow:Date.now(),ownedFurniture:[],placedFurniture:[]};
        }}});
        const store=Storage.prototype.setItem;
        let silent=true;
        Storage.prototype.setItem=function(key,...args){
          if(silent&&key.startsWith('wq-kitchen:'))return;
          return store.call(this,key,...args);
        };
        try{
          await panel.open('kitchen');
          document.querySelector('[data-ingredient=carrot]').click();
          const first=read(),notice=document.querySelector('.life-stage').textContent.includes('只在本页');
          silent=false;document.querySelector('[data-ingredient=carrot]').click();
          panel.close();id='qa-cook-two';await panel.open('kitchen');
          const other=read();
          panel.close();id='qa-cook-one';await panel.open('kitchen');
          return {first,notice,other,restored:read()};
        }finally{Storage.prototype.setItem=store;panel.dispose();}
      });
      assert.match(record.first,/1 \/ 2/);
      assert.match(record.other,/0 \/ 2/);
      assert.match(record.restored,/2 \/ 2/);
      assert(record.notice);
      assert.deepEqual(errors,[]);
    });

    await t.test('an unreachable life service explains how to retry without displaying a raw network failure',async()=>{
      const text=await page.evaluate(async()=>{
        const panel=createLifePanel({client:{refresh:async()=>{throw new TypeError('Failed to fetch');}},getApi:()=>({setPresentationPaused(){}})});
        try{await panel.open('kitchen');return document.querySelector('.room-life-panel').innerText;}
        finally{panel.dispose();}
      });
      assert.match(text,/重新连接/);assert.doesNotMatch(text,/Failed to fetch/);
    });

    await t.test('disposing an open panel restores the room and clears the opened flag', () => fixture(async (page) => {
      await page.evaluate(() => { window.opening = life.open('garden'); });
      assert(await page.evaluate(() => document.querySelector('#app').inert && paused));
      await page.evaluate(() => life.dispose());
      assert.deepEqual(await page.evaluate(() => ({
        inert: document.querySelector('#app').inert, paused, opened: life.opened, timers: intervals.size,
      })), { inert: false, paused: false, opened: false, timers: 0 });
    }));

    await t.test('a late failed refresh cannot create retry controls after disposal', () => fixture(async (page) => {
      const count = await page.evaluate(async () => {
        window.opening = life.open('garden');
        life.dispose();
        let nodes = 0;
        const original = document.createElement;
        document.createElement = function (...args) { nodes++; return original.apply(this, args); };
        try {
          rejectRefresh(Error('迟到的网络错误'));
          await opening;
          return nodes;
        } finally {
          document.createElement = original;
        }
      });
      assert.equal(count, 0);
    }));

    await t.test('a silent file system cannot claim a local photo was saved or removed', () => fixture(async page=>{
      await page.setViewportSize({width:360,height:690});
      await page.evaluate(async()=>{
        life.dispose();
        const {newLifeState}=await import('/life-engine.mjs');
        const capture=document.createElement('canvas');
        capture.width=360;capture.height=180;
        const source=capture.toDataURL('image/png');
        const set=Storage.prototype.setItem, remove=Storage.prototype.removeItem;
        window.drop='image';
        Storage.prototype.setItem=function(key,value){
          if(key.startsWith('wq-life-photo-draft-v1:') &&
           (drop==='image' && key.endsWith(':image') || drop==='title' && !key.endsWith(':image')))return;
          return set.call(this,key,value);
        };
        Storage.prototype.removeItem=function(key){
          if(drop==='delete'&&key.startsWith('wq-life-photo-draft-v1:'))return;
          return remove.call(this,key);
        };
        window.confirm=()=>true;
        window.activeLevel='room-1';
        const getApi=()=>({
          setPresentationPaused(){},getEstate:()=>({estate:{activeRoomId:window.activeLevel}}),
          captureRoomPhoto:()=>({ok:true,image:source}),
        });
        window.life=createLifePanel({client:{refresh:async()=>({state:newLifeState(),photos:[],albumLoaded:true,serverNow:Date.now(),activeRoomId:window.activeLevel})},
          getApi,lessonAccountKey:'fixture-owner',lessonChildId:'fixture-a'});
        await life.open('photo');
      });
      const button=name=>page.getByRole('button',{name,exact:true});
      await button('拍一张').click();
      await page.getByText(/这台设备暂时保存不了草稿/).waitFor({timeout:2600});
      const retry=button('重新保存本机草稿');
      await page.evaluate(()=>{window.drop=''});
      await retry.click();
      await page.getByText(/这张草稿保存在本机/).waitFor();
      const title=page.getByRole('textbox',{name:'作品标题'});
      await page.evaluate(()=>{window.drop='title'});
      await title.fill('我的花园');
      await retry.waitFor();
      const blocked=()=>page.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true})));
      assert.equal(await blocked(),true);
      await page.evaluate(async()=>{life.close();window.activeLevel='room-2';await life.open('photo');});
      await button('拍一张').waitFor();
      assert.notEqual(await title.inputValue(),'我的花园');
      await page.evaluate(async()=>{life.close();window.activeLevel='room-1';await life.open('photo');});
      await retry.waitFor();
      assert.equal(await title.inputValue(),'我的花园');
      await page.evaluate(()=>{window.drop=''});
      await retry.click();
      assert.equal(await title.inputValue(),'我的花园');
      assert.equal(await blocked(),false);
      const stored=()=>page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('wq-life-photo-draft-v1:')));
      assert.equal((await stored()).length,2);
      await page.evaluate(()=>{window.drop='delete'});
      await button('放弃草稿').click();
      await page.getByText(/没能移除本机草稿/).waitFor({timeout:2600});
      assert.equal(await title.inputValue(),'我的花园');
      assert.equal((await stored()).length,2);
      await page.evaluate(()=>{window.drop=''});
      await button('放弃草稿').click();
      assert.equal((await stored()).length,0);
      await button('拍一张').waitFor();
    }));

    await t.test('album privacy policy and attaching a design are separate explicit choices',()=>fixture(async page=>{
      await page.evaluate(async()=>{
        life.dispose();
        const {newLifeState}=await import('/life-engine.mjs');
        const image='data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=';
        window.policy=false;window.publications=[];window.questions=[];
        window.confirm=text=>{ questions.push(text);return true; };
        const picture={id:'1',title:'花园一角',image,availableDesignCode:'0012'};
        const state=()=>({state:newLifeState(),serverNow:Date.now(),albumLoaded:true,activeRoomId:'room-1',sharingAllowed:policy,photos:[picture]});
        window.life=createLifePanel({client:{refresh:async()=>state(),act:async action=>{
          publications.push(action);return {...state(),message:'已核对'};
        }},getApi:()=>({setPresentationPaused(){}})});
        await life.open('photo');
      });
      const button=name=>page.getByRole('button',{name,exact:true});
      await page.getByRole('combobox',{name:'摄影室页面'}).selectOption('album');
      await page.getByText(/当前未开启好友分享/).waitFor();
      assert.equal(await button('发布展厅').count(),0);
      assert.equal(await page.getByRole('combobox',{name:'发布主题'}).count(),0);
      assert(await button('下载').isVisible());
      await page.evaluate(async()=>{life.close();window.policy=true;await life.open('photo');});
      const attach=button('附上本层装修码');
      assert.equal(await attach.getAttribute('aria-pressed'),'false');
      await button('发布展厅').click();
      await page.waitForFunction(()=>publications.length===1);
      assert.equal(await page.evaluate(()=>Object.hasOwn(publications[0],'designCode')),false);
      assert.match(await page.evaluate(()=>questions[0]),/不附装修码/);
      await attach.click();
      await button('发布展厅').click();
      await page.waitForFunction(()=>publications.length===2);
      assert.equal(await page.evaluate(()=>publications[1].designCode),'0012');
      assert.match(await page.evaluate(()=>questions[1]),/另附本层装修码/);
    }));

    async function galleryFixture(page) {
      await page.evaluate(async () => {
        life.dispose();
        const {newLifeState} = await import('/life-engine.mjs');
        window.visibility = visible => {
          Object.defineProperty(document,'hidden',{value:!visible,configurable:true});
          document.dispatchEvent(new Event('visibilitychange'));
        };
        window.published = {id:'1',authorName:'好友',title:'好友已撤下的作品',reactions:0,
          image:'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='};
        window.requests = 0;
        window.client = {
          refresh: async () => ({state:newLifeState(),serverNow:Date.now(),photos:[],albumLoaded:true,activeRoomId:'room-1'}),
          gallery: async () => ({posts:++requests===1?[published]:[],nextCursor:null}),
        };
        window.life = createLifePanel({client,getApi:()=>({setPresentationPaused(){}})});
        await life.open('gallery');
      });
      await page.getByText('好友已撤下的作品',{exact:true}).waitFor();
    }

    await t.test('returning from another tab never restores a withdrawn gallery entry from cache', () => fixture(async page => {
      await galleryFixture(page);
      await page.locator('[data-life-subtab="photo"]').click();
      await page.locator('[data-life-subtab="gallery"]').click();
      assert.equal(await page.evaluate(()=>requests),2);
      assert.equal(await page.locator('.life-photo-thumb').count(),0);
    }));

    await t.test('a background gallery drops stale images and ignores a late pre-withdrawal result', () => fixture(async page => {
      await galleryFixture(page);
      await page.evaluate(()=>visibility(false));
      assert.equal(await page.locator('.life-photo-thumb').count(),0);
      assert.equal(await page.evaluate(()=>requests),1);
      await page.evaluate(()=>{
        client.gallery=async()=>new Promise(resolve=>{window.finishOld=resolve;});
        visibility(true);
      });
      await page.waitForFunction(()=>!!window.finishOld);
      await page.evaluate(()=>{
        visibility(false);
        client.gallery=async()=>({posts:[],nextCursor:null});
        visibility(true);
        finishOld({posts:[published],nextCursor:null});
      });
      await page.locator('.life-gallery-tail').filter({hasText:'这里还没有作品'}).waitFor();
      assert.equal(await page.locator('.life-photo-thumb').count(),0);
    }));

    await t.test('an open gallery stops displaying a work when its server visibility window runs out',()=>fixture(async page=>{
      await galleryFixture(page);
      await page.evaluate(()=>{
        client.gallery=async()=>({posts:[{...published,remainingMs:700}],nextCursor:null});
      });
      await page.getByRole('button',{name:'刷新作品'}).click();
      const img=page.locator('.life-photo-thumb');
      await img.waitFor();
      await img.waitFor({state:'detached',timeout:3000});
      assert.equal(await page.getByText('好友已撤下的作品',{exact:true}).count(),0);
      await page.getByText(/作品展示时间已结束/).waitFor();
    }));

    await t.test('a keyboard reaction stays focused and a fully hidden list gives a way back',()=>fixture(async page=>{
      await galleryFixture(page);
      await page.evaluate(()=>{
        client.act=async()=>({state:(await client.refresh()).state,serverNow:Date.now(),message:'已回应'});
      });
      const send=page.getByRole('button',{name:'为好友已撤下的作品送出好看'});
      await send.press('Enter');
      const cancel=page.getByRole('button',{name:'取消为好友已撤下的作品送出的好看'});
      await cancel.waitFor({timeout:2300});
      assert.equal(await cancel.getAttribute('aria-pressed'),'true');
      assert(await cancel.evaluate(node=>document.activeElement===node));
      await cancel.press('Enter');
      await send.waitFor();
      assert.equal(await send.getAttribute('aria-pressed'),'false');
      await page.getByRole('button',{name:'本次隐藏'}).click();
      await page.getByText(/当前作品都已隐藏/).waitFor();
      await page.getByRole('button',{name:'显示本次隐藏的作品'}).waitFor();
    }));

    await t.test('a denied interaction removes stale gallery contents', () => fixture(async page => {
      await galleryFixture(page);
      await page.evaluate(()=>{client.act=async()=>{throw Object.assign(Error('作品已撤下'),{status:404});};});
      await page.getByRole('button',{name:'为好友已撤下的作品送出好看'}).click();
      await page.locator('.life-status').filter({hasText:'作品已撤下'}).waitFor();
      assert.equal(await page.locator('.life-photo-thumb').count(),0);
    }));

    await t.test('repeated open and dispose leaves no controls, timers or paused state', () => fixture(async (page) => {
      const result = await page.evaluate(async () => {
        life.dispose();
        for (let i = 0; i < 30; i++) {
          const panel = createLifePanel({
            client: { refresh: async () => ({}) },
            getApi: () => ({ setPresentationPaused: (value) => { window.paused = value; } }),
          });
          const opening = panel.open('garden');
          panel.dispose();
          await opening;
        }
        return {
          panels: document.querySelectorAll('.room-life-shade').length, timers: intervals.size,
          inert: document.querySelector('#app').inert, paused,
        };
      });
      assert.deepEqual(result, { panels: 0, timers: 0, inert: false, paused: false });
    }));

    await t.test('disposing an unopened panel does not resume a separately paused room', () => fixture(async (page) => {
      await page.evaluate(() => { window.paused = true; life.dispose(); });
      assert.equal(await page.evaluate(() => paused), true);
    }));
  } finally {
    await browser.close();
  }
});
