import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, readFile, stat, writeFile, rm } from 'node:fs/promises';
import { createServer, request as forwardHttp } from 'node:http';
import { resolve, extname, sep, join } from 'node:path';
import { createOfflineAudio } from '../packages/offline-audio/serve.mjs';
import { chromium, devices, webkit } from 'playwright';
import { createAppServer } from '../pet-house/backend/server/server.mjs';
import { loadConfig } from '../pet-house/backend/server/config.mjs';
import { checkPrivacyJourneys } from './check-privacy-journeys.mjs';
import { checkFamilyContinuity } from './check-family-continuity.mjs';
import { checkRoomDesignSharing } from './check-room-design-sharing.mjs';

const root = process.cwd();
const useWebKit = process.env.QA_JOURNEY_ENGINE === 'webkit';
const mobileDevice = devices[useWebKit ? 'iPhone 13' : 'Pixel 7'];
const backend = resolve(process.env.QA_LEARNING_RUNTIME || 'backend-English');
const sqliteName = '.browser-quality-' + randomUUID() + '.db';
const sqlite = resolve(backend, 'prisma', sqliteName);
const apiPort = Number(process.env.QA_LEARNING_PORT || 3023);
const apiBase = 'http://127.0.0.1:' + apiPort + '/api';
const onlyFamily = process.env.QA_FAMILY_ONLY === '1';
const proxyLearning = useWebKit || onlyFamily;
const checkpointNetwork = { reachable: true, failuresLeft: 0, blockFinal: false, completions: 0 };
const learningPort = proxyLearning ? Number(process.env.QA_LEARNING_BACKEND_PORT || apiPort + 1) : apiPort;
const directApi = 'http://127.0.0.1:' + learningPort + '/api';
let pcUrl, mobileUrl;
let blockedPreviewOrigin = '';
const roomPort = Number(process.env.QA_ROOM_PORT || 8957);
const roomUrl = 'http://127.0.0.1:' + roomPort;
const contentTypes = {
  '.html':'text/html', '.js':'text/javascript', '.mjs':'text/javascript', '.json':'application/json',
  '.css':'text/css', '.webp':'image/webp', '.png':'image/png', '.jpg':'image/jpeg', '.svg':'image/svg+xml',
  '.mp3':'audio/mpeg', '.woff2':'font/woff2',
};

// Fail before opening a browser, provisioning fixtures or sending credentials.
// The playable build can coexist with the test build on the same machine.
async function verifyJourneyTargets(directory, label) {
  const assets = resolve(root, directory, 'assets');
  const required = new Set([apiBase, roomUrl]);
  for (const name of await readdir(assets, { recursive: true })) {
    if (!/\.m?js$/.test(name)) continue;
    const body = await readFile(join(assets, name), 'utf8');
    for (const endpoint of required) {
      if (['/', '"', "'", '`'].some(end => body.includes(endpoint + end))) required.delete(endpoint);
    }
    if (!required.size) return;
  }
  throw new Error(label + ' build must target the isolated listeners. Rebuild with VITE_API_BASE=' + apiBase +
    ' VITE_ROOM_URL=' + roomUrl + '/ VITE_ROOM_API_BASE=' + roomUrl + ' and check QA_' + label + '_DIST.');
}

function preview(directory) {
  const base = resolve(root, directory);
  const server = createServer(async (req, res) => {
    try {
      if (blockedPreviewOrigin && blockedPreviewOrigin === 'http://' + req.headers.host) {
        req.socket.destroy();
        return;
      }
      const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
      let path = resolve(base, '.' + pathname);
      if (path !== base && !path.startsWith(base + sep)) {
        res.writeHead(403).end(); return;
      }
      let file = await stat(path).catch(() => null);
      if (!file?.isFile()) {
        if (extname(pathname) && pathname !== '/') { res.writeHead(404).end(); return; }
        path = join(base, 'index.html');
        file = await stat(path);
      }
      const headers = { 'Content-Type': contentTypes[extname(path)] || 'application/octet-stream', 'Content-Length': file.size };
      res.writeHead(200, headers);
      if (req.method === 'HEAD') res.end();
      else createReadStream(path).pipe(res);
    } catch { res.writeHead(404).end(); }
  });
  return new Promise((accept,reject) => { server.once('error', reject); server.listen(0,'127.0.0.1', () => accept(server)); });
}

// newPage has no navigation timeout. A lost WebKit content process must
// fail the run so its isolated servers and database can be released.
async function openJourneyPage(context) {
  if (!useWebKit) return context.newPage();
  let timer;
  try {
    return await Promise.race([
      context.newPage(),
      new Promise((_,reject) => {
        timer=setTimeout(()=>reject(new Error('WebKit did not create a new page in 45 seconds')),45_000);
      }),
    ]);
  } finally { clearTimeout(timer); }
}

async function closeContext(context) {
  if (!useWebKit) return context.close();
  let timer;
  try {
    await Promise.race([
      context.close(),
      new Promise(resolve => { timer = setTimeout(resolve,3000); }),
    ]);
  } finally { clearTimeout(timer); }
}

async function checkListenerIsolation() {
  const ports=new Set([apiPort,learningPort,roomPort]);
  if (localVoice) ports.add(localVoice);
  if (ports.size!==(proxyLearning?3:2)+(localVoice?1:0) || [...ports].some(port=>!Number.isInteger(port)||port<1025||port>65535)) {
    throw new Error('Each test listener requires its own valid loopback port.');
  }
  const probes=[];
  try {
    for(const port of ports) {
      const test=createServer();
      await new Promise((accept,reject)=>{
        test.once('error',()=>reject(new Error('QA port '+port+' is in use. Select isolated QA ports.')));
        test.listen(port,'127.0.0.1',accept);
      });
      probes.push(test);
    }
  } finally {
    await Promise.all(probes.map(server=>new Promise(done=>server.close(done))));
  }
}

async function waitForHealth(child) {
  for (let attempt = 0; attempt < 240 && child.exitCode === null; attempt++) {
    const response = await fetch(directApi + '/ready').catch(() => null);
    if (response?.ok) return;
    await new Promise(ready => setTimeout(ready, 125));
  }
  throw new Error('学习后端未能就绪');
}

