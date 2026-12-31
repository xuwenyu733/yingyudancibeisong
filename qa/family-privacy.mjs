// Run against PC and H5 dist folders. All requests are fulfilled inside the
// disposable browser context. No family credentials or live services are used.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startBrowser } from './review-browser.mjs';
import { resolve, sep } from 'node:path';
import { existsSync } from 'node:fs';

const source='http://127.0.0.1:49283';
const family='fixture-private-family';
const token=Buffer.from(JSON.stringify({sub:family,sid:'ba17fc05-228d-47bc-8694-44d54ff6a7fd'})).toString('base64url')+'.test';
const currentKey='wq-practice-child:'+family;
const childA={id:'one',grade:2,nickname:'隐私甲',textbookId:'test-book',newWordsPerDay:8};
const childB={...childA,id:'two',nickname:'隐私乙'};
const title='甲的测试副本';
const privateAnswer='fixture-answer-A';
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS'};
for(const [client,folder,url] of [
  ['PC',process.env.QA_PC_DIST||'frontend-English/dist','/parent'],
  ['H5',process.env.QA_H5_DIST||'uniapp-English/dist/build/h5','/#/pages/parent/index'],
])test(client+' privacy dialog isolates child changes, background confirmation and repeat sign-in',async t=>{
  const root=resolve(folder);
  const browser=await startBrowser(t);
  const context=await browser.newContext({serviceWorkers:'block',viewport:client==='PC'?{width:1350,height:850}:{width:390,height:844}});
  const gate=Promise.withResolvers();
  let current=childA;
  const errors=[];
  let submitted=0;
  await context.route('**/*',async route=>{
    const request=route.request(),location=new URL(request.url());
    if (request.method()==='OPTIONS')return route.fulfill({status:204,headers});
    if (location.pathname.startsWith('/api/')) {
      const path=location.pathname.slice(4);
      if(path==='/auth/guardian/erase')submitted++;
      const child=current;
      if(path==='/auth/guardian/privacy' && child===childA)await gate.promise;
      const calls={
        '/auth/guardian/privacy':{acceptedAt:'2026-11-01T00:00:00Z',version:'version-'+child.id},
        '/children':{currentChildId:child.id,items:[childA,childB]},
        '/textbooks':{items:[]},
        '/reports/weekly':{child,daily:[],wrongTop:[],studiedCount:0,accuracy:0,activeDays:0,streak:0},
        '/reminders/status':{enabled:false,accepted:false},
      };
      return route.fulfill({json:calls[path]||{},headers});
    }
    if(location.origin!==source)return route.abort();
    if(location.pathname==='/other')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Sibling</title>'});
    const asset=['/parent','/'].includes(location.pathname)?'index.html':location.pathname.slice(1);
    const full=resolve(root,asset);
    if(!full.startsWith(root+sep)||!existsSync(full))return route.fulfill({status:404});
    return route.fulfill({path:full});
  });
  const sibling=await context.newPage();
  await sibling.goto(source+'/other');
  await sibling.evaluate(({token,key,title,answer,family})=>{
    localStorage.setItem('wq_token',token);
    localStorage.setItem('wq_nickname','old-display-name');
    localStorage.setItem('wq_last_session_wrongs','old-session-answers');
    localStorage.setItem(key,'one');
    localStorage.setItem('wq-practice-conflict:'+family+':one:copy1:1',JSON.stringify({
      childId:'one',sessionId:'copy1',title,answers:[{answer}]
    }));
  },{token,key:currentKey,title,answer:privateAnswer,family});
  const page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(8000);
  await page.goto(source+url);
  const dialog=page.locator('.privacy-body');
  const open=()=>page.getByText('隐私与数据管理',{exact:true}).click();
  const activeName=page.locator(client==='PC'?'.name-row h2':'.child-card .profile-name');
  await activeName.filter({hasText:childA.nickname}).waitFor();
  assert.deepEqual(await page.evaluate(()=>['wq_nickname','wq_last_session_wrongs'].map(k=>localStorage.getItem(k))),[null,null]);
  try {
    const pending=page.waitForRequest(r=>r.url().endsWith('/guardian/privacy'));
    await open();
    await pending;
    await dialog.getByText(title,{exact:false}).click();
    await dialog.getByText(privateAnswer,{exact:false}).waitFor();
    current=childB;
    await sibling.evaluate(key=>localStorage.setItem(key,'two'),currentKey);
    await activeName.filter({hasText:childB.nickname}).waitFor();
    assert.equal(await page.getByText(privateAnswer,{exact:false}).count(),0);
    assert.equal(await dialog.count(),0);
  }finally{gate.resolve()}
  await open();
  await dialog.getByText('version-two',{exact:false}).waitFor();
  assert.doesNotMatch(await dialog.innerText(),/甲的测试副本|fixture-answer-A|version-one/);
  // With an unsubmitted confirmation form open, background the app. A
  // household sharing the screen must not inherit an armed delete action.
  await dialog.getByText('删除孩子档案 · 隐私乙',{exact:true}).click();
  const input=css=>dialog.locator(css+(client==='PC'?'':' input'));
  await input('.erase-phrase').fill('删除孩子档案');
  await input('.guardian-account').fill('example-only');
  await input('.guardian-password').fill('test-only-placeholder');
  const danger=dialog.locator('.privacy-danger');
  assert.equal(await danger.isEnabled(),true);
  const showing=visible=>page.evaluate(show=>{
    Object.defineProperty(document,'hidden',{configurable:true,value:!show});
    Object.defineProperty(document,'visibilityState',{configurable:true,value:show?'visible':'hidden'});
    document.dispatchEvent(new Event('visibilitychange'));
  },visible);
  await showing(false);
  await showing(true);
  await activeName.filter({hasText:childB.nickname}).waitFor();
  if(await dialog.count()){
    assert.ok(await danger.isDisabled());
    for(const key of ['.guardian-password','.guardian-account','.erase-phrase']){
      assert.equal((await input(key).inputValue()).length,0);
    }
    await dialog.getByText('取消',{exact:true}).click();
  }
  // The same account and selected child can still belong to a fresh login.
  await open();
  await dialog.getByText('version-two',{exact:false}).waitFor();
  await sibling.evaluate(()=>localStorage.setItem('wq-learning-session-generation-v1','session-after-sign-in'));
  await dialog.waitFor({state:'detached'});
  await activeName.filter({hasText:childB.nickname}).waitFor();
  assert.equal(submitted,0);
  assert.deepEqual(errors,[]);
});
