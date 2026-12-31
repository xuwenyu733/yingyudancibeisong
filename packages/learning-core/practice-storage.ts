import type { RoomEvidence, RoomEvidenceRejection } from './room-lesson';
import type { CourseId } from '@client/utils/course-packs';
import { practiceFocus, practiceGroup, practiceProgress } from './learning-drills';
import type { PracticeAnswer, PracticeExercise, PracticePacket, PracticeFocus, SessionResult } from '../contracts/api';
import { practiceRecap, validPracticeReceipt, type PracticeCorrection, type PracticeRecap } from './practice-recap';
import { captureLearningSession, requireLearningSession, type LearningSession } from './learning-session';
import { isSampleCourseId } from './course-samples';

import { read, write, remove, keys } from '@client/utils/platform-storage';


export interface PracticeDraft extends PracticePacket {
  courseId?: CourseId;
  steps: { word: number; retry: boolean; exercise?: PracticeExercise; round?: number; streak?: number }[];
  cursor: number;
  answers: PracticeAnswer[];
  picked: string;
  correct: boolean;
  typed: string;
  tileIds?: number[];
  sourceReceipt?: string;
  writtenAt: number;
  writeId?: string;
  // Acknowledgements are metadata. They must never change the tab's edit id.
  sync?: { version: number; editId: string; sending?: string };
  activeMilliseconds?: number;
  assisted?: boolean;
  previewOpen?: boolean;
  initialHint?: boolean;
  audioStarted?: boolean;
  readingFallbackNow?: boolean;
  // Hiding the clue again does not erase the fact that it was shown.
  listeningRestored?: boolean;
  waitingForSync?: boolean;
  settlementUnconfirmed?: boolean;
  finishedAt?: number;
  corrections?: PracticeCorrection[];
  syncedResult?: SessionResult;
}


// Keep an unrecognized old queue intact. New progress can still be saved
// and delivered independently, but neither queue is a source of account IDs.
function readEvidenceRows(key:string):RoomEvidence[]|undefined {
  try {
    const raw=read(key);
    const rows:unknown=raw ? JSON.parse(raw) : [];
    return Array.isArray(rows) ? rows as RoomEvidence[] : undefined;
  } catch { return undefined; }
}

export function readRoomEvidence() {
  const unavailable={key:'',events:[] as RoomEvidence[]};
  try {
    const account=accountId();
    if(!account)return unavailable;
    const primary='wq-context-outbox-v1:'+account;
    const retry='wq-context-retry-v1:'+account;
    const extra=readEvidenceRows(retry);
    if(extra?.length)return {key:retry,events:extra};
    const events=readEvidenceRows(primary);
    if(events)return {key:primary,events};
    return extra ? {key:retry,events:extra} : unavailable;
  } catch { return unavailable; }
}

export function writeRoomEvidence(key: string, entries: RoomEvidence[]) {
  try { if (!key || readRoomEvidence().key !== key) return false; write(key, JSON.stringify(entries)); return true; }
  catch { return false; }
}

// Rejections are diagnostic counts, not a history of the child's actions.
// Keep the finite status categories only, even when loading an older store.
function readRejections(key:string) {
  const prior:unknown=JSON.parse(read(key)||'[]');
  const history:RoomEvidenceRejection[]=[];
  if(Array.isArray(prior))for(const row of prior.slice(-30)){
    const {reason,status}=row??{};
    if((status===400 && reason==='invalid-evidence') ||
       (status===409 && reason==='superseded') ||
       (status===404 && reason==='missing-child') ||
       (status===0 && reason==='invalid-local-entry'))history.push({status,reason});
  }
  return history;
}
export function minimizeRoomDiagnostics(){
  try{
    const account=accountId();
    if(!account)return;
    const key='wq-context-rejections-v1:'+account;
    const old=read(key);
    if(!old)return;
    const minimal=JSON.stringify(readRejections(key));
    if(minimal!==old)write(key,minimal);
  }catch{ /* Never block login or a saved task on optional diagnostics. */ }
}
export function rememberRoomEvidenceRejection(key: string, rejection: RoomEvidenceRejection) {
  try {
    if (!key || readRoomEvidence().key !== key) return;
    const noticeKey='wq-context-rejections-v1:'+accountId();
    const history=readRejections(noticeKey).slice(-29);
    const {status,reason}=rejection;
    write(noticeKey, JSON.stringify([...history,{status,reason}]));
  } catch { /* Diagnostics must not block subsequent pending work. */ }
}

