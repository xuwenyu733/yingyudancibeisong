import { practiceSeconds } from './practice-time';
import { submitSession } from '@client/api';
import { ApiResponseError } from '@client/api/http';
import type { PracticeAnswer, SessionResult } from '../contracts/api';
import { captureLearningSession, learningSessionIsCurrent } from './learning-session';
import { clearSettledDraft, listPendingPractice, markPendingSettlementUnconfirmed, practiceAccountScope, savePendingResult } from './practice-storage';

const inFlight = new Map<string, Promise<SessionResult>>();
const drains = new Map<string, Promise<boolean>>();
let connectionRevision = 0;

export function isSettlementConflict(error: unknown) {
  return error instanceof ApiResponseError && error.status === 409 && (error.code==='PRACTICE_SETTLED_DIFFERENT' || error.serverMessage === '这组练习已用另一份答案提交');
}

export function submitPracticeOnce(sessionId: string, answers: PracticeAnswer[], activeSeconds?: number, syncVersion?: number, finishedAt?: number) {
  const session = captureLearningSession();
  const key = JSON.stringify([session.token, session.generation, sessionId]);
  const active = inFlight.get(key);
  if (active) return active;
  // The page and the background queue share this promise. If the connection
  // returns while the old request is pending, both must await the same replay.
  const sentOn = connectionRevision;
  const payload = answers.map(answer => ({ ...answer }));
  const send = () => finishedAt !== undefined ? submitSession(sessionId, payload, activeSeconds, syncVersion, finishedAt)
    : syncVersion === undefined ? submitSession(sessionId, payload, activeSeconds)
    : submitSession(sessionId, payload, activeSeconds, syncVersion);
  const job = send().catch(error => {
    if (sentOn === connectionRevision || !session.token || !learningSessionIsCurrent(session) ||
        (typeof navigator !== 'undefined' && navigator.onLine === false) ||
        (error instanceof ApiResponseError && error.status >= 400 && error.status < 500)) throw error;
    return send();
  }).finally(() => { inFlight.delete(key); });
  inFlight.set(key, job);
  return job;
}

export function syncPendingPractice(reason?: 'reconnect'): Promise<boolean> {
  if (reason === 'reconnect') connectionRevision++;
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
    const groups=new Map<string,typeof drafts>();
    for(const row of drafts) {
      const rows=groups.get(row.draft.childId)??[];
      rows.push(row); groups.set(row.draft.childId,rows);
    }
    const queue=[...groups.values()];
    async function run(){
      while(current() && queue.length){
        const batch=queue.shift();
        if(!batch)break;
        for (const { key, draft } of batch) {
      if (!current()) break;
      if (clearSettledDraft(key, draft)) { submitted = true; continue; }
      if (draft.settlementUnconfirmed) continue;
      try {
        const result = await submitPracticeOnce(draft.sessionId, draft.answers, practiceSeconds(draft), draft.sync?.version, draft.finishedAt);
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
      }
    }
    await Promise.all(Array.from({length:Math.min(3,queue.length)},()=>run()));
    return submitted;
  })().finally(() => { drains.delete(drainKey); });
  drains.set(drainKey,drain);
  return drain;
}
