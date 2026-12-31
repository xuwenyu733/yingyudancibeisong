import {requireSharing,socialName,learner} from './room-privacy.mjs';
import {createHash,randomBytes} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {requestWindow} from './request-window.mjs';
import {databaseNow,postCutoff,postLifetimeSeconds} from './database-clock.mjs';
const civilMillis='UNIX_TIMESTAMP(created_at)*1000';
const toInstant=value=>new Date(Number(value)).toISOString();
const parse=value=>typeof value==='string'?JSON.parse(value):value;
const fail=(status,message,code='LIFE_REJECTED')=>Object.assign(new Error(message),{status,code});
const title=value=>{if(typeof value!=='string')throw fail(400,'请填写作品标题');const text=value.trim().replace(/[<>\u0000-\u001f]/g,'');if(!text||[...text].length>40)throw fail(400,'标题需要1至40个字');return text;};
const key=value=>typeof value==='string'&&/^[a-zA-Z0-9:_-]{1,80}$/.test(value);
const hash=value=>createHash('sha256').update(JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b))))).digest('hex');
const schema={
 'focus-challenge':['id'],'claim-challenge':['id'],'collect-stamp':['id'],'feed-pet':['id'],
 'starter-kit':[],'practice-craft':['id'],'accept-quest':['id'],'claim-quest':['id'],'claim-set':['id'],craft:['id'],'buy-material':['id','quantity'],plant:['slot','crop'],water:['slot'],harvest:['slot'],cook:['id'],deliver:['id'],'choose-job':['id'],'claim-career':['id'],'wear-career':['id'],'story-next':['choice','photoId'],
 'photo-save':['title','image','draftId','phraseId'],'photo-delete':['id'],'publish':['photoId','title','theme','designCode'],'post-delete':['id'],reaction:['id','reaction'],favorite:['id','enabled'],'restore-rewards':[],
};
export async function createRoomLifeService(pool,{repository,validate,sourceRoot,clock,managedSharing=false,designCodes=true}={}){
 const load=name=>import(pathToFileURL(resolve(sourceRoot,name)).href);
 const [{LIFE_CATALOG:catalog},{newLifeState,validateLifeState,applyLifeAction},{createEstateStore},{createEconomy,placedFurnitureKinds},{createCompanionStore,COMPANION_SUFFIX},{giftSku}]=await Promise.all(['life-catalog.mjs','life-engine.mjs','estate-state.mjs','economy.mjs','companion-state.mjs','gift-catalog.mjs'].map(load));
 const {HOME_CHALLENGES,evaluateHomeChallenge}=await load('room-adventures.mjs');
 const now=c=>clock?clock():databaseNow(c);
 async function initialize(c,account){await c.execute('INSERT IGNORE INTO room_life_accounts(account_key,state) VALUES(?,?)',[account,JSON.stringify(newLifeState())]);}
 function homeContext(account,home,roomId){
  if(!home.entries)throw fail(409,'请先打开仓鼠屋，等待装修同步完成');const saved=validate(account,home.entries).archive,estate=saved.estate;
  const room=estate.rooms.find(x=>x.id===(roomId||estate.activeRoomId));if(!room||room.id!==estate.activeRoomId)throw fail(409,'楼层已切换，请重新打开生活面板');
  const stored=new Set(room.scene.stored),owned=estate.bank.owned;
  return {archive:saved,room,owned,placed:placedFurnitureKinds(owned,stored),hasDrawing:!!room.companion.wallDrawing?.strokes?.length};
 }
 async function readState(account,{connection=pool,album=false,receipt}={}){
  if(receipt!=null&&!key(receipt))throw fail(400,'请核对操作编号。');
  await initialize(connection,account);
  const [rows]=await connection.execute('SELECT revision,state FROM room_life_accounts WHERE account_key=?',[account]),state=validateLifeState(parse(rows[0].state));
  const [photos]=await connection.execute('SELECT photo_id id,room_id roomId'+(album?',title,image,'+civilMillis+' createdAt':'')+' FROM room_life_photos WHERE owner_key=? ORDER BY created_at DESC,photo_id DESC',[account]);
  let sharingAllowed;
  if(album){
   const [policy]=learner(account)&&managedSharing
     ?await connection.execute('SELECT enabled FROM room_share_policy WHERE account_key=?',[account]):[[]];
   sharingAllowed=!learner(account)||!!policy[0]?.enabled;
   const [designs]=sharingAllowed&&designCodes&&photos.length
     ?await connection.execute('SELECT room_id roomId,design_code code FROM social_room_designs WHERE owner_key=? AND updated_at>DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 7 DAY)',[account]):[[]];
   const [live]=await connection.execute(
    'SELECT post_id postId,photo_id photoId,('+civilMillis+'+?) expiresAt FROM room_life_posts WHERE owner_key=? AND created_at>'+postCutoff+' AND created_at<=CURRENT_TIMESTAMP(3)',
    [postLifetimeSeconds*1000,account]);
   for(const photo of photos){
     const post=live.find(p=>p.photoId===photo.id);
     photo.createdAt=toInstant(photo.createdAt);
     if(post)Object.assign(photo,{postId:post.postId,expiresAt:toInstant(post.expiresAt)});
     if(!post){
       const design=designs.find(d=>d.roomId===photo.roomId);
       if(design)photo.availableDesignCode=design.code;
     }
     if(state.phrases?.[photo.id])photo.phraseId=state.phrases[photo.id];
   }
  }
  const [receipts]=receipt?await connection.execute('SELECT 1 FROM room_life_requests WHERE account_key=? AND request_id=?',[account,receipt]):[[]];
  const home=await repository.load(account,{connection});let context=null;if(home.entries)context=homeContext(account,home);
  const roomPhotoCount=context?photos.filter(p=>p.roomId===context.room.id).length:0;const challenges=HOME_CHALLENGES.map(c=>evaluateHomeChallenge(c.id,{state,placed:context?.placed||[],roomArt:context?.room.companion.roomArt,hasDrawing:context?.hasDrawing,roomPhotoCount}));
  return {ok:true,catalog,state,photos,albumLoaded:album,...(album?{sharingAllowed}:{}),...(receipt?{recorded:receipts.length>0}:{}),challenges,roomName:context?.room.name||'',roomArt:context?.room.companion.roomArt||'original',lifeRevision:Number(rows[0].revision),homeRevision:home.revision,activeRoomId:context?.room.id||null,ownedFurniture:context?.owned||[],placedFurniture:context?.placed||[],serverNow:await now(connection)};
 }
 const permittedOwner=managedSharing?"(p.owner_key NOT LIKE 'learner-%' OR EXISTS (SELECT 1 FROM room_share_policy ps WHERE ps.account_key=p.owner_key AND ps.enabled=1))":"p.owner_key NOT LIKE 'learner-%'";
 const visibleSql=`p.created_at>${postCutoff} AND p.created_at<=CURRENT_TIMESTAMP(3) AND ${permittedOwner} AND (p.owner_key=? OR (EXISTS(SELECT 1 FROM social_friendships f WHERE f.state='accepted' AND ((f.user_a=? AND f.user_b=p.owner_key) OR (f.user_b=? AND f.user_a=p.owner_key))) AND NOT EXISTS(SELECT 1 FROM social_blocks b WHERE (b.owner_key=? AND b.peer_key=p.owner_key) OR (b.peer_key=? AND b.owner_key=p.owner_key))))`;
 const visibility=account=>[account,account,account,account,account];
 async function visiblePost(c,account,id){if(!/^[a-f0-9]{32}$/.test(id||''))throw fail(400,'作品编号无效');const [rows]=await c.execute(`SELECT p.* FROM room_life_posts p WHERE p.post_id=? AND ${visibleSql}`,[id,...visibility(account)]);if(!rows.length)throw fail(404,'作品已删除，或你与作者尚未互为好友');return rows[0];}
 async function gallery(account,{page=0,favorites=false,cursor}={}){
  if(!Number.isInteger(page)||page<0||page>100)throw fail(400,'作品页码无效');
  const filter=favorites?' AND EXISTS(SELECT 1 FROM room_life_favorites f WHERE f.post_id=p.post_id AND f.account_key=?)':'';
  const args=[...visibility(account),...(favorites?[account]:[])];
  const [counts]=await pool.execute(`SELECT COUNT(*) count FROM room_life_posts p WHERE ${visibleSql}${filter}`,args);
  if(cursor&&!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{6}_[0-9a-f]{32}$/.test(cursor))throw fail(400,'请刷新作品列表');
  const seek=cursor?' AND (p.created_at,p.post_id) < (?,?)':'';
  const params=cursor?cursor.split('_'):[];
  const [posts]=await pool.execute(`SELECT DATE_FORMAT(p.created_at,'%Y-%m-%d %H:%i:%s.%f') marker,p.post_id id,p.title,p.theme,p.image,p.owner_key authorKey,GREATEST(0,ROUND((UNIX_TIMESTAMP(p.created_at)+${postLifetimeSeconds}-UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3)))*1000)) remainingMs,${designCodes?"(SELECT d.design_code FROM social_room_designs d WHERE d.design_code=p.design_code AND d.owner_key=p.owner_key AND d.room_id=p.room_id AND d.updated_at>DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 7 DAY))":"NULL"} designCode,UNIX_TIMESTAMP(p.created_at)*1000 createdAt,a.public_id authorId,a.display_name authorName,p.owner_key=? mine,(SELECT COUNT(*) FROM room_life_reactions r WHERE r.post_id=p.post_id) reactions,(SELECT reaction FROM room_life_reactions r WHERE r.post_id=p.post_id AND r.account_key=?) reaction,EXISTS(SELECT 1 FROM room_life_favorites f WHERE f.post_id=p.post_id AND f.account_key=?) favorite FROM room_life_posts p JOIN social_accounts a ON a.account_key=p.owner_key WHERE ${visibleSql}${filter} ${seek} ORDER BY p.created_at DESC,p.post_id DESC LIMIT 13 OFFSET ${cursor?0:page*12}`,[account,account,account,...args,...params]);
  const more=posts.length>12;if(more)posts.pop();
  const nextCursor=more?posts.at(-1).marker+'_'+posts.at(-1).id:null;
  return {ok:true,nextCursor,posts:posts.map(({authorKey,marker,authorId,...post})=>({...post,createdAt:toInstant(post.createdAt),remainingMs:Number(post.remainingMs),authorName:socialName(authorKey,authorId,post.authorName)})),page,pages:Math.max(1,Math.ceil(Number(counts[0].count)/12)),total:Number(counts[0].count)};
 }
 async function act(account,input){
  if(!input||Object.getPrototypeOf(input)!==Object.prototype||Object.keys(input).some(x=>!['requestId','baseRevision','roomId','issuedAt','action'].includes(x))||!key(input.requestId)||input.requestId.startsWith('economy:')||!Number.isSafeInteger(input.baseRevision)||input.baseRevision<0)throw fail(400,'生活操作格式无效');
  const action=input.action;if(!action||Object.getPrototypeOf(action)!==Object.prototype||!Object.hasOwn(schema,action.type)||Object.keys(action).some(x=>x!=='type'&&!schema[action.type].includes(x)))throw fail(400,'生活操作参数无效');
  const durablePhoto=action.type==='photo-save'&&action.draftId!==undefined;
  if(durablePhoto&&(typeof action.draftId!=='string'||!/^[0-9a-f]{32}$/.test(action.draftId)||!key(input.roomId)))throw fail(400,'明信片草稿编号或楼层无效');
  const durablePhotoId=durablePhoto?hash({account,roomId:input.roomId,draftId:action.draftId}).slice(0,32):null;
  const digest=hash(durablePhoto?{...action,roomId:input.roomId}:action),c=await pool.getConnection();let response;
  try{
   await c.beginTransaction();const [owners]=await c.execute('SELECT account_key FROM social_accounts WHERE account_key=? FOR UPDATE',[account]);if(!owners.length)throw fail(401,'小屋身份已失效');
   await initialize(c,account);
   const [seen]=await c.execute('SELECT body_hash,response FROM room_life_requests WHERE account_key=? AND request_id=?',[account,input.requestId]);
   if(seen.length){if(seen[0].body_hash!==digest)throw fail(409,'这个操作编号已用于另一项操作');const previous=parse(seen[0].response);response={...previous,replayed:true};}
   else {
    if(durablePhotoId){
     const [saved]=await c.execute('SELECT title FROM room_life_photos WHERE photo_id=? AND owner_key=? AND room_id=?',[durablePhotoId,account,input.roomId]);
     if(saved.length){
      const data=await readState(account,{connection:c,album:true});await c.commit();
      return {...data,photoId:durablePhotoId,photoTitle:saved[0].title,homeChanged:false,replayed:true,message:'作品已保存到摄影相册'};
     }
    }
    requestWindow(input,await now(c));
    const [records]=await c.execute('SELECT state FROM room_life_accounts WHERE account_key=? FOR UPDATE',[account]),state=validateLifeState(parse(records[0].state));
    const home=await repository.load(account,{connection:c});if(home.revision!==input.baseRevision)throw fail(409,'房间已被另一窗口更新，请刷新小屋后再操作','LIFE_HOME_CONFLICT');
    const context=homeContext(account,home,input.roomId),timestamp=await now(c);
    const [photoCount]=await c.execute('SELECT COUNT(*) count,COALESCE(SUM(room_id=?),0) room_count FROM room_life_photos WHERE owner_key=?',[context.room.id,account]);
    let result={state,grants:[],gifts:[],message:'已经保存'};
    if(action.type==='photo-save'){
     if(Number(photoCount[0].count)>=8)throw fail(400,'相册最多保存8张作品，请先下载或删除一张');
     if(typeof action.image!=='string'||action.image.length>180000||!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(action.image))throw fail(400,'请保存180KB以内的JPEG作品');
     const bytes=Buffer.from(action.image.split(',')[1],'base64');if(bytes[0]!==255||bytes[1]!==216||bytes[2]!==255||bytes.at(-2)!==255||bytes.at(-1)!==217)throw fail(400,'作品不是有效的JPEG图片');
     const id=durablePhotoId||randomBytes(16).toString('hex'),photoTitle=title(action.title);
     await c.execute('INSERT INTO room_life_photos(photo_id,owner_key,room_id,title,image) VALUES(?,?,?,?,?)',[id,account,context.room.id,photoTitle,action.image]);state.stats.photos++;result.message='作品已保存到摄影相册';
     if(action.phraseId){
       if(!['water','share','record'].includes(action.phraseId))throw fail(400,'未知的双语短句');
       state.phrases??={};state.phrases[id]=action.phraseId;
     }
     if(durablePhoto)Object.assign(result,{photoId:id,photoTitle});
    }else if(action.type==='photo-delete'){
     const [deleted]=await c.execute('DELETE FROM room_life_photos WHERE photo_id=? AND owner_key=?',[String(action.id),account]);if(!deleted.affectedRows)throw fail(404,'这张照片不存在或不属于你');
     const [posts]=await c.execute('DELETE FROM room_life_posts WHERE owner_key=? AND photo_id=?',[account,String(action.id)]);
     if(state.phrases)delete state.phrases[action.id];result.message=posts.affectedRows?'照片已删除，好友展厅中的作品也已撤下':'照片已删除';
    }else if(action.type==='publish'){
     await requireSharing(c,account,managedSharing);
     await c.execute('DELETE FROM room_life_posts WHERE owner_key=? AND created_at<='+postCutoff,[account]);
     if(!catalog.themes.some(x=>x.id===action.theme))throw fail(400,'请选择作品主题');
     const [photos]=await c.execute('SELECT * FROM room_life_photos WHERE photo_id=? AND owner_key=?',[String(action.photoId),account]);if(!photos.length)throw fail(404,'请先保存自己的摄影作品');
     const [existing]=await c.execute('SELECT post_id FROM room_life_posts WHERE owner_key=? AND photo_id=?',[account,action.photoId]);if(existing.length)throw fail(409,'这张作品已经发布，可以在展厅里查看');
     const [count]=await c.execute('SELECT COUNT(*) count FROM room_life_posts WHERE owner_key=?',[account]);if(Number(count[0].count)>=8)throw fail(400,'展厅最多发布8件作品，请先整理旧作品');
     // Publishing a photo is not permission to attach the latest room.
     // Only accept the exact still-live code explicitly selected by its owner.
     let designCode=null;
     if(action.designCode!==undefined){
      if(!designCodes || typeof action.designCode!=='string' || !/^(?:\d{4}|s[0-9a-f]{24})$/.test(action.designCode))
        throw fail(400,'请重新选择可以附上的装修码。');
      const [codes]=await c.execute('SELECT design_code FROM social_room_designs WHERE owner_key=? AND room_id=? AND design_code=? AND updated_at>DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 7 DAY) FOR UPDATE',[account,photos[0].room_id,action.designCode]);
      if(!codes.length)throw fail(409,'装修码已变化，作品还没有发布。请重新打开相册核对。','DESIGN_UPDATED');
      designCode=codes[0].design_code;
     }
     await c.execute('INSERT INTO room_life_posts(post_id,owner_key,photo_id,room_id,title,theme,image,design_code) VALUES(?,?,?,?,?,?,?,?)',[randomBytes(16).toString('hex'),account,action.photoId,photos[0].room_id,title(action.title),action.theme,photos[0].image,designCode]);state.stats.published++;result.message='作品已发布，好友可见 7 天，随时可以撤下';
    }else if(action.type==='post-delete'){
     const [deleted]=await c.execute('DELETE FROM room_life_posts WHERE post_id=? AND owner_key=?',[String(action.id),account]);if(!deleted.affectedRows)throw fail(404,'这件作品不存在或不属于你');result.message='作品已从展厅移除';
    }else if(action.type==='reaction'||action.type==='favorite'){
     const post=await visiblePost(c,account,action.id);
     if(action.type==='reaction'){
      if(post.owner_key===account)throw fail(400,'把表情留给朋友的作品吧');if(!['like','creative','cozy',null].includes(action.reaction))throw fail(400,'请使用好看、有创意或温馨表情');
      if(action.reaction===null)await c.execute('DELETE FROM room_life_reactions WHERE post_id=? AND account_key=?',[post.post_id,account]);else await c.execute('INSERT INTO room_life_reactions(post_id,account_key,reaction) VALUES(?,?,?) ON DUPLICATE KEY UPDATE reaction=VALUES(reaction)',[post.post_id,account,action.reaction]);
     }else{if(typeof action.enabled!=='boolean')throw fail(400,'收藏状态无效');if(action.enabled)await c.execute('INSERT IGNORE INTO room_life_favorites(post_id,account_key) VALUES(?,?)',[post.post_id,account]);else await c.execute('DELETE FROM room_life_favorites WHERE post_id=? AND account_key=?',[post.post_id,account]);}result.message='作品互动已保存';
    }else {
      if(action.type==='story-next'&&action.photoId){
        const [selected]=await c.execute('SELECT photo_id FROM room_life_photos WHERE owner_key=? AND room_id=? AND photo_id=?',[account,context.room.id,action.photoId]);
        if(!selected.length)throw fail(400,'请在这层选择仍在私人相册里的作品。');
      }
      result=applyLifeAction(state,action,{now:timestamp,owned:context.owned,placed:context.placed,hasDrawing:context.hasDrawing,photoCount:Number(photoCount[0].count),roomPhotoCount:Number(photoCount[0].room_count),roomArt:context.room.companion.roomArt,roomId:context.room.id,roomName:context.room.name});}
    let committed={ok:true,revision:home.revision,unchanged:true};
    if(result.grants.length||result.gifts.length||result.outfitHat){
     const map=new Map(Object.entries(home.entries)),adapter={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)},estate=createEstateStore({storageAdapter:adapter,storageKey:account}),facade=estate.storageForRoom(context.room.id),economy=createEconomy({storageAdapter:facade,storageKey:account+'-account-v1'});
     for(const sku of result.grants){const granted=economy.grantFurniture(sku,'life:'+input.requestId+':'+sku);if(!granted.ok)throw fail(409,granted.message||'制作家具保存失败');}
     const companion=createCompanionStore({adapter:facade,key:account+COMPANION_SUFFIX}),value=companion.getState();delete value.valid;delete value.error;
     for(const g of result.gifts){if(!value.rewards.some(x=>x.id===g.id))value.rewards.push(g);const granted=economy.grantGift(giftSku(g),'life:'+input.requestId+':'+g.id);if(!granted.ok)throw fail(409,granted.message||'纪念摆件保存失败');}
     if(result.outfitHat)value.outfit.hat=result.outfitHat;const replaced=companion.replace(value);if(!replaced.ok)throw fail(409,replaced.message);
     committed=await repository.saveWithin(c,account,home.revision,Object.fromEntries(map),{trustedAuthority:true});if(!committed.ok)throw fail(409,committed.message,'LIFE_HOME_CONFLICT');
    }
    await c.execute('UPDATE room_life_accounts SET revision=revision+1,state=?,updated_at=UTC_TIMESTAMP(3) WHERE account_key=?',[JSON.stringify(validateLifeState(result.state)),account]);
    response={ok:true,message:result.message,...(result.photoId?{photoId:result.photoId,photoTitle:result.photoTitle}:{}),homeChanged:!committed.unchanged,requestWindowUntil:input.issuedAt+5*60000};
    await c.execute('INSERT INTO room_life_requests(account_key,request_id,body_hash,response) VALUES(?,?,?,?)',[account,input.requestId,digest,JSON.stringify(response)]);
   }
   const data=await readState(account,{connection:c,album:['photo-save','photo-delete','publish','post-delete'].includes(action.type)});if(response.homeChanged)response.home=await repository.load(account,{connection:c});
   await c.commit();return {...response,...data};
  }catch(error){await c.rollback();throw error;}finally{c.release();}
 }
 return {state:readState,act,gallery};
}
