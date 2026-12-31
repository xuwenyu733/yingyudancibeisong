// Run after both web builds. The browser contacts only synthetic fixtures.
import assert from 'node:assert/strict';
import test from 'node:test';
import {resolve,sep} from 'node:path';
import {existsSync} from 'node:fs';
import { startBrowser } from './review-browser.mjs';

const origin='http://127.0.0.1:49287', family='device-review', key='wq-practice-child:'+family;
const token=Buffer.from(JSON.stringify({sub:family,sid:'198fda50-42f9-49ba-a3ae-ea491d8e7a3d'})).toString('base64url')+'.fixture';
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS'};
const time='2026-12-30T00:00:00Z';
const login=(id,current=false)=>({id,current,name:'设备'+id,createdAt:time,lastSeenAt:time});
const me=login('本机',true);
const child={id:'first',grade:3,nickname:'家庭演练',textbookId:'test-book',newWordsPerDay:10};

for(const mobile of [false,true])test((mobile?'H5':'PC')+' other logins: cursor, cancel, new device and lost reply',async t=>{
  const root=resolve(mobile?process.env.QA_H5_DIST||'uniapp-English/dist/build/h5':process.env.QA_PC_DIST||'frontend-English/dist');
  const browser=await startBrowser(t);
  const context=await browser.newContext({serviceWorkers:'block',viewport:mobile?{width:360,height:750}:{width:1370,height:860},
    hasTouch:mobile,isMobile:mobile,storageState:{cookies:[],origins:[{origin,localStorage:[
      {name:'wq_token',value:token},{name:key,value:child.id}
    ]}]}});
  let devices=[{...me,alias:'书房平板',lastSeenAt:'invalid'},login('tail'),login('next'),login('last')];
  let stamp='a'.repeat(64);
  const writes=[],pages=[];
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(request.method()==='OPTIONS')return route.fulfill({status:204,headers});
    if(url.pathname.startsWith('/api/')){
      const path=url.pathname.slice(4);
      const respond=(json,status=200)=>route.fulfill({headers,json,status});
      if(path==='/auth/devices'){
        const after=url.searchParams.get('cursor');
        if(after)pages.push(after);
        const start=after?devices.findIndex(d=>d.id===after)+1:0;
        if(after&&!start)return respond({message:'登录记录发生变化。'},409);
        const items=devices.slice(start,start+2);
        const nextCursor=(start+items.length<devices.length)?items.at(-1).id:undefined;
        return respond({items,selection:stamp,nextCursor,total:devices.length});
      }
      if(path==='/auth/devices/tail/revoke'){
        writes.push('tail');
        devices=devices.filter(row=>row.id!=='tail');stamp='b'.repeat(64);
        return respond({revoked:true},201);
      }
      if(path==='/auth/devices/revoke-others'){
        writes.push(request.postDataJSON().selection);
        if(writes.length===2){
          devices=[me,login('新手机')];stamp='c'.repeat(64);
          return respond({message:'登录记录已变化，请重新核对其他登录。'},409);
        }
        devices=[me];stamp='d'.repeat(64);
        return route.abort('connectionreset');
      }
      return respond(({
        '/children':{items:[child],currentChildId:child.id},'/textbooks':{items:[]},
        '/reminders/status':{enabled:false,accepted:false,mode:'mock'},
        '/reports/weekly':{child,wrongTop:[],daily:[],studiedCount:0,accuracy:0,activeDays:0,streak:0}
      })[path]||{});
    }
    if(url.origin!==origin)return route.abort();
    const file=resolve(root,['/','/parent'].includes(url.pathname)?'index.html':url.pathname.slice(1));
    return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
  });
  const page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(9000);
  await page.goto(origin+(mobile?'/#/pages/parent/index':'/parent'));
  const btn=label=>page.getByText(label,{exact:typeof label==='string'}).filter({visible:true}).first();
  const press=label=>mobile?btn(label).tap():btn(label).click();
  const fill=async()=>{
    const inputs=page.locator('.device-fields:visible input');
    await inputs.first().fill('family-test');
    await inputs.nth(1).fill('only-for-tests-123');
  };
  await press('查看登录设备');
  await btn(/已显示 2 \/ 4 次登录/).waitFor();
  assert.match(await page.locator('.device-row').first().innerText(),/设备类型\s*设备本机/);
  assert.match(await page.locator('.device-row').first().innerText(),/时间待核对/);
  assert.doesNotMatch(await page.locator('.device-row').first().innerText(),/NaN/);
  await press('让这次登录退出');
  await fill();
  await press('收起登录设备');
  assert.equal(await page.locator('.device-row').count(),0);
  assert.equal(await page.locator('.device-fields input:visible').count(),0);
  await press('查看登录设备');
  await press('让这次登录退出');
  assert.equal(await page.locator('.device-fields:visible input').nth(1).inputValue(),'');
  await fill();await press('确认退出这次登录');
  await btn('设备next').waitFor();
  await press(/更多登录记录/);await btn('设备last').waitFor();
  assert.deepEqual(pages,['next']);
  await press(/退出其他所有登录/);await fill();
  await page.locator('.device-fields:visible').getByText('取消',{exact:true}).click();
  assert.deepEqual(writes,['tail']);
  await press(/退出其他所有登录/);
  const fields=page.locator('.device-fields:visible input');
  assert.equal(await fields.nth(1).inputValue(),'');
  await fill();await press('确认只保留当前登录');
  await btn('设备新手机').waitFor();
  assert.equal(await page.locator('.device-fields:visible').count(),0);
  await press(/退出其他所有登录/);await fill();await press('确认只保留当前登录');
  await btn('已核对，只保留当前登录。').waitFor();
  await btn(/目前只有这次登录/).waitFor();
  assert.deepEqual(writes,['tail','b'.repeat(64),'c'.repeat(64)]);
  assert.equal(await page.locator('.device-row').count(),1);
  assert.deepEqual(errors,[]);
  await page.goto('about:blank');await context.close();
});