function tokenField(token: string, field: 'sub' | 'sid') {
  const encoded = token.split('.')[0] ?? '';
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let buffer = 0, bits = 0, decoded = '';
  for (const ch of encoded) {
    if (!alphabet.includes(ch)) return '';
    buffer = (buffer << 6) | alphabet.indexOf(ch);
    bits += 6;
    if (bits >= 8) { bits -= 8; decoded += String.fromCharCode((buffer >> bits) & 255); }
  }
  try { const id = JSON.parse(decoded)[field]; return typeof id === 'string' && /^[a-z0-9_-]+$/i.test(id) ? id : ''; } catch { return ''; }
}


function accountId(token = captureLearningSession().token) {
  return tokenField(token,'sub');
}

// A capability hint only. The API checks the family, live device and child again.
export function familyDeviceSession(token = captureLearningSession().token) {
  return /^[a-f\d-]{36}$/i.test(tokenField(token,'sid'));
}

export const practiceAccountScope = accountId;
let childSelectionGeneration = 0;

export interface PracticeProfile {
  session: LearningSession;
  account: string;
  childId: string;
  selectionGeneration: string;
}

export function capturePracticeProfile(): PracticeProfile {
  const session = captureLearningSession();
  const account = accountId(session.token);
  return {
    session, account,
    childId: account ? read('wq-practice-child:' + account) || '' : '',
    selectionGeneration: childSelectionGeneration + ':' + (account ? read('wq-child-selection-generation:' + account) : ''),
  };
}

export function practiceProfileIsCurrent(profile: PracticeProfile) {
  const current = capturePracticeProfile();
  return current.session.token === profile.session.token &&
    current.session.generation === profile.session.generation &&
    current.selectionGeneration === profile.selectionGeneration && current.childId === profile.childId;
}

export function requirePracticeProfile(profile: PracticeProfile) {
  requireLearningSession(profile.session);
  if (!practiceProfileIsCurrent(profile)) throw new Error('孩子档案已切换，请重新操作。');
}
export function listPendingPractice() {
  try {
    const account = accountId();
    const prefix = account && ['wq-practice-v1', account, ''].join(':');
    if (!account) return [];
    // Storage order is arbitrary. Partial lessons, cached packs and stale
    // conflicts must not use up the reconnect batch before we find answers.
    const pending: { key: string; draft: PracticeDraft }[] = [];
    for (const key of keys()) {
      if (!key.startsWith(prefix)) continue;
      try {
        const draft = JSON.parse(read(key)) as PracticeDraft;
        if (!draft?.waitingForSync || draft.syncedResult || !draft.sessionId ||
          typeof draft.childId !== 'string' || !draft.childId || !key.startsWith(prefix + draft.childId + ':') ||
          !Array.isArray(draft.words) || !draft.words.length || !Array.isArray(draft.answers) ||
          draft.words.length !== draft.answers.length) continue;
        if (draft.settlementUnconfirmed && !readChildPracticeRecap(draft.childId, draft.sessionId)) continue;
        pending.push({ key, draft });
        // Sort the full queue below so device storage order never decides credit.
      } catch { /* One damaged entry must not block other lessons. */ }
    }
    return pending.sort((a,b)=>(a.draft.finishedAt||a.draft.writtenAt)-(b.draft.finishedAt||b.draft.writtenAt));
  } catch { return []; }
}

export function savePendingResult(key: string, sessionId: string, result: SessionResult) {
  try {
    const draft = JSON.parse(read(key)) as PracticeDraft;
    if (draft.waitingForSync && draft.sessionId === sessionId) {
      if (clearSettledDraft(key, draft)) return;
      const legacySample = key.split(':sample:').at(-1);
      if (!draft.courseId && isSampleCourseId(legacySample)) draft.courseId = legacySample;
      write(key, JSON.stringify({ ...draft, syncedResult: result }));
      if (rememberPracticeRecap(practiceRecap(draft, result))) {
        forgetPreparedLesson(draft.preparedLesson || draft.courseId, draft);
        if ((JSON.parse(read(key) || 'null') as PracticeDraft | null)?.sessionId === sessionId) remove(key);
      }
    }
  } catch { /* The stored receipt still allows an idempotent replay. */ }
}

function recapKey(childId: string) {
  const account = accountId();
  return account && childId ? ['wq-practice-recap-v1', account, childId].join(':') : '';
}