async function request(path, data, token, expected = data === undefined ? 200 : 201, grant) {
  if (path === '/auth/family/register') data = {...data,guardianConsent:'children-v1'};
  const response = await fetch(directApi + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { ...(data === undefined ? {} : { 'Content-Type':'application/json' }),
      ...(token ? { Authorization:'Bearer ' + token } : {}), ...(grant ? {'X-Guardian-Grant':grant} : {}) },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  assert.equal(response.status, expected, path + ': ' + await response.clone().text());
  return response.json();
}

async function checkNativeInputName(page, selector, expected, description) {
  await page.locator(selector).focus();
  const cdp=await page.context().newCDPSession(page);
  try {
    const {root}=await cdp.send('DOM.getDocument');
    const {nodeId}=await cdp.send('DOM.querySelector',{nodeId:root.nodeId,selector});
    assert(nodeId,'Native input not found for '+expected);
    const {nodes}=await cdp.send('Accessibility.getPartialAXTree',{nodeId,fetchRelatives:false});
    const input=nodes.find(node=>node.properties?.some(property=>property.name==='focused'&&property.value.value===true));
    assert.equal(input?.name?.value,expected,'Accessible name of focused native input');
    assert.equal(input?.role?.value,'textbox');
    if(description)assert.equal(input?.description?.value,description);
  } finally {await cdp.detach();}
}

async function checkEntryWithStaleChild(browser, mobile, entry, {token, accountId, childId}) {
  const origin = mobile ? mobileUrl : pcUrl;
  const label = mobile ? 'H5' : 'PC';
  const context = await browser.newContext(mobile ? mobileDevice : {viewport:{width:1440,height:900}});
  try {
    await context.addInitScript(({ origin, token, accountId }) => {
      if (location.origin !== origin) return;
      localStorage.setItem('wq_token', token);
      localStorage.setItem('wq-practice-child:' + accountId, 'already-removed-child');
    }, { origin, token, accountId });
    const page = await openJourneyPage(context);
    const read = page.waitForResponse(response =>
      response.url() === apiBase + entry.endpoint && response.request().method() === 'GET');
    await page.goto(origin + (mobile ? '/#/pages/' + entry.mobile : '/' + entry.pc));
    const response = await read;
    assert.equal(response.status(), 200, label + ' must repair the old selection before loading ' + entry.pc + '.');
    assert.equal(response.request().headers()['x-learning-child'], entry.familyScoped ? undefined : childId);
    if (entry.text) await page.getByText(entry.text, { exact:true }).first().waitFor();
    if (!entry.familyScoped) {
      assert.equal(await page.evaluate(account => localStorage.getItem('wq-practice-child:' + account), accountId), childId);
    }
    console.log(label + ' loaded ' + entry.pc + ' directly with a stale child cached.');
  } finally { await closeContext(context); }
}

async function checkStaleChildEntries(includePc) {
  const {token} = await request('/auth/family/register', {
    username:'qa-' + randomBytes(7).toString('hex'), password:randomUUID(),
  });
  const child = await request('/children', { nickname:'恢复后的孩子', grade:2, textbookId:'original-g2-home-v1' }, token);
  const accountId = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString()).sub;
  const fixture = { token, accountId, childId:child.id };
  const entries = [
    { pc:'parent', mobile:'parent/index', endpoint:'/reports/weekly', text:'这一周的学习足迹' },
    { pc:'report', mobile:'report/index', endpoint:'/reports/weekly', text:'恢复后的孩子的学习周报' },
    { pc:'home?section=review', mobile:'home/index?section=review', endpoint:'/wrong-words' },
    { pc:'home', mobile:'home/index', endpoint:'/reports/weekly' },
    { pc:'home?section=units', mobile:'home/index?section=units', endpoint:'/study/today' },
    { pc:'home', mobile:'home/index', endpoint:'/textbooks' },
  ];
  const failures = [];
  for (const mobile of includePc ? [false, true] : [true]) {
    for (const entry of entries) {
      try { await checkEntryWithStaleChild(browser, mobile, entry, fixture); }
      catch (error) { failures.push(error); }
    }
    await rotateWindowsWebKit();
  }
  if (failures.length) throw new AggregateError(failures,'Direct entries with a stale child cached failed.');
}

async function chooseExperienceAnswer(page, word, {wrong = false} = {}) {
  const byText = label => page.getByText(label, {exact:true});
  if (word.exercise === 'listen') await byText('听发音').click();
  if (word.exercise === 'write' || word.exercise === 'context') {
    await page.locator('.write-box input').fill(wrong ? 'intentionallywrong' : word.spelling);
    await byText('提交').click();
    return;
  }
  const value = word.exercise === 'spell' ? word.spelling : word.meaning;
  const suffix = [...value].map(ch=>'\\u{'+ch.codePointAt(0).toString(16)+'}').join('');
  const option = new RegExp('(?:^|[^\\p{L}\\p{N}])'+suffix+'\\s*$','u');
  const choices = page.locator('.choice:not([disabled]):not([aria-disabled="true"])');
  const exact = page.locator('.choice > :last-child').filter({hasText:option}).locator('..');
  if (!wrong) {
    await choices.and(exact).click();
    return;
  }
  await choices.first().waitFor();
  const labels = await choices.evaluateAll(buttons=>buttons.map(button=>button.lastElementChild?.textContent || ''));
  const alternative = labels.findIndex(label=>label.trim() && !option.test(label));
  assert(alternative>=0,'The fixture needs a distractor.');
  await choices.nth(alternative).click();
}

async function enterHouseTasks(page) {
  await page.getByText('我的伙伴',{exact:true}).filter({visible:true}).first().click();
  await page.locator('.task-entry:visible').first().click();
  await page.getByText('主题课包',{exact:true}).filter({visible:true}).first().waitFor();
}

