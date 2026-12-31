import type { Child, WeeklyReport } from '../contracts/api';
import type { useGuardianPage } from './use-guardian-page';
import { computed, ref } from '@client/utils/reactivity';
import { fetchWeekly, updateDailyGoal } from '@client/api';
import { errorMessage } from '@client/utils/format';
import { studyDay, untilNextStudyDay } from './study-day';

export function notifyPlanChange() {
  // #ifdef H5
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem('wq-daily-goal-change', String(Date.now()));
  } catch { /* The server already confirmed this change. */ }
  // #endif
}

export function useDailyGoal(
  scope: ReturnType<typeof useGuardianPage>, current: () => Child | undefined,
  weekly: { value: WeeklyReport | null },
) {
  let revision = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const day = ref(studyDay());
  const goalConflict = ref(false);
  const changedElsewhere = ref('');
  const askingLeave = ref(false);
  let resume: ((approved:boolean)=>void) | undefined;
  function resolveLeave(approved:boolean) {
    const callback = resume;
    askingLeave.value = false;
    resume = undefined;
    callback?.(approved);
  }
  function confirmLeave(): boolean | Promise<boolean> {
    if (!scope.start() || !goalChanged.value) return true;
    if (goalSaving.value || resume) return false;
    askingLeave.value = true;
    return new Promise<boolean>(accept => { resume=accept; });
  }
  async function decideLeave(choice:'save'|'discard'|'stay') {
    if (!resume || goalSaving.value) return;
    if (choice==='save') {
      await saveGoal();
      // A rejected guardian request or a network failure must leave the same
      // confirmation open. The parent can retry, keep editing or discard.
      if(!goalChanged.value && !goalConflict.value) resolveLeave(true);
    } else {
      if (choice==='discard') resetGoal(current());
      resolveLeave(choice==='discard');
    }
  }
  const goal = ref(10);
  const reviewLimit = ref(40);
  const reviewLabels = Array.from({length:41},(_,i)=>i?i+' 题':'0 题 · 只巩固');
  const pacing = ref(false);
  const goalSaving = ref(false);
  const goalMessage = ref('');
  const goalLabels = Array.from({ length: 30 }, (_, i) => (i + 1) + ' 个');
  const load = computed(() => {
    const report = weekly.value;
    if (!report?.child || report.child.id !== current()?.id || report.reviewLoad?.day !== day.value) return;
    return report.reviewLoad;
  });
  const reviewSummary = computed(() => {
    const stats = load.value;
    if (!stats) return '';
    const proposed=current()?.reviewLimitPerDay===undefined?stats.reviewLimit:reviewLimit.value;
    const available = Math.max(0, proposed - stats.reviewed);
    if(!proposed)return '暂停安排计分复习。已完成的 '+stats.reviewed+' 题会保留，还能自主巩固。';
    const pending = stats.due > available
      ? (available ? '今天还能复习 ' + available + ' 个，另有 ' : '今天复习已完成，还有 ') + (stats.due - available) + ' 个顺延。'
      : stats.due ? '今天还有 ' + stats.due + ' 个词待复习。' : '今天没有待复习的词。';
    return '今天已计入 '+stats.reviewed+' 题。'+pending + (stats.scheduledTomorrow ? '明天另有 ' + stats.scheduledTomorrow + ' 个词到期。' : stats.due>available?'':'明天暂时没有新到期的词。');
  });
  const goalChanged = computed(() => goal.value !== (current()?.newWordsPerDay ?? 10) ||
    reviewLimit.value !== (current()?.reviewLimitPerDay ?? 40) ||
    pacing.value !== !!current()?.paceWithReviews);
  const goalPreview = computed(() => {
    const stats = load.value;
    if (!stats) return '';
    if(current()?.reviewLimitPerDay!==undefined && stats.reviewLimit!==reviewLimit.value)
      return reviewLimit.value===current()?.reviewLimitPerDay?'正在核对新建议。':'保存后按新的复习上限计算建议。';
    const proposed = Math.min(goal.value, Math.max(stats.capacity, stats.introduced));
    if (!proposed && stats.due) return '今天的建议是先复习，不主动安排新词。';
    if (stats.introduced >= proposed) return '今天已学 ' + stats.introduced + ' 个新词，不再自动加量。';
    return '今天建议学 ' + proposed + ' 个新词' + (stats.introduced ? '，已学 ' + stats.introduced + ' 个。' : '。');
  });

  function resetGoal(child?: Child) {
    revision++;
    goalConflict.value = false;
    changedElsewhere.value = '';
    goalSaving.value = false;
    goalMessage.value = '';
    goal.value = child?.newWordsPerDay ?? 10;
    reviewLimit.value = child?.reviewLimitPerDay ?? 40;
    pacing.value = !!child?.paceWithReviews;
  }
  function applyRemoteGoal(source:Child,discard=false) {
    const child=current();
    if(!child || child.id!==source.id || goalSaving.value) return;
    const changed = source.newWordsPerDay !== child.newWordsPerDay || source.paceWithReviews !== child.paceWithReviews ||
      (source.reviewLimitPerDay!==undefined && source.reviewLimitPerDay!==child.reviewLimitPerDay);
    if (!discard && !changed) return;
    if (!discard && goalChanged.value) {
      goalConflict.value = true;
      changedElsewhere.value = '另一台设备已设为每天 ' + (source.newWordsPerDay ?? 10) + ' 词，' +
        (source.paceWithReviews ? '已开启' : '未开启') + '复习预留。你当前选择的是 ' + goal.value + ' 词。'+
        (source.reviewLimitPerDay===undefined?'':'另一台设备的复习上限为 '+source.reviewLimitPerDay+' 题，当前选择为 '+reviewLimit.value+' 题。');
      return;
    }
    child.newWordsPerDay=source.newWordsPerDay;
    if(source.reviewLimitPerDay!==undefined)child.reviewLimitPerDay=source.reviewLimitPerDay;
    child.paceWithReviews=source.paceWithReviews;
    resetGoal(child);
  }
  // Only refresh this child's goal and report. Another tab must not erase a
  // parent's unsaved change, family credentials or reminder preferences.
  async function refreshGoal(discard = false, afterSave = false) {
    const owner = scope.start(), child = current();
    if (!owner || !child || child.id !== owner.childId || goalSaving.value) return;
    const request = ++revision;
    try {
      const fresh = await fetchWeekly();
      if (revision !== request || !scope.current(owner) || child.id !== current()?.id) return;
      if (fresh.child?.id !== child.id) throw new Error('请确认当前学习档案。');
      weekly.value = fresh;
      applyRemoteGoal(fresh.child, discard);
    } catch (error) {
      if (request === revision && scope.current(owner)) goalMessage.value =
        (afterSave?'目标已保存，复习统计暂未刷新。':'未能读取最新目标。') + errorMessage(error);
    }
  }
  function checkDay() {
    clearTimeout(timer);
    const today = studyDay();
    if (today !== day.value) {
      day.value = today;
      void refreshGoal();
    }
    timer = setTimeout(checkDay, untilNextStudyDay() + 80);
  }
  // #ifdef H5
  function onStorage(event: StorageEvent) {
    const owner = scope.start();
    if (!owner) return;
    if (event.key === 'wq-daily-goal-change' ||
      event.key === 'wq-practice-recap-v1:' + owner.account + ':' + owner.childId) void refreshGoal();
  }
  // #endif
  function watchGoal() {
    checkDay();
    // #ifdef H5
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', checkDay);
    // #endif
  }
  function unwatchGoal() {
    resolveLeave(false);
    revision++;
    clearTimeout(timer);
    // #ifdef H5
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('focus', checkDay);
    // #endif
  }
  function pickGoal(value: number) {
    if (!goalSaving.value && Number.isInteger(value) && value >= 1 && value <= 30) {
      goal.value = value;
      goalMessage.value = '';
    }
  }
  function pickReviewLimit(value:number){
    if(!goalSaving.value && current()?.reviewLimitPerDay!=null && Number.isInteger(value) && value>=0 && value<=40){
      reviewLimit.value=value;
      goalMessage.value='';
    }
  }
  function togglePacing() {
    if (!goalSaving.value && scope.start()) {
      pacing.value = !pacing.value;
      goalMessage.value = '';
    }
  }
  async function saveGoal() {
    const owner = scope.start();
    const child = current();
    if (!owner || !child || child.id !== owner.childId || goalSaving.value || goalConflict.value || !goalChanged.value) return;
    revision++;
    const enabled = pacing.value !== !!child.paceWithReviews ? pacing.value : undefined;
    const withReview=child.reviewLimitPerDay!==undefined && child.paceWithReviews!==undefined;
    const changedLimit=withReview && child.reviewLimitPerDay!==reviewLimit.value;
    goalSaving.value = true;
    goalMessage.value = '';
    try {
      const previous = child.paceWithReviews === undefined ? undefined : {
        newWordsPerDay: child.newWordsPerDay ?? 10, paceWithReviews: child.paceWithReviews,
      };
      const saved = await updateDailyGoal(child.id, goal.value, enabled, previous,
        withReview ? {reviewLimitPerDay:reviewLimit.value,expectedReviewLimitPerDay:child.reviewLimitPerDay!} : undefined);
      if (!scope.current(owner) || current()?.id !== child.id) return;
      if (saved.id !== child.id || saved.newWordsPerDay !== goal.value ||
          (withReview && saved.reviewLimitPerDay!==reviewLimit.value) ||
          (enabled !== undefined && saved.paceWithReviews !== enabled)) throw new Error('目标没有保存，请重新加载。');
      child.newWordsPerDay = saved.newWordsPerDay;
      if(saved.reviewLimitPerDay!==undefined)child.reviewLimitPerDay=saved.reviewLimitPerDay;
      child.paceWithReviews = saved.paceWithReviews;
      pacing.value = !!saved.paceWithReviews;
      goalMessage.value = child.nickname + '的每日目标已更新，' + goal.value + ' 个新词'+
        (withReview?'，复习最多计入 '+reviewLimit.value+' 题':'')+'。'+(pacing.value?'首页会为复习留时间。':'');
      notifyPlanChange();
    } catch (error) {
      if (!scope.current(owner)) return;
      if ((error as { status?: number })?.status === 409) goalConflict.value = true;
      else goalMessage.value = '未能确认保存，请重试。' + errorMessage(error);
    } finally {
      if (scope.current(owner)) goalSaving.value = false;
    }
    if(changedLimit && scope.current(owner) && !goalChanged.value && !goalConflict.value)void refreshGoal(false,true);
  }
  return { goal, goalLabels, reviewLimit,reviewLabels,pickReviewLimit,pacing, goalSaving, goalMessage, goalChanged, reviewSummary, goalPreview,
    confirmLeave, askingLeave, decideLeave, applyRemoteGoal, changedElsewhere,
    goalConflict, refreshGoal, resetGoal, watchGoal, unwatchGoal, pickGoal, togglePacing, saveGoal };
}