function recapHistory(key: string): PracticeRecap[] {
  const raw = read(key);
  try {
    const saved: unknown = JSON.parse(raw || '[]');
    return Array.isArray(saved) ? saved : [];
  } catch { return []; }
}

function readChildPracticeRecap(child: string, sessionId?: string) {
  try {
    if (sessionId !== undefined && !validPracticeReceipt(sessionId)) return null;
    const key = recapKey(child);
    return key ? recapHistory(key).find(item => item?.childId === child && validPracticeReceipt(item.sessionId)
      && (sessionId === undefined || item.sessionId === sessionId) && Number.isInteger(item.result?.total) && item.result.total > 0
      && Number.isInteger(item.result?.correct) && item.result.correct >= 0 && item.result.correct <= item.result.total
      && item.first && Array.isArray(item.wrongs) && Array.isArray(item.corrected)) ?? null : null;
  } catch { return null; }
}

// A full device must not force a child's score or balance into a URL.
// This fallback can only be read by receipt in the original page session.
let temporary: { profile: PracticeProfile; recap: PracticeRecap } | undefined;
export function holdResultForPage(recap: PracticeRecap) {
  const profile = capturePracticeProfile();
  if (profile.account && profile.childId === recap.childId) temporary = { profile, recap };
}

export function resultOnlyOnPage(recap: PracticeRecap) {
  return temporary?.recap.sessionId === recap.sessionId && practiceProfileIsCurrent(temporary.profile) &&
    !readChildPracticeRecap(recap.childId, recap.sessionId);
}

export function readPracticeRecap(sessionId?: string) {
  try {
    if (temporary && !practiceProfileIsCurrent(temporary.profile)) temporary = undefined;
    const stored = readChildPracticeRecap(selectedPracticeChild(), sessionId);
    if (stored) return stored;
    return temporary && validPracticeReceipt(sessionId) && sessionId === temporary.recap.sessionId
      ? temporary.recap : null;
  } catch { return null; }
}

// The summary write can fail even though the smaller current draft fits.
// Only the results page looks for a matching confirmed draft after a reload.
// Do not send answers again or count an unconfirmed draft as a result.
export function readResultReceipt(sessionId: string): PracticeRecap | null {
  if (!validPracticeReceipt(sessionId)) return null;
  const known = readPracticeRecap(sessionId);
  if (known) return known;
  const profile = capturePracticeProfile();
  const prefix = draftKey('',profile.childId);
  if (!prefix) return null;
  try {
    for (const key of keys()) {
      if (!key.startsWith(prefix)) continue;
      const draft = readPractice(key.slice(prefix.length),true);
      const result = draft?.syncedResult;
      if (!draft || draft.sessionId !== sessionId || !draft.waitingForSync || !result ||
          result.total !== draft.words.length || draft.answers.length !== result.total ||
          !Number.isInteger(result.correct) || result.correct < 0 || result.correct > result.total) continue;
      if (!practiceProfileIsCurrent(profile)) return null;
      const recap = practiceRecap(draft,result);
      if (rememberPracticeRecap(recap)) clearSettledDraft(key,draft);
      else holdResultForPage(recap);
      return recap;
    }
  } catch { /* Unsupported local storage or invalid legacy record. */ }
  return null;
}

export function clearSettledDraft(key: string, draft: PracticeDraft) {
  const prefix = draftKey('', draft.childId);
  if (!prefix || !key.startsWith(prefix)) return false;
  const recap = readChildPracticeRecap(draft.childId, draft.sessionId);
  if (!recap || recap.result.total !== draft.words.length) return false;
  try {
    const current = JSON.parse(read(key) || 'null') as PracticeDraft | null;
    if (current?.childId === draft.childId && current.sessionId === draft.sessionId) remove(key);
    forgetPreparedLesson(draft.preparedLesson || draft.courseId, draft);
  } catch { /* The original receipt is still available when draft storage is unavailable. */ }
  return true;
}

export function markPendingSettlementUnconfirmed(key: string, draft: PracticeDraft) {
  const prefix = draftKey('', draft.childId);
  if (!prefix || !key.startsWith(prefix)) return;
  try {
    const current = JSON.parse(read(key) || 'null') as PracticeDraft | null;
    if (current?.childId === draft.childId && current.sessionId === draft.sessionId && current.waitingForSync && !current.syncedResult) {
      write(key, JSON.stringify({ ...current, settlementUnconfirmed: true }));
    }
  } catch { /* Keep the saved answers when storage cannot be updated. */ }
}

