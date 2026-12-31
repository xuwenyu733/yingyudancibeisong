import { capturePracticeProfile,minimizeRoomDiagnostics } from './practice-storage';
import { keys, read, remove, write } from '@client/utils/platform-storage';

export const privacyNotice = [
  '请家长阅读。仅用昵称，不填学校、住址、真实姓名或联系方式。昵称、年级、教材、答题与复习记录用于出题、续学和周报。',
  '家庭联机版在提供服务的电脑上按家庭存档，设备上也会保留草稿和离线资源。请在自己的设备上使用。小屋另存布置、伙伴、互动和相册，跟读练习不录音。',
  '小屋私聊和作品分享默认关闭。家长开启后，聊天内容对双方可见，最长保留 30 天。主动发布的作品可供获准好友查看，最长 7 天，可提前撤下。请不要在图画和昵称中透露个人信息。',
  '家长中心可修改档案设置、关闭分享、清空私聊、删除孩子档案或撤回同意并注销。学习进度保留至删除。已下载文件、其他设备和旧备份需单独清理，无法远程收回他人已保存的副本。',
  '如不同意，请不要创建或绑定家庭账号。未满 14 周岁请由监护人操作。如需处理历史订单或删除未绑定资料，请联系提供本次服务的管理员。',
];

// These obsolete device-wide keys have no account or child identifier.
// They must not survive an upgrade on a shared device.
export function discardLegacyIdentity() {
  minimizeRoomDiagnostics();
  for(const key of ['wq_nickname','wq_last_session_wrongs']){
    try { remove(key); } catch { /* These keys are never read. */ }
  }
}

function ownedDraft(key:string, target:string[]) {
  if(!key.startsWith('wq-life-photo-draft-v1:'))return false;
  const parts=key.split(':')
  if(parts.length>4 || (parts.length===4&&parts[3]!=='image') || (parts.length>=3&&!/^[a-f0-9]{32}$/i.test(parts[2])))return false
  try {
    const scope=JSON.parse(decodeURIComponent(parts[1]))
    return Array.isArray(scope)&&scope.length===3&&scope.every(v=>typeof v==='string'&&v.length>0)&&target.includes(scope[1])
  } catch {return false}
}

// Match the scope of the actual deletion, including the separate phone reward queue.
export function localWorkKinds(only?:string, ids:string[] = []) {
  const kinds=new Set<string>();
  try {
    const { account,childId } = capturePracticeProfile();
    if(!account)return ['待核对的本机记录'];
    const allowed=only?[only]:ids.length?ids:[childId];
    for (const key of keys()) {
      try {
        if(ownedDraft(key,allowed)){kinds.add('小屋相片草稿');continue;}
        if(key==='word-quest-room-pending-v1') {
          const queue=JSON.parse(read(key));
          if(queue.events?.some((e:{eventId?:string})=>allowed.some(id=>id && e?.eventId?.startsWith('study:'+id+':')))) kinds.add('待同步的小屋积分');
        } else if(key==='wq-context-outbox-v1:'+account || key==='wq-context-retry-v1:'+account) {
          if(JSON.parse(read(key)).some((e:{childId?:string})=>!only||e.childId===only)) kinds.add('小屋任务记录');
        } else if(key.startsWith('wq-practice-conflict:'+account+':'+(only?only+':':''))) {
          kinds.add('进度冲突副本');
        } else if(key.startsWith('wq-practice-v1:'+account+':'+(only?only+':':''))) {
          const d=JSON.parse(read(key));
          if(d && !d.syncedResult && (d.answers?.length || d.picked || d.typed || d.tileIds?.length || d.corrections?.length || d.waitingForSync || d.settlementUnconfirmed)) kinds.add('未完成或待同步的练习');
        }
      } catch {kinds.add('待核对的本机记录');}
    }
  } catch {kinds.add('待核对的本机记录');}
  return [...kinds];
}

export function hasLocalWork(only?:string, ids?:string[]) { return localWorkKinds(only,ids).length>0; }

