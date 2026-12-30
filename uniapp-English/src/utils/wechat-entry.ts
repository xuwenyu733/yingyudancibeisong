import type { ReminderStatus } from '../types/api';

// Some versions of the native client deliver no callback after the sheet
// closes. Never continue a later attempt with that abandoned response.
function oneAttempt<T>(
  start: (ok: (value: T) => void, failed: () => void) => void,
  message: string,
  duration: number,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled=false;
    const finish=(action:()=>void)=>{
      if (settled) return;
      settled=true;
      clearTimeout(timer);
      action();
    };
    const fail=()=>finish(()=>reject(new Error(message)));
    const timer=setTimeout(fail,duration);
    // Run synchronously in the user's tap so the platform can show its sheet.
    try { start(value=>finish(()=>resolve(value)),fail); }
    catch { fail(); }
  });
}

export async function wechatLoginCode() {
  const message='微信登录暂时未完成，请重试或使用家庭账号。';
  const value = await oneAttempt<UniApp.LoginRes>((ok,fail)=>{
    uni.login({ provider:'weixin',success:ok,fail });
  },message,15000);
  if(typeof value?.code!=='string' || !value.code.trim() || value.code!==value.code.trim())throw Error(message);
  return value.code;
}

export function subscriptionIssue(template:string, status?:ReminderStatus|null) {
  if(!template)return '当前版本未配置微信订阅。';
  if(!status || status.mode!=='wechat' || !status.templateConfigured)return '当前账号或服务暂时无法订阅微信提醒。';
  if(status.subscriptionTemplate!==template)return '微信提醒配置已变化，请更新小程序并刷新档案。';
  if(!Number.isSafeInteger(status.version) || (status.version??-1)<0)return '提醒状态未读完整，请刷新档案。';
  return '';
}

export async function wechatSubscription(template:string) {
  const answer=await oneAttempt<Record<string,string>>((ok,fail)=>{
    uni.requestSubscribeMessage({
      tmplIds:[template],
      success:result=>ok(result as unknown as Record<string,string>),
      fail,
    });
  },'微信授权未完成，请检查小程序通知设置后重试。',60000);
  if(answer?.[template]==='accept')return;
  if(answer?.[template]==='reject')throw Error('本次未授权，提醒设置没有改变。');
  throw Error('微信未确认授权，请核对订阅设置。');
}

export function confirmedSubscription(status: ReminderStatus, template:string, before:number) {
  return !subscriptionIssue(template,status) && status.enabled===true && status.accepted===true &&
    status.version===before+1;
}
