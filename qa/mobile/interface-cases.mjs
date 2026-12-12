import assert from 'node:assert/strict';

// Use actual built pages and the same curriculum fixtures as the mobile profile checks.
export async function registerInterfaceChecks(check, { desktop, api, book, unit, words }) {
  const size = desktop ? {width:1366,height:820} : {width:320,height:640};
  const activate = async locator => desktop ? locator.press('Enter') : locator.tap();
  const units = Array.from({length:7}, (_,i) => i === 5 ? unit :
    {...unit,id:'map-unit-'+i, title:'单元 '+(i+1), order:i+1, locked:i===6});
  const currentBook = {...book,units};
  const library = {
    ...size,
    intercept(key) {
      if (key === '/textbooks') return {json:{items:[currentBook]}};
      if (key === '/study/today') return {json:{...api[key],textbook:currentBook}};
    },
  };
  await check('active-map-unit-outside-first-four', async (page,go) => {
    await go(desktop ? 'library' : 'library/index');
    const active = page.locator('.map .node.active');
    await active.waitFor();
    assert.equal(await page.locator('.map .node').count(),4);
    assert((await active.innerText()).includes(unit.title));
    await page.locator('.search input').fill('没有这本书');
    await activate(page.getByText('清除筛选',{exact:true}));
    await active.waitFor();
    await page.waitForFunction(()=>document.querySelector('.search input')?.value === '',null,{timeout:1600});
    await activate(active);
    await page.waitForURL(url=>url.href.includes('unitId='+unit.id));
    await page.locator('.choices').waitFor();
  }, library);

  await check('locked-map-uses-parent-entry', async (page,go) => {
    await go(desktop ? 'library' : 'library/index');
    await activate(page.locator('.map .node.locked'));
    await page.waitForURL(url=>url.href.includes('/parent'));
    assert(!page.url().includes('/study'));
  }, library);

  await check('recall-reveals-one-word-at-a-time-without-submitting', async (page,go) => {
    const submissions = [];
    page.on('request',request=>{
      if(request.method()==='POST' && request.url().includes('/study/')) submissions.push(request.url());
    });
    await go(desktop ? 'wrong' : 'wrong/index');
    if (!desktop) {
      const first = page.locator('.review-picker .review-row').first();
      await first.tap();
      await page.getByText('返回词书',{exact:true}).waitFor();
      await first.tap();
    }
    const toggle = page.locator('.cover-toggle');
    await activate(toggle);
    const labels = page.locator('.reveal');
    await labels.first().waitFor();
    assert.equal(await labels.count(),words.length);
    const flip = page.locator(desktop ? '.word-list .flip' : '.word.review-row').first();
    await activate(flip);
    await flip.locator('.muted').waitFor();
    assert.equal(await labels.count(),words.length - 1);
    const meaning = await flip.locator('.muted').innerText();
    assert(words.some(w=>w.meaning===meaning));
    await activate(flip);
    await flip.locator('.reveal').waitFor();
    assert.equal(await labels.count(),words.length);
    await activate(toggle);
    await labels.first().waitFor({state:'hidden'});
    assert.equal(await page.locator(desktop ? '.word-list li .muted' : '.word.review-row .muted').count(),words.length);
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
