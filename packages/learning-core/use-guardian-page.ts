import { ref } from '@client/utils/reactivity';
import { fetchChildren } from '@client/api';
import { capturePracticeProfile, practiceProfileIsCurrent, type PracticeProfile } from './practice-storage';
import { errorMessage } from '@client/utils/format';

type Family = Awaited<ReturnType<typeof fetchChildren>>;

// Each visit owns its rendered data, including callbacks from the poster canvas and dialogs.
export function useGuardianPage(
  clear: () => void,
  render: (family: Family, profile: PracticeProfile) => Promise<void>,
) {
  const loading = ref(true);
  const loadError = ref('');
  let active = false;
  let version = 0;
  let shown = capturePracticeProfile();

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

  function refresh() {
    if (active && !practiceProfileIsCurrent(shown)) void load();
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
    document.addEventListener('visibilitychange', refresh);
    // #endif
    void load();
  }

  function hide() {
    active = false;
    version++;
    clear();
    // #ifdef H5
    window.removeEventListener('storage', refresh);
    window.removeEventListener('focus', refresh);
    window.removeEventListener('pageshow', refresh);
    document.removeEventListener('visibilitychange', refresh);
    // #endif
  }
  return { show, hide, load, loading, loadError, current, start, refresh };
}