async function checkLearningExperience(browser, includePc) {
  const family = await request('/auth/family/register', {
    username:'qa-' + randomBytes(7).toString('hex'), password:randomUUID(),
  });
  const account = JSON.parse(Buffer.from(family.token.split('.')[0], 'base64url').toString()).sub;
  const samples = [
    {grade:1, course:'balcony-v1', choices:['garden-v1','balcony-v1'], spellings:['water','seed','leaf']},
    {grade:5, course:'garden-to-kitchen-v1', choices:['garden-to-kitchen-v1','plant-notes-v1'], spellings:['strawberry','leaf','grow']},
    {grade:8, course:'plant-evidence-v1', choices:['science-v1','plant-evidence-v1'], spellings:['compare','evidence','explain']},
  ];
  // Use a separate child for each actual run so each has the same fresh exercise progression.
  for (const mobile of includePc ? [false,true] : [true]) {
    const origin=mobile ? mobileUrl : pcUrl;
    const label=mobile ? 'H5' : 'PC';
    for (const sample of samples) {
      const child = await request('/children', {
        nickname:'主题体验'+sample.grade, grade:sample.grade, textbookId:'demo-g'+sample.grade+'a',
      }, family.token);
      const context = await browser.newContext(mobile ? mobileDevice : {viewport:{width:1440,height:900}});
      try {
        await context.addInitScript(({origin,token,key,childId})=>{
          if (location.origin!==origin || localStorage.getItem('wq_token')) return;
          localStorage.setItem('wq_token',token);
          localStorage.setItem(key,childId);
        },{origin,token:family.token,key:'wq-practice-child:'+account,childId:child.id});
        const page=await openJourneyPage(context);
        page.setDefaultTimeout(15000);
        const byText=label=>page.getByText(label,{exact:true});
        await page.goto(origin+(mobile?'/?sample=1#/pages/home/index':'/home'));
        await enterHouseTasks(page);
        const pack=page.locator('[data-course-id="'+sample.course+'"]');
        await pack.waitFor();
        assert.deepEqual(await page.locator('[data-course-id]').evaluateAll(rows=>rows.map(row=>row.getAttribute('data-course-id'))),sample.choices);
        const started=[];
        page.on('request',req=>{if(req.url()===apiBase+'/study/practice'&&req.method()==='POST')started.push(req);});
        const prepared=page.waitForResponse(response=>response.url()===apiBase+'/study/practice' && response.ok());
        if(sample.grade===1) await pack.getByText('准备离线课',{exact:true}).click();
        else await pack.getByText('开始本课',{exact:true}).evaluate(button=>{button.click();button.click();});
        const packet=await (await prepared).json();
        assert.equal(packet.childId,child.id);
        assert.deepEqual(packet.words.map(word=>word.spelling),sample.spellings);
        if (sample.grade===1) {
          await pack.getByText('进入离线课',{exact:true}).click();
          await chooseExperienceAnswer(page,packet.words[0],{wrong:true});
          await byText('下一题').click();
          const draftState=()=>page.evaluate(sessionId=>Object.keys(localStorage)
            .filter(key=>key.startsWith('wq-practice-v1:')&&!key.includes(':course:'))
            .map(key=>JSON.parse(localStorage.getItem(key))).filter(item=>item.sessionId===sessionId)
            .map(item=>({cursor:item.cursor,steps:item.steps?.length})),packet.sessionId);
          assert.deepEqual(await draftState(),[{cursor:1,steps:4}]);
          if(!useWebKit) {
            await context.setOffline(true);
            try {
              await page.reload({waitUntil:'domcontentloaded'});
              // One additional local recheck, still three original questions.
              await byText('第 2 / 3 题').waitFor().catch(async error=>{
                console.error(label,'offline reload',page.url(),(await page.locator('body').innerText()).slice(0,500),await draftState());
                throw error;
              });
              await chooseExperienceAnswer(page,packet.words[1]);
              await byText('下一题').click();
            } finally {await context.setOffline(false);}
          } else {
            await chooseExperienceAnswer(page,packet.words[1]);
            await byText('下一题').click();
          }
          await chooseExperienceAnswer(page,packet.words[2]);
          await byText('下一题').click();
          await page.getByText(/再试一次/).first().waitFor();
          await chooseExperienceAnswer(page,{...packet.words[0], exercise:'spell'});
          await byText('这次从选项里认对了').waitFor();
          await byText('已答 3 / 3 题').waitFor();
          const settled=page.waitForResponse(response=>response.url()===apiBase+'/study/sessions' && response.ok());
          await byText('完成练习').click();
          const receipt=await (await settled).json();
          assert.equal(receipt.correct,2);
          assert(receipt.nextReview?.day && receipt.nextReview.count > 0);
          await byText('答对 2 / 3').waitFor();
          await page.getByText(/再试时从选项里认对 1 词/).waitFor();
          assert.equal(await page.getByText(/再试时自己改对/).count(),0);
          await byText('去小屋给小苗浇水').waitFor();
          const history=page.url();
          await page.reload({waitUntil:'domcontentloaded'});
          await page.getByText(/再试时从选项里认对 1 词/).waitFor();
          assert.equal(await page.getByText(/再试时自己改对/).count(),0);
          if(!useWebKit) {
            await byText('去小屋给小苗浇水').click();
            const frame=page.frameLocator('iframe');
            await frame.getByText('给小屋的植物浇水',{exact:true}).first().waitFor({timeout:30_000});
            const reported=page.waitForResponse(response=>response.url()===apiBase+'/study/context-evidence' && response.ok());
            await frame.getByRole('button',{name:'显示英文字幕',exact:true}).click();
            for(const choice of ['can','plant']) await frame.locator('[data-choice="'+choice+'"]').click();
            await frame.getByRole('button',{name:'看任务小结',exact:true}).click();
            await frame.getByRole('button',{name:'做一张双语明信片',exact:true}).waitFor();
            await reported;
            if (!mobile) {
              await byText('‹ 返回练习结果').click();
              await byText('答对 2 / 3').waitFor();
              assert.equal(page.url(),history);
            }
          }
          await page.goto(origin+(mobile?'/?sample=1#/pages/home/index':'/home'));
          await byText('回看上次练习').click();
          await byText('答对 2 / 3').waitFor();
          const sibling=await request('/children',{nickname:'另一个孩子',grade:2,textbookId:'demo-g2a'},family.token);
          await page.evaluate(({key,id})=>localStorage.setItem(key,id),{key:'wq-practice-child:'+account,id:sibling.id});
          await page.goto(history);
          await page.reload({waitUntil:'domcontentloaded'});
          await byText('还没有练习结果').waitFor();
          assert.equal(await byText('重测这些错词').count(),0);
        }
        assert.equal(started.length,1,'rapid taps and offline recovery must reuse the same practice packet');
        console.log(label+' learning experience passed for grade '+sample.grade+' · '+sample.course+'.');
      } finally {await closeContext(context);}
    }
  }
}

async function checkReviewPacing(browser, mobile) {
  const origin = mobile ? mobileUrl : pcUrl;
  const login = {username:'qa-' + randomBytes(7).toString('hex'), password:randomUUID()};
  const { token } = await request('/auth/family/register',login);
  const child = await request('/children', { nickname:'节奏核对', grade:7, newWordsPerDay:10 }, token);
  const goal = '/children/' + child.id + '/daily-goal';
  const context = await browser.newContext(mobile ? mobileDevice : {viewport:{width:1440,height:900}});
  try {
    await context.addInitScript(({ origin, token }) => {
      if (location.origin === origin) localStorage.setItem('wq_token', token);
    }, { origin, token });
    const page = await openJourneyPage(context);
    const button = selector => page.locator(selector + ':visible').first();
    const save = async status => {
      const submitted = () => page.waitForResponse(r => r.url() === apiBase + goal && r.request().method() === 'POST');
      let posted = submitted();
      await button('.goal-save').click();
      if (status === 409) {
        const denied=await posted;
        assert.equal(denied.status(),403);
        assert.equal((await denied.json()).code,'GUARDIAN_REQUIRED');
        await button(mobile?'.guardian-account input':'.guardian-account').fill(login.username);
        await button(mobile?'.guardian-password input':'.guardian-password').fill(login.password);
        posted = submitted();
        await button('.guardian-verify').click();
      }
      assert.equal((await posted).status(), status);
    };
    await page.goto(origin + (mobile ? '/#/pages/parent/index' : '/parent'));
    await button('.pace-switch').click();
    // A different browser changes the goal. No same-storage event is fired.
    const {grant} = await request('/auth/guardian/unlock',login,token);
    await request(goal, {newWordsPerDay:15}, token,201,grant);
    await save(409);
    await button('.goal-reload').click();
    await page.waitForFunction(() => Array.from(document.querySelectorAll('.goal-count select'))
      .some(el => el.selectedIndex === 14));
    await button('.pace-switch').click();
    await save(201);
    await page.getByText(/每日目标已更新/).first().waitFor();
    await page.getByText(/返回孩子的学习页/).first().click();
    await page.getByText('开始学 10 个词', { exact:true }).first().waitFor();
    const home = await request('/study/today', undefined, token);
    assert.deepEqual([home.child.id, home.newLimit, home.suggestedNew, home.newRemaining], [child.id, 15, 10, 15]);
    const started = page.waitForResponse(r => r.url() === apiBase + '/study/practice' && r.request().method() === 'POST');
    await button('.wq-start').click();
    const packet = await (await started).json();
    assert.equal(packet.words.length, home.newBatchSize);
    assert.deepEqual(packet.words.map(w => w.id), home.words.map(w => w.id));
    console.log((mobile ? 'H5' : 'PC') + ' rejected a stale goal and started the confirmed paced batch.');
  } finally { await closeContext(context); }
}

