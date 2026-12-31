import './mobile/offline-shell-cases.mjs';
import { practiceHome, resumeLabel } from '../packages/learning-core/practice-home.ts';
import { bookTitle, bookLabel, matchesBook, matchesUnit, checkInMessage, activityHeight } from '../packages/learning-core/learning-copy.ts';
import { practiceProgress, exampleSegments, formatTileAnswer, letterBank, matchesPracticeSpelling, scheduleRecheck } from '../packages/learning-core/learning-drills.ts';
import { paintWeeklyPoster, weeklyAccuracy, posterSaveFailure } from '../packages/learning-core/weekly-poster.ts';

test('weekly poster receives actionable errors without confusing a cancelled save with permissions',()=>{
  assert.equal(posterSaveFailure({errMsg:'saveImageToPhotosAlbum:fail cancel'}),'cancel');
  assert.equal(posterSaveFailure({errMsg:'saveImageToPhotosAlbum:fail auth deny'}),'permission');
  assert.equal(posterSaveFailure({message:'permission denied'}),'permission');
  assert.equal(posterSaveFailure({errMsg:'saveImageToPhotosAlbum:fail device full'}),'space');
  assert.equal(posterSaveFailure({errMsg:'ENOENT: no such file'}),'file');
  assert.equal(posterSaveFailure({errMsg:'output interrupted'}),'other');
});
import { playBrowserAudio, prepareBrowserAudio, stopBrowserAudio } from '../packages/learning-core/browser-audio.ts';
import { completePictures, pictureFor, choiceContrast, dictationCue, needsSoundCue, practiceChoices, soundContrast, treasureRound } from '../packages/learning-core/practice-choices.ts';
import { requestDeadline, responseMessage } from '../packages/learning-core/request-policy.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spellingFeedback } from '../packages/learning-core/spelling-feedback.ts';
import { mkdtempDisposableSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureStaticAssets } from '../uniapp-English/scripts/ensure-static.mjs';
import stageText from '../tools/device-trial/mobile/stage-text.cjs';
import { createHash, randomUUID, webcrypto } from 'node:crypto';
import { createOfflineAudio } from '../packages/offline-audio/serve.mjs';
import { checkLearningAssets } from './check-learning-assets.mjs';
import { fileURLToPath } from 'node:url';
import { bundleRoom } from '../uniapp-English/scripts/room-assets.mjs';
import { createPath } from '../pet-house/source-connected/navigation.mjs';
import {
  ROOM_LESSONS, createRoomLessonState, parseRoomLessonState, currentRoomLessonStep,
  advanceRoomLesson, answerRoomLesson, roomLessonEvidence, markRoomLessonHint,
} from '../pet-house/source-connected/room-language-lesson.mjs';

test('unexpected server errors are readable on both clients without masking sign-in or conflict notices', () => {
  for (const [status, reason] of [[500, 'Internal server error'], [502, '<html>Bad gateway</html>'],
    [503, ['Service Unavailable']], [504, null], [500, '存储故障\nSQLITE_FULL']]) {
    assert.equal(responseMessage(status, reason), '学习服务暂时不可用，请稍后再试。');
  }
  assert.equal(responseMessage(503, '本机体验未开启，请从微信小程序登录'), '本机体验未开启，请从微信小程序登录');
  assert.equal(responseMessage(409, '这组练习已用另一份答案提交'), '这组练习已用另一份答案提交');
  assert.equal(responseMessage(400, ['请填写昵称']), '请填写昵称');
});

test('result actions distinguish resuming a question, a correction and a saved submission', () => {
  const progress = { position: 2, total: 7, retry: false, waiting: false };
  assert.equal(resumeLabel(progress), '继续练习 · 第 2 / 7 题');
  assert.equal(resumeLabel({ ...progress, retry: true }), '继续加练');
  assert.equal(resumeLabel({ ...progress, retry: true, waiting: true }), '查看提交状态');
});

test('home separates a finished lesson from a draft and shows only one link per session', () => {
  const receipt = { sessionId: 'garden', result: { correct: 3, total: 3 } };
  const draft = { sessionId: 'unit', isDaily: true, query: { mode: 'normal', focus: 'today' } };
  const other = { sessionId: 'review', query: { mode: 'review', focus: 'today', unitId: 'other' } };
  const mixed = practiceHome([other, draft], 'unit', false, false, receipt);
  assert.deepEqual(mixed.cards, [other]);
  assert.equal(mixed.current, draft);
  assert.equal(mixed.tag, '进行中');
  assert.equal(mixed.action, '继续这组练习');
  assert.equal(mixed.score, '已完成 · 答对 3 / 3 题');
  assert.equal(mixed.recapAction, '回看成绩');
  const settled = practiceHome([{ ...draft, sessionId: 'garden', waiting: true }], 'garden', false, false, receipt);
  assert.equal(settled.current, undefined);
  assert.deepEqual(settled.cards, []);
  assert.equal(settled.recapAction, '回看上次练习');
  const pending = practiceHome([{ ...draft, waiting: true }], 'unit', false, false, null);
  assert.equal(pending.action, '查看提交状态');
  assert.deepEqual(pending.cards, []);
});

test('a due review, a unit review and a pending daily draft retain their own destinations', () => {
  const daily = { sessionId: 'daily', waiting: true, isDaily: true, query: {mode:'normal',focus:'today'} };
  const unit = { sessionId: 'unit', query: {mode:'review',focus:'today',unitId:'unit1'} };
  const review = { sessionId: 'due', query: {mode:'review',focus:'today'} };
  const fresh = { sessionId: 'fresh', fresh: true, query: {mode:'normal',group:'spell'} };
  const entries = [unit, daily, review, fresh];
  const online = practiceHome(entries, 'daily', true, false, null);
  assert.equal(online.current, review);
  assert.deepEqual(online.cards, [unit, daily]);
  const offline = practiceHome(entries, 'daily', true, true, null);
  assert.equal(offline.current, undefined);
  assert.deepEqual(offline.cards, entries);
  assert.equal(practiceHome([unit], undefined, true, false, null).current, undefined);
});

test('the checked-in App room and its fingerprint match the canonical source byte for byte', () => {
  const room = fileURLToPath(new URL('../uniapp-English/hybrid/html/room/', import.meta.url));
  assert.ok(bundleRoom(room, true) > 0);
});

test('a successful mobile build restores missing navigation icons and refuses corrupt or unexpected resources', t => {
  const fixture = mkdtempDisposableSync(join(tmpdir(), 'wq-art-'));
  t.after(() => fixture.remove());
  const src = join(fixture.path,'source');
  const dest = join(fixture.path,'output');
  mkdirSync(join(src,'tab'), {recursive:true});
  const image = Buffer.from([137, 80, 78, 71, 13, 10, 0]);
  writeFileSync(join(src,'tab','pet.png'),image);
  assert.deepEqual(ensureStaticAssets(src,dest), {total:1, restored:1});
  assert.deepEqual(readFileSync(join(dest,'tab','pet.png')),image);
  assert.deepEqual(ensureStaticAssets(src,dest), {total:1, restored:0});
  writeFileSync(join(dest,'tab','pet.png'),'bad');
  assert.throws(() => ensureStaticAssets(src,dest), /differs/);
  writeFileSync(join(dest,'tab','pet.png'),image);
  writeFileSync(join(src,'.env'),'not an image');
  assert.throws(() => ensureStaticAssets(src,dest), /Unexpected/);
});

