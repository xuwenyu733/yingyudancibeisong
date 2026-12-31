import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

const exact = name => ({ name, exact: true });
const publishPath = '/api/v1/designs/publish';
const savePath = '/api/v1/save';

function matches(request, method, path) {
  return request.method() === method && new URL(request.url()).pathname === path;
}

async function waitForRoom(page, room, label) {
  await page.bringToFront();
  try {
    await room.waitForFunction(() => {
      const app = document.getElementById('app');
      return window.HamsterRoom?.getState().ready && app && !app.inert;
    }, undefined, { polling: 100, timeout: 40_000 });
  } catch (error) {
    const state = await room.evaluate(() => ({
      visibility: document.visibilityState,
      appInert: document.getElementById('app')?.inert,
      roomLifecycle: document.querySelector('canvas[data-room-control="room"]')?.dataset.lifecycle,
      portraitGate: document.documentElement.dataset.roomPortrait,
      sync: document.getElementById('database-sync-status')?.dataset.state,
      message: document.querySelector('.room-entry-message, .room-graphics-recovery')?.textContent?.slice(0, 200),
    })).catch(() => null);
    throw new Error(label + ' room did not become interactive: ' + JSON.stringify(state), { cause: error });
  }
}

async function checkSmallShop({page,room}) {
  const original = page.viewportSize();
  await waitForRoom(page, room, 'H5 shop');
  try {
    await page.setViewportSize({width:320,height:568});
    await room.getByRole('button',exact('商店')).first().tap();
    await room.locator('[data-shop-tab="furniture"]').tap();
    const card = room.locator('.room-shop__panel:visible .room-shop__card:visible').first();
    const price = card.locator('.room-shop__buy');
    await price.waitFor();
    assert.equal(await price.evaluate(button => {
      const range = document.createRange();
      range.selectNodeContents(button);
      return range.getClientRects().length === 1 && button.scrollWidth <= button.clientWidth + 1;
    }), true, 'Price or action wraps or overflows a narrow shop card');
    assert.ok((await card.locator('.room-shop__product-art').boundingBox()).height >= 80);
    await page.setViewportSize({width:568,height:320});
    await room.locator('[data-shop-tab="storage"]').tap();
    const empty = room.locator('.room-shop__panel:visible .room-shop__storage-empty');
    await empty.waitFor();
    assert.match(await empty.innerText(),/屋内家具/);
    const box = await empty.boundingBox();
    assert.ok(box.height > 0 && box.y >= 0 && box.y+box.height <= 320, 'Storage guidance is not visible');
    await room.getByRole('button',exact('关闭商店')).tap();
    await room.locator('.room-shop__body').waitFor({state:'hidden'});
  } finally {
    await page.setViewportSize(original);
  }
}

