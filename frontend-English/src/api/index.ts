import type {
  Child,
  CreatedOrder,
  MembershipStatus,
  Plan,
  PublicUser,
  SessionResult,
  PracticePacket,
  PracticeAnswer,
  Textbook,
  TodayTask,
  ReminderSendResult,
  ReminderStatus,
  WeeklyReport,
  Word,
  WrongWord,
} from '../types/api'
import { request } from './http'
import { rememberPracticeChild } from '../utils/practice-storage';

export function browserLogin() {
  const enter = async () => {
    const deviceKey = localStorage.getItem('wq_browser_device_key')
    const session = await request<{ token: string; user: PublicUser; deviceKey: string }>('/auth/browser', {
      method: 'POST',
      data: deviceKey ? { deviceKey } : {},
      auth: false,
    })
    localStorage.setItem('wq_browser_device_key', session.deviceKey)
    return session
  }
  return navigator.locks ? navigator.locks.request('wq-browser-session', enter) : enter()
}

export function fetchLoginOptions() {
  return request<{ browserEnabled: boolean }>('/auth/options', { auth: false });
}

export function familyLogin(username: string, password: string, create = false) {
  return request<{ token: string; user: PublicUser }>(create ? '/auth/family/register' : '/auth/family/login', {
    method: 'POST', data: { username, password }, auth: false,
  });
}

export function bindFamily(username: string, password: string) {
  return request<{ token: string; user: PublicUser }>('/auth/family/bind', {
    method: 'POST', data: { username, password },
  });
}

export function fetchChildren() {
  return request<{ currentChildId: string | null; items: Child[] }>('/children').then((result) => { rememberPracticeChild(result.currentChildId); return result })
}

export function createChild(data: {
  nickname: string
  grade: number
  textbookId?: string
  newWordsPerDay?: number
}) {
  return request<Child>('/children', { method: 'POST', data }).then((child) => { rememberPracticeChild(child.id); return child })
}

export function updateChildTextbook(childId: string, textbookId: string) {
  return request<Child>(`/children/${childId}/textbook`, {
    method: 'POST',
    data: { textbookId },
  })
}

export function selectChild(id: string) {
  return request<{ currentChildId: string; child: Child }>(`/children/${id}/current`, {
    method: 'POST',
  }).then((result) => { rememberPracticeChild(result.currentChildId); return result })
}

export function fetchTextbooks() {
  return request<{ items: Textbook[] }>('/textbooks')
}

export function fetchUnitWords(unitId: string) {
  return request<{ words: Word[] }>(`/units/${unitId}/words`)
}

export function fetchToday() {
  return request<TodayTask>('/study/today').then((task) => { rememberPracticeChild(task.child?.id); return task })
}

export function startPractice(data: { mode: 'normal' | 'review'; unitId?: string; focus?: 'today'; wordIds?: string[] }) {
  return request<PracticePacket>('/study/practice', { method: 'POST', data });
}

export function submitSession(sessionId: string, answers: PracticeAnswer[]) {
  return request<SessionResult>('/study/sessions', { method: 'POST', data: { sessionId, answers } });
}

export function fetchReview() {
  return request<{
    needChild: boolean
    words: Word[]
    totalWrong: number
  }>('/study/review')
}

export function fetchWrongWords() {
  return request<{ items: WrongWord[] }>('/wrong-words')
}

export function fetchWeekly() {
  return request<WeeklyReport>('/reports/weekly')
}

export function fetchPlans() {
  return request<{ items: Plan[] }>('/membership/plans', { auth: false })
}

export function fetchMembership() {
  return request<MembershipStatus>('/membership/status')
}

export function createOrder(planId: string) {
  return request<CreatedOrder>('/membership/orders', {
    method: 'POST',
    data: { planId },
  })
}

export function mockPay(orderId: string) {
  return request<MembershipStatus>(`/membership/orders/${orderId}/mock-pay`, {
    method: 'POST',
  })
}

export function fetchReminder() {
  return request<ReminderStatus>('/reminders/status')
}

export function setReminderEnabled(enabled: boolean) {
  return request<ReminderStatus>('/reminders/enabled', {
    method: 'POST',
    data: { enabled },
  })
}

export function mockSendReminder() {
  return request<ReminderSendResult>('/reminders/mock-send', { method: 'POST' })
}

/** Due words can include terms already removed from the list of mistakes. */
export async function fetchReviewQueue() {
  const [due, wrong] = await Promise.all([fetchReview(), fetchWrongWords()])
  const unique = new Map<string, Word>()
  for (const word of [...due.words, ...wrong.items]) unique.set(word.id, word)
  return [...unique.values()]
}