const text = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('highlighted examples retain the full text and only highlight whole words or the exact classroom phrase', () => {
  const highlighted = (text, head, phrase) => {
    const parts = exampleSegments(text, head, phrase);
    assert.equal(parts.map(p=>p.text).join(''), text);
    return parts.filter(p=>p.mark).map(p=>p.text);
  };
  assert.deepEqual(highlighted('Keep your cool!', "keep one's cool", 'Keep your cool'), ['Keep your cool']);
  assert.deepEqual(highlighted('We played fairly.', 'play', 'play it safe'), []);
  assert.deepEqual(highlighted('An apple, an orange, banana, anan.', 'an'), ['An', 'an']);
  assert.deepEqual(highlighted('A <b>literal</b> a.+ is text.', 'a.+'), ['a.+']);
  const forms = JSON.parse(text('backend-English/src/data/pep-example-forms-v1.json'));
  for (const [word,meaning,sentence] of JSON.parse(text('backend-English/src/data/pep-scenes-v1.json'))) {
    const target = forms.find(([w,m,en])=>w===word && m===meaning && en===sentence)?.[3];
    assert.ok(highlighted(sentence,word,target).length, word);
  }
});

test('book search recognises unit numbers, full-width digits and grade labels without prefix collisions',()=>{
  const book={name:'人教PEP · 三年级上册',publisher:'人教PEP',volume:'上册',grade:3,units:[{title:'第 12 单元 · 单元复习'}]};
  for(const q of ['Unit １２','十二','第十二单元','12单元','人教 PEP','３ 上','三年级上册']){
    assert.ok(matchesBook(book,q),q);
  }
  assert.ok(!matchesBook(book,'Unit 1'));
  assert.ok(!matchesBook(book,'三下'));
  assert.ok(matchesUnit('Unit 9 · Farm','第九单元'));
  assert.ok(!matchesUnit('第 10 单元 · Hello','1'));
  assert.ok(matchesUnit('第 10 单元 · Hello','hello'));
});

test('learning shop uses the matching illustrated preset on desktop and mobile',async()=>{
  const {shopArt,offerDetail}=await import('../packages/learning-core/shop-art.ts');
  const files=new Set();
  for(const sku of ['sofa-left','table-center','lamp-night','outfit-default','outfit-pink','outfit-mint']){
    const mobile=shopArt(sku),desktop=shopArt(sku,'/illustrations/');
    const bytes=readFileSync('uniapp-English/src'+mobile);
    assert.deepEqual(bytes,readFileSync('frontend-English/public'+desktop));
    assert.ok(!files.has(desktop));files.add(desktop);
  }
  assert.match(offerDetail({id:'sofa-left',category:'furniture'}),/沙发/);
  assert.doesNotMatch(offerDetail({id:'future-chair',category:'furniture'}),/矮桌|沙发/);
  assert.equal(shopArt('future-chair'),'/static/illustrations/cabin.svg');
});

test('offline compilation handles Windows line endings without touching binary or dependency inputs',t=>{
  const root=mkdtempDisposableSync(join(tmpdir(),'wq-text-staging-'));
  t.after(()=>root.remove());
  const safe=join(root.path,'node_modules');mkdirSync(safe);
  const text='\ufeff词卡\r\n\r\n第二行\n',media=Buffer.from([255,13,10,0]);
  writeFileSync(join(root.path,'page.vue'),text);
  writeFileSync(join(root.path,'migration.sql'),'CREATE TABLE x (a TEXT);\r\n');
  writeFileSync(join(root.path,'LocalFiles.h'),'#pragma once\r\n');
  writeFileSync(join(root.path,'icon.png'),media);
  writeFileSync(join(safe,'library.js'),text);
  stageText.prepareTextInputs(root.path);
  stageText.prepareTextInputs(root.path);
  assert.equal(readFileSync(join(root.path,'page.vue'),'utf8'),'\ufeff词卡\n\n第二行\n');
  assert.equal(readFileSync(join(root.path,'migration.sql'),'utf8'),'CREATE TABLE x (a TEXT);\n');
  assert.equal(readFileSync(join(root.path,'LocalFiles.h'),'utf8'),'#pragma once\n');
  assert.deepEqual(readFileSync(join(root.path,'icon.png')),media);
  assert.equal(readFileSync(join(safe,'library.js'),'utf8'),text);
});

test('desktop and mobile load the same domain rules and contracts', () => {
  const modules = readdirSync(new URL('../packages/learning-core/',import.meta.url)).filter(file => file.endsWith('.ts'));
  assert.ok(modules.length >= 12);
  for (const app of ['frontend-English', 'uniapp-English']) {
    for (const file of [...modules,'api.ts']) {
      const local = file === 'api.ts' ? 'types/' : 'utils/';
      const source = file === 'api.ts' ? 'contracts/' : 'learning-core/';
      assert.equal(text(app+'/src/'+local+file).trim(), "export * from '../../../packages/"+source+file.slice(0,-3)+"';");
    }
  }
});

test('all room task identifiers, steps, audio and resumed evidence match the learning service', () => {
  const dto = text('backend-English/src/study/dto/context-evidence.dto.ts').split('export const ROOM_LESSON_STEPS = {')[1].split('} as const')[0];
  const order = JSON.parse(('{' + dto.trim().slice(0,-1) + '}').replace('garden:', '"garden":').replaceAll("'",'"'));
  const allowed = text('packages/learning-core/room-lesson.ts').split('export const roomActivities = ')[1].split(' as const')[0];
  assert.deepEqual(JSON.parse(allowed.replaceAll("'",'"')).sort(),Object.keys(ROOM_LESSONS).sort());
  assert.deepEqual(Object.keys(order).sort(),Object.keys(ROOM_LESSONS).sort());
  for (const [activity, config] of Object.entries(ROOM_LESSONS)) {
    assert.deepEqual(config.steps, order[activity]);
    let state = createRoomLessonState(activity,randomUUID(),100);
    for (const id of config.steps) {
      const task = currentRoomLessonStep(state);
      assert.equal(task.stepId,id);
      assert.ok(statSync(new URL('../pet-house/source-connected/assets/course-audio/room-'+id+'.mp3',import.meta.url)).size>512);
      if (!state.stepIndex) state=markRoomLessonHint(state);
      for (const stage of task.stages) {
        assert.equal(stage.choices.filter(item=>item.id===stage.correct).length,1);
        state = answerRoomLesson(state,stage.correct).state;
        assert.deepEqual(parseRoomLessonState(JSON.stringify(state),activity),state);
      }
      state = advanceRoomLesson(state,200);
    }
    const result = roomLessonEvidence(state,'test-child');
    assert.deepEqual(result.steps.map(x=>x.stepId),config.steps);
    assert.equal(result.steps.filter(x=>x.assisted).length,1);
    assert.deepEqual(parseRoomLessonState(JSON.stringify(state),activity),state);
  }
});

