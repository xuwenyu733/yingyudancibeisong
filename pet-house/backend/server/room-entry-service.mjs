import {randomBytes,createHash} from 'node:crypto';
import {limitAccountSessions} from './session-maintenance.mjs';
import {entryTransaction} from './entry-transaction.mjs';
const hash=value=>createHash('sha256').update(value).digest('hex');
export const roomLearningKey=(namespace,childId)=>'learner-'+hash(namespace+'|'+childId).slice(0,48);
const fail=(status,message)=>Object.assign(new Error(message),{status});
export function createRoomEntryService(pool,{learningApi='http://127.0.0.1:3010/api',learningIdentityNamespace=learningApi,managedVisits=false,deviceBindings=false,fetcher=fetch,onVerifiedIdentity}={}){
 const upstream=new URL(learningApi);if(!['http:','https:'].includes(upstream.protocol)||upstream.username||upstream.password)throw new Error('学习接口地址无效');
 // Only a check-only proof is kept. A room server never needs to keep
 // the parent's login credential. Both associations expire by FK cascade.
 async function assertActive(proof) {
  if(!proof)return;
  let status;
  try{
   status=await fetcher(learningApi.replace(/\/$/,'')+'/auth/room-status',{
    method:'POST',headers:{Authorization:'RoomCheck '+proof,'Content-Type':'application/json'},
    body:'{}',signal:AbortSignal.timeout(3000),redirect:'error',
   });
  }catch{throw fail(503,'暂时无法确认家庭登录，请稍后重试');}
  if([401,403].includes(status.status))throw fail(401,'家庭登录已退出，请回学习页重新登录');
  if(!status.ok||(await status.json().catch(()=>null))?.active!==true)throw fail(503,'暂时无法确认家庭登录，请稍后重试');
 }
 async function verifySession(token) {
  if(!deviceBindings)return;
  const [links]=await pool.execute('SELECT status_proof FROM room_device_bindings WHERE token_hash=?',[hash(token)]);
  if(links.length)await assertActive(links[0].status_proof);
 }
 async function ticket(authorization,selectedChild){
  if(typeof authorization!=='string'||!/^Bearer [A-Za-z0-9_.-]{20,4096}$/.test(authorization))throw fail(401,'请从已登录的学习页面进入仓鼠屋');
  let response;try{response=await fetcher(learningApi.replace(/\/$/,'')+'/children',{headers:{Authorization:authorization,'X-Room-Binding':'1',...(selectedChild?{'X-Learning-Child':selectedChild}:{})},signal:AbortSignal.timeout(5000),redirect:'error'});}catch{throw fail(503,'暂时无法核验学习账号，请稍后再试');}
  if(response.status===404)throw fail(404,'找不到所选孩子，请返回学习页面重新选择');
  if(!response.ok)throw fail(response.status===401?401:503,'学习账号已失效，请返回学习页面重新登录');
  const proof=response.headers?.get?.('x-room-binding')||'';
  let linked=false;
  try {linked=!!JSON.parse(Buffer.from(authorization.slice(7).split('.')[0],'base64url').toString('utf8')).sid;}catch{/* Different legacy credential. */}
  if((linked||proof) && (!deviceBindings||!/^([0-9a-f-]{36})\.[0-9a-f]{64}$/.test(proof))) {
   throw fail(503,'小屋家庭登录服务需要更新，请联系管理员。');
  }
  const data=await response.json(),child=Array.isArray(data?.items)&&data.items.find(x=>typeof x?.id==='string'&&x.id===data.currentChildId);
  if(!child||child.id.length>160||(selectedChild&&child.id!==selectedChild))throw fail(409,'请先在学习页面选择孩子，再进入仓鼠屋');
  const key=roomLearningKey(learningIdentityNamespace,child.id),name=String(child.nickname||'小屋主人').replace(/[\u0000-\u001f<>]/g,'').slice(0,20)||'小屋主人';
  const issued=await entryTransaction(pool,async c=>{
   let owner;for(let attempt=0;attempt<5;attempt++){
    // INSERT first serializes simultaneous first entries without a stale
    // repeatable-read snapshot. A public-ID collision simply retries.
    await c.execute('INSERT INTO social_accounts(account_key,public_id,display_name,password_salt,password_hash,created_at) VALUES(?,?,?,NULL,NULL,UTC_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE account_key=account_key',[key,'PET-'+randomBytes(5).toString('hex').toUpperCase(),name]);
    const [rows]=await c.execute('SELECT account_key,public_id,display_name FROM social_accounts WHERE account_key=? FOR UPDATE',[key]);if(rows.length){owner=rows[0];break;}
   }
   if(!owner)throw fail(503,'暂时未能准备小屋身份，请重试');
   const secret=randomBytes(32).toString('hex');await c.execute('INSERT INTO room_entry_tickets(ticket_hash,account_key,expires_at) VALUES(?,?,DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 2 MINUTE))',[hash(secret),key]);
   if(proof)await c.execute('INSERT INTO room_device_bindings(ticket_hash,status_proof) VALUES(?,?)',[hash(secret),proof]);
   const [tickets]=await c.execute('SELECT ticket_hash FROM room_entry_tickets WHERE account_key=? ORDER BY (ticket_hash=?) DESC,expires_at DESC',[key,hash(secret)]),expired=tickets.slice(8);
   // Delete known excess primary keys only. NOT IN range deletion can lock
   // adjacent accounts' index gaps and deadlock independent first entries.
   for(let at=0;at<expired.length;at+=200){const hashes=expired.slice(at,at+200).map(row=>row.ticket_hash);await c.execute('DELETE FROM room_entry_tickets WHERE account_key=? AND ticket_hash IN ('+hashes.map(()=>'?').join(',')+')',[key,...hashes]);}
   return {ok:true,ticket:secret,childId:child.id};
  });
  if(onVerifiedIdentity)try{
   const rewards=await onVerifiedIdentity({accountKey:key,authorization,child});
   if(rewards?.pending||rewards?.ok===false)issued.rewardPending=true;
  }catch{
   issued.rewardPending=true;
   console.warn('学习奖励暂未同步，将在下次入屋时重试');
  }
  return issued;
 }
 async function redeem(secret,childId){
  if(typeof secret!=='string'||!/^[a-f0-9]{64}$/.test(secret))throw fail(401,'入屋凭据无效，请从学习页面重新打开');
  if(childId!==undefined&&(typeof childId!=='string'||!/^[a-zA-Z0-9_-]{1,160}$/.test(childId)))throw fail(400,'入屋孩子档案格式无效');
  // Do the network check before taking locks. A delayed/repeated exchange
  // must still match the same single-use ticket inside the transaction.
  if(deviceBindings){
   const [links]=await pool.execute('SELECT status_proof FROM room_device_bindings WHERE ticket_hash=?',[hash(secret)]);
   if(links.length)await assertActive(links[0].status_proof);
  }
  return entryTransaction(pool,async c=>{
   const [candidate]=await c.execute('SELECT account_key FROM room_entry_tickets WHERE ticket_hash=? AND expires_at>UTC_TIMESTAMP(3)',[hash(secret)]);
   if(!candidate.length)throw fail(401,'入屋凭据已用过或已过期，请从学习页面重新打开');
   if(childId!==undefined&&roomLearningKey(learningIdentityNamespace,childId)!==candidate[0].account_key)throw fail(403,'入屋凭据和当前孩子不一致');
   await c.execute('SELECT account_key FROM social_accounts WHERE account_key=? FOR UPDATE',[candidate[0].account_key]);
   const [rows]=await c.execute('SELECT t.account_key,a.public_id,a.display_name FROM room_entry_tickets t JOIN social_accounts a USING(account_key) WHERE t.ticket_hash=? AND t.expires_at>UTC_TIMESTAMP(3) FOR UPDATE',[hash(secret)]);
   if(!rows.length)throw fail(401,'入屋凭据已用过或已过期，请从学习页面重新打开');const owner=rows[0],token=randomBytes(32).toString('hex');
   await c.execute('INSERT INTO social_sessions(token_hash,account_key,expires_at,created_at) VALUES(?,?,DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 24 HOUR),UTC_TIMESTAMP(3))',[hash(token),owner.account_key]);
   if(deviceBindings)await c.execute('UPDATE room_device_bindings SET ticket_hash=NULL,token_hash=? WHERE ticket_hash=?',[hash(token),hash(secret)]);
   await c.execute('DELETE FROM room_entry_tickets WHERE ticket_hash=?',[hash(secret)]);
   await limitAccountSessions(c,owner.account_key,hash(token));
   return {ok:true,accessToken:token,...(childId!==undefined?{childId}:{}),identity:{accountKey:owner.account_key,publicId:owner.public_id,name:owner.display_name}};
  });
 }
 async function guardian(authorization,{username,password,childId,enabled,visitsEnabled}){
  if(typeof authorization!=='string'||!/^Bearer [A-Za-z0-9_.-]{20,4096}$/.test(authorization))throw fail(401,'请先登录家庭账号');
  let response;
  try{
   response=await fetcher(learningApi.replace(/\/$/,'')+'/auth/family/confirm',{
    method:'POST',headers:{Authorization:authorization,'Content-Type':'application/json','X-Learning-Child':childId},
    body:JSON.stringify({username,password}),signal:AbortSignal.timeout(5000),redirect:'error',
   });
  }catch{throw fail(503,'暂时无法验证家庭密码');}
  if(!response.ok)throw fail([401,403,404].includes(response.status)?response.status:503,'无法验证所选孩子或家庭账号密码');
  const result=await response.json();
  if(result.childId!==childId)throw fail(403,'所选孩子不匹配');
  const key=roomLearningKey(learningIdentityNamespace,childId);
  if(visitsEnabled!==undefined&&!managedVisits)throw fail(503,'参观管理数据库尚未升级');
  return entryTransaction(pool,async c=>{
   if(typeof enabled==='boolean')await c.execute('INSERT INTO room_chat_policy(account_key,enabled) VALUES(?,?) ON DUPLICATE KEY UPDATE enabled=?',[key,enabled,enabled]);
   if(typeof visitsEnabled==='boolean'){
    await c.execute('INSERT INTO room_visit_policy(account_key,enabled) VALUES(?,?) ON DUPLICATE KEY UPDATE enabled=?',[key,visitsEnabled,visitsEnabled]);
    if(!visitsEnabled){
     const [visits]=await c.execute("SELECT invitation_id FROM social_invitations WHERE (host_key=? OR guest_key=?) AND state IN ('pending','accepted') ORDER BY invitation_id",[key,key]);
     for(const visit of visits)await c.execute("UPDATE social_invitations SET state='revoked' WHERE invitation_id=? AND state IN ('pending','accepted')",[visit.invitation_id]);
    }
   }
   const [policy]=await c.execute('SELECT enabled FROM room_chat_policy WHERE account_key=?',[key]);
   let allowsVisits=true;
   if(managedVisits){
    const [visits]=await c.execute('SELECT enabled FROM room_visit_policy WHERE account_key=?',[key]);
    allowsVisits=Boolean(visits[0]?.enabled??true);
   }
   return {ok:true,enabled:Boolean(policy[0]?.enabled),visitsEnabled:allowsVisits};
  });
 }
 return {ticket,redeem,guardian,verifySession};
}
