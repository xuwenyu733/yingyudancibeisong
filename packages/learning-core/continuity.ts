import { request, ApiResponseError } from '@client/api/http';
import { loadCourseCatalog, decorateCoursePacket } from '@client/utils/course-packs';
import { keys, write } from '@client/utils/platform-storage';
import type { SessionResult, PracticePacket } from '../contracts/api';
import {
  practiceProfileIsCurrent, requirePracticeProfile, familyDeviceSession,
  draftKey, readPractice, practiceVersion, clearSettledDraft, readPracticeRecap, rememberPracticeRecap, listPendingPractice,
  type PracticeDraft, type PracticeProfile,
} from './practice-storage';
import { syncPendingPractice } from './practice-submission';
import { practiceRecap, validPracticeReceipt } from './practice-recap';

type Stamp = { sessionId: string; version: number; updatedAt: string; finishedAt: string | null; route: string; editId: string };
type Plan = { textbookId:string|null; newWordsPerDay:number; paceWithReviews:boolean; reviewLimitPerDay?:number };
type Index = { childId: string; open: Stamp[]; recent: Stamp[]; plan?: Plan };
type Detail = Stamp & { childId: string; state: PracticeDraft; packet: PracticePacket; result?: SessionResult };
type Ack = Pick<Stamp, 'sessionId' | 'version' | 'updatedAt'>;
export type SyncStatus = 'ready' | 'saved' | 'changed' | 'settled' | 'offline' | 'local' | 'skipped';
const base = '/study/continuity';
const uploads = new Map<string, Promise<SyncStatus>>();
const active = (profile: PracticeProfile) => familyDeviceSession(profile.session.token) && !!profile.childId && practiceProfileIsCurrent(profile);
const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
// Clearing a previously synchronized first answer is also a portable edit.
const edited = (d: PracticeDraft) => !!(d.sync || d.answers.length || d.typed || d.picked || d.assisted || d.previewOpen || d.readingFallbackNow);
const clean = (d: PracticeDraft) => !!d.sync && d.sync.editId === d.writeId;
export function hasPendingCheckpoint(d: PracticeDraft) {
  return !!d.writeId && !d.waitingForSync && !d.syncedResult && edited(d) && !clean(d);
}
const keyFor = (profile: PracticeProfile, id: string) =>
  JSON.stringify([profile.account, profile.session.generation, profile.childId, profile.selectionGeneration, id]);

// Only user input and navigation are portable. The server owns the paper,
// content, totals, correct answers, credits and completion time.
function input(d: PracticeDraft) {
  const { steps, answers, cursor, picked, typed, tileIds, title, courseId, sourceReceipt,
    correct, corrections, activeMilliseconds, assisted, previewOpen, initialHint,
    readingFallbackNow, listeningRestored } = d;
  return { steps, answers, cursor, picked, typed, tileIds, title, courseId, sourceReceipt,
    correct, corrections, activeMilliseconds, assisted, previewOpen, initialHint,
    readingFallbackNow, listeningRestored };
}

function setStamp(profile: PracticeProfile, route: string, id: string, ack: NonNullable<PracticeDraft['sync']>) {
  if (!active(profile)) return false;
  const d = readPractice(route, true);
  if (!d || d.sessionId !== id || (d.sync?.version ?? 0) > ack.version) return false;
  try {
    // A later answer/keystroke may have been written during the request.
    write(draftKey(route, profile.childId), JSON.stringify({ ...d, sync:ack }));
    return true;
  } catch { return false; }
}

async function fetchDetail(profile: PracticeProfile, id: string) {
  requirePracticeProfile(profile);
  if (!validPracticeReceipt(id)) throw new Error('练习编号有误。');
  const item = await request<Detail>(base + '/' + encodeURIComponent(id));
  requirePracticeProfile(profile);
  if (item.childId !== profile.childId || item.sessionId !== id || !item.packet.words?.length ||
      !Number.isSafeInteger(item.version) || !Array.isArray(item.state.answers)) throw new Error('练习档案不匹配。');
  return item;
}