export function rememberPracticeRecap(recap: PracticeRecap) {
  try {
    const key = recapKey(recap.childId);
    if (!key || !validPracticeReceipt(recap.sessionId)) return false;
    const prior = readChildPracticeRecap(recap.childId, recap.sessionId);
    const coverage = recap.result.coverage;
    // Only the coverage can advance independently. The original grade,
    // timestamp, wallet and answer evidence must remain immutable.
    if (prior && (!coverage || (prior.result.coverage &&
      prior.result.coverage.extra >= coverage.extra && prior.result.coverage.total === coverage.total && prior.result.coverage.tested===coverage.tested && !recap.result.unitTest))) return true;
    const mergeCoverage = (item: PracticeRecap) => {
      const known = item.result?.coverage;
      if (!coverage || (known?.unitId ?? item.result?.unitTest?.unitId) !== coverage.unitId ||
          (known && !recap.result.unitTest && known.total===coverage.total && known.extra > coverage.extra)) return item;
      return { ...item, result: { ...item.result, coverage } };
    };
    // A delayed offline receipt may be older than all eight recent scores.
    // Reserve its slot before sorting so the result we are about to open exists.
    const recent = recapHistory(key).filter(item => item?.childId === recap.childId &&
      validPracticeReceipt(item.sessionId) && item.sessionId !== recap.sessionId);
    const entries = [prior && !recap.result.unitTest ? mergeCoverage(prior) : recap, ...recent.slice(0, 7).map(mergeCoverage)];
    entries.sort((a,b) => b.completedAt - a.completedAt);
    write(key, JSON.stringify(entries));
    return !!readChildPracticeRecap(recap.childId, recap.sessionId);
  } catch { return false; }
}

function selectionStorageError() {
  return new Error('本机无法保存档案选择，请腾出一些存储空间后重试。');
}

// Check space before sending a switch or creation request. Validate again on
// commit because storage can fill while the request is in flight.
export function checkSelectionStorage() {
  const marker = 'wq-check-selection:' + Date.now().toString(36) + Math.random().toString(36).slice(2);
  const value = '0'.repeat(128);
  try {
    write(marker,value);
    if (read(marker) !== value) throw selectionStorageError();
  } catch { throw selectionStorageError(); }
  finally { try { remove(marker); } catch { /* Does not contain profile data. */ } }
}

export function rememberPracticeChild(childId: string | null | undefined) {
  const account = accountId();
  if (!account) return;
  const key = 'wq-practice-child:' + account;
  const revision = 'wq-child-selection-generation:' + account;
  const previous = read(revision);
  const next = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  const id = childId || '';
  try {
    if ((read(key) || '') === id) return;
    write(revision, next);
    if (read(revision) !== next) throw selectionStorageError();
    write(key, id);
    if ((read(key) || '') !== id) throw selectionStorageError();
    childSelectionGeneration++;
  } catch {
    try {
      if (read(revision) === next && (read(key) || '') !== id) {
        if (previous) write(revision, previous);
        else remove(revision);
      }
    } catch { /* Never claim that a failed switch succeeded. */ }
    throw selectionStorageError();
  }
}

export function selectedPracticeChild() {
  const account = accountId();
  return account ? read('wq-practice-child:' + account) || '' : '';
}

export function draftKey(track: string, childId?: string) {
  const account = accountId();
  const child = childId || read('wq-practice-child:' + account);
  return account && child ? ['wq-practice-v1', account, child, track].join(':') : '';
}

export function readPractice(track: string, includeSettled = false): PracticeDraft | null {
  try {
    const key = draftKey(track);
    const raw = key && read(key);
    if (!raw) return null;
    const draft = JSON.parse(raw) as PracticeDraft;
    if (draft.childId !== selectedPracticeChild() || !draft.sessionId || !draft.words?.length || !draft.steps?.length || !Array.isArray(draft.answers)) return null;
    return !includeSettled && clearSettledDraft(key, draft) ? null : draft;
  } catch { return null; }
}

