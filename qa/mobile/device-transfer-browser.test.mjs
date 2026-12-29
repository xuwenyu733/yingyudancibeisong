import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright';
import {dashboard} from '../../tools/family-lan/pages.mjs';

const src=readFileSync(new URL('../../tools/device-trial/mobile/on-device.js',import.meta.url),'utf8');
const store=src.slice(src.indexOf('const storageId='),src.indexOf('const album=storeForRoom();'));

test('family dashboard copies just the address or IP, including the manual copy fallback',async t=>{
  const browser=await chromium.launch({executablePath:process.env.QA_CHROMIUM_EXECUTABLE||undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:360,height:780}});
  const ip='192.168.5.21',port=6500;
  await page.route('**/*',route=>route.request().url().endsWith('/current')
    ?route.fulfill({json:{ip,code:'01234567',expires:Date.now()+300000,devices:[]}})
    :route.fulfill({contentType:'text/html; charset=utf-8',body:dashboard({
      ip,port,desktop:1,mobile:2,qr:'data:,',fingerprint:'test',rootExpires:null,
    })}));
  await page.addInitScript(()=>{
    window.copied=[];
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
      writeText:async value=>{if(window.refuse)throw Error('unavailable');window.copied.push(value)},
    }});
  });
  await page.goto('http://127.0.0.1:49823/');
  await page.locator('#show').click();
  await page.getByText('01234567',{exact:true}).waitFor();
  await page.locator('#copyIp').click();
  await page.locator('#copyLink').click();
  assert.deepEqual(await page.evaluate(()=>window.copied),[ip,'https://'+ip+':'+port+'/']);
  await page.evaluate(()=>{window.refuse=true});
  await page.locator('#copyIp').click();
  assert.equal(await page.evaluate(()=>window.getSelection().toString()),ip);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
});

test('native upgrade respects separated room state, newer sibling work and interruptions',async t=>{
  const browser=await chromium.launch({executablePath:process.env.QA_CHROMIUM_EXECUTABLE||undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.route('**/*',r=>r.fulfill({body:'<!doctype html><title>isolated</title>',contentType:'text/html'}));
  await page.goto('http://127.0.0.1:49822/');
  const result=await page.evaluate(async code=>{
    const db=await new Promise((ok,no)=>{
      const req=indexedDB.open('wordquest-local-album',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('works');
      req.onerror=()=>no(req.error);req.onsuccess=()=>ok(req.result);
    });
    const put=(key,value)=>new Promise((ok,no)=>{
      const tx=db.transaction('works','readwrite');
      tx.objectStore('works').put(value,key);tx.oncomplete=()=>ok(true);tx.onabort=()=>no(tx.error);
    });
    const read=key=>new Promise((ok,no)=>{
      const q=db.transaction('works').objectStore('works').get(key);
      q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error);
    });
    const open=new Function('location','window','childId','key','newLifeState',code+'\nreturn storeForRoom()');
    const slots=new Map(),album=id=>'local-'+id+':life-v1';
    let swap=false;
    const vault={
      read(name){return slots.get(name)||''},
      write(name,n,payload){
        if(n!==Number(this.read(name).split('\n')[0]))return false;
        slots.set(name,n+1+'\n'+payload);
        if(swap && name==='album-c')void put(album('c'),{version:8,photos:[{title:'另一页新作品'}]});
        return true;
      }
    };
    const room=id=>open({hostname:'appassets.androidplatform.net'},{QuestVault:vault},id,'local-'+id,()=>({level:0}));
    const picture={version:4,photos:[{title:'我的原图',image:'fixture'}]};
    const life={version:27,state:{level:36},awaitingReward:{id:'pending'}};
    await put(album('a'),picture);
    await put(album('a')+':state-v2',life);
    await put(album('b'),{version:8,photos:[{title:'另一个孩子'}]});
    const migrated=await room('a').read();
    const after=await room('a').read();
    const copy=await read(album('a')),formerState=await read(album('a')+':state-v2');
    await put(album('c'),picture);swap=true;
    await room('c').read();
    const newer=await read(album('c'));
    await put(album('d'),picture);
    slots.set('album-d','1\n'+JSON.stringify({...picture,version:0}));
    const resumed=await room('d').read(),duplicate=await read(album('d'));
    await put(album('e'),picture);
    slots.set('album-e','1\n'+JSON.stringify({version:0,photos:[{title:'不匹配'}]}));
    await room('e').read();
    const unmatched=await read(album('e'));
    db.close();
    return {migrated,after,copy,formerState,newer,resumed,duplicate,unmatched,sibling:await new Promise(resolve=>{
      const db=indexedDB.open('wordquest-local-album',1);
      db.onsuccess=()=>{const q=db.result.transaction('works').objectStore('works').get(album('b'));q.onsuccess=()=>{resolve(q.result);db.result.close()}};
    })};
  },store);
  assert.equal(result.migrated.state?.level,36,'garden state must not reset when legacy album and life used separate keys');
  assert.equal(result.migrated.awaitingReward.id,'pending');
  assert.equal(result.migrated.photos[0].title,'我的原图');
  assert.deepEqual(result.migrated,result.after);
  assert.equal(result.copy,undefined);
  assert.equal(result.formerState,undefined);
  assert.equal(result.newer.photos[0].title,'另一页新作品');
  assert.equal(result.sibling.photos[0].title,'另一个孩子');
  assert.equal(result.resumed.photos[0].title,'我的原图');
  assert.equal(result.duplicate,undefined);
  assert.equal(result.unmatched.photos[0].title,'我的原图');
});
