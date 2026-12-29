import { databaseIdentity } from '../../pet-house/backend/server/config.mjs';
import { DatabaseSync,backup } from 'node:sqlite';
import { createRequire } from 'node:module';
import { readFile,writeFile,realpath,mkdtemp,unlink,rmdir } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { compareRecovery, inventoryBackups, inspectLearning, pruneExpiredBackups, restoreBackup, sealBackup, verifyBackup } from './sealed-backup.mjs';
import { pathToFileURL } from 'node:url';
import { resolve,join,dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const json = async name=>JSON.parse((await readFile(name,'utf8')).replace(/^\uFEFF/,''));
const opt=v=>'"'+String(v).replaceAll('\\','\\\\').replaceAll('"','\\"').replaceAll('\n','\\n').replaceAll('\r','\\r')+'"';

// This utility backs up application data on the owner's PC only. It never
// copies the LAN CA, pairing key, launch credentials or a browser profile.
export async function backupPreview(config) {
  const plan=await json(config.previewPlan);
  const app=await json(plan.mySqlAppConfig);
  const location=await realpath(config.state);
  if(app.host!=='127.0.0.1'||app.database!=='pet_room'||app.port!==plan.ports.mysql||
     app.user==='root'||plan.ports.learning!==config.ports.learning||plan.ports.room!==config.ports.room||
     !plan.learningIdentityNamespace||!plan.learningDb||!plan.mySqlData) throw Error('预览配置不匹配');
  const mysql=createRequire(resolve(plan.roomBackend,'package.json'))('mysql2/promise');
  return withPrivateCapture(location,async (dir,clientFile)=>{
    const details=await capture(plan,app,mysql,dir,clientFile);
    const result=await sealBackup(location,dir,details);
    // A read-only volume or an older locked backup must not invalidate
    // a new, already verified portable copy.
    const cleanup=await pruneExpiredBackups(location).catch(()=>({removed:0,preserved:1}));
    return {...result,cleanup};
  });
}

// A lock on one file must not leave every other temporary copy in place.
// Attempt only known files in this capture; never recursively remove a directory.
export async function withPrivateCapture(location,work) {
  const parent=await realpath(location);
  const dir=await mkdtemp(join(parent,'.capture-'));
  const clientFile=join(dir,'config-'+randomBytes(8).toString('hex')+'.tmp');
  let result, failure;
  try {result=await work(dir,clientFile)}catch(error){failure=error}
  const errors=[];
  try {
    if(await realpath(dir)!==dir || dirname(dir)!==parent)throw Error('临时目录不匹配');
    for(const file of [clientFile,...['learning.db','learning.db-journal','learning.db-wal','learning.db-shm','room.sql'].map(n=>join(dir,n))]){
      try{await unlink(file)}catch(error){if(error.code!=='ENOENT')errors.push(error)}
    }
    await rmdir(dir);
  }catch(error){errors.push(error)}
  if(errors.length){
    if(failure)errors.unshift(failure);
    throw Object.assign(new AggregateError(errors,
      '临时明文可能未清理完毕。请关闭占用文件的程序，检查家庭数据目录中的 .capture- 临时目录，勿将它转发。'),
      {code:'WQ_CAPTURE_CLEANUP'});
  }
  if(failure)throw failure;
  return result;
}

async function capture(plan,app,mysql,dir,clientFile) {
  const sqlite=join(dir,'learning.db');
  const sql=join(dir,'room.sql');
  const src=new DatabaseSync(plan.learningDb,{readOnly:true});
  try {await backup(src,sqlite);} finally {src.close();}
  const sqliteTables=inspectLearning(sqlite);
  const trusted=process.env.PET_ROOM_MYSQL_PUBLIC_KEY_FILE||app.serverPublicKeyFile;
  const identity=await databaseIdentity(trusted?resolve(dirname(plan.mySqlAppConfig),trusted):join(plan.mySqlData,'public_key.pem'));
  const client=await mysql.createConnection({...identity,host:'127.0.0.1',port:app.port,user:app.user,password:app.password,database:'pet_room'});
  let names;
  try {
    const [[row]]=await client.query('SELECT @@port AS port, @@datadir AS location');
    if(row.port!==app.port||await realpath(row.location)!==await realpath(plan.mySqlData))throw Error('小屋数据库目录不匹配');
    const [available]=await client.query("SELECT TABLE_NAME AS tableName FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME");
    names=available.map(r=>r.tableName);
    if(!['sys_save_slots','social_accounts','room_life_photos'].every(t=>names.includes(t))||names.some(n=>!/^[a-z0-9_]+$/i.test(n)))throw Error('小屋数据表清单异常');
  } finally {await client.end();}
  const program=join(dirname(plan.mySqlBinary),process.platform==='win32'?'mysqldump.exe':'mysqldump');
  const options=['[client]','user='+opt(app.user),'password='+opt(app.password),'host=127.0.0.1','port='+app.port,'protocol=TCP',''].join('\n');
  try {
    await writeFile(clientFile,options,{flag:'wx',mode:0o600});
    await run(program,['--defaults-file='+clientFile,'--single-transaction','--quick','--skip-lock-tables','--skip-add-locks','--skip-add-drop-table','--no-tablespaces','--skip-triggers','--hex-blob','--set-gtid-purged=OFF','--column-statistics=0','--default-character-set=utf8mb4','--result-file='+sql,'pet_room',...names],
        {windowsHide:true,timeout:120000});
  } finally {await unlink(clientFile).catch(error=>{if(error.code!=='ENOENT')throw error;});}
  const missing=new Set(names.map(t=>'CREATE TABLE '+String.fromCharCode(96)+t+String.fromCharCode(96)));
  let tail='';
  for await (const chunk of createReadStream(sql,{encoding:'utf8'})) {
    const text=tail+chunk;
    for(const statement of missing)if(text.includes(statement))missing.delete(statement);
    tail=text.slice(-256);
  }
  if(missing.size||!tail.includes('-- Dump completed on '))throw Error('小屋备份不完整');
  return {roomPort:app.port,namespace:plan.learningIdentityNamespace,sqliteTables,mysqlTables:names.length};
}

if(process.argv[1]&&new URL(import.meta.url).href===pathToFileURL(resolve(process.argv[1])).href) {
  try{
    const [, , action, dir, key, target, current]=process.argv;
    if(action==='inventory' && dir){
      const report=await inventoryBackups(dir);
      console.log(JSON.stringify(report,null,2));
      if(report.overdue || report.uncertain || report.older) console.warn('请检查超期、缺失或未核验的备份，未自动删除。');
    }else if(action==='compare' && dir && key){
      console.log(JSON.stringify(await compareRecovery(join(dir,'learning.db'),key),null,2));
    }else
    if(action==='verify'||action==='restore'){
      if(!dir||!key||(action==='restore'&&!target))throw Error('请提供备份目录、密钥和全新还原目录。');
      const data=action==='restore'?await restoreBackup(dir,key,target,current):await verifyBackup(dir,key);
      console.log(action==='restore'?'已还原到新目录，未导入或覆盖运行库。请先按 restore.json 核对删除、授权与小屋分享状态，不可直接用于上线。':'备份完整性校验通过。',data.sqliteTables,data.mysqlTables);
    }else{
      const result=await backupPreview(await json(resolve(action)));
      console.log('学习资料及小屋数据已加密备份并验证。',result.sqliteTables,result.mysqlTables);
      console.log(result.dir);
      console.log('请另行妥善保管密钥文件，不要与备份一起发送。',result.keyFile);
      if(result.cleanup.preserved)console.log('部分旧备份无法安全清理，已保留。');
    }
  }catch(e){console.error('操作未完成，未覆盖原数据库。',e.code==='WQ_CAPTURE_CLEANUP'?e.message:e.code||'请核对备份、密钥、全新目标目录及配置。');process.exitCode=1;}
}
