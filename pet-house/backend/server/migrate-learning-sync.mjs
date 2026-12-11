import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import mysql from 'mysql2/promise';
import {loadConfig,connectionOptions} from './config.mjs';
export async function migrateLearningSync({env=process.env,connect=mysql.createConnection}={}){
 const config=await loadConfig({env,admin:true}),connection=await connect({...connectionOptions(config),multipleStatements:true});
 try{
  const [rows]=await connection.query('SELECT DATABASE() database_name');
  if(rows[0]?.database_name!=='pet_room')throw new Error('只允许升级仓鼠屋 pet_room 数据库');
  await connection.query(await readFile(new URL('../migrations/1.6.3-room-learning-sync.sql',import.meta.url),'utf8'));
  const [columns]=await connection.execute("SELECT CHARACTER_MAXIMUM_LENGTH AS size FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='social_room_designs' AND COLUMN_NAME='design_code'");
  if(columns.length&&Number(columns[0].size)<25){
   const [checks]=await connection.execute("SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='social_room_designs' AND CONSTRAINT_NAME='ck_design_code' AND CONSTRAINT_TYPE='CHECK'");
   if(checks.length)await connection.query('ALTER TABLE social_room_designs DROP CHECK ck_design_code');
   await connection.query("ALTER TABLE social_room_designs MODIFY COLUMN design_code VARCHAR(25) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '四位装修码或分享编号'");
  }
  const [checks]=await connection.execute("SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='social_room_designs' AND CONSTRAINT_NAME='ck_design_code' AND CONSTRAINT_TYPE='CHECK'");
  if(columns.length&&!checks.length)await connection.query("ALTER TABLE social_room_designs ADD CONSTRAINT ck_design_code CHECK (design_code REGEXP '^([0-9]{4}|s[0-9a-f]{24})$')");
  await connection.execute("INSERT INTO sys_schema_migrations(version,description) VALUES('1.6.3',?) ON DUPLICATE KEY UPDATE description=VALUES(description)",['学习积分补账和家庭私聊设置']);
  return {ok:true,database:'pet_room',version:'1.6.3'};
 }finally{await connection.end();}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{console.log(JSON.stringify(await migrateLearningSync()));}
 catch(error){console.error(error.code?'学习积分和私聊升级失败：'+error.code:error.message);process.exitCode=1;}
}
