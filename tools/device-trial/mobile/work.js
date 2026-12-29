import { makeOfflineArchive } from 'svc/children/offline-archive';
import queryBinary from '../assets/query.wasm';
import sqliteBinary from '../assets/engine.wasm';
import library from '../assets/library.db';
import initSql from 'sql.js/dist/sql-wasm.js';
import { PrismaClient } from '../build/pclient/local.js';
import { PrismaBetterSQLite3 } from '@prisma/adapter-better-sqlite3';
import { setDatabase } from './driver.js';
import { randomUUID, createHash, BadRequestException } from './runtime.js';
import { StudyService } from 'svc/study/study.service';
import { StudyQueries } from 'svc/study/study-queries';
import { DataStore } from 'svc/store/data.store';
import { WalletService } from 'svc/economy/wallet.service';
import { ShopService } from 'svc/economy/shop.service';
import { EconomyService } from 'svc/economy/economy.service';
import { MissionService } from 'svc/economy/mission.service';
import { TextbooksService } from 'svc/textbooks/textbooks.service';
import { ChildrenService } from 'svc/children/children.service';
import { ReportsService } from 'svc/reports/reports.service';
import { RemindersService } from 'svc/reminders/reminders.service';

import { zlibSync, unzlibSync } from 'fflate';
import plan from '../build/snapshot.json';
import {needsSnapshotUpgrade,upgradeSnapshot} from './upgrade.mjs';
let usePhone=false,request=0,readOnlyBackup=false;
const jobs=new Map();
const failure=(message,status=503)=>Object.assign(Error(message),{status});
function native(storage,payload) {
 return new Promise((ok,no)=>{
   const rid=++request;
   const timer=setTimeout(()=>{
     jobs.delete(rid);
     no(failure('设备尚未确认本地存档，请重新打开核对，勿反复提交。'));
   },11000);
   jobs.set(rid,result=>{
     clearTimeout(timer);
     if(!result || typeof result!=='object'){no(failure('设备存储未响应，请重新打开。'));return}
     if(result.error){no(failure(result.error,result.conflict?409:503));return}
     ok(result.value);
   });
   postMessage({storage,revision,payload,rid});
 });
}
const encode=bytes=>Buffer.from(zlibSync(bytes,{level:1})).toString('base64');
const KEY='family.sqlite',BACKUP='prior.sqlite';
let disk,memory,revision=0,app,engine;
const sha=s=>createHash('sha256').update(s).digest('hex');
async function openDisk(){
 if(!disk)disk=await new Promise((resolve,reject)=>{
   const req=indexedDB.open('wq-mobile-learning',1);
   req.onupgradeneeded=()=>req.result.createObjectStore('data');
   req.onsuccess=()=>{const db=req.result; db.onversionchange=()=>{db.close();disk=undefined;};resolve(db);};
   req.onblocked=()=>reject(failure('请关闭其他正在使用同一档案的页面，再重新打开。'));
   req.onerror=()=>reject(req.error);
 }).catch(error=>{disk=undefined;throw error});
 return disk;
}
async function fromBrowser(key){
 const store=await openDisk();
 return new Promise((ok,no)=>{
   const q=store.transaction('data').objectStore('data').get(key);
   q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error);
 });
}
function unpack(text){
 const ix=text.indexOf('\n');
 if(ix<=0||!/^\d+$/.test(text.slice(0,ix)))throw Error('Snapshot unavailable');
 return {revision:Number(text.slice(0,ix)),bytes:unzlibSync(Buffer.from(text.slice(ix+1),'base64'))};
}
async function releaseCopiedStudy(raw){
 const expected=sha(raw.bytes);
 const store=await openDisk();
 return new Promise((ok,no)=>{
   const tx=store.transaction('data','readwrite'),source=tx.objectStore('data'),latest=source.get(KEY);
   latest.onsuccess=()=>{
     const value=latest.result;
     if(value?.revision===raw.revision && value?.bytes && sha(value.bytes)===expected)source.delete(KEY);
   };
   tx.oncomplete=ok;
   tx.onabort=()=>no(failure('原副本暂未清理，学习档案已保留，请关闭其他窗口再试。'));
 });
}
async function readLocal(backup=false){
 if(usePhone){
   const text=await native(backup?'readBackup':'read');
   if(text){
     const saved=unpack(text);
     // A process may have stopped after writing the first verified snapshot
     // but before IndexedDB committed the removal. Never erase a changed copy.
     if(!backup && !memory && saved.revision===1){
       const prior=await fromBrowser(KEY).catch(()=>undefined);
       if(prior?.bytes && sha(prior.bytes)===sha(saved.bytes))await releaseCopiedStudy(prior);
     }
     return saved;
   }
 }
 const raw=await fromBrowser(backup?BACKUP:KEY);
 if(usePhone&&raw&&!backup){
   // Do not install an unreadable legacy file as the phone's primary copy.
   const legacy=new engine.Database(raw.bytes.slice());
   try{if(legacy.exec('PRAGMA quick_check(1)')[0]?.values[0]?.[0]!=='ok')throw Error('Invalid legacy file')}
   finally{legacy.close()}
   revision=0;
   await verifiedWrite(encode(raw.bytes),0);
   const verified=unpack(await native('read'));
   if(verified.revision!==1||sha(verified.bytes)!==sha(raw.bytes))throw Error('Transfer verification failed');
   await releaseCopiedStudy(raw);
   return verified;
 }
 return raw;
}
async function verifiedWrite(payload,expected){
 try{await native('write',payload)}catch(error){
   // A lost receipt is not a failed write. Check that exactly this payload and
   // the next revision were durably recorded. Never replay a mutation here.
   if(error?.status===409)throw error;
   const current=await native('read').catch(()=>null);
   if(current!==(expected+1)+'\n'+payload)throw error;
 }
}
async function commitSnapshot(bytes,expected,backup) {
 if(usePhone){
   if(backup)await native('backup',encode(backup.bytes));
   await verifiedWrite(encode(bytes),expected);
   return;
 }
 const target=await openDisk();
 await new Promise((resolve,reject)=>{
   const tx=target.transaction('data','readwrite',{durability:'strict'});
   const table=tx.objectStore('data'),get=table.get(KEY);
   let conflict=false;
   get.onsuccess=()=>{
     if((get.result?.revision||0)!==expected){conflict=true;tx.abort();return}
     if(backup)table.put(backup,BACKUP);
     table.put({bytes,revision:expected+1},KEY);
   };
   tx.oncomplete=resolve;
   tx.onabort=()=>reject(conflict?failure('另一页已有更新。请重新读取最新档案后再操作。',409):failure('本机未能保存，请检查可用空间。'));
 });
}
async function load(prev=undefined){
 prev=prev||await readLocal(readOnlyBackup);
 if(readOnlyBackup&&!prev)throw failure('升级前备份不可用，原件未替换。');
 const priorRevision=revision=prev?.revision||0;
 const db=new engine.Database(prev?prev.bytes.slice():library.slice());
 try {
   if(needsSnapshotUpgrade(db,plan)){
     const seed=new engine.Database(library.slice());
     try{upgradeSnapshot(db,seed,plan)}finally{seed.close()}
     if(prev && !readOnlyBackup){
       const next=db.export();
       const check=new engine.Database(next.slice());
       try{if(needsSnapshotUpgrade(check,plan))throw Error('Verification failed')}finally{check.close()}
       await commitSnapshot(next,priorRevision,prev);revision++;
     }
   }
   const old=memory;
   setDatabase(db); memory=db;
   old?.close();
 }catch(error){
   db.close();
   if(error.status)throw error;
   throw failure('本机存档升级未完成，原件未替换。请保留应用与档案，使用新版重试或向管理员寻求协助。');
 }
}
async function commit(){
 const bytes=memory.export();
 memory.run('PRAGMA foreign_keys=ON;');
 await commitSnapshot(bytes,revision);
 revision++;
}
async function checkRevision(){
 if(usePhone || readOnlyBackup)return;
 const stored=await fromBrowser(KEY);
 if(stored && stored.revision!==revision)await load(stored);
}
async function boot(){
 globalThis.DATABASE_URL='file:learning.db';
 globalThis.studyCompiler=WebAssembly.compile(queryBinary);
 engine=await initSql({wasmBinary:sqliteBinary});
 await load();
 const adapter=new PrismaBetterSQLite3({url:'file:learning.db'},{timestampFormat:'unixepoch-ms'});
 const prisma=new PrismaClient({adapter,log:[]});
 const store=new DataStore(prisma);
 const wallet=new WalletService(prisma);
 const study=new StudyService(store,wallet,prisma,new StudyQueries(prisma));
 const children=new ChildrenService(store);
 const books=new TextbooksService(store,prisma);
 const weekly=new ReportsService(store,prisma);
 const econ=new EconomyService(store,wallet,new ShopService(prisma,wallet),new MissionService(prisma,wallet));
 const reminders=new RemindersService(store);
 await prisma.$connect();
 return {prisma,store,wallet,study,children,books,weekly,econ,reminders};
}
// This local token separates the device's study profile from anonymous requests.
// It never leaves this worker and its own WebView. It is not a server credential.
const token=parent=>btoa(JSON.stringify({sub:parent.id})).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')+'.'+sha(parent.openid);
function denied(){throw Object.assign(Error('请重新进入本机体验。'),{status:401});}
async function run({path,method='GET',data={},header={}}){
 const [route,qs]=path.split('?');path=route;const search=new URLSearchParams(qs);
 if(path==='/auth/options')return {browserEnabled:true};
 const {prisma,study,children,books,weekly,econ,reminders}=app;
 const post=method==='POST';
 if(readOnlyBackup&&post&&path!=='/auth/browser')throw failure('正在只读检查旧档案，请到家长中心导出，重启后返回原应用。',409);
 let parent=await prisma.parent.findFirst();
 if(path==='/auth/browser' && post) {
   if(!parent) parent=await prisma.parent.create({data:{id:randomUUID(),openid:sha(randomUUID()+randomUUID()),nickname:'本机体验'}});
   return {deviceKey:sha('trial'+parent.id),token:token(parent),user:{id:parent.id,nickname:parent.nickname,currentChildId:parent.currentChildId}};
 }
 if(!parent||header.Authorization!=='Bearer '+token(parent))denied();
 const a=path.split('/').map(x=>decodeURIComponent(x));
 if(header['X-Learning-Child'] && header['X-Learning-Child']!==parent.currentChildId && a[1]!=='children') throw Object.assign(Error('孩子档案已切换，请返回首页重新进入。'),{status:409});
 if(path==='/children/offline-export'&&method==='GET') {
   const childId=header['X-Learning-Child'];
   if(!childId||childId!==parent.currentChildId)denied();
   const child=await prisma.child.findFirst({where:{id:childId,parentId:parent.id}});
   if(!child)denied();
   const progress=await prisma.reviewState.findMany({
     where:{childId,word:{retired:false}},orderBy:{wordId:'asc'},
     select:{box:true,createdAt:true,nextReviewAt:true,word:{select:{id:true,spelling:true,meaning:true}}},
   });
   const mistakes=await prisma.wrongWord.findMany({where:{childId},select:{wordId:true,wrongCount:true}});
   return makeOfflineArchive(child,progress,mistakes);
 }
 if(path==='/children')return post?children.create(parent,data):children.list(parent);
 if(a[1]==='children'&&post){
  if(a[3]==='current')return children.select(parent,a[2]);
  if(a[3]==='daily-goal')return children.updateGoal(parent,a[2],data);
  if(a[3]==='textbook')return children.updateTextbook(parent,a[2],data.textbookId,data);
 }
 if(path==='/textbooks')return books.list(parent);
 if(a[1]==='units'&&a[3]==='words')return books.wordsOfUnit(parent,a[2]);
 if(path==='/study/today')return study.home(parent);
 if(path==='/study/review')return study.review(parent);
 if(a[1]==='study'&&a[2]==='learned')return study.learned(parent,a[3]);
 if(path==='/study/practice'&&post)return study.start(parent,data);
 if(path==='/study/sessions'&&post)return study.submit(parent,data);
 if(path==='/study/context-evidence'&&post)return study.contextEvidence(parent,data);
 if(path==='/wrong-words')return study.wrongWords(parent);
 if(path==='/reports/weekly')return weekly.weekly(parent);
 if(path==='/economy/missions')return econ.missionStatus(parent);
 if(path==='/economy/wallet')return econ.getWallet(parent,search.get('cursor')||undefined);
 if(path==='/economy/shop')return econ.catalog(parent);
 if(path==='/economy/inventory')return econ.inventory(parent);
 if(path==='/economy/check-in'&&post)return econ.checkIn(parent);
 if(a[1]==='economy'&&post){
    if(a[2]==='tasks'&&a[4]==='claim')return econ.claimTask(parent,a[3],data.day);
    if(a[2]==='shop'&&a[4]==='buy')return econ.buy(parent,a[3],data?.expectedPrice);
    if(a[2]==='inventory'&&['equip','disable'].includes(a[4]))return econ.equip(parent,a[3],a[4]==='equip');
 }
 if(path==='/reminders/status')return reminders.status(parent);
 if(path==='/reminders/enabled'&&post)return reminders.setEnabled(parent,data.enabled,data.reminderTime,data.expectedVersion);
 if(path==='/reminders/accept'&&post)return reminders.markAccepted(parent,data.expectedVersion);
 if(path==='/reminders/preview'&&post)return reminders.preview(parent);
 throw new BadRequestException('此功能需要在线家庭服务，当前是本机测试版。');
}
let tail=Promise.resolve();
async function handle(msg) {
 let saving=false;
 try{
   if(!app)app=await boot();
   else await checkRevision();
   const before=memory.exec('SELECT total_changes()')[0].values[0][0];
   const data=await run(msg);
   if(!readOnlyBackup && memory.exec('SELECT total_changes()')[0].values[0][0]!==before){
      saving=true;
      await commit();
      saving=false;
   }
   postMessage({id:msg.id,statusCode:200,data:JSON.parse(JSON.stringify(data))});
 }catch(e){
   if(app && (saving||!e.status||msg.method==='POST')){
      try {await load()} catch{app=null}
   }
   let backupAvailable=false;
   if(!app && !readOnlyBackup){try{backupAvailable=!!await readLocal(true)}catch{}}
   postMessage({id:msg.id,backupAvailable,statusCode:e.status||500,data:{message:e.status?e.message:saving?'手机空间不足或正在写入，请留出空间再试。':'本机学习资料暂时无法打开，请保留原应用并重试。'}});
 }
}
self.onmessage=e=>{
 if(e.data.storage==='recover'){if(!app)readOnlyBackup=true;return;}
 if(e.data.storage==='native'){if(!app)usePhone=true;return;}
 if(e.data.storage==='reply'){const job=jobs.get(e.data.rid);jobs.delete(e.data.rid);job?.(e.data.result);return;}
 tail=tail.then(()=>handle(e.data),()=>handle(e.data))};
