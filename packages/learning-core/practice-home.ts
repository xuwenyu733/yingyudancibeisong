import type { PracticeReturn } from './practice-storage';
import type { PracticeRecap } from './practice-recap';

export function resumeLabel(progress: Pick<PracticeReturn, 'position' | 'total' | 'retry' | 'waiting'>) {
  if (progress.waiting) return '查看提交状态';
  if (progress.retry) return '继续加练';
  return '继续练习 · 第 ' + progress.position + ' / ' + progress.total + ' 题';
}

// A receipt and a draft can belong to two different activities. Only the
// exact route opened by the main button can supply its progress or label.
export function practiceHome(
  choices: PracticeReturn[], dailySession: string | undefined, hasDue: boolean,
  offlineList: boolean, recap: PracticeRecap | null,
) {
  const available = choices.filter(entry => entry.sessionId !== recap?.sessionId);
  const current = offlineList ? undefined : available.find(entry => {
    if (!hasDue) return entry.isDaily && entry.sessionId === dailySession;
    const query = entry.query;
    return query.mode === 'review' && query.focus === 'today' &&
      !query.unitId && !query.group && !query.course && !query.retestDraft;
  });
  const latest = available.find(entry => !entry.fresh);
  // Keep pending submissions accessible even if another practice was opened later.
  const cards = offlineList ? available : available.filter(entry =>
    entry !== current && (entry.waiting || entry === latest));
  const more = offlineList ? [] : available.filter(entry => entry !== current && !cards.includes(entry));
  const distinct = !!recap && (!!current || cards.length > 0);
  const score = distinct ? '已完成 · 答对 ' + recap.result.correct + ' / ' + recap.result.total + ' 题' : '上次练习已完成';
  const action = current?.waiting ? '查看提交状态' : current?.fresh ? '从第一题开始'
    : current && (distinct || hasDue || cards.length) ? '继续这组练习' : '';
  return {
    cards, more, current, score, action,
    tag: current?.waiting ? '待提交' : current?.fresh ? '已准备好' : current ? '进行中' : '',
    recapAction: distinct ? '回看成绩' : '回看上次练习',
  };
}
