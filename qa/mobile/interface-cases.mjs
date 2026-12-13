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
    assert.deepEqual(submissions,[]);
  },size);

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
