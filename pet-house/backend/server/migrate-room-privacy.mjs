import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import mysql from 'mysql2/promise';
import {loadConfig,connectionOptions} from './config.mjs';

export async function migrateRoomPrivacy({env=process.env,connect=mysql.createConnection}={}) {
  const config=await loadConfig({env,admin:true});
  const c=await connect({...connectionOptions(config),multipleStatements:true});
  try {
    const [rows]=await c.query('SELECT DATABASE() database_name');
    if(rows[0]?.database_name!=='pet_room')throw Error('仅升级 pet_room 数据库。');
    await c.query(await readFile(new URL('../migrations/1.6.6-room-privacy.sql',import.meta.url),'utf8'));
    await c.execute('SELECT account_key,enabled FROM room_share_policy LIMIT 0');
    await c.execute('SELECT design_code FROM room_retired_codes LIMIT 0');
    await c.execute('SELECT key_digest,until_at FROM room_erasure_guards LIMIT 0');
    return {database:'pet_room',version:'1.6.6'};
  } finally {await c.end();}
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try {console.log(JSON.stringify(await migrateRoomPrivacy()));}
  catch(error){console.error('小屋隐私设置升级失败',error.code||'请检查数据库配置');process.exitCode=1;}
}
