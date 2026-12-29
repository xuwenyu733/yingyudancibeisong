import type { Child, TodayTask } from '../contracts/api';
import { ApiResponseError, request } from '@client/api/http';
import { requireLearningSession } from './learning-session';
import {
  capturePracticeProfile, practiceProfileIsCurrent, rememberPracticeChild,
  requirePracticeProfile, selectedPracticeChild, checkSelectionStorage,
} from './practice-storage';

interface ChildList {
  currentChildId: string | null;
  items: Child[];
}

const familyChildren = () => request<ChildList>('/children', { learningChildId:'' });
const matchingChild = (list: ChildList,id: string | null) => list.items.find(item => item.id === id);

let pendingChildren:{owner:ReturnType<typeof capturePracticeProfile>; response:ReturnType<typeof familyChildren>}|undefined
function readChildrenOnce(profile:ReturnType<typeof capturePracticeProfile>){
 if(pendingChildren && practiceProfileIsCurrent(pendingChildren.owner))return pendingChildren.response
 const response=familyChildren()
 pendingChildren={owner:profile,response}
 const done=()=>{if(pendingChildren?.response===response)pendingChildren=undefined}
 void response.then(done,done)
 return response
}

export async function fetchChildren() {
  const profile = capturePracticeProfile();
  const snapshot=await readChildrenOnce(profile);
  const list={...snapshot,items:snapshot.items.map(item=>({...item}))};
  requireLearningSession(profile.session);
  const local = selectedPracticeChild();
  if (matchingChild(list,local)) return { ...list, currentChildId:local };
  requirePracticeProfile(profile);
  const currentChildId = matchingChild(list,list.currentChildId)?.id ?? null;
  rememberPracticeChild(currentChildId);
  return { ...list,currentChildId };
}

let selectionRequest = 0;

export async function selectChild(id: string) {
  const profile = capturePracticeProfile();
  pendingChildren=undefined;
  const requestId = ++selectionRequest;
  if (profile.childId !== id) checkSelectionStorage();
  const requireLatest = () => {
    requirePracticeProfile(profile);
    if (requestId !== selectionRequest) throw new Error('已经发起新的档案切换。');
  };
  let result;
  try {
    result = await request<{ currentChildId:string; child:Child }>(
      '/children/' + encodeURIComponent(id) + '/current', { method:'POST', learningChildId:'' },
    );
  } catch (error) {
    requireLatest();
    if (error instanceof ApiResponseError && error.status < 500) throw error;
    // A lost response can follow a successful write. Only the exact requested child confirms it.
    const list = await familyChildren().catch(() => undefined);
    requireLatest();
    const child = list?.currentChildId === id ? matchingChild(list,id) : undefined;
    if (!child) throw error;
    result = { currentChildId:id,child };
  }
  requireLatest();
  if (result?.currentChildId !== id || result.child?.id !== id) {
    throw new Error('未能确认所选孩子，请重新选择。');
  }
  rememberPracticeChild(id);
  return result;
}

export async function fetchToday() {
  let profile = capturePracticeProfile();
  let task;
  try {
    task = await request<TodayTask>('/study/today');
  } catch (error) {
    requirePracticeProfile(profile);
    if (!(error instanceof ApiResponseError) || error.status !== 404 || !profile.childId) throw error;
    await fetchChildren();
    requireLearningSession(profile.session);
    const repaired = capturePracticeProfile();
    if (repaired.childId === profile.childId) throw error;
    profile = repaired;
    task = await request<TodayTask>('/study/today');
  }
  requireLearningSession(profile.session);
  const active = selectedPracticeChild();
  // Concurrent initial family-list hydration may already have selected the same child.
  if (!practiceProfileIsCurrent(profile) && (profile.childId || !active || active !== task.child?.id)) {
    requirePracticeProfile(profile);
  }
  if (active && task.child?.id && active !== task.child.id) {
    throw new Error('今日计划与当前孩子不一致，请重新加载。');
  }
  if (!active && task.child?.id) rememberPracticeChild(task.child.id);
  return task;
}