async function checkEvidenceBreakdown(browser, includePc) {
  const {DatabaseSync}=await import('node:sqlite');
  // Each device gets an isolated child in the same test family. Do not
  // consume an extra registration or disable the real signup rate limiter.
  const token=(await request('/auth/family/register',{
    username:'qa-' + randomBytes(7).toString('hex'),password:randomUUID(),
  })).token;
  for(const mobile of includePc ? [false,true] : [true]) {
    const origin=mobile ? mobileUrl : pcUrl;
    const child=await request('/children',{ nickname:'首答核对',grade:7,textbookId:'original-g7-science-v1' },token);
    const practice=await request('/study/practice',{unitId:'original-g7-science-v1-observe'},token);
    const words=practice.words.slice(0,3).map((word,i)=>({
      ...word, exercise:i===1?'write':'spell',skill:'spelling',showSpellingHint:i===2,
    }));
    const db=new DatabaseSync(sqlite);
    try {
      db.prepare('UPDATE PracticeSession SET questions = ? WHERE id = ?').run(JSON.stringify(words),practice.sessionId);
    } finally {db.close();}
    const account=JSON.parse(Buffer.from(token.split('.')[0],'base64url').toString()).sub;
    const context=await browser.newContext(mobile ? mobileDevice : {viewport:{width:1440,height:900}});
    try {
      await context.addInitScript(({origin,token,account,childId})=>{
        if(location.origin!==origin || localStorage.getItem('wq_token')) return;
        localStorage.setItem('wq_token',token);
        localStorage.setItem('wq-practice-child:'+account,childId);
      },{origin,token,account,childId:child.id});
      const page=await openJourneyPage(context);
      page.setDefaultTimeout(12000);
      // Only the three-question input is fixed. Submission, persistence and
      // reporting go to the real test service. On WebKit use its loopback
      // proxy because the first XHR can bypass Playwright after offline tests.
      const packet = { ...practice, words };
      if (proxyLearning) evidenceFixture = { origin, token, packet };
      else await page.route(apiBase+'/study/practice',route=>route.request().method()==='POST'
        ? route.fulfill({status:201,headers:{'Access-Control-Allow-Origin':origin},json:packet})
        : route.continue());
      const exact=label=>page.getByText(label,{exact:true});
      const [issued] = await Promise.all([
        page.waitForResponse(r=>r.url()===apiBase+'/study/practice' && r.request().method()==='POST'),
        page.goto(origin+(mobile ? '/#/pages/study/play' : '/study'),{waitUntil:'domcontentloaded',timeout:30000}),
      ]);
      const delivered = await issued.json();
      assert.equal(delivered.sessionId, practice.sessionId, 'Wrong practice session in the evidence check');
      assert.deepEqual(delivered.words.map(w=>w.exercise),['spell','write','spell']);
      for (const [i,word] of words.entries()) {
        if(i===1&&mobile&&!useWebKit)await checkNativeInputName(page,'#study-spelling input','英文拼写');
        if(i===2)await exact('看首字母提示').click();
        await chooseExperienceAnswer(page,word).catch(async error=>{
          console.error(mobile?'H5':'PC','evidence item',i,word.exercise,page.url(),(await page.locator('body').innerText()).slice(0,650));
          throw error;
        });
        await exact('下一题').click();
      }
      await page.getByText(/再试一次/).first().waitFor();
      await chooseExperienceAnswer(page,{ ...words[2], exercise:'write' });
      const settled=page.waitForResponse(response=>response.url()===apiBase+'/study/sessions' && response.ok());
      await exact('完成练习').click();
      const receipt=await (await settled).json();
      assert.equal(receipt.correct,3);
      assert.equal(receipt.independentCorrect,1);
      await page.getByText(/首答独立答对 1 词.*选择辨认 1 词.*借提示答对 1 词/).first().waitFor();
      const report=await request('/reports/weekly',undefined,token);
      assert.equal(report.studiedCount,3);
      assert.equal(report.accuracy,100);
      const observed=new DatabaseSync(sqlite,{readOnly:true});
      try {
        const rows=observed.prepare('SELECT exercise, assisted FROM StudyAttempt WHERE childId = ? ORDER BY exercise, assisted').all(child.id);
        assert.deepEqual(rows.map(row=>[row.exercise,row.assisted]),[['spell',1],['spell',1],['write',0]]);
      } finally {observed.close();}
      console.log((mobile?'H5':'PC')+' receipt agreed with the backend and reporting records: independent 1, choice 1, hint 1.');
      if(mobile&&!useWebKit)console.log('H5 spelling native input is focused and named in the browser accessibility tree.');
    } finally {
      evidenceFixture = undefined;
      await closeContext(context);
    }
  }
}

