import type { SkillFocus, WeeklyReport } from '../contracts/api';
import { computed, ref } from '@client/utils/reactivity';

type CheckWindow = NonNullable<WeeklyReport['recallWindows']>[number];

const activities: Record<SkillFocus, string> = {
  listenSkill: '听 · 辨词义', readSkill: '读 · 看单词', buildSkill: '拼 · 选词拼块',
  writeSkill: '写 · 默写听写', useSkill: '用 · 句子填词',
};

export function trainingPlan(report: WeeklyReport | null) {
  const upcoming = report?.upcoming;
  if (!upcoming?.hasLearned || !report?.training?.length) return;
  const rows = report.training.filter(row=>Object.prototype.hasOwnProperty.call(activities,row.focus)).map(row => {
    const title = activities[row.focus];
    const count = row.attempted ? '答对 ' + row.correct + ' / ' + row.attempted : '还未练习';
    const breakdown = [
      row.guidedChoice && '选择或拼块 ' + row.guidedChoice + ' 次',
      row.hinted && '借提示 ' + row.hinted + ' 次',
      row.readInstead && '改看文字 ' + row.readInstead + ' 次',
    ].filter(Boolean);
    // Older servers grouped tile exercises and explicit help together.
    // Do not attribute their combined count to an action by the child.
    const legacy = row.hinted === undefined && row.supported && row.focus !== 'buildSkill'
      ? '含辅助 ' + row.supported + ' 次' : '';
    return { ...row, title, count, helped:breakdown.join(' · ') || legacy };
  });
  const week = upcoming.days.slice(0,7);
  const peak = week.reduce((n,v) => Math.max(n,v.count),1);
  const schedule = week.map((v,i) => ({ ...v, label:i === 0 ? '明天' : week[i-1].day.slice(0,7)!==v.day.slice(0,7)?v.day.slice(5).replace('-','/') : String(Number(v.day.slice(-2))) + '日',
    height: (v.count ? Math.max(4, Math.round(32*v.count/peak)) : 0) + 'px' }));
  const load = upcoming.dailyLimit===0 ? '复习可自由巩固，不计分。' : upcoming.carry ? '今天还可能顺延 ' + upcoming.carry + ' 词。' : '';
  const rhythm = !upcoming.recommended && upcoming.target>0
    ? (upcoming.adaptive ? '今天建议先复习，新词仍可按单元选学。' : '若给复习留时间，今天可先复习。')
    : upcoming.recommended < upcoming.target
    ? (upcoming.adaptive ? '今天按复习量建议学 ' : '若给复习留时间，今天可先学 ') +
      upcoming.recommended + ' 个新词，原目标 ' + upcoming.target + ' 个不变。'
    : '今日新词目标 ' + upcoming.target + ' 个。';
  return {rows,schedule,forecast:load+rhythm, breakdown:report.trainingBreakdown};
}

// Use the server's time window, rendered in the same calendar as the planner.
export function checkDetails(item: CheckWindow) {
  const notes: string[] = [];
  if (item.pending) {
    const end = Date.parse(item.nextClose || '');
    const local = Number.isFinite(end) ? new Date(end + 8 * 3600000).toISOString() : '';
    notes.push('还有 ' + item.pending + ' 个词可在首页小测' +
      (local ? '，最早截止于 ' + local.slice(5,10) + ' ' + local.slice(11,16) + '（北京时间）' : '') + '。');
  }
  if (item.lateSyncPending) notes.push(item.lateSyncPending + ' 个词在截止后收到，设备显示按时完成，时间待核实，不计入按时成绩。');
  if (item.unknownExposure) notes.push(item.unknownExposure + ' 个词缺少上次练习时间，未计入前 24 小时未练的样本。');
  if (item.missed) notes.push(item.missed + ' 个词已过小测时间，仍可正常复习。');
  if (item.recentExposure) notes.push(item.recentExposure + ' 个词在小测前 24 小时内练过。');
  if (item.cleanSample) notes.push('前 24 小时没有练习记录的词，独立答对 ' + item.cleanCorrect + ' / ' + item.cleanSample + ' 词。');
  if (item.days === 30 && item.withoutEarlierTest) notes.push('其中没做过第 7 天小测的词，答对 ' +
    item.withoutEarlierCorrect + ' / ' + item.withoutEarlierTest + '。');
  return notes;
}

// No server writes: the adult controls the reveal, and a spoken answer must
// never affect independent spelling scores or a child's learning schedule.
export function useFamilyPractice(source: () => WeeklyReport | null) {
  const cards = computed(() => source()?.familyPractice ?? []);
  const position = ref(-1);
  const key = ref('');
  const revealed = ref(false);
  const identity = computed(() => JSON.stringify([
    source()?.child?.id, source()?.period?.end, cards.value.map(card => [card.id,card.spelling,card.meaning]),
  ]));
  const current = computed(() => key.value === identity.value && position.value >= 0
    ? cards.value[position.value] ?? null : null);
  const nextLabel = computed(() => !current.value ? '开始亲子闪卡 · ' + cards.value.length + ' 词'
    : !revealed.value ? '翻开看答案' : position.value + 1 < cards.value.length ? '换下一个词' : '结束陪练');
  function reset() {
    key.value = '';
    position.value = -1;
    revealed.value = false;
  }
  function recallAgain() {
    if (current.value) revealed.value=false;
  }
  function previous() {
    if (!current.value || position.value<=0) return;
    position.value--;
    revealed.value=false;
  }
  function next() {
    if (!current.value) {
      if (!cards.value.length) return;
      key.value = identity.value;
      position.value = 0;
      revealed.value = false;
    } else if (!revealed.value) revealed.value = true;
    else if (position.value + 1 === cards.value.length) reset();
    else { position.value++; revealed.value = false; }
  }
  const volume=computed(()=>{
    const report=source(), stats=report?.practiceStats;
    if(!report || !stats || !report.studiedCount)return '';
    const {distinctWords,reviewAttempts,recoveredWords}=stats;
    if(![distinctWords,reviewAttempts,recoveredWords].every(n=>Number.isInteger(n)&&n>=0&&n<=report.studiedCount)
        || !distinctWords || recoveredWords>distinctWords)return '';
    return '共练了 '+distinctWords+' 个不同词条，其中复习 '+reviewAttempts+' 词次。'+
      (recoveredWords?'有 '+recoveredWords+' 个词上次答错后，已在之后的练习中独立写对。':'');
  });
  const rows = computed(() => {
    const data = source()?.firstAttempts;
    if (!data) return [];
    return [
      { label:'自己写对', count:data.independent }, { label:'选择或拼块答对', count:data.choice },
      { label:'借提示答对', count:data.hint }, { label:'改看文字答对', count:data.reading },
      { label:'首答没答对', count:data.missed }, { label:'旧记录答对', count:data.unknown },
    ].filter(row => row.count > 0);
  });
  return { cards, position, current, revealed, nextLabel, next, previous, recallAgain, reset, rows, volume };
}
