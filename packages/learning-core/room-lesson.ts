import { read, write } from '@client/utils/platform-storage';
import { ApiResponseError, request } from '@client/api/http';
import { capturePracticeProfile, practiceProfileIsCurrent, type PracticeProfile, readRoomEvidence, rememberRoomEvidenceRejection, writeRoomEvidence } from './practice-storage';
import { captureLearningSession, learningSessionIsCurrent, type LearningSession } from './learning-session';

export const roomActivities = ['garden', 'garden-junior', 'garden-transfer', 'garden-junior-transfer', 'room-water', 'room-share', 'home-lounge', 'home-bedroom', 'home-closet', 'home-study', 'home-market', 'home-visit', 'home-weather', 'home-party'] as const;
export type RoomActivity = typeof roomActivities[number];
export function roomActivity(value: unknown): RoomActivity | undefined {
  return roomActivities.find(kind => kind === value);
}
export const homeActivityLabels: Partial<Record<RoomActivity, string>> = {
  'home-lounge': '给阅读角开盏灯',
  'home-bedroom': '和伙伴说晚安',
  'home-closet': '出门前穿戴好',
  'home-study': '给新书找个家',
  'home-market': '帮伙伴买水果',
  'home-visit': '给朋友准备惊喜',
  'home-weather': '看天气准备出门',
  'home-party': '筹备生日小聚会',
};
export function activityLabel(activity: RoomActivity) {
  if (homeActivityLabels[activity]) return '去小屋 · ' + homeActivityLabels[activity];
  if (activity === 'room-water') return '去小屋给小苗浇水';
  if (activity === 'room-share') return '去小屋和伙伴分享草莓';
  return activity.endsWith('-transfer') ? '换个场景试一试' : activity === 'garden-junior' ? '去小屋做科学英语任务' : '去小屋做花园英语任务';
}

function completionKey(childId?: string) {
  const profile = capturePracticeProfile();
  return profile.account && profile.childId && (childId === undefined || childId === profile.childId)
    ? ['wq-context-completed-v1', profile.account, profile.childId].join(':') : '';
}

function completedActivities(key: string) {
  const values: unknown = JSON.parse(read(key) || '[]');
  return roomActivities.filter(activity => Array.isArray(values) && values.includes(activity));
}

// A shelf action is one navigation in this view, never a persistent link or a
// transferable child identifier. A tab, account or selection change invalidates it.
let pendingCourse: { profile: PracticeProfile; activity: RoomActivity; queuedAt: number } | undefined;
export function queueCourseActivity(activity: RoomActivity, childId: string) {
  const profile = capturePracticeProfile();
  if (!childId || childId !== profile.childId || !profile.session.token || !roomActivity(activity)) return false;
  pendingCourse = { profile, activity, queuedAt: Date.now() };
  return true;
}
export function takeCourseActivity() {
  const intent = pendingCourse;
  pendingCourse = undefined;
  if (!intent || Date.now() - intent.queuedAt > 30_000 || !practiceProfileIsCurrent(intent.profile)) return;
  return intent.activity;
}

export function roomTaskCompleted(activity: RoomActivity, childId?: string) {
  try {
    const key = completionKey(childId);
    return !!key && completedActivities(key).includes(activity);
  } catch { return false; }
}

function rememberRoomTask(activity: RoomActivity, childId: string) {
  try {
    const key = completionKey(childId);
    if (!key) return;
    const prior = completedActivities(key);
    if (prior.includes(activity)) return;
    const saved = JSON.stringify([...prior, activity]);
    write(key, saved);
  } catch { /* The evidence outbox is the durable source for submission. */ }
}

export interface RoomEvidence {
  childId: string;
  activity: RoomActivity;
  version: 1;
  attemptId: string;
  startedAt: number;
  completedAt: number;
  steps: { stepId: string; firstCorrect: boolean; assisted: boolean }[];
}

export interface RoomEvidenceRejection {
  attemptId?: string;
  status: 0 | 400 | 404 | 409;
  reason: 'invalid-local-entry' | 'invalid-evidence' | 'missing-child' | 'superseded';
}

function validated(value: unknown, childId: string, expected?: RoomActivity): RoomEvidence | undefined {
  if (typeof childId !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(childId) || !value || typeof value !== 'object') return;
  const item = value as RoomEvidence;
  if (item.childId !== childId || !roomActivity(item.activity) || (expected && expected !== item.activity) || item.version !== 1
    || typeof item.attemptId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(item.attemptId)
    || !Number.isSafeInteger(item.startedAt) || !Number.isSafeInteger(item.completedAt) || item.completedAt < item.startedAt
    || !Array.isArray(item.steps) || !item.steps.length || item.steps.length > 12) return;
  const steps = [];
  for (const step of item.steps) {
    if (!step || typeof step.stepId !== 'string' || !/^[\w-]{1,48}$/.test(step.stepId)
      || typeof step.firstCorrect !== 'boolean' || typeof step.assisted !== 'boolean') return;
    steps.push({ stepId: step.stepId, firstCorrect: step.firstCorrect, assisted: step.assisted });
  }
  return { childId, activity: item.activity, attemptId: item.attemptId, version: 1, steps, startedAt: item.startedAt, completedAt: item.completedAt };
}

