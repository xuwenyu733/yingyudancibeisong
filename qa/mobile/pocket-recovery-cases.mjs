import assert from 'node:assert/strict';

export async function registerPocketRecovery(check, { child, older, wallet, normalToday }) {
  const chooseSibling = async (page, go) => {
    await go('parent/index');
    await page.getByText('切换孩子',{exact:true}).tap();
    await page.getByRole('dialog',{name:'选择孩子'}).getByText(older.nickname,{exact:true}).tap();
    await page.locator('.profile-name').filter({hasText:older.nickname}).waitFor();
  };

  await check('new-pocket-offline-child-switch-hides-previous-balance', async (page,go) => {
    await go('pet/index');
    await page.locator('.points-row .num').filter({ hasText:/^36$/ }).waitFor();
    await chooseSibling(page,go);
    await go('pet/index');
    await page.getByText('学习赚积分，装扮伙伴小屋').waitFor();
    assert.equal(await page.locator('.points-row .num').innerText(),'0','another child’s prior balance must not appear during an outage');
  }, { intercept(key,current) {
    if (current.id === older.id && ['/economy/wallet','/economy/missions'].includes(key)) return {abort:'internetdisconnected'};
  } });

  let openWallet, firstWalletStarted;
  const heldWallet = new Promise(resolve => { openWallet = resolve; });
  const walletStarted = new Promise(resolve => { firstWalletStarted = resolve; });
  await check('new-pocket-late-wallet-response-keeps-current-child', async (page,go) => {
    try {
      await go('pet/index');
      let deadline;
      try {
        await Promise.race([walletStarted,new Promise((_,reject) => {
          deadline = setTimeout(() => reject(new Error('first wallet request did not reach the fixture')),6500);
        })]);
      } finally { clearTimeout(deadline); }
      await chooseSibling(page,go);
      await go('pet/index');
      await page.locator('.points-row .num').filter({hasText:/^89$/}).waitFor();
      const old = page.waitForResponse(response => response.url().endsWith('/economy/wallet') && response.request().headers()['x-learning-child'] === child.id);
      openWallet();
      await old;
      await page.evaluate(() => new Promise(requestAnimationFrame));
      assert.equal(await page.locator('.points-row .num').innerText(),'89','a delayed former profile response must not overwrite the active balance');
    } finally { openWallet(); }
  }, { async intercept(key,current) {
    if (key === '/economy/missions' && current.id === older.id) {
      return { json:{ balance:89, checkIn:{ done:false, streak:0, rewardPreview:10 }, tasks:[] } };
    }
    if (key !== '/economy/wallet') return;
    if (current.id === older.id) return { json:{ ...wallet, childId:older.id, balance:89 } };
    firstWalletStarted();
    await heldWallet;
    return { json:wallet };
  } });

  await check('new-pocket-keyboard-can-choose-first-profile-settings', async (page,go) => {
    await go('child/create');
    const junior = page.getByRole('button',{name:'初中',exact:true});
    await junior.press('Enter');
    const grade = page.getByRole('button',{name:'七年级',exact:true});
    await grade.waitFor();
    assert.equal(await junior.getAttribute('aria-pressed'),'true');
    const goal = page.getByRole('button',{name:'15词',exact:true});
    await goal.press('Space');
    assert.equal(await goal.getAttribute('aria-pressed'),'true');
  });

  const sent = [];
  let savedChild;
  await check('new-pocket-create-profile-reuses-receipt-after-lost-response', async (page,go) => {
    await go('child/create');
    await page.getByRole('button',{name:'初中',exact:true}).tap();
    await page.locator('.field.picker').filter({hasText:'校园科学英语词书'}).waitFor();
    await page.locator('#child-nickname input').fill('测试新档案');
    const create = page.getByRole('button',{name:/创建档案，开始冒险/});
    await create.tap();
    await page.getByRole('alert').getByText('网络连接失败，请检查网络后重试。',{exact:true}).waitFor();
    await create.tap();
    await page.waitForURL(/\/pages\/home\/index|#\/$/);
    await page.getByText('学习路线',{exact:true}).waitFor();
    await page.locator('.hero').getByText('校园科学英语 · 第一单元',{exact:true}).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('wq-practice-child:fixture-family')),savedChild.id);
    assert.equal(sent.length,2);
    assert.match(sent[0].requestId,/^[0-9a-f-]{36}$/);
    assert.equal(sent[1].requestId,sent[0].requestId);
    assert.deepEqual(sent.map(({nickname,grade,textbookId})=>({nickname,grade,textbookId})),[
      {nickname:'测试新档案',grade:7,textbookId:older.textbookId},
      {nickname:'测试新档案',grade:7,textbookId:older.textbookId},
    ]);
  }, { intercept(key,_current,request) {
    if (key === '/study/today' && savedChild) {
      return {json:{...normalToday,child:savedChild,unit:{...normalToday.unit,title:'校园科学英语 · 第一单元'}}};
    }
    if (key !== '/children') return;
    if (request.method() === 'GET') {
      return {json:{currentChildId:savedChild?.id ?? null,items:savedChild ? [savedChild] : []}};
    }
    if (request.method() !== 'POST') return;
    const input = request.postDataJSON();
    sent.push(input);
    savedChild ||= {...older,...input,id:'fixture-pocket-new'};
    if (sent.length === 1) return {abort:'connectionreset'};
    return {status:201,json:savedChild};
  } });
}
