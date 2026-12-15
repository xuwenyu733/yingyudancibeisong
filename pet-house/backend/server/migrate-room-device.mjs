import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import mysql from 'mysql2/promise';
import {loadConfig,connectionOptions} from './config.mjs';

export async function migrateRoomDevice({env=process.env,connect=mysql.createConnection}={}) {
  const config=await loadConfig({env,admin:true});
  const connection=await connect({...connectionOptions(config),multipleStatements:true});
  try {
    const [rows]=await connection.query('SELECT DATABASE() database_name');
    if(rows[0]?.database_name!=='pet_room')throw Error('仅升级 pet_room 数据库。');
    await connection.query(await readFile(new URL('../migrations/1.6.5-room-device.sql',import.meta.url),'utf8'));
    await connection.execute('SELECT ticket_hash,token_hash,status_proof FROM room_device_bindings LIMIT 0');
    return {database:'pet_room',version:'1.6.5'};
  } finally {await connection.end();}
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try {console.log(JSON.stringify(await migrateRoomDevice()));}
  catch(error){console.error('家庭小屋登录升级失败',error.code||'请检查数据库配置');process.exitCode=1;}
}