test('moving or storing furniture invalidates navigation even when its list is reused', () => {
  const bounds={minX:-4,minZ:-4,maxX:4,maxZ:4};
  const obstacles=[{minX:-.6,minZ:-1,maxX:.6,maxZ:2}];
  const opts={bounds,obstacles,cellSize:.2};
  const route=settings=>createPath({x:-3,z:0},{x:3,z:0},settings);
  assert.ok(route(opts)?.length>1);
  for (const minZ of [-3,-4,-.2]) {
    obstacles[0].minZ=minZ;
    assert.deepEqual(route(opts),route(structuredClone(opts)));
  }
  bounds.maxZ=1;
  obstacles[0].minZ=-4;
  assert.equal(route(opts),null);
  obstacles.length=0;
  assert.equal(route(opts).length,1);
});

test('all older unit drafts are reachable exactly once in the additional list', () => {
  const items=['a','b','c'].map((id,i)=>({ sessionId:id, query:{unitId:id}, title:'单元 '+(i+1), position:i+1, total:8, waiting:false }));
  const result=practiceHome(items,undefined,false,false,null);
  assert.deepEqual(result.cards.map(r=>r.sessionId),['a']);
  assert.deepEqual(result.more.map(r=>r.sessionId),['b','c']);
  const offline=practiceHome(items,undefined,false,true,null);
  assert.equal(offline.cards.length,3);
  assert.equal(offline.more.length,0);
});

test('study retries are bounded without changing unrelated write semantics', () => {
  assert.equal(requestDeadline('/study/today'), 12000);
  for (const path of ['/study/practice', '/study/sessions', '/study/context-evidence']) {
    assert.equal(requestDeadline(path, 'POST'), 12000);
  }
  assert.equal(requestDeadline('/children', 'POST'), 15000);
  assert.equal(requestDeadline('/children/child-id/textbook', 'POST'), 15000);
  for (const path of ['/payments/orders', '/study/sessions/other']) {
    assert.equal(requestDeadline(path, 'POST'), undefined);
  }
});

test('choice cards have one defensible answer, stay stable on reload and move the answer on retry', () => {
  const words = [['hello','你好'],['hi','嗨'],['good','好的'],['bye','再见'],['goodbye','再见'],
    ['book','书'],['energy','能源 / 精力'],['power','能源'],['BOOK','书籍']].map(([spelling,meaning])=>({spelling,meaning}));
  const snapshot = structuredClone(words);
  for (const id of ['non-hex-sample', '21573c43-4666-4b32-a1be-ba586c40bd45']) {
    for (const field of ['spelling','meaning']) {
      const seen = new Set();
      for (const [index,word] of words.entries()) {
        const first = practiceChoices(id,words,index,field,false);
        const retry = practiceChoices(id,words,index,field,true);
        assert.equal(new Set(first.map(label=>label.toLowerCase())).size,4);
        assert.deepEqual(first,practiceChoices(id,structuredClone(words),index,field,false));
        assert.deepEqual(new Set(first),new Set(retry));
        const slot = first.indexOf(word[field]);
        assert.ok(slot>=0);
        seen.add(slot);
        assert.notEqual(slot,retry.indexOf(word[field]));
        if (index === 0) assert.ok(!first.includes(words[1][field]));
        if (index === 6) assert.ok(!first.includes(words[7][field]));
        if (field === 'spelling' && index === 3) assert.ok(!first.includes('goodbye'));
        if (field === 'spelling') assert.ok(first.every(value=>words.some(item=>item.spelling===value)));
      }
      assert.ok(seen.size>=3);
    }
  }
  assert.deepEqual(words,snapshot);
  assert.equal(practiceChoices('one',[words[5]],0,'meaning',false).length,4);
  assert.ok(practiceChoices('old',words,2,'spelling',false,'goo').includes('goo'));
});

test('weekly reports distinguish an empty week and bound long phrases and word counts', () => {
  const labels = [];
  const bars = [];
  let size = 0;
  let fill = '';
  const noOp = () => {};
  const pen = {
    ink: color => { fill = color; },
    font: value => { size = value; },
    width: value => Array.from(value).length * size,
    text: (value, x, y) => labels.push({value, x, y, right:x + pen.width(value)}),
    shape: {beginPath:noOp,moveTo:noOp,arcTo:noOp,closePath:noOp,
      fill: () => { if (fill === '#28A782') bars.push(fill); }, fillRect:noOp},
  };
  const report = {studiedCount:0, accuracy:0, streak:0, wrongTop:[], daily:Array.from({length:7},(_,i)=>({date:'2026-01-0'+(i+1), count:0}))};
  assert.equal(weeklyAccuracy(report),'—');
  paintWeeklyPoster(pen, {title:'学生'.repeat(30), report, familyOnly:true});
  assert.equal(bars.length, 0);
  assert.ok(labels.some(x=>x.value==='—'));
  assert.ok(!labels.some(x=>x.value==='0%'));
  labels.length = 0;
  report.studiedCount = report.daily[6].count = 3;
  report.wrongTop = [1,2,3].map(i => ({spelling:'environmental protection', meaning:'保护环境'.repeat(10), wrongCount:i}));
  assert.equal(weeklyAccuracy(report),'0%');
  assert.equal(weeklyAccuracy({...report,accuracy:null}),'—');
  assert.equal(weeklyAccuracy({...report,accuracy:102}),'—');
  paintWeeklyPoster(pen, {title:'孩子的学习周报',report, familyOnly:true});
  assert.equal(bars.length, 1);
  assert.ok(labels.every(x => x.x >= 0 && x.right <= 600 && x.y < 900));
  assert.equal(labels.filter(x=>x.value.startsWith('答错 ')).length,3);
  assert.ok(labels.filter(x=>x.y>630 && x.y<825 && !x.value.startsWith('答错 ')).every(x=>x.right<410));
  labels.length = 0;
  paintWeeklyPoster(pen, {title:'不公开的昵称',report});
  assert(labels.some(x=>x.value.includes('成长周记')));
  assert(!labels.some(x=>/昵称|答错|正确率|%/.test(x.value)));
  for (const word of report.wrongTop) assert(!labels.some(x=>x.value.includes(word.spelling)));
  report.wrongWordCount=5;
  report.wrongTop=[{...report.wrongTop[0],retired:true,revised:true}];
  labels.length=0;
  paintWeeklyPoster(pen,{title:'家庭核对',report,familyOnly:true});
  assert(labels.some(x=>x.value.includes('作答时版本')));
  assert(!labels.some(x=>x.value.includes('已下架')));
  assert(labels.some(x=>x.value.includes('请勿公开')));
  report.wrongTop=[];
  labels.length=0;
  paintWeeklyPoster(pen,{title:'家庭核对',report,familyOnly:true});
  assert(labels.some(x=>x.value.includes('有错词')));
  assert(!labels.some(x=>x.value.includes('没有答错')));
  labels.length=0;
  paintWeeklyPoster(pen,{title:'家庭核对',report});
  assert(!labels.some(x=>/错词|家庭|已下架|作答时版本/.test(x.value)));
  labels.length=0;
  paintWeeklyPoster(pen,{title:'跨年周报',report:{...report,daily:[report.daily[0]],period:{start:'2025-12-26',end:'2026-01-01'}}});
  assert(labels.some(x=>x.value.startsWith('2025-12-26')));
});

