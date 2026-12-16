// Isolated point shop and inventory controls. All network requests are intercepted, including POSTs.
import assert from 'node:assert/strict';
import { resolve, relative, isAbsolute } from 'node:path';
import { chromium, devices } from 'playwright';
import test from 'node:test';

const origin = 'http://127.0.0.1:49980';
const token = Buffer.from(JSON.stringify({sub:'family'})).toString('base64url') + '.fixture';
const nextToken = Buffer.from(JSON.stringify({sub:'next-family'})).toString('base64url') + '.fixture';
const key = 'wq-practice-child:family';
const headers = {'Access-Control-Allow-Origin':'*', 'Access-Control-Allow-Methods':'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers':'Content-Type, Authorization, X-Learning-Child'};
const browser = await chromium.launch({executablePath:process.env.QA_CHROMIUM_EXECUTABLE || undefined});
test.after(() => browser.close());

for (const [mobile,path,button] of [
  [true,'shop','兑换 · 10'], [true,'bag','应用到房间'],
]) {
  const root = resolve(mobile ? process.env.QA_H5_DIST || 'uniapp-English/dist/build/h5'
                              : process.env.QA_PC_DIST || 'frontend-English/dist');
  for (const scenario of ['sibling','account','before-storage-event',...path==='shop'?['open-confirmation','confirm-before-event','cancel-offer','changed-price','receipt-before-list-error']:[]]) {
    test((mobile?'H5':'PC') + ' ' + path + ' protects actions during ' + scenario, async t=>{
      const context = await browser.newContext({
        ...mobile ? devices['Pixel 7'] : {viewport:{width:1320,height:810}},serviceWorkers:'block',
        storageState:{cookies:[], origins:[{origin,localStorage:[
          {name:'wq_token',value:token},{name:key,value:'first'},
        ]}]},
      });
      t.after(() => context.close());
      let selected = 'first';
      const posts=[];
      let confirmedPrice;
      const errors=[];
      await context.route('**/*',async route=>{
        const req = route.request();
        const url = new URL(req.url());
        if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
        if(req.method()==='POST'){
          posts.push([url.pathname,req.headers()['x-learning-child']]);
          if (scenario==='changed-price' || scenario==='receipt-before-list-error') {
            confirmedPrice=req.postDataJSON()?.expectedPrice;
            if(scenario==='receipt-before-list-error')return route.fulfill({headers,status:201,json:{
              alreadyOwned:false,balance:30,item:{id:'chair',name:'座椅first',price:10,category:'furniture',owned:true},
            }});
            return route.fulfill({headers,status:409,json:{message:'兑换价格已变化，未扣积分。请按新价格重新确认。'}});
          }
          return route.fulfill({headers,status:409,json:{message:'fixture-only'}});
        }
        if(url.pathname.startsWith('/api/')){
          const item={id:'chair',name:'座椅'+selected,desc:'模拟',category:'furniture',price:10};
          if (posts.length && scenario==='changed-price')item.price=15;
          if (posts.length && scenario==='receipt-before-list-error' && url.pathname.endsWith('/inventory')) return route.abort();
          const api={
            '/api/children':{currentChildId:selected,items:['first','second'].map(id=>({id,nickname:id,grade:3}))},
            '/api/economy/shop':{balance:40,items:[item]},
            '/api/economy/inventory':{balance:40,items:[{...item,owned:true}]},
          };
          if(Object.hasOwn(api,url.pathname))return route.fulfill({headers,json:api[url.pathname]});
          return route.abort();
        }
        if(url.origin!==origin)return route.abort();
        if(url.pathname==='/switch')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
        const asset=resolve(root,'.'+(req.isNavigationRequest()?'/index.html':url.pathname));
        if(relative(root,asset).startsWith('..')||isAbsolute(relative(root,asset)))return route.abort();
        return route.fulfill({path:asset});
      });
      const p=await context.newPage();
      const b=await context.newPage();
      p.setDefaultTimeout(3000);
      p.on('pageerror',err=>errors.push(err.message));
      await b.goto(origin+'/switch');
      await p.goto(origin+'/#/pages/'+path+'/index');
      await p.bringToFront();
      const actionFor=()=>p.getByText(button,{exact:true});
      const action=actionFor('first');
      await action.waitFor();
      if (scenario==='changed-price'||scenario==='receipt-before-list-error') {
        await action.tap();
        await p.getByText('确认兑换',{exact:true}).tap();
        if(scenario==='changed-price'){
          await p.getByText('兑换 · 15',{exact:true}).waitFor();
          assert.equal(await p.locator('#shop-offer').count(),0);
        } else {
          await p.getByText(/物品已在背包/).first().waitFor();
          assert.equal(await action.count(),0);
        }
        assert.equal(confirmedPrice,10);
        assert.equal(posts.length,1);
        assert.deepEqual(errors,[]);
        return;
      }
      if(scenario==='cancel-offer'){
        for (const width of [320,390]) {
          await p.setViewportSize({width,height:width===320?568:844});
          await action.tap();
          const confirm=p.getByText('确认兑换',{exact:true});
          await confirm.waitFor();
          assert.match(await p.locator('#shop-offer').innerText(),/还剩 30 分/);
          const bounds=await confirm.boundingBox();
          assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=width+1&&bounds.y+bounds.height<=p.viewportSize().height+1);
          await p.getByText('再想想',{exact:true}).tap();
          await action.waitFor();
          assert(await confirm.isHidden());
          await action.tap();
          await confirm.waitFor();
          await p.getByText('房间装饰',{exact:true}).tap();
          await p.getByText('家具摆放',{exact:true}).tap();
          await action.waitFor();
          assert(await confirm.isHidden());
          assert.deepEqual(posts,[]);
        }
      }
      if(scenario==='open-confirmation'||scenario==='confirm-before-event'){
        await action.click();
        await p.getByText('确认兑换',{exact:true}).waitFor();
        assert.deepEqual(posts,[]);
      }
      selected='second';
      if(scenario==='confirm-before-event') {
        await p.getByText('确认兑换',{exact:true}).evaluate((el,k)=>{localStorage.setItem(k,'second');el.click();},key);
      } else if(scenario==='before-storage-event') {
        await action.evaluate((el,k)=>{localStorage.setItem(k,'second');el.click();},key);
      } else {
        await b.evaluate(({key,scenario,nextToken})=>{
          if(scenario==='account'){
            localStorage.setItem('wq-practice-child:next-family','second');
            localStorage.setItem('wq-learning-session-generation-v1','next');
            localStorage.setItem('wq_token',nextToken);
          } else localStorage.setItem(key,'second');
        },{key,scenario,nextToken});
      }
      await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      if(scenario==='before-storage-event') {
        assert.deepEqual(posts,[],'stale controls must never post as a sibling');
      }
      const reload=p.getByText('重新加载当前档案',{exact:true});
      await reload.waitFor({timeout:1500});
      if(scenario==='open-confirmation'||scenario==='confirm-before-event'){
        assert(await p.getByText('确认兑换',{exact:true}).isHidden(),'old offer must close on profile change');
        assert.deepEqual(posts,[],'a stale confirmation may not charge either child');
      }
      assert(!/座椅first/.test(await p.locator('body').innerText()));
      assert.equal(posts.length,0);
      assert(await action.isHidden());
      await reload.click();
      await p.getByText('座椅second',{exact:true}).waitFor();
      const newAction=actionFor('second');
      await newAction.waitFor();
      if(scenario==='sibling'||scenario==='account'){
        const request=p.waitForRequest(r=>r.method()==='POST');
        await newAction.click();
        if(path==='shop'){
          assert.deepEqual(posts,[],'the offer must wait for confirmation');
          await p.getByText('确认兑换',{exact:true}).click();
        }
        const headers = (await request).headers();
        assert.equal(headers['x-learning-child'],'second');
        assert.equal(headers.authorization,'Bearer '+(scenario==='account'?nextToken:token));
      }
      assert.deepEqual(errors,[]);
    });
  }
}
