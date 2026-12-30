import assert from 'node:assert/strict';

export async function registerPocketRecovery(check, { child, older, wallet, normalToday }) {
  let walletOffline=true;
  await check('new-pocket-home-never-presents-a-missing-or-old-balance-as-live',async(page,go)=>{
    await go('home/index');
    const head=page.locator('.top .meta:visible').first();
    await head.waitFor();
    const retry=head.getByRole('button',{name:'重新核对商城积分'});
    await retry.waitFor({timeout:3000});
    assert.doesNotMatch(await head.innerText(),/\d+\s*商城积分/);
    walletOffline=false;
    await retry.tap();
    await head.getByText(/89\s*商城积分/).waitFor();
    walletOffline=true;
    await page.reload({waitUntil:'domcontentloaded'});
    await retry.waitFor();
    assert.doesNotMatch(await head.innerText(),/89\s*商城积分/);
    assert.match(await head.innerText(),/上次\s*89\s*分/);
    await chooseSibling(page,go);
    await go('home/index');
    await retry.waitFor();
    assert.doesNotMatch(await head.innerText(),/89|0\s*商城积分/);
  },{intercept:(key,current)=>{
    if(key==='/economy/wallet')return walletOffline ? {abort:'internetdisconnected'} :
      {json:{...wallet,childId:current.id,balance:89}};
    if(key==='/study/today')return {json:{...normalToday,child:current}};
    if(key==='/reports/weekly')return {json:{child:current,daily:[],studiedCount:0,wrongTop:[]}};
  }});
  async function chooseSibling(page, go) {
    await go('parent/index');
    await page.getByText('切换孩子',{exact:true}).tap();
    await page.getByRole('dialog',{name:'选择孩子'}).getByText(older.nickname,{exact:true}).tap();
    await page.locator('.profile-name').filter({hasText:older.nickname}).waitFor();
  }

  let offline = true;
  const retries = [];
  const releaseRetry = Promise.withResolvers();
  await check('new-pocket-offline-child-switch-hides-previous-balance', async (page,go) => {
    await go('pet/index');
    await page.locator('.points-row .num').filter({ hasText:/^36$/ }).waitFor();
    await chooseSibling(page,go);
    await go('pet/index');
    await page.getByText('学习赚积分，装扮伙伴小屋').waitFor();
    const retry = page.getByRole('button',{name:'暂时查不到商城积分，点此重试'});
    await retry.waitFor();
    const amount = page.locator('.points-row .num');
    assert.equal(await amount.count(),0,'do not label a failed read as zero or show the previous balance');
    assert.equal(await page.getByText(/上次核对（/).count(),0,'the sibling has no confirmed balance yet');
    offline = false;
    try {
      await retry.tap();
      await page.getByText('正在核对商城积分…',{exact:true}).waitFor();
      assert.equal(await amount.count(),0,'no unverified balance while retrying');
      assert.equal(await retry.count(),0,'do not allow a second simultaneous retry');
    } finally { releaseRetry.resolve(); }
    await amount.filter({hasText:/^89$/}).waitFor();
    assert.deepEqual(retries,[older.id]);
    offline = true;
    await page.reload({waitUntil:'domcontentloaded'});
    await retry.waitFor();
    await page.getByText(/上次核对（\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}）为\s*89\s*分，当前余额待确认/).waitFor();
    assert.equal(await amount.count(),0,'last verified amount must not be marked as current on reload');
  }, { intercept(key,current) {
    if (current.id !== older.id) return;
    if (key === '/economy/missions' || (offline && key === '/economy/wallet')) return {abort:'internetdisconnected'};
    if (key === '/economy/wallet') {
      retries.push(current.id);
      return releaseRetry.promise.then(() => ({json:{...wallet,childId:current.id,balance:89}}));
    }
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

  // Theme packs stay on the optional shelf. The initial grade picker offers a
  // school textbook, including after a lost response and idempotent retry.
  const schoolBook = { id:'pep-g7a-v1', name:'人教版 · 七年级上册', grade:7, volume:'上册',
    publisher:'人民教育出版社', units:[{ ...normalToday.unit, title:'预备单元 1 · 初次问候' }] };
  const sent = [];
  let savedChild;
  await check('new-pocket-create-profile-reuses-receipt-after-lost-response', async (page,go) => {
    await go('child/create');
    await page.getByRole('button',{name:'初中',exact:true}).tap();
    await page.locator('.field.picker').filter({hasText:schoolBook.name}).waitFor();
    await page.locator('#child-nickname input').fill('测试新档案');
    const create = page.getByRole('button',{name:/创建档案，开始冒险/});
    await create.tap();
    await page.getByRole('alert').filter({hasText:/没收到保存结果.*原编号.*不会重复创建/}).waitFor();
    assert.equal(await page.locator('#child-nickname input').inputValue(),'测试新档案');
    await page.getByRole('button',{name:'查询保存结果',exact:true}).tap();
    await page.waitForURL(/\/pages\/home\/index|#\/$/);
    await page.getByText('学习路线',{exact:true}).waitFor();
    await page.locator('.hero').getByText(schoolBook.name,{exact:true}).waitFor();
    await page.locator('.hero .heading').filter({hasText:'初次问候'}).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('wq-practice-child:fixture-family')),savedChild.id);
    assert.equal(sent.length,2);
    assert.match(sent[0].requestId,/^[0-9a-f-]{36}$/);
    assert.equal(sent[1].requestId,sent[0].requestId);
    assert.deepEqual(sent.map(({nickname,grade,textbookId})=>({nickname,grade,textbookId})),[
      {nickname:'测试新档案',grade:7,textbookId:schoolBook.id},
      {nickname:'测试新档案',grade:7,textbookId:schoolBook.id},
    ]);
  }, { intercept(key,_current,request) {
    if (key === '/textbooks') return {json:{items:[schoolBook]}};
    if (key === '/study/today' && savedChild) {
      return {json:{...normalToday,child:savedChild,textbook:schoolBook,unit:schoolBook.units[0],
        reviewDue:0,recallReady:0,recall30Ready:0,streak:0,introducedToday:0}};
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