export async function checkRoomDesignSharing(browser, { pcUrl, mobileUrl, mobileDevice }) {
  const contexts = [];
  const suffix = randomBytes(3).toString('hex');

  async function open(base, mobile, name) {
    // Exercise the automatic nighttime sofa routine on PC and daylight on
    // mobile, independent of the runner's timezone. Don't change ticket time.
    const offset=(new Date().getUTCHours()-(mobile?14:2)+36)%24-12;
    const timezoneId='Etc/GMT'+(offset>0?'+':'')+offset;
    const context = await browser.newContext({
      ...(mobile ? mobileDevice : { viewport: { width: 1180, height: 760 } }),
      serviceWorkers: 'block', reducedMotion: 'reduce', timezoneId,
    });
    contexts.push(context);
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    const publishes = [];
    page.on('request', request => {
      if (matches(request, 'POST', publishPath)) publishes.push(request);
    });
    const api='http://127.0.0.1:'+Number(process.env.QA_LEARNING_PORT||3023)+'/api';
    const username='qa-'+randomBytes(9).toString('hex'),password=randomBytes(18).toString('hex');
    const signup=await context.request.post(api+'/auth/family/register',{data:{username,password,guardianConsent:'children-v1'}});
    assert.equal(signup.status(),201,'Expected a fresh family for the room sharing journey');
    const {token}=await signup.json();
    await page.goto(base);
    const fields=page.locator('.family-form input:visible');
    await fields.nth(0).fill(username);
    await fields.nth(1).fill(password);
    await page.getByText('进入学习',{exact:true}).first().click();
    await page.locator(mobile ? '#child-nickname input' : '#child-nickname').fill(name + suffix);
    const created=page.waitForResponse(r=>matches(r.request(),'POST','/api/children')&&r.ok());
    await page.getByText(/创建档案，开始冒险/).click();
    const {id:childId}=await (await created).json();
    const guardian=async data=>{
      const res=await context.request.post(api+'/auth/guardian/room',{
        data:{username,password,childId,...data},headers:{Authorization:'Bearer '+token},
      });
      assert.equal(res.status(),201,'Room policy lookup failed');
      return res.json();
    };
    assert.equal((await guardian({})).sharingEnabled,false);
    assert.equal((await guardian({sharingEnabled:true})).sharingEnabled,true);
    await page.getByText('我的伙伴', { exact: true }).filter({ visible: true }).first().waitFor();
    await page.goto(base + (mobile ? '/#/pages/pet/index' : '/partner'));
    const enter = mobile
      ? page.getByRole('button', { name: /进入学习小屋/ })
      : page.getByText('进入我的小屋', { exact: true });
    await enter.first().click();
    // A protected entry can show a recoverable graphics message before the
    // toolbar exists. Capture the room lifecycle instead of timing out on it.
    const frame = await page.locator('iframe').last().elementHandle({ timeout: 40_000 });
    const room = await frame.contentFrame();
    assert(room, 'Protected room frame was not mounted');
    await room.waitForURL(url => url.searchParams.has('host'), { waitUntil: 'commit', timeout: 40_000 });
    await waitForRoom(page, room, mobile ? 'H5' : 'PC');
    await room.locator('[data-room-action="friends"]').waitFor({ timeout: 40_000 });
    const identity=await room.evaluate(()=>window.HamsterRoom.getSocialIdentity());
    assert.match(identity.name,/^森林伙伴[A-F0-9]{4}$/);
    assert.notEqual(identity.name,name+suffix);
    return {page,room,publishes,identity};
  }

  async function save({ page, room }) {
    const sofaPosition = () => room.evaluate(() => window.HamsterRoom.getLayout().furniture.sofa.position);
    const before = await sofaPosition();
    await room.getByRole('button', exact('装修')).click();
    await room.waitForFunction(()=>{
      const state=window.HamsterRoom?.getState();
      return state?.decoration && state.petState==='idle' && !state.seatId;
    },undefined,{polling:100});
    await room.locator('[data-strip-sku="sofa"]').click();
    const panelToggle = room.locator('[data-room-control="toggle-decoration-panel"]');
    if (await panelToggle.getAttribute('aria-expanded')==='false') await panelToggle.click();
    const groupTools = room.locator('.studio-group-tools');
    if (!(await groupTools.evaluate(details => details.open))) {
      await groupTools.locator('summary').click();
    }
    await room.getByRole('button', exact('向前微调')).click();
    const saved = page.waitForResponse(response => matches(response.request(), 'PUT', savePath) && response.ok());
    await room.getByRole('button', exact('完成保存')).click();
    await saved;
    await room.locator('[data-room-control="decoration-panel"]').waitFor({ state: 'hidden' });
    assert.notDeepEqual(await sofaPosition(), before);
    assert.equal(await room.locator('.design-overlay').isVisible(), false, 'Normal save opened a share dialog');
    return sofaPosition();
  }

  async function openDesign({ room }) {
    await room.getByRole('button', exact('更多小屋功能')).click();
    await room.locator('.room-mobile-more').getByRole('button', exact('装修码')).click();
    return room.getByRole('dialog', exact('装修码分享与复制'));
  }

  try {
    const pc = await open(pcUrl, false, '装修电脑');
    const h5 = await open(mobileUrl, true, '装修手机');
    await checkSmallShop(h5);
    async function openFriends(actor) {
      await waitForRoom(actor.page,actor.room,'Friends');
      await actor.room.evaluate(()=>{window.HamsterRoom.openFriends();});
      const dialog=actor.room.getByRole('dialog', exact('朋友和聊天'));
      await dialog.waitFor();
      return dialog;
    }
    const request=await openFriends(pc);
    await request.getByRole('textbox',exact('朋友的账号ID')).fill(h5.identity.publicId);
    await request.getByRole('button',exact('搜索ID')).click();
    const pending=pc.page.waitForResponse(r=>matches(r.request(),'POST','/api/v1/social/request')&&r.ok());
    await request.getByRole('button',exact('添加朋友')).click();
    await pending;
    await request.getByRole('button',exact('关闭')).click();
    const incoming=await openFriends(h5);
    const accepted=h5.page.waitForResponse(r=>matches(r.request(),'POST','/api/v1/social/respond')&&r.ok());
    await incoming.getByRole('button',exact('同意')).click();
    await accepted;
    await incoming.getByRole('button',exact('关闭')).click();
    for (const [label, author, reader] of [['PC', pc, h5], ['H5', h5, pc]]) {
      await waitForRoom(author.page, author.room, label);
      const baseline = author.publishes.length;
      const layout = await save(author);
      assert.equal(author.publishes.length, baseline, 'Normal save published a design');
      const share = await openDesign(author);
      await share.getByText('尚未生成', { exact: true }).waitFor();
      await share.getByText(/对外署名 森林伙伴/).waitFor();
      await share.getByText(/只有持码的当前好友/).waitFor();
      const names=share.getByRole('checkbox',exact('附上这层的名字'));
      const drawings=share.getByRole('checkbox',exact('附上墙面和家具上的手绘'));
      assert.equal(await names.isChecked(),false);
      assert.equal(await drawings.isChecked(),false);
      if(label==='H5')await names.check();
      assert.equal(author.publishes.length, baseline, 'Opening the share dialog published a design');
      const publication = author.page.waitForResponse(response => matches(response.request(), 'POST', publishPath));
      await share.getByRole('button', exact('发布 / 更新装修码')).click();
      const response = await publication;
      assert(response.ok(), 'Explicit publication failed with HTTP ' + response.status());
      const published = await response.json();
      const choices=response.request().postDataJSON();
      assert.equal(choices.includeRoomName,label==='H5');
      assert.equal(choices.includeDrawings,false);
      assert(Number.isSafeInteger(choices.expectedRevision));
      assert.match(published.code, /^\d{4}$/);
      await share.getByText(published.code, { exact: true }).waitFor();
      assert.equal(await names.isChecked(),false,'sharing choices do not carry over');
      await share.getByRole('button', exact('关闭装修码')).click();
      assert.equal(await author.room.evaluate(() => document.activeElement?.dataset.roomAction), 'more');
      assert.equal(author.publishes.length, baseline + 1);
      const after = await save(author);
      assert.notDeepEqual(after, layout);
      assert.equal(author.publishes.length, baseline + 1, 'Saving again changed the published design');
      await waitForRoom(reader.page, reader.room, label === 'PC' ? 'H5' : 'PC');
      const lookup = await openDesign(reader);
      await lookup.getByRole('button', exact('输入装修码')).click();
      await lookup.getByRole('textbox', exact('4位装修码')).fill(published.code);
      const fetchDesign = reader.page.waitForResponse(entry => matches(entry.request(), 'GET', '/api/v1/designs/' + published.code));
      await lookup.getByRole('button', exact('查看装修')).click();
      const result = await fetchDesign;
      assert(result.ok(), 'Second account could not read the explicitly published design');
      const shared=await result.json();
      assert.equal(shared.revision,published.revision);
      assert.equal(shared.authorName,author.identity.name);
      assert.equal(shared.snapshot.companion.wallDrawing,null);
      assert.equal(shared.snapshot.name,label==='PC'?'小屋布置':published.name);
      if(label==='H5')assert.notEqual(shared.snapshot.name,'小屋布置');
      assert(!JSON.stringify(shared).includes(suffix+' · '));
      await lookup.getByText(/请核对后确认复制/).waitFor();
      await lookup.getByRole('button', exact('关闭装修码')).click();
      await waitForRoom(author.page,author.room,label);
      const removal=await openDesign(author);
      author.page.once('dialog',dialog=>dialog.accept());
      const revoked=author.page.waitForResponse(r=>matches(r.request(),'POST','/api/v1/designs/revoke'));
      await removal.getByRole('button',exact('撤回本层装修码')).click();
      assert((await revoked).ok());
      await removal.getByText(/已撤回本层装修码/).waitFor();
      await removal.getByRole('button',exact('关闭装修码')).click();
      await waitForRoom(reader.page,reader.room,'previous reader');
      const previous=await openDesign(reader);
      await previous.getByRole('button',exact('输入装修码')).click();
      await previous.getByRole('textbox',exact('4位装修码')).fill(published.code);
      const refused=reader.page.waitForResponse(r=>matches(r.request(),'GET','/api/v1/designs/'+published.code));
      await previous.getByRole('button',exact('查看装修')).click();
      assert.equal((await refused).status(),404);
      await previous.getByText(/没有可用的装修码/).waitFor();
      await previous.getByRole('button',exact('关闭装修码')).click();
      console.log(label + ': normal save sent zero publish requests, explicit share sent one, and the friend previewed the unchanged revision. The revoked code was refused.');
    }
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
}
