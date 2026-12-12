import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { chromium } from 'playwright';

const qaRequire = createRequire(resolve(process.env.QA_UNI_RUNTIME || 'uniapp-English', 'package.json'));
const { build } = qaRequire('esbuild');
const projects = [
  ['PC',resolve(process.env.QA_PC_RUNTIME || 'frontend-English')],
  ['H5',resolve(process.env.QA_UNI_RUNTIME || 'uniapp-English')],
];
const bodyToken = family => Buffer.from(JSON.stringify({sub:family})).toString('base64url') + '.fixture';
const families = {
  a:{ key:'family-a', token:bodyToken('family-a'), children:['a1','a2','a3'] },
  b:{ key:'family-b', token:bodyToken('family-b'), children:['b1','b2'] },
};
const mockUni = `
window.uni = {
  getStorageSync: key => localStorage.getItem(key) || '',
  setStorageSync: (key,value) => localStorage.setItem(key,value),
  removeStorageSync: key => localStorage.removeItem(key),
  reLaunch: () => { window.authRedirects++; },
  request: options => fetch(options.url, {
    method:options.method, headers:options.header,
    body:options.data === undefined ? undefined : JSON.stringify(options.data),
  }).then(async response => {
    const data = await response.json();
    options.success({data,statusCode:response.status});
  }, options.fail),
};`;
const setup = async project => {
  const result = await build({
    stdin:{contents:`
      import * as api from './src/api/index';
      import { useSessionStore } from './src/stores/session';
      import { createPinia, setActivePinia } from 'pinia';
      setActivePinia(createPinia());
      const session = useSessionStore();
      window.fixture = { api, token:()=>session.token, logIn:value=>session.setToken(value), logOut:()=>session.logout() };
    `,resolveDir:project,sourcefile:'session-selection-qa.ts'},
    alias:{'@client':resolve(project,'src')},
    bundle:true,format:'esm',write:false,platform:'browser',
    define:{'import.meta.env':JSON.stringify({VITE_API_BASE:'/api',DEV:false,PROD:true})},
  });
  return result.outputFiles[0].text;
};

function gates() {
  let started, release;
  const reached = new Promise(resolve => {started=resolve;});
  const untilReleased = new Promise(resolve => {release=resolve;});
  return { reached, started, untilReleased, release };
}

async function fixtureServer(module) {
  const selected = new Map();
  let hold;
  const requests = [];
  const child = id => ({ id,nickname:id,grade:2 });
  const server = createServer(async (req,res) => {
    const path = new URL(req.url,'http://127.0.0.1').pathname;
    if (path === '/fixture.js') return res.writeHead(200,{'Content-Type':'text/javascript'}).end(module);
    if (!path.startsWith('/api/')) return res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><script>window.authRedirects=0;' + mockUni + '</script><script type="module" src="/fixture.js"></script>');
    const fam = Object.values(families).find(v=>req.headers.authorization === 'Bearer ' + v.token);
    const learningChild = req.headers['x-learning-child'];
    let status = 200;
    let data;
    const changing = /^\/api\/children\/([a-z0-9]+)\/current$/.exec(path);
    if (!fam) { status=401; data={message:'请先登录'}; }
    else if (learningChild && !fam.children.includes(learningChild)) {
      status=404; data={message:'找不到这个孩子档案'};
    } else if (changing && req.method === 'POST' && fam.children.includes(changing[1])) {
      selected.set(fam.key,changing[1]);
      data={currentChildId:changing[1],child:child(changing[1])};
    } else if (path === '/api/children') {
      data={currentChildId:selected.get(fam.key) || fam.children[0],items:fam.children.map(child)};
    } else if (path === '/api/study/today') {
      data={child:child(learningChild || selected.get(fam.key) || fam.children[0]),words:[]};
    } else { status=404; data={message:'找不到测试接口'}; }
    requests.push({path,method:req.method,family:fam?.key,learningChild});
    if (hold?.path === path) {
      const pending = hold;
      hold=undefined;
      pending.started();
      await pending.untilReleased;
      if (pending.status) {
        status = pending.status;
        data = {message:'旧会话过期'};
      }
    }
    res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(data));
  });
  await new Promise((resolve,reject) => { server.once('error',reject); server.listen(0,'127.0.0.1',resolve); });
  return {
    server, requests, origin:'http://127.0.0.1:' + server.address().port,
    hold(path,status) { const next = {...gates(),path,status}; hold=next; return next; },
  };
}

async function account(page,family,selection,logout=false) {
  await page.evaluate(({family,selection,logout}) => {
    if (logout) window.fixture.logOut();
    window.fixture.logIn(family.token);
    if (selection !== undefined) localStorage.setItem('wq-practice-child:' + family.key,selection);
  },{family,selection,logout});
}
const selected = (page,family) => page.evaluate(family => localStorage.getItem('wq-practice-child:' + family.key),family);
const choose = (page,id) => page.evaluate(id => window.fixture.api.selectChild(id),id);
async function postpone(page,hold,method,arg) {
  await page.evaluate(({method,arg}) => {
    window.pending = window.fixture.api[method](arg)
      .then(() => 'applied', () => 'rejected');
  },{method,arg});
  let timer;
  try {
    await Promise.race([hold.reached,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('expected request never arrived')),5000);})]);
  } finally { clearTimeout(timer); }
}
const finish = async (page,gate) => {
  gate.release();
  return page.evaluate(() => window.pending);
};