// Keep retests resumable when the score they started from leaves the
// eight-item history. Only opaque identifiers travel through the URL.
// A draft identifier is never a score or a reason to start a new drill.
// A short-lived, device-local selection belongs to a single child.
function selectionPrefix() {
  const owner=capturePracticeProfile();
  return owner.account && owner.childId ? 'wq-recall-pick:'+owner.account+':'+owner.childId+':' : '';
}
export function rememberWordSelection(ids:string[]) {
  const prefix=selectionPrefix();
  const words=[...new Set(ids)];
  if(!prefix || !retestWordIds(words) || words.length>20)throw Error('请在当前档案选择 1–20 个词。');
  const id=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
  for(const key of keys().filter(k=>k.startsWith(prefix))) {
    const at=Number.parseInt(key.slice(prefix.length).split('-')[0],36);
    if(!Number.isFinite(at)||Date.now()-at>3600000)remove(key);
  }
  write(prefix+id,JSON.stringify(words));
  return id;
}
export function readWordSelection(id:unknown):string[]|undefined {
  const prefix=selectionPrefix();
  if(!prefix || typeof id!=='string' || !/^[a-z0-9]+-[a-z0-9]+$/.test(id))return;
  const age=Date.now()-Number.parseInt(id.split('-')[0],36);
  if(!Number.isFinite(age)||age<0||age>3600000)return;
  try {
    const ids=JSON.parse(read(prefix+id)||'null');
    return Array.isArray(ids)&&ids.length<=20&&retestWordIds(ids)?ids:undefined;
  }catch{return;}
}

function retestWordIds(value: unknown[]): value is string[] {
  return value.length > 0 && value.length <= 40 &&
    value.every(id => typeof id === 'string' && id.length > 0 && id.length <= 128 && !/[|,:]/.test(id));
}

export function resolveRetest(receipt: unknown, draftId: unknown, focus: unknown): {
  mode: 'review'; focus?: 'rewrite'; wordIds: string[]; sourceReceipt?: string;
} | null {
  if (focus !== undefined && focus !== 'rewrite') return null;
  const fromDraft = draftId !== undefined;
  if (fromDraft && receipt !== undefined) return null;
  const id = fromDraft ? draftId : receipt;
  if (!validPracticeReceipt(id)) return null;
  const mode = 'review' as const;
  if (!fromDraft) {
    const wordIds = readPracticeRecap(id)?.wrongs.filter(word=>!word.unavailable).map(word => word?.wordId);
    if (wordIds && retestWordIds(wordIds)) return { mode, focus, wordIds, sourceReceipt:id };
  }
  try {
    const scope = draftKey('');
    if (!scope) return null;
    const prefix = scope + 'review||' + (focus || '') + '|';
    for (const key of keys()) {
      if (!key.startsWith(prefix)) continue;
      const wordIds = key.slice(prefix.length).split(',');
      if (!retestWordIds(wordIds)) continue;
      const draft = readPractice(key.slice(scope.length));
      if (draft && (fromDraft ? draft.sessionId : draft.sourceReceipt) === id && draft.steps[draft.cursor]) {
        return { mode, focus, wordIds, sourceReceipt:draft.sourceReceipt };
      }
    }
  } catch { /* No accessible draft in this profile. */ }
  return null;
}

export type PracticeReturn = {
  title: string;
  position: number;
  total: number;
  retry: boolean;
  query: { mode: 'normal' | 'review'; unitId?: string; group?: string; focus?: PracticeFocus; course?: CourseId; retestDraft?: string; alternate?: string };
  isDaily: boolean;
  waiting: boolean;
  sessionId: string;
  fresh: boolean;
};

export function practiceReturnLabel({ waiting, retry, position, total, fresh }: PracticeReturn) {
  if (fresh) return '已备好 ' + total + ' 道题，可以开始练习';
  if (waiting) return '答案已写在这台设备上，等待提交。';
  return (retry ? '继续加练，已答 ' : '上次做到第 ') + position + ' / ' + total + ' 题';
}

