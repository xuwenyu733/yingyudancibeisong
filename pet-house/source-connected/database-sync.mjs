/** MySQL transport around the existing synchronous storage contract.
 * The local copy is durable first. Only complete, stable namespace snapshots
 * are uploaded, so a rejected local transaction cannot leak intermediate state.
 */
import {saveDatabaseRecovery} from './database-recovery.mjs';
import {writeVerified} from './storage.mjs';
import {WISH_KEY_SUFFIX} from './shop-tools.mjs';
// Match the server's stableEntries byte for byte. A missing crypto API or
// an old server must keep both copies in the normal recovery flow.
async function matchesPlayerReceipt(entries,receipt){
  try{
    const sorted=Object.fromEntries(Object.keys(entries).sort().map(key=>[key,entries[key]]));
    const bytes=new TextEncoder().encode(JSON.stringify(sorted));
    const digest=await globalThis.crypto.subtle.digest('SHA-256',bytes);
    return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')===receipt.sha256;
  }catch{return false;}
}
export async function openDatabaseStorage({storageKey,storage=globalThis.localStorage,fetcher=globalThis.fetch,onStatus=()=>{},win=globalThis}={}){
  if(typeof storageKey!=='string'||!storageKey.trim()||storageKey.length>160)throw new TypeError('数据库存档需要1至160字的独立名称');
  if(!storage||['getItem','setItem','removeItem','key'].some(k=>typeof storage[k]!=='function'))throw new TypeError('数据库同步需要可读写的本地Storage');
  if(typeof fetcher!=='function')throw new TypeError('此环境没有可用的数据库连接通道');
  const metaKey=storageKey+'-mysql-sync-v1',endpoint='/api/v1/save?namespace='+encodeURIComponent(storageKey);
  const legacyWish=storageKey+WISH_KEY_SUFFIX;
  const owns=key=>typeof key==='string'&&(key===storageKey||key.startsWith(storageKey+'-'))&&key!==metaKey&&key!==legacyWish;
  const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
  const integer=n=>Number.isSafeInteger(n)&&n>=0;
  const canonical=value=>JSON.stringify(Object.keys(value).sort().map(k=>[k,value[k]]));
  // Change detection only, not an authentication or security hash.
  function fingerprint(value){const text=canonical(value);let a=2166136261,b=5381;for(let i=0;i<text.length;i++){const n=text.charCodeAt(i);a=Math.imul(a^n,16777619);b=Math.imul(b,33)^n;}return text.length+':'+(a>>>0).toString(16)+':'+(b>>>0).toString(16);}
  const same=(a,b)=>canonical(a)===canonical(b);
  let disposed=false,timer=0,retryTimer=0,retryDelay=2000,inflight=null,generation=0,revision=0,pending=false,blocked=false,remoteKnown=false,state='pending',lastRemote=null;
  let acceptedMeta=storage.getItem(metaKey);
  function ensureCurrent(){
    if(disposed)throw error('SYNC_DISPOSED','小屋已关闭');
    if(blocked||acceptedMeta!==storage.getItem(metaKey))throw conflict('本机存档已清除或已在其他窗口更新，请重新进入小屋。');
  }
  function stopped(){
    if(disposed)return {ok:false,code:'SYNC_DISPOSED'};
    if(blocked)return {ok:false,code:'SYNC_CONFLICT'};
    return null;
  }
  function status(next,message){state=next;if(!disposed)try{onStatus({state:next,message,revision});}catch{/* Observers cannot undo an accepted save. */}}
  function error(code,message){const result=new Error(message);result.code=code;return result;}
  function collect(){const out=Object.create(null);for(let i=0;i<storage.length;i++){const key=storage.key(i);if(owns(key)){const raw=storage.getItem(key);if(raw!==null){if(typeof raw!=='string')throw new TypeError('本地存档内容必须为文字');out[key]=raw;}}}return out;}
  function readMeta(){const raw=storage.getItem(metaKey);if(raw===null)return null;let parsed;try{parsed=JSON.parse(raw);}catch{throw error('SYNC_METADATA_INVALID','本机数据库同步记录损坏，原存档仍保留，请先导出备份');}if(!plain(parsed)||parsed.version!==1||!integer(parsed.revision)||typeof parsed.pending!=='boolean'||typeof parsed.fingerprint!=='string'||parsed.upload&&(!plain(parsed.upload)||!integer(parsed.upload.baseRevision)||typeof parsed.upload.fingerprint!=='string'||parsed.upload.fingerprint.length>100))throw error('SYNC_METADATA_INVALID','本机数据库同步记录格式有误，原存档仍保留');return parsed;}
  function putMeta(value){
    ensureCurrent();
    const raw=JSON.stringify(value);
    try{writeVerified(storage,metaKey,raw);}
    catch{throw error('SYNC_LOCAL_WRITE_FAILED','本机未能保留同步标记，数据尚未上传');}
    acceptedMeta=raw;
  }
  function metadata({pending:dirty=pending,revision:rev=revision,fingerprint:hash=readMeta()?.fingerprint||'',upload=readMeta()?.upload}={}){return {version:1,revision:rev,pending:dirty,fingerprint:hash,...(upload?{upload}:{})};}
  function validateEntries(value){if(!plain(value)||Object.keys(value).length>1000)throw error('SYNC_RESPONSE_INVALID','数据库返回的存档格式有误');const result=Object.create(null);let size=0;for(const [key,raw]of Object.entries(value)){if(key===legacyWish&&typeof raw==='string')continue;if(!owns(key)||typeof raw!=='string'||(size+=key.length+raw.length)>16*1024*1024)throw error('SYNC_RESPONSE_INVALID','数据库存档超出当前小屋范围或过大');result[key]=raw;}return result;}
  async function getRemote(){
    const response=await fetcher(endpoint,{method:'GET',credentials:'same-origin',headers:{Accept:'application/json'},cache:'no-store'});
    if(!response.ok)throw error('SYNC_NETWORK_FAILED','数据库暂时连不上，本机存档仍然保留');
    const value=await response.json();
    if(!plain(value)||value.ok!==true||!integer(value.revision)||value.entries!==null&&!plain(value.entries))throw error('SYNC_RESPONSE_INVALID','数据库返回了无法读取的存档');
    lastRemote={revision:value.revision,entries:value.entries===null?null:validateEntries(value.entries)};
    const receipt=value.playerReceipt;
    if(plain(receipt)&&integer(receipt.revision)&&receipt.revision>0&&receipt.revision<value.revision&&
       typeof receipt.sha256==='string'&&/^[0-9a-f]{64}$/.test(receipt.sha256))lastRemote.playerReceipt={revision:receipt.revision,sha256:receipt.sha256};
    return lastRemote;
  }
  function exportBackup(){return {format:'pet-room-database-recovery',version:1,storageKey,createdAt:new Date().toISOString(),local:{entries:collect(),metadata:storage.getItem(metaKey)},remote:lastRemote};}
  async function backupAndLoadRemote(){
    const previous=storage.getItem(metaKey),saved=collect();
    const remote=await getRemote(),meta=readMeta();
    if(disposed||previous!==storage.getItem(metaKey)||!same(saved,collect()))throw conflict('本机小屋刚刚变化，请再次核对备份。');
    if(remote.entries===null)throw error('SYNC_RECOVERY_UNAVAILABLE','数据库中还没有完整存档，原存档未覆盖，请先下载备份。');
    if(meta&&remote.revision<meta.revision)throw error('SYNC_RECOVERY_UNAVAILABLE','数据库版本比本机更旧，已停止切换；请先下载备份并检查数据库恢复情况。');
    const backup=saveDatabaseRecovery({storageKey,storage,local:collect(),remote,metadata:storage.getItem(metaKey)});
    hydrate(remote.entries,remote.revision);blocked=false;remoteKnown=true;status('synced','两份原存档已单独备份，已载入数据库版本');return backup;
  }
  function conflict(message='数据库存档已被其他窗口更新，本机修改已保留，请使用存档恢复入口'){blocked=true;clearTimers();status('conflict',message);const cause=error('SYNC_CONFLICT',message);cause.recovery={exportBackup,backupAndLoadRemote};return cause;}
  function hydrate(entries,rev){
    const before=collect(),beforeMeta=storage.getItem(metaKey),touched=[];
    const nextMeta=JSON.stringify({version:1,revision:rev,pending:false,fingerprint:fingerprint(entries)});
    function replace(key,oldValue,next){
      if(oldValue===next)return;
      if(storage.getItem(key)!==oldValue)throw conflict();
      touched.push({key,oldValue,next});writeVerified(storage,key,next);
    }
    try{
      for(const key of new Set([...Object.keys(before),...Object.keys(entries)])){
        replace(key,before[key]??null,entries[key]??null);
      }
      if(!same(collect(),entries))throw conflict();
      replace(metaKey,beforeMeta,nextMeta);
    }catch(cause){
      let incomplete=false;
      for(const {key,oldValue,next} of touched.reverse())try{
        const actual=storage.getItem(key);
        if(actual===oldValue)continue;
        // Never replace a value that no longer belongs to this transaction.
        if(actual!==next){incomplete=true;continue;}
        writeVerified(storage,key,oldValue);
      }catch{incomplete=true;}
      if(incomplete){
        const message='读取数据库失败，且本机副本未能完整还原，请先保留备份再重新进入。';
        blocked=true;clearTimers();status('conflict',message);
        throw error('SYNC_LOCAL_WRITE_FAILED',message);
      }
      if(cause.code==='SYNC_CONFLICT')throw cause;
      throw error('SYNC_LOCAL_WRITE_FAILED','本机空间不足或存储不可用，原存档已保留');
    }
    acceptedMeta=nextMeta;revision=rev;pending=false;
  }
  function markPending(){ensureCurrent();const latest=readMeta();if(blocked||latest&&latest.revision>revision)throw conflict('另一窗口已经更新小屋，请重新进入并检查存档；旧页面不会覆盖新装修。');putMeta(metadata({pending:true}));pending=true;generation++;}
  function clearTimers(){if(timer){win.clearTimeout?.(timer);timer=0;}if(retryTimer){win.clearTimeout?.(retryTimer);retryTimer=0;}}
  function schedule(){if(disposed||blocked)return;if(timer)win.clearTimeout?.(timer);timer=win.setTimeout?.(()=>{timer=0;void flush();},500)||0;}
  function retry(){if(disposed||blocked||retryTimer)return;retryTimer=win.setTimeout?.(()=>{retryTimer=0;void flush();},retryDelay)||0;retryDelay=Math.min(30000,retryDelay*2);}
  async function reconcile(remote,before){
    ensureCurrent();
    const current=collect(),meta=readMeta(),changedDuringFetch=before&&!same(before,current);
    // Older clients included a local preference in their saved fingerprint.
    // Never discard real edits when upgrading an unsent or interrupted save.
    const legacy=storage.getItem(legacyWish);
    const withWish=legacy===null?null:{...current,[legacyWish]:legacy};
    const matches=hash=>hash===fingerprint(current)||Boolean(withWish&&hash===fingerprint(withWish));
    const localDirty=(meta?.fingerprint?!matches(meta.fingerprint):!!meta?.pending)||changedDuringFetch;
    remoteKnown=true;
    if(remote.entries!==null&&meta&&remote.revision<meta.revision)throw conflict('数据库返回了较旧版本，已保留本机存档；请检查服务端备份或浏览器缓存后再恢复');
    if(remote.entries===null){revision=remote.revision;pending=Object.keys(current).length>0;putMeta(metadata({pending,fingerprint:pending?'':fingerprint(current)}));status(pending?'pending':'synced',pending?'正在把本机存档保存到数据库':'数据库已连接');return;}
    if(same(current,remote.entries)){revision=remote.revision;pending=false;putMeta(metadata({pending:false,fingerprint:fingerprint(current),upload:null}));status('synced','数据库与本机存档已一致');return;}
    // Leaving for a lesson can cancel the reply to the first PUT. Learning
    // credits then advance the server revision. Only hydrate if *all* local
    // content equals that accepted PUT, including photos and furniture.
    if(!changedDuringFetch&&meta?.pending&&meta.upload?.baseRevision===meta.revision&&
       remote.playerReceipt?.revision===meta.revision+1&&matches(meta.upload.fingerprint)){
      const marker=storage.getItem(metaKey);
      const sent=meta.upload.fingerprint===fingerprint(current)?current:withWish;
      const verified=await matchesPlayerReceipt(sent,remote.playerReceipt);
      if(disposed||blocked||marker!==storage.getItem(metaKey)||!same(current,collect()))throw conflict();
      if(verified){
        hydrate(remote.entries,remote.revision);
        status('synced','上次装修已保存，已载入最新的小屋记录');
        return;
      }
    }
    // A response can be lost after MySQL commits. Adopt that acknowledged
    // content as the base only when it matches our durable in-flight marker;
    // later local edits remain pending. Another writer's distinct data conflicts.
    if(meta?.upload&&remote.revision>meta.upload.baseRevision&&fingerprint(remote.entries)===meta.upload.fingerprint){revision=remote.revision;pending=true;putMeta(metadata({pending:true,fingerprint:fingerprint(remote.entries),upload:null}));status('pending','已确认上次保存，正在继续上传新装修');return;}
    if(localDirty){if(!meta||meta.revision!==remote.revision)throw conflict();revision=remote.revision;pending=true;putMeta(metadata({pending:true}));status('pending','本机有尚未上传的修改，正在继续保存');return;}
    if(!meta&&Object.keys(current).length)throw conflict('数据库与本机各有不同存档，已保留本机数据；请先导出备份后选择要恢复的存档');
    hydrate(remote.entries,remote.revision);status('synced','已从数据库载入小屋存档');
  }
  const before=collect(),initialMeta=readMeta();revision=initialMeta?.revision||0;pending=!!initialMeta?.pending;
  try{await reconcile(await getRemote(),before);}catch(cause){if(cause.code==='SYNC_CONFLICT'||cause.code==='SYNC_LOCAL_WRITE_FAILED'||cause.code==='SYNC_METADATA_INVALID')throw cause;remoteKnown=false;pending=pending||Object.keys(collect()).length>0;if(pending)putMeta(metadata({pending:true}));status('offline','数据库暂时连不上，当前修改保存在本机，连接恢复后重试');}
  function assertKey(key){if(!owns(key))throw new TypeError('当前小屋不能访问其他项目的存档');}
  const adapter={
    getItem(key){assertKey(key);return storage.getItem(key);},
    setItem(key,raw){assertKey(key);if(disposed)throw new Error('数据库同步已关闭');if(typeof raw!=='string')throw new TypeError('存档内容必须为文字');if(storage.getItem(key)===raw)return;markPending();const result=storage.setItem(key,raw);if(result?.then)throw new TypeError('小屋需要同步存储适配器');if(storage.getItem(key)!==raw)throw error('SYNC_LOCAL_WRITE_FAILED','本机未能保留这次修改');status(blocked?'conflict':'pending',blocked?'本机修改已保留，数据库存在版本冲突':'已存本机，正在保存到数据库');schedule();},
    removeItem(key){assertKey(key);if(disposed)throw new Error('数据库同步已关闭');if(storage.getItem(key)===null)return;markPending();const result=storage.removeItem(key);if(result?.then)throw new TypeError('小屋需要同步存储适配器');if(storage.getItem(key)!==null)throw error('SYNC_LOCAL_WRITE_FAILED','本机未能移除这条记录');status(blocked?'conflict':'pending','本机修改已保留，正在保存到数据库');schedule();},
    get length(){return Object.keys(collect()).length;},key(index){return Object.keys(collect())[index]??null;},
  };
  async function worker(options){
    while(!disposed&&!blocked){
      ensureCurrent();
      const latest=readMeta();if(latest&&latest.revision>revision){const cause=conflict('另一窗口已经保存，请重新进入小屋，旧页面已停止上传。');return {ok:false,code:cause.code,message:cause.message};}pending=!!latest?.pending||pending;
      if(!pending)return {ok:true,revision};
      if(!remoteKnown){
        const local=collect();
        try{await reconcile(await getRemote(),local);}
        catch(cause){
          if(stopped())return stopped();
          if(cause.code==='SYNC_LOCAL_WRITE_FAILED')throw cause;
          status('offline','数据库暂时连不上，本机存档仍保留，稍后重试');retry();
          return {ok:false,code:'SYNC_OFFLINE',message:'联网后将继续保存。'};
        }
        if(!pending)return {ok:true,revision};
      }
      const entries=collect(),sentGeneration=generation,baseRevision=revision,body=JSON.stringify({baseRevision,entries});
      putMeta(metadata({pending:true,upload:{baseRevision,fingerprint:fingerprint(entries)}}));
      try{
        const response=await fetcher(endpoint,{method:'PUT',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body,...(options.keepalive?{keepalive:true}:{})});
        ensureCurrent();
        if(response.status===409){const cause=conflict();return {ok:false,code:cause.code,message:cause.message};}
        if(!response.ok)throw error('SYNC_NETWORK_FAILED','数据库暂时没能保存');
        const result=await response.json();if(!plain(result)||result.ok!==true||!integer(result.revision)||result.revision<baseRevision||result.revision===baseRevision&&result.unchanged!==true)throw error('SYNC_RESPONSE_INVALID','数据库没有确认本次保存');
        ensureCurrent();
        const current=collect(),afterMeta=readMeta();
        if(afterMeta&&afterMeta.revision>result.revision){const cause=conflict('另一窗口已经保存更新版本，旧页面已停止上传。');return {ok:false,code:cause.code,message:cause.message};}
        else{revision=result.revision;pending=sentGeneration!==generation||!same(entries,current);putMeta(metadata({pending,fingerprint:fingerprint(entries),upload:null}));}
        retryDelay=2000;status(pending?'pending':'synced',pending?'数据库已保存，正在继续上传后续修改':'所有修改已保存到本机MySQL数据库');
      }catch(cause){
        if(stopped())return stopped();
        pending=true;remoteKnown=false;
        if(cause.code==='SYNC_LOCAL_WRITE_FAILED'){retry();throw cause;}
        status('offline','数据库暂时没能保存，本机修改已保留，连接恢复后重试');retry();
        return {ok:false,code:'SYNC_OFFLINE',message:'暂时没能保存，联网后会重试。'};
      }
    }
    return {ok:false,code:blocked?'SYNC_CONFLICT':'SYNC_DISPOSED',revision};
  }
  function flush(options={}){
    if(inflight)return inflight;clearTimers();if(disposed)return Promise.resolve({ok:false,code:'SYNC_DISPOSED'});if(blocked)return Promise.resolve({ok:false,code:'SYNC_CONFLICT'});
    inflight=worker(options).catch(cause=>{
      if(stopped())return stopped();
      pending=true;
      // Browser storage failures can have a numeric DOMException code and a message with a private storage key.
      const code=typeof cause?.code==='string'?cause.code:'SYNC_LOCAL_WRITE_FAILED';
      const message=code==='SYNC_LOCAL_WRITE_FAILED'?'本机暂时无法写入同步记录，原存档已保留':cause.message;
      status('offline','本机同步记录暂时无法读取，原存档仍保留，请先导出备份');
      return {ok:false,code,message};
    }).finally(()=>{inflight=null;});return inflight;
  }
  const online=()=>{if(pending)void flush();};
  const changed=event=>{
    if(disposed||event?.storageArea&&event.storageArea!==storage)return;
    if(event?.key===null||owns(event?.key)||event?.key===metaKey)conflict('另一窗口已修改小屋。请重新进入，避免旧页面覆盖新装修。');
  };
  const leaving=()=>{if(disposed||blocked||inflight||!pending)return;try{const size=JSON.stringify({baseRevision:revision,entries:collect()}).length;if(size<48000)void flush({keepalive:true});}catch{/* Durable pending marker guarantees retry on the next visit. */}};
  win.addEventListener?.('online',online);win.addEventListener?.('storage',changed);win.addEventListener?.('pagehide',leaving);
  if(pending)schedule();
  return {adapter,flush,
    async verifyCurrent(){
      const saved=await flush();if(!saved.ok)return saved;
      try{const remote=await getRemote();if(disposed||blocked||pending||remote.revision!==revision||!same(remote.entries||{},collect()))throw conflict('数据库已有更新，或本机刚发生修改；请先重新进入并比对存档，再恢复这一层。');return {ok:true,revision};}
      catch(cause){return {ok:false,code:cause.code||'SYNC_OFFLINE',message:cause.message};}
    },
    acceptRemote(remote,expectedRevision,{trackChanges=false}={}){
      if(disposed||blocked||inflight||pending||revision!==expectedRevision)throw conflict('奖励已在服务器保存，本机还有修改；请保留本机备份后重新打开小屋');
      const meta=readMeta(),before=collect();if(!meta||meta.revision!==revision||meta.pending||meta.fingerprint!==fingerprint(before))throw conflict('房间在领取时有新的修改，已保留，请先备份并重新打开');
      if(!plain(remote)||!integer(remote.revision)||remote.revision<revision)throw error('SYNC_RESPONSE_INVALID','奖励存档版本无效');
      const entries=validateEntries(remote.entries);if(remote.revision===revision&&!same(entries,before))throw error('SYNC_RESPONSE_INVALID','相同版本的奖励存档内容不一致，原存档已保留，请重新连接');
      hydrate(entries,remote.revision);remoteKnown=true;status('synced','装修和生活奖励已同步');
      if(!trackChanges)return {ok:true};
      // Compare the actual verified snapshots, including removed entries.
      const changes=[];
      for(const key of new Set([...Object.keys(before),...Object.keys(entries)])){
        if(before[key]!==entries[key])changes.push({suffix:key.slice(storageKey.length),before:before[key],after:entries[key]});
      }
      return {ok:true,changes};
    },
    get revision(){return revision;},get state(){return state;},get pending(){return pending;},get metadataKey(){return metaKey;},dispose(){if(disposed)return;disposed=true;clearTimers();win.removeEventListener?.('online',online);win.removeEventListener?.('storage',changed);win.removeEventListener?.('pagehide',leaving);}};
}
