import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import mysql from 'mysql2/promise';
import {connectionOptions,loadConfig} from './config.mjs';
import {createRoomUsageService} from './room-usage-service.mjs';

test('real MySQL splits unsettled online time across Beijing 08:00 exactly once', {skip:process.env.PET_ROOM_SOCIAL_INTEGRATION!=='1'}, async()=>{
 const pool=mysql.createPool(connectionOptions(await loadConfig()));
 const boundary=Date.UTC(2026,11,11),keys=[];
 let now=boundary-7000;
 const usage=createRoomUsageService(pool,{clock:()=>now});
 async function account(){
  const key='learner-usage-qa-'+randomBytes(12).toString('hex');
  await pool.execute('INSERT INTO social_accounts(account_key,public_id,display_name,password_salt,password_hash) VALUES(?,?,?,NULL,NULL)',[key,'PET-'+randomBytes(5).toString('hex').toUpperCase(),'在线统计测试']);
  keys.push(key);return key;
 }
 const heartbeat=(key,sessionId,sequence,active=true)=>usage.update(key,{sessionId,sequence,active});
 async function totals(key){
  const [rows]=await pool.execute("SELECT DATE_FORMAT(usage_day,'%Y-%m-%d') AS day_key,used_ms FROM room_usage_days WHERE account_key=? ORDER BY usage_day",[key]);
  return rows.map(row=>[row.day_key,Number(row.used_ms)]);
 }
 try{
  const first=await account(),second=await account();
  await heartbeat(first,'left',1);
  now=boundary-5000;await heartbeat(first,'right',1);
  now=boundary-2000;
  const concurrent=await Promise.all([heartbeat(first,'left',2),heartbeat(first,'right',2)]);
  assert.deepEqual(concurrent.map(result=>result.usedMs),[5000,5000]);
  now=boundary+3000;
  const newest=await heartbeat(first,'left',3);
  assert.equal(newest.period,'2026-12-11');assert.equal(newest.usedMs,3000);
  assert.equal(newest.allowed,true);assert.equal(newest.limitsEnabled,false);
  now=boundary+5000;await heartbeat(first,'right',3,false);
  now=boundary+8000;await heartbeat(first,'left',4,false);
  now=boundary+9000;await heartbeat(first,'left',3); // Out-of-order events cannot resume a closed lease.
  now=boundary+60000;assert.equal((await usage.update(first)).usedMs,8000);
  assert.deepEqual(await totals(first),[['2026-12-10',7000],['2026-12-11',8000]]);

  now=boundary-10000;await heartbeat(second,'offline',1);
  now=boundary+3*86400000;
  assert.equal((await usage.update(second)).usedMs,0);
  assert.deepEqual(await totals(second),[['2026-12-10',10000],['2026-12-11',5000],['2026-12-14',0]]);
  assert.equal((await usage.update(second)).usedMs,0);
 }finally{
  try{for(const key of keys)await pool.execute('DELETE FROM social_accounts WHERE account_key=?',[key]);}
  finally{await pool.end();}
 }
});
