// Exercise a built offline edition. WebKit and Chromium use disposable profiles.
// Only the native share reply and page visibility transitions are simulated.
import { chromium, webkit } from 'playwright';
import { unsealArchive } from '../../packages/learning-core/protected-archive.ts';
import assert from 'node:assert/strict';
import { realpathSync, existsSync, createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve, join, sep } from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const output = realpathSync(fileURLToPath(new URL('../../tools/device-trial/output/', import.meta.url)));
const trial = process.argv[2];
assert.match(trial || '', /^trial-[a-zA-Z0-9_-]+$/, 'Supply the generated trial directory name');
const assets = realpathSync(join(output,trial,'assets'));
assert.equal(assets, join(output,trial,'assets'));
for (const file of ['index.html','offline-study.js','library.db']) assert.ok(existsSync(join(assets,file)));
const mime = {js:'text/javascript',html:'text/html',css:'text/css',png:'image/png',
  wasm:'application/wasm',json:'application/json',svg:'image/svg+xml'};
const server = createServer((req,res) => {
  try {
    const name = realpathSync(resolve(assets,'.'+decodeURIComponent(new URL(req.url,origin).pathname)));
    if (req.method==='GET' && req.headers.host===new URL(origin).host &&
        name.startsWith(assets+sep) && statSync(name).isFile()) {
      res.setHeader('Content-Type',mime[name.split('.').at(-1)] || 'application/octet-stream');
      createReadStream(name).on('error',()=>res.destroy()).pipe(res);
      return;
    }
  } catch { /* Missing or malformed asset paths are never served. */ }
  res.writeHead(404).end();
});

async function check(engine) {
  const browser = await engine.launch(engine === chromium && process.env.QA_CHROMIUM_EXECUTABLE ?
    {executablePath:process.env.QA_CHROMIUM_EXECUTABLE} : {});
  try {
    const page = await browser.newPage({viewport:{width:390,height:820},isMobile:true,hasTouch:true});
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      window.copies = [];
      window.copyNames = [];
      window.DevicePhotos = {saveStudy:(sealed,name)=>{
        window.copyNames.push(name);
        window.copies.push(sealed);
        return new Promise(resolve=>{window.ack = resolve});
      }};
    });
    const visibility = visible=>page.evaluate(show=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:!show});
      Object.defineProperty(document,'visibilityState',{configurable:true,value:show?'visible':'hidden'});
      document.dispatchEvent(new Event('visibilitychange'));
    },visible);
    const action = text=>page.getByText(text,{exact:true}).filter({visible:true});
    await page.goto(origin+'/index.html');
    await action('开始本机体验').click();
    await page.locator('#child-nickname input, input#child-nickname').fill('导出练习');
    await action('创建档案，开始冒险').click();
    // Exercise the actual bundled SQLite worker outside cross-origin isolation.
    // A working home screen does not prove that the ledger can be read.
    await page.locator('uni-tabbar').getByText('我的伙伴').click();
    await action('商城积分明细').click();
    await action('暂时没有积分变动。').waitFor();
    await page.locator('.checkin-row .btn').filter({hasText:/^\s*签到\s*$/}).click();
    await action('已签到').waitFor();
    await page.locator('.ledger-line').filter({hasText:'每日签到'}).waitFor();
    assert.equal(await page.locator('.ledger-line').count(),1);
    await page.locator('.ledger-content').filter({hasText:/余额\s*10\s*分/}).waitFor();
    console.log(engine.name(),'PASS empty and credited wallets using the installed worker');
    await page.locator('uni-tabbar').getByText('家长中心').click();
    await page.locator('.review-count select:visible').selectOption({index:9});
    await page.locator('.goal-save:visible').click();
    await page.getByText(/已保存 9 题/).first().waitFor();
    const fields = page.locator('.family-practice:visible input[type=password]');
    for (const i of [0,1]) await fields.nth(i).fill('sample-only-12345');
    await action('导出学习记录').click();
    await page.getByText(/复习上限 9 题/).first().waitFor();
    await action('确认导出').click();
    await page.waitForFunction(()=>window.copies.length===1);
    const retry = action('重新保存刚才的加密文件');
    // Cancellation arrives before the page returns to the foreground.
    await visibility(false);
    await page.evaluate(()=>window.ack('cancel'));
    await visibility(true);
    await action('已取消，原档案仍保留。').waitFor();
    // Uni input updates its native password controls asynchronously.
    await page.waitForFunction(()=>{
      const inputs = [...document.querySelectorAll('.family-practice input[type=password]')];
      return inputs.length===2 && inputs.every(input=>!input.value);
    },undefined,{timeout:2000});
    await retry.click();
    await page.waitForFunction(()=>window.copies.length===2);
    // Success arrives after the page has resumed.
    await visibility(false);
    await visibility(true);
    await page.evaluate(()=>window.ack('saved'));
    await action('系统已完成本次导出。').waitFor();
    assert.equal(await retry.count(),0);
    assert.ok(await page.evaluate(()=>window.copies.length===2 &&
      JSON.parse(window.copies[0]).format==='wordquest.secure.v2' && window.copies[0]===window.copies[1]));
    const exported=await page.evaluate(()=>({name:window.copyNames[0],repeat:window.copyNames[1],first:window.copies[0]}));
    assert.match(exported.name,/^WordQuest-study-\d{14}\.json$/);
    assert.equal(exported.repeat,exported.name);
    const plain=JSON.parse(await unsealArchive(exported.first,'sample-only-12345'));
    assert.equal(plain.format,'wordquest.review.v2');
    assert.equal(plain.reviewLimitPerDay,9);
    assert.equal(plain.nickname,'导出练习');
    assert.deepEqual(errors,[]);
    console.log(engine.name(),'PASS offline study plan, private filename and matching exported review settings');
    console.log(engine.name(),'PASS cancel in background, retry same sealed bytes, success in foreground');
  } finally {
    await browser.close();
  }
}

server.listen(0,'127.0.0.1');
await once(server,'listening');
const origin = 'http://127.0.0.1:'+server.address().port;
try {
  for (const engine of [chromium,webkit]) await check(engine);
} finally {
  server.close();
}
