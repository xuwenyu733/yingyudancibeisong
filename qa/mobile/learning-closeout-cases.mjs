import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const date = offset => new Date(Date.now() + (8 + 24 * offset) * 3600_000).toISOString().slice(0,10);
const dateLabel = value => {
  const [,month,day] = value.split('-');
  return Number(month) + ' 月 ' + Number(day) + ' 日';
};
const privateMeaning = '隐私夹具第一组词义';
const firstWrong = '本组特定错误答案';
const legacy = '历史不归属档案的答案';
const accountB = 'fixture-family-closeout-b';
const tokenB = Buffer.from(JSON.stringify({sub:accountB})).toString('base64url') + '.fixture';
const wrongId = 'fixture-private-word';
const hintId = 'fixture-hint-word';

function practiceFixture({child,unit}) {
  return {
    childId:child.id, sessionId:randomUUID(), title:'本组首答与改正', grade:3,
    words:[
      {id:wrongId,spelling:'moon',meaning:privateMeaning,exercise:'read',unitId:unit.id},
      {id:hintId,spelling:'pond',meaning:firstWrong,exercise:'spell',showSpellingHint:true,unitId:unit.id},
    ],
  };
}

function settlement() {
  return {
    mode:'normal',correct:1,total:2,accuracy:50,dailyLimit:8,studiedToday:2,
    earnedPoints:2,balance:38,member:false,retryWords:1,learned:1,reviewed:0,
    day:date(0),nextReview:{day:date(1),count:2},
  };
}

async function answerWithRechecks(page) {
  await page.locator('.choice').filter({hasText:firstWrong}).tap();
  await page.getByText('下一题',{exact:true}).tap();
  await page.getByText('看首字母提示',{exact:true}).tap();
  await page.locator('.choice').filter({hasText:/pond$/}).tap();
  await page.getByText('借助提示答对了',{exact:true}).waitFor();
  await page.getByText('下一题',{exact:true}).tap();
  await page.locator('#study-spelling input').fill('moon');
  await page.getByText('提交',{exact:true}).tap();
  await page.getByText('这次自己答对了',{exact:true}).waitFor();
  // Asking for a hint also schedules another try. Only the two original
  // answers belong in the server submission, including after reloading.
  await page.getByText('下一题',{exact:true}).tap();
  await page.locator('#study-spelling input').fill('pond');
  await page.getByText('提交',{exact:true}).tap();
  await page.getByText('这次自己答对了',{exact:true}).waitFor();
}