// Enter from the real home page, with a fresh disposable account, and
// exercise the difference between a scored test and a spelling retry.
async function checkSpellingRepair(browser, mobile) {
  const credentials = { username:'qa-' + randomBytes(7).toString('hex'), password:randomUUID() };
  const family = await request('/auth/family/register', credentials);
  const child = await request('/children', { nickname:'回想练习', grade:1, textbookId:'pep-g1a-v1' }, family.token);
  const context = await browser.newContext(mobile ? mobileDevice : {viewport:{width:1440,height:900}});
  const page = await openJourneyPage(context);
  page.setDefaultTimeout(15000);
  const byText = name => page.getByText(name,{exact:true});
  const waitFor = endpoint => page.waitForResponse(r => r.url() === apiBase + '/study/' + endpoint
    && r.request().method() === 'POST' && r.ok()).then(r=>r.json());
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    // Prepare the unit through the study service without adding an exam score.
    const lesson = await request('/study/practice', {focus:'today'}, family.token);
    assert.equal(lesson.childId, child.id);
    assert.equal(lesson.words.length, 3);
    const answers = lesson.words.map(w=>({
      wordId:w.id, answer:['read','listen'].includes(w.exercise) ? w.meaning : w.spelling,
    }));
    const learned = await request('/study/sessions', {sessionId:lesson.sessionId, answers}, family.token);
    assert.equal(learned.correct, 3);
    await page.goto(mobile ? mobileUrl + '/#/pages/auth/login' : pcUrl + '/login');
    await page.locator(mobile ? '#family-username input' : 'input[autocomplete=username]').fill(credentials.username);
    await page.locator(mobile ? '#family-password input' : 'input[type=password]').fill(credentials.password);
    await byText('进入学习').click();
    // The first unit has hello, hi and bye. The first two must never
    // compete for one translation, and looking at a card costs no attempt.
    await page.locator('.hub-card.learned').click();
    const card = page.locator('.recall-card').first();
    await card.locator('.example-toggle').click();
    assert.equal((await card.locator('.example-copy').innerText()).trim(), lesson.words[0].example);
    assert.equal((await card.locator('.example-mark').first().innerText()).trim().toLowerCase(), 'hello');
    await byText('遮住英文').click();
    assert.equal(await page.locator('.card-example, .example-toggle, .hub-english').count(), 0);
    await card.locator('.hub-word').click();
    await card.locator('.example-toggle').click();
    const play = card.locator('.example-play');
    await play.waitFor();
    await page.waitForFunction(button => {
      const rect = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    }, await play.elementHandle(), {timeout:4000});
    await card.locator('.hub-word').click();
    assert.equal(await page.locator('.card-example, .example-play').count(), 0);
    await page.locator('.trail-open').click();
    await page.locator('.trail-option').first().waitFor();
    const options = await page.locator('.trail-option').allTextContents();
    assert.equal(options.length, 2);
    assert(options.some(label=>label.trim()==='再见'));
    await byText('回到词卡').click();
    await page.locator('.hub-card.unitTest').click();
    const testReady = waitFor('practice');
    await byText('开始单元测试').click();
    const exam = await testReady;
    assert.equal(exam.words.length, 3);
    assert(exam.words.every(w=>!w.spelling && !w.audioUrl && !w.example && !w.exampleForm && !w.recordingPhonetic && !w.usageContrasts));
    const marked = waitFor('sessions');
    for (const [index, question] of exam.words.entries()) {
      const target = lesson.words.find(w=>w.id===question.id);
      const answer = target.spelling==='hello' ? 'hlelo' : target.spelling;
      await page.locator('.write-box input').fill(answer);
      await byText('提交').click();
      await byText('答案已记录，交卷后看结果').waitFor();
      await byText(index===2 ? '交卷' : '下一题').click();
    }
    const result = await marked;
    assert.equal(result.earnedPoints, 0);
    assert.equal(result.correct, 2);
    assert.equal(result.unitTest.wrongs.length, 1);
    await page.getByText(/「le」顺序反了，换成「el」/).waitFor();
    const retryReady = waitFor('practice');
    await byText('再默写 1 个词').click();
    const retry = await retryReady;
    assert.notEqual(retry.sessionId, exam.sessionId);
    assert.deepEqual(retry.words.map(w=>[w.spelling,w.exercise]), [['hello','write']]);
    const input = page.locator('.write-box input');
    await input.waitFor();
    assert.equal(await page.locator('.choice:visible').count(), 0);
    assert.doesNotMatch(await page.locator('body').innerText(), /\bhello\b/i);
    await input.fill('hello');
    await byText('提交').click();
    const practiced = waitFor('sessions');
    await byText('完成练习').click();
    assert.equal((await practiced).independentCorrect, 1);
    await byText('完成，回到首页').click();
    await page.locator('.hub-card.unitTest').click();
    await page.locator('.hub-action').filter({hasText:'查看测试成绩'}).click();
    await byText('答对 2 / 3').waitFor();
    await page.getByText(/「le」顺序反了，换成「el」/).waitFor();
    assert.deepEqual(errors, []);
    console.log((mobile?'H5':'PC') + ' preserved the 2/3 test score after the child independently rewrote the one missed word.');
  } finally { await closeContext(context); }
}

