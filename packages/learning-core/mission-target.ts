import type { MissionTask, Textbook, TodayTask } from '../contracts/api';

export type TaskStudy = {
  mode: 'normal' | 'review';
  focus: 'today' | 'learned';
  unitId?: string; group?:string;
};

export function reviewMission(task: Pick<MissionTask, 'key' | 'metric'>) {
  // Clients may reach an earlier server while a local installation upgrades.
  return task.metric ? task.metric === 'review_correct' : task.key === 'review_correct_3';
}

export function taskAction(task: MissionTask) {
  if (task.complete || task.claimed) return reviewMission(task) ? '再复习' : '再练习';
  return reviewMission(task) ? '去复习' : '去练习';
}

// Only the server owns progress and reward decisions. Pick the normal study
// routes so they resume existing drafts and respect the daily plan.
export function taskStudy(plan: TodayTask, reviewOnly: boolean, books?: Textbook[]): TaskStudy | undefined {
  if (!plan.child) return;
  if (plan.reviewDue && plan.reviewDue > 0) return { mode:'review', focus:'today' };
  const hasNew = (plan.newBatchSize ?? plan.words.filter(w => w.queueKind !== 'review').length) > 0;
  if (!reviewOnly && hasNew) return { mode:'normal', focus:'today' };
  if (!books) return;
  const ordered = books.slice().sort((a,b) =>
    Number(b.id === plan.child?.textbookId) - Number(a.id === plan.child?.textbookId));
  for (const book of ordered) {
    const learned = book.units.filter(unit => !unit.locked && (unit.learnedCount ?? 0) > 0);
    if(!learned.length)continue;
    const preferred=learned.find(item=>item.id===plan.unit?.id)??learned[learned.length-1];
    const day=plan.day?Math.floor(Date.parse(plan.day+'T00:00:00Z')/86400000):0;
    const batches=[preferred,...learned.filter(u=>u!==preferred)].flatMap(unit=>
      Array.from({length:Math.ceil((unit.learnedCount??0)/20)},(_,i)=>({unit,i})));
    const index=Number.isFinite(day)?((day%batches.length)+batches.length)%batches.length:0;
    const {unit,i}=batches[index];
    return {mode:'review',focus:'learned',unitId:unit.id,...(i?{group:String(i)}:{})};
  }
  return undefined;
}