test('local voice can take over mid-recording without a false timeout, duplicate readiness, or stale cancellation', async () => {
  const original = {window:globalThis.window, Audio:globalThis.Audio, SpeechSynthesisUtterance:globalThis.SpeechSynthesisUtterance};
  const timers = new Map();
  const events = [];
  let voice;
  let media;
  let serial = 0;
  try {
    globalThis.SpeechSynthesisUtterance = class {constructor(text){this.text=text}};
    globalThis.Audio = class { constructor(){media=this} play(){return Promise.resolve()} pause(){} };
    globalThis.window = {
      clearTimeout:id=>timers.delete(id),
      setTimeout:fn=>{timers.set(++serial,fn);return serial;},
      SpeechSynthesisUtterance,
      speechSynthesis:{
        getVoices:()=>[{lang:'en-US',localService:false},{lang:'en',localService:true}],
        speak:item=>{voice=item;item.onstart();}, cancel(){},
      },
    };
    const start = word=>playBrowserAudio({spelling:word,audioUrl:'/local.mp3'},()=>events.push('failed'),()=>events.push('ready'));
    start('water');
    await Promise.resolve();
    assert.deepEqual(events, ['ready']);
    media.onerror();
    assert.equal(voice.lang,'en');
    assert.equal(voice.text,'water');
    for (const f of [...timers.values()]) f();
    assert.deepEqual(events, ['ready']);
    start('seed');
    voice.onerror();
    voice.onend();
    await Promise.resolve();
    assert.deepEqual(events, ['ready','ready']);
    media.onended();
    assert.equal(timers.size,0);
  } finally {
    stopBrowserAudio();
    for (const [name,value] of Object.entries(original)) {
      if (value===undefined) delete globalThis[name];
      else globalThis[name]=value;
    }
  }
});

test('book labels and search keep editions distinct without repeating the grade', () => {
  const sample = {id:'demo-g3a',name:'演示词库 · 三年级上',publisher:'自建示例',volume:'上册',grade:3,units:[{title:'第 1 单元 · 打招呼'}]};
  assert.equal(bookTitle(sample),'三年级上册');
  assert.equal(bookLabel(sample),'三年级上册 · 旧词书 · 可复习');
  for (const word of ['三年级上册', '旧词书 · 可复习', '自建示例','打招呼']) assert.equal(matchesBook(sample,word),true);
  assert.equal(matchesBook(sample,'下册'),false);
  assert.equal(bookLabel({...sample,id:'school',name:'校本英语上册', publisher:'春芽小学'}),'校本英语上册 · 春芽小学');
  assert.equal(bookLabel({...sample,name:'校园英语',publisher:'班级一组'}),'校园英语 · 班级一组 · 上册');
  const preview={done:false,streak:1,reward:10,rewardPreview:12};
  assert.equal(checkInMessage(preview),'今天签到可得 12 积分');
  assert.equal(checkInMessage({...preview,done:true}),'已连续签到 1 天 · 今天获得 10 积分');
  assert.equal(activityHeight(0,54),'0px');
  assert.equal(activityHeight(54,54),'72px');
  assert.equal(activityHeight(27,54),'36px');
});