async function checkOffline(browser, mobile) {
  const credentials = { username:'qa-' + randomBytes(7).toString('hex'), password:randomUUID() };
  const family = await request('/auth/family/register', credentials);
  const child = await request('/children', { nickname:'离线花园', grade:2, textbookId:'original-g2-home-v1' }, family.token);
  const context = await browser.newContext(mobile ? mobileDevice : {viewport:{width:1440,height:900}});
  const page = await openJourneyPage(context);
  let issued = 0;
  await page.addInitScript(() => {
    const Original = window.Audio;
    window.recordingsPlayed = [];
    window.Audio = function(src) {
      const element = new Original(src);
      element.addEventListener('ended', () => {
        if (element.currentTime > 0.2 && element.currentTime >= element.duration - 0.05) {
          window.recordingsPlayed.push(src);
        }
      });
      return element;
    };
    window.Audio.prototype = Original.prototype;
  });
  page.on('request', request => {
    if (request.method() === 'POST' && request.url() === apiBase + '/study/practice') issued++;
  });
  const failures = [];
  const failedResources = [];
  page.on('pageerror', error => failures.push(error.message));
  page.on('requestfailed', request => {
    if (request.url().includes('/assets/')) failedResources.push({
      path:new URL(request.url()).pathname, error:request.failure()?.errorText,
    });
  });
  page.setDefaultTimeout(15_000);
  const byText = (label) => page.getByText(label,{exact:true});
  async function simulateOutage(active) {
    if (!useWebKit) return context.setOffline(active);
    // Playwright's WebKit offline flag also blocks responses from an active service worker.
    // Cut off just the local origins so cached responses still have to come from the worker.
    blockedPreviewOrigin = active ? (mobile ? mobileUrl : pcUrl) : '';
    if (!active) await page.evaluate(() => window.dispatchEvent(new Event('online')));
  }
  try {
    await page.goto(mobile ? mobileUrl + '/#/pages/auth/login' : pcUrl + '/login');
    await page.locator(mobile ? '#family-username input' : 'input[autocomplete=username]').fill(credentials.username);
    await page.locator(mobile ? '#family-password input' : 'input[type=password]').fill(credentials.password);
    await byText('进入学习').click();
    await enterHouseTasks(page);
    const prepared = page.waitForResponse(response =>
      response.ok() && response.request().method() === 'POST' && response.url() === apiBase + '/study/practice');
    const garden = page.locator('[data-course-id="garden-v1"]');
    await garden.getByText('准备离线课', {exact:true}).click();
    const packet = await (await prepared).json();
    assert.equal(packet.childId, child.id);
    assert(packet.words.length >= 4);
    await garden.getByText('进入离线课', {exact:true}).waitFor();
    // Repair one missing and one corrupt recording while keeping the original
    // ticket and answers belonging to this child.
    const removed = await page.evaluate(async () => {
      const key = (await caches.keys()).find(name => name.startsWith('wq-course-assets-v1:'));
      const cache = await caches.open(key);
      const audio = (await cache.keys()).find(item => item.url.endsWith('/garden-v1/plant.mp3'));
      const other = (await cache.keys()).find(item => item.url.endsWith('/garden-v1/leaf.mp3'));
      if (!other) return '';
      await cache.put(other, new Response('broken', {headers:{'Content-Type':'audio/mpeg'}}));
      return audio && await cache.delete(audio) ? audio.url : '';
    });
    assert(removed);
    await page.reload({waitUntil:'domcontentloaded'});
    await garden.getByText('补齐音频和图片', {exact:true}).click();
    await garden.getByText('进入离线课', {exact:true}).waitFor();
    assert(await page.evaluate(async url => (await caches.match(url))?.ok, removed));
    assert(await page.evaluate(async url => (await (await caches.match(url.replace('plant.mp3','leaf.mp3'))).blob()).size > 1000, removed));
    assert.equal(issued, 1, 'repair should not issue a second session');
    await simulateOutage(true);
    await garden.getByText('进入离线课', {exact:true}).click();
    await page.waitForURL(/study/);

    const listening = new Map();
    const steps = packet.words.map(word => ({ word, repair:false }));
    let originalCount = 0;
    for (let index = 0; index < steps.length; index++) {
      const { word, repair } = steps[index];
      if (repair) {
        // On silent devices a correct reading answer to a listening question
        // schedules one spelling choice. Count neither a new word nor a hearing hit.
        await byText('已答 ' + originalCount + ' / ' + packet.words.length + ' 题').waitFor();
        await page.getByText(/再试一次.*选正确拼写/).first().waitFor();
        await chooseExperienceAnswer(page, { ...word, exercise:'spell' });
        await byText('这次从选项里认对了').waitFor();
        await byText(index === steps.length - 1 ? '完成练习' : '下一题').click();
        continue;
      }
      originalCount++;
      if (originalCount === 2) await page.reload({waitUntil:'domcontentloaded'});
      await byText('第 ' + originalCount + ' / ' + packet.words.length + ' 题').waitFor();
      if (word.exercise === 'listen') {
        const played = await page.evaluate(() => window.recordingsPlayed.length);
        await byText('听发音').click();
        if (localVoice || !useWebKit) {
          await page.waitForFunction(n => window.recordingsPlayed.length > n, played, {timeout:9500});
          const last = await page.evaluate(() => window.recordingsPlayed.at(-1));
          console.log(mobile?'H5':'PC','offline clip ended',new URL(last).protocol,word.spelling);
        }
        const clip = word.spelling.toLowerCase() + '.mp3';
        const loaded = await page.evaluate(async ({ relative, mobile }) => {
          const base = new URL(location.origin);
          const prefix = mobile ? '/static/course-packs/' : '/course-packs/';
          const res = await fetch(new URL(prefix + 'garden-v1/' + relative, base));
          const bytes = new Uint8Array(await res.arrayBuffer());
          if (!res.ok || !res.headers.get('content-type')?.startsWith('audio/') || bytes.length < 1000) return false;
          const part = await fetch(res.url || new URL(prefix + 'garden-v1/' + relative, base), {
            headers: { Range:'bytes=0-63' },
          });
          const head = new Uint8Array(await part.arrayBuffer());
          return part.status === 206 && head.length === 64 && head.every((v,i)=>v===bytes[i]);
        }, { relative:clip, mobile });
        assert(loaded,'The downloaded pronunciation must be available while offline.');

      }
      if (word.exercise === 'write' || word.exercise === 'context') {
        await page.locator('input[placeholder="输入英文单词"]').fill(word.spelling);
        await byText('提交').click();
      } else {
        const choice = word.exercise === 'spell' ? word.spelling : word.meaning;
        const suffix = [...choice].map(character => '\\u{' + character.codePointAt(0).toString(16) + '}').join('');
        const option = new RegExp('(?:^|[^\\p{L}\\p{N}])' + suffix + '\\s*$', 'u');
        const match = page.locator('.choice > :last-child').filter({hasText:option});
        await match.locator('..').and(page.locator('.choice:not([disabled]):not([aria-disabled="true"])')).click();
      }
      if (word.exercise === 'listen') {
        const assisted = await byText('暂时播不了，这题改成看词作答。').isVisible();
        // Windows WebKit may fetch the cached bytes through the worker but fail
        // to decode that response via the system media player. Verify the exact
        // assisted outcome independently; never pass it off as a listening hit.
        if (assisted) assert(useWebKit && !localVoice, 'Prepared audio must play with a supported local decoder.');
        await byText(assisted ? '看词答对了' : '答对了').waitFor();
        listening.set(word.id, assisted);
        if (assisted) steps.splice(Math.min(index + 3, steps.length), 0, { word, repair:true });
      } else await byText('答对了').waitFor();
      const button = index === steps.length-1 ? '完成练习' : '下一题';
      await byText(button).click();
    }
    assert.equal(issued, 1, 'reopening the cached media must reuse the same session');
    assert.equal(originalCount, packet.words.length);
    assert(listening.size,'Sample must include listening.');
    await byText('重试保存').waitFor();
    const walletBefore = await request('/economy/wallet',undefined,family.token);
    assert.equal(walletBefore.balance,0);
    const saved = useWebKit ? undefined : page.waitForResponse(response =>
      response.ok() && response.request().method() === 'POST' && response.url() === apiBase + '/study/sessions');
    await simulateOutage(false);
    const retry = byText('重试保存');
    if (await retry.isVisible()) await retry.click().catch(() => {});
    await page.waitForURL(/result/);
    if (saved) {
      const settled = await (await saved).json();
      assert.equal(settled.total,packet.words.length);
    } else {
      await byText(`答对 ${packet.words.length} / ${packet.words.length}`).waitFor();
    }
    const wallet = await request('/economy/wallet',undefined,family.token);
    const eventId = 'study:' + child.id + ':' + packet.sessionId;
    assert.equal(wallet.ledger.filter(item=> item.eventId === eventId).length,1);
    assert.deepEqual(failures,[]);
    const {DatabaseSync}=await import('node:sqlite');
    const observed = new DatabaseSync(sqlite,{readOnly:true});
    try {
      for (const [wordId, assisted] of listening) {
        const rows = observed.prepare('SELECT assisted, readingFallback, skill FROM StudyAttempt WHERE childId=? AND wordId=?')
          .all(child.id,wordId);
        assert.equal(rows.length,1);
        assert.equal(rows[0].assisted,Number(assisted));
        assert.equal(rows[0].readingFallback,Number(assisted));
        assert.equal(rows[0].skill,assisted?'meaning':'listening');
      }
    } finally { observed.close(); }
    const read = [...listening.values()].filter(Boolean).length;
    assert.equal(steps.length, packet.words.length + read);
    console.log((mobile?'H5':'PC')+' offline listening '+(listening.size-read)+', assisted reading '+read+'; full MP3s and byte ranges verified.');
    if (!mobile) {
      await byText('去小屋做花园英语任务').click();
      // An explicit receipt opens the requested room directly, exactly once.
      await page.waitForURL(url => url.pathname === '/partner' && url.searchParams.get('activity') === 'garden'
        && url.searchParams.get('returnReceipt') === packet.sessionId);
      await page.locator('iframe').waitFor({state:'visible',timeout:30_000});
      assert.equal(await page.locator('iframe').count(),1);
      const frame = page.frameLocator('iframe');
      await frame.getByText('给伙伴做草莓点心', { exact:true }).first().waitFor({timeout:30_000});
      const lightweight = frame.getByRole('button', { name:'轻量场景', exact:true });
      if (await lightweight.isVisible()) await lightweight.click();
      const contextSaved = page.waitForResponse(response => response.ok() &&
        response.request().method() === 'POST' && response.url() === apiBase + '/study/context-evidence');
      const steps = [['can','plant'], ['berries-2'], ['bowl'], ['pet-place']];
      for (const [index, choices] of steps.entries()) {
        await frame.getByRole('button', { name:'显示英文字幕', exact:true }).click();
        for (const key of choices) await frame.locator('[data-choice="' + key + '"]').click();
        const next = index === steps.length - 1 ? '看任务小结' : '下一步';
        await frame.getByRole('button', { name:next, exact:true }).click();
      }
      await contextSaved;
      const report = await request('/reports/weekly',undefined,family.token);
      assert.deepEqual(report.contextEvidence.find(entry => entry.activity === 'garden'), {
        activity:'garden', completed:1, steps:4, independentCorrect:0, assisted:4,
      });
      const afterRoom = await request('/economy/wallet',undefined,family.token);
      assert.equal(afterRoom.balance,wallet.balance);
      console.log('Room lesson evidence reached the weekly report without changing the wallet.');
    }
    console.log((mobile ? 'H5' : 'PC') + ' passed offline exercise, reload, reconnection and exactly-one settlement.');
  } catch (error) {
    console.error({ reason:String(error.message), page:page.url(), visible:(await page.locator('body').innerText()).slice(0,450), failures, failedResources });
    if (useWebKit) console.error(await page.evaluate(async () => ({
      worker:navigator.serviceWorker.controller?.scriptURL,
      cacheKeys:await caches.keys(),
    })).catch(() => ({})));
    throw error;
  } finally {
    blockedPreviewOrigin = '';
    await closeContext(context);
  }
}

