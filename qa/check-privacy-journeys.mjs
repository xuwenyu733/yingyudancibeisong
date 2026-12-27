import { randomBytes, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { join } from 'node:path';

// Always launched by the checked, isolated journey harness. No external accounts.
export async function checkPrivacyJourneys(browser,{pcUrl,mobileUrl,mobileDevice}) {
  for (const mobile of [false,true]) {
    const mark=mobile?'H5':'PC';
    const ctx=await browser.newContext(mobile?mobileDevice:{viewport:{width:1300,height:850}});
    const page=await ctx.newPage();
    page.setDefaultTimeout(15000);
    const text=t=>page.getByText(t,{exact:true}).filter({visible:true}).first();
    const click=t=>text(t).click();
    const snap=async name=>{
      if(process.env.QA_PRIVACY_EVIDENCE)await page.screenshot({path:join(process.env.QA_PRIVACY_EVIDENCE,mark+'-'+name+'.png')});
    };
    const account='qa'+randomBytes(6).toString('hex'),password=randomUUID();
    const field=key=>page.locator(key+(mobile?' input':'')).filter({visible:true}).first();
    const details=async()=>{
      await field('.privacy-body .guardian-account').fill(account);
      await field('.privacy-body .guardian-password').fill(password);
    };
    const createProfile=async nickname=>{
      await field('#child-nickname').fill(nickname);
      await click('创建档案，开始冒险');
      await page.getByText(nickname).first().waitFor();
      await click('家长入口');
      await text('每日新词目标').waitFor();
    };
    const errors=[];
    page.on('pageerror',e=>errors.push(e.name));
    try {
      await page.goto(mobile?mobileUrl:pcUrl);
      await click('本机体验');
      await createProfile('独立体验');
      await click('退出登录');
      await click('清除本机体验身份并退出');
      await text('本机体验').waitFor();
      await page.reload({waitUntil:'domcontentloaded'});
      await click('本机体验');
      await field('#child-nickname').waitFor();
      assert(!(await page.locator('body').innerText()).includes('独立体验'));
      console.log(mark,'shared browser explicit cleanup starts a blank trial');
      await createProfile('独立演示');
      await click('退出登录');
      await click('清除本机体验身份并退出');
      await click(mobile?'创建家庭账号':'首次使用，创建家庭账号');
      await page.locator('.family-form input:visible').nth(0).fill(account);
      await page.locator('.family-form input:visible').nth(1).fill(password);
      assert(await text('创建家庭并开始').isDisabled());
      await click('查看儿童个人信息保护规则');
      await snap('notice');
      await page.locator('.guardian-consent:visible').first().click();
      await click('创建家庭并开始');
      await createProfile('测试小禾');
      await page.locator('[aria-label="增加一个新词"]:visible').first().click();
      await click('保存目标');
      await text('请家长确认').waitFor();
      await snap('unlock');
      await click('取消');
      await page.locator('.guardian-verify:visible').waitFor({state:'hidden'});
      await click('保存目标');
      await details();
      await click('确认并继续');
      await page.getByText(/每日目标已更新/).first().waitFor();
      await click('结束家长验证');
      // Inject two displaced answer copies into this disposable browser only.
      const displaced=await page.evaluate(()=>{
        const key=Object.keys(localStorage).find(k=>k.startsWith('wq-practice-child:'));
        if(!key)throw Error('Missing current child selection');
        const id=localStorage.getItem(key), account=key.split(':')[1];
        const store=(which,title)=>{
          const item='wq-practice-conflict:'+account+':'+which+':demo';
          localStorage.setItem(item,JSON.stringify({sessionId:'demo',childId:which,answers:[{answer:'apple'}],title,writtenAt:Date.now()}));
          return item;
        };
        return [store(id,'本次练习副本'),store('sibling','其他档案副本')];
      });
      await click('隐私与数据管理');
      await page.getByText(/确认时间/).first().waitFor();
      await snap('privacy');
      await page.getByText(/本次练习副本/).first().click();
      await page.getByText(/原回答.*apple/).first().waitFor();
      assert.equal(await page.getByText(/其他档案副本/).count(),0);
      await click('收起原回答');
      await click('删除孩子档案 · 测试小禾');
      await field('.erase-phrase').fill('删除孩子档案');
      await details();
      await click('取消');
      await click('隐私与数据管理');
      await page.getByText(/确认时间/).first().waitFor();
      await click('删除孩子档案 · 测试小禾');
      await page.getByText(/清除范围包含.*进度冲突副本/).first().waitFor();
      assert.equal(await field('.guardian-password').inputValue(),'');
      await field('.erase-phrase').fill('删除孩子档案');
      await details();
      await page.locator('.privacy-body .privacy-danger:visible').click();
      await text('进入学习').waitFor();
      assert.deepEqual(await page.evaluate(keys=>keys.map(k=>!!localStorage.getItem(k)),displaced),[false,true]);
      console.log(mark,'archived answers visible only for the active child, deletion scoped to this child');
      await page.locator('.family-form input:visible').nth(0).fill(account);
      await page.locator('.family-form input:visible').nth(1).fill(password);
      await click('进入学习');
      await field('#child-nickname').waitFor();
      await createProfile('注销核对');
      await click('隐私与数据管理');
      await page.getByText(/确认时间/).first().waitFor();
      await click('撤回同意并注销家庭账号');
      await field('.erase-phrase').fill('注销家庭账号');
      await details();
      await page.locator('.privacy-body .privacy-danger:visible').click();
      await text('进入学习').waitFor();
      assert.deepEqual(errors,[]);
      console.log(mark,'explicit consent, cancel, unlock, update, lock, child removal with room confirmation, re-login and family removal passed');
    } catch(e) {
      // Never retain a screenshot containing account fields from an error path.
      console.error(mark,'privacy journey stopped on',page.url().split('?')[0],e.message.split('\n')[0]);
      throw e;
    } finally {await ctx.close();}
  }
}