test('retired screens are not selling plans or duplicating the home menu', () => {
  const mobile = JSON.parse(text('uniapp-English/src/pages.json'));
  assert.deepEqual(mobile.tabBar.list.map(item => item.text), ['今日冒险', '我的伙伴', '家长中心']);
  assert.ok(!mobile.pages.some(item => /^pages\/(library|wrong|member)\//.test(item.path)));
  const routes = text('frontend-English/src/router/index.ts');
  for (const path of ['member','library','wrong']) {
    assert.ok(routes.includes("path: '/" + path + "', redirect: '/home"));
  }
});

test('spelling tiles keep repeated letters usable and stable after a refresh', () => {
  const tiles = letterBank('hello', 'a', 'hel');
  assert.equal(tiles.length, 5);
  assert.deepEqual(tiles, letterBank('hello', 'a', 'hel'));
  assert.deepEqual(tiles.filter(t => !t.used).map(t => t.letter).sort(), ['l', 'o']);
  assert.notEqual(tiles.map(t => t.letter).join(''), 'hello');
});

test('mistakes reappear after two intervening words, with a second unassisted check for older words', () => {
  const state = { words: [{queueKind:'review'}, {}, {}, {}], cursor: 0,
    steps: [0,1,2,3].map(word => ({ word, retry:false })) };
  scheduleRecheck(state, false, false);
  assert.deepEqual(state.steps.map(s => s.word), [0,1,2,0,3]);
  state.cursor = 3;
  scheduleRecheck(state, true, false);
  assert.equal(state.steps[5].streak, 1);
  state.cursor = 5;
  scheduleRecheck(state, true, false);
  assert.equal(state.steps.length, 6);
  for (const key of ['unitTest', 'assessmentDays']) {
    const assessment = {...state, [key]:true, cursor:0};
    scheduleRecheck(assessment, false, false);
    assert.equal(assessment.steps.length, 6);
  }
});

test('published school books cover each semester with playable spelling in original row order', () => {
  const books = JSON.parse(text('backend-English/src/data/pep-v1.json'));
  assert.equal(new Set(books.map(book => book.id)).size, books.length);
  for (let grade = 1; grade <= 9; grade++) {
    for (const volume of ['上册', '下册']) {
      assert.ok(books.some(book => book.grade === grade && book.volume === volume), grade + volume);
    }
  }
  let units = 0, entries = 0;
  for (const book of books) {
    assert.ok(book.id.startsWith('pep-g' + book.grade));
    for (const unit of book.units) {
      units++;
      const seen = new Set();
      assert.ok(unit.title && unit.words.length > 0, book.name);
      for (const [head, sense] of unit.words) {
        entries++;
        const key = head.trim().toLowerCase();
        const where = [book.id, unit.title, head].join(' ');
        assert.ok(key && !seen.has(key) && /\p{Script=Han}/u.test(sense), where);
        seen.add(key);
        const answer = key.split('/')[0].normalize('NFD').replace(/[^a-z0-9]/g, '');
        const tiles = letterBank(head, where, '');
        assert.deepEqual(tiles.map(x => x.letter).sort(), [...answer].sort(), where);
        assert.equal(matchesPracticeSpelling(formatTileAnswer(head, answer), head), true, where);
        assert.equal(matchesPracticeSpelling('', head), false, where);
        assert.ok(letterBank(head, where, answer).every(x => x.used), where);
      }
    }
  }
  assert.deepEqual([books.length, units, entries], [24, 157, 4796]);
});

test('spelling drills restore punctuation, accept regional spellings and reject extra letters', () => {
  assert.equal(formatTileAnswer('T-shirt', 'tshirt'), 'T-shirt');
  assert.equal(formatTileAnswer('T-shirt', 'st'), 'S-t');
  assert.equal(formatTileAnswer('WHO','who'),'WHO');
  assert.equal(formatTileAnswer('café','cafe'),'café');
  assert.equal(formatTileAnswer('café','cafa'),'cafa');
  assert.equal(formatTileAnswer("I’m fine.", 'imfine'), "I’m fine.");
  assert.ok(matchesPracticeSpelling("I'm fine", 'I’m fine.'));
  assert.ok(matchesPracticeSpelling('color', 'colour'));
  assert.ok(!matchesPracticeSpelling('colourr', 'colour'));
  assert.equal(formatTileAnswer("what's up", 'what'), 'what');
  assert.equal(formatTileAnswer("what's up", 'whats'), "what's");
});

test('the same meaning cannot be marked wrong solely because another unit uses a synonym or a placeholder',()=>{
  const books=JSON.parse(text('backend-English/src/data/pep-v1.json'));
  for(const [book,ix,left,right] of [
    ['pep-g7b-v1',1,'look after','take care of'],
    ['pep-g9-all-v1',11,'disappoint','let down'],
    ['pep-g9-all-v1',1,'attention','pay attention to'],
  ]){
    const options=books.find(b=>b.id===book).units[ix-1].words.map(([spelling,meaning])=>({spelling,meaning}));
    const pair=[left,right].map(spelling=>options.find(w=>w.spelling===spelling));
    assert.ok(pair.every(Boolean));
    assert.equal(treasureRound(pair).length,1,left);
    for(const field of ['meaning','spelling'])for(const index of [0,1]){
      const choices=practiceChoices('clarity',pair,index,field,false,'',options,7);
      assert.equal(new Set(choices).size,4);
      assert.ok(!choices.includes(pair[1-index][field]));
      assert.ok(choices.includes(pair[index][field]));
    }
  }
  const deck=(s,t)=>treasureRound([{spelling:s,meaning:'甲'},{spelling:t,meaning:'乙'}]);
  for(const [first,second] of [['color','colour'],["it's",'it’s'],['T-shirt','T‑shirt'],['theatre','theater'],
    ['cafe','café'],['U.S.A.','USA'],['take care','take  care']])
    assert.equal(deck(first,second).length,1);
  for(const [first,second] of [['he','she'],['turn on','turn off'],['big','small']])
    assert.equal(deck(first,second).length,2);
});
test('matching cards use unambiguous distractors and can rotate synonymous words', () => {
  const card = (spelling, meaning) => ({ spelling, meaning });
  const hi = card('hi', '嗨（打招呼）'), hello = card('hello', '你好（问候）'), bye = card('bye', '再见');
  assert.deepEqual(treasureRound([hi,hello,bye]), [hi,bye]);
  assert.deepEqual(treasureRound([hello,bye,hi]), [hello,bye]);
  assert.deepEqual(treasureRound([card('hear','听见'),card('here','这里'),bye]).length, 2);
  assert.deepEqual(treasureRound([card('broad','吃；喝'),card('eat','吃'),card('drink','喝')]).length, 2);
  assert.deepEqual(treasureRound([card('orange','橘子'),card('orange','橙色')]).length, 1);
  assert.deepEqual(treasureRound([]), []);
  assert.equal(treasureRound(Array.from({length:20}, (_, i)=>card('w'+i, String(i)))).length, 4);
});

test('a greeting cannot be opposed to its annotated synonym and distractors retain the grade context', () => {
  const words = [{ spelling:'hello', meaning:'你好（问候）' }, { spelling:'hi', meaning:'嗨（打招呼）' }];
  const unit = ['compare', 'learn', 'speak'].map((spelling,i)=>({ spelling, meaning:['比较','学习','说话'][i] }));
  for (const field of ['spelling','meaning']) {
    const options = practiceChoices('memory', words, 0, field, true, '', unit, 7);
    assert.equal(options.length, 4);
    assert.ok(!options.includes(words[1][field]));
    assert.deepEqual(options, practiceChoices('memory', structuredClone(words), 0, field, true, '', unit, 7));
    for (const word of unit) assert.ok(options.includes(word[field]));
  }
  for (const [typed,word,correct] of [
    ['too...to...','too … to …',true], ['from…to…', 'from … to …', true],
    ['wa.ter','water',false], ['w.a.t.e.r','water',false], ['wa...ter','water',false],
    ['water.', 'water', true], ['U.S.A.','USA',true], ['U. K.', 'UK', true],
    ['J. K. Rowling','J.K. Rowling',true], ['IM Pei','I. M. Pei',true],
  ]) assert.equal(matchesPracticeSpelling(typed, word), correct, typed);
  assert.match(spellingFeedback('wa.ter','water'), /不用加点/);
  assert.equal(matchesPracticeSpelling('us/uk','US/UK','',false,true),false);
  assert.equal(matchesPracticeSpelling('UK','US/UK','',false,true),true);
  assert.equal(matchesPracticeSpelling('everyday', 'every day'), false);
  assert.equal(matchesPracticeSpelling('Every   day', 'every day'), true);
  assert.equal(matchesPracticeSpelling('a long', 'along'), false);
  // Keep independent mobile/browser and Nest builds aligned on the same judge.
  assert.equal(matchesPracticeSpelling('try my best', "try one's best", '', true), true);
  assert.equal(matchesPracticeSpelling('try my best', "try one's best"), false);
  assert.equal(matchesPracticeSpelling('try me best', "try one's best", '', true), false);
  assert.equal(choiceContrast('再见', 'meaning', [{ spelling:'bye', meaning:'再见' }]), 'bye');
  assert.equal(choiceContrast('鸟', 'meaning', []), 'bird');
  assert.equal(choiceContrast('苹果', 'meaning', [{spelling:'fruit',meaning:'苹果'}, {spelling:'apple',meaning:'苹果'}]), undefined);
  const judge = file => text(file).split('const variant:')[1].split(/\nfunction spellingTemplate|\nexport function judgeZhToEn/)[0].trim().replace(/\s+/g,' ');
  assert.equal(judge('packages/learning-core/learning-drills.ts'),judge('backend-English/src/study/answer-judge.ts'));
});

test('feedback points to one explainable difference in a word or a whole phrase', () => {
  const tip = (actual, target) => spellingFeedback(actual, target, true);
  assert.match(tip('starter uint', 'starter unit'), /第 2 个词「unit」里，「in」顺序反了，换成「ni」/);
  assert.match(tip('woter','water'), /第 2 个字母写成了「o」，换成「a」/);
  assert.match(tip('good mornng', 'good morning'), /第 2 个词「morning」里，第 5 个字母漏了「i」/);
  assert.match(tip('thank thank you', 'thank you'), /第 2 个词「thank」多写了/);
  assert.match(tip('get the bus', 'get on the bus'), /第 2 个词漏了「on」/);
  assert.match(tip('put it on', 'put on it'), /第 2、3 个词顺序反了/);
  assert.match(tip('everyday', 'every day'), /分词/);
  assert.match(tip('a long', 'along'), /连起来/);
  assert.match(tip('lets go', "let's go"), /撇号/);
  assert.match(tip('newyork', 'New York'), /New York/);
  assert.match(tip('too', 'too … to …'), /漏了「to」/);
  assert.equal(tip('hello  world', 'Hello world'), '');
  assert.equal(tip('lEye','read'), '');
  assert.equal(tip('strter uint','starter unit'), '');
  assert.equal(tip('—','book'), '');
  assert.equal(tip('colour', 'color / colour'), '');
});

test('rechecks change the cue, preserve a real opportunity to repair typos, and do not touch the first answer', () => {
  for (const [grade,exercise,picked,want] of [[2,'listen','鱼','spell'],[6,'read','鸡蛋','write'],
      [8,'write','waetr','write'],[7,'write','—','spell'],[8,'spell','cat','write']]) {
    const state={grade, cursor:0, words:[{ exercise }], picked, steps:[{word:0,retry:false}], answers:[{answer:picked}]};
    scheduleRecheck(state,false,false);
    assert.equal(state.steps[1].exercise,want);
    assert.deepEqual(state.answers,[{answer:picked}]);
  }
});


test('listening never pits two spellings of the same recorded sound against each other', () => {
  const books = JSON.parse(text('backend-English/src/data/pep-v1.json'));
  let trials = 0;
  for (const { units, grade } of books) for (const unit of units) {
    const words = unit.words.map(([spelling, meaning, phonetic]) => ({spelling, meaning, phonetic, unitId:'u'}));
    for (const target of words) {
      const rivals = words.filter(w => w.phonetic && w.phonetic === target.phonetic && w.spelling !== target.spelling);
      if (!rivals.length) continue;
      for (let i = 0; i < 16; i++) {
        const set = practiceChoices('repeat'+i, [target], 0, 'meaning', false, '', words, grade);
        assert.equal(set.length, 4);
        for (const other of rivals) {
          if (target.meaning !== other.meaning) assert.ok(!set.includes(other.meaning), target.spelling+' / '+other.spelling);
        }
        trials++;
      }
    }
  }
  assert.ok(trials >= 160);
  assert.equal(dictationCue({spelling:'affect', meaning:'影响'}), '影响（动词）');
  assert.equal(dictationCue({spelling:'effect', meaning:'影响；效果'}), '影响、效果（名词）');
  assert.equal(dictationCue({spelling:'effect', meaning:'effect 的意思'}), '');
  assert.equal(dictationCue({spelling:'affect', meaning:'装作'}), '装作');
  assert.match(spellingFeedback('effect', 'affect'), /effect.*名词.*affect.*动词/);
  assert.match(spellingFeedback('sea', 'see', true), /大海.*看见/);
  assert.ok(needsSoundCue({ spelling:'hear', meaning:'听到' }));
  assert.ok(!needsSoundCue({ spelling:'apple', meaning:'苹果' }));
  assert.ok(!needsSoundCue({ spelling:'hear', meaning:'hear（听）' }));
  assert.match(soundContrast('here', 'hear'), /听起来很像/);
  assert.equal(soundContrast('here', 'her'), '');
  assert.equal(matchesPracticeSpelling('licence','license'), true);
  assert.equal(matchesPracticeSpelling('kilogramme','kilogram'), true);
});

test('every school sense has a bilingual scene and complete content-addressed word and sentence clips', () => {
  const { senses, clips } = checkLearningAssets();
  assert.equal(senses, 3934);
  assert.ok(clips >= 7400);
  // Use actual audio keys as well as IPA. Dr and doctor, for example, have
  // different dictionary transcriptions but the exact same recording.
  const seen = new Map();
  for (const [spelling, meaning, , , clip] of JSON.parse(text('backend-English/src/data/pep-scenes-v1.json'))) {
    const item = { spelling, meaning, unitId: 'test' };
    const others = seen.get(clip) ?? [];
    for (const other of others) {
      if (other.meaning === meaning) continue;
      assert.ok(!practiceChoices('actual-sound', [item, other], 0, 'meaning', false)
        .includes(other.meaning), spelling + ' / ' + other.spelling);
    }
    seen.set(clip, others.concat(item));
  }
  assert.equal(matchesPracticeSpelling('practise', 'practice', '练习（名词）'), false);
  assert.equal(matchesPracticeSpelling('practice', 'practise', '练习（动词）'), true);
});

test('all ambiguous school meanings have distinct Chinese-only usage prompts', () => {
  const scope = new Map(), found = new Set();
  for (const [spelling, meaning] of JSON.parse(text('backend-English/src/data/pep-scenes-v1.json'))) {
    const words = scope.get(meaning) ?? new Set();
    scope.set(meaning, words.add(spelling));
  }
  const rows = JSON.parse(text('backend-English/src/data/pep-usage-v1.json'));
  for (const [word, meaning, clue] of rows) {
    assert.ok(scope.get(meaning)?.has(word));
    assert.ok(clue.length > 2 && clue.length <= 36 && !/[a-zA-Z0-9<>]/.test(clue), word);
    assert.ok(!found.has(meaning + '/' + clue));
    found.add(meaning + '/' + clue);
  }
  const ambiguous = [...scope].filter(([, words]) => words.size > 1);
  assert.equal(ambiguous.length, 159);
  // Preserve all original exact-meaning groups. The remaining notes cover
  // overlapping (not textually identical) glosses in and across lessons.
  assert.equal(rows.filter(([, meaning]) => scope.get(meaning)?.size > 1).length, 333);
  assert.equal(rows.length, 400);
  for (const [meaning, words] of ambiguous) {
    assert.deepEqual(new Set(rows.filter(row => row[1] === meaning).map(row => row[0])), words);
  }
});

test('early readers get a full set of distinct picture choices or plain text', () => {
  assert.equal(completePictures(['一','二','九','十']),true);
  assert.equal(completePictures(['书','铅笔','学校','尺子']),true);
  assert.equal(completePictures(['书','铅笔','学校','首先']),false);
  assert.equal(completePictures(['你好（问候）','再见','狗','苹果']),false);
  assert.equal(pictureFor('constructor'),undefined);
  assert.notEqual(pictureFor('橙子'),pictureFor('橙色'));
  const terms = JSON.parse(text('backend-English/src/data/pep-v1.json')).filter(book => book.grade <= 2)
    .flatMap(book => book.units.flatMap(unit => unit.words));
  assert.ok(terms.filter(([, gloss]) => pictureFor(gloss)).length >= 110);
});

test('a recheck never moves the goal or counts as a fresh question after a reload', () => {
  const state={ words: Array(5).fill({}), steps:[0,1,2,0,3,4].map((word,i)=>({word,retry:i===3})), cursor:0, picked:'' };
  const progress = (cursor,picked='') => practiceProgress(structuredClone({...state,cursor,picked}));
  assert.equal(progress(0,'错').label,'第 1 / 5 题');
  assert.equal(progress(0,'错').percent,20);
  assert.equal(progress(3).label,'已答 3 / 5 题');
  assert.equal(progress(3,'正确').percent,60);
  assert.equal(progress(4).label,'第 4 / 5 题');
  assert.equal(progress(5,'对').percent,100);
});

test('lesson caching validates complete clips, omits identity, respects data saver and bounds storage', async () => {
  const original = globalThis.window;
  const root = 'https://school.example/api/';
  const objects = new Map(Array.from({length:100}, (_,i) => [root + i, undefined]));
  const key = data => 'pronunciation/' + createHash('sha256').update(data).digest('hex').slice(0,24) + '.mp3';
  const one = Buffer.alloc(2400, 7), two = Buffer.alloc(2400, 8), three = Buffer.alloc(2400, 9);
  const files = [{audioUrl:key(one), exampleAudioUrl:key(three)}, {audioUrl:key(two)}, {audioUrl:key(one)},
    {audioUrl:'https://third.example/' + key(one)}, {audioUrl:key(two)+'?child=1'}, {audioUrl:'../audio.mp3'}];
  const requested = [], writes = [];
  let completed;
  const done = () => new Promise(resolve => {completed=resolve;});
  try {
    globalThis.window = {
      location: { href: root }, navigator: {onLine:true, connection:{}}, AbortController,
      caches: {open:async name => ({
        async match(url){return objects.get(url)?.clone()},
        async keys(){return [...objects.keys()].map(url=>({url}))},
        async delete(key){objects.delete(key.url ?? key)},
        async put(url, body){writes.push([name, url]);objects.set(url,body)}
      })},
      setTimeout:()=>1, clearTimeout:()=>completed(), crypto:webcrypto,
      async fetch(url,init) {
        requested.push([url,init]);
        // One correct, one substituted and one range response.
        return new Response(url===root+key(three) ? three : one, {
          status:url===root+key(three) ? 206 : 200,
          headers:{'content-type':'audio/mpeg','content-length':'2400'},
        });
      },
    };
    const cached = done();
    const stop = prepareBrowserAudio(files,root);
    await cached;
    assert.equal(requested.length,3);
    for (const [url,init] of requested) {
      assert.equal(new URL(url).origin,'https://school.example');
      assert.equal(init.credentials,'omit');
      assert.equal(init.referrerPolicy,'no-referrer');
      assert.equal(init.redirect,'error');
      assert.equal(init.headers,undefined);
    }
    assert.deepEqual(writes,[['wq-public-voice-v1', root + key(one)]]);
    assert.equal(objects.size,100);
    const again = done();
    prepareBrowserAudio([files[0]],root);
    await again;
    assert.equal(requested.filter(([url]) => url===root+key(one)).length,1);
    stop();
    const cancelled = done();
    prepareBrowserAudio(files,root)();
    await cancelled;
    assert.equal(requested.length,4);
    window.navigator.connection.saveData=true;
    assert.equal(prepareBrowserAudio(files,root),undefined);
    window.navigator.connection={effectiveType:'slow-2g'};
    assert.equal(prepareBrowserAudio(files,root),undefined);
  } finally {
    if (original===undefined) delete globalThis.window;
    else globalThis.window=original;
  }
});

test('local MP3 player serves indexed recordings and ranges only; both course packages match the audio index',async t=>{
  const server=createOfflineAudio();
  await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  t.after(()=>{server.closeAllConnections();server.close();});
  const base='http://127.0.0.1:'+server.address().port;
  const index=JSON.parse(text('packages/offline-audio/clips.json'));
  const lessons=JSON.parse(text('frontend-English/public/course-packs/manifest.json')).lessons;
  const expected=new Set(lessons.flatMap(l=>l.words.flatMap(w=>[w.audio,w.exampleAudio])).filter(Boolean));
  assert.deepEqual(new Set(Object.keys(index)),expected);
  for(const [key,id] of Object.entries(index)){
    const get=await fetch(base+'/voice/'+id+'.mp3');
    assert.equal(get.status,200);
    const data=Buffer.from(await get.arrayBuffer());
    for(const app of ['frontend-English/public','uniapp-English/src/static']){
      assert.deepEqual(data,readFileSync(new URL('../'+app+'/course-packs/'+key,import.meta.url)));
    }
  }
  const file=base+'/voice/'+index['garden-v1/plant.mp3']+'.mp3';
  const original=Buffer.from(await (await fetch(file)).arrayBuffer());
  for(const [range,start,end] of [['0-1',0,2],['-3',original.length-3,original.length],['27-',27,original.length]]){
    const response=await fetch(file,{headers:{Range:'bytes='+range}});
    assert.equal(response.status,206);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),original.subarray(start,end));
  }
  assert.equal((await fetch(file,{headers:{Range:'bytes=9000000-'}})).status,416);
  assert.equal((await fetch(file,{method:'POST'})).status,405);
  assert.equal((await fetch(file+'?child=abc')).status,404);
  assert.equal((await fetch(file,{headers:{Origin:'https://example.org'}})).status,403);
  assert.equal((await fetch(base+'/voice/index.json')).status,404);
});

