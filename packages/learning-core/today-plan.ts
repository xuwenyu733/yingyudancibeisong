import type { TodayTask } from '../contracts/api';
import type { PracticeReturn } from './practice-storage';
import type { PracticeRecap } from './practice-recap';
import { fetchToday } from './family-child-selection';
import { capturePracticeProfile, practiceProfileIsCurrent, readPractice } from './practice-storage';
import { practiceProgress } from './learning-drills';
import { resumeLabel } from './practice-home';
import { ref } from '@client/utils/reactivity';
import { studyDay } from './study-day';

export function studyAction(task: TodayTask | null | undefined, draft?: {waitingForSync?:boolean} | null) {
  if (task?.reviewDue && task.reviewDue > 0) return '先复习 ' + Math.min(3, task.reviewDue) + ' 个词';
  if (draft?.waitingForSync) return '查看提交状态';
  if (draft) return '继续上次练习';
  if (!task) return '加载中…';
  if (!task.words.length) return task.studiedToday ? '回顾学过的词' : '按单元选词';
  return '开始学 ' + (task.newBatchSize ?? task.words.length) + ' 个词';
}

export function pacedGoal(task?: TodayTask | null) {
  return !!task?.child?.paceWithReviews && task.suggestedNew != null && task.suggestedNew < task.dailyLimit;
}

export function homeWorkload(task:TodayTask|null|undefined, current?:PracticeReturn) {
  const goal=task?.suggestedNew ?? task?.newLimit ?? task?.dailyLimit ?? 0;
  const limit=task?.newLimit ?? task?.dailyLimit ?? goal;
  const completed=task?.introducedToday ?? (task?.newRemaining==null ?
    task?.studiedToday ?? 0 : Math.max(0,limit-task.newRemaining));
  const text=goal>0 && completed<=goal
    ? (pacedGoal(task)?'建议新词 ':'今日新词 ')+completed+' / '+goal
    : completed>0?'今天已学 '+completed+' 个新词':task?.reviewDue?'今天先复习，新词可以按单元选。':'今天按自己的节奏练习。';
  const done=task?.reviewedToday;
  const limited=current?.query.mode==='review' && !current.waiting &&
    task?.reviewRemaining!=null && task.reviewRemaining<current.total;
  const review=limited ? '本组最多计入 '+task.reviewRemaining+' 题，其余可自由巩固。' : task?.reviewLimit===0 ? '复习可自由巩固，不计分。'
    : done ? '复习已计入 '+done+' 题'+(task?.reviewRemaining===0?'，还可以自由巩固。':'。')
    : task?.reviewDue ? '新词和复习分别记录。' : '';
  const value=Math.min(goal,completed);
  return { text, review, goal, value, progress:goal ? Math.round(value*100/goal)+'%' : '0%' };
}

export function batchHint(task: TodayTask | null) {
  if (!task || task.newBatchSize == null) return '';
  const count = task.suggestedNew != null && task.introducedToday != null
    ? Math.max(0, task.suggestedNew - task.introducedToday) : task.newRemaining ?? 0;
  const due = task.reviewDue || 0;
  const hints: string[] = [];
  const next = task.unit?.title && compactHeading(task.unit.title).number;
  if (!count && !due && next) {
    hints.push('下次接着学' + next + '。');
    if (pacedGoal(task)) hints.push('想多学几个，可以按单元选词。');
  } else if (pacedGoal(task) && task.unit && task.suggestedNew!==0) {
    hints.push(count ? '今天先学 ' + task.suggestedNew + ' 个新词，给复习留点时间。'
      : due ? '今天的新词学好啦，接着复习。' : '可以休息啦！');
  } else if (!due && count > task.newBatchSize && task.newBatchSize > 0) {
    hints.push('先学这一组，休息一下再继续。');
  }
  if (task.reviewBacklog && task.reviewLimit!==0) hints.push('另有 ' + task.reviewBacklog + ' 个词留到以后复习。');
  return hints.join('');
}

export function compactHeading(title: string) {
  const parts = /^(第\s*[0-9一二三四五六七八九十百]+\s*单元|预备单元\s*\d+|Unit\s*\d+)\s*[·•｜|]\s*(.+)$/i.exec(title.trim());
  return parts ? { tag: '今日任务 · ' + parts[1], number: parts[1], title: parts[2] } : { tag: '今日任务', number: '', title };
}

