import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const pages = JSON.parse(await readFile(new URL('../../uniapp-English/src/pages.json', import.meta.url), 'utf8'));
const tabs = pages.tabBar.list.flatMap(item => [item.iconPath, item.selectedIconPath]);

async function fixture(t, client, files) {
  const root = await mkdtemp(join(tmpdir(), 'wq-shell-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('../../' + client + '/scripts/build-offline-shell.mjs', import.meta.url));
  async function put(name, body) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), body);
  }
  for (const file of ['index.html', ...files]) await put(file, file);
  async function build() {
    execFileSync(process.execPath, [script, root], { stdio: 'pipe', env: { ...process.env, WQ_LOCAL_VOICE_PORT: '' } });
    const shell = await readFile(join(root, 'course-worker.js'), 'utf8');
    return {
      version: /const VERSION = "([a-f0-9]+)";/.exec(shell)[1],
      shell,
      files: JSON.parse(/const FILES = (.+);/.exec(shell)[1]),
    };
  }
  return { build, put };
}

test('mobile offline shell caches both states of each current tab and refreshes after icon updates', async t => {
  const art = ['xiaoyu-avatar', 'fox', 'home-primary', 'home-junior', 'parent-tip', 'study-card', 'study-play']
    .map(name => 'static/illustrations/' + name + '.png');
  const other = ['static/tab/unused.png', 'static/course-packs/water.mp3', 'api/profile.json', 'static/illustrations/unknown.png'];
  const { build, put } = await fixture(t, 'uniapp-English', [...tabs, ...art, ...other]);
  const { version, files } = await build();
  assert.deepEqual(files, ['index.html', ...tabs, ...art].sort());
  await put(tabs[1], 'updated');
  assert.notEqual((await build()).version, version);
});

test('missing selected tab art is caught before distributing a broken offline shell', async t => {
  const { build } = await fixture(t, 'uniapp-English', tabs.slice(0, -1));
  await assert.rejects(build, /缺少有效的导航图标/);
});

test('offline preparation timeout covers registration, activation and storage and supports retry',async()=>{
  const {stripTypeScriptTypes}=await import('node:module');
  const raw=await readFile(new URL('../../packages/learning-core/learning-shell.ts',import.meta.url),'utf8');
  const code=stripTypeScriptTypes(raw).replaceAll('import.meta.env.PROD','true')
    .replaceAll('import.meta.env.BASE_URL',"'/'").replaceAll('export ','');
  for (const phase of ['registration','activation','cache']) {
    let expire, calls=0;
    const first=Promise.withResolvers(),url='https://example.invalid/';
    const serviceWorker={
      register(){calls++;return calls===1&&phase==='registration'?first.promise:Promise.resolve({scope:url})},
      get ready(){return calls===1&&phase==='activation'?first.promise:Promise.resolve({scope:url})}
    };
    const caches={open:()=>calls===1&&phase==='cache'?first.promise:Promise.resolve('usable')};
    const win={location:{origin:url},caches,setTimeout:fn=>{expire=fn;return 1}};
    const load=new Function('navigator','window','caches','clearTimeout',code+';return learningCache')(
      {serviceWorker},win,caches,()=>{});
    const opened=load();
    await new Promise(ok=>setImmediate(ok));
    assert.equal(typeof expire,'function');
    expire();
    await assert.rejects(opened,/超时/);
    assert.equal(await load(),'usable');
    first.reject(new Error('late previous attempt'));
    assert.equal(await load(),'usable');
    assert.equal(calls,2);
  }
});

test('desktop offline shell retains its brand mark without unrelated large images', async t => {
  const { build } = await fixture(t, 'frontend-English', ['illustrations/fox.png', 'illustrations/home-primary.webp', 'illustrations/home-primary.png']);
  assert.deepEqual((await build()).files, ['illustrations/fox.png', 'illustrations/home-primary.webp', 'index.html']);
});

for(const app of ['frontend-English','uniapp-English']){
 test(app+' uses the same local recordings for suffix, bounded, invalid and HEAD requests',async t=>{
   const {build}=await fixture(t,app,app==='uniapp-English'?tabs:[]);
   const {shell}=await build();
   const events={},scope='https://fixture.invalid/school/';
   let broken=false;
   const source={registration:{scope},addEventListener:(k,fn)=>events[k]=fn};
   const caches={open:async()=>{
     if(broken)throw new Error('storage temporarily unavailable');
     return {match:async()=>new Response('0123456789',{headers:{'Content-Type':'audio/mpeg'}})};
   }};
   const network=[];
   new Function('self','caches','fetch',shell)(source,caches,async r=>{
     network.push(r.url);
     return new Response('online');
   });
   const path=(app==='uniapp-English'?'static/':'')+'course-packs/hello.mp3';
   const request=(key,range,method='GET')=>{
     let promise;
     events.fetch({request:new Request(scope+key,{method,headers:range?{range}:{}}),respondWith:result=>{promise=result}});
     return promise;
   };
   for(const [range,text] of [['bytes=-3','789'],['Bytes=4-6','456'],['bytes=7-','789'],['bytes=3-120','3456789']]){
     const r=await request(path,range);
     assert.equal(r.status,206);
     assert.equal(await r.text(),text);
     const head=await request(path,range,'HEAD');
     assert.equal(head?.status,206);
     assert.equal(head.headers.get('content-length'),String(text.length));
     assert.equal(head.headers.get('content-range'),r.headers.get('content-range'));
     assert.equal(await head.text(),'');
   }
   for(const bad of ['bytes=-','bytes=2-1','bytes=-0','bytes=11-','bytes=0-3,4-5','bytes=0-9007199254740992']){
     const r=await request(path,bad);
     assert.equal(r.status,416,bad);
     assert.equal(r.headers.get('content-range'),'bytes */10');
   }
   assert.equal(request('api/study/today'),undefined);
   assert.equal(network.length,0);
   broken=true;
   for(const asset of ['index.html',path]){
     assert.equal(await (await request(asset)).text(),'online');
   }
   assert.deepEqual(network,[scope+'index.html',scope+path]);
 });
}
