import { DatabaseSync,backup } from 'node:sqlite';
import { createRequire } from 'node:module';
import { readFile,stat,writeFile,realpath,mkdir,unlink } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve,join,dirname } from 'node:path';
import { createHash,randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const json = async name=>JSON.parse((await readFile(name,'utf8')).replace(/^\uFEFF/,''));
const sha=buffer=>createHash('sha256').update(buffer).digest('hex');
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
  const dir=join(location,'snapshot-'+new Date().toISOString().replace(/\D/g,'').slice(0,14)+'-'+randomBytes(3).toString('hex'));
  await mkdir(dir,{mode:0o700});
  const sqlite=join(dir,'learning.db');
  const sql=join(dir,'room.sql');
  const src=new DatabaseSync(plan.learningDb,{readOnly:true});
  try {await backup(src,sqlite);} finally {src.close();}
  const verify=new DatabaseSync(sqlite,{readOnly:true});
  let tables;
  try{
    if(verify.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||
        verify.prepare('PRAGMA foreign_key_check').all().length)throw Error('学习库备份检查未通过');
    tables=verify.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    for(const t of ['Parent','Child','PracticeSession','StudyAttempt','ReviewState'])
      if(!tables.some(r=>r.name===t))throw Error('学习库缺少必要数据表');
  } finally {verify.close();}
  const client=await mysql.createConnection({host:'127.0.0.1',port:app.port,user:app.user,password:app.password,database:'pet_room'});
  let names;
  try {
    const [[row]]=await client.query('SELECT @@port AS port, @@datadir AS location');
    if(row.port!==app.port||await realpath(row.location)!==await realpath(plan.mySqlData))throw Error('小屋数据库目录不匹配');
    const [available]=await client.query("SELECT TABLE_NAME AS tableName FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME");
    names=available.map(r=>r.tableName);
    if(!['sys_save_slots','social_accounts','room_life_photos'].every(t=>names.includes(t))||names.some(n=>!/^[a-z0-9_]+$/i.test(n)))throw Error('小屋数据表清单异常');
  } finally {await client.end();}
  const clientFile=join(dir,'config-'+randomBytes(8).toString('hex')+'.tmp');
  const program=join(dirname(plan.mySqlBinary),process.platform==='win32'?'mysqldump.exe':'mysqldump');
  const options=['[client]','user='+opt(app.user),'password='+opt(app.password),'host=127.0.0.1','port='+app.port,'protocol=TCP',''].join('\n');
  await writeFile(clientFile,options,{flag:'wx',mode:0o600});
  try {
    await run(program,['--defaults-file='+clientFile,'--single-transaction','--quick','--skip-lock-tables','--skip-add-locks','--skip-add-drop-table','--no-tablespaces','--skip-triggers','--hex-blob','--set-gtid-purged=OFF','--column-statistics=0','--default-character-set=utf8mb4','--result-file='+sql,'pet_room',...names],
        {windowsHide:true,timeout:120000});
  } finally {await unlink(clientFile);}
  const content=await readFile(sql);
  const structure=content.toString('utf8');
  if(names.some(t=>!structure.includes('CREATE TABLE '+String.fromCharCode(96)+t+String.fromCharCode(96)))||!structure.includes('-- Dump completed on '))throw Error('小屋备份不完整');
  const manifest={version:1,created:Date.now(),roomPort:app.port,namespace:plan.learningIdentityNamespace,
    sqliteSha:sha(await readFile(sqlite)),sqliteBytes:(await stat(sqlite)).size,sqliteTables:tables.length,
    mysqlSha:sha(content),mysqlBytes:content.length,mysqlTables:names.length};
  await writeFile(join(dir,'backup.json'), JSON.stringify(manifest,null,2),{flag:'wx',mode:0o600});
  return {dir,sqliteTables:tables.length,mysqlTables:names.length};
}

if(process.argv[1]&&new URL(import.meta.url).href===pathToFileURL(resolve(process.argv[1])).href) {
  try{
    const result=await backupPreview(await json(resolve(process.argv[2])));
    console.log('已在本机私有目录备份学习资料及小屋数据。',result.sqliteTables,result.mysqlTables);
    console.log(result.dir);
  }catch(e){console.error('备份未完成，原数据库没有被覆盖。',e.code||'请核对服务、磁盘空间与配置。');process.exitCode=1;}
}
