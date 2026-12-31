import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { loadConfig, connectionOptions } from './config.mjs';

test('moderation queue prioritizes privacy, requires an operator and records a single concurrent receipt',
 {skip:process.env.PET_ROOM_SOCIAL_INTEGRATION!=='1'}, async()=>{
  const config = await loadConfig();
  const connection = await mysql.createConnection(connectionOptions(config));
  const script = fileURLToPath(new URL('./moderate-chat.mjs',import.meta.url));
  const people = ['review-sender-', 'review-recipient-'].map(prefix=>prefix+randomBytes(8).toString('hex'));
  const child = promisify(execFile);
  const run = (args,reviewer) => child(process.execPath,[script,...args],{
    env:{...process.env,PET_ROOM_MYSQL_ADMIN_CONFIG:config.configFile,PET_ROOM_MODERATOR_ID:reviewer||''},
  }).then(({stdout})=>JSON.parse(stdout));
  let id;
  try{
   for(const key of people) await connection.execute(
    'INSERT INTO social_accounts(account_key,public_id,display_name,password_salt,password_hash,created_at) VALUES(?,?,?,NULL,NULL,UTC_TIMESTAMP(3))',
    [key,'PET-'+randomBytes(5).toString('hex').toUpperCase(),'审核测试'],
   );
   await connection.execute(
    'INSERT INTO social_messages(sender_key,recipient_key,client_id,body,created_at) VALUES(?,?,?,?,UTC_TIMESTAMP(3))',
    [...people,'review-fixture','用于测试的普通消息'],
   );
   const [[message]] = await connection.execute("SELECT CAST(message_id AS CHAR) id FROM social_messages WHERE sender_key=? AND client_id='review-fixture'",[people[0]]);
   id=message.id;
   await connection.execute("INSERT INTO room_chat_reports(reporter_key,message_id,reason) VALUES(?,?,'privacy')",[people[1],id]);
   const queue = await run(['pending']);
   const pending=queue.find(row=>row.id===id);
   assert(pending);
   const [[{epochMs}]]=await connection.execute("SELECT UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000 AS epochMs");
   assert(Math.abs(Date.parse(pending.created_at)-Number(epochMs))<60000,
     'reported time offset (minutes): '+Math.round((Date.parse(pending.created_at)-Number(epochMs))/60000));
   assert.equal(Date.parse(pending.due_at)-Date.parse(pending.created_at),4*3600_000);
   await assert.rejects(run(['resolve',id,'reviewed']), /PET_ROOM_MODERATOR_ID/);
   const concurrent=await Promise.all([run(['resolve',id,'reviewed'],'qa-a'),run(['resolve',id,'reviewed'],'qa-b')]);
   assert.deepEqual(concurrent.map(item=>item.updated).sort(),[0,1]);
   const [receipt]=await run(['inspect',id]);
   assert.equal(receipt.state,'reviewed');
   assert.match(receipt.reviewer,/^qa-[ab]$/);
   assert(receipt.reviewed_at);
   assert.equal(receipt.created_at,pending.created_at);
   assert(Math.abs(Date.parse(receipt.reviewed_at)-Number(epochMs))<60000);
  }finally{
   if(id){
    await connection.execute('DELETE FROM room_chat_review_receipts WHERE message_id=?',[id]);
    await connection.execute('DELETE FROM room_chat_reports WHERE message_id=?',[id]);
   }
   await connection.execute('DELETE FROM social_accounts WHERE account_key IN (?,?)',people);
   await connection.end();
  }
 });