export function localPracticeChoices(): PracticeReturn[] {
  try {
    const prefix = draftKey('');
    if (!prefix) return [];
    const entries: { at: number; practice: PracticeReturn }[] = [];
    for (const key of keys()) {
      if (!key.startsWith(prefix)) continue;
      const track = key.slice(prefix.length);
      const [canonical,alternate] = track.split(':session:');
    if(alternate&&!validPracticeReceipt(alternate))continue;
    const [section, course] = canonical.split(':sample:');
      const [signature, group] = section.split(':group:');
      const [mode, unitId, focus, words, extra] = signature.split('|');
      if (extra !== undefined || words === undefined || (mode !== 'review' && mode !== 'normal') ||
        (focus && !practiceFocus(focus)) || (course && !isSampleCourseId(course))) continue;
      const draft = readPractice(track);
      if (!draft || !draft.steps[draft.cursor]) continue;
      const typed = typeof draft.typed === 'string' && draft.typed.trim();
      const fresh = !draft.waitingForSync && !draft.picked && !draft.answers.length && !typed && !draft.assisted && !draft.previewOpen && !draft.readingFallbackNow;
      // A prepared theme already has its own offline entry on the course shelf.
      if (fresh && draft.courseId && readPreparedLesson(draft.courseId)) continue;
      if (words && (mode !== 'review' || unitId || group || course || (focus && focus !== 'rewrite') ||
        !validPracticeReceipt(draft.sessionId) || !retestWordIds(words.split(',')))) continue;
      const at = draft.writtenAt || 0;
      const savedCourse = isSampleCourseId(course) ? course :
        draft.courseId === 'garden-v1' || draft.courseId === 'science-v1' ? draft.courseId : undefined;
      const { position, total, retry } = practiceProgress(draft);
      entries.push({ at, practice: {
        sessionId: draft.sessionId, fresh,
        title:(draft.title || '上次练习')+(alternate?' · 另一份进度':''), position, total, retry,
        query: { mode, ...(alternate?{alternate}:{}), unitId: unitId || undefined, group: practiceGroup(group) ? group : undefined, focus: practiceFocus(focus), course: savedCourse, retestDraft: words ? draft.sessionId : undefined },
        isDaily: track === 'normal||today|', waiting: !!draft.waitingForSync,
      } });
    }
    return entries.sort((a,b) => b.at - a.at).map(item => item.practice);
  } catch { return []; }
}

// A second tab can advance this exact session, or start another one on
// the same route. Old drafts have no writeId, so also compare the timestamp
// and settlement state (updated by the offline queue without a page).
export function practiceVersion(draft: PracticeDraft | null) {
  return draft ? [draft.sessionId, draft.writeId, draft.writtenAt, !!draft.waitingForSync,
    !!draft.syncedResult, !!draft.settlementUnconfirmed].join(':') : '';
}

export function writePractice(track: string, draft: PracticeDraft, expected: string) {
  try {
    const key = draftKey(track, draft.childId);
    if (!key || draft.childId !== selectedPracticeChild()) return 'failed';
    if (clearSettledDraft(key, draft)) return 'settled';
    const current = readPractice(track, true);
    if (current && practiceVersion(current) !== expected) return 'changed';
    if (current?.sessionId === draft.sessionId && current.sync) draft.sync = current.sync;
    const writtenAt = Date.now();
    const writeId = writtenAt.toString(36) + '-' + Math.random().toString(36).slice(2);
    write(key, JSON.stringify({ ...draft, writtenAt, writeId }));
    draft.writtenAt = writtenAt;
    draft.writeId = writeId;
    return 'saved';
  } catch { return 'failed'; }
}


export function readPreparedLesson(courseId: string): PracticePacket | null {
  try {
    const key = draftKey('course:' + courseId);
    const raw = key && read(key);
    if (!raw) return null;
    const packet = JSON.parse(raw) as PracticePacket;
    return packet.childId === selectedPracticeChild() && packet.sessionId && packet.words?.length && !readPracticeRecap(packet.sessionId) ? packet : null;
  } catch { return null; }
}

export function rememberPreparedLesson(courseId: string, packet: PracticePacket) {
  if (packet.childId !== selectedPracticeChild()) return false;
  const key = draftKey('course:' + courseId, packet.childId);
  try { if (key) write(key, JSON.stringify(packet)); return !!key; } catch { return false; }
}

export function forgetPreparedLesson(courseId: string | undefined, packet: PracticePacket) {
  if (!courseId) return;
  try {
    const key = draftKey('course:' + courseId, packet.childId);
    const raw = key && read(key);
    if (raw && (JSON.parse(raw) as PracticePacket).sessionId === packet.sessionId) remove(key);
  } catch { /* a later replay uses the same server receipt */ }
}

export function forgetPractice(track: string, childId: string, sessionId: string) {
  try {
    const key = draftKey(track, childId);
    const raw = key && read(key);
    if (raw && (JSON.parse(raw) as PracticeDraft).sessionId === sessionId) remove(key);
  } catch { /* A later replay uses the same server receipt. */ }
}
