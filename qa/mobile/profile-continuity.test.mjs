// Standalone browser tests. Only bundled assets and intercepted fixture APIs are used.
import assert from 'node:assert/strict';
import { resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { devices } from 'playwright';
import { startBrowser } from '../review-browser.mjs';
import { phraseRecall } from '../../packages/learning-core/phrase-recall.ts';
import test from 'node:test';

const origin = 'http://127.0.0.1:49991';
const token = sub => Buffer.from(JSON.stringify({sub})).toString('base64url') + '.fixture';
const headers = {'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'*',
  'Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
const childKey = 'wq-practice-child:alpha';
const browser = await startBrowser(test);

async function launch(t,mobile,api,withProfile = true) {
  const root = resolve(mobile ? process.env.QA_H5_DIST || 'uniapp-English/dist/build/h5'
                              : process.env.QA_PC_DIST || 'frontend-English/dist');
  const ctx = await browser.newContext({
    ...mobile ? devices['Pixel 7'] : {viewport:{width:1320,height:810}},
    serviceWorkers:'block',
    storageState:{cookies:[],origins:[{origin,localStorage:withProfile ? [
      {name:'wq_token',value:token('alpha')},{name:childKey,value:'first'},
    ] : []}]},
  });
  t.after(() => ctx.close());
  ctx.setDefaultTimeout(7500);
  await ctx.route('**/*',async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({status:204,headers});
    if (url.pathname.startsWith('/api/')) {
      const json = await api(req,url.pathname.slice(4));
      if(json?.fixtureHttpStatus)return route.fulfill({headers,status:json.fixtureHttpStatus,json:{message:json.message}});
      return route.fulfill({headers,json:json ?? {}});
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/room/' && url.searchParams.has('host')) {
      return route.fulfill({contentType:'text/html',body:'<!doctype html><p>小屋预览</p><button class="room-profile-close" aria-label="关闭个人主页" onclick="this.hidden=true">关闭</button>'});
    }
    if (url.pathname === '/blank') return route.fulfill({contentType:'text/html',body:'<title>switch</title>'});
    const path = resolve(root,'.' + (req.isNavigationRequest() ? '/index.html' : url.pathname));
    if (relative(root,path).startsWith('..') || isAbsolute(relative(root,path))) return route.abort();
    return route.fulfill({path});
  });
  return ctx;
}

for (const mobile of [false,true]) {
  const label = mobile ? 'H5' : 'PC';
  test(label+' keeps a review limit separate from new words and handles conflict, zero and rejected saves',async t=>{
    let limit=40;
    let step='offline';
    const sent=[];
    const profile=()=>({id:'first',grade:3,textbookId:'pep-g3a-v1',nickname:'小满',newWordsPerDay:10,paceWithReviews:true,reviewLimitPerDay:limit});
    const ctx=await launch(t,mobile,(req,path)=>{
      if(path==='/children')return {currentChildId:'first',items:[profile()]};
      if(path==='/reports/weekly')return {child:profile(),daily:[],wrongTop:[],studiedCount:0,period:{start:'2026-12-05',end:'2026-12-11'}};
      if(path==='/textbooks')return {items:[{id:'pep-g3a-v1',name:'三年级英语',grade:3,volume:'上册',units:[]}]};
      if(path==='/reminders/status')return {enabled:false,accepted:false,mode:'mock'};
      if(path==='/children/first/daily-goal'){
        const body=req.postDataJSON();sent.push(body);
        if(step==='offline')return {fixtureHttpStatus:503};
        if(step==='conflict'){limit=6;return {fixtureHttpStatus:409}}
        limit=body.reviewLimitPerDay;
        return profile();
      }
    });
    const p=await ctx.newPage();
    if(mobile)await p.setViewportSize({width:320,height:640});
    await p.goto(origin+(mobile?'/#/pages/parent/index':'/parent'));
    const editor=p.locator('.daily-target:visible');
    const review=editor.getByLabel('每日计入的复习题数',{exact:true});
    const save=editor.locator('.goal-save');
    await review.waitFor();
    assert.equal(await review.evaluate(el=>el.selectedIndex),40);
    assert.equal(await review.locator('option').count(),41);
    await review.selectOption({index:0});
    await editor.getByText(/暂停安排计分复习|只做自由巩固/).first().waitFor();
    await p.getByRole('button',{name:/返回孩子的学习页/}).first().click();
    await p.locator('.goal-confirm').getByText(/复习只做自由巩固，不再计分/).waitFor();
    await p.getByText('继续编辑',{exact:true}).click();
    assert.equal(await review.evaluate(el=>el.selectedIndex),0);
    assert.equal(sent.length,0);
    await save.click();
    await editor.getByText(/未能确认保存/).waitFor();
    assert.equal(sent[0].newWordsPerDay,10);
    assert.equal(sent[0].reviewLimitPerDay,0);
    assert.equal(sent[0].expectedReviewLimitPerDay,40);
    assert.equal(await review.evaluate(el=>el.selectedIndex),0);
    step='conflict';
    await save.click();
    await editor.getByText(/目标已在别处更新/).waitFor();
    assert.equal(await save.isDisabled(),true);
    await editor.getByText('重新读取目标',{exact:true}).click();
    await editor.getByText(/已保存 6 题/).waitFor();
    step='save';
    await review.selectOption({index:0});await save.click();
    await editor.getByText(/每日目标已更新/).waitFor();
    assert.equal(limit,0);assert.equal(sent.length,3);assert.equal(sent[2].expectedReviewLimitPerDay,6);
    await editor.getByText(/已保存 0 题/).waitFor();
    if(mobile)assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await p.goto('about:blank');
  });

  test(label+' a capped theme offers only learned words, keeps course audio, and shows practice credit before answering',async t=>{
    const unitId='original-g2-home-v1-garden',id=unitId+'-w01',other=unitId+'-w02';
    const child={id:'first',grade:2,nickname:'小叶'};
    const sent=[];
    const ctx=await launch(t,mobile,(req,path)=>{
      if(path==='/study/today')return {child,day:new Date().toISOString().slice(0,10),needChild:false,
        words:[],studiedToday:3,dailyLimit:3,newRemaining:0,reviewLimit:0,reviewRemaining:0,
        courseWords:[{id,unitId,review:true},{id:other,unitId,review:false}]};
      if(path==='/children')return {currentChildId:'first',items:[child]};
      if(path==='/textbooks')return {items:[{id:'prior',units:[{id:unitId,wordCount:8,learnedCount:1}]}]};
      if(path==='/economy/missions')return {balance:5,tasks:[],checkIn:{done:true,streak:1,reward:10}};
      if(path==='/study/practice'){
        sent.push(req.postDataJSON());
        return {sessionId:randomUUID(),childId:'first',grade:2,title:'选词复习',creditableReviews:0,
          words:[{id,unitId,meaning:'种植',spelling:'plant',example:'We plant a seed in a pot.',exercise:'write'}]};
      }
    });
    const p=await ctx.newPage();
    if(mobile)await p.setViewportSize({width:320,height:640});
    await p.goto(origin+(mobile?'/#/pages/pet/tasks':'/partner/tasks'));
    const row=p.locator('[data-course-id="garden-v1"]');
    await row.getByText(/巩固本课学过的词，不计分/).waitFor();
    assert(!await row.getByText(/明天再/).count());
    assert.equal(await p.locator('[data-course-id="balcony-v1"] .course-review').count(),0);
    await row.getByText('只练本课已学的 1 个词',{exact:true}).click();
    await p.locator('.review-notice').waitFor();
    assert.match(await p.locator('.review-notice').innerText(),/不增加积分或周报词次/);
    assert.equal(sent.length,1);
    assert.equal(sent[0].mode,'review');
    assert.deepEqual(sent[0].wordIds,[id]);
    assert(!p.url().includes(id));
    assert.match(p.url(),/from=tasks/);
    const raw=await p.evaluate(()=>JSON.parse(localStorage.getItem('wq-practice-v1:alpha:first:review|||original-g2-home-v1-garden-w01')));
    assert.match(raw.words[0].audioUrl,/garden-v1\/plant\.mp3$/);
    assert(raw.words[0].courseImage);
    await p.goto(origin+(mobile?'/#/pages/pet/tasks':'/partner/tasks'));
    await row.getByText('回顾学过的词（不限本课）',{exact:true}).click();
    await p.locator('.review-notice').waitFor({timeout:3500});
    assert.equal(sent.length,2);
    assert.equal(sent[1].mode,'review');
    assert.equal(sent[1].focus,'learned');
    assert.equal(sent[1].unitId,unitId);
  });

  test(label+' finds unfinished, available and finished unit tests across books without starting a paper',async t=>{
    const child={id:'first',nickname:'小林',grade:3,textbookId:'book-a',newWordsPerDay:6};
    const first={id:'a',title:'家人',order:1,wordCount:3,learnedCount:1};
    const second={...first,id:'b',order:2,title:'宠物',learnedCount:3};
    const third={...second,id:'c',title:'天气',unitTest:{status:'started'}};
    const done={...second,id:'d',title:'花朵',unitTest:{status:'done',correct:2,total:3,day:'2026-12-08'}};
    const books=[{id:'book-a',grade:3,name:'三年级上册',volume:'上册',units:[first,second]},
      {id:'book-b',grade:3,name:'三年级下册',volume:'下册',units:[third,done]}];
    const sent=[];
    const ctx=await launch(t,mobile,(req,path)=>{
      if(req.method()==='POST')sent.push(path);
      if(path==='/children')return {currentChildId:'first',items:[child]};
      if(path==='/study/today')return {child,needChild:false,textbook:books[0],unit:first,
        words:[],newBatchSize:0,introducedToday:0,studiedToday:0,reviewDue:0,streak:1,remaining:0,dailyLimit:6,newRemaining:6};
      if(path==='/textbooks')return {items:books};
      if(path==='/reports/weekly')return {child,daily:[],wrongTop:[],studiedCount:0};
      if(path==='/study/review')return {words:[],totalWrong:0};
      if(path==='/economy/missions')return {balance:10,tasks:[],checkIn:{done:true}};
    });
    const p=await ctx.newPage();
    if(mobile)await p.setViewportSize({width:320,height:660});
    await p.goto(origin+(mobile?'/#/pages/home/index':'/home'));
    await p.locator('.hub-card.unitTest .hub-note').filter({hasText:'1 份待交卷'}).waitFor();
    await p.locator('.hub-card.unitTest').click();
    const hub=p.locator('.hub-content');
    const state=title=>hub.getByText(title,{exact:true}).waitFor();
    await state('继续单元测试');
    await hub.getByText(/^可开卷/).click();
    await state('开始单元测试');
    await hub.getByText(/^已交卷/).click();
    await hub.getByText(/已完成 · 答对 2 \/ 3 题/).waitFor();
    await hub.getByText(/^待交卷/).click();
    await state('继续单元测试');
    assert.deepEqual(sent,[]);
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  });

  test(label+' reducing review credit after a draft keeps every answer while explaining the new allowance',async t=>{
    const child={id:'first',grade:3,nickname:'小满',textbookId:'book',paceWithReviews:true,newWordsPerDay:5};
    const words=['nice','meet','you'].map((spelling,i)=>({id:spelling,unitId:'spring',spelling,meaning:['友好的','见到','你'][i],
      queueKind:'review',exercise:'write'}));
    const saved={sessionId:randomUUID(),childId:child.id,grade:3,title:'先复习 3 个词',words,
      creditableReviews:3,dailyPractice:true,steps:words.map((_,word)=>({word,retry:false})),
      writtenAt:Date.now(),answers:[],cursor:0,picked:'',typed:'ni',correct:false};
    let issued=0;
    const ctx=await launch(t,mobile,(_req,path)=>{
      if(path==='/study/practice')issued++;
      if(path==='/children')return {currentChildId:child.id,items:[child]};
      if(path==='/study/today')return {child,day:new Date(Date.now()+8*3600000).toISOString().slice(0,10),textbook:{id:'book',name:'英语'},
        words:words.slice(0,2),newBatchSize:0,suggestedNew:0,studiedToday:0,introducedToday:0,
        reviewedToday:0,reviewDue:2,reviewBacklog:3,reviewLimit:2,reviewRemaining:2,newRemaining:5,dailyLimit:5,streak:1,remaining:2};
      if(path==='/textbooks')return {items:[]};
      if(path==='/reports/weekly')return {child,daily:[],wrongTop:[],studiedCount:0};
      if(path==='/study/review')return {words:[],totalWrong:0};
      if(path==='/economy/missions')return {balance:10,tasks:[],checkIn:{done:true}};
    });
    const p=await ctx.newPage();
    await p.goto(origin+'/blank');
    await p.evaluate(row=>localStorage.setItem('wq-practice-v1:alpha:first:review||today|',JSON.stringify(row)),saved);
    await p.goto(origin+(mobile?'/#/pages/home/index':'/home'));
    const hero=p.locator('.wq-lesson-hero:visible');
    await hero.getByText(/上次的 3 题复习/).waitFor();
    await hero.getByText(/本组最多计入 2 题/).waitFor();
    await hero.getByText('继续这组练习',{exact:true}).click();
    await p.getByText(/预计本组 2 题计入复习，另 1 题只作巩固/).waitFor();
    assert.equal(await p.locator('.write-box input').inputValue(),'ni');
    assert.equal(issued,0);
  });

  test(label+' explains a review-only day and zero review allowance without showing a zero denominator',async t=>{
    let paused=false;
    const child={id:'first',nickname:'小满',grade:3,textbookId:'pep-g3a-v1',paceWithReviews:true,newWordsPerDay:10};
    const ctx=await launch(t,mobile,(_req,path)=>{
      if(path==='/children')return {currentChildId:'first',items:[child]};
      if(path==='/study/today')return {
        child,day:new Date(Date.now()+8*3600000).toISOString().slice(0,10),needChild:false,textbook:{id:child.textbookId,name:'英语'},
        words:[{id:'day',spelling:'day',meaning:'天',queueKind:paused?'new':'review'}],
        unit:{id:'spring',title:'第 1 单元 · 春天'},newBatchSize:paused?1:0,suggestedNew:paused?1:0,
        studiedToday:1,introducedToday:0,reviewedToday:1,reviewDue:paused?0:1,reviewBacklog:2,reviewLimit:paused?0:2,
        reviewRemaining:paused?0:1,newRemaining:10,dailyLimit:10,streak:1,remaining:1};
      if(path==='/textbooks')return {items:[]};
      if(path==='/reports/weekly')return {child,daily:[],wrongTop:[],studiedCount:1};
      if(path==='/study/review')return {words:[],totalWrong:0};
      if(path==='/economy/missions')return {balance:10,tasks:[],checkIn:{done:true}};
    });
    const p=await ctx.newPage();
    if(mobile)await p.setViewportSize({width:320,height:640});
    await p.goto(origin+(mobile?'/#/pages/home/index':'/home'));
    const hero=p.locator('.wq-lesson-hero:visible');
    await hero.getByText('先复习 1 个词',{exact:true}).waitFor();
    const first=await hero.innerText();
    assert.doesNotMatch(first,/0\s*\/\s*0|建议\s*0\s*个|新词学好啦/);
    assert.match(first,/复习已计入 1 题/);
    assert.equal(await hero.locator('.progress').count(),0);
    paused=true;
    await p.reload();
    await hero.getByText('开始学 1 个词',{exact:true}).waitFor();
    assert.match(await hero.innerText(),/复习可自由巩固，不计分/);
    assert.equal(await hero.locator('[role="progressbar"]').getAttribute('aria-valuemax'),'1');
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  });

  test(label+' parents can hide and revisit a card without exposing an edited answer or writing a score',async t=>{
    const profile={id:'first',nickname:'亲子',grade:2};
    let definition='阳光',writes=0;
    const ctx=await launch(t,mobile,(req,path)=>{
      if(req.method()==='POST')writes++;
      if(path==='/children')return {currentChildId:'first',items:[profile]};
      if(path==='/reports/weekly')return {
        child:profile,daily:[],wrongTop:[],studiedCount:3,accuracy:67,activeDays:1,streak:1,
        firstAttempts:{independent:1,choice:1,missed:1,hint:0,reading:0,unknown:0},
        practiceStats:{distinctWords:2,reviewAttempts:1,recoveredWords:1},
        period:{start:'2026-12-05',end:'2026-12-11'},familyPractice:[
          {id:'one',spelling:'sun',meaning:definition,reason:'练习'},
          {id:'two',spelling:'moon',meaning:'月亮',reason:'复习'},
        ],
      };
    });
    const p=await ctx.newPage();
    if(mobile)await p.setViewportSize({width:320,height:640});
    await p.goto(origin+(mobile?'/#/pages/report/index':'/report'));
    const press=label=>p.getByText(label,{exact:true}).click();
    await p.getByText(/共练了 2 个不同词条.*有 1 个词/).waitFor();
    const begin='开始亲子闪卡 · 2 词';
    await press(begin);
    const answer=p.locator('.parent-answer');
    await press('翻开看答案');
    assert.equal(await answer.innerText(),'sun');
    await press('遮住再想');
    await answer.waitFor({state:'detached'});
    await press('翻开看答案');
    await press('换下一个词');
    await press('翻开看答案');
    assert.equal(await answer.innerText(),'moon');
    await press('上一个词');
    await answer.waitFor({state:'detached'});
    await press('翻开看答案');
    definition='太阳';
    await press('刷新周报');
    await p.getByText(begin,{exact:true}).waitFor();
    assert.equal(await answer.count(),0);
    await press(begin);
    await p.getByText('太阳',{exact:true}).waitFor();
    assert.equal(writes,0);
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  });

  test(label+' can close a private weekly image, identifies revised meanings, and clears a stale picture',async t=>{
    let reports=0,stale=false;
    const profile={id:'first',grade:3,textbookId:'pep-g3a-v1',nickname:'小满'};
    const ctx=await launch(t,mobile,(_req,path)=>{
      if(path==='/children')return {currentChildId:'first',items:[profile]};
      if(path==='/reports/weekly'){
        reports++;
        if(stale)return {fixtureHttpStatus:503};
        return {child:profile,wrongWordCount:1,studiedCount:1,accuracy:0,activeDays:1,streak:1,
          practiceStats:{distinctWords:1,reviewAttempts:0,recoveredWords:0},
          firstAttempts:{independent:0,hint:0,choice:0,reading:0,missed:1,unknown:0},
          daily:[{date:'2026-12-11',count:1}],period:{start:'2026-12-05',end:'2026-12-11'},
          wrongTop:[{id:'w1',spelling:'test',meaning:'旧版词义',wrongCount:1,retired:true,revised:true}]};
      }
    });
    const p=await ctx.newPage();
    if(mobile)await p.setViewportSize({width:320,height:660});
    const press=text=>p.getByText(text,{exact:true}).first().click();
    await p.goto(origin+(mobile?'/#/pages/report/index':'/report'));
    const panel=p.locator('.preview:visible');
    await p.getByText(/共练了 1 个不同词条/).first().waitFor();
    await press('生成家庭海报');
    await panel.waitFor();
    await p.getByText(/内容已修订，显示作答时的版本/).waitFor();
    assert.equal(await p.getByText(/先练这 1 个错词/).count(),0);
    assert.equal(await panel.getByText('家庭海报',{exact:true}).count(),1);
    await press('收起海报');
    await panel.waitFor({state:'hidden'});
    assert.equal(await p.locator('.preview img').count(),0);
    assert(await p.evaluate(()=>document.activeElement?.textContent?.trim()==='生成家庭海报'));
    await press('生成分享海报');
    await panel.waitFor();
    assert.equal(await panel.getByText('分享海报',{exact:true}).count(),1);
    assert(!await panel.evaluate(el=>el.innerText.includes('小满')));
    if(mobile)assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    stale=true;
    await press('刷新周报');
    await p.getByText(/暂时无法更新/).first().waitFor();
    await panel.waitFor({state:'hidden'});
    assert(reports>=4);
  });

  test(label+' a reminder change in a second tab refreshes the time without discarding local edits',async t=>{
    const profile={id:'first',grade:3,textbookId:'pep-g3a-v1',nickname:'小满',newWordsPerDay:10};
    let latest={enabled:false,mode:'mock',accepted:false,reminderTime:'19:00',version:0};
    const ctx=await launch(t,mobile,(req,path)=>{
      if(path==='/children')return {currentChildId:'first',items:[profile]};
      if(path==='/reports/weekly')return {child:profile,daily:[],wrongTop:[],studiedCount:0};
      if(path==='/textbooks')return {items:[]};
      if(path==='/reminders/status')return latest;
      if(path==='/reminders/enabled')return latest={...latest,reminderTime:req.postDataJSON().reminderTime,version:1};
    });
    const url=origin+(mobile?'/#/pages/parent/index':'/parent');
    const peer=await ctx.newPage(), editor=await ctx.newPage();
    const time='select[aria-label="提醒时间"]';
    await peer.goto(url);
    const goal=peer.locator('.goal-count select:visible');
    await goal.selectOption({index:10});
    await peer.locator(time).waitFor();
    await editor.goto(url);
    await editor.locator(time).selectOption({label:'20:30'});
    await editor.getByText(/已保存全家提醒时间/).waitFor();
    await peer.waitForFunction(s=>document.querySelector(s)?.selectedOptions[0]?.textContent?.trim()==='20:30',time);
    assert.equal(await goal.evaluate(el=>el.selectedIndex),10);
    assert.match(await editor.evaluate(()=>localStorage.getItem('wq-reminder-change')),/^\d+$/);
  });

  test(label+' keeps a pending grade choice through refresh unless its textbook disappears',async t=>{
    const profile={id:'first',grade:3,textbookId:'pep-g3a-v1',nickname:'小满',newWordsPerDay:10,paceWithReviews:true};
    let reloads=0, remove=false, writes=0;
    const ctx=await launch(t,mobile,(req,path)=>{
      if(req.method()==='POST')writes++;
      if(path==='/children')return {currentChildId:'first',items:[profile]};
      if(path==='/reports/weekly')return {child:profile,daily:[],wrongTop:[],studiedCount:0};
      if(path==='/reminders/status')return {mode:'mock',enabled:false,accepted:false};
      if(path==='/textbooks'){
        reloads++;
        const book=(grade,lower)=>({id:'pep-g'+grade+(lower?'b':'a')+'-v1',name:'英语'+reloads,grade,volume:lower?'下册':'上册',units:[{id:'one',wordCount:4}]});
        return {items:[book(3,false),book(4,false),...remove?[]:[book(4,true)]]};
      }
    });
    const p=await ctx.newPage();
    await p.goto(origin+(mobile?'/#/pages/parent/index':'/parent'));
    const choice=p.locator('select[aria-label="下一年级教材"]:visible');
    const button=p.getByText('确认升年级',{exact:true});
    await p.getByText('升至四年级',{exact:true}).click();
    await choice.waitFor();
    const refresh=async()=>{
      const seq=reloads+1;
      await p.getByText('刷新档案',{exact:true}).click();
      await p.waitForFunction(n=>Array.from(document.querySelectorAll('option')).some(o=>o.textContent.includes('英语'+n)),seq);
    };
    await refresh();
    assert(await button.isVisible());
    assert(await button.isDisabled());
    await choice.selectOption({index:2});
    await refresh();
    assert.equal(await choice.evaluate(el=>el.selectedIndex),2);
    assert(await button.isEnabled());
    remove=true;
    await refresh();
    await p.getByText(/待升教材已更新/).waitFor();
    assert.equal(await choice.count(),0);
    assert.equal(writes,0);
  });

  test(label+' reconciles stale and missing family reminder replies without resending or losing a plan',async t=>{
    const profile={id:'first',grade:3,textbookId:'pep-g3a-v1',nickname:'小满',newWordsPerDay:10,paceWithReviews:true,reviewLimitPerDay:40};
    let phase='conflict',reads=0;
    const writes=[];
    let latest={enabled:false,mode:'mock',accepted:false,reminderTime:'19:00',version:3};
    const ctx=await launch(t,mobile,(req,path)=>{
      if(path==='/children')return {currentChildId:'first',items:[profile]};
      if(path==='/reports/weekly')return {child:profile,daily:[],wrongTop:[],studiedCount:0};
      if(path==='/textbooks')return {items:[]};
      if(path==='/reminders/status'){
        reads++;
        if(phase==='down')return {fixtureHttpStatus:503};
        return latest;
      }
      if(path==='/reminders/enabled'){
        const body=req.postDataJSON();
        writes.push(body);
        if(phase==='conflict'){
          latest={...latest,reminderTime:'20:30',version:4};
          return {fixtureHttpStatus:409,message:'家庭提醒已在另一端变更，请先重新读取，再确认。'};
        }
        if(phase==='down')return {fixtureHttpStatus:503};
        latest={...latest,reminderTime:body.reminderTime||null,version:latest.version+1};
        return phase==='lost'?{fixtureHttpStatus:503}:{...latest,refreshPending:true};
      }
    });
    const p=await ctx.newPage();
    await p.goto(origin+(mobile?'/#/pages/parent/index':'/parent'));
    const time=p.locator('select[aria-label="提醒时间"]:visible');
    const goal=p.locator('.goal-count select:visible');
    await time.waitFor();
    await goal.selectOption({index:15});
    const applied=async label=>p.waitForFunction(v=>document.querySelector('select[aria-label="提醒时间"]')?.selectedOptions[0]?.textContent?.trim()===v,label);
    await applied('19:00');
    await time.selectOption({label:'19:30'});
    await p.getByText(/已重新读取全家当前设置/).waitFor();
    await applied('20:30');
    assert.equal(writes.length,1);
    phase='lost';
    await time.selectOption({label:'21:00'});
    await p.getByText(/已核对全家提醒时间/).waitFor();
    await applied('21:00');
    assert.equal(writes[1].expectedVersion,4);
    phase='down';
    await time.selectOption({label:'19:00'});
    await p.getByText('重试提醒',{exact:true}).waitFor();
    assert.equal(writes.length,3);
    phase='partial';
    await p.getByText('重试提醒',{exact:true}).click();
    await applied('21:00');
    await time.selectOption({index:0});
    await p.getByText('更新提醒状态',{exact:true}).click();
    await p.waitForFunction(()=>!document.body.innerText.includes('更新提醒状态'));
    assert.equal(writes.length,4);
    assert.equal(writes[3].expectedVersion,5);
    assert(reads>=6);
    assert.equal(await goal.evaluate(el=>el.selectedIndex),15);
    await p.goto('about:blank');
  });

  test(label+' keeps active plan controls when only the reminder backend is unavailable',async t=>{
    const children=['first','second'].map(id=>({id,grade:3,textbookId:'pep-g3a-v1',nickname:'小满',newWordsPerDay:10,paceWithReviews:true}));
    let available=false;
    const ctx=await launch(t,mobile,(_req,path)=>{
      if(path==='/children')return {currentChildId:'first',items:children};
      if(path==='/reports/weekly')return {child:children[0],daily:[],wrongTop:[],studiedCount:0,period:{start:'2026-12-05',end:'2026-12-11'}};
      if(path==='/textbooks')return {items:[{id:'pep-g3a-v1',name:'三年级英语',grade:3,volume:'上册',units:[]}]};
      if(path==='/reminders/status')return available?{enabled:false,accepted:false,mode:'mock'}:{fixtureHttpStatus:503};
    });
    const p=await ctx.newPage();
    await p.goto(origin+(mobile?'/#/pages/parent/index':'/parent'));
    await p.getByText('重试提醒',{exact:true}).waitFor();
    const pick=p.locator('.goal-count select:visible');
    assert(await pick.isEnabled());
    assert(await p.locator('select[aria-label="当前教材"]:visible,select[aria-label="学习教材"]:visible').isEnabled());
    if(mobile){
      assert.equal(await p.getByRole('button',{name:/返回孩子的学习页/}).count(),1);
      await p.locator('#switch-child-trigger').click();
      await p.locator('.child-option').nth(1).waitFor();
      const names=await p.locator('.child-option').evaluateAll(ns=>ns.map(n=>n.getAttribute('aria-label')));
      assert.notEqual(names[0],names[1]);
      await p.locator('.sheet-close').click();
    }else{
      const names=await p.locator('select[aria-label="切换孩子"] option').allTextContents();
      assert.equal(names.length,2);assert.notEqual(names[0],names[1]);
    }
    await pick.selectOption({index:14});
    available=true;
    await p.getByText('重试提醒',{exact:true}).click();
    await p.locator('select[aria-label="提醒时间"]').waitFor();
    const back=p.getByRole('button',{name:/返回孩子的学习页/}).first();
    await back.click();await p.getByText('继续编辑',{exact:true}).click();
    assert.equal(await pick.evaluate(el=>el.selectedIndex),14);
    await back.click();await p.getByText('放弃修改',{exact:true}).click();
    await p.waitForURL(mobile?/#\/(?:pages\/home\/index)?$/:/\/home$/);
    await p.getByText('家长入口',{exact:true}).first().waitFor();
  });

  test(label+' checks the family account after a lost creation reply without another registration',async t=>{
    const sent=[];
    const ctx=await launch(t,mobile,(req,path)=>{
      if(path==='/auth/options')return {browserEnabled:true};
      if(path==='/auth/family/register'||path==='/auth/family/login'){
        sent.push(path);
        return path.endsWith('register')?{fixtureHttpStatus:503}:{token:token('alpha'),user:{id:'alpha'}};
      }
      if(path==='/children')return {currentChildId:null,items:[]};
      if(path==='/textbooks')return {items:[]};
    },false);
    const p=await ctx.newPage();
    await p.goto(origin+(mobile?'/#/pages/auth/login':'/login'));
    await p.getByText(mobile?'创建家庭账号':'首次使用，创建家庭账号',{exact:true}).click();
    const account=p.locator('.family-form input:visible').first();
    const password=p.locator('.family-form input[type=password]:visible').first();
    await account.fill('_invalid');
    await password.fill('qa-only-pass');
    await p.locator('.guardian-consent:visible').first().click();
    await p.getByText('创建家庭并开始',{exact:true}).click();
    await p.getByText(/家庭账号需为.*首位/).first().waitFor();
    assert.deepEqual(sent,[]);
    await account.fill('fixture_test');
    await password.focus();
    await p.waitForFunction(() => document.activeElement?.matches('.family-form input[type=password]'));
    await password.press('Enter');
    const retry=p.getByText('用刚设置的密码登录核对',{exact:true});
    await retry.waitFor();
    await p.waitForFunction(()=>document.querySelector('.family-form input[type=password]')?.value.length===0);
    await password.fill('qa-only-pass');
    await retry.click();
    await p.getByText('当前年级暂无可用教材',{exact:false}).first().waitFor({state:'attached'});
    assert(await p.getByText('创建档案，开始冒险',{exact:true}).evaluate(n=>n.matches(':disabled,[disabled],[aria-disabled=true]')));
    assert.deepEqual(sent,['/auth/family/register','/auth/family/login']);
  });

  test(label+' can reload the first family profile without resubmitting a successful registration',async t=>{
    let ok=false;
    const submitted=[];
    const ctx=await launch(t,mobile,async(req,path)=>{
      if(path==='/auth/options')return {browserEnabled:true};
      if(path==='/auth/family/register'||path==='/auth/family/login'){
        submitted.push(path);
        return {token:token('alpha'),user:{id:'alpha'}};
      }
      if(path==='/children')return ok?{items:[],currentChildId:null}:{fixtureHttpStatus:503,message:'档案服务暂时不可用'};
      if(path==='/textbooks')return {items:[]};
    },false);
    const page=await ctx.newPage();
    await page.goto(origin+(mobile?'/#/pages/auth/login':'/login'));
    await page.getByText(mobile?'创建家庭账号':'首次使用，创建家庭账号',{exact:true}).click();
    await page.locator('.family-form input').first().fill('fixture_test');
    await page.locator('.family-form input[type=password]').first().fill('qa-only-password');
    assert.equal(await page.getByText('创建家庭并开始',{exact:true}).isDisabled(),true);
    await page.locator('.guardian-consent:visible').first().click();
    await page.getByText('创建家庭并开始',{exact:true}).click();
    const retry=page.getByText('重新读取档案',{exact:true});
    await retry.waitFor();
    ok=true;
    await retry.click();
    await page.getByText('创建档案，开始冒险',{exact:true}).waitFor();
    assert.deepEqual(submitted,['/auth/family/register']);
  });

  test(label+' recovers from storage blocked by browser policy without writing profiles',async t=>{
    const ctx=await launch(t,mobile,(_req,path)=>path==='/auth/options'?{browserEnabled:true}:undefined,false);
    await ctx.addInitScript(()=>{
      if(location.protocol!=='http:'||sessionStorage.getItem('qa-second-visit'))return;
      sessionStorage.setItem('qa-second-visit','true');
      Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Storage disabled','SecurityError')}});
    });
    const page=await ctx.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+(mobile?'/#/pages/auth/login':'/login'));
    await page.getByText('暂时无法读取学习进度',{exact:true}).waitFor();
    await page.getByText('重新打开',{exact:true}).click();
    await page.locator('.family-form input').first().waitFor();
    assert.deepEqual(errors,[]);
    assert.equal(await page.evaluate(()=>localStorage.getItem('wq_token')),null);
  });

  test(label+' distinguishes a textbook request failure from an empty grade and keeps the typed name',async t=>{
    let ready=false;
    const ctx=await launch(t,mobile,(_req,path)=>{
      if(path==='/textbooks')return ready?{items:[{id:'pep-g3a-v1',grade:3,name:'三年级英语',volume:'上册',publisher:'人教版',units:[]}]}:
        {fixtureHttpStatus:503,message:'请稍候'};
      if(path==='/children')return {currentChildId:'first',items:[{id:'first',nickname:'甲',grade:3}]};
    });
    const p=await ctx.newPage();
    await p.goto(origin+(mobile?'/#/pages/child/create':'/child'));
    const field=p.locator('#child-nickname input,input#child-nickname').first();
    await field.fill('果果');
    const retry=p.getByText('重试',{exact:true});
    await retry.waitFor();
    const submit=p.getByText('创建档案，开始冒险',{exact:true});
    assert.equal(await submit.evaluate(node=>node.matches(':disabled,[disabled],[aria-disabled=true]')),true);
    ready=true;await retry.click();
    await retry.waitFor({state:'hidden'});
    assert.equal(await field.inputValue(),'果果');
    await p.waitForFunction(()=>!!document.querySelector('select option, .picker'));
  });

  for (const failure of ['pending','invalid']) {
    test(label + ' recovers from weekly report failure (' + failure + ') without changing the child',async t => {
      const profile = {id:'first',nickname:'学生甲',grade:3};
      const ready = Promise.withResolvers();
      const release = Promise.withResolvers();
      let requests = 0;
      const ctx = await launch(t,mobile,async (req,path) => {
        if (path === '/children') return {currentChildId:'first',items:[profile]};
        if (path === '/textbooks') return {items:[]};
        if (path === '/reports/weekly') {
          if (++requests === 1) {
            ready.resolve();
            if (failure === 'pending') await release.promise;
            else return '<html>gateway unavailable</html>';
          }
          return {child:profile,daily:[],wrongTop:[],studiedCount:3,accuracy:75,activeDays:1,streak:1,
            period:{start:'2026-12-05',end:'2026-12-11'},recallWindows:[],delayedRecall:{correct:0,total:0,accuracy:null}};
        }
      });
      const page = await ctx.newPage();
      try {
        await page.goto(origin + (mobile ? '/#/pages/parent/index' : '/parent'));
        await Promise.race([ready.promise,page.waitForTimeout(3500)]);
        assert.equal(requests,1);
        await page.getByText(failure === 'pending' ? /网络响应较慢/ : /数据暂时没读完整/).first().waitFor({timeout:18000});
        assert.equal(requests,1);
        await page.getByText('重新加载',{exact:true}).first().click();
        await page.getByText('学习词次',{exact:true}).first().waitFor();
        assert.equal(requests,2);
        assert.equal(await page.evaluate(k=>localStorage.getItem(k),childKey),'first');
      } finally { release.resolve(); }
    });
  }
  const study = origin + (mobile ? '/#/pages/study/play' : '/study');
  test(label+' repeated independent recall explains the 2-point receipt without promising 5',async t=>{
    const sessionId=randomUUID();
    const ctx=await launch(t,mobile,(_,path)=>{
      if(path==='/study/practice')return {childId:'first',sessionId,grade:3,title:'错词专练',
        words:[{id:'name',spelling:'name',meaning:'名字',exercise:'write',queueKind:'review'}]};
      if(path==='/study/sessions')return {correct:1,total:1,mode:'review',earnedPoints:2,balance:94,
        reducedRewards:1,independentCorrect:1,learned:0,reviewed:1};
    });
    const page=await ctx.newPage();
    await page.goto(study+'?mode=review&focus=writeSkill');
    await page.locator('.write-box input:visible').first().fill('name');
    await page.getByText('提交',{exact:true}).first().click();
    await page.getByText('完成练习',{exact:true}).first().click();
    await page.getByText('答对 1 / 1',{exact:true}).waitFor();
    const body=await page.locator('body').innerText();
    assert.doesNotMatch(body,/独立写对仍得/);
    assert.match(body,/独立写对.*分开/);
    assert.match(body,/第一次 5 分，第二次 2 分/);
    assert.match(body,/\+\s*2\s*商城积分/);
  });
  test(label+' optional recall remains accessible after consecutive listening choices',async t=>{
    const ctx=await launch(t,mobile,(_,path)=>path==='/study/practice'?{
      sessionId:randomUUID(),childId:'first',grade:3,title:'听力练习',words:[
        {id:'ear',meaning:'耳朵',spelling:'ear',exercise:'listen',example:'Touch your ear.'},
        {id:'hand',meaning:'手',spelling:'hand',exercise:'listen',example:'Hold my hand.'},
        {id:'eye',meaning:'眼睛',spelling:'eye',exercise:'read',example:'Close one eye.'},
      ],
    }:undefined);
    const p=await ctx.newPage();
    await p.goto(study);
    for(const meaning of ['耳朵','手']){
      await p.getByText('先点「听发音」，再选答案。',{exact:true}).waitFor();
      assert.ok(await p.locator('.choice').first().isDisabled());
      await p.getByText('听不清？看词作答',{exact:true}).click();
      const option=p.locator('.choice').filter({hasText:meaning}).first();
      if(mobile)await option.tap();else await option.click();
      const next=p.getByRole('button',{name:'下一题',exact:true});
      await next.waitFor();
      if(mobile)await p.getByRole('group',{name:'答题反馈'}).getByRole('button',{name:'下一题'}).waitFor();
      for(const name of ['补全拼写','还原例句']){
        await p.getByRole('button',{name,exact:true}).waitFor();
      }
      await next.click();
    }
    await p.locator('.choice').first().waitFor();
    assert.equal(await p.locator('.recall').count(),0);
  });
  test(label+' optional recall supports correction and sentence order without extra submissions',async t=>{
    const sessionId=randomUUID(),sent=[];
    const item={id:'seed',spelling:'seed',meaning:'种子',exercise:'write',example:'We plant a seed.',exampleZh:'我们种下一颗种子。'};
    const ctx=await launch(t,mobile,(req,path)=>{
      if(path==='/study/practice')return {childId:'first',sessionId,grade:3,title:'花园练习',words:[item]};
      if(path==='/study/sessions'){
        sent.push(req.postDataJSON());
        return {correct:1,total:1,mode:'normal',earnedPoints:10,balance:10,learned:1,reviewed:0};
      }
    });
    const p=await ctx.newPage(), errors=[];
    p.on('pageerror',err=>errors.push(err.message));
    if(mobile)await p.setViewportSize({width:320,height:568});
    const press=sel=>mobile?p.locator(sel).tap():p.locator(sel).click();
    const shot=async id=>{
      if(process.env.QA_RECALL_SHOTS)await p.screenshot({path:resolve(process.env.QA_RECALL_SHOTS,label+'-'+id+'.png')});
    };
    await p.goto(study);
    const field=p.locator('.write-box input:visible').first();
    await field.waitFor();
    assert.equal(await p.locator('.recall').count(),0);
    await field.fill(item.spelling);
    await p.getByText('提交',{exact:true}).first().click();
    const card=p.locator('.recall-panel');
    await p.locator('.recall-spelling').waitFor();
    await shot('entry');
    if(mobile)await press('.recall-spelling');
    else await p.locator('.recall-spelling').press('Enter');
    await card.waitFor();
    assert.equal(await p.locator('.study-source:visible').count(),0);
    assert.equal(await card.getByText(item.example,{exact:true}).count(),0);
    assert.equal(await card.getByText('seed',{exact:true}).count(),0);
    const options=card.locator('.recall-part');
    const list=(await options.allTextContents()).map(x=>x.trim());
    assert.ok(list.includes('e')&&list.includes('ee'));
    await shot('spelling');
    await options.nth(list.indexOf('e')).click();
    await card.locator('.is-wrong').waitFor();
    await options.nth(list.indexOf('ee')).click();
    await card.locator('.is-done').waitFor();
    assert.equal((await card.locator('.is-done').innerText()).trim(),'seed');
    await press('.recall-done');
    await press('.recall-phrase');
    await card.waitFor();
    const puzzle=phraseRecall(item);
    assert.deepEqual((await options.allTextContents()).map(x=>x.trim()),puzzle.order.map(i=>puzzle.pieces[i]));
    await shot('sentence');
    const tap=async index=>{const option=options.nth(index);if(mobile)await option.tap();else await option.click()};
    await tap(0);
    const used=await options.nth(0).boundingBox();
    const point=[used.x+used.width/2,used.y+used.height/2];
    if(mobile)await p.touchscreen.tap(...point);else await p.mouse.click(...point);
    assert.equal(await card.locator('.is-used').count(),1);
    for(let i=1;i<puzzle.order.length;i++)await tap(i);
    await card.getByText('从不同处重排',{exact:true}).click();
    for(let i=await card.locator('.is-used').count();i<puzzle.order.length;i++)await tap(puzzle.order.indexOf(i));
    await card.locator('.is-done').waitFor();
    assert.equal((await card.locator('.is-done').innerText()).trim(),item.example);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await shot('completed');
    await press('.recall-done');
    assert.equal(sent.length,0);
    await p.getByText('完成练习',{exact:true}).first().click();
    await p.getByText('答对 1 / 1',{exact:true}).waitFor();
    assert.equal(sent.length,1);
    assert.deepEqual(sent[0].answers,[{wordId:item.id,answer:item.spelling}]);
    assert.deepEqual(errors,[]);
  });

  test(label+' optional recall never reveals an assessment answer or restores another profile’s activity',async t=>{
    for(const assessmentDays of [7,30,undefined]){
      const sessionId=randomUUID();
      const ctx=await launch(t,mobile,(_,path)=>path==='/study/practice'?{
        childId:'first',sessionId,grade:4,assessmentDays,words:[
          {id:'rain',spelling:'rain',meaning:'雨',exercise:'write',example:'I like the rain.'},
          {id:'seed',spelling:'seed',meaning:'种子',exercise:'write',example:'This is a seed.'},
        ]}:undefined);
      const p=await ctx.newPage();
      await p.goto(study+(assessmentDays?'?focus=recall'+(assessmentDays===30?'30':''):''));
      await p.locator('.write-box input:visible').first().fill('rain');
      await p.getByText('提交',{exact:true}).first().click();
      await p.getByText('下一题',{exact:true}).first().waitFor();
      if(assessmentDays){
        assert.equal(await p.locator('.recall').count(),0);
      }else{
        await p.locator('.recall-phrase').click();
        await p.locator('.recall-panel').waitFor();
        const sibling=await ctx.newPage();
        await sibling.goto(origin+'/blank');
        await sibling.evaluate(key=>localStorage.setItem(key,'second'),childKey);
        await p.bringToFront();
        await p.locator('.recall-panel').waitFor({state:'detached'});
        assert.doesNotMatch(await p.locator('body').innerText(),/I like the rain/);
      }
      await p.close();
    }
  });
  test(label+' answers only the missing phrase token and keeps the intended case in the example',async t=>{
    const sessionId=randomUUID();
    const profile={id:'first',nickname:'果篮',grade:8};
    const ctx=await launch(t,mobile,(_req,path)=>{
      if(path==='/children')return {currentChildId:profile.id,items:[profile]};
      if(path==='/study/practice')return {grade:8,childId:profile.id,sessionId,title:'句子填词',words:[
        {id:'pep-g8a-v1-u01-w001',spelling:'fill … with …',meaning:'用……装满……',exercise:'context',unitId:'u1',
          example:'Fill the basket with apples.',contextPrompt:'_____ the basket with apples.',contextAnswer:'Fill'},
        {id:'pep-g8a-v1-u01-w002',spelling:'Türkiye',meaning:'土耳其',exercise:'context',unitId:'u1',
          example:'We are in Türkiye.',contextPrompt:'We are in _____.'},
        {id:'pep-g8a-v1-u01-w003',spelling:'look after',meaning:'照看',exercise:'read',unitId:'u1'},
        {id:'pep-g8a-v1-u01-w004',spelling:'take care of',meaning:'照顾',exercise:'read',unitId:'u1'},
      ]};
    });
    const p=await ctx.newPage();
    if(mobile)await p.setViewportSize({width:320,height:568});
    const press=text=>p.getByText(text,{exact:true}).filter({visible:true}).first().click();
    await p.goto(study+'?mode=review&focus=useSkill');
    const input=p.locator('.write-box input:visible').first();
    await input.fill('fill');
    assert.doesNotMatch(await p.locator('body').innerText(),/省略号不用写|只写固定的英文部分|输入英文短语/);
    await press('提交');
    await p.getByText('答对了',{exact:true}).first().waitFor();
    await p.getByText(/Fill the basket with apples/).first().waitFor();
    await p.reload();await p.getByText('答对了',{exact:true}).first().waitFor();
    await press('下一题');
    await input.fill('Türkiye');
    await p.getByText('7 个字母',{exact:true}).first().waitFor();
    await press('提交');await press('下一题');
    await p.getByText('照看',{exact:true}).first().waitFor();
    assert.equal(await p.getByText('照顾',{exact:true}).count(),0);
    await press('照看');await press('下一题');
    await p.getByText('照顾',{exact:true}).first().waitFor();
    assert.equal(await p.getByText('照看',{exact:true}).count(),0);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  });
  test(label+' keeps two optional meanings separate without changing the graded answer',async t=>{
    const sessionId=randomUUID();
    const profile={id:'first',nickname:'课堂练习',grade:8};
    let submissions=0;
    const ctx=await launch(t,mobile,(_req,path)=>{
      if(path==='/children')return {currentChildId:profile.id,items:[profile]};
      if(path==='/study/practice')return {grade:8,childId:profile.id,sessionId,title:'句子填词',words:[
        {id:'pep-g8-u1-ruler',spelling:'ruler',meaning:'统治者；尺子',exercise:'context',unitId:'u1',
          example:'The ruler of the kingdom loved music.',contextPrompt:'Use a _____ to draw a straight line.'},
        {id:'pep-g8-u2-king',spelling:'king',meaning:'国王',exercise:'write',unitId:'u2'},
      ]};
      if(path==='/study/sessions') submissions++;
    });
    const p=await ctx.newPage();
    if(mobile)await p.setViewportSize({width:320,height:568});
    const press=text=>p.getByText(text,{exact:true}).filter({visible:true}).first().click();
    await p.goto(study+'?mode=review&focus=useSkill');
    await p.locator('.write-box input:visible').first().fill('ruler');
    assert.equal((await p.locator('.cloze-cue:visible').first().innerText()).trim(),'尺子');
    assert.equal(await p.locator('.compare-card').count(),0);
    await press('提交');
    await press('辨一辨 · 不计分');
    const select=word=>p.locator('.compare-option:visible').filter({hasText:word}).click();
    await select('尺子');
    await p.getByText(/再试一次。king/).first().waitFor();
    await select('统治者');
    await p.locator('.compare-toggle.continue').press('Enter');
    await p.waitForFunction(()=>document.activeElement?.matches('.compare-card .question'));
    assert.match(await p.locator('.compare-card .question:focus').innerText(),/draw a line/);
    await p.keyboard.press('Tab');
    assert.equal(await p.locator('.compare-option:focus').count(),1);
    await select('尺子');
    await p.getByText(/首次答对 1 题 · 改对 1 题/).first().waitFor();
    await press('收起辨析');
    await press('辨一辨 · 不计分');
    await p.getByText(/首次答对 1 题 · 改对 1 题/).first().waitFor();
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
    await press('下一题');
    await p.getByText('国王',{exact:true}).first().waitFor();
    assert.equal(await p.locator('.compare-card:visible').count(),0);
    assert.equal(submissions,0);
    const draft=await p.evaluate(id=>Object.keys(localStorage).filter(k=>k.startsWith('wq-practice-v1:alpha:first:'))
      .map(k=>JSON.parse(localStorage.getItem(k))).find(v=>v.sessionId===id),sessionId);
    assert.deepEqual(draft.answers.map(w=>w.answer),['ruler']);
  });
  test(label+' opens a skill exercise, distinguishes WHO and who, and offers unrecorded oral rehearsal',async t=>{
    const profile={id:'first',nickname:'练习测试',grade:7};
    const focuses=['listenSkill','readSkill','buildSkill','writeSkill','useSkill'];
    let sent=0, nextFocus;
    const ctx=await launch(t,mobile,(request,path)=>{
      if(path==='/children')return {currentChildId:'first',items:[profile]};
      if(path==='/reports/weekly')return {
        child:profile,daily:[],wrongTop:[],studiedCount:6,accuracy:83,activeDays:1,streak:1,
        period:{start:'2026-12-05',end:'2026-12-11'},recallWindows:[],delayedRecall:{correct:0,total:0,accuracy:null},
        training:focuses.map((focus,i)=>({focus,attempted:i===4?3:i===2?2:i===3?1:0,correct:i===4||i===2?2:i===3?1:0,
          supported:i>=3?1:0,guidedChoice:i===2?2:0,hinted:i===4?1:0,readInstead:i===3?1:0})),
        upcoming:{days:Array.from({length:7},(_,i)=>({day:'2026-12-'+(12+i),count:i+1})),carry:2,
          dailyLimit:40,recommended:4,target:10,adaptive:true,hasLearned:true},
      };
      if(path==='/study/practice'){
        nextFocus=request.postDataJSON();
        return {grade:7,childId:'first',sessionId:randomUUID(),title:'句子填词',words:[
          {id:'w1',spelling:'WHO',meaning:'世界卫生组织',exercise:'context',unitId:'science',
            example:'Our report is about the WHO.',contextPrompt:'I read about the _____ today.'},
        ]};
      }
      if(path==='/study/sessions')sent++;
    });
    await ctx.addInitScript(()=>{
      window.micRequests=0;
      if(navigator.mediaDevices)Object.defineProperty(navigator.mediaDevices,'getUserMedia',{
        value:async()=>{window.micRequests++;throw Error('Microphone not available')},
      });
    });
    const p=await ctx.newPage();
    if(mobile)await p.setViewportSize({width:345,height:690});
    const press=s=>p.getByText(s,{exact:true}).filter({visible:true}).first().click();
    await p.goto(origin+(mobile?'/#/pages/report/index':'/report'));
    await p.getByText('听、读、拼、写、用',{exact:true}).first().waitFor();
    assert.equal(await p.locator('.training-button:visible').count(),5);
    const scores=await p.locator('.training-button:visible').allTextContents();
    assert.match(scores[2],/选择或拼块 2 次/);
    assert.doesNotMatch(scores[2],/提示/);
    assert.match(scores[3],/改看文字 1 次/);
    assert.match(scores[4],/借提示 1 次/);
    assert.equal(await p.locator('.training-day:visible').count(),7);
    await p.getByText(/顺延 2 词/).first().waitFor();
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await press('用 · 句子填词');
    await p.locator('.write-box input:visible').first().fill('who');
    assert.equal(nextFocus.focus,'useSkill');assert.equal(nextFocus.mode,'review');
    await press('提交');
    await p.getByText(/WHO 是世界卫生组织/).first().waitFor();
    await press('跟读练一练');
    await press('遮住原句');
    await p.getByText(/不看英文/).first().waitFor();
    assert.equal(await p.locator('.example:visible,.say-english:visible,.say-full:visible').count(),0);
    await press('对照原句');
    await p.getByText(/换个人或地点/).first().waitFor();
    await press('收起跟读');
    assert.equal(await p.evaluate(()=>window.micRequests),0);
    assert.equal(sent,0);
    await press('下一题');
    await p.getByText(/再试一次/).first().waitFor();
    assert.equal(await p.locator('.say-step:visible').count(),0);
  });

  if(mobile)test('short portrait viewport shows the entire continuation action after a long example',async t=>{
    const ctx=await launch(t,true,(_req,path)=>path==='/study/practice'?{
      sessionId:randomUUID(), childId:'first',grade:3,title:'三年级 · 交朋友',
      words:[
        {id:'nice',meaning:'友好的；令人愉快的',spelling:'nice',phonetic:'/naɪs/',exercise:'read',
          example:'It is nice to sit here and listen to the little birds in the sunshine.',exampleZh:'坐在这里，听小鸟在阳光下唱歌，真令人愉快。'},
        {id:'sun',meaning:'太阳',spelling:'sun',exercise:'read'},
      ],
    }:undefined);
    for(const [width,height] of [[360,644],[320,568]]){
      const page=await ctx.newPage();
      await page.goto(origin+'/blank');
      await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('wq-practice-v1:')).forEach(k=>localStorage.removeItem(k)));
      await page.setViewportSize({width,height});
      await page.goto(study);
      await page.locator('.choice').filter({hasText:'友好的'}).first().tap();
      await page.getByRole('group',{name:'答题反馈'}).getByRole('button',{name:'下一题',exact:true}).waitFor();
      await page.waitForFunction(()=>{
        const rect=document.querySelector('.rate-card .btn')?.getBoundingClientRect();
        return rect && rect.top>=0 && rect.bottom<=innerHeight && rect.height>=43;
      });
      await page.locator('.rate-card .btn').tap();
      await page.waitForFunction(()=>{
        const rect=document.querySelector('.bar .exit')?.getBoundingClientRect();
        return rect&&rect.top>=-1;
      });
      await page.close();
    }
  });

  test(label + ' restores the unfinished unit test on a transient server error, not a permission denial',async t=>{
    const sessionId=randomUUID();
    let status=200;
    const ctx=await launch(t,mobile,(_req,path)=>{
      if(path==='/study/practice'){
        if(status!==200)return {fixtureHttpStatus:status,message:'请核对当前档案'};
        return {unitTest:true,childId:'first',sessionId,title:'本单元小测',grade:3,
          words:['红色','蓝色'].map((meaning,index)=>({meaning,id:'w-'+index,unitId:'u1',spelling:'',exercise:'write'}))};
      }
    });
    const page=await ctx.newPage();
    await page.goto(study+'?focus=unitTest&unitId=u1');
    const field=page.locator('.write-box input');
    await field.fill('red');
    await page.getByText('提交',{exact:true}).click();
    await page.getByText('下一题',{exact:true}).click();
    await page.getByText('蓝色',{exact:true}).waitFor();
    await field.fill('blu');
    status=503;
    await page.reload();
    await page.getByText('蓝色',{exact:true}).waitFor();
    assert.equal(await field.inputValue(),'blu');
    await page.getByText(/本机试卷|本机.*单元测试/).first().waitFor();
    status=403;
    await page.reload();
    await page.getByText('重试',{exact:true}).waitFor();
    assert.equal(await field.count(),0);
    status=200;
    await page.getByText('重试',{exact:true}).click();
    await field.waitFor();
    assert.equal(await field.inputValue(),'blu');
  });

  if(mobile && process.env.QA_PAIRED_ONLY==='1')test('paired design QR preserves leading zeroes, requires a tap and never applies the design', async t=>{
    const tickets=[];
    const child={id:'first',nickname:'学生甲',grade:3};
    const ctx=await launch(t,true,async(req,path)=>{
      if(path==='/children')return {currentChildId:'first',items:[child]};
      if(path==='/study/today')return {child,words:[],courseWords:[],needChild:false,streak:0};
      if(path==='/wrong-words'||path==='/textbooks')return {items:[]};
      if(path==='/economy/wallet')return {childId:child.id,balance:20};
      if(path==='/v1/room-access/ticket'){
        tickets.push(req.postDataJSON().childId);
        return {ticket:'f'.repeat(64),childId:child.id};
      }
    });
    const p=await ctx.newPage();
    const posts=[];
    p.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname)});
    const launchPage=origin+'/?design=0089#/pages/home/index';
    await p.goto(launchPage);
    const open=p.getByText('预览装修',{exact:true});
    await open.waitFor();
    await p.getByText('暂不查看',{exact:true}).tap();
    assert.equal(tickets.length,0);
    await p.goto(origin+'/blank');
    await p.goto(launchPage);
    await open.waitFor();
    assert.equal(tickets.length,0);
    await open.tap();
    const frame=p.locator('iframe[src*="design=0089"]').first();
    await frame.waitFor();
    const target=new URL(await frame.getAttribute('src'));
    assert.equal(target.origin,origin);
    assert.equal(target.searchParams.get('design'),'0089');
    assert.deepEqual(tickets,['first']);
    assert.equal(posts.some(path=>/designs|economy\/action|save$/.test(path)),false);
    const close=p.frameLocator('iframe[src*="design=0089"]').getByRole('button',{name:'关闭个人主页'});
    await close.waitFor();
    assert.equal(await p.evaluate(()=>window.wordQuestGoBack()),true);
    await close.waitFor({state:'hidden'});
    assert.match(p.url(),/pages\/room\/index/);
    assert.equal(await p.evaluate(()=>window.wordQuestGoBack()),true);
    await p.waitForURL(/pages\/home\/index/);
    await open.waitFor({state:'hidden'});
  });

  if(mobile && process.env.QA_PAIRED_ONLY==='1')test('paired Android system back matches the study button at a task deep link',async t=>{
    const ctx=await launch(t,true,(_req,path)=>{
      if(path==='/study/practice')return {sessionId:randomUUID(),childId:'first',grade:3,title:'单词',words:[{id:'r',spelling:'red',meaning:'红色',exercise:'write'}]};
      if(path==='/study/today')return {child:{id:'first',nickname:'一',grade:3},words:[]};
      if(path==='/children')return {currentChildId:'first',items:[{id:'first',nickname:'一',grade:3}]};
      if(path==='/economy/missions')return {tasks:[],checkIn:{},balance:0};
      if(path==='/textbooks')return {items:[]};
    });
    const page=await ctx.newPage();
    await page.goto(study+'?from=tasks');
    await page.locator('.study .exit').waitFor();
    assert.equal(await page.evaluate(()=>window.wordQuestGoBack()),true);
    await page.waitForURL(/pages\/pet\/tasks/);
  });

  for (const preview of [true,false]) {
    test(label + ' ignores a late ' + (preview ? 'trial' : 'family') + ' login after a different sign-in',async t => {
      const held = Promise.withResolvers();
      t.after(() => held.resolve());
      const ctx = await launch(t,mobile,async (req,path) => {
        if (path === '/auth/options') return {browserEnabled:true};
        if (path === '/children' || path === '/textbooks') return {items:[],currentChildId:null};
        if (path.endsWith('/login') || path.endsWith('/browser')) {
          const old = req.frame().page() === first;
          if (old) await held.promise;
          return {token:token(old ? 'alpha' : 'bravo'),user:{},deviceKey:old ? 'a'.repeat(64) : undefined};
        }
      },false);
      const first = await ctx.newPage();
      const second = await ctx.newPage();
      async function login(page,trial) {
        await page.bringToFront();
        await page.goto(origin+(mobile ? '/#/pages/auth/login' : '/login'));
        if (!trial) {
          const fields = page.locator('.family-form input');
          await fields.nth(0).fill('fixture-only');
          await fields.nth(1).fill('UI-only-test-123');
        }
        const requested = page.waitForRequest(r=>r.method()==='POST' && r.url().includes('/auth/'));
        await page.getByRole('button',{name:trial ? '本机体验' : '进入学习',exact:true}).click();
        await requested;
      }
      try {
        await login(first,preview);
        await login(second,false);
        await second.waitForFunction(t=>localStorage.getItem('wq_token')===t,token('bravo'));
        await first.bringToFront();
        held.resolve();
        await first.getByText(/登录档案已切换/).first().waitFor();
        assert.equal(await first.evaluate(()=>localStorage.getItem('wq_token')),token('bravo'));
        assert.equal(await first.evaluate(()=>localStorage.getItem('wq_browser_device_key')),null);
      } finally { held.resolve(); }
    });
  }

  test(label + ' a stale practice tab resumes the other page without replacing the first answer', async t => {
    const sessionId = randomUUID();
    const submissions = [];
    let starts = 0;
    const ctx = await launch(t, mobile, (req, path) => {
      if (path === '/study/practice') {
        starts++;
        return { sessionId, childId:'first', grade:3, title:'两页续答', words:[
          {id:'red', spelling:'red', meaning:'红色', exercise:'write'},
          {id:'blue', spelling:'blue', meaning:'蓝色', exercise:'write'},
        ] };
      }
      if (path === '/study/sessions') {
        submissions.push(req.postDataJSON());
        return {correct:2,total:2,mode:'normal',retryWords:0,earnedPoints:20,balance:20,learned:2,reviewed:0};
      }
    });
    const first = await ctx.newPage();
    const other = await ctx.newPage();
    const input = p => p.locator('.write-box input');
    const click = (p, name) => p.getByText(name,{exact:true}).first().click();
    await first.goto(study);
    await input(first).waitFor();
    await other.goto(study);
    await input(other).waitFor();
    await input(first).fill('red');
    await click(first, '提交');
    await click(first, '下一题');
    await input(first).fill('bl');
    await other.bringToFront();
    await click(other, '继续最新进度');
    assert.equal(await input(other).inputValue(), 'bl');
    await other.reload();
    await input(other).waitFor();
    assert.equal(await input(other).inputValue(), 'bl');
    await input(other).fill('blue');
    await click(other, '提交');
    await click(other, '完成练习');
    await other.getByText('答对 2 / 2',{exact:true}).waitFor();
    await first.getByText('答对 2 / 2',{exact:true}).waitFor();
    assert.equal(starts, 1);
    assert.equal(submissions.length, 1);
    assert.deepEqual(submissions[0].answers, [{wordId:'red',answer:'red'},{wordId:'blue',answer:'blue'}]);
  });

  test(label+' a silent draft write failure keeps typed work on screen until a verified save',async t=>{
    let starts=0;
    const ctx=await launch(t,mobile,(_req,path)=>{
      if(path==='/study/practice'){
        starts++;
        return {sessionId:randomUUID(),childId:'first',grade:3,title:'手写练习',
          words:[{id:'leaf',spelling:'leaf',meaning:'叶子',exercise:'write'}]};
      }
    });
    const p=await ctx.newPage();
    await p.goto(study);
    const input=p.locator('.write-box input');
    await input.waitFor();
    const key='wq-practice-v1:alpha:first:normal|||';
    await p.evaluate(key=>{
      const original=Storage.prototype.setItem;
      Storage.prototype.setItem=function(k,v) {
        if(k===key && !window.allowDraft) return;
        return original.call(this,k,v);
      };
    },key);
    await input.fill('lea');
    const retry=p.getByText('重新保存进度',{exact:true});
    await retry.waitFor({timeout:2500});
    assert.equal(await input.inputValue(),'lea');
    assert.notEqual(await p.evaluate(k=>JSON.parse(localStorage.getItem(k))?.typed,key),'lea');
    await p.evaluate(()=>{window.allowDraft=true});
    await retry.click();
    await retry.waitFor({state:'hidden'});
    assert.equal(await p.evaluate(k=>JSON.parse(localStorage.getItem(k)).typed,key),'lea');
    await p.reload();
    await input.waitFor();
    assert.equal(await input.inputValue(),'lea');
    assert.equal(starts,1);
  });

  test(label + ' another copy cannot overwrite a pending submission even if storage notifications are delayed', async t => {
    const sessionId = randomUUID();
    const sent = [];
    const held = Promise.withResolvers();
    t.after(held.resolve);
    const ctx = await launch(t,mobile,async (req,path) => {
      if (path === '/study/practice') return {sessionId,childId:'first',grade:3,title:'同步中',
        words:[{id:'seed',spelling:'seed',meaning:'种子',exercise:'write'}]};
      if (path === '/study/sessions') {
        sent.push(req.postDataJSON());
        await held.promise;
        return {correct:1,total:1,mode:'normal',earnedPoints:10,balance:10,learned:1,reviewed:0};
      }
    });
    const first = await ctx.newPage(), stale = await ctx.newPage();
    await stale.addInitScript(() => {
      for (const type of ['storage', 'focus', 'pageshow', 'visibilitychange']) {
        window.addEventListener(type, e=>e.stopImmediatePropagation(),true);
      }
    });
    const input = p => p.locator('.write-box input');
    await first.goto(study);
    await input(first).waitFor();
    await stale.goto(study);
    await input(stale).waitFor();
    await first.bringToFront();
    await input(first).fill('seed');
    await first.getByText('提交',{exact:true}).first().click();
    const post = first.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/study/sessions'));
    await first.getByText('完成练习',{exact:true}).click();
    await post;
    try {
      await stale.bringToFront();
      await input(stale).fill('different');
      const saved = await stale.evaluate(() => JSON.parse(localStorage.getItem('wq-practice-v1:alpha:first:normal|||')));
      assert.equal(saved.waitingForSync, true);
      assert.equal(saved.answers[0].answer,'seed');
      await stale.getByText('继续最新进度',{exact:true}).waitFor();
    } finally { held.resolve(); }
    await first.getByText('答对 1 / 1',{exact:true}).waitFor();
    assert.equal(sent.length, 1);
  });

  test(label+' tiles teach capitalization and support typing, undo, restore and intentional submit',async t=>{
    const sessionId=randomUUID();
    const ctx=await launch(t,mobile,(_req,path)=>{
      if(path==='/study/practice')return {sessionId,childId:'first',grade:7,title:'拼词',
        words:[{id:'journal',spelling:'T-shirt',meaning:'短袖衬衫',exercise:'tiles'}]};
    });
    const page=await ctx.newPage();
    if(mobile)await page.setViewportSize({width:320,height:640});
    await page.goto(study);
    await page.getByText('听不清？看中文继续',{exact:true}).click();
    const panel=page.locator('.tile-answer');
    const choose=letter=>page.locator('.tile-key').filter({hasText:new RegExp('^'+letter+'$','i')}).first().click();
    await choose('t');
    assert.equal(await panel.innerText(),'T');
    await panel.focus();
    await page.keyboard.press('s');
    await page.keyboard.press('s');
    assert.equal(await panel.innerText(),'T-s');
    await page.keyboard.press('Backspace');
    assert.equal(await panel.innerText(),'T');
    await panel.dispatchEvent('keydown',{key:'s',code:'KeyS',ctrlKey:true,bubbles:true});
    assert.equal(await panel.innerText(),'T');
    await page.keyboard.type('shi');
    assert.equal(await panel.innerText(),'T-shi');
    await page.reload();
    await panel.waitFor();
    assert.equal(await panel.innerText(),'T-shi');
    await panel.focus();
    await page.keyboard.type('rt');
    assert.equal(await panel.innerText(),'T-shirt');
    await page.getByText(/字母已拼完/).waitFor();
    await page.keyboard.press('Enter');
    // We chose the text fallback, so the correct tile answer gets a writing retry.
    await page.getByText('下一题',{exact:true}).waitFor();
    const d=await page.evaluate(()=>JSON.parse(localStorage.getItem('wq-practice-v1:alpha:first:normal|||')));
    assert.equal(d.answers[0].readingFallback,true);
    assert.equal(d.steps[1].exercise,'write');
    assert.equal(d.answers.length,1);
    assert.equal(d.answers[0].answer,'T-shirt');
    assert.equal(d.correct,true);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  });

  test(label + ' repeated tiles stay attached to the button the child chose across undo and reload', async t => {
    const sessionId = randomUUID();
    const ctx = await launch(t,mobile,(_req,path) => {
      if (path === '/study/practice') return {sessionId,childId:'first',grade:3,title:'拼词',
        words:[{id:'seed',spelling:'seed',meaning:'种子',exercise:'tiles'}]};
    });
    const page = await ctx.newPage();
    await page.goto(study);
    await page.getByText('听不清？看中文继续',{exact:true}).click();
    const es = page.locator('.tile-key').filter({hasText:/^e$/i});
    await es.nth(1).click();
    const disabled = () => es.evaluateAll(keys=>keys.map(k=>k.matches(':disabled,[disabled],[aria-disabled="true"]')));
    assert.deepEqual(await disabled(),[false,true]);
    await page.reload();
    await es.nth(1).waitFor();
    assert.deepEqual(await disabled(),[false,true]);
    await es.nth(0).click();
    assert.deepEqual(await disabled(),[true,true]);
    await page.getByText('撤回一个',{exact:true}).click();
    assert.deepEqual(await disabled(),[false,true]);
    await page.getByText('清空',{exact:true}).click();
    assert.deepEqual(await disabled(),[false,false]);
  });

  test(label + ' an unfinished retest outlives its original score on the offline home page', async t => {
    const sessionId = randomUUID(), source = randomUUID();
    const history = 'wq-practice-recap-v1:alpha:first';
    const started = [];
    const ctx = await launch(t,mobile,(req,path) => {
      if (path === '/study/practice') {
        started.push(req.postDataJSON());
        return {sessionId, childId:'first', grade:3, title:'错词重测', words:[
          {id:'w-red',spelling:'red',meaning:'红色',exercise:'write'},
          {id:'w-blue',spelling:'blue',meaning:'蓝色',exercise:'write'},
        ]};
      }
    });
    const page = await ctx.newPage();
    await page.goto(origin+'/blank');
    await page.evaluate(({history,source})=>{
      localStorage.setItem(history,JSON.stringify([{sessionId:source,childId:'first',completedAt:Date.now(),
        first:{independent:0,hinted:0,reading:0},result:{total:2,correct:0},corrected:[],
        wrongs:[{wordId:'w-red'},{wordId:'w-blue'}]}]));
    },{history,source});
    const original = study+'?mode=review&retestReceipt='+source;
    const input = page.locator('.write-box input');
    await page.goto(original);
    await input.fill('red');
    await page.getByText('提交',{exact:true}).first().click();
    await page.getByText('下一题',{exact:true}).first().click();
    await input.fill('bl');
    const newer = Array.from({length:8},(_,i)=>({
      sessionId:randomUUID(),childId:'first',completedAt:Date.now()+8000-i*1000,
      first:{independent:1,hinted:0,reading:0},result:{total:1,correct:1},corrected:[],wrongs:[],
    }));
    await page.evaluate(({history,newer})=>localStorage.setItem(history,JSON.stringify(newer)),{history,newer});
    await ctx.addInitScript(() => Object.defineProperty(navigator,'onLine',{get:()=>false}));
    await page.goto(origin+'/blank');
    await page.goto(origin+(mobile?'/#/pages/home/index':'/home'));
    await page.getByText('继续上次练习',{exact:true}).first().click();
    await input.waitFor();
    assert.equal(await input.inputValue(),'bl');
    assert.doesNotMatch(page.url(),/w-red|w-blue/);
    const resumed = page.url();
    await page.reload();
    await input.waitFor();
    assert.equal(await input.inputValue(),'bl');
    await page.goto(origin+'/blank');
    await page.goto(original);
    await input.waitFor();
    assert.equal(await input.inputValue(),'bl');
    assert.equal(started[0].sourceReceipt,undefined);
    await page.goto(origin+'/blank');
    await page.evaluate(key=>localStorage.setItem(key,'second'),childKey);
    await page.goto(resumed);
    await page.getByText(/当前档案没有这组错词记录/).first().waitFor();
    assert.equal(await input.count(),0);
    assert.equal(started.length,1);
  });

  test(label + ' reconnect finds a submitted exercise behind a large collection of unfinished unit drafts', async t => {
    const sessionId = randomUUID(), current = randomUUID();
    const submitted = [];
    const ctx = await launch(t,mobile,(req,path) => {
      if (path === '/study/practice') return {sessionId:current,childId:'first',grade:3,title:'拼词',
        words:[{id:'seed',spelling:'seed',meaning:'种子',exercise:'tiles'}]};
      if (path === '/study/sessions') {
        submitted.push(req.postDataJSON().sessionId);
        return {correct:1,total:1,mode:'normal',earnedPoints:10,balance:90,learned:1,reviewed:0};
      }
    });
    const page = await ctx.newPage();
    await page.goto(study);
    await page.getByText('听不清？看中文继续',{exact:true}).waitFor();
    const key = await page.evaluate(sessionId => {
      const prefix = 'wq-practice-v1:alpha:first:normal|unit-';
      const base = {
        childId:'first',grade:3,title:'单元练习',writtenAt:Date.now(),
        words:[{id:'water',spelling:'water',meaning:'水',exercise:'write'}],
        steps:[{word:0,retry:false}],cursor:0,answers:[],picked:'',correct:false,typed:'w',
      };
      for (let i=0;i<120;i++) localStorage.setItem(prefix+i+'||',JSON.stringify({...base,sessionId:'partial-'+i}));
      // Storage does not guarantee insertion order.
      const key = Object.keys(localStorage).filter(k=>k.startsWith(prefix)).at(-1);
      const finished = {...base,sessionId,finishedAt:Date.now(),picked:'water',typed:'water',
        correct:true,waitingForSync:true,answers:[{wordId:'water',answer:'water'}]};
      localStorage.setItem(key, JSON.stringify(finished));
      localStorage.setItem('wq-practice-v1:bravo:first:normal|||',JSON.stringify({...finished,sessionId:'other-family'}));
      window.dispatchEvent(new Event('online'));
      return key;
    },sessionId);
    await page.waitForFunction(key=>!localStorage.getItem(key),key,{timeout:4000});
    assert.deepEqual(submitted,[sessionId]);
    assert.equal(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('wq-practice-v1:alpha:first:normal|unit-')).length),119);
    assert.ok(await page.evaluate(()=>localStorage.getItem('wq-practice-v1:bravo:first:normal|||')));
  });

  test(label + ' a late offline result remains readable after eight newer receipts', async t => {
    const sessionId = randomUUID();
    const history = 'wq-practice-recap-v1:alpha:first';
    const recent = Array.from({length:8},(_,index)=>({
      sessionId:randomUUID(), childId:'first', completedAt:Date.now() - index*1000,
      result:{correct:2,total:2}, first:{independent:2,hinted:0,reading:0}, corrected:[], wrongs:[],
    }));
    let submissions = 0;
    const ctx = await launch(t,mobile,(_req,path) => {
      if (path === '/study/sessions') {
        submissions++;
        return {correct:1,total:1,mode:'normal',earnedPoints:10,balance:90,learned:1,reviewed:0};
      }
    });
    const page = await ctx.newPage();
    await page.goto(origin+'/blank');
    await page.evaluate(({history,recent,sessionId})=>{
      localStorage.setItem(history, JSON.stringify(recent));
      const finishedAt = Date.now()-86400000;
      localStorage.setItem('wq-practice-v1:alpha:first:normal|||', JSON.stringify({
        sessionId, childId:'first',grade:3,title:'昨日练习',finishedAt,writtenAt:finishedAt,
        words:[{id:'water',spelling:'water',meaning:'水',exercise:'write'}],
        steps:[{word:0,retry:false}],cursor:0,answers:[{wordId:'water',answer:'water'}],
        picked:'water',correct:true,typed:'water',waitingForSync:true,
      }));
    },{history,recent,sessionId});
    await page.goto(study);
    await page.getByText('答对 1 / 1',{exact:true}).waitFor();
    await page.reload();
    await page.getByText('答对 1 / 1',{exact:true}).waitFor();
    assert.equal(submissions,1);
    const after = await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).map(row=>row.sessionId),history);
    assert.equal(after[0],recent[0].sessionId);
    assert.equal(after.length,8);
    assert.ok(after.includes(sessionId));
  });

  test(label + ' pauses private answers, resumes only the original child and shows the confirmed result on a full device',async t => {
    const sessionId = randomUUID();
    const submissions = [];
    const ctx = await launch(t,mobile,(req,path) => {
      if (path === '/children') return {currentChildId:'first',items:[{id:'first',nickname:'学生甲',grade:3},{id:'second',nickname:'学生乙',grade:4}]};
      if (path === '/study/practice') return {sessionId,childId:'first',grade:3,title:'写单词',
        words:[{id:'water',spelling:'water',meaning:'水',exercise:'write'}]};
      if (path === '/study/sessions') {
        submissions.push(req.postDataJSON());
        return {correct:0,total:1,mode:'normal',retryWords:1,earnedPoints:0,balance:20,learned:1,reviewed:0};
      }
    });
    const page = await ctx.newPage();
    const other = await ctx.newPage();
    await other.goto(origin + '/blank');
    const choose = id => other.evaluate(([key,id])=>localStorage.setItem(key,id),[childKey,id]);
    await page.bringToFront();
    const startedAt=Date.now();
    // Advance only the performance clock. Four background minutes with the
    // sibling active must not count towards this child's receipt.
    await page.addInitScript(() => {
      let tick = 0;
      window.advancePractice = milliseconds => { tick += milliseconds; };
      Object.defineProperty(window.performance, 'now', { value: () => tick });
    });
    await page.goto(study);
    const button = name=>page.getByText(name,{exact:true}).first();
    await page.locator('.write-box input').fill('waetr');
    await page.evaluate(() => window.advancePractice(7400));
    await button('提交').click();
    await page.getByText(/「et」顺序反了/).first().waitFor();
    await choose('second');
    await button('学习档案已切换').waitFor();
    assert.equal(await page.locator('.quiz').count(),0);
    assert.equal(await button('继续这组练习').count(),0);
    await page.evaluate(() => window.advancePractice(240000));
    await choose('first');
    await button('继续这组练习').click();
    await button('下一题').click();
    await page.locator('.write-box input').fill('water');
    await page.evaluate(() => window.advancePractice(2900));
    await button('提交').click();
    await page.evaluate(()=>{
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key,value) {
        if (key.startsWith('wq-practice-recap-v1:')) throw new DOMException('Device full','QuotaExceededError');
        return write.call(this,key,value);
      };
    });
    await button('完成练习').click();
    await button('答对 0 / 1').waitFor();
    await button('再试时自己改对 1 词 · water').waitFor();
    await button('过一会儿，试着拼出「水」的英文。').waitFor();
    await button('首次作答 · 正确率 0%').waitFor();
    assert.equal(await page.locator('.score').count(),0);
    await page.getByText(/本机空间不足，刷新后可能无法回看/).first().waitFor();
    const finishedAt=submissions[0]?.finishedAt;
    assert.ok(Number.isSafeInteger(finishedAt)&&finishedAt>=startedAt&&finishedAt<=Date.now());
    assert.deepEqual(submissions,[{sessionId,activeSeconds:10,finishedAt,answers:[{wordId:'water',answer:'waetr'}]}]);
    assert.deepEqual([...new URLSearchParams(page.url().split('?').at(-1))],[['receipt',sessionId]]);
    if (!mobile) await page.locator('.mistakes summary').click();
    await page.getByText(/第一次答了「waetr」/).first().waitFor();
    await page.reload();
    await button('答对 0 / 1').waitFor();
    assert.equal(submissions.length,1);
    assert(await page.evaluate(key=>Object.keys(localStorage).some(k=>k.startsWith('wq-practice-recap-v1:alpha:first') && JSON.parse(localStorage.getItem(k)).some(r=>r.sessionId===key)),sessionId));
    await choose('second');
    await button('还没有练习结果').waitFor();
    assert(!(await page.locator('body').innerText()).includes('waetr'));
  });
}
