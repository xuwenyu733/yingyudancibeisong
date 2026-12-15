import { addBackup, readBackups, removeBackup, findBackup, BACKUP_KEY_SUFFIX, backupStorageApply } from './backup.mjs';
import {exportArchive as buildArchive} from './archive.mjs';
// A scheduled backup is itself a save. Writing it against a stale revision
// would prevent the player from retrying an unconfirmed command. Reschedule
// one snapshot after settlement, without a polling timer while offline.
export function createBackupScheduler(win,economyService,backup){
  let timer=0,unsubscribe;
  function cancel(){
    win.clearTimeout(timer);timer=0;
    unsubscribe?.();unsubscribe=undefined;
  }
  function schedule(){
    cancel();
    timer=win.setTimeout(()=>{
      timer=0;
      unsubscribe=economyService?.deferUntilSettled?.(schedule);
      if(!unsubscribe&&!economyService?.busy)backup();
    },2500);
  }
  return {schedule,cancel};
}

export function createRoomBackups(state){
  const {storageKey,win,options,roomStorage,tradeFailure,importArchive}=state;
  const backupsKey=storageKey+BACKUP_KEY_SUFFIX;
  const backupSnapshot=()=>{
    // 与 exportArchive 相同口径：剔除 getState() 携带的装饰键，避免导入后被严格键白名单拒绝。
    const strip=(state,keys)=>{const out={...state};for(const key of keys)delete out[key];return JSON.parse(JSON.stringify(out));};
    return buildArchive({profile:strip(state.profile.getState(),['valid','writable','error']),economy:strip(state.economy.getState(),['valid','writable','error','catalog','tiers','nextTier','pets']),meta:{companion:state.companionStore.getState()}});
  };
  const automatic=createBackupScheduler(win,options.economyService,()=>{
    if(!state.disposed&&state.lifecycle==='ready'&&!state.presentationPaused)takeBackup('自动备份');
  });
  function scheduleAutoBackup(){
    if(state.disposed||state.lifecycle!=='ready'||options.autoBackup===false)return;
    automatic.schedule();
  }
  function takeBackup(note=''){
    if(state.disposed||state.lifecycle!=='ready')return tradeFailure('NOT_READY','房间尚未就绪');
    if(options.economyService?.busy||state.commerceBusy||state.decoration?.active||state.decoration?.pending)return tradeFailure('BUSY','请先完成当前操作');
    let archive;
    try{archive=backupSnapshot();}catch{return tradeFailure('ARCHIVE_FAILED','暂时无法生成存档快照');}
    const result=backupStorageApply(roomStorage,backupsKey,()=>addBackup({adapter:roomStorage,key:backupsKey,archive,note}));
    if(!result.ok)return result;
    const list=readBackups(roomStorage,backupsKey);
    return list.ok?{ok:true,message:note==='自动备份'?'已自动保存一份最近备份':'备份已保存',backups:list.backups}:list;
  }
  function listBackups(){
    if(state.disposed||state.lifecycle!=='ready')return {ok:false,backups:[]};
    const list=readBackups(roomStorage,backupsKey);
    return {ok:list.ok,backups:list.backups||[],message:list.message};
  }
  function removeBackupEntry(id){
    if(state.disposed||state.lifecycle!=='ready')return tradeFailure('NOT_READY','房间尚未就绪');
    if(typeof id!=='string'||!id.trim())return tradeFailure('INVALID_BACKUP','备份编号无效');
    return backupStorageApply(roomStorage,backupsKey,()=>removeBackup(roomStorage,backupsKey,id));
  }
  function restoreBackup(id){
    if(state.disposed||state.lifecycle!=='ready')return tradeFailure('NOT_READY','房间尚未就绪');
    if(state.commerceBusy||state.decoration?.active||state.decoration?.pending)return tradeFailure('BUSY','请先完成当前交易或装修');
    if(typeof id!=='string'||!id.trim())return tradeFailure('INVALID_BACKUP','备份编号无效');
    const entry=findBackup(roomStorage,backupsKey,id);
    if(!entry)return tradeFailure('NOT_FOUND','没有找到这份备份');
    return importArchive(JSON.stringify(entry.archive));
  }
  function exportSave(){
    if(state.disposed||state.lifecycle!=='ready')return tradeFailure('NOT_READY','房间尚未就绪');
    let archive;
    try{archive=backupSnapshot();}catch{return tradeFailure('ARCHIVE_FAILED','暂时无法生成存档快照');}
    return {ok:true,json:JSON.stringify(archive)};
  }
  return {scheduleAutoBackup,takeBackup,listBackups,removeBackupEntry,restoreBackup,exportSave,
    cancelBackup:automatic.cancel};
}
