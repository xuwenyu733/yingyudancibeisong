import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const outbox = 'wq-context-outbox-v1:fixture-family';
const rejectionLog = 'wq-context-rejections-v1:fixture-family';
const endpoint = '/study/context-evidence';

const entry = (childId) => ({
  childId, attemptId:randomUUID(), activity:'garden-transfer', version:1,
  startedAt:Date.now() - 5_000, completedAt:Date.now(),
  steps:[
    {stepId:'transfer-water',firstCorrect:true,assisted:false},
    {stepId:'transfer-put',firstCorrect:true,assisted:false},
  ],
});
const seed = (page, items) => page.addInitScript(({ outbox, items }) => {
  if (!localStorage.getItem(outbox)) localStorage.setItem(outbox,JSON.stringify(items));
}, { outbox, items });
const read = (page) => page.evaluate(key => JSON.parse(localStorage.getItem(key) || '[]'),outbox);
const empty = (page) => page.waitForFunction(key => JSON.parse(localStorage.getItem(key) || '[]').length === 0,outbox);
const waitForHandled = (page) => page.waitForFunction(() => document.body.innerText.includes('在花园里'));
const nextFrame = (page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

export async function registerRoomOutbox(check, { child, older }) {
  const invalid = entry(child.id);
  const invalidField = entry(child.id);
  const superseded = entry(child.id);
  const missing = entry('fixture-deleted-child');
  const valid = entry(older.id);
  const mixed = [invalid,invalidField,superseded,missing,valid];
  const attempted = [];
  await check('room-outbox-advances-past-definitive-rejections-and-routes-to-original-child', async (page,go) => {
    await seed(page,mixed);
    await go('home/index');
    await empty(page);
    assert.deepEqual(attempted,mixed.map(item => [item.attemptId,item.childId]));
    const rejections = await page.evaluate(key => JSON.parse(localStorage.getItem(key) || '[]'), rejectionLog);
    assert.deepEqual(rejections,[
      {attemptId:invalid.attemptId,status:400,reason:'invalid-evidence'},
      {attemptId:invalidField.attemptId,status:400,reason:'invalid-evidence'},
      {attemptId:superseded.attemptId,status:409,reason:'superseded'},
      {attemptId:missing.attemptId,status:404,reason:'missing-child'},
    ]);
  }, { intercept:(key,_current,request) => {
    if (key !== endpoint) return undefined;
    const body = request.postDataJSON();
    attempted.push([body.attemptId,request.headers()['x-learning-child']]);
    if (body.attemptId === invalid.attemptId) {
      return {status:400,json:{statusCode:400,message:'小屋任务记录不完整或时间无效',error:'Bad Request'}};
    }
    if (body.attemptId === invalidField.attemptId) {
      return {status:400,json:{statusCode:400,message:['steps.0.stepId must match the expected pattern'],error:'Bad Request'}};
    }
    if (body.attemptId === superseded.attemptId) {
      return {status:409,json:{statusCode:409,message:'此小屋任务已经保存了另一份记录',error:'Conflict'}};
    }
    if (body.attemptId === missing.attemptId || request.headers()['x-learning-child'] !== body.childId) {
      return {status:404,json:{statusCode:404,message:'找不到这个孩子档案',error:'Not Found'}};
    }
    return {status:201,json:{ok:true}};
  }});

  const first = entry(child.id);
  const later = entry(child.id);
  const release = Promise.withResolvers();
  const inFlight = [];
  try {
    await check('room-outbox-drains-entry-appended-during-active-post', async (page,go) => {
      await seed(page,[first]);
      const sent = page.waitForRequest(request => request.url().endsWith(endpoint) && request.method() === 'POST');
      try {
        await go('home/index');
        await sent;
        await page.evaluate(({key,event}) => {
          const pending = JSON.parse(localStorage.getItem(key) || '[]');
          localStorage.setItem(key,JSON.stringify([...pending,event]));
        }, {key:outbox,event:later});
      } finally {
        release.resolve();
      }
      await empty(page);
      assert.deepEqual(inFlight,[first.attemptId,later.attemptId]);
    }, { intercept:async (key,_current,request) => {
      if (key !== endpoint) return undefined;
      const eventId = request.postDataJSON().attemptId;
      inFlight.push(eventId);
      if (eventId === first.attemptId) await release.promise;
      return {status:201,json:{ok:true}};
    }});
  } finally {
    release.resolve();
  }

  for (const [name,reply] of [
    ['unknown-gateway-path',{status:404,json:{statusCode:404,message:'Cannot POST /api/study/context-evidence',error:'Not Found'}}],
    ['unknown-proxy-rejection',{status:400,json:{message:'Invalid gateway request'}}],
    ['server-unavailable',{status:503,json:{message:'Service Unavailable'}}],
    ['gateway-timeout',{status:504,json:{message:'Gateway Timeout'}}],
    ['unconfirmed-success',{status:200,json:{}}],
    ['network-drop',{abort:'internetdisconnected'}],
    ['expired-session',{status:401,json:{message:'登录已失效，请重新登录'}}],
  ]) {
    const pending = [entry(child.id),entry(child.id)];
    const requested = [];
    await check('room-outbox-preserves-queue-after-' + name, async (page,go) => {
      await seed(page,pending);
      const completed = page.waitForEvent(reply.abort ? 'requestfailed' : 'response', {
        predicate: item => item.url().endsWith(endpoint) && (reply.abort || item.request().method() === 'POST'),
      });
      await go('home/index');
      await completed;
      if (reply.status === 401) await page.getByText('进入学习',{exact:true}).waitFor();
      else await waitForHandled(page);
      await nextFrame(page);
      assert.deepEqual(await read(page),pending);
      assert.deepEqual(requested,[pending[0].attemptId]);
      assert.equal(await page.evaluate(key => localStorage.getItem(key),rejectionLog),null);
    }, { intercept:(key,_current,request) => {
      if (key !== endpoint) return undefined;
      requested.push(request.postDataJSON().attemptId);
      return reply;
    }});
  }

  const queued = [entry(child.id),entry(child.id)];
  const accepted = [];
  let connected = false;
  await check('room-outbox-replays-retained-entries-after-reconnection', async (page,go) => {
    await seed(page,queued);
    const interrupted = page.waitForEvent('requestfailed',{predicate: request => request.url().endsWith(endpoint)});
    await go('home/index');
    await interrupted;
    await waitForHandled(page);
    await nextFrame(page);
    assert.deepEqual(await read(page),queued);
    const context = page.context();
    await context.setOffline(true);
    await page.waitForFunction(() => !navigator.onLine);
    connected = true;
    await context.setOffline(false);
    await page.waitForFunction(() => navigator.onLine);
    await empty(page);
    assert.deepEqual(accepted,queued.map(event=>event.attemptId));
  }, { intercept:(key,_current,request) => {
    if (key !== endpoint) return undefined;
    if (!connected) return {abort:'internetdisconnected'};
    accepted.push(request.postDataJSON().attemptId);
    return {status:201,json:{ok:true}};
  }});
}
