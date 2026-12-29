// Requires all three local builds. Exercise the real batching and exercise
// planner with synthetic records, without opening a database or an HTTP port.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { test } from 'node:test';
import { chromium, webkit } from 'playwright';
import { StudyService } from '../backend-English/dist/study/study.service.js';

const account='synthetic-review';
const token=Buffer.from(JSON.stringify({sub:account})).toString('base64url')+'.test';
const unit={id:'sample-unit',title:'第 1 单元 · 单词',order:1,wordCount:26,learnedCount:26,free:true,locked:false};
const scenes=JSON.parse(readFileSync(new URL('../backend-English/src/data/pep-scenes-v1.json',import.meta.url),'utf8'));
const words=scenes.slice(0,26).map(([spelling,meaning,example,exampleZh,audio,sentence],i)=>({
  id:'word-'+i,unitId:unit.id,spelling,meaning,example,exampleZh,box:2,queueKind:'review',
  audioUrl:'pronunciation/'+audio+'.mp3',exampleAudioUrl:'pronunciation/'+sentence+'.mp3',
}));
function family(grade,due=12,wrong=26) {
  const child={id:'test-child',nickname:'练习',grade,textbookId:'test-book',newWordsPerDay:10};
  const book={id:child.textbookId,grade,publisher:'测试出版社',name:'复习用书',volume:'上册',units:[unit]};
  const plan={child,unit,textbook:book,day:'2026-12-29',reviewDue:due,reviewRemaining:30,
    studiedToday:3,dailyLimit:10,remaining:due,newRemaining:7,newBatchSize:0,streak:1,words:words.slice(0,due)};
  const misses=words.slice(0,wrong);
  const service={
    currentChild:async()=>child,store:{requireActiveLearning:async()=>{}},today:async()=>plan,
    queries:{wrong:async()=>misses,learned:async()=>words,recentFormats:async()=>new Map(),
      retest:async(_,ids)=>words.filter(w=>ids.includes(w.id))},
    prisma:{wordSkillState:{findMany:async()=>[]}},
    savePractice:async(ch,mode,title,items)=>({mode,title,words:items,grade,childId:ch.id,sessionId:randomUUID()}),
  };
  const start=dto=>StudyService.prototype.start.call(service,{id:account},dto);
  return {child,book,plan,misses,start};
}

test('review counts at grade boundaries, short queues, and the separate daily shortcut',async()=>{
  for(const [grade,count] of [[1,5],[2,5],[3,8],[6,8],[7,10],[9,10]]) {
    const {start}=family(grade);
    assert.equal((await start({mode:'review'})).words.length,count);
    assert.equal((await start({mode:'review',focus:'today'})).words.length,3);
    const mistakes=await start({mode:'review',focus:'mistakes'});
    assert.equal(mistakes.title,'错词专练');
    assert.equal(mistakes.words.length,20);
    const short=family(grade,2,1);
    assert.equal((await short.start({mode:'review'})).words.length,2);
    assert.equal((await short.start({mode:'review',focus:'mistakes'})).words.length,1);
  }
});

