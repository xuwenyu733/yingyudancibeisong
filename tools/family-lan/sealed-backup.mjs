// Each snapshot gets its own AES-GCM key. The keys and archives live in
// separate private directories, neither under the static application root.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, readFile, readdir, realpath, rmdir, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DatabaseSync } from 'node:sqlite';

const names = ['learning.db', 'room.sql'];
const contents = ['manifest.bin', ...names.map(name => name + '.bin')];
const archivePattern = /^snapshot-v2-(\d{13})-[a-f0-9]{16}$/;
const options = { flag: 'wx', mode: 0o600 };
const suite = 'aes-256-gcm';
const tagLength = 16;
const aad = (id, name) => Buffer.from('wordquest-v2/' + id + '/' + name);
const fail = () => { throw Error('备份不完整、密钥不匹配或路径不安全。'); };

async function plainFile(file) {
  const s = await lstat(file);
  if (!s.isFile() || s.isSymbolicLink() || s.nlink !== 1) fail();
  return s;
}
async function directory(dir) {
  const p = resolve(dir);
  if (!(await lstat(p)).isDirectory() || await realpath(p) !== p) fail();
  return p;
}
async function privateFolder(state, name) {
  const root = await realpath(state);
  const dir = join(root, name);
  try { await mkdir(dir, { mode: 0o700 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  return directory(dir);
}
function checksum() {
  const digest = createHash('sha256');
  let bytes = 0;
  const count = new Transform({
    transform(chunk, _, callback) { bytes += chunk.length; digest.update(chunk); callback(null, chunk); },
  });
  return { count, result: () => ({ bytes, sha256: digest.digest('hex') }) };
}
async function sealFile(input, file, id, name, key) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv(suite, key, nonce, {authTagLength:tagLength});
  cipher.setAAD(aad(id, name));
  const hash = checksum();
  await pipeline(createReadStream(input), hash.count, cipher, createWriteStream(file, { flags:'wx', mode:0o600 }));
  return { ...hash.result(), nonce:nonce.toString('hex'), tag:cipher.getAuthTag().toString('hex') };
}
function sealManifest(manifest, key) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv(suite, key, nonce, {authTagLength:tagLength});
  cipher.setAAD(aad(manifest.id, 'manifest'));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(manifest), 'utf8'), cipher.final()]);
  return Buffer.concat([nonce,cipher.getAuthTag(),ciphertext]);
}
async function readArchive(folder, keyFile) {
  const dir = await directory(folder), id = basename(dir);
  const keyPath = resolve(keyFile);
  const keyDir = await directory(dirname(keyPath));
  if (!archivePattern.test(id) || keyDir === dir || keyDir.startsWith(dir+sep) ||
      (await plainFile(keyPath)).size !== 32) fail();
  const entries = await readdir(dir);
  if (entries.length !== contents.length || !contents.every(x => entries.includes(x))) fail();
  const file = join(dir,'manifest.bin');
  const size = (await plainFile(file)).size;
  if (size < 29 || size > 65536) fail();
  const key = await readFile(keyPath);
  try {
    const raw = await readFile(file);
    const cipher = createDecipheriv(suite, key, raw.subarray(0,12), {authTagLength:tagLength});
    cipher.setAAD(aad(id, 'manifest'));
    cipher.setAuthTag(raw.subarray(12,28));
    const metadata = JSON.parse(Buffer.concat([cipher.update(raw.subarray(28)),cipher.final()]).toString('utf8'));
    if (metadata.id !== id || metadata.version !== 2 ||
        metadata.created !== Number(archivePattern.exec(id)[1])) fail();
    for (const name of names) {
      const info = metadata.files[name];
      if (!Number.isSafeInteger(info.bytes) || info.bytes < 1 || info.bytes !== (await plainFile(join(dir,name+'.bin'))).size ||
          !/^[a-f0-9]{24}$/.test(info.nonce) || !/^[a-f0-9]{32}$/.test(info.tag)) fail();
    }
    return { dir, id, key, metadata };
  } catch { key.fill(0); fail(); }
}
async function readFileContents(bundle, name, output) {
  const {dir, id, key, metadata} = bundle;
  const info = metadata.files[name];
  const cipher = createDecipheriv(suite, key, Buffer.from(info.nonce,'hex'), {authTagLength:tagLength});
  cipher.setAAD(aad(id, name));
  cipher.setAuthTag(Buffer.from(info.tag,'hex'));
  const hash = checksum();
  const sink = output ? createWriteStream(output,{flags:'wx',mode:0o600}) :
    new Writable({write(_bytes,_enc,callback){ callback(); }});
  await pipeline(createReadStream(join(dir,name+'.bin')),cipher,hash.count,sink);
  const digest = hash.result();
  if (digest.bytes !== info.bytes || digest.sha256 !== info.sha256) fail();
}

