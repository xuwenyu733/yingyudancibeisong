import { askGuardian, guardianEpoch, guardianHeaders, protectedSetting } from '../utils/guardian-access';
import { requestDeadline, responseMessage } from '../utils/request-policy';
import { capturePracticeProfile } from '../utils/practice-storage';
import { LearningSessionChangedError, learningSessionIsCurrent, setLearningToken } from '../utils/learning-session';

function resolveApiBase() {
  // #ifdef H5
  if (import.meta.env.VITE_PAIRED_LAN === '1') return window.location.origin + '/api';
  // #endif
  const fromEnv = import.meta.env.VITE_API_BASE as string | undefined;
  if (fromEnv) return fromEnv;
  // #ifdef H5
  try {
    const { protocol, hostname } = window.location;
    // 手机用局域网打开 H5 时，API 跟页面同主机，避免写死 127.0.0.1
    if (hostname && hostname !== "localhost" && hostname !== "127.0.0.1") {
      return `${protocol}//${hostname}:3010/api`;
    }
  } catch {
    /* ignore */
  }
  // #endif
  // App 真机调试：HBuilder 会把 127.0.0.1 代理到电脑；断开后需重新运行到手机
  return "http://127.0.0.1:3010/api";
}

export const BASE_URL = resolveApiBase();

// #ifdef H5
let pairTask: Promise<boolean> | null = null;
export function pairWithoutLeaving():Promise<boolean> {
  if(pairTask)return pairTask;
  pairTask=new Promise<boolean>(resolve=>{
    uni.showModal({
      title:'重新连接家庭电脑',
      content:'输入电脑上的 8 位新配对码。也可先留在本页，不会自动清除答案。',
      editable:true, placeholderText:'8 位配对码', confirmText:'重新连接', cancelText:'稍后连接',
      fail:()=>resolve(false),
      success:async result=>{
        if(!result.confirm)return resolve(false);
        const code=(result.content || '').normalize('NFKC').replace(/\s/g,'');
        if(!/^[0-9]{8}$/.test(code)){uni.showToast({title:'请填写 8 位数字',icon:'none'});return resolve(false);}
        const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
        try{
          const check=async()=>{const response=await fetch('/connection',{cache:'no-store',signal:controller.signal});return response.ok&&(await response.json()).paired===true;};
          if(await check())return resolve(true);
          try{await fetch('/connect',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code}),signal:controller.signal});}
          catch { /* The connection may have been accepted. Check before repeating. */ }
          resolve(await check());
        }catch{resolve(false);}finally{clearTimeout(timer);}
      }
    });
  }).finally(()=>{pairTask=null;});
  return pairTask;
}
// #endif

interface RequestOptions {
  pairingRetried?:boolean;
  guardianRetried?: boolean;
  method?: "GET" | "POST";
  data?: Record<string, unknown>;
  auth?: boolean;
  learningChildId?: string;
}

export class ApiResponseError extends Error {
  readonly status: number;
  readonly code?:string;
  readonly serverMessage: unknown;

  constructor(status: number, serverMessage: unknown,code?:string) {
    super(responseMessage(status, serverMessage));
    this.status = status;
    this.code=code;
    this.serverMessage = serverMessage;
  }
}

export function request<T>(path: string, options: RequestOptions = {}) {
  const auth = options.auth !== false
  const owner = capturePracticeProfile();
  const started = guardianEpoch();
  const { session, childId: selectedChild } = owner;
  const childId = auth ? options.learningChildId ??
    (path !== '/study/sessions' && path !== '/study/context-evidence' ? selectedChild : '') : '';
  const token = session.token;

  if (auth && !token) {
    uni.reLaunch({ url: "/pages/auth/login" });
    return Promise.reject(new Error("请先登录"));
  }

  const timeout = requestDeadline(path, options.method);
  return new Promise<T>((resolve, reject) => {
    uni.request({
      url: `${BASE_URL}${path}`,
      method: options.method ?? "GET",
      data: options.data,
      ...(timeout ? { timeout } : {}),
      header: {
        "Content-Type": "application/json",
        ...(auth && token ? { Authorization: `Bearer ${token}` } : {}),
        ...(auth ? guardianHeaders(path) : {}),
        ...(childId ? { 'X-Learning-Child': childId } : {}),
      },
      success: (res) => {
        if (auth && !learningSessionIsCurrent(session)) {
          reject(new LearningSessionChangedError());
          return;
        }
        if (res.statusCode >= 200 && res.statusCode < 300) {
          if (!res.data || typeof res.data !== "object") {
            reject(new Error("数据暂时没读完整，请稍后重试。"));
            return;
          }
          resolve(res.data as T);
          return;
        }
        // #ifdef H5
        if (import.meta.env.VITE_PAIRED_LAN === '1' && res.statusCode === 428 && !options.pairingRetried) {
          pairWithoutLeaving().then(ok=>{
            if(!ok)throw new Error('连接尚未恢复，请确认家庭电脑上的新配对码，再点重试。');
            if(!learningSessionIsCurrent(session)||capturePracticeProfile().childId!==owner.childId)throw new LearningSessionChangedError();
            // A 428 at the family gateway never reached the business service.
            return request<T>(path,{...options,pairingRetried:true});
          }).then(resolve,reject);
          return;
        }
        // #endif
        if (auth && res.statusCode === 403 && protectedSetting(path) && !options.guardianRetried &&
            (res.data as {code?:string} | null)?.code === 'GUARDIAN_REQUIRED') {
          askGuardian(path,started,owner,options.data).then(() => {
            if (!learningSessionIsCurrent(session)) throw new LearningSessionChangedError();
            return request<T>(path, { ...options, guardianRetried:true });
          }).then(resolve,reject);
          return;
        }
        if (auth && res.statusCode === 401) {
          setLearningToken("");
          uni.reLaunch({ url: "/pages/auth/login" });
        }
        const body = res.data as { message?: unknown; code?:string } | null;
        reject(new ApiResponseError(res.statusCode, body?.message,body?.code));
      },
      fail: error => {
        if (auth && !learningSessionIsCurrent(session)) reject(new LearningSessionChangedError());
        else reject(new Error(/timeout|timed out/i.test(error?.errMsg || "")
          ? "网络响应较慢，请检查网络后重试。" : "网络连接失败，请检查网络后重试。"));
      },
    });
  });
}
