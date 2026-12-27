import assert from 'node:assert/strict';

// Use actual built pages and the same curriculum fixtures as the mobile profile checks.
export async function registerInterfaceChecks(check, { desktop, api, book, unit, words }) {
  const size = desktop ? {width:1366,height:820} : {width:320,height:640};
  const activate = async locator => desktop ? locator.press('Enter') : locator.tap();
  const units = Array.from({length:7}, (_,i) => i === 5 ? {...unit, learnedCount:0} :
    {...unit,id:'map-unit-'+i, title:'单元 '+(i+1), order:i+1, locked:false, free:true, learnedCount:0});
  const currentBook = {...book,units};
  const library = {
    ...size,
    intercept(key) {
      if (key === '/textbooks') return {json:{items:[currentBook]}};
      if (key === '/study/today') return {json:{...api[key],textbook:currentBook}};
    },
  };
  async function showBooks(page,go) {
    await go(desktop ? 'home' : 'home/index');
    await activate(page.locator('.pick-book'));
    await page.locator('.hub-selects select').first().waitFor();
  }
  await check('home-finds-active-unit-outside-first-four', async (page,go) => {
    await showBooks(page,go);
    const picker=page.locator('.hub-field select').nth(1);
    await page.waitForFunction(()=>document.querySelectorAll('.hub-field select')[1]?.options.length===7);
    assert.equal(await picker.evaluate(el=>el.selectedIndex),5);
    const input=page.locator(desktop ? 'input.hub-search' : '.hub-search input');
    await input.fill('没有这本书');
    await page.getByText(/没有找到，换个关键词/).waitFor();
    await input.fill(unit.title);
    await picker.locator('option').first().waitFor({state:'attached'});
    assert.equal(await picker.locator('option').count(),1);
    await activate(page.locator('.hub-action').first());
    await page.waitForURL(url=>url.href.includes('unitId='+unit.id));
    await page.locator('.choices').waitFor();
  }, library);

  await check('last-unit-opens-without-a-payment-step', async (page,go) => {
    await showBooks(page,go);
    await page.locator('.hub-field select').nth(1).selectOption({index:6});
    await activate(page.locator('.hub-action').first());
    await page.waitForURL(url=>url.href.includes('unitId=map-unit-6'));
    assert(!page.url().includes('/parent'));
  }, library);

  await check('recall-reveals-one-word-at-a-time-without-submitting', async (page,go) => {
    const submissions = [];
    page.on('request', request => {
      if(request.method()==='POST' && request.url().includes('/study/')) submissions.push(request.url());
    });
    await go(desktop ? 'home' : 'home/index');
    await activate(page.locator('.hub-card.learned'));
    const toggle = page.getByText(/遮住中文|显示全部释义/);
    await activate(toggle);
    const labels = page.locator('.hub-word').filter({hasText:'点一下看中文'});
    await labels.first().waitFor();
    assert.equal(await labels.count(),words.length);
    const flip = page.locator('.hub-word').first();
    await activate(flip);
    await flip.getByText(words[0].meaning,{exact:true}).waitFor();
    assert.equal(await labels.count(),words.length-1);
    await activate(flip);
    assert.equal(await labels.count(),words.length);
    await activate(toggle);
    assert.equal(await labels.count(),0);
    assert.equal(await page.locator('.hub-word').count(),words.length);
    await activate(page.getByText('遮住英文',{exact:true}));
    assert.equal(await page.locator('.hub-english').count(),0);
    await activate(flip);
    assert.equal(await page.locator('.hub-english').count(),1);
    assert.equal(await flip.locator('.hub-english').innerText(),words[0].spelling);
    if (desktop) await page.setViewportSize({width:320,height:640});
    await page.waitForFunction(()=>window.innerWidth===320);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);
    if (desktop) await page.setViewportSize(size);
    await activate(flip);
    assert.equal(await page.locator('.hub-english').count(),0);
    await activate(page.locator('.trail-open'));
    const game = page.locator('.treasure');
    await game.waitFor();
    const n = await game.locator('.trail-option').count();
    assert(n >= 2 && n <= 4);
    for(let i=0; i<n; i++) {
      const spelling = (await game.locator('.trail-word').innerText()).trim();
      const word = words.find(row=>row.spelling===spelling);
      assert(word);
      const options = game.locator('.trail-option');
      const index = (await options.allTextContents()).findIndex(label=>label.trim()===word.meaning);
      assert(index >= 0);
      if(!i) {
        await activate(options.nth((index+1)%n));
        await game.getByText(/再找找看/).waitFor();
      }
      await activate(options.nth(index));
      await game.getByText(/找到啦/).waitFor();
      await activate(game.locator('.trail-next'));
    }
    await game.getByText(/再试找到 1 个/).waitFor();
    await activate(game.locator('.retry-trail'));
    await game.getByText(/第 1 \/ 1 个/).waitFor();
    await activate(game.getByText('回到词卡'));
    assert.equal(await page.locator('.hub-english').count(),words.length);
    assert.deepEqual(submissions,[]);
  },size);

  await check('weekly-report-separates-open-missed-and-clean-probes',async(page,go)=>{
    await go(desktop?'report':'report/index');
    const evidence=page.locator('.evidence');
    await evidence.locator('.recall-state').waitFor();
    const copy=await evidence.innerText();
    for(const part of ['1 词待测','12-15 09:10','1 个词已过小测时间','24 小时内练过','独立答对 1 / 2 词',
      '没做过第 7 天小测','反复出错的词会提前复习']) assert(copy.includes(part),part);
    assert.equal(await evidence.locator('.recall-due').count(),1);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  },{...size,intercept(key){
    if(key==='/reports/weekly')return {json:{...api[key],recallPace:{tested:8,correct:5,shortenHardWords:true},
      recallWindows:[
        {days:7,assigned:6,tested:3,independentCorrect:2,pending:1,missed:1,late:1,nextClose:'2026-12-15T01:10:00Z',recentExposure:1,cleanSample:2,cleanCorrect:1},
        {days:30,assigned:3,tested:3,independentCorrect:2,cleanSample:3,cleanCorrect:2,withoutEarlierTest:1,withoutEarlierCorrect:1},
      ]}};
  }});

  await check('profile-swatch-uses-a-complete-nickname-initial', async(page,go)=>{
    await go(desktop ? 'child?from=parent' : 'child/create?from=parent');
    const avatars = page.locator('.avatars .avatar');
    await avatars.first().waitFor();
    assert.equal(new Set((await avatars.locator('.letter').allInnerTexts()).map(s=>s.trim())).size,4);
    await activate(avatars.nth(2));
    await page.locator(desktop ? '#child-nickname' : '#child-nickname input').fill('🌿小叶');
    await page.waitForFunction(()=>document.querySelector('.avatars .avatar.active .letter')?.textContent.trim()==='🌿');
  },size);

  await check('choice-symbols-fit-inside-badges', async(page,go)=>{
    await go(desktop ? 'study' : 'study/play?unitId='+unit.id);
    const choices = page.locator('.choice');
    await choices.first().waitFor();
    const wrong = (await choices.allTextContents()).findIndex(t=>!t.includes(words[0].meaning));
    assert(wrong>=0);
    await activate(choices.nth(wrong));
    await page.getByText('下一题',{exact:true}).waitFor();
    for (const [state,mark] of [['right','✓'],['wrong','×']]) {
      const badge = page.locator('.choice.'+state+' .letter');
      assert.equal((await badge.textContent()).trim(),mark);
      const fits = await badge.evaluate(el=>{
        const range = document.createRange();
        range.selectNodeContents(el);
        const box = el.getBoundingClientRect(), text = range.getBoundingClientRect();
        return text.height>0 && text.width>0 && text.top>=box.top-1 && text.bottom<=box.bottom+1
          && text.left>=box.left-1 && text.right<=box.right+1;
      });
      assert(fits,state+' symbol outside the badge');
    }
    await activate(page.getByText('下一题',{exact:true}));
    await page.waitForFunction(()=>document.querySelector('.choice .letter')?.textContent.trim()==='A');
  },size);

  for (const lost of ['refresh','receipt']) {
    let posted = 0;
    const status = api['/economy/missions'];
    const checkIn = { done:true, streak:2, reward:10, rewardPreview:10 };
    const synced = {...status, balance:46, checkIn};
    const lateWallet = Promise.withResolvers();
    await check('mission-checkin-lost-' + lost, async (page,go) => {
      try {
        await go(desktop ? 'partner' : 'pet/index');
        const button = page.locator('.checkin-row .btn');
        // press('Enter') can target BODY before a disabled native button becomes
        // focusable. Wait for the actual state, never retry the check-in.
        await page.waitForFunction(() => {
          const button = document.querySelector('.checkin-row .btn');
          return button && !button.matches(':disabled,[disabled],[aria-disabled="true"]') &&
            button.textContent.trim() === '签到';
        });
        await activate(button);
        await page.getByText('已签到',{exact:true}).waitFor();
        lateWallet.resolve();
        await page.getByText('46 商城积分',{exact:true}).waitFor();
        if (!desktop) await page.locator('.points-row .num').filter({hasText:/^46$/}).waitFor();
        assert.ok(await button.isDisabled());
        assert.equal(posted,1);
        assert.equal(await page.getByText(/网络连接失败/).count(),0);
      } finally { lateWallet.resolve(); }
    },{...size,intercept:async key=>{
      if (key === '/economy/wallet') { await lateWallet.promise; return {json:api[key]}; }
      if (key === '/economy/check-in') {
        posted++;
        return lost === 'receipt' ? {abort:'internetdisconnected'} :
          {json:{already:false,day:status.day,balance:46,streak:2,reward:10}};
      }
      if (key === '/economy/missions' && posted) {
        return lost === 'refresh' ? {abort:'internetdisconnected'} : {json:synced};
      }
    }});
  }

  const firstAction = Promise.withResolvers();
  const mission = {id:'study',key:'study',metric:'attempts',title:'完成 3 道练习',
    desc:'学新词或复习都算',target:3,reward:15,progress:0,complete:false,claimed:false,claimable:false};
  let reads = 0, issued = 0;
  await check('house-task-first-action-opens-one-lesson', async (page,go)=>{
    try {
      await go(desktop ? 'partner/tasks' : 'pet/tasks');
      const cover = page.locator('.course-intro').first();
      await cover.waitFor();
      await activate(page.locator('.task-link'));
      await page.getByText('打开中…',{exact:true}).waitFor();
      assert.ok(await cover.isDisabled());
      firstAction.resolve();
      await page.waitForURL(url=>url.href.includes('from=tasks') && url.href.includes('focus=today'));
      await page.locator('.choice:visible').first().waitFor();
      assert.equal(issued,1);
    } finally { firstAction.resolve(); }
  },{...size,intercept:async key=>{
    if (key === '/economy/missions') return {json:{...api[key],tasks:[mission]}};
    if (key === '/study/today' && ++reads>1) await firstAction.promise;
    if (key === '/study/practice') issued++;
  }});

  if (desktop) return;
  await check('matching-local-shop-illustrations', async(page,go)=>{
    await go('shop/index');
    const images = page.locator('.item .product-image');
    await images.first().waitFor();
    for (const [index,file] of ['sofa','tea-table','cabin'].entries()) {
      await images.nth(index).locator('img').first().waitFor({state:'attached'});
      await page.waitForFunction(({index,file})=>{
        const img = document.querySelectorAll('.item .product-image img')[index];
        return img && img.src.endsWith('/'+file+'.svg') && img.naturalWidth > 0;
      },{index,file});
    }
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  },{...size,intercept:key=>key==='/economy/shop'?{json:{balance:36,items:['sofa-left','table-center','new-product'].map(id=>({...api[key].items[0],id}))}}:undefined});
  let attempts = 0;
  await check('mission-outage-is-distinct-from-an-empty-list', async(page,go)=>{
    await go('pet/index');
    const retry = page.getByText('重新加载任务',{exact:true});
    await retry.waitFor();
    const empty = page.getByText('今天没有其他任务，去小屋看看伙伴吧。',{exact:true});
    assert(await empty.isHidden());
    const checkIn = page.locator('.checkin-row .btn');
    assert(await checkIn.isDisabled());
    await retry.tap();
    await empty.waitFor();
    assert.equal(attempts,2);
    assert(await retry.isHidden());
    assert(await checkIn.isEnabled());
  },{...size,intercept:key=>{
    if (key !== '/economy/missions') return;
    attempts++;
    return attempts === 1 ? {abort:'internetdisconnected'} : {json:api[key]};
  }});
}
