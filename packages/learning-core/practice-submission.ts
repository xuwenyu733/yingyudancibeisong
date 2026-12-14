import { practiceSeconds } from './practice-time';
import { submitSession } from '@client/api';
import { ApiResponseError } from '@client/api/http';
import type { PracticeAnswer, SessionResult } from '../contracts/api';
import { captureLearningSession, learningSessionIsCurrent } from './learning-session';
import { clearSettledDraft, listPendingPractice, markPendingSettlementUnconfirmed, practiceAccountScope, savePendingResult } from './practice-storage';

const inFlight = new Map<string, Promise<SessionResult>>();
const drains = new Map<string, Promise<boolean>>();

export function isSettlementConflict(error: unknown) {
  return error instanceof ApiResponseError && error.status === 409 && error.serverMessage === '这组练习已用另一份答案提交';
}

export function submitPracticeOnce(sessionId: string, answers: PracticeAnswer[], activeSeconds?: number) {
  const session = captureLearningSession();
  const key = JSON.stringify([session.token, session.generation, sessionId]);
  const active = inFlight.get(key);
  if (active) return active;
  const job = submitSession(sessionId, answers, activeSeconds).finally(() => { inFlight.delete(key); });
  inFlight.set(key, job);
  return job;
}

export function syncPendingPractice(): Promise<boolean> {
  const session = captureLearningSession();
  const drainKey = JSON.stringify([session.token, session.generation]);
  const pending = drains.get(drainKey);
  if (pending) return pending;
  const account = practiceAccountScope();
  const drafts = listPendingPractice();
  if (!account || !drafts.length) return Promise.resolve(false);
  const current = () => learningSessionIsCurrent(session) && practiceAccountScope() === account;
  const drain = (async () => {
    let submitted = false;
    for (const { key, draft } of drafts) {
      if (!current()) break;
      if (clearSettledDraft(key, draft)) { submitted = true; continue; }
      if (draft.settlementUnconfirmed) continue;
      try {
        const result = await submitPracticeOnce(draft.sessionId, draft.answers, practiceSeconds(draft));
        if (current()) {
          savePendingResult(key, draft.sessionId, result);
          submitted = true;
        }
      } catch (error) {
        if (!current() || !isSettlementConflict(error)) continue;
        if (clearSettledDraft(key, draft)) submitted = true;
        else markPendingSettlementUnconfirmed(key, draft);
      }
    }
    return submitted;
  })().finally(() => { drains.delete(drainKey); });
  drains.set(drainKey,drain);
  return drain;
}
