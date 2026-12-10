import type {
  Child,
  CreatedOrder,
  MembershipOrder,
  MembershipStatus,
  Plan,
  PublicUser,
  SessionResult,
  PracticePacket,
  PracticeAnswer,
  ShopGoods,
  Textbook,
  TodayTask,
  ReminderSendResult,
  ReminderStatus,
  WeeklyReport,
  Word,
  WrongWord,
} from "../types/api";
import { request } from "./http";
import { rememberPracticeChild } from '../utils/practice-storage';

export function wechatLogin(code: string) {
  return request<{ token: string; user: PublicUser }>("/auth/wechat", {
    method: "POST",
    data: { code },
    auth: false,
  });
}

export function browserLogin(deviceKey?: string) {
  return request<{ token: string; user: PublicUser; deviceKey: string }>("/auth/browser", {
    method: "POST", data: deviceKey ? { deviceKey } : {}, auth: false,
  });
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
  return request<{ currentChildId: string | null; items: Child[] }>("/children").then((result) => { rememberPracticeChild(result.currentChildId); return result; });
}

export function createChild(data: {
  nickname: string;
  grade: number;
  textbookId?: string;
  newWordsPerDay?: number;
}) {
  return request<Child>("/children", { method: "POST", data }).then((child) => { rememberPracticeChild(child.id); return child; });
}

export function updateChildTextbook(childId: string, textbookId: string) {
  return request<Child>(`/children/${childId}/textbook`, {
    method: "POST",
    data: { textbookId },
  });
}

export function selectChild(id: string) {
  return request<{ currentChildId: string; child: Child }>(
    `/children/${id}/current`,
    { method: "POST" },
  ).then((result) => { rememberPracticeChild(result.currentChildId); return result; });
}

export function fetchTextbooks() {
  return request<{ items: Textbook[] }>("/textbooks");
}

export function fetchUnitWords(unitId: string) {
  return request<{ words: Word[] }>(`/units/${unitId}/words`);
}

export function fetchToday() {
  return request<TodayTask>("/study/today").then((task) => { rememberPracticeChild(task.child?.id); return task; });
}

export function startPractice(data: { mode: 'normal' | 'review'; unitId?: string; focus?: 'today'; wordIds?: string[] }) {
  return request<PracticePacket>('/study/practice', { method: 'POST', data });
}

export function submitSession(sessionId: string, answers: PracticeAnswer[]) {
  return request<SessionResult>('/study/sessions', { method: 'POST', data: { sessionId, answers } });
}

export function fetchReview() {
  return request<{
    needChild: boolean;
    words: Word[];
    totalWrong: number;
  }>("/study/review");
}

export function fetchWrongWords() {
  return request<{ items: WrongWord[] }>("/wrong-words");
}

export function fetchWeekly() {
  return request<WeeklyReport>("/reports/weekly");
}

export function fetchPlans() {
  return request<{ items: Plan[] }>("/membership/plans", { auth: false });
}

export function fetchMembership() {
  return request<MembershipStatus>("/membership/status");
}

export function createOrder(planId: string) {
  return request<CreatedOrder>("/membership/orders", {
    method: "POST",
    data: { planId },
  });
}

export function mockPay(orderId: string) {
  return request<MembershipStatus>(`/membership/orders/${orderId}/mock-pay`, {
    method: "POST",
  });
}

export function fetchOrders() {
  return request<{ items: MembershipOrder[] }>("/membership/orders");
}

export function syncOrder(orderId: string) {
  return request<{
    order: MembershipOrder;
    membership: MembershipStatus;
  }>(`/membership/orders/${orderId}/sync`, { method: "POST" });
}

export function fetchReminder() {
  return request<ReminderStatus>("/reminders/status");
}

export function setReminderEnabled(enabled: boolean) {
  return request<ReminderStatus>("/reminders/enabled", {
    method: "POST",
    data: { enabled },
  });
}

export function acceptReminder() {
  return request<ReminderStatus>("/reminders/accept", { method: "POST" });
}

export function mockSendReminder() {
  return request<ReminderSendResult>("/reminders/mock-send", { method: "POST" });
}

export function fetchWallet() {
  return request<{
    childId: string;
    balance: number;
    ledger: {
      id: string;
      eventId: string;
      delta: number;
      balanceAfter: number;
      reason: string;
      createdAt: string;
    }[];
  }>("/economy/wallet");
}

export function fetchShop() {
  return request<{ balance: number; items: ShopGoods[] }>("/economy/shop");
}

export function buyShopItem(itemId: string) {
  return request<{
    alreadyOwned: boolean;
    balance: number;
    item: ShopGoods;
  }>(`/economy/shop/${itemId}/buy`, { method: "POST" });
}

export function fetchInventory() {
  return request<{ balance: number; items: ShopGoods[] }>("/economy/inventory");
}

export function equipInventoryItem(itemId: string) {
  return request<{ balance: number; items: ShopGoods[] }>(
    `/economy/inventory/${itemId}/equip`,
    { method: "POST" },
  );
}

export interface MissionTask {
  id: string;
  key: string;
  title: string;
  desc: string;
  target: number;
  reward: number;
  progress: number;
  complete: boolean;
  claimed: boolean;
  claimable: boolean;
}

export interface MissionStatus {
  day: string;
  balance: number;
  checkIn: {
    done: boolean;
    streak: number;
    reward: number;
    rewardPreview: number;
  };
  tasks: MissionTask[];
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

export function claimDailyTask(taskId: string) {
  return request<{
    already: boolean;
    reward: number;
    balance: number;
    status: MissionStatus;
  }>(`/economy/tasks/${taskId}/claim`, { method: "POST" });
}