async function checkFirstProfileAfterLostResponse(browser) {
  const credentials = { username:'qa-first-' + randomBytes(6).toString('hex'), password:randomUUID() };
  const family = await request('/auth/family/register',credentials);
  const context = await browser.newContext({ ...mobileDevice, serviceWorkers:'block' });
  const page = await openJourneyPage(context);
  const requests = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.route(apiBase + '/children', async route => {
      if (route.request().method() !== 'POST') return route.continue();
      requests.push(route.request().postDataJSON());
      if (requests.length !== 1) return route.continue();
      const created = await route.fetch();
      assert.equal(created.status(),201);
      await route.abort('connectionreset');
    });
    await page.goto(mobileUrl + '/#/pages/auth/login');
    if(!useWebKit) {
      await page.locator('[data-native-input-label="family-username"]').click();
      assert(await page.locator('#family-username input').evaluate(input=>input===document.activeElement));
      await checkNativeInputName(page,'#family-username input','家庭账号');
      await checkNativeInputName(page,'#family-password input','密码');
    }
    await page.locator('#family-username input').fill(credentials.username);
    await page.locator('#family-password input').fill(credentials.password);
    await page.getByText('进入学习',{exact:true}).click();
    await page.waitForURL(/\/child\/create/);
    await page.getByRole('button',{name:'初中',exact:true}).press('Enter');
    await page.locator('.field.picker').filter({hasText:/上册|下册/}).waitFor();
    if(!useWebKit)await checkNativeInputName(page,'#child-nickname input','你的昵称','伙伴会这样称呼你');
    await page.locator('#child-nickname input').fill('科学新档案');
    const create = page.getByRole('button',{name:/创建档案，开始冒险/});
    await create.click();
    await page.getByRole('alert').filter({hasText:/没收到保存结果.*原编号.*不会重复创建/}).waitFor();
    await page.getByRole('button',{name:'查询保存结果',exact:true}).click();
    await page.getByText('学习路线',{exact:true}).waitFor();
    assert.equal(requests.length,2);
    assert.equal(requests[0].requestId,requests[1].requestId);
    assert.equal(requests[0].grade,7);
    const profiles = await request('/children',undefined,family.token);
    assert.equal(profiles.items.length,1);
    assert.equal(profiles.items[0].nickname,'科学新档案');
    assert.equal(profiles.items[0].grade,7);
    assert.deepEqual(errors,[]);
    console.log('H5 first-profile creation recovered after the saved response was lost, with one stored child.');
    if(!useWebKit)console.log('H5 account, password and child nickname are named on focused native inputs.');
  } catch (error) {
    console.error({ page:page.url(), visible:(await page.locator('body').innerText()).slice(0,350), sentProfiles:requests.length, errors });
    throw error;
  } finally { await closeContext(context); }
}

let learning, room, browser, browserServer, learningProxy;
let evidenceFixture;

async function startWebKit() {
  browserServer = await webkit.launchServer({ host: '127.0.0.1' });
  browser = await webkit.connect(browserServer.wsEndpoint());
}