async function install(profile: PracticeProfile, item: Detail, approved?: string): Promise<SyncStatus> {
  if (!active(profile) || item.childId !== profile.childId) return 'skipped';
  const { sessionId, childId, state, packet, editId, version } = item;
  const siblingTrack=item.route+':session:'+sessionId;
  const existing=readPractice(item.route,true);
  const route=readPractice(siblingTrack,true) || (existing && existing.sessionId!==sessionId && (edited(existing)||existing.waitingForSync))
    ? siblingTrack : item.route;
  const writtenAt = Date.parse(item.updatedAt);
  const draft: PracticeDraft = { ...state, ...packet, title:packet.title || state.title,
    childId, sessionId, writtenAt, writeId:editId, audioStarted:false, sync:{ version, editId } };
  if (item.result && item.finishedAt && item.result.total === packet.words.length &&
      item.result.total === state.answers.length) {
    const recap = practiceRecap(draft, item.result);
    recap.completedAt = Date.parse(item.finishedAt);
    if (!rememberPracticeRecap(recap)) return 'local';
    if (route) clearSettledDraft(draftKey(route,childId),draft);
    return 'settled';
  }
  if (!route || item.finishedAt || !draft.steps?.[draft.cursor]) return 'skipped';
  if (readPracticeRecap(sessionId)) return 'settled';
  if (!draft.assessmentDays && !draft.unitTest && (draft.courseId || draft.words.some(w=>w.unitId?.startsWith('original-')))) {
    const catalog = await loadCourseCatalog().catch(() => []);
    const pack = catalog.find(entry => entry.id === draft.courseId) ||
      catalog.find(entry => entry.words.some(w => packet.words.some(word => word.id === w.id)));
    if (pack) draft.words = decorateCoursePacket(draft, pack).words;
  }
  if (!active(profile) || readPracticeRecap(sessionId)) return 'skipped';
  const local = readPractice(route, true);
  if (local) {
    if (local.sessionId !== sessionId && (edited(local) || local.waitingForSync)) return 'local';
    if (local.sessionId === sessionId && (local.sync?.version ?? 0) >= version) return 'ready';
    if (local.sessionId === sessionId && (local.sync?.sending === editId || local.writeId === editId)) {
      return setStamp(profile, route, sessionId, { version, editId }) ? 'ready' : 'local';
    }
    if (local.sessionId === sessionId && !clean(local) && (edited(local) || local.waitingForSync)) {
      if (!approved || approved !== practiceVersion(local)) return 'changed';
      // Preserve the displaced work separately. If the device is full keep the
      // original intact and do not acknowledge a switch that did not happen.
      try { write('wq-practice-conflict:' + profile.account + ':' + childId + ':' + sessionId + ':' + (local.writeId || String(local.writtenAt)), JSON.stringify(local)); }
      catch { return 'local'; }
    }
  }
  try {
    write(draftKey(route,childId),JSON.stringify(draft));
    return 'saved';
  } catch { return 'local'; }
}

export async function latestPractice(profile: PracticeProfile, id: string, approved?: string): Promise<SyncStatus> {
  if (!active(profile)) return 'skipped';
  try { return await install(profile, await fetchDetail(profile,id), approved); }
  catch(e) { return e instanceof ApiResponseError && e.status>=400 && e.status<500 ? 'local' : 'offline'; }
}

export function syncConflict(e: unknown) {
  return e instanceof ApiResponseError && e.status === 409 && (e.code==='CHECKPOINT_CHANGED'||e.serverMessage === '另一台设备已更新这组练习。');
}