test('a resolved cache write that cannot be read is not counted as an offline recording', async()=>{
  const original = globalThis.window;
  const bytes = Buffer.alloc(4201, 24);
  const id = createHash('sha256').update(bytes).digest('hex').slice(0,24);
  const source = 'https://school.example/api/';
  const valid = () => new Response(bytes,{headers:{'content-type':'audio/mpeg','content-length':String(bytes.length)}});
  let complete;
  try {
    globalThis.window = {
      location:{href:source},navigator:{onLine:true,connection:{}},AbortController,
      crypto:webcrypto, setTimeout, clearTimeout: handle => { clearTimeout(handle); complete(); },
      caches:{open:async()=>({match:async()=>undefined,keys:async()=>[],put:async()=>{}})},
      fetch:async()=>valid(),
    };
    const states=[];
    await new Promise(resolve=>{
      complete=resolve;
      prepareBrowserAudio([{audioUrl:'pronunciation/'+id+'.mp3'}],source,state=>states.push(state));
    });
    assert.deepEqual(states.map(({state,saved})=>[state,saved]),[['loading',0],['partial',0]]);
  } finally {
    if(original===undefined) delete globalThis.window;
    else globalThis.window=original;
  }
});

test('an online cache hit avoids the network and a blocked or late lookup cannot interrupt the new recording', async()=>{
  const globals={window:globalThis.window,Audio:globalThis.Audio};
  const bytes=Buffer.alloc(3101,9);
  const id=createHash('sha256').update(bytes).digest('hex').slice(0,24);
  const audioUrl='https://school.example/api/pronunciation/'+id+'.mp3';
  const clip=()=>new Response(bytes,{headers:{'Content-Type':'audio/mpeg','Content-Length':String(bytes.length)}});
  const attempts=[];
  try{
    globalThis.window={setTimeout,clearTimeout,crypto:webcrypto,navigator:{onLine:true},
      location:new URL('https://school.example/'),caches:{match:async()=>clip()}};
    globalThis.Audio=class{
      constructor(src){ attempts.push(src); }
      pause(){}
      play(){return Promise.resolve();}
    };
    const play=()=>new Promise(resolve=>playBrowserAudio({spelling:'seed',audioUrl},()=>resolve(false),()=>resolve(true)));
    assert.equal(await play(),true);
    assert.equal(attempts.length,1);
    assert.match(attempts[0],/^blob:/);
    let late;
    window.caches.match=()=>new Promise(resolve=>{late=resolve});
    assert.equal(await play(),true);
    assert.equal(attempts[1],audioUrl);
    late(clip());
    await new Promise(resolve=>setTimeout(resolve,25));
    assert.equal(attempts.length,2);
    Object.defineProperty(window,'caches',{get(){throw new Error('storage unavailable')}});
    assert.equal(await play(),true);
    assert.equal(attempts[2],audioUrl);
    assert.equal(attempts.length,3);
  }finally{
    stopBrowserAudio();
    for(const [k,v] of Object.entries(globals))if(v===undefined)delete globalThis[k];else globalThis[k]=v;
  }
});

