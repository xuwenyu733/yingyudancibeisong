import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

const exact = name => ({ name, exact: true });
const publishPath = '/api/v1/designs/publish';
const savePath = '/api/v1/save';

function matches(request, method, path) {
  return request.method() === method && new URL(request.url()).pathname === path;
}

export async function checkRoomDesignSharing(browser, { pcUrl, mobileUrl, mobileDevice }) {
  const contexts = [];
  const suffix = randomBytes(3).toString('hex');

  async function open(base, mobile, name) {
    const context = await browser.newContext({
      ...(mobile ? mobileDevice : { viewport: { width: 1180, height: 760 } }),
      serviceWorkers: 'block', reducedMotion: 'reduce',
    });
    contexts.push(context);
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    const publishes = [];
    page.on('request', request => {
      if (matches(request, 'POST', publishPath)) publishes.push(request);
    });
    await page.goto(base);
    await page.getByText('本机体验', { exact: true }).first().click();
    await page.locator(mobile ? '#child-nickname input' : '#child-nickname').fill(name + suffix);
    await page.getByText(/创建档案，开始冒险/).click();
    await page.locator('[data-course-id="balcony-v1"]').waitFor();
    await page.goto(base + (mobile ? '/#/pages/pet/index' : '/partner'));
    const enter = mobile
      ? page.getByRole('button', { name: /进入学习小屋/ })
      : page.getByText('进入我的小屋', { exact: true });
    await enter.first().click();
    await page.frameLocator('iframe').last().locator('[data-room-action="friends"]').waitFor({ timeout: 40_000 });
    const room = page.frames().find(frame => frame.parentFrame() && new URL(frame.url()).searchParams.has('host'));
    assert(room, 'Protected room frame was not mounted');
    await room.waitForFunction(() => window.HamsterRoom?.getState().ready && !document.querySelector('#app').inert);
    return { page, room, publishes };
  }

  async function save({ page, room }) {
    const sofaPosition = () => room.evaluate(() => window.HamsterRoom.getLayout().furniture.sofa.position);
    const before = await sofaPosition();
    await room.getByRole('button', exact('装修')).click();
    await room.locator('[data-strip-sku="sofa"]').click();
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
    for (const [label, author, reader] of [['PC', pc, h5], ['H5', h5, pc]]) {
      const baseline = author.publishes.length;
      const layout = await save(author);
      assert.equal(author.publishes.length, baseline, 'Normal save published a design');
      const share = await openDesign(author);
      await share.getByText('尚未生成', { exact: true }).waitFor();
      assert.equal(author.publishes.length, baseline, 'Opening the share dialog published a design');
      const publication = author.page.waitForResponse(response => matches(response.request(), 'POST', publishPath));
      await share.getByRole('button', exact('发布 / 更新装修码')).click();
      const response = await publication;
      assert(response.ok(), 'Explicit publication failed with HTTP ' + response.status());
      const published = await response.json();
      assert.match(published.code, /^\d{4}$/);
      await share.getByText(published.code, { exact: true }).waitFor();
      await share.getByRole('button', exact('关闭装修码')).click();
      assert.equal(await author.room.evaluate(() => document.activeElement?.dataset.roomAction), 'more');
      assert.equal(author.publishes.length, baseline + 1);
      const after = await save(author);
      assert.notDeepEqual(after, layout);
      assert.equal(author.publishes.length, baseline + 1, 'Saving again changed the published design');
      const lookup = await openDesign(reader);
      await lookup.getByRole('button', exact('输入装修码')).click();
      await lookup.getByRole('textbox', exact('4位装修码')).fill(published.code);
      const fetchDesign = reader.page.waitForResponse(entry => matches(entry.request(), 'GET', '/api/v1/designs/' + published.code));
      await lookup.getByRole('button', exact('查看装修')).click();
      const result = await fetchDesign;
      assert(result.ok(), 'Second account could not read the explicitly published design');
      assert.equal((await result.json()).revision, published.revision);
      await lookup.getByText(/请核对后确认复制/).waitFor();
      await lookup.getByRole('button', exact('关闭装修码')).click();
      console.log(label + ': normal save sent zero publish requests, explicit share sent one, and the other account previewed the unchanged revision.');
    }
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
}