async function send(profile: PracticeProfile, route: string, id: string): Promise<SyncStatus> {
  while (active(profile)) {
    if (offline()) return 'offline';
    const d = readPractice(route,true);
    if (!d || d.sessionId !== id || !d.writeId || !hasPendingCheckpoint(d)) return 'ready';
    if (readPracticeRecap(id)) return 'settled';
    const version = d.sync?.version ?? 0;
    const editId = d.writeId;
    const sending = d.sync?.sending;
    try {
      // Recover a response lost before the next edit, including after reload.
      if (sending && sending !== editId) {
        try {
          const server = await fetchDetail(profile,id);
          if (server.finishedAt || server.version > version) {
            if (server.editId !== sending) return await install(profile,server);
            if (!setStamp(profile, route, id, {version:server.version,editId:sending})) return 'local';
            continue;
          }
        } catch (e) {
          if (!(e instanceof ApiResponseError) || e.status !== 404 || version !== 0) throw e;
        }
      }
      if (!setStamp(profile,route,id,{version,editId:d.sync?.editId ?? '',sending:editId})) return 'local';
      const ack = await request<Ack>(base,{ method:'POST', data:{ sessionId:id,route:route.split(':session:')[0],editId,version,state:input(d) } });
      if (ack.sessionId !== id || ack.version !== version + 1 || !active(profile)) return 'skipped';
      if (!setStamp(profile,route,id,{version:ack.version,editId})) return 'local';
      if (readPractice(route,true)?.writeId === editId) return 'saved';
    } catch (e) {
      if (syncConflict(e)) return latestPractice(profile,id);
      return e instanceof ApiResponseError && e.status>=400 && e.status<500 && e.status!==408 ? 'local' : 'offline';
    }
  }
  return 'skipped';
}

// One writer per signed-in family, child and lesson. A slow response can
// update its revision, never the answer that has since been typed.
export function syncDraft(profile: PracticeProfile, route: string, id: string): Promise<SyncStatus> {
  if (!active(profile)) return Promise.resolve('skipped');
  const key = keyFor(profile,id);
  const job = uploads.get(key);
  if (job) return job;
  const started = send(profile,route,id).finally(() => { uploads.delete(key); });
  uploads.set(key,started);
  return started;
}

export async function beforeSubmit(profile: PracticeProfile, route: string, draft: PracticeDraft) {
  if (!active(profile)) return undefined;
  await uploads.get(keyFor(profile,draft.sessionId));
  requirePracticeProfile(profile);
  const saved = readPractice(route,true);
  if (saved?.sessionId === draft.sessionId) {
    if (saved.sync?.sending && !offline()) {
      // If the last autosave committed but its ACK was lost, do not send the
      // previous revision or treat our own acknowledged edit as a collision.
      try {
        const server = await fetchDetail(profile,draft.sessionId);
        if (server.editId === saved.sync.sending) {
          setStamp(profile,route,draft.sessionId,{version:server.version,editId:server.editId});
          return server.version;
        }
      } catch { requirePracticeProfile(profile); }
    }
    return saved.sync?.version ?? 0;
  }
  return draft.sync?.version ?? 0;
}

