import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {sep,resolve} from 'node:path';
import {saveDatabaseRecovery,listDatabaseRecoveries} from '../database-recovery.mjs';
import * as recovery from '../database-recovery.mjs';
import {recoveryFloors,compareFloor} from '../recovery-preview.mjs';
import {addBackup,parseBackups,removeBackup} from '../backup.mjs';

test('an absent layout cannot turn into an apparently restorable default floor',()=>{
  for(const entries of [{},{unrelated:'{}'},{'qa-profile-v1':'{}'},{'qa-mysql-sync-v1':'{}'}]){
    assert.throws(()=>recoveryFloors({storageKey:'qa',local:{entries}},'local'),/没有.*楼层/);
  }
});
test('backup changes compare placement, not hidden furniture or serialization order',()=>{
  const a={position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]};
  const b={scale:[1,1,1],position:[0,0,0],rotation:[0,0,0]};
  const scene=(t,stored)=>({scene:{stored,layout:{furniture:{chair:t,'shop-table':t}}}});
  assert.deepEqual(compareFloor(scene(a,['table']),scene(b,[])),{added:0,removed:1,moved:0});
});
test('duplicate saved snapshot IDs cannot delete multiple copies',()=>{
  const value={id:'duplicate',at:new Date().toISOString(),archive:{},note:''};
  const source=JSON.stringify([value,{...value,note:'other'}]);
  const adapter={getItem:()=>source,setItem:()=>assert.fail('duplicate backup must stay untouched')};
  assert.equal(parseBackups(source).damaged,true);assert.equal(removeBackup(adapter,'qa','duplicate').ok,false);
  assert.equal(addBackup({adapter,key:'qa',archive:{}}).ok,false);
});
test('removing an old version is confined to one verified, unchanged account copy',()=>{
  const values=new Map(),storage={get length(){return values.size;},key:i=>[...values.keys()][i],getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  const save=storageKey=>saveDatabaseRecovery({storageKey,storage,local:{},remote:{revision:2,entries:{}},metadata:null});
  const a=save('child'),b=save('child-2');const saved=storage.getItem(a.backupKey);
  const remove=()=>recovery.removeDatabaseRecovery({storageKey:'child',storage,backup:a});
  assert.throws(()=>recovery.removeDatabaseRecovery({storageKey:'child',storage,backup:b}),/当前小屋/);
  storage.setItem(a.backupKey,saved.replace('"revision":2','"revision":3'));
  assert.throws(remove,/变化/);
  storage.setItem(a.backupKey,saved);
  const del=storage.removeItem;storage.removeItem=()=>{};
  assert.throws(remove,/删除/);storage.removeItem=del;
  remove();assert.equal(values.size,1);
  assert.equal(listDatabaseRecoveries({storageKey:'child-2',storage})[0].backupKey,b.backupKey);
});

let playwright;
try{playwright=await import(process.env.PET_ROOM_PLAYWRIGHT_MODULE?pathToFileURL(resolve(process.env.PET_ROOM_PLAYWRIGHT_MODULE)).href:'playwright');}catch{}
test('family recovery actions stay reachable without enabling an unavailable floor after an error',{skip:!playwright,timeout:40_000},async()=>{
  const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
  const browser=await playwright.chromium.launch({headless:true,executablePath:process.env.PET_ROOM_CHROMIUM_EXECUTABLE});
  try{
    const page=await browser.newPage({viewport:{width:568,height:275},hasTouch:true});
    page.setDefaultTimeout(3600);
    await page.route('**/*',async r=>{
      const url=new URL(r.request().url());
      if(url.origin!=='https://room.test')return r.abort();
      if(url.pathname==='/')return r.fulfill({contentType:'text/html',body:'<!DOCTYPE html><html lang="zh-CN"><link rel="stylesheet" href="room-access.css"><link rel="stylesheet" href="responsive-layout.css"><style>html,body{margin:0;height:100%;overflow:hidden}</style><button id="back">更多</button></html>'});
      const file=resolve(root,'.'+url.pathname);
      if(!file.startsWith(root+sep))return r.abort();
      try{return await r.fulfill({body:await readFile(file),contentType:file.endsWith('.css')?'text/css':'text/javascript'});}catch{return r.abort();}
    });
    await page.goto('https://room.test/');
    await page.evaluate(async()=>{
      const {createEstateStore}=await import('/estate-state.mjs');
      const {saveDatabaseRecovery}=await import('/database-recovery.mjs');
      const {showDatabaseBackups}=await import('/database-recovery-ui.js');
      const storage=localStorage,storageKey='recovery-qa';
      const estate=createEstateStore({storageAdapter:storage,storageKey,initialPoints:20000});
      const snapshot=()=>Object.fromEntries(Object.entries(storage).filter(([key])=>key.startsWith(storageKey)));
      const original=snapshot();
      if(!estate.createRoom({name:'月亮'}).ok)throw Error('fixture');
      saveDatabaseRecovery({storageKey,storage,local:snapshot(),metadata:null,remote:{revision:1,entries:original}});
      window.calls=0;
      window.show=()=>showDatabaseBackups({storageKey,storage,getApi:()=>({
        exportRoomWorld:id=>id==='room-1'?estate.exportRoomWorld(id):{ok:false},
        importRoomWorld:(id,data)=>{window.calls++;return estate.importRoomWorld(id,data);}
      }),beforeRestore:async()=>({ok:!!window.allow,revision:1,message:'请先检查网络。'})});
      document.querySelector('#back').focus();window.show();
    });
    const first=page.locator('.room-sync-backup-list details').first();
    await first.locator('summary').tap();
    const restore=first.getByRole('button',{name:'恢复这一层…',exact:true});
    const second=restore.nth(1);
    assert.equal(await second.isDisabled(),true);
    await restore.first().tap();await first.getByRole('button',{name:'确认恢复这一层',exact:true}).tap();
    assert.equal(await page.evaluate(()=>window.calls),0);
    assert.equal(await second.isDisabled(),true);
    await page.setViewportSize({width:320,height:568});
    await page.evaluate(()=>{window.allow=true;});
    await first.getByRole('button',{name:'确认恢复这一层',exact:true}).tap();
    await page.waitForFunction(()=>window.calls===1);
    assert.equal(await page.locator('.room-sync-backup-list details').count(),2);
    const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'下载这份备份'}).first().tap()]);
    const file=await readFile(await download.path());
    const backup=JSON.parse(file.toString());assert.equal(backup.storageKey,'recovery-qa');
    const remove=page.getByRole('button',{name:'删除这份备份',exact:true}).first();
    await remove.tap();await page.getByRole('button',{name:'保留备份',exact:true}).tap();
    assert.equal(await page.locator('.room-sync-backup-list details').count(),2);
    await remove.tap();await page.getByRole('button',{name:'确认删除备份',exact:true}).tap();
    assert.equal(await page.locator('.room-sync-backup-list details').count(),1);
    const upload=page.getByLabel('选择冲突备份文件');
    await upload.setInputFiles({name:'another.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({...backup,storageKey:'other'}))});
    await page.getByText(/不属于当前小屋/).waitFor();
    assert.equal(await page.evaluate(()=>window.calls),1);
    await upload.setInputFiles({name:'current.json',mimeType:'application/json',buffer:file});
    const filePreview=page.getByRole('region',{name:'文件中的布置'});
    await filePreview.waitFor();
    assert.equal(await page.evaluate(()=>window.calls),1);
    await filePreview.getByRole('button',{name:'恢复这一层…',exact:true}).first().tap();
    await filePreview.getByRole('button',{name:'确认恢复这一层'}).tap();
    await page.waitForFunction(()=>window.calls===2);
    assert.equal(await filePreview.count(),0);
    await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement?.id),'back');
  }finally{await browser.close();}
});
