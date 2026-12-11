import {ROOM_TIME_POLICY,roomDay,settleRoomTime,roomTimeStatus} from './room-time-policy.mjs';
import {databaseNow} from './database-clock.mjs';
const fail=(status,message)=>Object.assign(new Error(message),{status});
export function createRoomUsageService(pool,{clock,policy=ROOM_TIME_POLICY}={}){
 async function update(accountKey,input={}){
  const {sessionId,sequence,active}=input;
  if(sessionId!==undefined&&(!/^[a-zA-Z0-9_-]{1,64}$/.test(sessionId)||!Number.isSafeInteger(sequence)||sequence<1||typeof active!=='boolean'))throw fail(400,'在线心跳格式无效');
  const c=await pool.getConnection();
  try{
   await c.beginTransaction();
   const [owners]=await c.execute('SELECT account_key FROM social_accounts WHERE account_key=? FOR UPDATE',[accountKey]);if(!owners.length)throw fail(401,'请从学习页面重新打开小屋');
   const now=clock?clock():await databaseNow(c),day=roomDay(now);
   // The owner row serializes writes for this child's sessions across all windows.
   const [rows]=await c.execute("SELECT used_ms,settled_ms,last_active_ms,DATE_FORMAT(usage_day,'%Y-%m-%d') AS day_key FROM room_usage_days WHERE account_key=? ORDER BY usage_day DESC LIMIT 1",[accountKey]);
   const latest=rows[0],settledBefore=Number(latest?.settled_ms??now);
   const [leases]=await c.execute('SELECT * FROM room_usage_sessions WHERE account_key=?',[accountKey]);
   const intervals=leases.map(lease=>({from:Number(lease.starts_ms),until:Number(lease.until_ms)}));
   const days=new Map([[day.key,day]]);
   for(const lease of intervals){
    const end=Math.min(lease.until,now);
    // A lease may still have unsettled time on the far side of the 08:00 boundary.
    for(let from=Math.max(lease.from,settledBefore);from<end;){
     const period=roomDay(from);days.set(period.key,period);from=period.end;
    }
   }
   let current;
   for(const period of days.values()){
    let row=latest?.day_key===period.key?latest:undefined;
    if(!row&&latest&&period.key<latest.day_key){
     const [earlier]=await c.execute('SELECT used_ms,settled_ms,last_active_ms FROM room_usage_days WHERE account_key=? AND usage_day=?',[accountKey,period.key]);
     row=earlier[0];
    }
    const cutoff=Math.min(now,period.end);
    const state=settleRoomTime({used:Number(row?.used_ms??0),settled:Number(row?.settled_ms??Math.min(cutoff,Math.max(period.start,settledBefore))),lastActive:Number(row?.last_active_ms??0)},intervals,cutoff,period);
    await c.execute('INSERT INTO room_usage_days(account_key,usage_day,used_ms,continuous_ms,settled_ms,last_active_ms,rest_until_ms) VALUES(?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE used_ms=VALUES(used_ms),continuous_ms=VALUES(continuous_ms),settled_ms=VALUES(settled_ms),last_active_ms=VALUES(last_active_ms),rest_until_ms=VALUES(rest_until_ms)',[accountKey,period.key,state.used,state.continuous,state.settled,state.lastActive,state.restUntil]);
    if(period.key===day.key)current=state;
   }
   if(sessionId!==undefined){
    const old=leases.find(x=>x.session_id===sessionId);
    if(!old||sequence>Number(old.sequence_no)){
     const start=old&&Number(old.until_ms)>=now?Number(old.starts_ms):now,until=active?now+policy.leaseMs:now;
     await c.execute('INSERT INTO room_usage_sessions(account_key,session_id,starts_ms,until_ms,sequence_no) VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE starts_ms=VALUES(starts_ms),until_ms=VALUES(until_ms),sequence_no=VALUES(sequence_no)',[accountKey,sessionId,start,until,sequence]);
    }
   }
   await c.execute('DELETE FROM room_usage_sessions WHERE account_key=? AND until_ms<?',[accountKey,now-300_000]);
   await c.commit();return roomTimeStatus(current,now);
  }catch(error){await c.rollback();throw error;}finally{c.release();}
 }
 return {update};
}
