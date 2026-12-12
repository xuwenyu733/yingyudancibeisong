import type { TodayTask } from '../contracts/api';

export function studyAction(task: TodayTask | null | undefined, draft?: {waitingForSync?:boolean} | null) {
  if (task?.reviewDue && task.reviewDue > 0) return '先复习 ' + Math.min(3, task.reviewDue) + ' 个词';
  if (draft?.waitingForSync) return '查看练习结果';
  if (draft) return '继续上次练习';
  if (!task) return '加载中…';
  if (!task.words.length) return task.remaining === 0 ? '今日学习已完成' : '暂无可练单词';
  return '开始学 ' + task.words.length + ' 个词';
}

export function compactHeading(title: string) {
  const parts = /^(第\s*[0-9一二三四五六七八九十百]+\s*单元)\s*[·•｜|]\s*(.+)$/.exec(title.trim());
  return parts ? { tag: '今日任务 · ' + parts[1], title: parts[2] } : { tag: '今日任务', title };
}
