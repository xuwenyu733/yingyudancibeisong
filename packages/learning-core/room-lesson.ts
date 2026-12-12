import { read, write } from '@client/utils/platform-storage';
import { ApiResponseError, request } from '@client/api/http';
import { capturePracticeProfile, readRoomEvidence, rememberRoomEvidenceRejection, writeRoomEvidence } from './practice-storage';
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

export function roomTaskCompleted(activity: RoomActivity) {
  try {
    const key = completionKey();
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

const drains = new Map<string,LearningSession>();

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
}

export function recordRoomEvidence(value: unknown, childId: string, expected?: RoomActivity) {
  const item = validated(value, childId, expected);
  if (!item) return false;
  const queue = readRoomEvidence();
  if (!queue.events.some(event => sameAttempt(event, item)) &&
      (!queue.key || queue.events.length >= 30 || !writeRoomEvidence(queue.key, [...queue.events, item]))) return false;
  rememberRoomTask(item.activity, item.childId);
  void syncRoomEvidence();
  return true;
}

export async function syncRoomEvidence() {
  const session = captureLearningSession();
  const queue = readRoomEvidence();
  const key = queue.key;
  const previous = drains.get(key);
  if (!key || !queue.events.length || (previous && learningSessionIsCurrent(previous))) return;
  drains.set(key,session);
  try {
    for (;;) {
      const pending = readRoomEvidence();
      if (!learningSessionIsCurrent(session) || pending.key !== key || !pending.events.length) return;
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
          if (receipt?.ok !== true) return;
        } catch (error) {
          rejection = rejectedEvidence(error, item.attemptId);
          if (!rejection) return;
        }
      }
      const latest = readRoomEvidence();
      if (!learningSessionIsCurrent(session) || latest.key !== key ||
        !writeRoomEvidence(key, latest.events.filter(item => !sameAttempt(item, event)))) return;
      if (rejection) rememberRoomEvidenceRejection(key, rejection);
    }
  } finally { if (drains.get(key) === session) drains.delete(key); }
}
