import {createHash} from 'node:crypto';

const problem=(status,code,message)=>Object.assign(new Error(message),{status,code});
const keyDigest=key=>createHash('sha256').update('room-erasure:'+key).digest('hex');
export const learner=key=>typeof key==='string' && key.startsWith('learner-');
export const privacyTables=['room_share_policy','room_retired_codes','room_erasure_guards'];
export function requirePrivacy(available) {
  if(!available)throw problem(503,'PRIVACY_MIGRATION_REQUIRED','小屋隐私设置尚未升级，请联系管理员。');
}

// Use only the public ID. This also masks every legacy display name on read,
// before a returning child has had a chance to re-enter the room.
export function socialName(key,publicId,name){
  if(!learner(key))return name;
  const suffix=String(publicId||'').slice(-4);
  return '森林伙伴'+suffix;
}
export async function guardErasure(c,key) {
  const [rows]=await c.execute('SELECT key_digest FROM room_erasure_guards WHERE key_digest=? AND until_at>UTC_TIMESTAMP(3) FOR UPDATE',[keyDigest(key)]);
  if(rows.length)throw problem(409,'ROOM_ERASED','小屋资料已清除，请返回学习页刷新。');
}
export async function requireSharing(c,key,managed) {
  if(!learner(key))return;
  requirePrivacy(managed);
  const [rows]=await c.execute('SELECT enabled FROM room_share_policy WHERE account_key=? FOR UPDATE',[key]);
  if(!rows[0]?.enabled)throw problem(403,'SHARING_DISABLED','请家长在家长中心开启好友分享。可以先保存到自己的相册。');
}

// This is used in both lookup and paid copy. A code is a locator only.
export async function readSharedDesign(c,viewer,code,managed,{lock=false}={}) {
  const allowed=managed?"(d.owner_key NOT LIKE 'learner-%' OR EXISTS (SELECT 1 FROM room_share_policy s WHERE s.account_key=d.owner_key AND s.enabled=1))":"d.owner_key NOT LIKE 'learner-%'";
  const [rows]=await c.execute(`SELECT d.snapshot_json,d.design_code,d.revision,d.owner_key,a.public_id,a.display_name
    FROM social_room_designs d JOIN social_accounts a ON a.account_key=d.owner_key
    WHERE d.design_code=? AND d.updated_at>DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 7 DAY)
      AND ${allowed} AND (d.owner_key=? OR (
        EXISTS (SELECT 1 FROM social_friendships f WHERE f.user_a=LEAST(d.owner_key,?) AND f.user_b=GREATEST(d.owner_key,?) AND f.state='accepted')
        AND NOT EXISTS (SELECT 1 FROM social_blocks b WHERE (b.owner_key=? AND b.peer_key=d.owner_key) OR (b.owner_key=d.owner_key AND b.peer_key=?))))${lock?' FOR SHARE':''}`,
    [code,viewer,viewer,viewer,viewer,viewer]);
  if(!rows.length)throw problem(404,'DESIGN_NOT_FOUND','没有可用的装修码。请确认仍是好友，且分享未过期或撤回。');
  return rows[0];
}
export async function withdrawDesign(c,key,roomId,{managed=true,life=true}={}) {
  const where='owner_key=?'+(roomId?' AND room_id=?':'');
  const args=roomId?[key,roomId]:[key];
  if(managed)await c.execute('INSERT IGNORE INTO room_retired_codes(design_code) SELECT design_code FROM social_room_designs WHERE '+where,args);
  if(life)await c.execute('UPDATE room_life_posts SET design_code=NULL WHERE '+where,args);
  const [removed]=await c.execute('DELETE FROM social_room_designs WHERE '+where,args);
  return removed.affectedRows;
}
export async function clearConversation(c,key,peer){
  if(peer)return c.execute('DELETE FROM social_messages WHERE (sender_key=? AND recipient_key=?) OR (sender_key=? AND recipient_key=?)',[key,peer,peer,key]);
  return c.execute('DELETE FROM social_messages WHERE sender_key=? OR recipient_key=?',[key,key]);
}

export async function changeSharing(c,key,enabled,tables) {
  if(enabled!==undefined)requirePrivacy(tables.has('room_share_policy'));
  if(!tables.has('room_share_policy'))return false;
  const [prior]=await c.execute('SELECT enabled FROM room_share_policy WHERE account_key=? FOR UPDATE',[key]);
  if(enabled===undefined)return Boolean(prior[0]?.enabled);
  // Disable immediately. First consent is never retroactive for pre-upgrade posts.
  if(!enabled||!prior[0]?.enabled){
    if(tables.has('room_life_posts'))await c.execute('DELETE FROM room_life_posts WHERE owner_key=?',[key]);
    if(tables.has('social_room_designs'))await withdrawDesign(c,key,null,{life:false});
  }
  await c.execute('INSERT INTO room_share_policy(account_key,enabled) VALUES(?,?) ON DUPLICATE KEY UPDATE enabled=?',[key,enabled,enabled]);
  return enabled;
}

export async function eraseLearningRoom(c,key,tables){
  if(!learner(key))throw problem(403,'NOT_LEARNER','请从家庭账号清除当前孩子的小屋。');
  requirePrivacy(privacyTables.every(table=>tables.has(table)));
  // Serialize with a late ticket and all writes. Only a short-lived digest
  // guards the interval before the learning server removes the profile.
  await c.execute('INSERT INTO room_erasure_guards(key_digest,until_at) VALUES(?,DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 24 HOUR)) ON DUPLICATE KEY UPDATE until_at=DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 24 HOUR)',[keyDigest(key)]);
  if(tables.has('social_room_designs'))await withdrawDesign(c,key,null,{life:false});
  if(tables.has('room_chat_review_receipts'))await c.execute('DELETE r FROM room_chat_review_receipts r JOIN room_chat_reports p ON p.message_id=r.message_id WHERE p.reporter_key=?',[key]);
  if(tables.has('room_chat_reports'))await c.execute('DELETE FROM room_chat_reports WHERE reporter_key=?',[key]);
  for(const table of ['room_chat_policy','room_visit_policy','room_share_policy','room_learning_sync']){
    if(tables.has(table))await c.execute('DELETE FROM '+table+' WHERE account_key=?',[key]);
  }
  // The three roots are intentionally independent in older databases.
  // Child tables, session bindings and reactions cascade from these roots.
  await c.execute('DELETE FROM social_accounts WHERE account_key=?',[key]);
  await c.execute('DELETE FROM usr_accounts WHERE account_key=?',[key]);
  await c.execute('DELETE FROM sys_save_slots WHERE namespace=?',[key]);
}
