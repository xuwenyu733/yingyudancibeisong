import assert from 'node:assert/strict';

async function drag(page, x, y, delta) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + delta, {steps:10});
  await page.mouse.up();
}

async function swipe(page, x, y, delta) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, offset) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints:type === 'touchEnd' ? [] : [{id:1, x, y:y+offset}],
  });
  try {
    await send('touchStart', 0);
    for (let i=1; i<=10; i++) {
      await send('touchMove', Math.round(i*delta/10));
      await page.waitForTimeout(18);
    }
    await page.waitForTimeout(110);
    await send('touchEnd');
  } finally { await cdp.detach(); }
}

export async function registerSwipeChecks(check, {desktop, child, unit, useWebKit}) {
  const size = {width:360,height:620};
  const home = desktop ? 'home' : 'home/index';
  const entry = desktop ? '.hero-actions .btn' : '.hero .action';
  async function showHome(page, go) {
    await go(home);
    await page.locator(entry).waitFor();
    await page.waitForFunction(() => document.scrollingElement.scrollHeight > innerHeight + 190);
    await page.evaluate(() => scrollTo(0,0));
  }
  const scrollY = page => page.evaluate(() => window.scrollY);
  const center = async locator => {
    await locator.scrollIntoViewIfNeeded();
    const r = await locator.boundingBox();
    return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)];
  };
  await check(useWebKit?'content-drag-up-down':'content-drag-up-down-and-wheel',async (page,go) => {
    await showHome(page,go);
    const nav = page.locator(desktop ? '.nav' : 'uni-tabbar .uni-tabbar');
    const position = await nav.boundingBox();
    await drag(page,130,410,-145);
    await page.waitForFunction(() => scrollY >= 135);
    assert.equal((await nav.boundingBox()).y,position.y);
    await drag(page,90,195,115);
    await page.waitForFunction(() => scrollY < 55);
    if (!useWebKit) {
      await page.mouse.wheel(0,150);
      await page.waitForFunction(() => scrollY > 100);
    }
  },size);
  await check('drag-from-button-then-tap',async (page,go)=>{
    await showHome(page,go);
    const action=page.locator(entry);
    const url=page.url();
    await drag(page,...await center(action),-100);
    await page.waitForFunction(() => scrollY>=90);
    assert.equal(page.url(),url);
    await action.click();
    await page.locator('.choices').waitFor();
  }, size);
  await check('text-editing-and-losing-focus',async (page,go)=>{
    await showHome(page,go);
    await page.locator('.pick-book').click();
    const input=page.locator(desktop ? 'input.hub-search' : '.hub-search input').first();
    await input.fill('garden');
    const top=await scrollY(page);
    await drag(page,...await center(input),-60);
    assert.equal(await input.inputValue(),'garden');
    assert.equal(await scrollY(page),top);
    await page.keyboard.press('ControlOrMeta+a');
    assert.equal(await input.evaluate(el=>el.selectionEnd-el.selectionStart),6);
  },size);
  if (desktop) {
    await check('full-width-desktop-keeps-normal-mouse-behavior',async(page,go)=>{
      await showHome(page,go);
      await drag(page,620,390,-180);
      assert.equal(await scrollY(page),0);
    },{width:1280,height:540});
    return;
  }
  const profiles=Array.from({length:14},(_,i)=>({...child,id:'swipe-'+i,nickname:'探险家'+i}));
  const family={
    ...size,
    intercept(key) {
      if (key==='/children') return {json:{currentChildId:child.id,items:[child,...profiles]}};
    },
  };
  await check('drag-within-profile-list-keeps-background-still',async(page,go)=>{
    await go('parent/index');
    await page.locator('#switch-child-trigger').click();
    const sheet=page.locator('#switch-child-sheet');
    await sheet.waitFor();
    await page.waitForFunction(()=>document.activeElement?.matches('.sheet-close'));
    const top=await scrollY(page);
    const [x,y]=await center(sheet.locator('.child-option').nth(3));
    await drag(page,x,y,-135);
    await page.waitForFunction(()=>document.querySelector('.child-sheet')?.scrollTop>=120);
    if (!useWebKit) {
      await swipe(page,x,y,-110);
      await page.waitForFunction(()=>document.querySelector('.child-sheet')?.scrollTop>190);
    }
    assert.equal(await scrollY(page),top);
    await page.keyboard.press('Escape');
    await sheet.waitFor({state:'hidden'});
    // A native select opens its own picker on mouse-down. Drag on a visible
    // action in the parent card, and assert we scroll without opening it.
    const route = page.url();
    const [fromX,fromY] = await center(page.locator('.child-card .add-chip').first());
    const afterClose = await scrollY(page);
    await drag(page,fromX,fromY,-120);
    await page.waitForFunction(start=>scrollY>start+100,afterClose);
    assert.equal(page.url(),route);
    assert.equal(await sheet.isVisible(),false);
  },family);
  if (!useWebKit) {
    await check('native-touch-on-cta-scrolls-without-starting-class',async(page,go)=>{
      await showHome(page,go);
      const action=page.locator(entry);
      const url=page.url();
      await swipe(page,...await center(action),-135);
      await page.waitForFunction(()=>scrollY>80);
      assert.equal(page.url(),url);
      await action.tap();
      await page.locator('.choices').waitFor();
    },size);
    await check('drag-choice-does-not-answer-and-tap-still-works',async(page,go)=>{
      await go('study/play?unitId='+unit.id);
      const choice=page.locator('.choice').first();
      await choice.waitFor();
      await page.waitForFunction(()=>document.scrollingElement.scrollHeight>=innerHeight+36);
      const [x,y]=await center(choice);
      const start=await scrollY(page);
      await drag(page,x,y, start>30?55:-55);
      await page.waitForFunction(start=>Math.abs(scrollY-start)>25,start);
      // Android needs a stable feedback element. Inspect what a child can
      // activate and the persisted answer, not whether a hidden node exists.
      const next=page.getByRole('button',{name:'下一题',exact:true});
      const saved=()=>page.evaluate(()=>{
        const key=Object.keys(localStorage).find(k=>k.startsWith('wq-practice-v1:'));
        if(!key)return null;
        const draft=JSON.parse(window.uni?.getStorageSync?.(key)||localStorage.getItem(key));
        return {picked:!!draft.picked,answers:draft.answers.length,cursor:draft.cursor};
      });
      assert.equal(await next.count(),0);
      assert.equal(await page.locator('.rate-card .btn').isVisible(),false);
      assert.equal(await choice.evaluate(el=>el.matches(':disabled,[aria-disabled=true],[disabled]')),false);
      assert.deepEqual(await saved(),{picked:false,answers:0,cursor:0});
      await choice.tap();
      await next.waitFor();
      assert.deepEqual(await saved(),{picked:true,answers:1,cursor:0});
    },{width:320,height:330});
  }
}
