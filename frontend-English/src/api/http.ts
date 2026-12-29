import { askGuardian, guardianEpoch, guardianHeaders, protectedSetting } from '../utils/guardian-access';
import { requestDeadline, responseMessage } from '../utils/request-policy';
import { capturePracticeProfile } from '../utils/practice-storage'
import { requireLearningSession, setLearningToken } from '../utils/learning-session'

export const BASE_URL = import.meta.env.VITE_API_BASE || 'http://127.0.0.1:3010/api'

interface RequestOptions {
  guardianRetried?: boolean;
  method?: 'GET' | 'POST'
  data?: unknown
  auth?: boolean
  learningChildId?: string
}

export class ApiResponseError extends Error {
  readonly status: number
  readonly code?:string;
  readonly serverMessage: unknown

  constructor(status: number, serverMessage: unknown,code?:string) {
    super(responseMessage(status, serverMessage))
    this.status = status
    this.code=code;
    this.serverMessage = serverMessage
  }
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const auth = options.auth !== false
  const owner = capturePracticeProfile()
  const started = guardianEpoch()
  const { session, childId: selectedChild } = owner
  const childId = auth ? options.learningChildId ??
    (path !== '/study/sessions' && path !== '/study/context-evidence' ? selectedChild : '') : ''
  const token = session.token
  if (auth && !token) {
    window.location.assign('/login')
    throw new Error('请先登录')
  }

  const timeout = requestDeadline(path, options.method)
  const controller = timeout && new AbortController()
  const timer = controller && setTimeout(() => controller.abort(), timeout)
  let response: Response
  let payload: unknown
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      signal: controller?.signal,
      method: options.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(auth && token ? { Authorization: `Bearer ${token}` } : {}),
        ...(auth ? guardianHeaders(path) : {}),
        ...(childId ? { 'X-Learning-Child': childId } : {}),
      },
      body: options.data === undefined ? undefined : JSON.stringify(options.data),
    })
    payload = await response.json().catch(() => null)
  } catch {
    if (auth) requireLearningSession(session)
    if (controller?.signal.aborted) throw new Error('网络响应较慢，请检查网络后重试。')
    throw new Error('网络连接失败，请检查网络后重试。')
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
  if (auth) requireLearningSession(session)
  if (controller?.signal.aborted) throw new Error('网络响应较慢，请检查网络后重试。')
  if (response.ok) {
    if (payload === null || typeof payload !== 'object') throw new Error('数据暂时没读完整，请稍后重试。')
    return payload as T
  }
  const body = payload as { message?: unknown; code?:string } | null
  if (auth && response.status === 403 && protectedSetting(path) && !options.guardianRetried &&
      (payload as { code?:string } | null)?.code === 'GUARDIAN_REQUIRED') {
    await askGuardian(path,started,owner,options.data)
    requireLearningSession(session)
    return request<T>(path, { ...options, guardianRetried:true })
  }
  if (auth && response.status === 401) {
    setLearningToken('')
    if (!window.location.pathname.startsWith('/login')) {
      window.location.assign('/login')
    }
  }

  throw new ApiResponseError(response.status, body?.message,body?.code)
}
