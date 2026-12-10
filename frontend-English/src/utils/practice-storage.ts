import type { PracticeAnswer, PracticePacket } from '../types/api';

const read = (key: string) => localStorage.getItem(key) ?? '';
const write = (key: string, value: string) => localStorage.setItem(key, value);
const remove = (key: string) => localStorage.removeItem(key);

export interface PracticeDraft extends PracticePacket {
  steps: { word: number; retry: boolean }[];
  cursor: number;
  answers: PracticeAnswer[];
  picked: string;
  correct: boolean;
  typed: string;
  writtenAt: number;
}

function accountId() {
  const encoded = (read('wq_token') || '').split('.')[0] ?? '';
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let buffer = 0, bits = 0, decoded = '';
  for (const ch of encoded) {
    if (!alphabet.includes(ch)) return '';
    buffer = (buffer << 6) | alphabet.indexOf(ch);
    bits += 6;
    if (bits >= 8) { bits -= 8; decoded += String.fromCharCode((buffer >> bits) & 255); }
  }
  try { const id = JSON.parse(decoded).sub; return typeof id === 'string' && /^[a-z0-9_-]+$/i.test(id) ? id : ''; } catch { return ''; }
}

export function rememberPracticeChild(childId: string | null | undefined) {
  const account = accountId();
  if (!account) return;
  try { write('wq-practice-child:' + account, childId || ''); } catch { /* storage disabled */ }
}

function draftKey(track: string, childId?: string) {
  const account = accountId();
  const child = childId || read('wq-practice-child:' + account);
  return account && child ? ['wq-practice-v1', account, child, track].join(':') : '';
}

export function readPractice(track: string): PracticeDraft | null {
  try {
    const key = draftKey(track);
    const raw = key && read(key);
    if (!raw) return null;
    const draft = JSON.parse(raw) as PracticeDraft;
    return draft.sessionId && draft.words?.length && draft.steps?.length && Array.isArray(draft.answers) ? draft : null;
  } catch { return null; }
}

export function writePractice(track: string, draft: PracticeDraft) {
  const key = draftKey(track, draft.childId);
  try { if (key) write(key, JSON.stringify(draft)); return !!key; } catch { return false; }
}

export function forgetPractice(track: string, childId: string) {
  try { const key = draftKey(track, childId); if (key) remove(key); } catch { /* same server receipt remains safe to retry */ }
}
