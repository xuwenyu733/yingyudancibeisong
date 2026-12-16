import { assertAdminPage, endLogin } from './identity'

export class AdminRequestError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

const BASE_URL = import.meta.env.VITE_API_BASE || 'http://127.0.0.1:3010/api'

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  data?: unknown
  auth?: boolean
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const auth = options.auth !== false
  const token = assertAdminPage()
  if (auth && !token) {
    window.location.assign('/login')
    throw new Error('请先登录')
  }

  let response: Response
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method: options.method ?? 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(30000),
      headers: {
        'Content-Type': 'application/json',
        ...(auth && token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: options.data === undefined ? undefined : JSON.stringify(options.data),
    })
  } catch {
    throw new Error('网络异常，请确认后端已启动')
  }

  assertAdminPage(token)
  if (response.ok) {
    if (response.status === 204) return undefined as T
    const result: T = await response.json()
    assertAdminPage(token)
    return result
  }

  const body = (await response.json().catch(() => ({}))) as {
    message?: string | string[]
  }
  assertAdminPage(token)
  const message = Array.isArray(body.message) ? body.message[0] : body.message

  if (auth && response.status === 401) {
    endLogin(token)
    if (!window.location.pathname.startsWith('/login')) {
      window.location.assign('/login')
    }
    throw new AdminRequestError(message || '登录已失效，请重新登录', 401)
  }

  if (response.status === 403) {
    throw new AdminRequestError(message || '权限不足，需要超级管理员', 403)
  }

  throw new AdminRequestError(message || `请求失败 (${response.status})`, response.status)
}
