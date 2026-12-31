import {readSharedDesign} from './room-privacy.mjs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {requestWindow} from './request-window.mjs';
import {roomLearningKey} from './room-entry-service.mjs';
const fail=(message,code='ECONOMY_REJECTED',status=409)=>Object.assign(new Error(message),{status,code});
const hash=x=>createHash('sha256').update(x).digest('hex');
const parse=x=>typeof x==='string'?JSON.parse(x):x;
class BeijingDate extends Date {getFullYear(){return new Date(this.getTime()+8*3600000).getUTCFullYear();}getMonth(){return new Date(this.getTime()+8*3600000).getUTCMonth();}getDate(){return new Date(this.getTime()+8*3600000).getUTCDate();}}
const schemas={visit:[],purchase:['sku'],'purchase-pet':['sku'],'select-pet':['sku'],expand:[],'set-room-level':['level'],'create-room':['name','template'],'apply-design':['code','buyMissing','expectedFingerprint'],'check-in':[],'makeup-check-in':['target'],'redeem-secret':['code'],'claim-learning':['eventId'],'restore-decoration':['archive']};
// Only this server-side learning response can introduce a preset into the bank.
// Positions, scales, model URLs and arbitrary client input never cross the bridge.
export function reconcileRoomStyle(previous,value,roomId){
 if(!value||!Number.isSafeInteger(value.revision)||value.revision<1||value.revision<=(previous?.revision||0)||
    typeof value.night!=='boolean'||!['default','mint','pink'].includes(value.outfit))return previous;
 const style={revision:value.revision,night:value.night,outfit:value.outfit};
 for(const id of ['table','sofa']){
  const version=value[id];
  if(!Number.isSafeInteger(version)||version<0||version>style.revision)return previous;
  if(version)style[id]=previous?.[id]?.version===version?previous[id]:{version,roomId};
 }
 return style;
}
export async function createEconomicAuthority(pool,{repository,validate,sourceRoot,clock=Date.now,learningApi='http://127.0.0.1:3010/api',learningIdentityNamespace=learningApi,learningFetcher=fetch,persistentCursor=false,managedSharing=false}={}){
 const load=x=>import(pathToFileURL(resolve(sourceRoot,x)).href);
 const [{createEstateStore},{createEconomy,furnitureProduct},{createProfile,previousDay},{createCompanionStore},{giftSku}]=await Promise.all(['estate-state.mjs','economy.mjs','profile.mjs','companion-state.mjs','gift-catalog.mjs'].map(load));
 const {snapshotRoom,applyRoomSnapshot}=await load('room-world.mjs');
 const valueNow=()=>Number(clock()),today=now=>new Date(now+8*3600000).toISOString().slice(0,10);
 const success=result=>{if(!result?.ok)throw fail(result?.message||'这次操作未完成',result?.code);return result;};
 function context(account,entries,roomId,now){const map=entries instanceof Map?entries:new Map(Object.entries(entries||{})),adapter={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)},estate=createEstateStore({storageAdapter:adapter,storageKey:account,initialPoints:0});const room=roomId||estate.getState().activeRoomId,storage=estate.storageForRoom(room);return {map,estate,room,economy:createEconomy({storageAdapter:storage,storageKey:account+'-account-v1'}),profile:createProfile({storageAdapter:storage,storageKey:account+'-profile-v1',now:()=>new Date(now)}),companion:createCompanionStore({adapter:storage,key:account+'-companion-v1',now:()=>new BeijingDate(now)})};}
 function settle(ctx,now){success(ctx.profile.ensureAcquisitionBaseline());success(ctx.profile.evaluate(ctx.economy.getState(),today(now)));success(ctx.profile.settlePending(input=>ctx.economy.reward(input)));for(const reward of ctx.companion.getState().rewards){const sku=giftSku(reward);if(sku)success(ctx.economy.grantGift(sku,'gift:'+reward.id));}}
 async function act(account,input){
  const now=valueNow();if(!input||Object.getPrototypeOf(input)!==Object.prototype||Object.keys(input).some(x=>!['requestId','baseRevision','roomId','issuedAt','action'].includes(x))||!Number.isSafeInteger(input.baseRevision)||input.baseRevision<0)throw fail('操作格式无效','INVALID_REQUEST',400);
  requestWindow(input,now);const a=input.action;if(!a||Object.getPrototypeOf(a)!==Object.prototype||!Object.hasOwn(schemas,a.type)||Object.keys(a).some(k=>k!=='type'&&!schemas[a.type].includes(k)))throw fail('不支持此资产操作','INVALID_REQUEST',400);
  if(input.roomId!==undefined&&!/^room-[1-6]$/.test(input.roomId))throw fail('楼层编号无效');
  const id='economy:'+input.requestId,digest=hash(JSON.stringify({action:a,roomId:input.roomId||null,issuedAt:input.issuedAt})),c=await pool.getConnection();
  try{await c.beginTransaction();const [owners]=await c.execute('SELECT account_key FROM social_accounts WHERE account_key=? FOR UPDATE',[account]);if(!owners.length)throw fail('小屋身份已失效','UNAUTHORIZED',401);
   const [seen]=await c.execute('SELECT body_hash,response FROM room_life_requests WHERE account_key=? AND request_id=?',[account,id]);
   if(seen.length){if(seen[0].body_hash!==digest)throw fail('操作编号已经用于其他内容','REQUEST_ID_REUSED');const home=await repository.load(account,{connection:c});await c.commit();return {...parse(seen[0].response).result,replayed:true,home};}
   const home=await repository.load(account,{connection:c});if(home.revision!==input.baseRevision)throw fail('另一窗口已经更新小屋，请刷新后重新确认','SAVE_CONFLICT');
   const ctx=context(account,home.entries,input.roomId,now),{estate,economy,profile,companion,room}=ctx;let result;
   switch(a.type){
    case 'visit':result=success(companion.visit());break;
    case 'purchase':result=success(economy.purchase(a.sku,{requestId:input.requestId}));if(furnitureProduct(a.sku)?.category!=='flooring'){success(economy.storeFurniture(a.sku));result.stored=true;result.message+='，已放入仓库';}break;
    case 'purchase-pet':result=success(economy.purchasePet(a.sku,{requestId:input.requestId}));break;
    case 'select-pet':result=success(economy.selectPet(a.sku));break;
    case 'expand':result=success(economy.expand({requestId:input.requestId}));break;
    case 'set-room-level':result=success(economy.setRoomLevel(a.level,{requestId:input.requestId}));break;
    case 'create-room':result=success(estate.createRoom({...(a.name===undefined?{}:{name:a.name}),...(a.template===undefined?{}:{template:a.template}),requestId:input.requestId}));if(result.roomId)success(estate.selectRoom(result.roomId));break;
    case 'apply-design':{if(!/^(?:\d{4}|s[0-9a-f]{24})$/.test(a.code||'')||typeof a.buyMissing!=='boolean')throw fail('请重新查询装修码并确认购买');const design=await readSharedDesign(c,account,a.code,managedSharing,{lock:true});result=success(estate.applyRoomDesign(room,{snapshot:parse(design.snapshot_json),buyMissing:a.buyMissing,requestId:input.requestId,...a.expectedFingerprint===undefined?{}:{expectedFingerprint:a.expectedFingerprint}}));break;}
    case 'check-in':result=success(profile.checkIn(today(now)));success(companion.checkin(profile.getState().streakDays));break;
    case 'makeup-check-in':{
      const date=today(now),target=previousDay(date);
      // A retry with a committed request ID was already resolved above. For
      // an old app, use the date of the tap before charging for a new stamp.
      const expected=a.target===undefined?previousDay(today(input.issuedAt)):a.target;
      if(expected!==target)throw fail('已经跨天了，请重新查看要补签的日期。','MAKEUP_DAY_CHANGED');
      result=success(profile.makeUp(target,date));
      if(!result.unchanged)success(economy.spend({eventId:'makeup:'+target,points:100,reason:'profile'}));
      success(companion.checkin(profile.getState().streakDays));
      result={...result,makeup:target,cost:result.unchanged?0:100};
      break;
    }
    case 'redeem-secret':if(typeof a.code!=='string'||a.code.length>40)throw fail('口令格式无效');result=success(companion.redeem(a.code));break;
    case 'claim-learning':{if(typeof a.eventId!=='string'||!(economy.getState().claims.learning.includes(a.eventId)||economy.getState().claims.learningArchive?.includes(a.eventId)))throw fail('学习积分需由学习服务器核验，请从学习页面重新进入小屋','LEARNING_UNVERIFIED');result={ok:true,unchanged:true,code:'ALREADY_CLAIMED',message:'这笔学习奖励已由服务器核验入账'};break;}
    case 'restore-decoration':{
     const restored=createEstateStore({storageAdapter:null,storageKey:account});success(restored.importArchive(a.archive));const incoming=restored.exportArchive().archive,baseline=estate.exportArchive().archive;
     for(const current of baseline.estate.rooms){const old=incoming.estate.rooms.find(x=>x.id===current.id);if(!old)continue;const snapshot=snapshotRoom(old,{storageKey:account});if(snapshot.scene.roomLevel>current.scene.maxRoomLevel){snapshot.scene.roomLevel=current.scene.maxRoomLevel;snapshot.scene.layout=snapshot.scene.layouts[String(snapshot.scene.roomLevel)]||null;}applyRoomSnapshot(current,snapshot,{owned:baseline.estate.bank.owned,rewards:baseline.estate.companion.rewards,storageKey:account});current.world=old.world;for(const style of Object.values(current.companion.furnitureStyles||{})){if(style.skinId&&!baseline.profile.badges.includes(style.skinId)){style.skinId="";style.achievementSkin=false;}if(style.achievementSkin&&!baseline.profile.badges.length)style.achievementSkin=false;}}
     result=success(estate.importArchive(baseline));result.message='已恢复房间装修，当前积分、宠物、物品和解锁进度保持不变';break;
    }
   }
   settle(context(account,ctx.map,null,now),now);const saved=await repository.saveWithin(c,account,home.revision,Object.fromEntries(ctx.map),{trustedAuthority:true});if(!saved.ok)throw fail(saved.message,saved.code);
   // Do not persist full snapshots in the receipt: reload current server state
   // on retry, so an old successful response cannot roll back later purchases.
   const compact={ok:true,message:result.message||'已经保存',code:result.code,unchanged:!!result.unchanged,stored:!!result.stored,roomId:result.roomId,relaunchRequired:true};
   if(a.type==='check-in'&&!result.unchanged){
     Object.assign(compact,{exp:result.exp,points:result.points,capped:result.capped,levelUps:result.levelUps,pointsSettled:true});
   }
   if(a.type==='makeup-check-in'){
     Object.assign(compact,{makeup:result.makeup,cost:result.cost,pointsApplied:true,stretched:!!result.stretched});
   }
   await c.execute('INSERT INTO room_life_requests(account_key,request_id,body_hash,response) VALUES(?,?,?,?)',[account,id,digest,JSON.stringify({result:compact,requestWindowUntil:input.issuedAt+5*60000})]);const updated=await repository.load(account,{connection:c});await c.commit();return {...compact,home:updated};
  }catch(error){await c.rollback();throw error;}finally{c.release();}
 }
 async function syncLearning(account,authorization,childId,{budgetMs=15000}={}){
  // Never race a transaction against the room opening. Only interrupt upstream reads.
  const deadline=performance.now()+Math.max(1,Math.min(15000,budgetMs));
  if(typeof authorization!=='string'||!/^Bearer [A-Za-z0-9_.-]{20,4096}$/.test(authorization))return {ok:false,code:'LEARNING_UNVERIFIED'};
  const headers={Authorization:authorization,...(childId?{'X-Learning-Child':childId}:{})};
  const fetchWallet=async after=>{
   const endpoint=new URL(learningApi.replace(/\/$/,'')+'/economy/wallet');
   if(persistentCursor)endpoint.searchParams.set('rewardCursor',String(after));
   const remaining=Math.ceil(deadline-performance.now());
   if(remaining<=0)return null;
   const signal=AbortSignal.timeout(Math.min(5000,remaining));
   let wallet;
   try{
    const response=await learningFetcher(endpoint.href,{headers,signal,redirect:'error'});
   if(!response.ok)throw fail('学习奖励暂时无法核验','LEARNING_UNAVAILABLE',503);
    wallet=await response.json();
   }catch(error){
    if(signal.aborted)return null;
    throw error;
   }
   if(signal.aborted||performance.now()>=deadline)return null;
   if(typeof wallet?.childId!=='string'||roomLearningKey(learningIdentityNamespace,wallet.childId)!==account||!Array.isArray(wallet.ledger))throw fail('学习奖励身份不一致','LEARNING_UNVERIFIED');
   return wallet;
  };
  const readCursor=async connection=>{
   const [records]=await connection.execute('SELECT credit_cursor FROM room_learning_sync WHERE account_key=?',[account]);
   return Number(records[0]?.credit_cursor??0);
  };
  let after=persistentCursor?await readCursor(pool):0,credited=0;
  for(let batch=0;batch<3;batch++){
   const wallet=await fetchWallet(after);
   if(!wallet)return {ok:true,credited,pending:true};
   const validRow=row=>typeof row?.eventId==='string'&&row.eventId.startsWith('study:'+wallet.childId+':')&&row.eventId.length<=128&&Number.isSafeInteger(row.delta)&&row.delta>0&&row.delta<=100000;
   let next=after;
   if(persistentCursor){
    for(const row of wallet.ledger){
     if(!validRow(row)||!Number.isInteger(row.sequence)||row.sequence<=next)throw fail('学习流水顺序无效','LEARNING_UNVERIFIED');
     next=row.sequence;
    }
    if(wallet.ledger.length>128||wallet.nextCursor!==next||typeof wallet.hasMore!=='boolean'||(wallet.hasMore&&next===after))throw fail('学习流水页无效','LEARNING_UNVERIFIED');
   }
   const rows=persistentCursor?wallet.ledger:wallet.ledger.filter(validRow).slice(0,30);
   if(!rows.length&&!wallet.roomStyle)return {ok:true,credited};
   const now=valueNow(),c=await pool.getConnection();
   try{
    await c.beginTransaction();
    const [owners]=await c.execute('SELECT account_key FROM social_accounts WHERE account_key=? FOR UPDATE',[account]);
    if(!owners.length)throw fail('小屋身份已失效','UNAUTHORIZED',401);
    const committed=persistentCursor?await readCursor(c):0;
    const home=await repository.load(account,{connection:c});
    let ctx=context(account,home.entries,null,now),changed=0;
    for(const row of rows){
     if(persistentCursor&&row.sequence<=committed||ctx.economy.getState().claims.learning.includes(row.eventId)||ctx.economy.getState().claims.learningArchive?.includes(row.eventId))continue;
     success(ctx.economy.reward({eventId:'upstream:'+row.eventId,points:row.delta,reason:'verified-learning'}));
     const storage=ctx.estate.storageForRoom(ctx.room),key=account+'-account-v1';
     const raw=JSON.parse(storage.getItem(key));
     raw.claims.learning.push(row.eventId);
     storage.setItem(key,JSON.stringify(raw));
     ctx=context(account,ctx.map,null,now);
     // Only the learning service's bounded duration can change learning time.
     // Legacy credits still earn exactly the same points.
     const seconds=Number.isSafeInteger(row.activeSeconds)&&row.activeSeconds>0&&row.activeSeconds<=14400?row.activeSeconds:0;
     if(seconds)success(ctx.profile.addStudyTime(seconds));
     success(ctx.companion.learning(row.eventId,seconds));
     ctx=context(account,ctx.map,null,now);
     changed++;
    }
    const previousStyle=ctx.economy.getState().studyStyle;
    const style=reconcileRoomStyle(previousStyle,wallet.roomStyle,ctx.room);
    if(style!==previousStyle){
     const storage=ctx.estate.storageForRoom(ctx.room),key=account+'-account-v1';
     const raw=JSON.parse(storage.getItem(key));
     raw.studyStyle=style;
     storage.setItem(key,JSON.stringify(raw));
     ctx=context(account,ctx.map,null,now);
    }
    if(changed||style!==previousStyle){
     if(changed)settle(ctx,now);
     const saved=await repository.saveWithin(c,account,home.revision,Object.fromEntries(ctx.map),{trustedAuthority:true});
     if(!saved.ok)throw fail(saved.message,saved.code);
    }
    if(persistentCursor&&next>committed){
     await c.execute('INSERT INTO room_learning_sync(account_key,credit_cursor) VALUES(?,?) ON DUPLICATE KEY UPDATE credit_cursor=GREATEST(credit_cursor,?)',[account,next,next]);
    }
    await c.commit();
    credited+=changed;
   }catch(error){await c.rollback();throw error;}finally{c.release();}
   if(!persistentCursor||!wallet.hasMore)return {ok:true,credited};
   after=next;
  }
  return {ok:true,credited,pending:true};
 }
 return {act,syncLearning};
}
