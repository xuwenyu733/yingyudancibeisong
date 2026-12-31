/** Recovery copies live outside account namespaces and are never uploaded as active saves. */
const prefix=key=>'pet-room-recovery-v1:'+encodeURIComponent(key)+':';
export function saveDatabaseRecovery({storageKey,storage,local,remote,metadata}){
 const backup={format:'pet-room-database-recovery',version:1,storageKey,createdAt:new Date().toISOString(),local:{entries:local,metadata},remote};
 const key=prefix(storageKey)+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2),raw=JSON.stringify(backup);
 try{storage.setItem(key,raw);if(storage.getItem(key)!==raw)throw new Error('Backup readback failed');}
 catch{const error=new Error('本机空间不足或无法写入备份，已停止恢复，两份原存档都未覆盖。请先下载备份。');error.code='SYNC_BACKUP_FAILED';throw error;}
 return {...backup,backupKey:key};
}
// A raw recovery copy belongs to one room and one timestamp. Re-read it before
// deleting or restoring so a replaced copy is never confused with its preview.
export function verifyDatabaseRecovery({storageKey,storage,backup}){
 const {backupKey,...expected}=backup||{};
 if(!storageKey||storageKey!==expected.storageKey||typeof backupKey!=='string'||!backupKey.startsWith(prefix(storageKey))){
   throw new Error('请选择当前小屋的备份。');
 }
 const raw=storage.getItem(backupKey);
 if(raw===null||raw!==JSON.stringify(expected))throw new Error('这份备份已变化或移除，请重新打开列表。');
}
export function removeDatabaseRecovery(options){
 verifyDatabaseRecovery(options);
 const {storage,backup:{backupKey}}=options;
 try{
  storage.removeItem(backupKey);
  if(storage.getItem(backupKey)!==null)throw new Error();
 }catch{throw new Error('本机无法删除备份，请稍后重试。');}
}

export function listDatabaseRecoveries({storageKey,storage}){
 const backups=[];for(let i=0;i<storage.length;i++){const key=storage.key(i);if(!key?.startsWith(prefix(storageKey)))continue;
  try{const value=JSON.parse(storage.getItem(key));if(value.format==='pet-room-database-recovery'&&value.version===1&&value.storageKey===storageKey)backups.push({...value,backupKey:key});}catch{/* Leave unreadable copies untouched. */}
 }return backups.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
}