const scenarios = [
  ['no selection POST when device storage is full, resume after freeing space', async (page,service) => {
    await account(page,families.a,'a1');
    const full = await page.evaluate(() => {
      let chunk = 'x'.repeat(4194304), number = 0;
      while (chunk.length) {
        try { localStorage.setItem('qa-fill-' + number++,chunk); }
        catch { chunk=chunk.slice(0,chunk.length >> 1); }
      }
      try { localStorage.setItem('qa-confirm-full','x'.repeat(64)); }
      catch (error) { return error.name; }
    });
    assert.equal(full,'QuotaExceededError');
    await assert.rejects(choose(page,'a2'),/本机无法保存档案选择/);
    assert.equal(await selected(page,families.a),'a1');
    assert.equal(service.requests.filter(r=>r.method==='POST').length,0);
    await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('qa-fill-')).forEach(k=>localStorage.removeItem(k)));
    await choose(page,'a2');
    assert.equal(await selected(page,families.a),'a2');
  }],
  ['child ID write fails after selection POST and rolls back local generation', async (page,service) => {
    await account(page,families.a,'a1');
    const delay=service.hold('/api/children/a2/current');
    await postpone(page,delay,'selectChild','a2');
    try {
      await page.evaluate(()=>{
        const set=Storage.prototype.setItem;
        Storage.prototype.setItem=function(key,value) {
          if (key==='wq-practice-child:family-a') throw new DOMException('No space','QuotaExceededError');
          return set.call(this,key,value);
        };
      });
      assert.equal(await finish(page,delay),'rejected');
      assert.equal(await selected(page,families.a),'a1');
      assert.equal(await page.evaluate(()=>localStorage.getItem('wq-child-selection-generation:family-a')),null);
      const today=await page.evaluate(()=>window.fixture.api.fetchToday());
      assert.equal(today.child.id,'a1');
    } finally { delay.release(); }
  }],
  ['A to B late select', async (page,service) => {
    await account(page,families.a,'a1');
    const delay=service.hold('/api/children/a2/current');
    await postpone(page,delay,'selectChild','a2');
    try {
      await account(page,families.b,'b1',true);
      const outcome = await finish(page,delay);
      assert.equal(await selected(page,families.b),'b1');
      assert.equal(await selected(page,families.a),'a1');
      assert.equal(outcome,'rejected');
    } finally { delay.release(); }
  }],
  ['A to B to A with identical token', async (page,service) => {
    await account(page,families.a,'a1');
    const delay=service.hold('/api/children/a2/current');
    await postpone(page,delay,'selectChild','a2');
    try {
      await account(page,families.b,'b1',true);
      await account(page,families.a,'a1',true);
      await choose(page,'a3');
      assert.equal(await finish(page,delay),'rejected');
      assert.equal(await selected(page,families.a),'a3');
    } finally { delay.release(); }
  }],
  ...[['fetchChildren','/api/children'],['fetchToday','/api/study/today']].map(([method,path]) =>
    ['A to B late ' + method, async (page,service) => {
      await account(page,families.a,'a1');
      const delay=service.hold(path);
      await postpone(page,delay,method);
      try {
        await account(page,families.b,'',true);
        assert.equal(await finish(page,delay),'rejected');
        assert.equal(await selected(page,families.b),'');
      } finally { delay.release(); }
    }]),
  ['older selection cannot override newer selection', async (page,service) => {
    await account(page,families.a,'a1');
    const delay=service.hold('/api/children/a2/current');
    await postpone(page,delay,'selectChild','a2');
    try {
      await choose(page,'a3');
      assert.equal(await finish(page,delay),'rejected');
      assert.equal(await selected(page,families.a),'a3');
    } finally { delay.release(); }
  }],
  ['second tab selecting away and back invalidates the delayed first tab', async (page,service) => {
    await account(page,families.a,'a1');
    const delay=service.hold('/api/children/a2/current');
    await postpone(page,delay,'selectChild','a2');
    const other=await page.context().newPage();
    try {
      await other.goto(service.origin);
      await other.waitForFunction(()=>!!window.fixture);
      await choose(other,'a3');
      await choose(other,'a1');
      assert.equal(await finish(page,delay),'rejected');
      assert.equal(await selected(page,families.a),'a1');
    } finally {
      delay.release();
      await other.close();
    }
  }],
  ['recover server-confirmed selection after dropped response', async (page,service) => {
    await account(page,families.a,'a1');
    await page.route('**/api/children/a2/current',async route => {
      assert.equal((await route.fetch()).status(),200);
      await route.abort('connectionreset');
    });
    const result=await choose(page,'a2');
    assert.equal(result.currentChildId,'a2');
    assert.equal(await selected(page,families.a),'a2');
    assert.equal(service.requests.filter(item=>item.path==='/api/children/a2/current').length,1);
    const lookup=service.requests.find(item=>item.path==='/api/children');
    assert.equal(lookup?.learningChild,undefined);
  }],
  ['retain local selection when the request never reaches the server', async (page,service) => {
    await account(page,families.a,'a1');
    await page.route('**/api/children/a2/current',route=>route.abort('internetdisconnected'));
    await assert.rejects(choose(page,'a2'));
    assert.equal(await selected(page,families.a),'a1');
    assert.equal(service.requests.some(item=>item.path==='/api/children/a2/current'),false);
  }],
  ['discard a lost-response confirmation that arrived after switching families', async (page,service) => {
    await account(page,families.a,'a1');
    await page.route('**/api/children/a2/current',async route => {
      assert.equal((await route.fetch()).status(),200);
      await route.abort('connectionreset');
    });
    const delay=service.hold('/api/children');
    await postpone(page,delay,'selectChild','a2');
    try {
      await account(page,families.b,'b1',true);
      assert.equal(await finish(page,delay),'rejected');
      assert.equal(await selected(page,families.b),'b1');
      assert.equal(await selected(page,families.a),'a1');
    } finally { delay.release(); }
  }],
  ['keep a valid local selection when another device changed the default', async (page,service) => {
    await account(page,families.a,'a1');
    await choose(page,'a2');
    await account(page,families.a,'a1');
    const result=await page.evaluate(()=>window.fixture.api.fetchChildren());
    assert.equal(result.currentChildId,'a1');
    assert.equal(await selected(page,families.a),'a1');
    assert.equal(service.requests.find(item=>item.path==='/api/children')?.learningChild,undefined);
  }],
  ['recover previously polluted local selection without sending it with the family list', async (page,service) => {
    await account(page,families.b,'a3');
    const result=await page.evaluate(()=>window.fixture.api.fetchChildren());
    assert.equal(result.currentChildId,'b1');
    assert.equal(await selected(page,families.b),'b1');
    assert.equal(service.requests.find(item=>item.path==='/api/children')?.learningChild,undefined);
  }],
  ['today route repairs a stale foreign child and retries for the correct family', async (page,service) => {
    await account(page,families.b,'a3');
    const task=await page.evaluate(()=>window.fixture.api.fetchToday());
    assert.equal(task.child.id,'b1');
    assert.equal(await selected(page,families.b),'b1');
    assert.deepEqual(service.requests.filter(row=>row.path==='/api/study/today').map(row=>row.learningChild),['a3','b1']);
  }],
  ['same-account outdated 401 cannot log out a fresh session with an identical token', async (page,service) => {
    await account(page,families.a,'a1');
    const delay=service.hold('/api/study/today',401);
    await postpone(page,delay,'fetchToday');
    try {
      await account(page,families.a,'a1',true);
      assert.equal(await finish(page,delay),'rejected');
      assert.equal(await page.evaluate(()=>localStorage.getItem('wq_token')),families.a.token);
    } finally { delay.release(); }
  }],
  ['a real 401 on the current session still requires a fresh login', async (page,service,surface) => {
    await account(page,families.a,'a1');
    const delay=service.hold('/api/study/today',401);
    await postpone(page,delay,'fetchToday');
    try {
      const redirected = surface === 'PC' ? page.waitForURL(url => url.pathname === '/login') : undefined;
      delay.release();
      await redirected;
      await page.waitForFunction(()=>localStorage.getItem('wq_token')===null);
      assert.equal(await selected(page,families.a),'a1');
    } finally { delay.release(); }
  }],
];

const results=[];
const browser=await chromium.launch({executablePath:process.env.QA_CHROMIUM_EXECUTABLE || undefined});
try {
  for (const [surface,project] of projects) {
    const code=await setup(project);
    for (const [name,run] of scenarios) {
      const fixture=await fixtureServer(code);
      const context=await browser.newContext();
      try {
        const page=await context.newPage();
        await page.goto(fixture.origin);
        await page.waitForFunction(()=>!!window.fixture);
        await run(page,fixture,surface);
        results.push({surface,name,status:'passed'});
      } catch (error) { results.push({surface,name,status:'failed',error:String(error.message)}); }
      finally {
        await context.close();
        await new Promise(done=>{fixture.server.close(done);fixture.server.closeAllConnections();});
      }
    }
  }
} finally { await browser.close(); }
const report=JSON.stringify({results,passed:results.filter(r=>r.status==='passed').length,total:results.length},null,2);
if (process.argv[2]) {
  await mkdir(dirname(resolve(process.argv[2])),{recursive:true});
  await writeFile(resolve(process.argv[2]),report+'\n');
}
console.log(report);
if (results.some(row=>row.status==='failed')) process.exitCode=1;
