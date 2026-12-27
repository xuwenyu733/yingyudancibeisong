import { ref } from '@client/utils/reactivity';
import { fetchWeekly } from '@client/api';
import type { WeeklyReport } from '../contracts/api';

// Snapshots are memory-only and scoped to one visit. A stale image must
// never be offered as the current child's newly generated report.
export function useWeeklySnapshot(report: { value: WeeklyReport|null }, clearPoster: () => void) {
  const checkedAt = ref('');
  const stale = ref(false);
  const checking = ref(false);
  let version = 0;
  let inflight: Promise<boolean> | undefined;
  function clear() {
    version++;
    inflight = undefined;
    checking.value = stale.value = false;
    checkedAt.value = '';
    report.value = null;
    clearPoster();
  }
  function refresh(childId:string, active:()=>boolean, initial=false) {
    if (inflight) return inflight;
    const request = ++version;
    checking.value = true;
    inflight = fetchWeekly().then(fresh=>{
      if (version !== request || !active()) return false;
      if ((fresh.child?.id || '') !== childId) throw new Error('周报与当前孩子不一致，请重新加载。');
      if (!initial && JSON.stringify(fresh) !== JSON.stringify(report.value)) clearPoster();
      report.value = fresh;
      stale.value = false;
      const date = new Date(), pad = (n:number) => String(n).padStart(2,'0');
      checkedAt.value = (date.getMonth()+1)+'月'+date.getDate()+'日 '+pad(date.getHours())+':'+pad(date.getMinutes());
      return true;
    }).catch(error=>{
      if (version !== request || !active()) return false;
      if (initial) throw error;
      stale.value = true;
      clearPoster();
      return false;
    }).finally(()=>{
      if (version === request) { inflight = undefined; checking.value = false; }
    });
    return inflight;
  }
  return { refresh, clear, checkedAt, stale, checking };
}