export function dailyHeading(task: TodayTask | null, available: boolean, current?:PracticeReturn) {
  if(current?.query.mode==='review' && current.total!==task?.reviewDue)return '上次的 '+current.total+' 题复习';
  if(task?.reviewDue && task.reviewBacklog)return '今天先复习 '+task.reviewDue+' 个词';
  if (task?.reviewDue) return '待复习 ' + task.reviewDue + ' 个词';
  if (!task || available) return '';
  if (pacedGoal(task) && task.suggestedNew===0) return '今天先复习学过的词';
  if (pacedGoal(task) && (task.introducedToday ?? 0) >= task.suggestedNew!) return '今天的新词学好啦！';
  if (task.newRemaining === 0 && task.dailyLimit > 0) return '今天的新词目标完成啦！';
  if (task.textbook && (task.newRemaining ?? 0) > 0) return '这本词书暂时没有新词了';
  return '今天没有新任务';
}

export function reviewBadge(due: number, mistakes: number | undefined) {
  if (due) return due + ' 个词已到期';
  if (mistakes === undefined) return '按单元回顾';
  return mistakes ? '错词本 ' + mistakes + ' 词' : '暂无错词';
}

// A receipt describes a past lesson. Only offer another live exercise after
// confirming the current profile and plan. The result is usable offline.
export function useResultAction() {
  type Destination = 'unitReview' | 'dailyReview' | 'dailyNew';
  type Action = { label: string; destination: Destination };
  const action = ref<Action>({ label: '回顾学过的词', destination: 'unitReview' });
  let owner = capturePracticeProfile();
  let revision = 0;
  let lastDay = '';
  let currentReceipt = '';
  let confirmed: Action | undefined;
  let offeredSession: string | undefined;
  function targetDraft(target: Destination) {
    if (target === 'unitReview') return null;
    const entry = readPractice(target === 'dailyReview' ? 'review||today|' : 'normal||today|');
    return entry && entry.childId === owner.childId && entry.sessionId !== currentReceipt ? entry : null;
  }
  function present(plan: Action) {
    const draft = targetDraft(plan.destination);
    offeredSession = draft?.sessionId;
    const typed = typeof draft?.typed === 'string' && draft.typed.trim();
    action.value = draft && (draft.waitingForSync || draft.answers.length || draft.picked || typed)
      ? { ...plan, label: resumeLabel({ ...practiceProgress(draft), waiting: !!draft.waitingForSync }) }
      : plan;
  }
  function refresh(recap: PracticeRecap | null, force = false) {
    const id = recap?.sessionId || '';
    const day = studyDay();
    if (!force && currentReceipt === id && lastDay === day && practiceProfileIsCurrent(owner)) {
      // Another tab or the device back button may have changed just the draft.
      if (confirmed) present(confirmed);
      return;
    }
    owner = capturePracticeProfile();
    lastDay = day;
    currentReceipt = id;
    confirmed = undefined;
    offeredSession = undefined;
    const request = ++revision;
    const reviewing = recap?.result.mode === 'review';
    action.value = { label: reviewing ? '选择下一组单词' : '回顾学过的词', destination: 'unitReview' };
    if (!recap || (reviewing && !recap.dailyPractice) || owner.childId !== recap.childId) return;
    void fetchToday().then(task => {
      if (request !== revision || !practiceProfileIsCurrent(owner) || task.child?.id !== recap.childId || !task.words.length) return;
      const due = task.reviewDue || 0;
      confirmed = due
        ? { label: '先复习 ' + Math.min(due, 3) + ' 个词', destination: 'dailyReview' }
        : { label: '再学 ' + (task.newBatchSize ?? task.words.length) + ' 个词', destination: 'dailyNew' };
      present(confirmed);
    }).catch(() => { /* A voluntary review remains available when the plan cannot be confirmed. */ });
  }
  function destination() {
    if (!practiceProfileIsCurrent(owner) || lastDay !== studyDay()) return 'home';
    if (targetDraft(action.value.destination)?.sessionId !== offeredSession) return 'home';
    return action.value.destination;
  }
  return { action, refresh, destination };
}
