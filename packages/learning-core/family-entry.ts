import { read as localRead, write as localWrite,remove as localRemove } from '@client/utils/platform-storage';
import { ref } from '@client/utils/reactivity';

export const accountHint = '4–32 位，首位用英文字母或数字，其余还可用 . _ -。';
export const codeHint = '恢复码为 32 位，只含数字和字母 A–F，不分大小写。';
export function familyFormError(name:string, password:string, recoveryCode?:string) {
  if (!/^[a-z0-9][a-z0-9_.-]{3,31}$/i.test(name.trim())) return '家庭账号需为 ' + accountHint;
  if (recoveryCode !== undefined && !/^[0-9a-f]{32}$/i.test(recoveryCode.trim())) return codeHint;
  return Array.from(password).length < 10 ? '密码至少需要 10 个字符。' : '';
}
type Action = 'create'|'reset';
type Attempt = { action:Action; id:string; at:number };
const key = 'wq-family-unconfirmed-v1';
// Only the operation type and a local marker survive an interrupted request.
// Never retain the account, password, recovery code, or an authentication response.
function read(): Attempt | undefined {
  try {
    let saved='';
    try {if(typeof sessionStorage!=='undefined')saved=sessionStorage.getItem(key)||'';}catch{/* storage disabled */}
    if(!saved)saved=localRead(key)||'';
    const value=JSON.parse(saved||'null') as Attempt|null;
    if (value && (value.action==='create'||value.action==='reset') && typeof value.id==='string' &&
        Number.isFinite(value.at) && Date.now()>=value.at && Date.now()-value.at<15*60_000) return value;
    try {if(typeof sessionStorage!=='undefined')sessionStorage.removeItem(key)}finally{localRemove(key)}
  } catch { /* Allow sign-in when tab storage is unavailable. */ }
  return undefined;
}
export function useFamilyEntry() {
  const uncertain = ref<Action|''>(read()?.action ?? '');
  function begin(action:Action) {
    const attempt = { action, at:Date.now(), id:Date.now().toString(36)+'-'+Math.random().toString(36).slice(2) };
    try {
      if(typeof sessionStorage!=='undefined')sessionStorage.setItem(key,JSON.stringify(attempt));
      else localWrite(key,JSON.stringify(attempt));
    }catch{try{localWrite(key,JSON.stringify(attempt));}catch{/* leave only a page-local status */}}
    return attempt;
  }
  function clear(attempt?:Attempt) {
    const recorded = read();
    if (attempt && recorded && recorded.id!==attempt.id) return;
    uncertain.value='';
    try{localRemove(key);}catch{/* Optional fallback. */}
    try { if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(key); } catch { /* Optional marker. */ }
  }
  function failed(attempt:Attempt|undefined, error:unknown) {
    if (!attempt) return false;
    const status=(error as {status?:number})?.status;
    if (status && status>=400 && status<500 && status!==408) {
      clear(attempt);
      return false;
    }
    uncertain.value=attempt.action;
    return true;
  }
  return { uncertain, begin, clear, failed };
}
