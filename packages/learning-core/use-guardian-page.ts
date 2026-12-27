import { ref } from '@client/utils/reactivity';
import { fetchChildren } from '@client/api';
import { capturePracticeProfile, practiceProfileIsCurrent, type PracticeProfile } from './practice-storage';
import { errorMessage } from '@client/utils/format';

type Family = Awaited<ReturnType<typeof fetchChildren>>;

// Each visit owns its rendered data, including callbacks from the poster canvas and dialogs.
export function useGuardianPage(
  clear: () => void,
  render: (family: Family, profile: PracticeProfile) => Promise<void>,
  revisit?: (profile: PracticeProfile) => void,
) {
  const loading = ref(true);
  const loadError = ref('');
  let active = false;
  let version = 0;
  let shown = capturePracticeProfile();
  let revisitTimer: ReturnType<typeof setTimeout> | undefined;

  function current(profile: PracticeProfile) {
    return active && shown === profile && practiceProfileIsCurrent(profile);
  }

  async function load() {
    if (!active) return;
    const request = ++version;
    shown = capturePracticeProfile();
    clear();
    loading.value = true;
    loadError.value = '';
    try {
      const family = await fetchChildren();
      if (request !== version) return;
      // An initial fetch may have repaired an obsolete child selection.
      shown = capturePracticeProfile();
      if ((family.currentChildId || '') !== shown.childId) throw new Error('孩子档案已切换，请重新加载。');
      await render(family, shown);
    } catch (error) {
      if (request === version) loadError.value = errorMessage(error);
    } finally {
      if (request === version) loading.value = false;
    }
  }

  function refresh(event?: Event) {
    if (!active) return;
    if (!practiceProfileIsCurrent(shown)) { void load(); return; }
    if (!event || !revisit || loading.value || loadError.value) return;
    // #ifdef H5
    if (document.hidden) return;
    if (event.type === 'storage') {
      const key = (event as StorageEvent).key;
      if (key && key !== 'wq-daily-goal-change' && key !== 'wq-reminder-change' &&
          key !== 'wq-practice-recap-v1:' + shown.account + ':' + shown.childId) return;
    }
    const captured = shown;
    clearTimeout(revisitTimer);
    revisitTimer = setTimeout(() => {
      if (current(captured) && !document.hidden && !loading.value) revisit(captured);
    }, 80);
    // #endif
  }

  function start() {
    refresh();
    return active && !loading.value && !loadError.value && current(shown) ? shown : undefined;
  }

  function show() {
    active = true;
    // #ifdef H5
    window.addEventListener('storage', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    // #endif
    void load();
  }

  function hide() {
    clearTimeout(revisitTimer);
    active = false;
    version++;
    clear();
    // #ifdef H5
    window.removeEventListener('storage', refresh);
    window.removeEventListener('focus', refresh);
    window.removeEventListener('pageshow', refresh);
    window.removeEventListener('online', refresh);
    document.removeEventListener('visibilitychange', refresh);
    // #endif
  }
  return { show, hide, load, loading, loadError, current, start, refresh };
}