// Windows WebKit can stop creating pages after many short-lived profiles.
// Start a fresh worker between independent groups, never inside a journey.
// A failed assertion or a browser crash must still fail the run.
async function rotateWindowsWebKit() {
  if (!useWebKit || process.platform !== 'win32') return;
  assert(browser.isConnected(), 'WebKit disconnected before completing a group');
  await browserServer.kill();
  browserServer = undefined;
  browser = undefined;
  await startWebKit();
}
const previews = [];
const localVoice = Number(process.env.QA_LOCAL_VOICE_PORT || 0);
try {
  await checkListenerIsolation();
  const pcDist = process.env.QA_PC_DIST || 'frontend-English/dist';
  const h5Dist = process.env.QA_H5_DIST || 'uniapp-English/dist/build/h5';
  if (process.env.QA_JOURNEY_MOBILE_ONLY !== '1') await verifyJourneyTargets(pcDist, 'PC');
  await verifyJourneyTargets(h5Dist, 'H5');
  const config = onlyFamily ? null : await loadConfig();
  if (config && (config.host !== '127.0.0.1' || config.port === 3306)) throw new Error('Browser integration requires its own loopback MySQL instance.');
  previews.push(await preview(pcDist));
  previews.push(await preview(h5Dist));
  [pcUrl,mobileUrl] = previews.map(server => 'http://127.0.0.1:' + server.address().port);
  if (localVoice) {
    const player = createOfflineAudio();
    await new Promise((accept,reject) => {
      player.once('error',reject);
      player.listen(localVoice,'127.0.0.1',accept);
    });
    previews.push(player);
  }
  await writeFile(sqlite, '', { flag:'wx' });
  const env = { ...process.env, NODE_ENV:'development', PORT:String(learningPort), LEARNING_HTTP_HOST:'127.0.0.1', PRIVACY_ROOM_ORIGIN:roomUrl, AUTH_SECRET:randomBytes(32).toString('hex'),
    // A linked Prisma client can resolve a relative URL in its own package.
    // Pin migrations and the server to the very same disposable database.
    DATABASE_URL:'file:' + sqlite.split(sep).join('/'), CORS_ORIGINS:[pcUrl,mobileUrl,roomUrl].join(',') };
  const update = spawnSync(process.execPath,[join(backend,'node_modules/prisma/build/index.js'),'migrate','deploy'],{cwd:backend,env,stdio:'inherit'});
  assert.equal(update.status,0);
  learning = spawn(process.execPath,[join(backend,'dist/main.js')],{cwd:backend,env,stdio:['ignore','ignore','inherit']});
  await waitForHealth(learning);
  if (proxyLearning) {
    learningProxy = createServer((incoming,outgoing) => {
      if (blockedPreviewOrigin) { incoming.socket.destroy(); return; }
      if (evidenceFixture && incoming.method === 'POST' && incoming.url === '/api/study/practice'
        && incoming.headers.origin === evidenceFixture.origin
        && incoming.headers.authorization === 'Bearer ' + evidenceFixture.token) {
        const { origin, packet } = evidenceFixture;
        evidenceFixture = undefined;
        incoming.resume();
        outgoing.writeHead(201, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': origin });
        outgoing.end(JSON.stringify(packet));
        return;
      }
      if (onlyFamily && incoming.method === 'POST' && incoming.url === '/api/study/sessions') {
        if (checkpointNetwork.blockFinal) {
          incoming.resume();
          outgoing.writeHead(503,{'Content-Type':'application/json','Access-Control-Allow-Origin':incoming.headers.origin});
          outgoing.end('{"message":"暂时无法提交。"}');
          return;
        }
        checkpointNetwork.completions++;
      }
      // Windows WebKit can bypass route interception on the first request
      // after setOffline(false). Count real uploads at the isolated API edge.
      if (onlyFamily && incoming.method === 'POST' && incoming.url === '/api/study/continuity' &&
          (!checkpointNetwork.reachable || checkpointNetwork.failuresLeft > 0)) {
        if (checkpointNetwork.reachable) checkpointNetwork.failuresLeft--;
        incoming.resume();
        outgoing.writeHead(503,{'Content-Type':'application/json','Access-Control-Allow-Origin':mobileUrl});
        outgoing.end('{"message":"Reconnect in progress"}');
        return;
      }
      const upstream = forwardHttp({
        hostname:'127.0.0.1', port:learningPort, path:incoming.url,
        method:incoming.method, headers:incoming.headers,
      }, response => {
        outgoing.writeHead(response.statusCode,response.headers);
        response.pipe(outgoing);
      });
      upstream.on('error',() => outgoing.destroy());
      incoming.pipe(upstream);
    });
    await new Promise((accept,reject) => {
      learningProxy.once('error',reject);
      learningProxy.listen(apiPort,'127.0.0.1',accept);
    });
  }
  if (config) {
    room = await createAppServer({...config,learningApi:apiBase,learningWebOrigin:pcUrl,roomHostOrigins:[pcUrl,mobileUrl,'null']});
    await new Promise((accept,reject)=>{room.server.once('error',reject);room.server.listen(roomPort,'127.0.0.1',accept);});
  }
  if (useWebKit) {
    await startWebKit();
  } else {
    browser = await chromium.launch({
      executablePath:process.env.QA_CHROMIUM_EXECUTABLE || undefined,
      args:['--enable-unsafe-swiftshader','--use-angle=swiftshader'],
    });
  }
  if (process.env.QA_PRIVACY_ONLY==='1') {
    if (onlyFamily) throw Error('Privacy tests need both isolated databases.');
    await checkPrivacyJourneys(browser,{pcUrl,mobileUrl,mobileDevice});
  } else {
  const onlyFirstProfile = process.env.QA_FIRST_PROFILE_ONLY === '1';
  const onlyExperience = process.env.QA_LEARNING_EXPERIENCE_ONLY === '1';
  const onlyEvidence = process.env.QA_LEARNING_EVIDENCE_ONLY === '1';
  if (onlyFamily) await checkFamilyContinuity(browser,{pcUrl,mobileUrl,chooseExperienceAnswer,checkpointNetwork});
  if (!onlyFamily && !onlyFirstProfile && !onlyExperience && !onlyEvidence) {
    const includePc = process.env.QA_JOURNEY_MOBILE_ONLY !== '1';
    await checkStaleChildEntries(includePc);
    if (includePc) await checkReviewPacing(browser, false);
    await checkReviewPacing(browser, true);
    if (includePc) await checkOffline(browser, false);
    await checkOffline(browser, true);
    if (includePc) await checkSpellingRepair(browser, false);
    await checkSpellingRepair(browser, true);
    await rotateWindowsWebKit();
    if (includePc && !useWebKit) await checkRoomDesignSharing(browser, { pcUrl, mobileUrl, mobileDevice });
  }
  if (!onlyFamily && (onlyFirstProfile || process.env.QA_FIRST_PROFILE_TEST === '1')) await checkFirstProfileAfterLostResponse(browser);
  if (!onlyFamily && (onlyExperience || process.env.QA_LEARNING_EXPERIENCE === '1')) {
    const includePc=process.env.QA_JOURNEY_MOBILE_ONLY !== '1';
    await checkLearningExperience(browser,includePc);
    await checkEvidenceBreakdown(browser,includePc);
  }
  if (onlyEvidence) await checkEvidenceBreakdown(browser,process.env.QA_JOURNEY_MOBILE_ONLY !== '1');
  }
} finally {
  if (browserServer) await browserServer.kill();
  else if (browser) await browser.close();
  if (room) await room.close();
  if (learningProxy) {
    learningProxy.closeAllConnections();
    await new Promise(done => learningProxy.close(done));
  }
  for (const server of previews) await new Promise(done => {
    server.close(done);
    server.closeAllConnections();
  });
  if (learning && learning.exitCode === null) {
    const closed = new Promise(done => learning.once('exit',done));
    learning.kill();
    await closed;
  }
  for (const file of [sqlite,sqlite+'-wal',sqlite+'-shm',sqlite+'-journal']) await rm(file,{force:true});
}
