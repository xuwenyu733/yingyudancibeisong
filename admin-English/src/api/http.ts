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
    assertAdminPage(token)
    throw new Error((options.method ?? 'GET') === 'GET'
      ? '暂时无法连接服务，请检查网络后重试。'
      : '没有收到确认，请先核对当前状态，再决定是否重试。')
  }

  assertAdminPage(token)
  if (response.ok) {
    if (response.status === 204) return undefined as T
    const result: T = await response.json().catch(() => {
      assertAdminPage(token)
      throw new AdminRequestError('未能读取服务回复，请核对结果后重试。', response.status)
    })
    assertAdminPage(token)
    return result
  }

  const body = (await response.json().catch(() => ({}))) as {
    message?: string | string[]
  }
  assertAdminPage(token)
  const detail = Array.isArray(body?.message) ? body.message[0] : body?.message
  const briefNotice = response.status === 503 && typeof detail === 'string' &&
    /^[\p{Script=Han}，。！、 ]{1,64}$/u.test(detail)
  const message = (response.status < 500 || briefNotice) && typeof detail === 'string' &&
    detail.length <= 240 && !/[\r\n]|https?:\/\/|\b(?:token|authorization|password|bearer)\b/i.test(detail) ? detail : ''

  if (auth && response.status === 401) {
    const cleared = endLogin(token)
    document.documentElement.style.visibility = 'hidden'
    if (!cleared) {
      window.location.replace('/login?clear=failed')
    } else if (!window.location.pathname.startsWith('/login')) {
      window.location.replace('/login')
    } else {
      window.location.reload()
    }
    throw new AdminRequestError(message || '登录已失效，请重新登录', 401)
  }

  if (response.status === 403) {
    throw new AdminRequestError(message || '当前岗位无权执行这项操作。', 403)
  }

  const fallback = response.status >= 500 ? '服务暂时不可用，请稍后核对并重试。' : '请求失败 (' + response.status + ')'
  throw new AdminRequestError(message || fallback, response.status)
}
