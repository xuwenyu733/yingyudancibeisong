import { computed, ref } from '@client/utils/reactivity';
import { claimDailyTask, fetchMissions, fetchTextbooks, fetchToday, postCheckIn } from '@client/api';
import { errorMessage } from '@client/utils/format';
import type { MissionStatus, MissionTask, TodayTask } from '../contracts/api';
import { capturePracticeProfile, practiceProfileIsCurrent, readPractice, rememberWordSelection, type PracticeDraft } from './practice-storage';
import { reviewMission, taskStudy, type TaskStudy } from './mission-target';
import { studyDay, untilNextStudyDay } from './study-day';

export { taskAction, taskGuidance } from './mission-target';

function resumeDailyReview(ids:string[]){
  const daily=readPractice('review||today|');
  if(!daily || daily.words.length!==ids.length || !daily.words.every(w=>ids.includes(w.id)))return false;
  // A fresh alternate copy must not eclipse an actual answer. If the child
  // already edited both copies, keep both and return to the most recent one.
  const touched=(draft:PracticeDraft)=>Boolean(draft.answers.length || draft.typed?.trim() ||
    draft.tileIds?.length || draft.waitingForSync || draft.picked || draft.readingFallbackNow || draft.assisted);
  const picked=readPractice('review|||'+ids.join(','));
  return !picked || !touched(picked) || (touched(daily) && daily.writtenAt>=picked.writtenAt);
}