export function inspectLearning(db) {
  const verify = new DatabaseSync(db,{readOnly:true});
  try {
    if (verify.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
        verify.prepare('PRAGMA foreign_key_check').get()) throw Error('学习库备份检查未通过');
    const tables = verify.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    for (const t of ['Parent','Child','PracticeSession','StudyAttempt','ReviewState']) {
      if (!tables.some(r=>r.name===t)) throw Error('学习库缺少必要数据表');
    }
    return tables.length;
  } finally { verify.close(); }
}

export async function verifyBackup(folder, keyFile) {
  const bundle = await readArchive(folder, keyFile);
  try {
    for (const name of names) await readFileContents(bundle, name);
    return bundle.metadata;
  } finally { bundle.key.fill(0); }
}

// Read-only inventory. An unreadable copy must never be counted as a safe spare.
export async function inventoryBackups(state, now=Date.now(), full=true) {
  const root=await directory(state);
  const folder=join(root,'backups-v2');
  let entries=[];
  try { entries=await readdir(await directory(folder)); }
  catch (e) { if(e.code!=='ENOENT')throw e; }
  let lastGood=0, verified=0, older=0, protectedOld=0, uncertain=0;
  for (const id of entries.filter(n=>archivePattern.test(n)).sort().reverse()) {
    const dir=join(folder,id), key=join(root,'backup-keys-v2',id+'.key');
    try {
      const bundle=full ? null : await readArchive(dir,key);
      const info=bundle ? bundle.metadata : await verifyBackup(dir,key);
      bundle?.key.fill(0);
      const stamp=Number(archivePattern.exec(id)[1]);
      if(info.created!==stamp || stamp>now){uncertain++;continue;}
      lastGood=Math.max(lastGood,stamp);
      verified++;
      if(now-stamp>30*86400000){older++;if(verified<=3)protectedOld++;}
    } catch { uncertain++; }
  }
  return {full,verified,older,protectedOld,uncertain,lastGood:lastGood||null,
    overdue:!lastGood || now-lastGood>30*86400000};
}

// Reports aggregate counts only. Never import the archive into a running service.
// The SQL dump and changes made after the comparison still need manual review.
export async function compareRecovery(snapshot,current) {
  await plainFile(snapshot);
  await plainFile(current);
  if(await realpath(snapshot)===await realpath(current)) throw Error('请使用独立的核对数据库。');
  const old=new DatabaseSync(snapshot,{readOnly:true,allowExtension:false});
  let live;
  try {
    live=new DatabaseSync(current,{readOnly:true,allowExtension:false});
    const plan={canPromote:false,roomReviewRequired:true,checkedAt:new Date().toISOString()};
    for(const db of [old,live])db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
    const compare=(query,key,changed)=>{
      const active=new Map(live.prepare(query).all().map(r=>[r[key],r]));
      let count=0;
      for(const row of old.prepare(query).iterate()){
        if(changed(row,active.get(row[key])))count++;
      }
      return count;
    };
    const absent=(_,r)=>!r;
    plan.removedFamilies=compare('SELECT id FROM Parent','id',absent);
    plan.removedChildren=compare('SELECT id FROM Child','id',absent);
    plan.changedAccounts=compare('SELECT id,authRevision FROM Parent','id',(a,b)=>!!b && b.authRevision!==a.authRevision);
    plan.revokedDevices=compare('SELECT id,revokedAt,revision FROM FamilyDevice','id',(a,b)=>
      a.revokedAt==null && (!b || b.revokedAt!=null || a.revision!==b.revision));
    plan.changedConsent=compare('SELECT parentId,consentVersion,consentedAt,erasureScope FROM FamilyCredential','parentId',
      (a,b)=>!b || b.erasureScope!=null || a.consentVersion!==b.consentVersion || a.consentedAt!==b.consentedAt);
    plan.wechatChanges=compare('SELECT parentId,version,acceptedAt FROM WechatConsent','parentId',
      (a,b)=>!b || b.version!==a.version || b.acceptedAt!==a.acceptedAt);
    return plan;
  }finally{live?.close();old.close();}
}