test('only an unsupported verified Blob with a successful alternative changes the next playback order', async()=>{
  const original={window:globalThis.window,Audio:globalThis.Audio};
  const bytes=Buffer.alloc(3092,5);
  const id=createHash('sha256').update(bytes).digest('hex').slice(0,24);
  const audioUrl='http://127.0.0.1:3023/api/pronunciation/'+id+'.mp3';
  const attempts=[];
  let blobError=1, localWorks=true;
  try {
    globalThis.window={setTimeout,clearTimeout,crypto:webcrypto,navigator:{onLine:false},
      location:new URL('http://127.0.0.1:3024/'),document:{querySelector:()=>({content:'3025'})},
      caches:{match:async()=>new Response(bytes,{headers:{'Content-Type':'audio/mpeg','Content-Length':String(bytes.length)}})}};
    globalThis.Audio=class {
      constructor(src){this.blob=src.startsWith('blob:');attempts.push(this.blob?'blob':'local')}
      pause(){}
      play(){
        if(this.blob ? !blobError : localWorks) return Promise.resolve();
        this.error={ code:this.blob ? blobError : 2 };
        return Promise.reject(new Error('unavailable'));
      }
    };
    const play=()=>new Promise(resolve=>playBrowserAudio({spelling:'seed',audioUrl},()=>resolve(false),()=>resolve(true)));
    assert.equal(await play(),true); // an aborted start does not disable Blob
    blobError=4; localWorks=false;
    assert.equal(await play(),false); // neither player started
    localWorks=true;
    assert.equal(await play(),true); // the alternate is now confirmed
    assert.equal(await play(),true);
    assert.deepEqual(attempts.splice(0),['blob','local','blob','local','blob','local','local']);
    localWorks=false; blobError=0;
    assert.equal(await play(),true); // the original player can recover
    assert.equal(await play(),true);
    assert.deepEqual(attempts,['local','blob','blob']);
  } finally {
    stopBrowserAudio();
    for(const [k,v] of Object.entries(original))if(v===undefined)delete globalThis[k];else globalThis[k]=v;
  }
});

