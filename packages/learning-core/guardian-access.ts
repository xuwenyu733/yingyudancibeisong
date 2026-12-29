import { ref } from '@client/utils/reactivity';
import { captureLearningSession, learningSessionIsCurrent, type LearningSession } from './learning-session';
import { capturePracticeProfile, practiceProfileIsCurrent } from './practice-storage';

// Proofs live only in the initiating page, never in a URL or persistent storage.
let approval: { value:string; expires:number; owner:LearningSession } | undefined;
let continuation: { finish: (value:string)=>void; owner:ReturnType<typeof capturePracticeProfile> } | undefined;
let epoch=0;
export const guardianEpoch=()=>epoch;
export const guardianAction=ref('');
export const guardianOpen = ref(false);
export const guardianApproved = ref(false);
export function guardianApprovalCurrent() {
  return !!approval && Date.now()<approval.expires && learningSessionIsCurrent(approval.owner);
}
let expiry: ReturnType<typeof setTimeout> | undefined;
export function protectedSetting(path:string) {
  return /^\/children\/[\w-]+\/(current|daily-goal|textbook)$/.test(path) ||
    path.endsWith('/alias') || path === '/auth/guardian/review' || path === '/reminders/enabled' || path === '/reminders/accept';
}

export function guardianHeaders(path:string):Record<string,string> {
  if (protectedSetting(path) && approval && guardianApprovalCurrent()) {
    return { 'X-Guardian-Grant': approval.value };
  }
  return {};
}

export function lockGuardian() {
  epoch++;
  guardianAction.value='';
  clearTimeout(expiry);
  approval = undefined;
  guardianApproved.value = false;
  guardianOpen.value = false;
  continuation?.finish('');
  continuation = undefined;
}

export function askGuardian(path:string, start:number, owner:ReturnType<typeof capturePracticeProfile>, operation?:unknown) {
  if (start!==epoch || !practiceProfileIsCurrent(owner)) return Promise.reject(new Error('页面或档案已变更，请重新确认。'));
  if (continuation) return Promise.reject(new Error('请先完成当前家长确认。'));
  clearTimeout(expiry);
  approval=undefined;
  guardianApproved.value=false;
  const plan=(operation??{}) as {undoPromotion?:boolean;promoteFromGrade?:number}
  guardianAction.value=path.endsWith('/textbook')&&plan.undoPromotion?'撤销上次升年级并恢复原教材':path.endsWith('/textbook')&&plan.promoteFromGrade?'从'+plan.promoteFromGrade+'年级升至'+(plan.promoteFromGrade+1)+'年级':path.endsWith('/alias')?'给登录设备命名':path==='/auth/guardian/review'?'申请核对历史订单':path.endsWith('/current')?'切换孩子档案':path.endsWith('/textbook')?'更换词书':
    path.endsWith('/daily-goal')?'修改每日学习计划':'调整家庭提醒';
  return new Promise<string>(finish=>{
    continuation={finish, owner};
    guardianOpen.value = true;
  }).then(value=>{
    if (!value || start!==epoch || !practiceProfileIsCurrent(owner)) throw new Error('未完成家长确认，设置未修改。');
  });
}

export function pendingGuardian() { return continuation; }
export function acceptGuardian(proof: {grant:string;expiresIn:number}, challenge: ReturnType<typeof pendingGuardian>) {
  if (!challenge || challenge !== continuation) return;
  if (!practiceProfileIsCurrent(challenge.owner) || !/^[a-f0-9]{64}$/.test(proof.grant) ||
      !Number.isFinite(proof.expiresIn) || proof.expiresIn <= 0) {
    lockGuardian();
    throw new Error('确认已失效，请重试。');
  }
  const ms=Math.max(0,Math.min(proof.expiresIn,300)*1000-((proof as {elapsedMs?:number}).elapsedMs??0));
  if(!ms){lockGuardian();throw new Error("验证响应已过期，请重新确认。");}
  approval={owner:captureLearningSession(),value:proof.grant,expires:Date.now()+ms};
  guardianApproved.value=true;
  expiry=setTimeout(lockGuardian,ms);
  continuation=undefined;
  guardianOpen.value=false;
  challenge.finish(proof.grant);
}
