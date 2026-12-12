import { ref } from 'vue';
import { fetchWeekly } from '../api';
import { gradeLabel } from './format';
import { fetchChildren, fetchReview, fetchTextbooks, fetchToday, fetchWrongWords } from '../api';
import type { Textbook, Word } from '../types/api';
import { capturePracticeProfile, practiceProfileIsCurrent, requirePracticeProfile } from './practice-storage';
import { studyDay, untilNextStudyDay } from './study-day';
import { errorMessage } from './format';

// Keep the visible list, the daily allowance and the launch action on the same child.
export function useReviewQueue(resetSelection: () => void) {
  const words = ref<Word[]>([]);
  const books = ref<Textbook[]>([]);
  const loading = ref(true);
  const errorText = ref('');
  const remaining = ref(0);
  const due = ref(0);
  const mistakes = ref(0);
  let shown = capturePracticeProfile();
  let day = '';
  let version = 0;
  let active = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const weeklyCount = ref<number>();
  const childText = ref('学习档案');

  function stale() {
    return !practiceProfileIsCurrent(shown) || day !== studyDay();
  }

  async function load() {
    if (!active) return;
    const id = ++version;
    if (!practiceProfileIsCurrent(shown)) resetSelection();
    shown = capturePracticeProfile();
    day = studyDay();
    clearTimeout(timer);
    timer = setTimeout(refresh, untilNextStudyDay() + 50);
    loading.value = true;
    errorText.value = '';
    words.value = [];
    books.value = [];
    mistakes.value = due.value = remaining.value = 0;
    weeklyCount.value = undefined;
    childText.value = '学习档案';
    try {
      const children = await fetchChildren();
      if (id !== version) return;
      const profile = capturePracticeProfile();
      if ((children.currentChildId || '') !== profile.childId) throw new Error('档案已更换，请重新加载。');
      shown = profile;
      const child = children.items.find(item => item.id === profile.childId);
      if (child) childText.value = child.nickname + ' · ' + gradeLabel(child.grade);
      // The weekly badge is optional. Its latency or failure must not block review.
      void fetchWeekly().then(report => {
        if (id === version && practiceProfileIsCurrent(profile)) weeklyCount.value = report.studiedCount;
      }).catch(() => { /* Leave the badge hidden when the report is unavailable. */ });
      const [review, wrong, catalog, today] = await Promise.all([
        fetchReview(), fetchWrongWords(), fetchTextbooks(), fetchToday(),
      ]);
      if (id !== version) return;
      requirePracticeProfile(profile);
      // Keep unit practice available even after a perfect first try.
      const queue = new Map<string, Word>();
      for (const word of [...review.words, ...wrong.items, ...(review.optionalWords ?? [])]) {
        if (!queue.has(word.id)) queue.set(word.id, word);
      }
      mistakes.value = wrong.items.length;
      words.value = [...queue.values()];
      books.value = catalog.items;
      remaining.value = Math.max(0, Math.min(40, today.reviewRemaining ?? 40));
      due.value = Math.min(remaining.value, today.reviewDue ?? 0);
    } catch (error) {
      if (id === version) errorText.value = errorMessage(error);
    } finally {
      if (id === version) loading.value = false;
    }
  }

  function refresh() {
    if (active && stale()) void load();
  }
  function canStart() {
    if (stale()) { refresh(); return false; }
    return active && !loading.value && !errorText.value && remaining.value > 0;
  }

  // #ifdef H5
  function onStorage(event: StorageEvent) {
    if (event.key === null || event.key === 'wq-practice-recap-v1:' + shown.account + ':' + shown.childId) void load();
    else refresh();
  }
  // #endif

  function show() {
    active = true;
    // #ifdef H5
    window.addEventListener('focus', refresh);
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', refresh);
    // #endif
    void load();
  }
  function hide() {
    active = false;
    version++;
    clearTimeout(timer);
    // #ifdef H5
    window.removeEventListener('focus', refresh);
    window.removeEventListener('storage', onStorage);
    document.removeEventListener('visibilitychange', refresh);
    // #endif
  }
  return { childText, weeklyCount, words, books, due, mistakes, remaining, loading, errorText, load, show, hide, canStart };
}
