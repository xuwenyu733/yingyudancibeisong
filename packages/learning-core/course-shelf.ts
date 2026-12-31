import { computed, ref } from '@client/utils/reactivity';
import { coverForCourse, isCourseMediaReady, loadCourseCatalog, prepareCourse, type CoursePack } from '@client/utils/course-packs';
import { courseMatchesGrade, courseRoomActivity } from './course-samples';
import { activityLabel, queueCourseActivity, roomTaskCompleted } from './room-lesson';
import { courseDraft } from './course-preparation';
import { capturePracticeProfile, practiceProfileIsCurrent, readPreparedLesson, selectedPracticeChild } from './practice-storage';

import type { TodayTask } from '../contracts/api';

export function courseOffer(pack: CoursePack, task?: TodayTask | null) {
  if (!task?.courseWords || task.newRemaining == null || task.reviewRemaining == null) return;
  const byId = new Map(task.courseWords.filter(word => word.unitId === pack.unitId).map(word => [word.id, word]));
  const words = pack.words.flatMap(word => byId.get(word.id) || []);
  const knownIds = [...new Set(words.filter(word=>word.review).map(word=>word.id))];
  const known = knownIds.length;
  const complete = known > 0 && known === pack.words.length && new Set(pack.words.map(word => word.id)).size === known;
  const fresh = Math.min(words.length - known, task.newRemaining);
  const review = Math.min(known, task.reviewRemaining);
  const parts = [fresh && ('学 ' + fresh + ' 个新词'), review && ('复习 ' + review + ' 个词')].filter(Boolean);
  const reason = !words.length ? '这节课暂时不可用，请换一课。'
    : known && !task.reviewRemaining ? (task.reviewLimit===0
      ? '现在可以巩固本课学过的词，不计分。'
      : '今天的计分复习已完成，还可以巩固本课学过的词。')
    : !task.newRemaining && !task.reviewRemaining ? '今天的新词目标已完成，明天再来学新词吧。'
    : !task.newRemaining && known < words.length ? '今天的新词目标已达成，明天再来学这课吧。'
    : '今天的复习已完成，明天再来吧。';
  const action = !fresh && review ? '复习本课' : known ? '继续学词' : '开始本课';
  const activity = complete ? courseRoomActivity(pack.words, undefined, pack.id) : undefined;
  const progress = known ? '学过 ' + known + ' / ' + pack.words.length + ' 词' : '';
  return { fresh, review, known, knownIds, activity, progress, action, blocked: !parts.length, label: parts.length ? '这次可以' + parts.join('，') : reason };
}

export function useCourseShelf(props: { grade?: number; childId?: string; plan?: TodayTask | null }) {
  const all = ref<CoursePack[]>([]);
  const changing = ref<CoursePack['id']>();
  const prepared = ref<string[]>([]);
  const ready = ref<string[]>([]);
  const unfinished = ref<string[]>([]);
  const checking = ref(false);
  const opening = ref(false);
  const message = ref('');
  const messageFor = ref<string>('')
  const blockedByPreparation=(pack:CoursePack)=>!!changing.value && (changing.value===pack.id||!ready.value.includes(pack.id))
  function failed(pack:CoursePack,text:string){if(props.childId!==selectedPracticeChild())return;messageFor.value=pack.id;message.value=text}
  let refreshVersion = 0;
  let preparationVersion = 0;
  const packs = computed(() => all.value.filter(pack =>
    courseMatchesGrade(pack.id, props.grade) || prepared.value.includes(pack.id) || unfinished.value.includes(pack.id)));

  // Short lessons reuse the relevant word's existing illustration. Its sheet
  // is already part of the offline course, so no second download is needed.
  const covers = computed(() => Object.fromEntries(packs.value.map(pack => {
    const picture = pack.sample ? pack.words.find(word => word.image)?.image : undefined;
    const src = coverForCourse(picture ? { ...pack, cover: picture.src } : pack);
    const style = picture ? {
      width: picture.columns * 100 + '%', height: picture.rows * 100 + '%',
      left: -picture.column * 100 + '%', top: -picture.row * 100 + '%',
    } : {};
    return [pack.id, { src, style }] as const;
  })));

  // Prepared lessons already have a server packet and must remain usable
  // through a goal change, offline refresh or a delayed submission.
  const offers = computed(() => {
    const result: Record<string, ReturnType<typeof courseOffer>> = {};
    if (!props.childId || props.plan?.child?.id !== props.childId) return result;
    for (const pack of packs.value) {
      if (!prepared.value.includes(pack.id) && !unfinished.value.includes(pack.id)) {
        result[pack.id] = courseOffer(pack, props.plan);
      }
    }
    return result;
  });
  const challenges = computed(() => {
    const result: Record<string, { done: boolean; label: string }> = {};
    for (const pack of packs.value) {
      const activity = offers.value[pack.id]?.activity;
      if (!activity || !props.childId || props.childId !== selectedPracticeChild()) continue;
      const done = roomTaskCompleted(activity, props.childId);
      result[pack.id] = { done, label: done ? '回看小屋任务' : activityLabel(activity) };
    }
    return result;
  });
  function beginChallenge(pack: CoursePack) {
    const activity = offers.value[pack.id]?.activity;
    if (opening.value || changing.value || !activity || !props.childId) return false;
    messageFor.value=pack.id
    if (!queueCourseActivity(activity, props.childId)) {
      message.value = '档案已切换，请重新打开任务列表。';
      return false;
    }
    opening.value = true;
    message.value = '';
    return true;
  }
  const suggested = computed(() => packs.value.find(pack => offers.value[pack.id]?.fresh));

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
    catch { message.value='主题课暂时没有读到。请检查网络后重新打开任务列表，日常练习不受影响。'; }
  }

  function reset() {
    preparationVersion++;
    changing.value = undefined;
    message.value = '';
    void refresh();
  }

  async function prepare(pack: CoursePack) {
    if (changing.value || opening.value || offers.value[pack.id]?.blocked || props.childId !== selectedPracticeChild()) return;
    const version = ++preparationVersion;
    const profile = capturePracticeProfile();
    changing.value = pack.id;
    messageFor.value=pack.id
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
  return { packs, covers, offers, challenges, beginChallenge, suggested, changing, prepared, ready, unfinished, checking, opening, message, messageFor, blockedByPreparation,failed, load, refresh, reset, prepare };
}
