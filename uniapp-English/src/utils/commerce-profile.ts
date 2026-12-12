import { onMounted, onUnmounted, ref } from 'vue';
import { capturePracticeProfile, practiceProfileIsCurrent, type PracticeProfile } from './practice-storage';

// The selected child may change before the storage event or before a payment callback.
// Keep the exact display snapshot through the entire operation, including platform payment.
export function useCommerceProfile() {
  let shown: PracticeProfile | undefined;
  const changed = ref(false);
  function check() {
    if (shown && !practiceProfileIsCurrent(shown)) {
      shown = undefined;
      changed.value = true;
    }
  }
  function bind() {
    changed.value = false;
    shown = capturePracticeProfile();
    return shown;
  }
  function current(profile: PracticeProfile | undefined) {
    check();
    return !!profile && shown === profile;
  }
  function action() {
    check();
    return shown;
  }
  // #ifdef H5
  onMounted(() => {
    window.addEventListener('storage', check);
    window.addEventListener('focus', check);
    window.addEventListener('pageshow', check);
    document.addEventListener('visibilitychange', check);
  });
  // #endif
  onUnmounted(() => {
    shown = undefined;
    // #ifdef H5
    window.removeEventListener('storage', check);
    window.removeEventListener('focus', check);
    window.removeEventListener('pageshow', check);
    document.removeEventListener('visibilitychange', check);
    // #endif
  });
  return { changed, bind, current, action, check };
}
