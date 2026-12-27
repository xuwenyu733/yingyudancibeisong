import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {extname,resolve,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
let playwright;
try{playwright=await import(process.env.PET_ROOM_PLAYWRIGHT_MODULE?pathToFileURL(resolve(process.env.PET_ROOM_PLAYWRIGHT_MODULE)).href:'playwright');}catch{}

test('room return: stale attempts, course targets, local story reading, publication and visual preview',
 {skip:!playwright&&'Requires Playwright',timeout:60_000},async()=>{
 const root=fileURLToPath(new URL('../',import.meta.url)),origin='https://fixture-room.invalid';
 const browser=await playwright.chromium.launch({headless:true,...(process.env.PET_ROOM_CHROMIUM_EXECUTABLE?{executablePath:process.env.PET_ROOM_CHROMIUM_EXECUTABLE}:{}),args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--enable-webgl']});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,serviceWorkers:'block'}),errors=[];
  page.setDefaultTimeout(8000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.origin!==origin)return route.abort();
   if(url.pathname==='/')return route.fulfill({contentType:'text/html;charset=utf-8',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/life-ui.css"><link rel="stylesheet" href="/design-ui.css"><main id="task"></main>'});
   const file=resolve(root,'.'+url.pathname);
   if(!file.startsWith(resolve(root)+sep)||!['.js','.mjs','.css','.png'].includes(extname(file)))return route.abort();
   return route.fulfill({contentType:extname(file)==='.css'?'text/css':extname(file)==='.png'?'image/png':'application/javascript',body:await readFile(file)});
  });
  await page.goto(origin);
  const result=await page.evaluate(async()=>{
   const {createRoomLanguageView}=await import('/room-language-ui.js');
   const {ROOM_LESSONS,ROOM_READ_ALONGS,roomLessonKey,currentRoomLessonStep,createRoomLessonState,answerRoomLesson,advanceRoomLesson}=await import('/room-language-lesson.mjs');
   const container=document.getElementById('task'),voiceLines=[],receipts=[];
   let current;
   const mount=(activity,owner='reader',lightOnly=true)=>{
    current?.dispose();
    current=createRoomLanguageView({container,activity,accountKey:owner,childId:owner,lightOnly,onEvidence:r=>receipts.push(r)});
   };
   const seed=(id,age,owner='reader')=>{
    let state=createRoomLessonState(id,crypto.randomUUID(),Date.now()-age*86400000);
    if(!age)while(state.stepIndex<ROOM_LESSONS[id].steps.length){
      const next=currentRoomLessonStep(state);
      const hit=answerRoomLesson(state,next.stages[state.actionIndex].correct);
      state=hit.result==='correct'?advanceRoomLesson(hit.state,Date.now()):hit.state;
    }
    localStorage.setItem(roomLessonKey(owner,id),JSON.stringify(state));
   };
   const click=label=>[...container.querySelectorAll('button')].find(b=>b.textContent===label)?.click();
   const old=[];
   for(const age of [89,91]){
    seed('room-water',age);mount('room-water');
    if(age===89){
     click('看中文提示');
     container.querySelector('[data-choice="can"]').click();container.querySelector('[data-choice="plant"]').click();click('看任务小结');
    }
    old.push([container.querySelector('.room-language-done h4').textContent,receipts.length]);
   }
   click('开始新练习');
   const restarted=JSON.parse(localStorage.getItem(roomLessonKey('reader','room-water'))).startedAt;
   const verified=[];
   for(const [id,activity,word]of [['pep-g1a-start-v1-u06-w002','home-market','pear'],['pep-g1b-start-v1-u01-w002','home-study','desk'],['pep-g2b-start-v1-u02-w007','home-weather','weather']]){
    history.replaceState({},'',location.pathname+'#roomWord='+id);seed(activity,0);mount(activity);
    const choices=[...container.querySelectorAll('.room-word-focus button')];
    const count=receipts.length;
    choices.find(b=>b.textContent!==word).click();choices.find(b=>b.textContent===word).click();
    const saved=JSON.parse(localStorage.getItem(roomLessonKey('reader',activity)));
    verified.push({id,choices:choices.length,extra:receipts.length-count,answer:saved.wordRecall});
   }
   mount('home-study','other');
   const cross=localStorage.getItem(roomLessonKey('other','home-study')).includes('wordRecall');
   history.replaceState({},'',location.pathname);
   Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{
    getVoices:()=>[{lang:'en-US',localService:false},{lang:'en',localService:true}],
    speak(u){voiceLines.push([u.text,u.voice.localService]);u.onstart();u.onend();},cancel(){},
   }});
   Object.defineProperty(window,'SpeechSynthesisUtterance',{configurable:true,value:class {constructor(text){this.text=text;}}});
   for(const activity of Object.keys(ROOM_READ_ALONGS)){
    seed(activity,0);mount(activity);
    for(const button of container.querySelectorAll('.room-story-line button')){button.click();button.click();}
   }
   speechSynthesis.getVoices=()=>[];
   container.querySelector('.room-story-line button').click();
   const silent=container.querySelector('.room-story-feedback').textContent;
   current.dispose();
   return {old,restarted:Date.now()-restarted,verified,cross,voiceLines,silent};
  });
  assert.deepEqual(result.old,[['任务完成',1],['旧练习回顾',1]]);
  assert(result.restarted<60000);
  for(const row of result.verified){assert.equal(row.extra,0);assert.equal(row.choices,3);assert.deepEqual(row.answer,{id:row.id,first:false,done:true});}
  assert.equal(result.cross,false);assert.equal(result.voiceLines.length,72);
  assert(result.voiceLines.every(x=>x[1]));assert.match(result.silent,/本机英语朗读/);
  const cost=await page.evaluate(async()=>{
   const three=await import('/vendor/three/three.module.js');
   const realDispose=three.BufferGeometry.prototype.dispose;
   let calls=0;
   three.BufferGeometry.prototype.dispose=function(...args){calls++;return realDispose.apply(this,args);};
   const {createRoomLanguageView}=await import('/room-language-ui.js');
   const container=document.getElementById('task');
   const view=createRoomLanguageView({container,activity:'home-lounge',accountKey:'retry',childId:'retry'});
   const button=[...container.querySelectorAll('button')].find(b=>b.textContent==='看中文提示');button.click();
   await new Promise(resolve=>setTimeout(resolve,1800));
   const ready=container.querySelector('canvas')?.width>0;
   const before=calls;for(let i=0;i<10;i++)container.querySelector('[data-choice="book"]').click();
   const delta=calls-before;view.dispose();three.BufferGeometry.prototype.dispose=realDispose;
   return {delta,ready};
  });
  assert(cost.ready);assert.equal(cost.delta,0);
  const preview=await page.evaluate(async()=>{
   const {createDesignPanel}=await import('/design-ui.js');
   const snapshot=(name,x)=>({name,scene:{roomLevel:0,layout:{furniture:{sofa:{rotation:[0,0,0],position:[x,0,0],scale:[1,1,1]}}}}});
   let mutations=0,current=0;
   const api={sharingInfo:()=>({roomId:'room-1',roomName:'起点',alias:'测试'}),currentDesign:async()=>{current++;return {ok:true,code:'0007',name:'小屋',revision:3,expiresAt:'2027-01-01T00:00:00Z'};},localLayout:()=>snapshot('我的小屋',-1),
    findDesign:async code=>({ok:true,code,revision:1,name:'那一层',authorName:'朋友',snapshot:snapshot('好友小屋',1)}),
    previewDesign:async()=>({ok:true,total:12,missing:[{name:'灯',price:12}],upgrades:[],canApply:true,needsPurchase:true,balance:60,unavailable:[]}),
    publishDesign:()=>{mutations++;},applyDesign:()=>{mutations++;}};
   const panel=createDesignPanel({api});
   const select=text=>[...document.querySelectorAll('.design-box button')].find(b=>b.textContent===text).click();
   const tick=()=>new Promise(r=>setTimeout(r,0));
   panel.open('share');await tick();select('关闭');panel.open('share');await tick();
   const code=document.querySelector('.design-code').textContent;
   select('输入装修码');document.querySelector('.design-box input[aria-label="4位装修码"]').value='0123';select('查看装修');
   await tick();
   const snap=()=>document.querySelector('.design-preview svg')?.getAttribute('aria-label');
   const drawings=[snap()];select('我的布置');drawings.push(snap());select('好友布置');drawings.push(snap());
   select('关闭');panel.dispose();return {current,code,mutations,drawings};
  });
  assert.deepEqual(preview,{current:2,code:'0007',mutations:0,drawings:['好友小屋的家具位置示意图','我的小屋的家具位置示意图','好友小屋的家具位置示意图']});
  assert.deepEqual(errors,[]);
  console.log('PASS 89/91-day expiry, exact pear/desk/weather, 36 stories × 2 speech requests and silent fallback, 10 same-choice retries, read-only code and layout comparison.');
 }finally{await browser.close();}
});
