import { capturePracticeProfile } from './practice-storage';
import { keys, read, remove, write } from '@client/utils/platform-storage';

export const privacyNotice = [
  '请家长阅读。仅用昵称，不填学校、住址、真实姓名或联系方式。昵称、年级、教材、答题与复习记录用于出题、续学和周报。',
  '家庭联机版在提供服务的电脑上按家庭存档，设备上也会保留草稿和离线资源。请在自己的设备上使用。小屋另存布置、伙伴、互动和相册，跟读练习不录音。',
  '小屋私聊和作品分享默认关闭。家长开启后，聊天内容对双方可见，最长保留 30 天。主动发布的作品可供获准好友查看，最长 7 天，可提前撤下。请不要在图画和昵称中透露个人信息。',
  '家长中心可修改档案设置、关闭分享、清空私聊、删除孩子档案或撤回同意并注销。学习进度保留至删除。已下载文件、其他设备和旧备份需单独清理，无法远程收回他人已保存的副本。',
  '如不同意，请不要创建或绑定家庭账号。未满 14 周岁请由监护人操作。如需处理历史订单或删除未绑定资料，请联系提供本次服务的管理员。',
];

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
        } else if(key==='wq-context-outbox-v1:'+account || key==='wq-context-rejections-v1:'+account) {
          if(JSON.parse(read(key)).some((e:{childId?:string})=>!only||e.childId===only)) kinds.add('小屋任务记录');
        } else if(key.startsWith('wq-practice-conflict:'+account+':'+(only?only+':':''))) {
          kinds.add('进度冲突副本');
        } else if(key.startsWith('wq-practice-v1:'+account+':'+(only?only+':':''))) {
          const d=JSON.parse(read(key));
          if(d && !d.syncedResult && (d.answers?.length || d.typed || d.tileIds?.length || d.waitingForSync)) kinds.add('未完成或待同步的练习');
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
        return [{stamp:Number(d.writtenAt)||0,key, label:String(d.title||'练习副本'),time:d.writtenAt?new Date(d.writtenAt).toLocaleString():'时间未知',answers}];
      }catch{return [];}
    }).sort((a,b)=>b.stamp-a.stamp || a.key.localeCompare(b.key));
  } catch {return [];}
}
export function removeLocalCopy(copy:LocalCopy) {
  if(!listLocalCopies().some(row=>row.key===copy.key&&row.stamp===copy.stamp&&JSON.stringify(row.answers)===JSON.stringify(copy.answers)))throw Error('档案或副本已经变更，请重新核对。');
  remove(copy.key);
}

// Never clear another family's drafts, or call clear() on the shared web origin.
export function clearPrivateCopies(account:string, children:string[], childOnly?:string) {
  if (!account) return;
  const relevant = childOnly ? [childOnly] : children;
  const current = capturePracticeProfile();
  const clearPreferences = current.account===account && (!childOnly || current.childId===childOnly);
  let partial=false;
  for (const k of keys()) {
    if(k.startsWith('wq-life-photo-draft-v1:')) { if(ownedDraft(k,relevant))remove(k);continue; }
    const parts=k.split(':');
    if(k.startsWith('word-quest-player-mirror-v2:'+account+':') && (!childOnly || parts[2]===childOnly)) {
      remove(k);
      continue;
    }
    if(k==='word-quest-room-pending-v1'){
      try {
        const saved = JSON.parse(read(k));
        if (Array.isArray(saved.events)) {
          const events=saved.events.filter((r:{eventId?:string})=>!relevant.some(id=>r?.eventId?.startsWith('study:'+id+':')));
          if(!events.length) remove(k);
          else if(events.length!==saved.events.length)write(k,JSON.stringify({...saved,events}));
        }
      } catch { partial=true; }
      continue;
    }
    if (!k.startsWith('wq-') && !k.startsWith('wq_')) continue;
    if (['wq_token','wq-learning-session-generation-v1'].includes(k)) continue;
    if ((parts.includes(account) && (!childOnly || parts.includes(childOnly))) ||
        relevant.some(id=>parts.includes(id)||k==='wq_avatar_'+id||k==='wq_goal_'+id) ||
        clearPreferences && ['wq_avatar_id','wq_stage','wq_nickname','wq_last_session_wrongs'].includes(k)) {
      remove(k);
    } else if (childOnly && k==='wq-practice-child:'+account && read(k)===childOnly) remove(k);
    else if (childOnly && (k==='wq-context-outbox-v1:'+account || k==='wq-context-rejections-v1:'+account)) {
      try {
        const rows=JSON.parse(read(k)||'[]');
        if (Array.isArray(rows)) write(k,JSON.stringify(rows.filter(r=>r?.childId!==childOnly)));
      } catch {partial=true;}
    }
  }
  if(partial)throw Error('部分本机记录未能清理，请检查设备存储。');
}
