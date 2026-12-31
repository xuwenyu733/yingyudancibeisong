import { request } from './http'
import type {
  AdminUser,
  AuditRow,
  ChildRow,
  DashboardStats,
  OrderRow,
  PageResult,
  ParentRow,
  ShopItem,
  TaskDef,
  Textbook,
  Unit,
  Word,
} from '../types'

function qs(params: Record<string, string | number | undefined>) {
  const sp = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue
    sp.set(key, String(value))
  }
  const text = sp.toString()
  return text ? `?${text}` : ''
}

// Family and case searches stay out of request URLs and proxy access logs.
function lookup<T>(resource: string, params: Record<string, string | number | undefined>) {
  if (params.q || params.parentId !== undefined) {
    return request<T>(resource + '/lookup', { method: 'POST', data: params })
  }
  return request<T>(resource + qs(params))
}

export function login(username: string, password: string) {
  return request<{ token: string; user: AdminUser }>('/admin/auth/login', {
    method: 'POST',
    data: { username, password },
    auth: false,
  })
}

export function fetchMe() {
  return request<AdminUser>('/admin/me')
}

export function fetchDashboard() {
  return request<DashboardStats>('/admin/dashboard')
}

export function retention() {
  return request<{
    pending: number
    days: number | null
    ipDays: number | null
    expired: number
    addresses: number
  }>('/admin/audit-retention')
}

export function fetchAudits(
  params: {
    until?: string
    start?: string
    end?: string
    outcome?: string
    method?: string
    action?: string
    q?: string
    page?: number
    pageSize?: number
  } = {},
) {
  return lookup<PageResult<AuditRow>>('/admin/audits', params)
}

export function fetchTextbooks() {
  return request<Textbook[]>('/admin/textbooks')
}

export function upsertTextbook(data: Omit<Textbook, '_count'>) {
  return request<Textbook>('/admin/textbooks', { method: 'POST', data })
}

export function deleteTextbook(id: string, expectedVersion?: string) {
  if (!expectedVersion) throw new Error('请先重新读取列表，核对最新内容后再删除。')
  return request<{ ok: boolean }>(`/admin/textbooks/${encodeURIComponent(id)}${qs({ expectedVersion })}`, { method: 'DELETE' })
}

export function fetchUnits(textbookId?: string) {
  const q = textbookId ? `?textbookId=${encodeURIComponent(textbookId)}` : ''
  return request<Unit[]>(`/admin/units${q}`)
}

export function upsertUnit(data: Omit<Unit, '_count'>) {
  return request<Unit>('/admin/units', { method: 'POST', data })
}

export function deleteUnit(id: string, expectedVersion?: string) {
  if (!expectedVersion) throw new Error('请先重新读取列表，核对最新内容后再删除。')
  return request<{ ok: boolean }>(`/admin/units/${encodeURIComponent(id)}${qs({ expectedVersion })}`, { method: 'DELETE' })
}

export function fetchWords(
  params: {
    unitId?: string
    q?: string
    page?: number
    pageSize?: number
  } = {},
) {
  return request<PageResult<Word>>(`/admin/words${qs(params)}`)
}

export function upsertWord(
  data: Partial<Word> & Pick<Word, 'unitId' | 'spelling' | 'phonetic' | 'meaning' | 'example'>,
) {
  return request<Word>('/admin/words', { method: 'POST', data })
}

export function snapshot() {
  return request<unknown>('/admin/catalog-snapshot')
}
export interface AssetCheck {
  audio: string
  exampleAudio: string
  translation: string
  checkSentence: boolean
}
export const clipUrl = (track: string) =>
  track.startsWith('pronunciation/')
    ? (import.meta.env.VITE_API_BASE || 'http://127.0.0.1:3010/api').replace(/\/$/, '') + '/' + track
    : ''
export function previewWordImport(unitId: string, rows: string) {
  return request<{
    unitId: string
    title: string
    previewId: string
    rows: {
      number: number
      changed: boolean
      needsChoice: boolean
      candidates: { id: string; meaning: string }[]
      media?: AssetCheck
      previousMedia?: AssetCheck
      before: Word | null
      after: Pick<Word, 'spelling' | 'meaning' | 'phonetic' | 'example'>
    }[]
  }>('/admin/words/import/preview', { method: 'POST', data: { unitId, rows } })
}

export function latestImport(unitId: string) {
  return request<{ count: number; revision?: number; publishedAt?: string }>(
    '/admin/words/import/latest/' + encodeURIComponent(unitId),
  )
}

