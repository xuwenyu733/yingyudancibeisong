import type { WeeklyReport } from '../contracts/api';
import { computed, ref } from '@client/utils/reactivity';

// No server writes: the adult controls the reveal, and a spoken answer must
// never affect independent spelling scores or a child's learning schedule.
export function useFamilyPractice(source: () => WeeklyReport | null) {
  const cards = computed(() => source()?.familyPractice ?? []);
  const position = ref(-1);
  const key = ref('');
  const revealed = ref(false);
  const identity = computed(() => JSON.stringify([
    source()?.child?.id, source()?.period?.end, cards.value.map(card => card.id),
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
  const rows = computed(() => {
    const data = source()?.firstAttempts;
    if (!data) return [];
    return [
      { label:'自己写对', count:data.independent }, { label:'选择或拼块答对', count:data.choice },
      { label:'借提示答对', count:data.hint }, { label:'改看文字答对', count:data.reading },
      { label:'首答没答对', count:data.missed }, { label:'旧记录答对', count:data.unknown },
    ].filter(row => row.count > 0);
  });
  return { cards, position, current, revealed, nextLabel, next, reset, rows };
}