export interface LocalCopy {stamp:number; key:string; label:string; time:string; answers:string[]}
// Read-only answers. Never put an archived answer back in a live or settled session.
export function listLocalCopies():LocalCopy[] {
  try {
    const {account,childId}=capturePracticeProfile();
    const prefix='wq-practice-conflict:'+account+':'+childId+':';
    if(!account || !childId)return [];
    return keys().filter(k=>k.startsWith(prefix)).flatMap(key=>{
      try {
        const d=JSON.parse(read(key));
        if(d?.childId!==childId || !Array.isArray(d.answers) || d.sessionId!==key.split(':')[3])return [];
        const answers:string[]=d.answers.map((e:{answer?:string})=>String(e?.answer??'').slice(0,160));
        if(d.typed)answers.push('未提交 · '+String(d.typed).slice(0,160));
        const stamp=Number(d.writtenAt);
        const dated=Number.isFinite(stamp) && stamp>0 && stamp<=Date.now()+300000;
        return [{stamp:dated?stamp:0,key,label:String(d.title||'练习副本'),time:dated?new Date(stamp).toLocaleString():'时间未知',answers}];
      }catch{return [];}
    }).sort((a,b)=>b.stamp-a.stamp || a.key.localeCompare(b.key));
  } catch {return [];}
}
export function removeLocalCopy(copy:LocalCopy) {
  if(!listLocalCopies().some(row=>row.key===copy.key&&row.label===copy.label&&row.stamp===copy.stamp&&JSON.stringify(row.answers)===JSON.stringify(copy.answers)))throw Error('档案或副本已经变更，请重新核对。');
  remove(copy.key);
  if(keys().includes(copy.key))throw Error('这份本机副本还在，请检查设备存储后重试。');
}

// Never clear another family's drafts, or call clear() on the shared web origin.
export function clearPrivateCopies(account:string, children:string[], childOnly?:string) {
  if (!account) return;
  const relevant = (childOnly ? [childOnly] : children).filter(Boolean);
  const current = capturePracticeProfile();
  const clearPreferences = current.account===account && (!childOnly || current.childId===childOnly);
  let partial=false;
  const removed=new Set<string>();
  function discard(key:string){
    removed.add(key);
    remove(key);
  }
  function replace(key:string, data:unknown) {
    const text=JSON.stringify(data);
    write(key,text);
    if (read(key)!==text) partial=true;
  }
  for (const key of keys()) {
    try {
      if(key.startsWith('wq-life-photo-draft-v1:')) {
        if(ownedDraft(key,relevant))discard(key);
        continue;
      }
      // Match the actual owner fields, not a word, unit or session ID in the
      // arbitrary suffix. Never clear a sibling's record or another account.
      const [prefix,owner,child]=key.split(':');
      if(prefix==='word-quest-player-mirror-v2') {
        if(owner===account && (!childOnly || child===childOnly))discard(key);
        continue;
      }
      if(key==='word-quest-room-pending-v1'){
        const saved = JSON.parse(read(key));
        if (!Array.isArray(saved?.events)) { partial=true; continue; }
        const events=saved.events.filter((row:{eventId?:string})=>!relevant.some(id=>row?.eventId?.startsWith('study:'+id+':')));
        if(!events.length)discard(key);
        else if(events.length!==saved.events.length)replace(key,{...saved,events});
        continue;
      }
      if (!key.startsWith('wq-') && !key.startsWith('wq_')) continue;
      if (['wq_token','wq-learning-session-generation-v1'].includes(key)) continue;
      if (relevant.some(id=>key==='wq_avatar_id:'+id || key==='wq_avatar_'+id || key==='wq_goal_'+id) ||
          clearPreferences && ['wq_avatar_id','wq_stage','wq_nickname','wq_last_session_wrongs'].includes(key)) {
        discard(key);
        continue;
      }
      if(owner!==account)continue;
      if(!childOnly || child===childOnly) {
        discard(key);
      } else if (key==='wq-practice-child:'+account && read(key)===childOnly) discard(key);
      else if (key==='wq-context-outbox-v1:'+account || key==='wq-context-retry-v1:'+account) {
        const rows=JSON.parse(read(key)||'[]');
        if(!Array.isArray(rows)){partial=true;continue;}
        const keep=rows.filter(row=>row?.childId!==childOnly);
        if (keep.length===rows.length) continue;
        if (keep.length) replace(key,keep);
        else discard(key);
      }
    } catch {
      // One blocked or unrecognized record must not leave all later copies
      // untouched. Fail visibly after attempting the rest.
      partial=true;
    }
  }
  if(partial || keys().some(key=>removed.has(key)))throw Error('部分本机记录未能清理，请检查设备存储。');
}
