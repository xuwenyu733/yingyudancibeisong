import { capturePracticeProfile } from '../utils/practice-storage'
import { requireLearningSession, setLearningToken } from '../utils/learning-session'

const BASE_URL = import.meta.env.VITE_API_BASE || 'http://127.0.0.1:3010/api'

interface RequestOptions {
  method?: 'GET' | 'POST'
  data?: unknown
  auth?: boolean
  learningChildId?: string
}

export class ApiResponseError extends Error {
  readonly status: number
  readonly serverMessage: unknown

  constructor(status: number, serverMessage: unknown) {
    const message = Array.isArray(serverMessage) ? serverMessage[0] : serverMessage
    super(typeof message === 'string' && message ? message : '请求失败')
    this.status = status
    this.serverMessage = serverMessage
  }
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const auth = options.auth !== false
  const { session, childId: selectedChild } = capturePracticeProfile()
  const childId = auth ? options.learningChildId ??
    (path !== '/study/sessions' && path !== '/study/context-evidence' ? selectedChild : '') : ''
  const token = session.token
  if (auth && !token) {
    window.location.assign('/login')
    throw new Error('请先登录')
  }

  let response: Response
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(auth && token ? { Authorization: `Bearer ${token}` } : {}),
        ...(childId ? { 'X-Learning-Child': childId } : {}),
      },
      body: options.data === undefined ? undefined : JSON.stringify(options.data),
    })
  } catch {
    if (auth) requireLearningSession(session)
    throw new Error('网络异常，请确认后端已启动')
  }

  if (auth) requireLearningSession(session)
  const payload = await response.json().catch((error: unknown) => {
    if (auth) requireLearningSession(session)
    if (response.ok) throw error
    return null
  })
  if (auth) requireLearningSession(session)
  if (response.ok) return payload as T
  const body = payload as { message?: unknown } | null
  if (auth && response.status === 401) {
    setLearningToken('')
    if (!window.location.pathname.startsWith('/login')) {
      window.location.assign('/login')
    }
  }

  throw new ApiResponseError(response.status, body?.message)
}