const origin='http://127.0.0.1:49291';
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS'};
async function enter(browser,mobile,grade,due,wrong,interrupt=false) {
  const base=resolve(mobile?process.env.QA_H5_DIST||'uniapp-English/dist/build/h5':process.env.QA_PC_DIST||'frontend-English/dist');
  const {child,book,plan,misses,start}=family(grade,due,wrong);
  const context=await browser.newContext({serviceWorkers:'block',hasTouch:mobile,isMobile:mobile,
    viewport:mobile?{width:390,height:844}:{width:1366,height:768}});
  const page=await context.newPage();
  page.setDefaultTimeout(10000);
  await page.addInitScript(({token,account,id})=>{
    localStorage.setItem('wq_token',token);
    localStorage.setItem('wq-practice-child:'+account,id);
  },{token,account,id:child.id});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const requests=[];
  let attempts=0;
  await context.route('**/*', async route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
    if(url.pathname.startsWith('/api/')) {
      const path=url.pathname.slice(4);
      if(path.startsWith('/pronunciation/'))return route.fulfill({headers,status:503});
      if(path==='/study/practice') {
        requests.push(req.postDataJSON());
        return route.fulfill({headers,json:await start(requests.at(-1))});
      }
      if(path==='/study/learned/'+unit.id) {
        ++attempts;
        if(interrupt && attempts===1)return route.fulfill({headers,status:503,json:{message:'try later'}});
        return route.fulfill({headers,json:{childId:interrupt && attempts===2?'other':child.id,items:words}});
      }
      const fixtures={
        '/children':{currentChildId:child.id,items:[child]},'/textbooks':{items:[book]},
        '/study/today':plan,'/wrong-words':{items:misses},'/reports/weekly':{child,studiedCount:3,daily:[],wrongTop:[]},
      };
      return route.fulfill({headers,json:fixtures[path]??{}});
    }
    if(url.origin!==origin)return route.abort();
    const path=['/','/home','/study'].includes(url.pathname)?'index.html':url.pathname.slice(1);
    const file=resolve(base,path);
    if(!file.startsWith(base+sep)||!existsSync(file))return route.fulfill({status:404});
    return route.fulfill({path:file});
  });
  await page.goto(origin+(mobile?'/#/pages/home/index':'/home'));
  const hub=page.locator('.learning-hub:visible');
  await hub.locator('.hub-card.learned').click();
  const cards=hub.locator('.recall-card');
  const press=text=>hub.getByText(text,{exact:true}).first().click();
  const check=async(title,size)=>{
    await page.locator('.study .tag').filter({hasText:title}).first().waitFor();
    await page.getByText('第 1 / '+size+' 题',{exact:true}).first().waitFor();
    assert.equal(requests.length,1);
    assert.deepEqual(errors,[]);
    await page.goto('about:blank');
    await context.close();
  };
  return {page,hub,cards,press,check,requests,plan,misses,context};
}

// Windows WebKit can retain the audio network process when many intercepted
// contexts share one browser. Keep the groups small and unload before closing.
async function startBrowser(t) {
  const engine=process.env.QA_H5_ENGINE==='webkit'?webkit:chromium;
  if (engine===webkit && process.platform==='win32') {
    // Detached WebKit network helpers can retain a copy of an exited worker's
    // pipes. Release only this runner's inherited pipes after a clean OS exit.
    const server=await webkit.launchServer({host:'127.0.0.1'});
    const worker=server.process();
    let browser;
    t.after(async()=>{
      try { await browser?.close(); }
      finally {
        let done=false;
        const releasePipes=code=>{
          if(code!==0)return;
          setTimeout(()=>{
            if(!done)for(const pipe of worker.stdio)pipe?.destroy?.();
          },1200).unref();
        };
        if(worker.exitCode!==null)releasePipes(worker.exitCode);
        else worker.once('exit',releasePipes);
        try { await server.close(); } finally { done=true; }
        assert.equal(worker.exitCode,0,'WebKit worker did not exit successfully');
      }
    });
    browser=await webkit.connect(server.wsEndpoint());
    return browser;
  }
  const browser=await engine.launch(engine===chromium?{executablePath:process.env.QA_CHROMIUM_EXECUTABLE||undefined}:{});
  t.after(()=>browser.close());
  return browser;
}