export type ContinuityResult = { status:SyncStatus; settled:boolean; plan?:Plan };
export function changedPlan(plan?: Plan, displayed?: Partial<Plan> | null) {
  return !!plan && !!displayed && (plan.textbookId !== displayed.textbookId ||
    plan.newWordsPerDay !== displayed.newWordsPerDay || plan.paceWithReviews !== displayed.paceWithReviews ||
    (plan.reviewLimitPerDay!==undefined && plan.reviewLimitPerDay!==displayed.reviewLimitPerDay));
}
export async function refreshContinuity(profile: PracticeProfile, track?: string): Promise<ContinuityResult> {
  const result: ContinuityResult = {status:'skipped',settled:false};
  if (!active(profile)) return result;
  if (offline()) return {status:'offline',settled:false};
  try {
    const index = await request<Index>(base);
    if (!active(profile) || profile.childId !== index.childId) return result;
    result.plan = index.plan;
    result.status = 'ready';
    const prefix = draftKey('',profile.childId);
    const routes = track ? [track] : keys().filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length));
    const seen = new Set<string>();
    const note = (status:SyncStatus) => {
      if (status === 'settled') result.settled = true;
      if (status === 'changed' || (status === 'local' && result.status !== 'changed') ||
        (status === 'offline' && !['changed','local'].includes(result.status))) result.status = status;
      else if (status === 'saved' && result.status === 'ready') result.status = status;
    };
    // A receipt is authoritative only for this child's exact session.
    const recent = index.recent[0];
    if (!track && recent && !readPracticeRecap(recent.sessionId)) note(await latestPractice(profile,recent.sessionId));
    for (const route of routes) {
      if (!active(profile)) return result;
      const d = readPractice(route);
      if (!d) continue;
      const remote = index.open.find(row => row.sessionId === d.sessionId);
      if (remote || edited(d) || d.waitingForSync) seen.add(d.sessionId);
      if (index.recent.some(row => row.sessionId === d.sessionId) || (!remote && d.sync?.version)) {
        note(await latestPractice(profile,d.sessionId));
      } else if (remote && remote.version > (d.sync?.version ?? 0)) {
        const status = await latestPractice(profile,d.sessionId);
        note(status);
        if (status === 'ready' && !d.waitingForSync) note(await syncDraft(profile,route,d.sessionId));
      } else if (hasPendingCheckpoint(d)) {
        note(await syncDraft(profile,route,d.sessionId));
      }
    }
    for (const row of index.open) {
      if (!active(profile)) return result;
      if ((track && row.route !== track && row.route+':session:'+row.sessionId!==track) || seen.has(row.sessionId) || readPracticeRecap(row.sessionId)) continue;
      seen.add(row.sessionId);
      note(await latestPractice(profile,row.sessionId));
    }
    return result;
  } catch { return {status:'offline',settled:result.settled}; }
}

// Home lives inside a cached tab on mobile. Never poll a hidden tab or allow
// a response from a previous login/child to update the visible plan.
export function createContinuityMonitor(visible: () => boolean, label: (value:string) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let run: ((manual?: boolean) => Promise<void>) | undefined;
  let revision = 0;
  function stop() {
    clearTimeout(timer);
    run = undefined;
    revision++;
    label('');
  }
  function start(profile:PracticeProfile, updated:(settled:boolean,manual:boolean,plan?:Plan)=>void | Promise<void>) {
    stop();
    if (!active(profile)) return false;
    const serial = revision;
    let busy = false, requested = false, quiet=0;
    const current = () => serial === revision && active(profile);
    const hasPending = () => listPendingPractice().some(({draft}) =>
      draft.childId === profile.childId && !draft.settlementUnconfirmed);
    run = async (manual=false) => {
      if (!current() || !visible()) return;
      if (manual) label('正在同步…');
      if (busy) { requested ||= manual; return; }
      clearTimeout(timer);
      busy = true;
      try {
        const result = await refreshContinuity(profile);
        if (!current()) return;
        // A saved draft and a submitted receipt use different endpoints.
        // Recover lost save acknowledgements before retrying the final answers.
        if (visible() && !offline() && result.status !== 'changed' && hasPending()) {
          const submitted = await syncPendingPractice();
          if (!current()) return;
          result.settled ||= submitted;
        }
        quiet=manual || hasPending() || result.settled || result.status!=='ready'?0:Math.min(4,quiet+1);
        if (visible() && result.status !== 'skipped') await updated(result.settled, manual && !offline(), result.plan);
        if (!current()) return;
        label(result.status === 'changed' ? '有新进度，点继续查看' :
          result.status === 'offline' || result.status === 'local' || hasPending() ? '重试同步' : '同步进度');
      } catch {
        if (current()) label('重试同步');
      } finally {
        busy = false;
        if (current() && visible()) {
          const again = requested;
          requested = false;
          timer = setTimeout(() => void run?.(again), again ? 0 : 20000*Math.max(1,quiet));
        }
      }
    };
    label('同步进度');
    void run();
    return true;
  }
  return { start, stop, refresh: (manual=false) => { void run?.(manual); } };
}
