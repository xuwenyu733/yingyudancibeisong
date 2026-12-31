import type {
  Child,
  PublicUser,
  MissionStatus,
  SessionResult,
  PracticePacket,
  PracticeFocus,
  PracticeAnswer,
  Textbook,
  ReminderSendResult,
  ReminderStatus,
  WeeklyReport,
  Word,
  WrongWord,
} from '../types/api'
import { request } from './http'
import { capturePracticeProfile, practiceProfileIsCurrent, rememberPracticeChild, checkSelectionStorage } from '../utils/practice-storage';
import { requireLearningSession } from '../utils/learning-session';
import { createChildRequestTracker } from '../utils/child-creation-request';

const childCreation = createChildRequestTracker({
  read: key => localStorage.getItem(key),
  write: (key, value) => localStorage.setItem(key, value),
  remove: key => localStorage.removeItem(key),
})

export function browserLogin(deviceKey?: string) {
  return request<{ token: string; user: PublicUser; deviceKey: string }>('/auth/browser', {
    method: 'POST', data: deviceKey ? { deviceKey } : {}, auth: false,
  })
}

export function fetchLoginOptions() {
  return request<{ browserEnabled: boolean }>('/auth/options', { auth: false });
}

export function familyLogin(username: string, password: string, create = false, consent = false) {
  return request<{ token: string; user: PublicUser }>(create ? '/auth/family/register' : '/auth/family/login', {
    method: 'POST', data: { username, password, ...(consent ? {guardianConsent:'children-v1'} : {}) }, auth: false,
  });
}

export function issueFamilyRecoveryCode(username: string, password: string) {
  return request<{ recoveryCode: string }>('/auth/family/recovery-code', {
    method: 'POST', data: { username, password },
  });
}

export function resetFamilyPassword(username: string, recoveryCode: string, password: string, consent = false) {
  return request<{ token: string; user: PublicUser }>('/auth/family/reset', {
    method: 'POST', data: { username, recoveryCode, password, ...(consent ? {guardianConsent:'children-v1'} : {}) }, auth: false,
  });
}

export function bindFamily(username: string, password: string, consent: boolean) {
  return request<{ token: string; user: PublicUser }>('/auth/family/bind', {
    method: 'POST', data: { username, password, ...(consent ? {guardianConsent:'children-v1'} : {}) },
  });
}

export { fetchChildren, fetchToday, selectChild } from '../utils/family-child-selection'

export async function createChild(data: {
  nickname: string
  grade: number
  textbookId?: string
  newWordsPerDay?: number
  paceWithReviews?: boolean
}) {
  const profile = capturePracticeProfile()
  checkSelectionStorage()
  const requestId = childCreation.start(profile.account,data)
  const child = await request<Child>('/children', { method: 'POST', data:{ ...data, requestId } })
  requireLearningSession(profile.session)
  if (practiceProfileIsCurrent(profile)) rememberPracticeChild(child.id)
  childCreation.confirmed(profile.account,requestId)
  return child
}

export function updateChildTextbook(childId: string, textbookId: string, promotion?: {promoteFromGrade:number;expectedTextbookId:string} | {fromTextbookId:string;undoPromotion?:boolean}) {
  return request<Child>(`/children/${childId}/textbook`, {
    method: 'POST',
    data: { textbookId, ...promotion },
  })
}

export function fetchTextbooks() {
  return request<{ items: Textbook[] }>('/textbooks')
}

export function fetchUnitWords(unitId: string) {
  return request<{ words: Word[] }>(`/units/${unitId}/words`)
}

export function startPractice(data: { mode: 'normal' | 'review'; unitId?: string; focus?: PracticeFocus; wordIds?: string[]; group?: number }) {
  return request<PracticePacket>('/study/practice', { method: 'POST', data });
}

export function submitSession(sessionId: string, answers: PracticeAnswer[], activeSeconds?: number, syncVersion?: number, finishedAt?: number) {
  return request<SessionResult>('/study/sessions', { method: 'POST', data: { sessionId, answers, activeSeconds, syncVersion, finishedAt } });
}

export function fetchReview() {
  return request<{
    needChild: boolean
    words: Word[]
    optionalWords?: Word[]
    totalWrong: number
  }>('/study/review')
}

export function fetchWrongWords() {
  return request<{ items: WrongWord[] }>('/wrong-words')
}

export function fetchWeekly() {
  return request<WeeklyReport>('/reports/weekly')
}

export function updateDailyGoal(childId: string, newWordsPerDay: number, paceWithReviews?: boolean,
  previous?: { newWordsPerDay: number; paceWithReviews: boolean },
  review?: {reviewLimitPerDay:number;expectedReviewLimitPerDay:number}) {
  const expected = previous ? {
    expectedNewWordsPerDay: previous.newWordsPerDay, expectedPaceWithReviews: previous.paceWithReviews,
  } : {};
  return request<Child>('/children/' + encodeURIComponent(childId) + '/daily-goal', {
    method: 'POST', data: { newWordsPerDay, paceWithReviews, ...expected, ...review }, learningChildId: childId,
  });
}

export function fetchLearnedWords(unitId: string) {
  return request<{childId: string; items: Word[]}>('/study/learned/' + encodeURIComponent(unitId));
}

export function fetchReminder() {
  return request<ReminderStatus>('/reminders/status')
}

export function setReminderEnabled(enabled: boolean,expectedVersion?:number) {
  return request<ReminderStatus>('/reminders/enabled', {
    method: 'POST',
    data: { enabled,expectedVersion },
  })
}

export function setReminderTime(reminderTime: string,expectedVersion?:number) {
  return request<ReminderStatus>('/reminders/enabled', { method: 'POST', data: { reminderTime,expectedVersion } })
}

export function previewReminder() {
  return request<ReminderSendResult>('/reminders/preview', { method: 'POST' })
}

export function fetchMissions() {
  return request<MissionStatus>("/economy/missions");
}

export function postCheckIn() {
  return request<{
    already: boolean;
    day: string;
    streak: number;
    reward: number;
    balance: number;
  }>("/economy/check-in", { method: "POST" });
}

export function claimDailyTask(taskId: string,day?:string) {
  return request<{
    already: boolean;
    reward: number;
    balance: number;
    status: MissionStatus|null; day?:string;
  }>(`/economy/tasks/${encodeURIComponent(taskId)}/claim`, { method: "POST",data:{day} });
}

import type { ShopGoods } from '../types/api'
export function fetchWallet(cursor?:string){
  return request<{childId:string;balance:number;latestLedgerId?:string;nextLedgerCursor?:string;ledger:Array<{
    id:string;eventId:string;delta:number;balanceAfter:number;reason:string;createdAt:string
  }>}>('/economy/wallet'+(cursor?'?cursor='+encodeURIComponent(cursor):''))
}
export function shopCatalog(owned=false){
  return request<{balance:number;items:ShopGoods[]}>('/economy/'+(owned?'inventory':'shop'))
}
export function applyShopItem(item:ShopGoods,owned:boolean){
  if(owned)return request('/economy/inventory/'+encodeURIComponent(item.id)+'/'+(item.id==='lamp-night'&&item.equipped?'disable':'equip'),{method:'POST'})
  return request('/economy/shop/'+encodeURIComponent(item.id)+'/buy',{method:'POST',data:{expectedPrice:item.price}})
}
