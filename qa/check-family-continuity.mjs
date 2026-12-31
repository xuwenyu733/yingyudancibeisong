import { sealArchive } from '../packages/learning-core/protected-archive.ts';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

// PC and H5 use isolated browser stores. Only the API may carry this lesson.
export async function checkFamilyContinuity(browser,{pcUrl,mobileUrl,chooseExperienceAnswer,checkpointNetwork}) {
const pc = await browser.newPage({ viewport:{width:1366,height:900} });
const h5 = await browser.newPage({ viewport:{width:390,height:844},hasTouch:true,isMobile:true });
const label=(p,t)=>p.getByText(t,{exact:true}).filter({visible:true}).first();
const click=(p,t)=>label(p,t).click();
const startButton=p=>p.locator('.wq-start:visible').first();
const pairs = [pc,h5];
const errs=[];
for (const p of pairs){
  p.on('pageerror',e=>errs.push(e.message));p.setDefaultTimeout(15000);
}
const user='family'+randomBytes(4).toString('hex');
const password='Pw_'+randomBytes(13).toString('hex');
const state=p=>p.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('wq-practice-v1:')).map(k=>JSON.parse(window.uni?.getStorageSync?.(k) || localStorage.getItem(k)))[0]);
const waitDraft=(p,id,cursor)=>p.waitForFunction(([id,cursor])=>Object.keys(localStorage).filter(k=>k.startsWith('wq-practice-v1:')).some(k=>{const d=JSON.parse(window.uni?.getStorageSync?.(k) || localStorage.getItem(k));return d.sessionId===id&&d.cursor===cursor&&d.sync?.editId===d.writeId}),[id,cursor],{timeout:10000});
const auth=async(p,create=false)=>{
  await p.goto(p===pc?pcUrl:mobileUrl);
  if(create) await click(p,p===pc?'首次使用，创建家庭账号':'创建家庭账号');
  await p.locator('input[placeholder="字母、数字或 . _ -"]:visible,#family-username input:visible,input#family-username:visible').first().fill(user);
  await p.locator('input[type="password"]:visible,#family-password input:visible').first().fill(password);
  if (create) await p.locator('.guardian-consent:visible').first().click();
  await click(p,create?'创建家庭并开始':'进入学习');
  if(create){
    await p.locator('input#child-nickname:visible,#child-nickname input:visible').first().fill('小满');
    await click(p,'创建档案，开始冒险');
  }
  await startButton(p).waitFor();
  await label(p,'同步进度').waitFor();
}
const step=async(p,d,wrong=false)=>{
  const word=d.words[d.steps[d.cursor].word];
  await chooseExperienceAnswer(p,word,{wrong});
  await click(p,d.cursor+1===d.steps.length?'完成练习':'下一题');
};
const verifyPlanChange = async (editor, reader, index, requested, reminderTime) => {
  await click(editor, '家长入口');
  const goal = editor.locator('.goal-count select:visible').first();
  const reviewLimit=editor.locator('.review-count select:visible').first();
  const limit=index?6:40;
  const book = editor.locator('select[aria-label="当前教材"]:visible,select[aria-label="学习教材"]:visible').first();
  await book.locator('option').nth(1).waitFor({ state:'attached' });
  const time = editor.locator('select[aria-label="提醒时间"]:visible').first();
  if (!index) {
    assert.equal(await time.evaluate(t => t.selectedOptions[0].textContent.trim()), '19:30');
  }
  await goal.selectOption({index:14});
  await reviewLimit.selectOption({index:limit});
  const savedBook = editor.waitForResponse(r => r.url().endsWith('/textbook') && r.request().method()==='POST' && r.ok());
  await book.selectOption({index});
  await editor.locator('.guardian-account input:visible,input.guardian-account:visible').first().fill(user);
  await editor.locator('.guardian-password input:visible,input.guardian-password:visible').first().fill(password);
  await editor.locator('.guardian-verify:visible').first().click();
  const saved = await (await savedBook).json();
  const changed = index ? 'pep-g3b-v1' : 'pep-g3a-v1';
  assert.equal(saved.textbookId, changed);
  assert.equal(await reviewLimit.evaluate(node=>node.selectedIndex),limit);
  await editor.waitForFunction(() => document.querySelector('.goal-count select')?.selectedIndex===14 &&
    !document.querySelector('.goal-count select')?.disabled);
  const savedGoal = editor.waitForResponse(r=>r.url().endsWith('/daily-goal') && r.ok() && r.request().method()==='POST');
  await goal.selectOption({index:requested-1});
  await editor.locator('.goal-save:visible').click();
  const plan = await (await savedGoal).json();
  assert.equal(plan.newWordsPerDay, requested);
  assert.equal(plan.reviewLimitPerDay,limit);
  assert.equal(plan.paceWithReviews,true);
  const reminder = editor.waitForResponse(r=>r.url().endsWith('/reminders/enabled') && r.ok() && r.request().method()==='POST');
  await time.selectOption({label:reminderTime});
  const configured = await (await reminder).json();
  assert.equal(configured.enabled,false);
  assert.equal(configured.reminderTime,reminderTime);
  const refreshed = reader.waitForResponse(r=>r.url().endsWith('/study/today') && r.ok() && r.request().method()==='GET');
  await click(reader, '同步进度');
  const today = await (await refreshed).json();
  assert.equal(today.child.textbookId, changed);
  assert.equal(today.child.newWordsPerDay, requested);
  assert.equal(today.reviewLimit,limit);
  assert.equal(today.child.reviewLimitPerDay,limit);
  await label(reader,index?'开始学 1 个词':'开始学 8 个词').waitFor();
  await reader.getByText(index?/三年级下册/:/三年级上册/).filter({visible:true}).first().waitFor();
  await click(editor,editor===pc?'返回孩子的学习页':'‹ 返回孩子的学习页');
  await label(editor,'同步进度').waitFor();
  console.log('PASS',editor===pc?'PC -> H5':'H5 -> PC','guardian approval, retained unsaved goal, reminder time and updated lesson');
};
try {
  await auth(pc,true);
  await auth(h5);
  await verifyPlanChange(pc,h5,1,1,'19:30');
  await verifyPlanChange(h5,pc,0,10,'20:30');
  const wait=pc.waitForResponse(r=>r.url().endsWith('/api/study/practice')&&r.request().method()==='POST');
  await startButton(pc).click();
  const raw=await (await wait).json();
  await pc.locator('.prompt:visible').first().waitFor();
  const first=await state(pc), id=first.sessionId;
  assert.equal(id,raw.sessionId);
  assert.equal(first.words.length,8);
  await step(pc,first);
  await waitDraft(pc,id,1);
  await h5.reload({waitUntil:'domcontentloaded'});
  await startButton(h5).waitFor();
  await waitDraft(h5,id,1);
  console.log('PASS first PC -> H5');
await startButton(h5).click();
await h5.locator('.prompt:visible').first().waitFor();
const second = await state(h5);
assert.equal(second.cursor,1);
await step(h5,second);
await waitDraft(h5,id,2);
console.log('PASS mobile progressed to 3');
await pc.evaluate(()=>window.dispatchEvent(new Event('focus')));
await label(pc,'另一台设备有新进度').waitFor();
await label(pc,'接着上次的进度做，已经答过的题不用重来。').waitFor();
await click(pc,'继续最新进度');
await pc.locator('.prompt:visible').first().waitFor();
await waitDraft(pc,id,2);
console.log('PASS mobile -> PC');
const third=await state(pc);
await step(pc,third);
await waitDraft(pc,id,3);
const old=await state(h5);
assert.equal(old.cursor,2);
await chooseExperienceAnswer(h5,old.words[2],{wrong:true});
await label(h5,'另一台设备有新进度').waitFor();
await click(h5,'继续最新进度');
await waitDraft(h5,id,3);
console.log('PASS conflict, preserved alternate reply and accepted newer lesson');
const st=await state(h5);
// The WebView can emit its single online event before Wi-Fi can actually
// reach the PC. Hold back the first two uploads. No extra taps, focus events
// or edits may be needed to recover the pending checkpoint.
checkpointNetwork.reachable = false;
await h5.context().setOffline(true);
await step(h5,st);
const pending = await state(h5);
assert.equal(pending.cursor,4);
assert.notEqual(pending.sync?.editId,pending.writeId);
await label(h5,'进度已留在本机。连上学习服务器后再同步。').waitFor();
checkpointNetwork.failuresLeft = 2;
checkpointNetwork.reachable = true;
await h5.context().setOffline(false);
await waitDraft(h5,id,4);
assert.equal(checkpointNetwork.failuresLeft,0);
await label(h5,'已同步，可在其他设备继续').waitFor();
console.log('PASS offline answer uploaded after two failed reconnect attempts without another tap');
for(let i=4;i<8;i++){
 const item=await state(h5);
 assert.equal(item.cursor,i);
 if (i===7) checkpointNetwork.blockFinal=true;
 await step(h5,item);
}
await label(h5,'重试保存').waitFor();
const pendingSubmit=await state(h5);
assert.ok(pendingSubmit.waitingForSync);
const submission=r=>r.url().endsWith('/api/study/sessions')&&r.request().method()==='POST';
const queued=h5.waitForResponse(submission);
await h5.goto(mobileUrl);
assert.equal((await queued).status(),503);
const manual=h5.getByRole('button',{name:/^(同步进度|重试同步)$/}).first();
await manual.waitFor();
checkpointNetwork.blockFinal=false;
const uploaded=h5.waitForResponse(r=>submission(r)&&r.ok(),{timeout:6500});
await manual.click();
const result=await (await uploaded).json();
assert.equal(result.total,8);
assert.equal(result.correct,8);
await h5.getByText(/上次练习已完成|答对\s*8\s*\/\s*8/).filter({visible:true}).first().waitFor();
assert.equal(checkpointNetwork.completions,1);
console.log('PASS home sync completed the deferred final answers once without reopening the exercise');
await h5.getByText(/^回看(成绩|上次练习)$/).filter({visible:true}).first().click();
await h5.waitForURL(/result/,{timeout:12000});
assert.ok(h5.url().includes(id));
await h5.getByText(/答对\s*8\s*\/\s*8/).filter({visible:true}).first().waitFor();
await pc.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
await pc.waitForURL(/result/,{timeout:12000});
console.log('PASS receipt at both devices');
const {makeOfflineArchive}=await import('../backend-English/dist/children/offline-archive.js');
const fromDevice={id:'qa-'+randomBytes(8).toString('hex'),nickname:'原设备',grade:1,
  textbookId:'pep-g1a-v1',newWordsPerDay:7,paceWithReviews:true,reviewLimitPerDay:9};
const row={word:first.words[0],createdAt:new Date(Date.now()-86400000),nextReviewAt:new Date(),box:1};
const archive=makeOfflineArchive(fromDevice,[row],[]);
let transferred;
for (const p of [h5,pc]) {
  const children=p.waitForResponse(r=>r.url().endsWith('/api/children')&&r.request().method()==='GET');
  await p.goto(p===pc?pcUrl+'/parent':mobileUrl.replace(/\/?$/,'/')+'#/pages/parent/index');
  const before=await (await children).json();
  assert.equal(before.currentChildId,first.childId);
  assert.equal(before.items.length,p===pc?2:1);
  if (p===pc) assert(before.items.some(child=>child.id===transferred && child.reviewLimitPerDay===9));
  await click(p,'家庭账号恢复与小屋权限');
  assert.equal(await label(p,'绑定当前家庭').count(),0);
  await click(p,'家庭账号恢复与小屋权限');
  const pick=async buffer=>{
    const chooser=p.waitForEvent('filechooser');
    await click(p,'选择离线学习文件');
    await (await chooser).setFiles({name:'WordQuest-study.json',mimeType:'application/json',buffer});
  };
  await pick(Buffer.from('{}'));
  await p.getByText(/请使用旧离线版从家长中心导出的学习文件/).first().waitFor();
  await pick(Buffer.from(JSON.stringify({...archive,reviewLimitPerDay:11})));
  await p.getByText(/文件内容或版本不匹配/).first().waitFor();
  assert.equal(await label(p,'确认迁入新档案').count(),0);
  await pick(Buffer.from(JSON.stringify(archive)));
  await label(p,'原设备 · 1 年级 · 已学 1 词').waitFor();
  await p.getByText(/计入复习上限 9 题/).first().waitFor();
  const fields=p.locator('.device-fields:visible input:visible');
  await fields.nth(0).fill(user);
  await fields.nth(1).fill(password);
  const saved=p.waitForResponse(r=>r.url().endsWith('/api/children/offline-import'));
  await click(p,'确认迁入新档案');
  const response=await saved;
  assert.equal(response.status(),201);
  const result=await response.json();
  assert.equal(result.replayed,p===pc);
  assert.equal(result.count,1);
  if (p===pc)assert.equal(result.childId,transferred);
  transferred=result.childId;
  assert.notEqual(result.childId,first.childId);
  await p.getByText(p===pc?/已导入，没有重复创建/:/已另建档案，迁入/).first().waitFor();
  assert.equal(await fields.count(),0);
}
console.log('PASS offline archive on mobile, idempotent PC retry, original selection retained');
await click(pc,'查看登录设备');
await click(pc,'让这次登录退出');
await pc.locator('.device-fields input').nth(0).fill(user);
await pc.locator('.device-fields input').nth(1).fill(password);
await click(pc,'确认退出这次登录');
await label(pc,'已退出这次登录。该设备下次连接时需要重新登录。').waitFor();
await h5.goto(mobileUrl);
await label(h5,'进入学习').waitFor();
assert.equal(await pc.locator('.device-row').count(),1);
console.log('PASS parent revoked second device, original remained');
for(const phone of [false,true]){
 const fresh=await browser.newPage(phone?{viewport:{width:360,height:780},hasTouch:true,isMobile:true}:{viewport:{width:1280,height:820}});
 try{
   fresh.setDefaultTimeout(12000);
   fresh.on('pageerror',e=>errs.push(e.message));
   const name='start-'+randomBytes(4).toString('hex');
   await fresh.goto(phone?mobileUrl:pcUrl);
   await click(fresh,phone?'创建家庭账号':'首次使用，创建家庭账号');
   await fresh.locator('input[placeholder="字母、数字或 . _ -"]:visible,#family-username input:visible,input#family-username:visible').first().fill(name);
   await fresh.locator('input[type="password"]:visible,#family-password input:visible').first().fill(password);
   await fresh.locator('.guardian-consent:visible').first().click();
   await click(fresh,'创建家庭并开始');
   const chooser=fresh.waitForEvent('filechooser');
   await click(fresh,'从旧离线版导入学习记录');
   const passcode=randomBytes(18).toString('hex');
   const sealed=await sealArchive(archive,passcode);
   await (await chooser).setFiles({name:'WordQuest-study.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(sealed))});
   const secret=fresh.locator('.first-transfer input:visible').first();
   for(const bad of ['wrong-password','retry-wrong-password']) {
     await secret.fill(bad);
     await click(fresh,'在本机解锁');
     await fresh.getByText(/解锁失败/).first().waitFor();
     assert.equal(await secret.inputValue(),'');
     assert.equal(await secret.isEnabled(),true);
     assert.equal(await fresh.getByRole('button',{name:'在本机解锁',exact:true}).isDisabled(),true);
   }
   await secret.fill(passcode);
   await click(fresh,'在本机解锁');
   await label(fresh,'原设备 · 1 年级 · 已学 1 词').waitFor();
   const fields=fresh.locator('.first-transfer input:visible');
   await fields.first().fill(name);
   await fields.last().fill(password);
   const receipt=fresh.waitForResponse(r=>r.url().endsWith('/api/children/offline-import'));
   await click(fresh,'确认导入，开始学习');
   const imported=await (await receipt).json();
   assert.equal(imported.count,1);
   assert.notEqual(imported.childId,transferred);
   await label(fresh,'家长入口').waitFor();
   const changed=fresh.waitForResponse(r=>r.url().endsWith('/api/children')&&r.request().method()==='GET');
   await click(fresh,'家长入口');
   const list=await (await changed).json();
   assert.equal(list.items.length,1);
   assert.equal(list.currentChildId,imported.childId);
   assert.equal(list.items.find(c=>c.id===imported.childId).reviewLimitPerDay,9);
   console.log('PASS first child from offline transfer',phone?'H5':'PC');
 }finally{await fresh.context().close();}
}
assert.deepEqual(errs,[]);
} finally {
  await Promise.all([pc.context().close(),h5.context().close()]);
}
}
