// Isolated PC/H5 purchase and item controls. All network requests are intercepted, including POSTs.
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
  [false,'member','模拟开通套餐'], [true,'member','模拟开通套餐'],
  [true,'shop','兑换 · 10'], [true,'bag','应用到房间'],
]) {
  const root = resolve(mobile ? process.env.QA_H5_DIST || 'uniapp-English/dist/build/h5'
                              : process.env.QA_PC_DIST || 'frontend-English/dist');
  for (const scenario of ['sibling','account','before-storage-event',...path==='member'?['late-order']:[]]) {
    test((mobile?'H5':'PC') + ' ' + path + ' protects actions during ' + scenario, async t=>{
      const context = await browser.newContext({
        ...mobile ? devices['Pixel 7'] : {viewport:{width:1320,height:810}},serviceWorkers:'block',
        storageState:{cookies:[], origins:[{origin,localStorage:[
          {name:'wq_token',value:token},{name:key,value:'first'},
        ]}]},
      });
      const release = Promise.withResolvers();
      const firstOrder = Promise.withResolvers();
      t.after(async () => { release.resolve(); await context.close(); });
      let selected = 'first';
      const posts=[];
      const errors=[];
      await context.route('**/*',async route=>{
        const req = route.request();
        const url = new URL(req.url());
        if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
        if(req.method()==='POST'){
          posts.push([url.pathname,req.headers()['x-learning-child']]);
          if(url.pathname==='/api/membership/orders'){
            assert.deepEqual(req.postDataJSON(),{planId:'test',expectedName:'套餐'+selected,expectedPrice:123,expectedDays:40});
            firstOrder.resolve();
            if(scenario==='late-order') await release.promise;
            return route.fulfill({headers,json:{allowMock:true,orderId:'fixture-only',channel:'mock',payMode:'mock',planId:'test',planDays:40,planName:'套餐'+selected,amount:123}});
          }
          return route.fulfill({headers,status:409,json:{message:'fixture-only'}});
        }
        if(url.pathname.startsWith('/api/')){
          const item={id:'chair',name:'座椅'+selected,desc:'模拟',category:'furniture',price:10};
          const api={
            '/api/children':{currentChildId:selected,items:['first','second'].map(id=>({id,nickname:id,grade:3}))},
            '/api/membership/status':{active:true,allowMock:true,wechatPayReady:false,planName:'订单'+selected,endAt:'2030-01-01'},
            '/api/membership/plans':{items:[{id:'test',name:'套餐'+selected,days:40,highlight:selected==='second',price:123,desc:'模拟'}]},
            '/api/membership/orders':{items:[{id:'old',planName:'记录'+selected,status:'paid',amount:123,channel:'模拟',createdAt:'2026-01-01T00:00'}]},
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
      await p.goto(origin+(mobile?'/#/pages/'+path+'/index':'/member'));
      await p.bringToFront();
      const actionFor=(child)=>p.getByText(path==='member' ? button+child : button,{exact:true});
      const action=actionFor('first');
      await action.waitFor();
      if(scenario==='late-order'){
        await action.click();
        await Promise.race([firstOrder.promise,p.waitForTimeout(1000)]);
        assert.deepEqual(posts,[['/api/membership/orders','first']]);
      }
      selected='second';
      if(scenario==='before-storage-event') {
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
      release.resolve();
      await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      if(scenario==='before-storage-event') {
        assert.deepEqual(posts,[],'stale controls must never post as a sibling');
      }
      const reload=p.getByText('重新加载当前档案',{exact:true});
      await reload.waitFor({timeout:1500});
      assert(!/套餐first|座椅first|记录first|订单first/.test(await p.locator('body').innerText()));
      assert.equal(posts.length,scenario==='late-order'?1:0);
      assert(await action.isHidden());
      await reload.click();
      await p.getByText((path==='member'?'套餐':'座椅')+'second',{exact:true}).waitFor();
      const newAction=actionFor('second');
      await newAction.waitFor();
      if(path==='member')await p.getByText('有效期 40 天',{exact:true}).waitFor();
      if(scenario==='sibling'||scenario==='account'){
        const request=p.waitForRequest(r=>r.method()==='POST');
        await newAction.click();
        const headers = (await request).headers();
        assert.equal(headers['x-learning-child'],'second');
        assert.equal(headers.authorization,'Bearer '+(scenario==='account'?nextToken:token));
      }
      assert.deepEqual(errors,[]);
    });
  }
}