for(const mobile of [false,true]) {
const label = mobile ? 'H5' : 'PC';
test(label+' restores pending review counts without mixing new queue sizes',async t=>{
  const browser=await startBrowser(t);
  // A saved packet wins over a changed queue, including an empty queue.
  // Keep the actual question count on the launch button, not tomorrow's size.
  for(const scenario of ['due','mistakes','unit']) {
    const original=await enter(browser,mobile,3,2,1);
    const {page,hub,press,plan,misses,requests,context}=original;
    try {
      const first=scenario==='due'?'复习今天到期的 2 词':scenario==='mistakes'?'只练错词（1 词）':'开始复习 · 20 个词';
      const count=scenario==='due'?2:scenario==='mistakes'?1:20;
      await press(first);
      const indicator=page.getByText('第 1 / '+count+' 题',{exact:true}).first();
      await indicator.waitFor();
      assert.equal(requests.length,1);
      plan.day='2026-12-30';plan.words=words.slice(2,8);plan.reviewDue=plan.remaining=plan.words.length;
      misses.length=0;
      await page.goto(origin+(mobile?'/#/pages/home/index':'/home'));
      await hub.locator('.hub-card.learned').click();
      const name=scenario==='due'?'到期复习':scenario==='mistakes'?'错词专练':'复习';
      const label='继续上次'+name+' · 第 1 / '+count+' 题';
      await hub.getByText(label,{exact:true}).waitFor();
      if(scenario==='due'){
        await hub.getByText(/今日计划有 6 个到期词/).waitFor();
        assert.equal(await hub.getByText('复习今天到期的 6 词',{exact:true}).count(),0);
      }else await hub.getByText('复习今天到期的 6 词',{exact:true}).waitFor();
      await press(label);
      await indicator.waitFor();
      assert.equal(requests.length,1);
    } finally { await page.goto('about:blank');await context.close(); }
  }
});
test(label+' matches displayed and served due counts at grade boundaries',async t=>{
  const browser=await startBrowser(t);
  for(const [grade,count] of [[2,5],[3,8],[7,10]]) {
    const {press,check}=await enter(browser,mobile,grade,12,26);
    await press('今天到期 12 词，先复习 '+count+' 词');
    await check('到期复习',count);
  }
});
test(label+' review mistakes, mask, locate again and pick a learned word',async t=>{
  const browser=await startBrowser(t);
  const wrong=await enter(browser,mobile,3,2,26);
  await wrong.press('只练错词 · 先练 20 词（共 26 词）');
  await wrong.check('错词专练',20);
  const short=await enter(browser,mobile,3,2,1);
  await short.hub.getByText('复习今天到期的 2 词',{exact:true}).waitFor();
  await short.press('只练错词（1 词）');
  await short.check('错词专练',1);

  const {page,hub,cards,press,requests,check}=await enter(browser,mobile,3,0,0,true);
  await press('重试');
  await hub.locator('.hub-tip').filter({hasText:'还没读到当前档案的词卡，请重试。'}).waitFor();
  assert.equal(await cards.count(),0);
  await press('重试');
  const status=hub.locator('.card-audio-status');
  await status.getByText(/还需补齐/).first().waitFor();
  await press('遮住英文');
  assert.equal(await cards.count(),20);
  assert.ok(!(await status.innerText()).includes(words[0].spelling));
  await status.getByText('补齐录音',{exact:true}).waitFor();
  await press('显示全部英文');
  const card=hub.locator('.highlight-word');
  const locate=async()=>{
    await hub.locator('.focus-panel input').fill(words[19].spelling);
    await hub.locator('.focus-panel .hub-link').filter({hasText:'第20词'}).click();
    await page.waitForFunction(()=>{
      const node=document.querySelector('.highlight-word');
      const bounds=node?.getBoundingClientRect();
      return bounds && bounds.top>=0 && bounds.bottom<=innerHeight-50 && getComputedStyle(node).outlineStyle!=='none';
    });
  };
  await locate();
  const select=card.locator('.select-word');
  const background=()=>select.evaluate(el=>getComputedStyle(el).backgroundColor);
  const before=await background();
  await select.click();
  assert.notEqual(await background(),before);
  await locate();
  await press('遮住英文');
  await press('只练选中 1 词');
  await check('选词复习',1);
  assert.deepEqual(requests[0],{mode:'review',wordIds:[words[19].id]});
});
}
