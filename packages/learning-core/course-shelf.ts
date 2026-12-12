import { computed, ref } from '@client/utils/reactivity';
import { isCourseMediaReady, loadCourseCatalog, prepareCourse, type CoursePack } from '@client/utils/course-packs';
import { courseMatchesGrade } from './course-samples';
import { courseDraft } from './course-preparation';
import { capturePracticeProfile, practiceProfileIsCurrent, readPreparedLesson, selectedPracticeChild } from './practice-storage';

export function useCourseShelf(props: { grade?: number; childId?: string }) {
  const all = ref<CoursePack[]>([]);
  const changing = ref<CoursePack['id']>();
  const prepared = ref<string[]>([]);
  const ready = ref<string[]>([]);
  const unfinished = ref<string[]>([]);
  const checking = ref(false);
  const opening = ref(false);
  const message = ref('');
  let refreshVersion = 0;
  let preparationVersion = 0;
  const packs = computed(() => all.value.filter(pack =>
    courseMatchesGrade(pack.id, props.grade) || prepared.value.includes(pack.id) || unfinished.value.includes(pack.id)));

  async function refresh() {
    const version = ++refreshVersion;
    const profile = capturePracticeProfile();
    unfinished.value = all.value.filter(pack => {
      const draft = courseDraft(pack);
      return draft && (draft.picked || draft.answers.length || draft.typed?.trim());
    }).map(pack => pack.id);
    const receipts = all.value.flatMap(pack => {
      const receipt = readPreparedLesson(pack.id);
      return receipt ? [{ pack, receipt }] : [];
    });
    prepared.value = receipts.map(({pack}) => pack.id);
    ready.value = [];
    checking.value = !!receipts.length;
    const checked = await Promise.all(receipts.map(async ({pack,receipt}) =>
      await isCourseMediaReady(pack,receipt) ? pack.id : ''));
    if (version !== refreshVersion) return;
    if (practiceProfileIsCurrent(profile)) ready.value = checked.filter(Boolean);
    checking.value = false;
  }

  async function load() {
    try { all.value = await loadCourseCatalog(); await refresh(); }
    catch { /* Daily study remains available. */ }
  }

  function reset() {
    preparationVersion++;
    changing.value = undefined;
    message.value = '';
    void refresh();
  }

  async function prepare(pack: CoursePack) {
    if (changing.value || opening.value || props.childId !== selectedPracticeChild()) return;
    const version = ++preparationVersion;
    const profile = capturePracticeProfile();
    changing.value = pack.id;
    message.value = '';
    try {
      await prepareCourse(pack);
      if (version === preparationVersion && practiceProfileIsCurrent(profile)) message.value = '这节课已存好，可以断网学习。';
    } catch (error) {
      if (version === preparationVersion && practiceProfileIsCurrent(profile)) {
        message.value = error instanceof Error ? error.message : '暂时无法准备课包';
      }
    } finally {
      if (version === preparationVersion) {
        changing.value = undefined;
        void refresh();
      }
    }
  }
  return { packs, changing, prepared, ready, unfinished, checking, opening, message, load, refresh, reset, prepare };
}