// Verify the entire portable copy before releasing any plaintext. A restore
// never starts a DB server, imports SQL or overwrites any existing location.
export async function restoreBackup(folder, keyFile, destination, current) {
  const dest = resolve(destination);
  await directory(dirname(dest));
  if (dest.startsWith(resolve(folder) + sep) || dest.startsWith(dirname(resolve(keyFile)) + sep)) fail();
  await verifyBackup(folder, keyFile);
  const bundle = await readArchive(folder, keyFile);
  try {
    await mkdir(dest,{mode:0o700});
    try {
      for (const name of names) await readFileContents(bundle, name, join(dest,name));
      if (inspectLearning(join(dest,names[0])) !== bundle.metadata.sqliteTables) fail();
      const recovery=current ? await compareRecovery(join(dest,names[0]),current)
        : {canPromote:false,roomReviewRequired:true,learningComparisonRequired:true};
      await writeFile(join(dest,'restore.json'),JSON.stringify({...bundle.metadata,recovery},null,2),options);
      return bundle.metadata;
    } catch (error) {
      await removeOwnedFiles(dest,[...names,'restore.json']);
      throw error;
    }
  } finally { bundle.key.fill(0); }
}

async function removeOwnedFiles(dir, files) {
  await directory(dir);
  for (const name of files) {
    const file = join(dir,name);
    try { await plainFile(file); await unlink(file); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  // Never recursively delete unexpected content.
  await rmdir(dir);
}

export async function sealBackup(state, captureDir, details, now = Date.now()) {
  const backups = await privateFolder(state, 'backups-v2');
  const keys = await privateFolder(state, 'backup-keys-v2');
  const id = 'snapshot-v2-'+now+'-'+randomBytes(8).toString('hex');
  const dir = join(backups,id), keyFile = join(keys,id+'.key');
  const key = randomBytes(32);
  const manifest = { ...details, version:2, id, created:now, files:{} };
  let installed = false;
  await mkdir(dir, {mode:0o700});
  try {
    await writeFile(keyFile, key, options);
    installed = true;
    for (const name of names) {
      manifest.files[name] = await sealFile(join(captureDir,name),join(dir,name+'.bin'),id,name,key);
    }
    await writeFile(join(dir,'manifest.bin'),sealManifest(manifest,key),options);
    await verifyBackup(dir,keyFile);
    return { dir, keyFile, sqliteTables:manifest.sqliteTables, mysqlTables:manifest.mysqlTables };
  } catch (error) {
    await removeOwnedFiles(dir,contents);
    if (installed) await unlink(keyFile);
    throw error;
  } finally { key.fill(0); }
}

// v1 backups and unrelated data have no matching verified metadata. Leave
// them untouched. Only after a successful backup keep at least 3 sound copies.
export async function pruneExpiredBackups(state, now = Date.now()) {
  const backups = await privateFolder(state, 'backups-v2');
  const keys = await privateFolder(state, 'backup-keys-v2');
  const cutoff = now - 30 * 86400000;
  let verified = 0, removed = 0, preserved = 0;
  for (const id of (await readdir(backups)).filter(n=>archivePattern.test(n)).sort().reverse()) {
    const created = Number(archivePattern.exec(id)[1]);
    if (created > now || (verified >= 3 && created >= cutoff)) continue;
    const dir = join(backups,id), keyFile = join(keys,id+'.key');
    let info;
    try { info = await verifyBackup(dir,keyFile); }
    catch { preserved++; continue; }
    if (++verified <= 3 || info.created >= cutoff) continue;
    await removeOwnedFiles(dir,contents);
    await plainFile(keyFile);
    await unlink(keyFile);
    removed++;
  }
  return { removed, preserved };
}