test('offline fallback does not read a rejected Blob twice or call a local helper from a remote page', async()=>{
  const original={window:globalThis.window,Audio:globalThis.Audio};
  const bytes=Buffer.alloc(3021,4);
  const id=createHash('sha256').update(bytes).digest('hex').slice(0,24);
  const audioUrl='http://127.0.0.1:3023/api/pronunciation/'+id+'.mp3';
  const attempts=[];
  try{
    globalThis.window={
      setTimeout,clearTimeout,crypto:webcrypto,navigator:{onLine:false},
      location:new URL('http://127.0.0.1:3024/'),document:{querySelector:()=>({content:'3025'})},
      caches:{match:async()=>new Response(bytes,{headers:{'Content-Type':'audio/mpeg','Content-Length':String(bytes.length)}})},
    };
    globalThis.Audio=class {
      constructor(src){this.src=src;attempts.push(src)}
      pause(){}
      play(){return this.src.startsWith('blob:')?Promise.reject(new Error('Unsupported media')):Promise.resolve()}
    };
    async function play(){
      return new Promise(resolve=>playBrowserAudio({spelling:'seed',audioUrl},()=>resolve(false),()=>resolve(true)));
    }
    assert.equal(await play(),true);
    assert.equal(attempts.length,2);
    assert.equal(attempts[1],'http://127.0.0.1:3025/voice/'+id+'.mp3');
    window.location=new URL('https://school.example/');
    assert.equal(await play(),false);
    assert.equal(attempts.length,3);
    assert.match(attempts.at(-1),/^blob:/);
    playBrowserAudio({spelling:'seed',audioUrl},()=>assert.fail('late fallback'),()=>assert.fail('late ready'))();
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(attempts.length,3);
  }finally{
    stopBrowserAudio();
    for(const [k,v] of Object.entries(original))if(v===undefined)delete globalThis[k];else globalThis[k]=v;
  }
});

test('a beginner can finish a new recognition card without choice crediting a review streak',()=>{
 const practice=queueKind=>({words:[{exercise:'listen',queueKind}],steps:[{word:0,retry:true,exercise:'spell',round:1}],cursor:0,grade:1,picked:'tree'});
 const fresh=practice('new');scheduleRecheck(fresh,true,false);assert.equal(fresh.steps.length,1);
 const review=practice('review');scheduleRecheck(review,true,false);assert.equal(review.steps.length,2);
 assert.equal(review.steps[1].streak,0);assert.equal(review.steps[1].exercise,'write')
})
