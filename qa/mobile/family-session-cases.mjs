import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const accountA = 'fixture-family';
const accountB = 'fixture-family-b';
const token = (account, suffix) => Buffer.from(JSON.stringify({sub:account})).toString('base64url') + '.' + suffix;
const firstA = token(accountA,'fixture');
const nextA = token(accountA,'fresh-a');
const tokenB = token(accountB,'fresh-b');
const protectedToken = (request) => request.headers().authorization?.replace(/^Bearer /,'');

async function logout(page) {
  await page.locator('uni-tabbar').getByRole('button',{name:'家长中心'}).tap();
  await page.getByRole('button',{name:'退出登录'}).tap();  await page.getByText('仅限私人设备 · 保留本机记录退出',{exact:true}).tap();
  await page.locator('#family-username input').waitFor();
}

async function login(page, username) {
  await page.locator('#family-username input').fill(username);
  await page.locator('#family-password input').fill('fixture-login-password');
  await page.getByRole('button',{name:'进入学习',exact:true}).tap();
  await page.waitForURL(/\/pages\/home\/index|#\/$/);
}

function fixture(key, request, { child, older, normalToday }) {
  const second = protectedToken(request) === tokenB;
  if (key === '/auth/family/login') {
    return {status:201,json:{token:request.postDataJSON().username === 'fixture-b' ? tokenB : nextA,user:{id:'fixture'}}};
  }
  if (key === '/children') {
    const active = second ? older : child;
    return {json:{currentChildId:active.id,items:[active]}};
  }
  if (key === '/study/today') {
    return {json:second ? {...normalToday,child:older,reviewDue:0,unit:{...normalToday.unit,title:'第二个家庭的课程'}} : normalToday};
  }
}

const makeDraft = (profile) => ({
  childId:profile.id, sessionId:randomUUID(), grade:profile.grade, title:'离线练习',
  words:[{id:'fixture-word',exercise:'read',spelling:'leaf',meaning:'叶子'}],
  answers:[{wordId:'fixture-word',answer:'叶子'}],
  steps:[{word:0,retry:false}], cursor:0, picked:'叶子', correct:true, typed:'',
  waitingForSync:true, writtenAt:Date.now(),
});
const storageKey = (account, childId) => 'wq-practice-v1:' + account + ':' + childId + ':normal||today|';

async function waitForReceipt(page, account, draft, draftStorageKey, balance) {
  const receiptStorageKey = `wq-practice-recap-v1:${account}:${draft.childId}`;
  await page.waitForFunction(({ receiptStorageKey, draftStorageKey, sessionId, balance }) => {
    const history = JSON.parse(localStorage.getItem(receiptStorageKey) || '[]');
    return !localStorage.getItem(draftStorageKey) && history.some(entry =>
      entry.sessionId === sessionId && entry.result?.balance === balance);
  }, { receiptStorageKey, draftStorageKey, sessionId: draft.sessionId, balance });
}

export async function registerFamilySessions(check, {child,older,normalToday}) {
  const dependencies = {child,older,normalToday};
  const draftA = makeDraft(child);
  const draftB = makeDraft(older);
  const keyA = storageKey(accountA,child.id);
  const keyB = storageKey(accountB,older.id);
  const release = Promise.withResolvers();
  const attempted = [];
  try {
    await check('independent-family-practice-drains-during-a-b-a-login', async (page,go) => {
      await page.addInitScript(({keyA,keyB,draftA,draftB}) => {
        if (!localStorage.getItem(keyA)) localStorage.setItem(keyA,JSON.stringify(draftA));
        if (!localStorage.getItem(keyB)) localStorage.setItem(keyB,JSON.stringify(draftB));
      }, {keyA,keyB,draftA,draftB});
      const initial = page.waitForRequest(request => request.url().endsWith('/study/sessions') && request.method() === 'POST');
      await go('home/index');
      const original = await initial;
      try {
        await logout(page);
        await login(page,'fixture-b');
        await waitForReceipt(page, accountB, draftB, keyB, 22);
        await logout(page);
        await login(page,'fixture-a');
        await waitForReceipt(page, accountA, draftA, keyA, 33);
        const lost = page.waitForEvent('requestfailed',{predicate:request=>request === original});
        release.resolve();
        await lost;
        assert.deepEqual(attempted,[[firstA,draftA.sessionId],[tokenB,draftB.sessionId],[nextA,draftA.sessionId]]);
        await waitForReceipt(page, accountA, draftA, keyA, 33);
        await waitForReceipt(page, accountB, draftB, keyB, 22);
      } finally {
        release.resolve();
      }
    }, {intercept:async (key,_current,request) => {
      if (key !== '/study/sessions') return fixture(key,request,dependencies);
      const auth = protectedToken(request);
      const sessionId = request.postDataJSON().sessionId;
      attempted.push([auth,sessionId]);
      if (auth === firstA) {
        await release.promise;
        return {abort:'connectionreset'};
      }
      return {status:201,json:{mode:'normal',correct:1,total:1,accuracy:100,earnedPoints:10,balance:auth === tokenB ? 22 : 33}};
    }});
  } finally {
    release.resolve();
  }

  const ready = Promise.withResolvers();
  const legacy = '前一个家庭的私有昵称';
  let bChildren = 0;
  try {
    await check('family-brand-does-not-show-previous-nickname-while-new-profile-loads', async (page,go) => {
      await page.addInitScript(legacy=> {
        localStorage.setItem('wq_nickname',legacy);
        localStorage.setItem('wq_avatar_id','mint');
      },legacy);
      await go('home/index');
      await logout(page);
      await login(page,'fixture-b');
      const badge = page.locator('.brand-card');
      try {
        await badge.waitFor();
        assert(!(await badge.innerText()).includes(legacy));
        assert.equal(await badge.locator('.avatar-custom').count(),0);
      } finally {
        ready.resolve();
      }
      await badge.getByText(new RegExp(older.nickname)).waitFor();
    }, {intercept:async (key,_current,request) => {
      if (protectedToken(request) === tokenB &&
          (key === '/study/today' || (key === '/children' && ++bChildren > 1))) await ready.promise;
      return fixture(key,request,dependencies);
    }});
  } finally {
    ready.resolve();
  }

  const finishReminder = Promise.withResolvers();
  const oldNotice = '前一个家庭的提醒测试结果';
  let released = false;
  let followUps = 0;
  try {
    await check('late-guardian-reminder-does-not-open-in-next-family', async (page,go) => {
      await go('parent/index');
      const called = page.waitForRequest(request => request.url().endsWith('/reminders/preview'));
      await page.getByText('测试提醒',{exact:true}).tap();
      const original = await called;
      try {
        await page.getByRole('button',{name:'退出登录'}).tap();        await page.getByText('仅限私人设备 · 保留本机记录退出',{exact:true}).tap();
        await login(page,'fixture-b');
        await page.getByText('第二个家庭的课程',{exact:true}).first().waitFor();
        const delivered = page.waitForResponse(response=>response.request() === original);
        released = true;
        finishReminder.resolve();
        await delivered;
        await page.evaluate(() => new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
        assert(await page.getByText(oldNotice,{exact:false}).isHidden());
        assert(await page.getByText('登录档案已切换，请在当前账号重新操作。',{exact:false}).isHidden());
        assert.equal(followUps,0);
      } finally {
        finishReminder.resolve();
      }
    }, {intercept:async (key,_current,request) => {
      if (key === '/reminders/preview') {
        await finishReminder.promise;
        return {status:201,json:{status:'mock',reason:oldNotice}};
      }
      if (key === '/reminders/status' && released && protectedToken(request) === tokenB) followUps++;
      return fixture(key,request,dependencies);
    }});
  } finally {
    finishReminder.resolve();
  }
}
