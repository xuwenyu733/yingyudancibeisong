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

  let sentNames=0;
  await check('child-name-rejects-invisible-or-overlong-values-without-creating-a-record',async(page,go)=>{
    await page.addInitScript(()=>{
      localStorage.setItem('wq_stage','unavailable');
      localStorage.setItem('wq_daily_goal','not-a-number');
      localStorage.setItem('wq_avatar_id','removed');
    });
    await go(desktop?'child?from=parent':'child/create?from=parent');
    const field=page.locator(desktop?'#child-nickname':'#child-nickname input');
    const submit=page.getByText('创建档案，开始冒险',{exact:true}).filter({visible:true}).first();
    await field.fill('\u200b\u200d');
    await activate(submit);
    await page.getByText(/至少要有一个看得见/).first().waitFor();
    await field.fill('🌱'.repeat(13));
    await page.getByText(/昵称最多 12 个字/).first().waitFor();
    await activate(submit);
    assert.ok(await page.getByText(/昵称最多 12 个字/).first().isVisible());
    await field.fill('\u200b小树');
    await page.waitForFunction(()=>document.querySelector('.avatars .avatar.active .letter')?.textContent.trim()==='小');
    assert.equal(await page.getByText(/昵称最多 12 个字/).count(),0);
    assert.equal(sentNames,0);
  },{...size,intercept:(key,_child,r)=>{
    if(key==='/children'&&r.method()==='POST')sentNames++;
    if(key==='/textbooks')return {json:{items:[{...book,id:'pep-g3a-v1',grade:3,name:'三年级上册'}]}};
  }});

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

  let picked;
  const review={...mission,id:'review',key:'custom-review',metric:'review_correct',title:'答对 3 道复习题',desc:'每个复习词今天只记一次。',
    progress:1,remainingCapacity:1,suggestedReviewIds:[words[1].id]};
  await check('task-card-chooses-a-creditable-review-and-explains-the-limit', async(page,go)=>{
    await go(desktop?'partner/tasks':'pet/tasks');
    const link=page.locator('.task-link');
    await link.waitFor();
    assert.match(await link.innerText(),/今天最多再计\s*1\s*题/);
    await activate(link);
    await page.locator('.choice:visible').first().waitFor();
    assert.deepEqual(picked?.wordIds,[words[1].id]);
    assert.equal(picked.mode,'review');
    assert(!decodeURIComponent(page.url()).includes(words[1].id));
  },{...size,intercept:(key,current,request)=>{
    if(key==='/economy/missions')return {json:{...api[key],childId:current.id,tasks:[review]}};
    if(key==='/study/today')return {json:{...api[key],reviewRemaining:1}};
    if(key==='/study/practice')picked=request.postDataJSON();
  }});
  let starts=0;
  const ordered=words.slice(0,3).map(word=>({...word,exercise:'write',queueKind:'review'}));
  await check('review-task-resumes-typed-daily-draft-for-the-same-words',async(page,go)=>{
    await go((desktop?'study':'study/play')+'?mode=review&focus=today');
    const input=page.locator(desktop?'input.write-input':'#study-spelling input');
    await input.fill('wa');
    await page.waitForFunction(()=>Object.keys(localStorage).some(k=>k.endsWith('review||today|')&&localStorage[k].includes('"typed":"wa"')));
    await go(desktop?'partner/tasks':'pet/tasks');
    const card=page.locator('[data-mission="custom-review"] .task-link');
    await card.waitFor();
    await activate(card);
    await input.waitFor();
    assert.equal(await input.inputValue(),'wa');
    assert.equal(starts,1);
  },{...size,intercept:(key,current)=>{
    if(key==='/economy/missions')return {json:{...api[key],childId:current.id,tasks:[
      {...review,progress:0,remainingCapacity:5,suggestedReviewIds:ordered.map(w=>w.id)}
    ]}};
    if(key==='/study/today')return {json:{...api[key],words:ordered,reviewDue:ordered.length,reviewRemaining:5}};
    if(key==='/study/practice'){
      ++starts;
      return {json:{...api[key],mode:'review',words:ordered}};
    }
  }});
  let rewards=0;
  await check('one-accessible-target-for-claim-and-a-limit-without-a-reward-promise',async(page,go)=>{
    await go(desktop?'partner':'pet/index');
    const row=page.locator('[data-mission="custom-review"]');
    await row.waitFor();
    assert.equal(await row.getByRole('button').count(),1);
    assert.match(await row.innerText(),/本次不计任务进度/);
    const claim=page.locator('[data-mission="study"]');
    assert.equal(await claim.getByRole('button').count(),1);
    await activate(claim.getByRole('button'));
    await claim.getByText('已领取',{exact:true}).waitFor();
    assert.equal(rewards,1);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  },{...size,intercept:(key,current)=>{
    const status={...api['/economy/missions'],childId:current.id,tasks:[
      {...review,remainingCapacity:0,suggestedReviewIds:[]},
      {...mission,progress:3,complete:true,claimable:rewards===0,claimed:rewards>0}]};
    if(key==='/economy/missions')return {json:status};
    if(key==='/economy/tasks/study/claim'){
      rewards++;
      status.tasks[1].claimed=true;status.tasks[1].claimable=false;
      return {json:{day:status.day,status,reward:15,balance:51,already:false}};
    }
  }});

  let completed=false, issuedAfterFinish=0;
  await check('finished-elsewhere-does-not-open-another-round',async(page,go)=>{
    await go(desktop?'partner/tasks':'pet/tasks');
    const card=page.locator('[data-mission="custom-review"] .task-link');
    await card.waitFor();
    completed=true;
    await activate(card);
    await page.getByText('这项任务已完成，可以领取奖励啦。',{exact:true}).waitFor();
    assert.match(await card.innerText(),/领\s*15\s*分/);
    assert.equal(issuedAfterFinish,0);
  },{...size,intercept:(key,current)=>{
    if(key==='/economy/missions')return {json:{...api[key],childId:current.id,tasks:[completed?
      {...review,progress:3,complete:true,claimable:true}:review]}};
    if(key==='/study/practice')issuedAfterFinish++;
  }});
  let reviewAfterClaim;
  await check('claimed-review-still-opens-voluntary-practice-after-cap',async(page,go)=>{
    await go(desktop?'partner/tasks':'pet/tasks');
    const card=page.locator('[data-mission="custom-review"] .task-link');
    await card.waitFor();
    assert.match(await card.innerText(),/再复习/);
    await activate(card);
    await page.locator('.choice:visible').first().waitFor({timeout:3000});
    assert.equal(reviewAfterClaim?.mode,'review');
    assert.equal(reviewAfterClaim?.focus,'learned');
  },{...size,intercept:(key,current,request)=>{
    if(key==='/economy/missions')return {json:{...api[key],childId:current.id,tasks:[{...review,claimed:true,complete:true,claimable:false}]}};
    if(key==='/study/today')return {json:{...api[key],reviewLimit:0,reviewRemaining:0,reviewDue:0}};
    if(key==='/study/practice')reviewAfterClaim=request.postDataJSON();
  }});

  let claimAcrossMidnight=0;
  await check('new-day-claim-cannot-confirm-an-unacknowledged-previous-day-reward',async(page,go)=>{
    await go(desktop?'partner/tasks':'pet/tasks');
    const card=page.locator('[data-mission="study"] .task-link');
    await card.waitFor();
    await activate(card);
    await page.getByText(/日期已更新.*上次.*积分明细/).waitFor({timeout:3200});
    assert.equal(claimAcrossMidnight,1);
    assert(!await page.getByText('任务奖励已领取，积分已更新。',{exact:true}).count());
  },{...size,intercept:(key,current)=>{
    if(key==='/economy/missions')return {json:{...api[key],childId:current.id,day:claimAcrossMidnight?'2026-12-12':'2026-12-11',
      tasks:[{...mission,progress:3,complete:true,claimable:claimAcrossMidnight===0,claimed:claimAcrossMidnight>0}]}};
    if(key==='/economy/tasks/study/claim'){claimAcrossMidnight++;return {abort:'internetdisconnected'}}
  }});

  let checkedNewDay=false;
  await check('confirmation-on-another-day-replaces-yesterdays-tasks-too',async(page,go)=>{
    await go(desktop?'partner':'pet/index');
    await page.locator('[data-mission="study"]').waitFor();
    await activate(page.locator('.checkin-row .btn'));
    await page.getByText('已签到',{exact:true}).waitFor();
    await page.locator('[data-mission="custom-review"]').waitFor({timeout:3200});
    assert.equal(await page.locator('[data-mission="study"]').count(),0);
    assert.match(await page.locator('.house-board .balance').innerText(),/46/);
  },{...size,intercept:(key,current)=>{
    if(key==='/economy/missions')return {json:{...api[key],childId:current.id,day:checkedNewDay?'2026-12-12':'2026-12-11',
      balance:checkedNewDay?46:36,checkIn:{...api[key].checkIn,done:checkedNewDay},tasks:[checkedNewDay?review:mission]}};
    if(key==='/economy/check-in'){
      checkedNewDay=true;
      return {json:{already:false,day:'2026-12-12',balance:46,reward:10,streak:2}};
    }
  }});

  let freeRequest;
  await check('completed-daily-allowance-can-still-open-free-practice-without-a-points-promise',async(page,go)=>{
    await go(desktop?'partner/tasks':'pet/tasks');
    const card=page.locator('[data-mission="custom-review"] .task-link');
    await card.waitFor();
    assert.match(await card.innerText(),/自由巩固/);
    assert.doesNotMatch(await card.innerText(),/\+\s*15\s*分/);
    await activate(card);
    await page.locator('.choice:visible').first().waitFor();
    assert.equal(freeRequest?.mode,'review');
    assert.equal(freeRequest?.focus,'learned');
    assert.equal(freeRequest?.unitId,unit.id);
  },{...size,intercept:(key,current,request)=>{
    if(key==='/economy/missions')return {json:{...api[key],childId:current.id,tasks:[{...review,remainingCapacity:0,suggestedReviewIds:[]}]}};
    if(key==='/study/today')return {json:{...api[key],reviewRemaining:0,reviewDue:0}};
    if(key==='/study/practice')freeRequest=request.postDataJSON();
  }});

  let signed=false;
  await check('open-ledger-and-task-board-show-same-post-checkin-balance',async(page,go)=>{
    await go(desktop?'partner':'pet/index');
    await activate(page.getByText('商城积分明细',{exact:true}));
    await page.locator('.ledger-content').filter({hasText:'余额 36 分'}).waitFor();
    await activate(page.locator('.checkin-row .btn'));
    await page.getByText('已签到',{exact:true}).waitFor();
    await page.locator('.ledger-content').filter({hasText:'余额 46 分'}).waitFor({timeout:3200});
    assert.equal(await page.locator('.ledger-line').count(),1);
  },{...size,intercept:(key,current)=>{
    if(key==='/economy/check-in'){
      signed=true;
      return {json:{already:false,day:api['/economy/missions'].day,balance:46,reward:10,streak:2}};
    }
    if(key==='/economy/wallet')return {json:{childId:current.id,balance:signed?46:36,ledger:signed?
      [{id:'just-claimed',reason:'每日签到',delta:10,balanceAfter:46,createdAt:'2026-12-11T00:00:00Z'}]:[]}};
  }});

  for(const owned of [true,false]){
    let writes=0,reads=0;
    const chair={id:'sofa-left',name:'靠墙沙发',desc:'摆放方案',price:10,category:'furniture',owned:false};
    await check('lost-redemption-reply-checks-inventory-once-'+(owned?'owned':'unknown'),async(page,go)=>{
      await go(desktop?'partner':'shop/index');
      if(desktop)await activate(page.getByText('积分商城',{exact:true}));
      const buy=desktop?page.locator('#catalog-item-sofa-left').getByRole('button',{name:/兑换/}):page.getByText('兑换 · 10',{exact:true});
      await buy.waitFor();
      await activate(buy);
      await activate(page.getByText('确认兑换',{exact:true}));
      const status=page.getByText(owned?/已核对.*已在背包/:/未确认兑换.*先查看背包/).filter({visible:true}).first();
      await status.waitFor({timeout:3600});
      assert.equal(writes,1);
      assert.equal(reads,1);
      if(owned){
        if(desktop)await page.getByText('应用到小屋',{exact:true}).waitFor();
        else await page.getByText('已拥有 · 去背包',{exact:true}).waitFor();
        assert(await buy.isHidden());
      }else assert.equal(await page.getByText(/兑换成功|已核对.*已在背包/).count(),0);
    },{...size,intercept:(key,current,request)=>{
      if(key==='/economy/missions')return {json:{...api[key],balance:owned&&writes?26:36}};
      if(key==='/economy/shop')return {json:{balance:36,items:[chair]}};
      if(key==='/economy/shop/sofa-left/buy'){
        assert.equal(request.postDataJSON().expectedPrice,10);
        writes++;
        return {abort:'internetdisconnected'};
      }
      if(key==='/economy/inventory' && writes){
        reads++;
        return {json:{balance:owned?26:36,items:owned?[{...chair,owned:true}]:[]}};
      }
    }});
  }

  let remoteReward=false, walletStatusChecks=0;
  await check('opening-a-newer-wallet-updates-the-current-childs-visible-board',async(page,go)=>{
    await go(desktop?'partner':'pet/index');
    await page.locator('.house-board .balance').filter({hasText:'36 商城积分'}).waitFor();
    remoteReward=true;
    await activate(page.getByText('商城积分明细',{exact:true}));
    await page.locator('.ledger-content').filter({hasText:'余额 51 分'}).waitFor();
    await page.locator('.house-board .balance').filter({hasText:'51 商城积分'}).waitFor({timeout:3200});
    if(!desktop)await page.locator('.points-row .num').filter({hasText:'51'}).waitFor();
    assert.equal(walletStatusChecks,1);
  },{...size,intercept:(key,current)=>{
    if(key==='/economy/missions'){
      if(remoteReward)walletStatusChecks++;
      return {json:{...api[key],childId:current.id,balance:remoteReward?51:36}};
    }
    if(key==='/economy/wallet')return {json:{childId:current.id,balance:remoteReward?51:36,ledger:remoteReward?
      [{id:'other-device',reason:'任务奖励',delta:15,balanceAfter:51,createdAt:'2026-12-11T01:00:00Z'}]:[]}};
  }});

  let movement=false, anchored=0;
  await check('wallet-rereads-head-on-equal-balance-movement-between-pages',async(page,go)=>{
    await go(desktop?'partner':'pet/index');
    await activate(page.getByText('商城积分明细',{exact:true}));
    const panel=page.locator('.ledger-content');
    const earlier=panel.getByText('较早记录',{exact:true});
    await earlier.waitFor();
    movement=true;
    await activate(earlier);
    await panel.getByText(/已更新到最新记录/).waitFor({timeout:3200});
    assert.equal(anchored,1);
    assert.match(await panel.innerText(),/刚刚兑换/);
    assert.match(await panel.innerText(),/刚刚完成/);
    assert.doesNotMatch(await panel.innerText(),/过期列表|NaN|Invalid Date/);
    assert.equal(await panel.locator('.ledger-line').count(),2);
    assert.equal(await panel.locator('.ledger-line').first().innerText().then(s=>s.includes('刚刚兑换')),true);
    await activate(panel.getByText('较早记录',{exact:true}));
    await panel.locator('.ledger-line').nth(2).waitFor();
    assert.match(await panel.innerText(),/早先/);
    assert.equal(anchored,2);
    await panel.getByText(/已加载 3 笔.*收入 20 分.*支出 10 分/).waitFor();
    await activate(panel.getByText('支出',{exact:true}));
    assert.equal(await panel.locator('.ledger-line').count(),1);
    assert.match(await panel.innerText(),/刚刚兑换/);
    assert.doesNotMatch(await panel.innerText(),/刚刚完成/);
    await activate(panel.getByText('收入',{exact:true}));
    assert.equal(await panel.locator('.ledger-line').count(),2);
    await activate(panel.getByText('全部',{exact:true}));
    assert.equal(await panel.locator('.ledger-line').count(),3);
    assert.equal(anchored,2);
  },{...size,intercept:(key,current,request)=>{
    if(key!=='/economy/wallet')return;
    const cursor=new URL(request.url()).searchParams.get('cursor');
    if(cursor)anchored++;
    const base={id:'first',reason:'原先学习',delta:10,balanceAfter:36,createdAt:'2026-12-11T00:00:00Z'};
    return {json:{childId:current.id,balance:36,latestLedgerId:movement?'spent':'first',
      ledger:cursor?[{...base,id:'oldest',reason:cursor==='first'?'过期列表':'早先'}]:movement?
        [{...base,id:'spent',reason:'刚刚兑换',delta:-10},{...base,id:'earned',reason:'刚刚完成',balanceAfter:46}]:[base],
      nextLedgerCursor:cursor?undefined:movement?'earned':'first'}};
  }});

  let pageAttempts=0,firstPageReads=0;
  await check('a-failed-older-wallet-page-retries-without-losing-newer-entries',async(page,go)=>{
    await go(desktop?'partner':'pet/index');
    await activate(page.getByText('商城积分明细',{exact:true}));
    const panel=page.locator('.ledger-content');
    const earlier=panel.getByText('较早记录',{exact:true});
    await earlier.waitFor();
    await activate(earlier);
    const retry=panel.getByText('重试较早记录',{exact:true});
    await retry.waitFor({timeout:3000});
    assert.equal(await panel.locator('.ledger-line').count(),1);
    await activate(retry);
    await panel.locator('.ledger-line').nth(1).waitFor();
    assert.equal(await panel.locator('.ledger-line').count(),2);
    assert.equal(firstPageReads,desktop?1:2);
    assert.equal(pageAttempts,2);
  },{...size,intercept:(key,current,request)=>{
    if(key!=='/economy/wallet')return;
    const earlier=new URL(request.url()).searchParams.has('cursor');
    if(!earlier)firstPageReads++;
    if(earlier && ++pageAttempts===1)return {status:503,json:{message:'网络中断'}};
    const latest={id:'newer',reason:'练习',delta:10,balanceAfter:36,createdAt:'2026-12-11T00:00:00Z'};
    return {json:{balance:36,childId:current.id,ledger:earlier?[latest,{...latest,id:'older',balanceAfter:26}]:[latest],
      nextLedgerCursor:earlier?undefined:'newer'}};
  }});

  if(desktop){
    let redeemed=false;
    const chairs={id:'sofa-left',name:'靠墙沙发',desc:'摆放方案',price:10,category:'furniture',owned:false};
    await check('pc-confirmation-keyboard-cancel-purchase-and-wallet',async(page,go)=>{
      await go('partner');
      await activate(page.getByText('积分商城',{exact:true}));
      const card=page.locator('#catalog-item-sofa-left');
      const buy=card.getByRole('button',{name:/兑换/});
      await buy.waitFor();
      await activate(buy);
      const cancel=card.getByText('再想想',{exact:true});
      await cancel.waitFor();
      assert.ok(await cancel.evaluate(el=>document.activeElement===el),'safe option should receive focus');
      await page.keyboard.press('Escape');
      assert.ok(await buy.evaluate(el=>document.activeElement===el));
      assert.equal(redeemed,false);
      await activate(buy);
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      await card.getByText('应用到小屋',{exact:true}).waitFor();
      assert.equal(redeemed,true);
      assert.ok(await card.evaluate(el=>document.activeElement===el));
      assert.equal(await page.getByText(/暂时没在背包里找到/).count(),0);
      await page.locator('.house-board .balance').filter({hasText:'26 商城积分'}).waitFor({timeout:3000});
      assert.equal(await card.locator('img').evaluate(img=>img.complete && img.naturalWidth>0),true);
    },{...size,intercept:(key,current,request)=>{
      if(key==='/economy/missions')return {json:{...api[key],balance:redeemed?26:36}};
      if(key==='/economy/shop')return {json:{balance:36,items:[chairs]}};
      if(key==='/economy/shop/sofa-left/buy'){
        assert.equal(request.postDataJSON().expectedPrice,10);redeemed=true;
        return {json:{balance:26,alreadyOwned:false,item:{...chairs,owned:true}}};
      }
      if(key==='/economy/inventory')return {json:{balance:26,items:[{...chairs,owned:true}]}};
    }});
    return;
  }
  const equipCalls=[];
  await check('owned-original-coat-equips-instead-of-buying-it-again',async(page,go)=>{
    await go('shop/index');
    await activate(page.getByText('衣服/外观',{exact:true}));
    await activate(page.getByText('装备原色',{exact:true}));
    await page.waitForLoadState();
    await page.locator('#buy-outfit-default').filter({hasText:'已装备'}).waitFor({timeout:3000});
    assert.deepEqual(equipCalls,['/economy/inventory/outfit-default/equip']);
    assert.ok(await page.locator('#buy-outfit-default').isDisabled());
    assert.equal(await page.locator('#buy-outfit-mint').isDisabled(),false);
  },{...size,intercept:(key,current,request)=>{
    if(request.method()==='POST')equipCalls.push(key);
    const restored=equipCalls.includes('/economy/inventory/outfit-default/equip');
    const items=['default','mint'].map((shade,i)=>({
      id:'outfit-'+shade,name:i?'薄荷绿':'原色',category:'outfit',price:0,owned:true,equipped:i?!restored:restored,
    }));
    if(key==='/economy/shop/outfit-default/buy')return {json:{alreadyOwned:true,balance:36,item:items[0]}};
    if(['/economy/shop','/economy/inventory','/economy/inventory/outfit-default/equip'].includes(key))return {json:{balance:36,items}};
  }});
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