export function useHouseTasks(
  full: boolean,
  open: (target: TaskStudy) => Promise<unknown>,
  balance: (amount: number, earned?: number, changed?: boolean) => void,
  resetWallet?: () => void,
) {
  let shown = capturePracticeProfile();
  let generation = 0;
  let statusRevision = 0;
  let planRevision = 0;
  let active = false;
  let day = studyDay();
  let midnight: ReturnType<typeof setTimeout> | undefined;
  const childId = ref(shown.childId);
  const missions = ref<MissionStatus | null>(null);
  const plan = ref<TodayTask | null>(null);
  const missionLoading = ref(false);
  const missionError = ref(false);
  const stale=ref(false)
  const needsProfile=computed(()=>plan.value && !plan.value.child)
  const notice = ref('');
  const offerFirstLesson = ref(false);
  const planUnavailable = ref(false);
  const pending = ref('');
  const busy = computed(() => missionLoading.value || !!pending.value);
  const current = (id: number) => active && id === generation && practiceProfileIsCurrent(shown);

  function dismiss() {
    active = false;
    ++generation;
    clearTimeout(midnight);
    pending.value = '';
    missionLoading.value = false;
  }

  function applyStatus(status: MissionStatus, earned = 0) {
    if (status.childId && status.childId !== childId.value) throw new Error('档案已切换，请重新打开任务。');
    const changed=missions.value!==null && missions.value.balance!==status.balance
    stale.value=false
    missions.value = status;
    missionError.value = false;
    balance(status.balance, earned, changed);
  }

  function refreshPlan(id: number) {
    const revision = ++planRevision;
    void fetchToday().then(data => {
      if (!current(id) || revision !== planRevision) return;
      plan.value = data;
      planUnavailable.value = false;
    }).catch(() => {
      if (!current(id) || revision !== planRevision) return;
      plan.value = null;
      planUnavailable.value = true;
    });
  }

  async function load(background: boolean) {
    const changed = !practiceProfileIsCurrent(shown);
    const nextDay = day !== studyDay();
    if (!changed && !nextDay && busy.value) return;
    const quiet = background && !changed && !nextDay && !!missions.value;
    const id = ++generation;
    const revision = ++statusRevision;
    active = true;
    clearTimeout(midnight);
    midnight = setTimeout(() => { if (active) void load(false); }, untilNextStudyDay() + 80);
    if (changed || nextDay) {
      plan.value = null;
      missions.value = null;
      stale.value=false
      notice.value = '';
      offerFirstLesson.value = false;
      resetWallet?.();
    }
    day = studyDay();
    shown = capturePracticeProfile();
    childId.value = shown.childId;
    pending.value = '';
    missionLoading.value = !quiet;
    missionError.value = false;
    if (!shown.session.token) { missionLoading.value = false; return; }
    // A rewards outage must not prevent opening a previously downloaded lesson.
    if (full) refreshPlan(id);
    try {
      const data = await fetchMissions();
      if (current(id) && revision === statusRevision) applyStatus(data);
    } catch {
      if (current(id) && revision === statusRevision && quiet)stale.value=true
      if (current(id) && revision === statusRevision && !quiet) {
        stale.value=false
        missions.value = null;
        missionError.value = true;
      }
    } finally {
      if (id === generation) {
        missionLoading.value = false;
        if (!practiceProfileIsCurrent(shown)) void load(false);
      }
    }
  }

  const loadMissions = () => load(false);
  function checkWallet(summary:{childId:string;balance:number}){
    if(!active || busy.value || !current(generation) || shown.childId!==summary.childId ||
        missions.value?.balance===summary.balance)return;
    // The ledger read is newer but has no mission progress. Show its confirmed
    // balance, then re-check claims without crediting any reward a second time.
    if(missions.value)missions.value={...missions.value,balance:summary.balance};
    balance(summary.balance,0,false);
    void load(true);
  }
  function refreshVisible() {
    if (active && !document.hidden) void load(true);
  }
  function syncChild() {
    if (active && !practiceProfileIsCurrent(shown)) void load(false);
  }
  function watchBrowser() {
    window.addEventListener('storage', syncChild);
    window.addEventListener('focus', refreshVisible);
    window.addEventListener('online', refreshVisible);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      window.removeEventListener('storage', syncChild);
      window.removeEventListener('focus', refreshVisible);
      window.removeEventListener('online', refreshVisible);
      document.removeEventListener('visibilitychange', refreshVisible);
    };
  }

  async function perform(key: string, work: (id: number) => Promise<void>) {
    if (!active) return;
    if (!practiceProfileIsCurrent(shown) || day !== studyDay()) { void loadMissions(); return; }
    if (busy.value) return;
    const id = generation;
    // An older read (e.g. the tab becoming visible) cannot undo this action.
    ++statusRevision;
    pending.value = key;
    offerFirstLesson.value = false;
    notice.value = '';
    try {
      await work(id);
    } catch (error) {
      if (current(id)) notice.value = errorMessage(error);
    } finally {
      if (id === generation) {
        pending.value = '';
        if (!practiceProfileIsCurrent(shown)) void loadMissions();
      }
    }
  }

  // A missing POST response is ambiguous. Reconcile once, never repeat a payment
  // of points or report success without this child's confirmed record.
  async function recoverReward(id: number, error: unknown, requestedDay?:string,taskId?: string) {
    if (!current(id)) return;
    const status = await fetchMissions().catch(() => null);
    if (!current(id)) return;
    if (!status) throw error;
    applyStatus(status);
    if(requestedDay && requestedDay!==status.day){
      // Today's copy of the task cannot vouch for yesterday's lost reply.
      notice.value='日期已更新。上次的奖励请在商城积分明细里核对。';
      if(full)refreshPlan(id);
      return;
    }
    const confirmed = taskId ? status.tasks.some(t => t.id === taskId && t.claimed) : status.checkIn.done;
    if (!confirmed) throw error;
    notice.value = taskId ? '任务奖励已领取，积分已更新。' : '今天已签到，积分已更新。';
  }

  async function doCheckIn() {
    const before = missions.value;
    if (!before || before.checkIn.done) return;
    await perform('check', async id => {
      let result;
      try { result = await postCheckIn(); }
      catch (error) { return recoverReward(id, error, before.day); }
      if (!current(id)) return;
      const { day, balance, reward, streak, already } = result;
      const rolled=!!day && day!==before.day;
      applyStatus({ ...before, day, balance, tasks:rolled?[]:before.tasks,
        checkIn: { ...before.checkIn, done: true, streak, reward } }, already ? 0 : reward);
      if(rolled) {
        if(full)refreshPlan(id);
        const fresh=await fetchMissions().catch(()=>null);
        if(!current(id))return;
        if(!fresh || fresh.day!==day){
          stale.value=true;
          notice.value='已确认签到，今天的任务还在等更新，请刷新任务。';
          return;
        }
        applyStatus(fresh);
      }
      notice.value = already ? '今天已经签过啦' : '签到成功 +' + reward + ' 分 · 连续 ' + streak + ' 天';
    });
  }

  function claim(task: MissionTask) {
    if (!task.claimable) return;
    return perform('claim:' + task.id, async id => {
      let result;
      const requestedDay=missions.value?.day;
      try { result = await claimDailyTask(task.id,requestedDay); }
      catch (error) { return recoverReward(id, error, requestedDay, task.id); }
      if (!current(id)) return;
      if(!result.status){
        if(missions.value) applyStatus({...missions.value,balance:result.balance,tasks:missions.value.tasks.map(t=>t.id===task.id?{...t,claimed:true,claimable:false}:t)},result.already?0:result.reward);
        notice.value='奖励已入账，列表稍后刷新。不必再次领取。';
        return;
      }
      applyStatus(result.status, result.already ? 0 : result.reward);
      if(result.day&&result.day!==result.status.day){notice.value='已核对 '+result.day+' 的奖励，今天的任务另计。';return}
      notice.value = result.already ? '已经领过啦' : '任务奖励 +' + result.reward + ' 分';
    });
  }

  function jump(task?: MissionTask, learnFirst = false) {
    return perform('start:' + (task?.id || 'review'), async id => {
      ++planRevision;
      const recheck=task && !task.complete && !task.claimed && task.remainingCapacity!=null;
      const [data,status]=await Promise.all([fetchToday(),recheck ? fetchMissions() : null]);
      if (!current(id)) return;
      if(data.child && data.child.id!==shown.childId){
        notice.value='正在使用另一个孩子的档案，请刷新后再练习。';
        return;
      }
      plan.value = data;
      planUnavailable.value = false;
      if (!data.child) { notice.value = '请先为孩子建好学习档案。'; return; }
      const review = !learnFirst && (!task || reviewMission(task));
      // A different device may just have completed this task. Confirm the
      // current plan before opening another review or a no-credit round.
      if(task && status){
        if(status.childId!==data.child.id || (data.day && data.day!==status.day)){
          notice.value='任务或档案已变化，请刷新后再练习。';
          return;
        }
        applyStatus(status);
        const fresh=status.tasks.find(t=>t.id===task.id);
        if(!fresh || fresh.metric!==task.metric || fresh.target!==task.target || fresh.reward!==task.reward){
          notice.value='任务已更新，请重新选一项。';
          return;
        }
        if(fresh.claimed || fresh.complete || fresh.claimable){
          notice.value=fresh.claimed?'这项奖励已经领过啦。':'这项任务已完成，可以领取奖励啦。';
          return;
        }
        if(fresh.remainingCapacity===0){
          if(task.remainingCapacity!==0){
            notice.value='今天可计入的题量已用完。还想练习的话，可以点「自由巩固」。';
            return;
          }
          const books=await fetchTextbooks();
          if(!current(id))return;
          const target=taskStudy({...data,reviewDue:0},true,books.items);
          if(!target){notice.value='还没有能巩固的词，先到今日冒险看看新词吧。';return;}
          await open(target);
          return;
        }
        if(review && fresh.suggestedReviewIds?.length && data.reviewRemaining!==0){
          const ids=fresh.suggestedReviewIds.slice(0,Math.min(data.reviewRemaining??3,3));
          if(resumeDailyReview(ids)){
            await open({mode:'review',focus:'today'});
            return;
          }
          let selection;
          try{selection=rememberWordSelection(ids)}
          catch{notice.value='这些词暂时存不下来，请检查设备空间，保留未同步的练习。';return;}
          await open({mode:'review',selection});
          return;
        }
      }
      // The course shelf explicitly offers a free review of learned words.
      // Its button has no mission to complete, so keep this path open.
      if(task && !task.claimed && !task.complete && data.reviewRemaining===0 && (review || !data.newBatchSize)){
        notice.value=data.reviewLimit===0?'现在只做自由巩固，不计入复习任务。请刷新任务列表。':'今天可计入的复习已完成。还可以从首页自由巩固。';
        return;
      }
      const target = taskStudy(data, review) ??
        taskStudy(data, review, (await fetchTextbooks()).items);
      if (!current(id)) return;
      if (!target) {
        offerFirstLesson.value = review && taskStudy(data, false)?.mode === 'normal';
        notice.value = review ? '还没有学过的词，先学一组新词，再回来复习吧。' : '今天的练习已经完成啦，明天再来吧。';
        return;
      }
      await open(target);
    });
  }

  return { missions, stale,needsProfile, plan, planUnavailable, offerFirstLesson, childId, missionLoading, missionError, notice, pending, busy,
    loadMissions, checkWallet, dismiss, watchBrowser, doCheckIn, claim, jump };
}
