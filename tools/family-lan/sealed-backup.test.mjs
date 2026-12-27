import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile, rm, link } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { compareRecovery, inventoryBackups, inspectLearning, sealBackup, verifyBackup, restoreBackup, pruneExpiredBackups } from './sealed-backup.mjs';

async function fixture(t) {
  const root=await mkdtemp(join(tmpdir(),'wordquest-synthetic-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const source=join(root,'source');
  await mkdir(source);
  const dbPath=join(source,'learning.db'), db=new DatabaseSync(dbPath);
  const sample='SYNTHETIC_FAMILY_12345';
  try{
    for(const table of ['Parent','Child','PracticeSession','StudyAttempt','ReviewState']) db.exec('CREATE TABLE '+table+' (id TEXT PRIMARY KEY)');
    db.prepare('INSERT INTO Child VALUES(?)').run(sample);
  } finally {db.close();}
  const dump='CREATE TABLE '+String.fromCharCode(96)+'social_accounts'+String.fromCharCode(96)+' (id TEXT);\n'+sample+'\n-- Dump completed on 2026-12-27';
  await writeFile(join(source,'room.sql'),dump);
  const details={sqliteTables:inspectLearning(dbPath),mysqlTables:1,namespace:'test-namespace',roomPort:38917};
  const make=created=>sealBackup(root,source,details,created);
  return {root,source,make,sample};
}

test('independent keys, sealed archive, non-destructive portable restore and exact contents',async t=>{
  const {root,source,make,sample}=await fixture(t);
  const a=await make(),b=await make();
  assert.notEqual(dirname(a.keyFile),dirname(a.dir));
  assert.notDeepEqual(await readFile(a.keyFile),await readFile(b.keyFile));
  assert.equal((await verifyBackup(a.dir,a.keyFile)).sqliteTables,5);
  for(const name of await readdir(a.dir)){
    const file=await readFile(join(a.dir,name));
    assert(!file.includes(sample));
    assert(!file.includes('test-namespace'));
    assert(!file.includes('SQLite format'));
  }
  await assert.rejects(verifyBackup(a.dir,b.keyFile));
  await assert.rejects(restoreBackup(a.dir,a.keyFile,source),{code:'EEXIST'});
  const target=join(root,'restored');
  const manifest=await restoreBackup(a.dir,a.keyFile,target);
  assert.equal(manifest.namespace,'test-namespace');
  for(const f of ['learning.db','room.sql'])assert.deepEqual(await readFile(join(target,f)),await readFile(join(source,f)));
  assert.equal(inspectLearning(join(target,'learning.db')),5);
  await assert.rejects(restoreBackup(a.dir,a.keyFile,target),{code:'EEXIST'});
});

test('damaged or swapped backup content fails before any unsealed output exists',async t=>{
  const {root,make}=await fixture(t);
  for(const entry of ['room.sql.bin','learning.db.bin','manifest.bin']) {
    const a=await make(),dest=join(root,'failed');
    const path=join(a.dir,entry),raw=await readFile(path);
    raw[Math.floor(raw.length/2)]^=1;
    await writeFile(path,raw);
    await assert.rejects(verifyBackup(a.dir,a.keyFile));
    await assert.rejects(restoreBackup(a.dir,a.keyFile,dest));
    await assert.rejects(readdir(dest),{code:'ENOENT'});
  }
});

test('expire only authenticated v2 archives, preserving three valid copies, unexpected files and untouched legacy data',async t=>{
  const {root,make}=await fixture(t);
  const now=Date.now(),days=n=>now-86400000*n;
  const legacy=join(root,'snapshot-20250101000000-abcdef');
  await mkdir(legacy);await writeFile(join(legacy,'backup.json'),'legacy');
  const broken=await make(days(75)),extra=await make(days(67)),linked=await make(days(64));
  await writeFile(join(broken.dir,'manifest.bin'),'truncated');
  await writeFile(join(extra.dir,'keep.txt'),'preserve');
  await link(join(linked.dir,'room.sql.bin'),join(root,'extra-link'));
  const oldest=await make(days(63)),third=await make(days(50)),second=await make(days(42)),latest=await make(now);
  const result=await pruneExpiredBackups(root,now);
  assert.deepEqual(result,{removed:1,preserved:3});
  await assert.rejects(readFile(oldest.keyFile),{code:'ENOENT'});
  await assert.rejects(readdir(oldest.dir),{code:'ENOENT'});
  assert.equal(await readFile(join(legacy,'backup.json'),'utf8'),'legacy');
  assert.equal(await readFile(join(extra.dir,'keep.txt'),'utf8'),'preserve');
  assert.equal(await readFile(join(broken.dir,'manifest.bin'),'utf8'),'truncated');
  for(const item of [latest,second,third])await verifyBackup(item.dir,item.keyFile);
  const newer=await make(now-1000);
  assert.equal((await pruneExpiredBackups(root,now)).removed,1);
  await verifyBackup(newer.dir,newer.keyFile);
});

test('read-only expiry alert preserves the last safe copies and warns without a new backup',async t=>{
  const {root,make}=await fixture(t);
  const now=Date.now();
  const old=await make(now-45*86400000);
  const report=await inventoryBackups(root,now);
  assert.equal(report.overdue,true);
  assert.equal(report.protectedOld,1);
  assert.equal(report.older,1);
  await verifyBackup(old.dir,old.keyFile);
  await make(now-100);
  assert.equal((await inventoryBackups(root,now,false)).overdue,false);
});

test('recovery comparison does not reactivate deleted families or reveal family identifiers',async t=>{
  const {root}=await fixture(t);
  const paths=['old.db','live.db'].map(f=>join(root,f));
  for(const file of paths){
    const db=new DatabaseSync(file);
    try{
      db.exec(`CREATE TABLE Parent(id TEXT,authRevision INT);CREATE TABLE Child(id TEXT);
        CREATE TABLE FamilyDevice(id TEXT,revokedAt INT,revision INT);
        CREATE TABLE WechatConsent(parentId TEXT,version TEXT,acceptedAt INT);
        CREATE TABLE FamilyCredential(parentId TEXT,consentVersion TEXT,consentedAt INT,erasureScope TEXT);
        INSERT INTO Parent VALUES ('hidden',1);INSERT INTO Child VALUES ('sibling');
        INSERT INTO FamilyDevice VALUES ('dev',NULL,1);
        INSERT INTO FamilyCredential VALUES('hidden','v1',1,NULL);`);
      if(file===paths[0])db.exec("INSERT INTO Parent VALUES ('erased',1);INSERT INTO Child VALUES ('removed');");
      else db.exec("UPDATE Parent SET authRevision=2;UPDATE FamilyDevice SET revokedAt=10;UPDATE FamilyCredential SET erasureScope='family';");
    }finally{db.close()}
  }
  const diff=await compareRecovery(...paths);
  for(const field of ['removedFamilies','removedChildren','changedAccounts','revokedDevices','changedConsent'])assert.equal(diff[field],1);
  assert.equal(diff.canPromote,false);
  assert(!/sibling|hidden|erased/.test(JSON.stringify(diff)));
});