export function rollbackWordImport(unitId: string, revision: number, keepEdited = false) {
  return request<{ count: number; revision: number; preserved?: string[] }>(
    '/admin/words/import/rollback/' + encodeURIComponent(unitId),
    { method: 'POST', data: { revision, keepEdited } },
  )
}

export function publishWordImport(unitId: string, rows: string, previewId: string, checkedExamples = false) {
  return request<{ count: number }>('/admin/words/import/publish', {
    method: 'POST',
    data: { unitId, rows, previewId, checkedExamples },
  })
}

export function deleteWord(id: string, expectedVersion?: string) {
  if (!expectedVersion) throw new Error('请先重新读取列表，核对最新内容后再删除。')
  return request<{ ok: boolean }>(`/admin/words/${encodeURIComponent(id)}${qs({ expectedVersion })}`, { method: 'DELETE' })
}

export function fetchParents(
  params: {
    until?: string
    q?: string
    page?: number
    pageSize?: number
  } = {},
) {
  return lookup<PageResult<ParentRow>>('/admin/parents', params)
}

export function fetchChildren(
  params: {
    until?: string
    q?: string
    page?: number
    pageSize?: number
  } = {},
) {
  return lookup<PageResult<ChildRow>>('/admin/children', params)
}

export function fetchOrders(
  params: {
    parentId?: string
    until?: string
    q?: string
    status?: string
    page?: number
    pageSize?: number
  } = {},
) {
  return lookup<PageResult<OrderRow>>('/admin/orders', params)
}

export function fetchShop() {
  return request<ShopItem[]>('/admin/shop')
}

export function upsertShop(data: ShopItem & { mode: 'edit' | 'create' }) {
  return request<ShopItem>('/admin/shop', { method: 'POST', data })
}

export function deleteShop(id: string, expectedVersion?: string) {
  if (!expectedVersion) throw new Error('请先重新读取列表，核对最新内容后再删除。')
  return request<{ ok: boolean }>(`/admin/shop/${encodeURIComponent(id)}${qs({ expectedVersion })}`, { method: 'DELETE' })
}

export function fetchTasks() {
  return request<TaskDef[]>('/admin/tasks')
}

export function upsertTask(data: TaskDef & { mode: 'edit' | 'create' }) {
  return request<TaskDef>('/admin/tasks', { method: 'POST', data })
}

export function deleteTask(id: string, expectedVersion?: string) {
  if (!expectedVersion) throw new Error('请先重新读取列表，核对最新内容后再删除。')
  return request<{ ok: boolean }>(`/admin/tasks/${encodeURIComponent(id)}${qs({ expectedVersion })}`, { method: 'DELETE' })
}

export function fetchAdmins() {
  return request<AdminUser[]>('/admin/admins')
}

export function createAdmin(data: {
  username: string
  password: string
  role: 'ADMIN' | 'SUPER_ADMIN' | 'EDITOR' | 'SUPPORT'
}) {
  return request<AdminUser>('/admin/admins', { method: 'POST', data })
}

export function updateAdmin(
  id: string,
  data: { expectedVersion?: string; password?: string; role?: 'ADMIN' | 'SUPER_ADMIN' | 'EDITOR' | 'SUPPORT'; enabled?: boolean },
) {
  return request<AdminUser>(`/admin/admins/${id}`, { method: 'PATCH', data })
}

export interface ReviewTicket {
  reviewOwner: string | null
  reviewOutcome?: string
  reviewClosedAt?: string
  parentId: string
  reviewTicket: string
  reviewOpenedAt: string
  reviewSeenAt: string | null
}
export function reviews(page = 1, q = '', stage = '') {
  return lookup<ReviewTicket[]>('/admin/privacy-reviews', { page, q, stage })
}
export function acknowledge(ticket: string, outcome?: string) {
  return request<{ updated: number }>('/admin/privacy-reviews/acknowledge', {
    method: 'POST',
    data: { ticket, outcome },
  })
}
export function manualCredits(
  childId: string,
  eventId?: string,
  before?: string,
  amount?: number,
  day?: string,
) {
  return request<{
    next?: string
    items: { eventId: string; delta: number; balanceAfter: number; createdAt: string }[]
  }>('/admin/wallets/manual', { method: 'POST', data: { childId, eventId, before, amount, day } })
}
export function creditWallet(childId: string, data: { amount: number; reason: string; eventId?: string }) {
  return request<{ applied: boolean; balance: number; delta: number }>(
    '/admin/wallets/credit',
    { method: 'POST', data: { ...data, childId } },
  )
}
