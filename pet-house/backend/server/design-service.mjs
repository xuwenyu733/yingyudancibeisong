import {readSharedDesign,requireSharing,withdrawDesign,socialName} from './room-privacy.mjs';
import {entryTransaction} from './entry-transaction.mjs';
import {randomBytes,randomInt} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const fail=(status,code,message)=>Object.assign(new Error(message),{status,code});
export async function createDesignService(pool,{repository,validate,sourceRoot,managedSharing=false,withGallery=false,extendedCodes=false,chooseCode=()=>String(randomInt(10000)).padStart(4,'0')}={}){
 const {snapshotRoom}=await import(pathToFileURL(resolve(sourceRoot,'room-world.mjs')).href),{createPublishedDesign,designForPublication}=await import(pathToFileURL(resolve(sourceRoot,'design-plan.mjs')).href);
 const limits=new Map();
 function limit(key,max){const now=Date.now();if(limits.size>10000)for(const [key,value]of limits)if(value.until<now)limits.delete(key);let value=limits.get(key);if(!value||value.until<now){value={count:0,until:now+60000};limits.set(key,value);}if(++value.count>max)throw fail(429,'RATE_LIMIT','查询装修码太频繁，请稍后重试');}
 async function publish(me,roomId,options={}){
  const {includeRoomName,includeDrawings,expectedRevision}=options;
  if([includeRoomName,includeDrawings].some(flag=>flag!==undefined&&typeof flag!=='boolean')||
     expectedRevision!==undefined&&(!Number.isSafeInteger(expectedRevision)||expectedRevision<0)){
   throw fail(400,'INVALID_REQUEST','请重新核对分享选项');
  }
  limit('publish:'+me.accountKey,20);if(typeof roomId!=='string'||!/^room-[1-6]$/.test(roomId))throw fail(400,'INVALID_ROOM','请选择自己的楼层');
  const connection=await pool.getConnection();
  try{
   await connection.beginTransaction();const [owners]=await connection.execute('SELECT account_key FROM social_accounts WHERE account_key=? FOR UPDATE',[me.accountKey]);
   if(!owners.length)throw fail(401,'NOT_SIGNED_IN','请重新登录小屋。');
   await requireSharing(connection,me.accountKey,managedSharing);
   const saved=await repository.load(me.accountKey,{connection});if(!saved.entries)throw fail(409,'SAVE_FIRST','请先完成装修并同步小屋');
   if((expectedRevision!==undefined||includeDrawings||includeRoomName)&&expectedRevision!==saved.revision){
     throw fail(409,'DESIGN_CHANGED','小屋刚刚有修改，请重新查看后再发布。');
   }
   const valid=validate(me.accountKey,saved.entries),room=valid.archive.estate.rooms.find(item=>item.id===roomId);if(!room)throw fail(404,'ROOM_NOT_FOUND','这层楼还没有建好');
   const snapshot=designForPublication(snapshotRoom(room,{storageKey:me.accountKey,
     legacyLayout:roomId==='room-1'?saved.entries[me.accountKey]:undefined}),{includeRoomName,includeDrawings});
   const raw=JSON.stringify(snapshot);
   if(Buffer.byteLength(raw)>2*1024*1024)throw fail(413,'DESIGN_TOO_LARGE','装修内容太大，请减少手绘后再分享');
   const [existing]=await connection.execute('SELECT design_code,revision,updated_at<=DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 7 DAY) expired FROM social_room_designs WHERE owner_key=? AND room_id=?',[me.accountKey,roomId]);let code,revision;
   if(existing[0]?.expired)await withdrawDesign(connection,me.accountKey,roomId,{managed:managedSharing,life:withGallery});
   if(existing.length&&!existing[0].expired){code=existing[0].design_code;revision=existing[0].revision+1;await connection.execute('UPDATE social_room_designs SET snapshot_json=?,revision=?,updated_at=UTC_TIMESTAMP(3) WHERE design_code=?',[raw,revision,code]);}
   else{
    const [rows]=await connection.execute(extendedCodes?'SELECT design_code FROM social_room_designs WHERE CHAR_LENGTH(design_code)=4':'SELECT design_code FROM social_room_designs');const used=new Set(rows.map(row=>row.design_code));
    if(managedSharing){
     const [retired]=await connection.execute('SELECT design_code FROM room_retired_codes WHERE CHAR_LENGTH(design_code)=4');
     for(const row of retired)used.add(row.design_code);
    }
    // 4 位码空间为 0000-9999；已满则直接失败，避免每次发布都做上万次插入试探。
    if(used.size>=10000&&!extendedCodes)throw fail(409,'DESIGN_CODES_FULL','4位装修码已全部分配，请升级数据库后使用分享链接');
    // 优先随机候选；仅当随机候选不足时顺序补齐一个未用码，把插入尝试限制在常数次内。
    const candidates=[];
    for(let i=0;i<8;i++){const value=chooseCode();if(/^\d{4}$/.test(value)&&!used.has(value)&&!candidates.includes(value))candidates.push(value);}
    for(let i=0;i<10000&&candidates.length<2;i++){const value=String(i).padStart(4,'0');if(!used.has(value)&&!candidates.includes(value))candidates.push(value);}
    if(extendedCodes) candidates.push('s'+randomBytes(12).toString('hex'));
    for(const value of candidates){try{await connection.execute('INSERT INTO social_room_designs(design_code,owner_key,room_id,snapshot_json,revision,created_at,updated_at) VALUES(?,?,?,?,1,UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))',[value,me.accountKey,roomId,raw]);code=value;revision=1;break;}catch(error){if(error.code!=='ER_DUP_ENTRY')throw error;}}
    if(!code)throw fail(409,'DESIGN_CODES_FULL','4位装修码已全部分配，请联系管理员扩充分享方式');
   }
   const [stamp]=managedSharing?await connection.execute('SELECT DATE_ADD(updated_at,INTERVAL 7 DAY) expiresAt FROM social_room_designs WHERE design_code=?',[code]):[[]];
   await connection.commit();return {ok:true,code,revision,name:snapshot.name,expiresAt:stamp[0]?.expiresAt};
  }catch(error){await connection.rollback();throw error;}finally{connection.release();}
 }
 async function current(me,roomId){
  if(typeof roomId!=='string'||!/^room-[1-6]$/.test(roomId))throw fail(400,'INVALID_ROOM','请选择自己的楼层');
  limit('current:'+me.accountKey,60);
  const allowed=managedSharing?"(d.owner_key NOT LIKE 'learner-%' OR EXISTS (SELECT 1 FROM room_share_policy p WHERE p.account_key=d.owner_key AND p.enabled=1))":"d.owner_key NOT LIKE 'learner-%'";
  const [rows]=await pool.execute(`SELECT d.design_code code, d.revision, DATE_ADD(d.updated_at,INTERVAL 7 DAY) expiresAt,
   JSON_UNQUOTE(JSON_EXTRACT(d.snapshot_json,'$.name')) name FROM social_room_designs d
   WHERE d.owner_key=? AND d.room_id=? AND d.updated_at>DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 7 DAY) AND ${allowed}`,[me.accountKey,roomId]);
  return rows.length?{ok:true,...rows[0]}:{ok:true,code:null};
 }
 async function find(me,code){
  limit('read:'+me.accountKey,60);
  if(typeof code!=='string'||!/^(?:\d{4}|s[0-9a-f]{24})$/.test(code))throw fail(400,'INVALID_CODE','请输入4位装修码或分享链接里的编号');
  const row=await readSharedDesign(pool,me.accountKey,code,managedSharing);
  const snapshot=createPublishedDesign(typeof row.snapshot_json==='string'?JSON.parse(row.snapshot_json):row.snapshot_json);
  return {ok:true,code:row.design_code,revision:row.revision,name:snapshot.name,authorName:socialName(row.owner_key,row.public_id,row.display_name),snapshot};
 }
 async function revoke(me,roomId){
  limit('revoke:'+me.accountKey,20);
  if(typeof roomId!=='string'||!/^room-[1-6]$/.test(roomId))throw fail(400,'INVALID_ROOM','请选择自己的楼层');
  return entryTransaction(pool,async c=>{
   await c.execute('SELECT account_key FROM social_accounts WHERE account_key=? FOR UPDATE',[me.accountKey]);
   const count=await withdrawDesign(c,me.accountKey,roomId,{managed:managedSharing,life:withGallery});
   return {ok:true,revoked:count>0};
  });
 }
 return {publish,find,revoke,current};
}