const drains = new Map<string,{ session: LearningSession; reconnected: boolean }>();

function sameAttempt(left: RoomEvidence, right: RoomEvidence) {
  return left?.attemptId === right?.attemptId && left?.childId === right?.childId;
}

function rejectedEvidence(error: unknown, attemptId: string): RoomEvidenceRejection | undefined {
  if (!(error instanceof ApiResponseError)) return;
  const { status, serverMessage } = error;
  // Match this endpoint's responses. A proxy or an older server can return the same status.
  if (status === 404 && (serverMessage === '找不到这个孩子档案' || serverMessage === '找不到对应的小屋学习档案')) {
    return { attemptId, status, reason: 'missing-child' };
  }
  if (status === 409 && serverMessage === '此小屋任务已经保存了另一份记录') {
    return { attemptId, status, reason: 'superseded' };
  }
  if (status === 400 && (serverMessage === '小屋任务记录不完整或时间无效' ||
      (Array.isArray(serverMessage) && serverMessage.length && serverMessage.every(message =>
        typeof message === 'string' && /^(?:childId|attemptId|activity|version|startedAt|completedAt|steps)(?:\.[A-Za-z0-9]+)*\s/.test(message))))) {
    return { attemptId, status, reason: 'invalid-evidence' };
  }
  return undefined;
}

export function recordRoomEvidence(value: unknown, childId: string, expected?: RoomActivity) {
  const item = validated(value, childId, expected);
  if (!item) return false;
  const queue = readRoomEvidence();
  const prior = queue.events.find(event => sameAttempt(event, item));
  // A conflicting replay must not inherit another task's success receipt.
  if (prior && JSON.stringify(validated(prior, childId)) !== JSON.stringify(item)) return false;
  if (!prior && (!queue.key || queue.events.length >= 30 || !writeRoomEvidence(queue.key, [...queue.events, item]))) return false;
  rememberRoomTask(item.activity, item.childId);
  void syncRoomEvidence();
  return true;
}

type ReportListener = (item: RoomEvidence, accepted: boolean) => void;
const reportListeners = new Set<ReportListener>();

/** Only an explicit receipt for this attempt may change the visible report status. */
export function recordRoomReport(value: unknown, childId: string, show: (message: string) => void) {
  const profile = capturePracticeProfile();
  if (profile.childId !== childId || !recordRoomEvidence(value, childId)) {
    show('任务记录未保存');
    return;
  }
  // recordRoomEvidence has validated the payload and persisted it before the POST.
  const attemptId = (value as RoomEvidence).attemptId;
  const dispose = () => { reportListeners.delete(receive); };
  const receive: ReportListener = (item, accepted) => {
    if (item.childId !== childId || item.attemptId !== attemptId) return;
    dispose();
    if (practiceProfileIsCurrent(profile)) show(accepted ? '已同步到周报' : '周报未更新');
  };
  reportListeners.add(receive);
  show('本机已存，待同步');
  return dispose;
}

export async function syncRoomEvidence(reason?: 'reconnect') {
  const session = captureLearningSession();
  const queue = readRoomEvidence();
  const key = queue.key;
  const previous = drains.get(key);
  if (!key || !queue.events.length) return;
  if (previous && learningSessionIsCurrent(previous.session)) {
    // A response can fail after the device is already back online. Coalesce
    // actual reconnects during this POST without creating another writer.
    if (reason === 'reconnect') previous.reconnected = true;
    return;
  }
  const drain = { session, reconnected: false };
  drains.set(key,drain);
  const retryAfterReconnect = () => drain.reconnected &&
    (typeof navigator === 'undefined' || navigator.onLine !== false);
  try {
    for (;;) {
      const pending = readRoomEvidence();
      if (!learningSessionIsCurrent(session) || pending.key !== key || !pending.events.length) return;
      drain.reconnected = false;
      const event = pending.events[0];
      const item = validated(event, event?.childId || '');
      let rejection: RoomEvidenceRejection | undefined;
      if (!item) {
        rejection = { status: 0, reason: 'invalid-local-entry' };
      } else {
        try {
          const receipt = await request<{ ok?: boolean }>('/study/context-evidence', {
            method: 'POST', data: { ...item }, learningChildId: item.childId,
          });
          if (receipt?.ok !== true) {
            if (retryAfterReconnect()) continue;
            return;
          }
        } catch (error) {
          rejection = rejectedEvidence(error, item.attemptId);
          if (!rejection) {
            const refused = error instanceof ApiResponseError && error.status >= 400 && error.status < 500;
            if (!refused && retryAfterReconnect()) continue;
            return;
          }
        }
      }
      const latest = readRoomEvidence();
      if (!learningSessionIsCurrent(session) || latest.key !== key ||
        !writeRoomEvidence(key, latest.events.filter(item => !sameAttempt(item, event)))) return;
      if (rejection) rememberRoomEvidenceRejection(key, rejection);
      if (item) {
        for (const notify of [...reportListeners]) {
          try { notify(item, !rejection); } catch { /* A closing view cannot interrupt delivery of the next record. */ }
        }
      }
    }
  } finally { if (drains.get(key) === drain) drains.delete(key); }
}
