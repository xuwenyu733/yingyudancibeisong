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
let usePhone=false,request=0;
const jobs=new Map();
function native(storage,payload) {
 return new Promise((ok,no)=>{
   const rid=++request;
   jobs.set(rid,result=>result===false ? no(Error('Cannot persist locally')):ok(result));
   postMessage({storage,revision,payload,rid});
 });
}
const encode=bytes=>Buffer.from(zlibSync(bytes,{level:1})).toString('base64');
async function readLocal() {
 if(usePhone) {
   const text=await native('read');
   if(text){
     const ix=text.indexOf('\n');
     if(ix<=0||!/^\d+$/.test(text.slice(0,ix)))throw Error('Snapshot unavailable');
     return {revision:Number(text.slice(0,ix)),bytes:unzlibSync(Buffer.from(text.slice(ix+1),'base64'))};
   }
 }
 if(!disk)disk=await openDisk();
 const raw=await new Promise((ok,no)=>{
   const q=disk.transaction('data').objectStore('data').get(KEY);
   q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error);
 });
 if(usePhone&&raw){
   revision=0;
   await native('write',encode(raw.bytes));
   return {...raw,revision:1};
 }
 return raw;
}
const KEY='family.sqlite';
let disk, memory, revision=0, app, engine;
const sha=s=>createHash('sha256').update(s).digest('hex');
async function openDisk(){
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open('wq-mobile-learning',1);
  req.onupgradeneeded=()=>req.result.createObjectStore('data');
  req.onsuccess=()=>{const db=req.result; db.onversionchange=()=>{db.close();disk=undefined;};resolve(db);};
  req.onblocked=()=>reject(Error('Storage is busy'));
  req.onerror=()=>reject(req.error);
 });
}
async function load(){
 const prev=await readLocal();
 revision=prev?.revision||0;
 const sqlite = new engine.Database(prev?prev.bytes:library.slice());
 if(sqlite.exec('PRAGMA quick_check')[0]?.values[0][0]!=='ok') throw Error('Storage check failed');
 // Offline snapshots predate the new optional family reminder time. Apply
 // the additive change in memory; the ordinary revision-safe write persists it.
 if(prev && !sqlite.exec("PRAGMA table_info('ReminderSetting')")[0]?.values.some(row=>row[1]==='reminderTime')){
   sqlite.run('ALTER TABLE "ReminderSetting" ADD COLUMN "reminderTime" TEXT');
 }
 if(memory)memory.close();
 memory=sqlite;
 setDatabase(sqlite);
}
function commit(){
 const bytes=memory.export();
 memory.run('PRAGMA foreign_keys=ON;');
 return new Promise((resolve,reject)=>{
  if(usePhone){
    native('write',encode(bytes)).then(()=>{revision++;resolve()},reject);return;
  }
  const tx=disk.transaction('data','readwrite',{durability:'strict'});
  const table=tx.objectStore('data');
  const get=table.get(KEY);
  get.onsuccess=()=>{
    if((get.result?.revision||0)!==revision){tx.abort();return;}
    table.put({bytes,revision:revision+1},KEY);
  };
  tx.oncomplete=()=>{revision++;resolve()};
  tx.onabort=()=>reject(tx.error||Error('Phone storage busy'));
 });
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
 if(path==='/auth/options')return {browserEnabled:true};
 const {prisma,study,children,books,weekly,econ,reminders}=app;
 const post=method==='POST';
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
 if(path==='/economy/wallet')return econ.getWallet(parent);
 if(path==='/economy/shop')return econ.catalog(parent);
 if(path==='/economy/inventory')return econ.inventory(parent);
 if(path==='/economy/check-in'&&post)return econ.checkIn(parent);
 if(a[1]==='economy'&&post){
    if(a[2]==='tasks'&&a[4]==='claim')return econ.claimTask(parent,a[3]);
    if(a[2]==='shop'&&a[4]==='buy')return econ.buy(parent,a[3],data?.expectedPrice);
    if(a[2]==='inventory'&&['equip','disable'].includes(a[4]))return econ.equip(parent,a[3],a[4]==='equip');
 }
 if(path==='/reminders/status')return reminders.status(parent);
 if(path==='/reminders/enabled'&&post)return reminders.setEnabled(parent,data.enabled,data.reminderTime);
 if(path==='/reminders/accept'&&post)return reminders.markAccepted(parent);
 if(path==='/reminders/preview'&&post)return reminders.preview(parent);
 throw new BadRequestException('此功能需要在线家庭服务，当前是本机测试版。');
}
let tail=Promise.resolve();
async function handle(msg) {
 let saving=false;
 try{
   if(!app)app=await boot();
   const data=await run(msg);
   if(msg.method==='POST'||msg.path==='/economy/wallet'||msg.path==='/economy/missions'){
      saving=true;
      await commit();
      saving=false;
   }
   postMessage({id:msg.id,statusCode:200,data:JSON.parse(JSON.stringify(data))});
 }catch(e){

   if(saving||!e.status||msg.method==='POST'){
    try {await load()} catch{app=null}
   }
   postMessage({id:msg.id,statusCode:e.status||500,data:{message:e.status?e.message:saving?'手机空间不足或正在写入，请留出空间再试。':'本机学习资料暂时无法打开，请重新进入。'}});
 }
}
self.onmessage=e=>{
 if(e.data.storage==='native'){if(!app)usePhone=true;return;}
 if(e.data.storage==='reply'){const job=jobs.get(e.data.rid);jobs.delete(e.data.rid);job?.(e.data.result);return;}
 tail=tail.then(()=>handle(e.data),()=>handle(e.data))};