export async function registerLearningCloseout(check, dependencies) {
  const {child,older,normalToday} = dependencies;
  const packet = practiceFixture(dependencies);
  const receipt = settlement();
  const payloads = [];
  let settled = false;
  let followingDay = false;
  let retestRequest;
  await check('scoped-closeout-first-score-correction-reload-then-due-review', async (page,go) => {
    await go('home/index');
    const startedAt = Date.now();
    await page.getByText('先复习 1 个词',{exact:true}).tap();
    await answerWithRechecks(page);
    await page.getByText('完成练习',{exact:true}).tap();
    await page.getByText('答对 1 / 2',{exact:true}).waitFor();
    await page.getByText('借提示答对 1 词',{exact:true}).waitFor();
    await page.getByText('再试时自己改对 1 词 · moon',{exact:true}).waitFor();
    await page.getByText(dateLabel(receipt.nextReview.day) + '有 2 个词到期。',{exact:true}).waitFor();
    const seconds = payloads[0]?.activeSeconds;
    assert.ok(Number.isSafeInteger(seconds) && seconds >= 0 && seconds <= Math.ceil((Date.now() - startedAt) / 1000));
    const finishedAt=payloads[0]?.finishedAt;
    assert.ok(Number.isSafeInteger(finishedAt)&&finishedAt>=startedAt&&finishedAt<=Date.now());
    assert.deepEqual(payloads,[{sessionId:packet.sessionId,activeSeconds:seconds,finishedAt,answers:[
      {wordId:wrongId,answer:firstWrong},{wordId:hintId,answer:'pond',assisted:true},
    ]}]);
    const params = new URLSearchParams(new URL(page.url()).hash.split('?').at(-1));
    assert.deepEqual([...params],[['receipt',packet.sessionId]]);
    await page.reload();
    await page.getByText('再试时自己改对 1 词 · moon',{exact:true}).waitFor();
    followingDay = true;
    await page.getByText('完成，回到首页',{exact:true}).tap();
    await page.getByText('先复习 2 个词',{exact:true}).waitFor();
    await page.getByText('上次自己改对了 1 个词 · moon',{exact:true}).waitFor();
    await page.getByText('回看上次练习',{exact:true}).tap();
    await page.getByText('重测这些错词',{exact:true}).tap();
    await page.waitForURL(/retestReceipt=/);
    await page.getByText('看单词，选中文',{exact:true}).waitFor();
    assert.equal(retestRequest.mode,'review');
    assert.deepEqual(retestRequest.wordIds,[wrongId]);
    assert.equal(payloads.length,1);
  }, {intercept:(key,_current,request) => {
    if (key === '/study/today') {
      if (followingDay) return {json:{...normalToday,day:date(1),reviewDue:2}};
      return {json:{...normalToday,day:date(0),nextReview:settled ? receipt.nextReview : undefined}};
    }
    if (key === '/study/practice') {
      if (settled) {
        retestRequest = request.postDataJSON();
        return {json:{...packet,sessionId:randomUUID(),words:[packet.words[0]]}};
      }
      return {json:packet};
    }
    if (key === '/study/sessions') {
      payloads.push(request.postDataJSON());
      settled = true;
      return {status:201,json:receipt};
    }
  }});

  const sharedPacket = practiceFixture(dependencies);
  let sharedSubmissions = 0;
  await check('two-browser-tabs-open-the-original-settled-practice', async (page,go) => {
    await go('study/play');
    await page.getByText('第 1 / 2 题',{exact:true}).waitFor();
    const second = await page.context().newPage();
    await second.goto(page.url());
    await second.getByText('第 1 / 2 题',{exact:true}).waitFor();
    await answerWithRechecks(page);
    await page.getByText('完成练习',{exact:true}).tap();
    await second.getByText('这组练习已提交，以下是先前保存的结果。',{exact:true}).waitFor();
    await second.getByText('答对 1 / 2',{exact:true}).waitFor();
    assert(new URL(second.url()).hash.includes('receipt=' + sharedPacket.sessionId));
    await second.reload();
    await second.getByText('答对 1 / 2',{exact:true}).waitFor();
    assert.equal(sharedSubmissions,1);
    assert(await second.evaluate(id => !Object.keys(localStorage).some(key =>
      key.startsWith('wq-practice-v1:') && JSON.parse(localStorage.getItem(key) || 'null')?.sessionId === id,
    ),sharedPacket.sessionId));
  }, {intercept:key => {
    if (key === '/study/practice') return {json:sharedPacket};
    if (key === '/study/sessions') {
      sharedSubmissions++;
      return {status:201,json:receipt};
    }
  }});

  const privacyPacket = practiceFixture(dependencies);
  let attempted = 0;
  await check('prior-family-and-legacy-retest-never-show-private-word-or-call-practice', async (page,go) => {
    await go('home/index');
    await page.getByText('先复习 1 个词',{exact:true}).tap();
    await answerWithRechecks(page);
    await page.getByText('完成练习',{exact:true}).tap();
    await page.waitForURL(/study\/result/);
    await page.locator('.wrong-row').getByText(privateMeaning,{exact:true}).waitFor();
    await page.getByText('完成，回到首页',{exact:true}).tap();
    await page.locator('uni-tabbar').getByRole('button',{name:'家长中心'}).tap();
    await page.getByRole('button',{name:'退出登录'}).tap();    await page.getByText('仅限私人设备 · 保留本机记录退出',{exact:true}).tap();
    await page.locator('#family-username input').fill('fixture-b');
    await page.locator('#family-password input').fill('synthetic-password-only');
    await page.getByRole('button',{name:'进入学习',exact:true}).tap();
    await page.getByText(new RegExp(older.nickname)).first().waitFor();
    assert(await page.getByText('回看上次练习',{exact:true}).isHidden());
    await page.evaluate(value => localStorage.setItem('wq_last_session_wrongs', JSON.stringify([{spelling:value}])),legacy);
    await go('study/result?receipt=' + privacyPacket.sessionId + '&correct=1&total=2');
    await page.getByText('还没有练习结果',{exact:true}).waitFor();
    assert(await page.getByText(privateMeaning,{exact:true}).isHidden());
    assert(await page.getByText(legacy,{exact:true}).isHidden());
    assert.equal(await page.evaluate(() => localStorage.getItem('wq_last_session_wrongs')),null);
    await go('study/play?mode=review&retestReceipt=' + privacyPacket.sessionId);
    await page.getByText('当前档案没有这组错词记录。',{exact:false}).waitFor();
    await go('study/result?correct=1&total=2&earned=1000&balance=911&assessment=1');
    // Exercise a separately opened legacy result URL with a fresh H5 page instance.
    await page.reload();
    await page.getByText('答对 1 / 2',{exact:true}).waitFor();
    await page.getByText('旧版成绩预览',{exact:true}).waitFor();
    assert(!/1000 积分|积分 911|已记到家长周报/.test(await page.locator('body').innerText()));
    assert(await page.getByText('重测这些错词',{exact:true}).isHidden());
    await go('study/play?mode=review&retest=1');
    await page.getByText('当前档案没有这组错词记录。',{exact:false}).waitFor();
    assert.equal(attempted,1);
  }, {intercept:(key,_current,request) => {
    const second = request.headers().authorization === 'Bearer ' + tokenB;
    if (key === '/auth/family/login') return {status:201,json:{token:tokenB,user:{id:accountB}}};
    if (key === '/children' && second) return {json:{currentChildId:older.id,items:[older]}};
    if (key === '/study/today' && second) return {json:{...normalToday,child:older,unit:{...normalToday.unit,title:'新档案练习'}}};
    if (key === '/study/practice') {
      attempted++;
      return {json:privacyPacket};
    }
    if (key === '/study/sessions') return {status:201,json:receipt};
  }});
}
