import { read, write, remove } from '@client/utils/platform-storage';


const tokenKey = 'wq_token';
const generationKey = 'wq-learning-session-generation-v1';

export interface LearningSession {
  token: string;
  generation: string;
}

export function captureLearningSession(): LearningSession {
  return { token:read(tokenKey), generation:read(generationKey) };
}

export function learningSessionIsCurrent(session: LearningSession) {
  const current = captureLearningSession();
  return current.token === session.token && current.generation === session.generation;
}

export class LearningSessionChangedError extends Error {
  constructor() {
    super('登录档案已切换，请在当前账号重新操作。');
    this.name = 'LearningSessionChangedError';
  }
}

export function requireLearningSession(session: LearningSession) {
  if (!learningSessionIsCurrent(session)) throw new LearningSessionChangedError();
}

export function setLearningToken(token: string) {
  // A new sign-in is a new UI session, even if the server returns the same bearer.
  const generation = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  if (!token) {
    // Logout and a 401 must still clear the session on a full device.
    remove(tokenKey);
    try { write(generationKey,generation); }
    catch { remove(generationKey); }
    return;
  }
  write(generationKey,generation);
  write(tokenKey,token);
}
