<template>
  <view ref="studyForm" class="study">
    <view class="bar">
      <button class="exit" :disabled="saving" @click="back">← 返回</button>
      <text v-if="draft" class="muted">第 {{ draft.cursor + 1 }} / {{ draft.steps.length }} 题</text>
      <text class="tag">{{ title }}</text>
    </view>
    <view v-if="draft && storageFailed" class="card unsaved-note" role="alert">
      <text>这组进度暂时没保存。答案还在当前页面，可以重新保存。离开后可能丢失。</text>
      <button class="btn btn-line" @click="persist">重新保存进度</button>
    </view>
    <view v-if="retestUnavailable" class="card" role="status">当前档案没有这组错词记录。<button class="btn btn-line" @click="back">回到复习小站</button></view>
    <view v-else-if="loading" class="card">正在加载本组练习…</view>
    <view v-else-if="!word || !draft" class="card">{{ error || '这一组暂时没有单词' }} <button v-if="error" class="btn btn-line" @click="practice.reload">重试</button></view>
    <view v-else>
      <view class="prompt" role="heading" aria-level="1" tabindex="-1" :aria-label="'第 ' + (draft.cursor + 1) + ' 题。' + (currentStep?.retry ? '再试一次。' : '') + prompt">{{ currentStep?.retry ? '再试一次 · ' : '' }}{{ prompt }}</view>
      <view class="card quiz">
        <view class="quiz-copy">
          <view v-if="(draft.picked && !assessment) || exercise === 'read'" class="spell">{{ word.spelling }}</view>
          <view v-else-if="exercise === 'listen'" class="spell ghost">🔊</view>
          <view v-else-if="exercise !== 'context'" class="meaning">{{ word.meaning }}</view>
          <text v-if="draft.picked && !assessment" class="meaning-line">{{ word.meaning }}</text>
          <text v-if="draft.picked && !assessment" class="example">{{ word.example }}</text>
          <text v-else-if="cloze || spellingHint" class="blank">{{ cloze || '以 ' + spellingHint + ' 开头' }}</text>
          <button v-if="(draft.picked && !assessment) || exercise === 'listen' || exercise === 'read'" class="play" @click="replay">听发音</button>
          <text v-if="!assessment && expression" class="example">{{ expression }}</text>
          <button v-if="canShowHint" class="play" @click="showHint">看首字母提示</button>
          <button v-if="!assessment && draft.picked && word.exampleAudioUrl" class="play" @click="replayExample">听例句</button>
          <button v-if="exercise === 'listen' && !draft.picked" class="play" @click="useReading">音频播不了？看词作答</button>
          <view class="muted audio-notice" role="status" aria-live="polite" aria-atomic="true">{{ audioNotice }}</view>
        </view>
        <image class="quiz-art" src="/static/illustrations/study-card.png" mode="aspectFill" />
      </view>
      <view v-if="typedExercise && !draft.picked" class="write-box">
        <input id="study-spelling" v-model="typed" @input="persist" class="write-input" type="text" aria-label="英文拼写" maxlength="200" placeholder="输入英文单词" @confirm="confirmSpelling" />
        <button class="btn submit" :disabled="!typed.trim()" @click="choose(typed)">提交</button>
        <button class="btn btn-line" @click="choose('—')">我想不起来</button>
      </view>
      <view v-else-if="options.length" class="choices">
        <button v-for="(option, i) in options" :key="option" class="choice" :class="draft.picked && !assessment ? (option === expected ? 'right' : option === draft.picked ? 'wrong' : '') : ''"  :disabled="!!draft.picked || !listeningReady" @click="choose(option)">
          <text class="letter">{{ letters[i] }}</text><view v-if="pictureStyle(option)" class="choice-illustration" :style="pictureStyle(option)" /><text>{{ pictureStyle(option) ? '' : picture(option) ? picture(option) + ' ' : '' }}{{ option }}</text>
        </button>
      </view>
      <view v-if="draft.picked" class="rate-card card" aria-live="polite">
        <text class="rate-title">{{ answerFeedback }}</text>
        <button class="btn" tabindex="0" :disabled="saving" @click="next">{{ saving ? '保存中…' : draft.settlementUnconfirmed ? '查看已提交的结果' : saveFailed ? '重试保存' : draft.cursor + 1 === draft.steps.length ? '完成练习' : '下一题' }}</button>
      </view>
      <view v-if="error" class="card" role="status">{{ error }}</view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onLoad, onShow, onUnload } from '@dcloudio/uni-app';
// #ifdef APP-PLUS
import { onBackPress } from '@dcloudio/uni-app';
// #endif
import { ref } from 'vue';
import { usePlayerStore } from '../../stores/player';
import { courseRoomActivity, isCourseId, type CourseId } from '../../utils/course-packs';
import { readPracticeRecap } from '../../utils/practice-storage';
import { usePractice } from '../../utils/use-practice';
import { discardUnscopedWrongDetails } from '../../utils/sessionReport';
// #ifdef H5
import { nextTick, onMounted } from 'vue';
import { useH5InputLabels } from '../../utils/h5-input-labels';
import { rememberPracticeResultFocus } from '../../utils/practice-result-focus';
const studyForm = ref<unknown>(null);
let keyboardFinishSession = '';
useH5InputLabels(studyForm,['study-spelling']);
// #endif

let mode: 'normal' | 'review' = 'normal';
let homeReview = false;
let unitId = '';
let courseId: CourseId | undefined;
const player = usePlayerStore();
const letters = ['A', 'B', 'C', 'D'];
const retestUnavailable = ref(false);
let completed = false;
let permittedExit = false;
let confirmingExit = false;
const practice = usePractice((result, recap, alreadyCompleted) => {
  completed = true;
  if (alreadyCompleted) void player.refreshWallet().catch(() => undefined);
  else player.applySessionReward({ earnedPoints: result.earnedPoints ?? 0, balance: result.balance ?? player.points, eventId: result.eventId, learned: result.learned, reviewed: result.reviewed, childId: draft.value?.childId });
  const days = result.assessmentDays ?? (result.assessment ? 7 : undefined)
  const activity = recap ? recap.roomActivity : courseRoomActivity(draft.value?.words ?? [], days, courseId);
  const fields = { ...(recap ? {receipt:recap.sessionId} : {}), ...(alreadyCompleted ? {alreadyCompleted:'1'} : {}), unitId, activity: activity || '', days: days ?? '', independent: result.independentCorrect ?? '', outside: result.outsideWindow ?? '', uncredited: result.uncreditedAnswers ?? '', mode: result.mode, assessment: result.assessment ? "1" : "", correct: result.correct, total: result.total, earned: result.earnedPoints ?? 0, balance: result.balance ?? player.points, learned: result.learned ?? 0, reviewed: result.reviewed ?? 0, retryWords: result.retryWords };
  const query = Object.entries(fields).map(([key, value]) => key + '=' + encodeURIComponent(String(value))).join('&');
  // #ifdef H5
  if (keyboardFinishSession && draft.value?.sessionId === keyboardFinishSession && document.activeElement?.matches('.rate-card .btn')) {
    rememberPracticeResultFocus(recap?.sessionId);
  }
  keyboardFinishSession = '';
  // #endif
  uni.redirectTo({ url: '/pages/study/result?' + query });
});
const { draft, word, currentStep, typed, title, exercise, prompt, options, expected, error, audioNotice, loading, saving, saveFailed, storageFailed, spellingHint, cloze, expression, answerFeedback, typedExercise, listeningReady, assessment, canShowHint, pictureStyle, choose, next, replay, replayExample, useReading, showHint, picture, persist } = practice;
const unsaved = () => !completed && !!draft.value && storageFailed.value;
const exitMessage = '这组答案还在当前页面，离开后可能丢失。确定离开？';

function confirmSpelling(event: { detail?: { value?: string } }) {
  // #ifdef H5
  if (typeof event.detail?.value === 'string') typed.value = event.detail.value;
  // #endif
  choose(typed.value);
}

function askToLeave(navigate: () => void) {
  if (saving.value) return;
  if (!unsaved()) { navigate(); return; }
  if (confirmingExit) return;
  confirmingExit = true;
  uni.showModal({
    title: '进度暂时没保存', content: exitMessage, confirmText: '仍要离开', cancelText: '继续答题',
    success(result) { if (result.confirm) { permittedExit = true; navigate(); } },
    complete() { confirmingExit = false; },
  });
}

// #ifdef H5
type BrowserRoute = { path: string; fullPath: string };
type BrowserRouter = { beforeEach: (guard: (to: BrowserRoute, from: BrowserRoute) => boolean) => () => void };
let removeBrowserGuard: (() => void) | undefined;
let removePracticeFocus: (() => void) | undefined;

onMounted(() => {
  const value = studyForm.value as { $el?: unknown } | HTMLElement | null;
  const element = value instanceof HTMLElement ? value : value?.$el;
  if (!(element instanceof HTMLElement)) return;
  const root: HTMLElement = element;
  let latestActivation = 0;

  function moveAfterActivation(action: 'answer' | 'next') {
    const attempt = draft.value;
    if (!attempt) return;
    const cursor = attempt.cursor;
    const expectingAnswer = !attempt.picked;
    const activation = ++latestActivation;
    // Capture the browser event before Uni normalizes it. Wait for its handler
    // to run, then for Vue to mount the feedback button or the next question.
    setTimeout(() => void nextTick(() => {
      const current = draft.value;
      if (activation !== latestActivation || !root.isConnected || document.hidden ||
          !current || current.sessionId !== attempt.sessionId) return;
      const target = action === 'answer' && expectingAnswer && current.picked && current.cursor === cursor
        ? root.querySelector<HTMLElement>('.rate-card .btn:not([disabled])')
        : action === 'next' && current.cursor !== cursor ? root.querySelector<HTMLElement>('.prompt') : null;
      target?.focus();
    }), 0);
  }

  function onClick(event: MouseEvent) {
    if (!(event.target instanceof Element)) return;
    const keyboard = event.detail === 0 && !('pointerType' in event && event.pointerType);
    if (event.target.closest('.rate-card .btn')) {
      const attempt = draft.value;
      if (keyboard && attempt && attempt.cursor + 1 === attempt.steps.length) keyboardFinishSession = attempt.sessionId;
      if (keyboard) moveAfterActivation('next');
    } else if (keyboard && event.target.closest('.choice, .write-box .btn')) moveAfterActivation('answer');
  }
  function onConfirm(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.isComposing && !event.repeat &&
        event.target instanceof HTMLInputElement && event.target.closest('.write-box')) moveAfterActivation('answer');
  }
  const onPointer = () => { latestActivation++; keyboardFinishSession = ''; };
  root.addEventListener('click', onClick, true);
  root.addEventListener('keyup', onConfirm, true);
  root.addEventListener('pointerdown', onPointer, true);
  removePracticeFocus = () => {
    latestActivation++;
    root.removeEventListener('click', onClick, true);
    root.removeEventListener('keyup', onConfirm, true);
    root.removeEventListener('pointerdown', onPointer, true);
  };
});

function beforeUnload(event: BeforeUnloadEvent) {
  if (!unsaved() || permittedExit) return;
  event.preventDefault();
  event.returnValue = '';
}
function watchBrowserExit() {
  const router = (getApp() as unknown as { $router?: BrowserRouter }).$router;
  removeBrowserGuard = router?.beforeEach((to,from) => {
    if (from.path !== '/pages/study/play' || to.fullPath === from.fullPath || completed || permittedExit) return true;
    return !saving.value && (!unsaved() || window.confirm(exitMessage));
  });
  window.addEventListener('beforeunload',beforeUnload);
}
// #endif

// #ifdef APP-PLUS
onBackPress(() => {
  if (permittedExit || completed) return false;
  if (saving.value) return true;
  if (!unsaved()) return false;
  askToLeave(() => uni.navigateBack({
    fail: () => { permittedExit = false; },
  }));
  return true;
});
// #endif

onLoad((query) => {
  // #ifdef H5
  watchBrowserExit();
  window.addEventListener('storage',onStudyStorage);
  // #endif
  discardUnscopedWrongDetails();
  mode = query?.mode === 'review' ? 'review' : 'normal';
  unitId = String(query?.unitId || '');
  const thatReceipt = query?.retestReceipt;
  const wordIds = typeof thatReceipt === 'string' ? readPracticeRecap(thatReceipt)?.wrongs.map(item => item.wordId) : undefined;
  if ((thatReceipt !== undefined || query?.retest === '1') && !wordIds?.length) { retestUnavailable.value = true; return; }
  const focus = query?.focus;
  homeReview = mode === 'review' && focus === 'today';
  const course = query?.course;
  courseId = isCourseId(course) ? course : undefined;
  void practice.load({ mode, unitId: unitId || undefined, focus: focus === 'recall' || focus === 'recall30' || focus === 'today' ? focus : undefined, wordIds }, courseId);
  uni.onNetworkStatusChange?.(networkChanged);
});
onShow(practice.checkAudioProfile);
function networkChanged(event: { isConnected: boolean }) { if (event.isConnected) practice.resumePending(); }
// #ifdef H5
function onStudyStorage(event: StorageEvent) {
  practice.checkAudioProfile();
  if (event.key?.startsWith('wq-practice-recap-v1:')) practice.checkSettled();
}
// #endif
onUnload(() => {
  // #ifdef H5
  removeBrowserGuard?.();
  removePracticeFocus?.();
  window.removeEventListener('beforeunload',beforeUnload);
  window.removeEventListener('storage',onStudyStorage);
  // #endif
  uni.offNetworkStatusChange?.(networkChanged);
  practice.dispose();
});
function back() {
  askToLeave(() => uni.switchTab({
    url: mode === 'review' && !homeReview ? '/pages/wrong/index' : '/pages/home/index',
    fail: () => { permittedExit = false; },
  }));
}
</script>

<style scoped>
.unsaved-note { display: grid; gap: 12rpx; justify-items: start; border: 1px solid #dbc49f; background: #fff8e9; color: #634827; }
.choice-illustration { display: inline-block; width: 70rpx; height: 70rpx; flex: none; margin-right: 8rpx; border-radius: 12rpx; background-repeat: no-repeat; }

.study {
  min-height: 100vh;
  padding: calc(
      24rpx + max(
        var(--status-bar-height, 0px),
        var(--app-status-bar, 0px),
        env(safe-area-inset-top, 0px)
      )
    )
    28rpx calc(40rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
  background:
    radial-gradient(900rpx 320rpx at 10% 0%, #fff6df 0%, transparent 55%),
    linear-gradient(180deg, #fbfaf7 0%, #eef6ef 100%);
}

.bar {
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  align-items: center;
  gap: 16rpx;
  width: 100%;
}

.brand {
  flex: none;
  margin-left: auto;
  text-align: right;
}

.brand-title {
  display: block;
  font-weight: 800;
  font-size: 28rpx;
}

.brand-sub {
  display: block;
  color: #6b7c8f;
  font-size: 20rpx;
}

.exit {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 64rpx;
  padding: 0 22rpx;
  border-radius: 999rpx;
  background: #fff;
  color: #1d3557;
  font-size: 24rpx;
  font-weight: 700;
  border: 2rpx solid #e6eee9;
}

.track-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin: 18rpx 0 22rpx;
}

.track-row .progress {
  flex: 1;
}

.prompt {
  text-align: center;
  font-size: 36rpx;
  font-weight: 800;
  margin-bottom: 16rpx;
}

.prompt:focus-visible { outline: 3px solid #995b11; outline-offset: 2px; border-radius: 8px; }

.box-row {
  display: flex;
  align-items: center;
  gap: 16rpx;
  margin-bottom: 16rpx;
}

.box-label {
  font-size: 22rpx;
  color: #6b7c8f;
  font-weight: 700;
}

.dots {
  display: flex;
  gap: 10rpx;
}

.dot {
  width: 18rpx;
  height: 18rpx;
  border-radius: 50%;
  background: #e6eee9;
}

.dot.on {
  background: #2eb086;
}

.quiz {
  position: relative;
  text-align: left;
  min-height: 380rpx;
  padding: 28rpx 24rpx 32rpx;
  overflow: hidden;
  background: #ffffff;
  display: flex;
  align-items: center;
}

.quiz-copy {
  position: relative;
  z-index: 2;
  flex: 1;
  min-width: 0;
  max-width: 46%;
  padding-right: 4rpx;
}

.quiz-art {
  position: absolute;
  top: 0;
  right: -48rpx;
  bottom: 0;
  z-index: 1;
  width: 72%;
  height: 100%;
  pointer-events: none;
  background: transparent;
}

.spell {
  font-size: 56rpx;
  font-weight: 800;
  color: #1d3557;
  line-height: 1.2;
}

.spell.ghost {
  color: #9ab0a4;
}

.meaning {
  font-size: 48rpx;
  font-weight: 800;
}

.blank {
  display: block;
  margin-top: 20rpx;
  font-size: 28rpx;
  line-height: 1.5;
  color: #249672;
  font-weight: 600;
}

.meaning-line {
  display: block;
  margin-top: 12rpx;
  font-size: 32rpx;
  color: #1d3557;
}

.your-answer {
  display: block;
  margin-top: 12rpx;
  color: #ff5d8f;
  font-size: 28rpx;
}

.play {
  margin: 20rpx 0 0;
  width: 240rpx;
  height: 72rpx;
  line-height: 72rpx;
  border-radius: 999rpx;
  background: #fff;
  color: #249672;
  font-size: 26rpx;
  font-weight: 700;
  border: 3rpx solid #c9e8da;
}

.play.small {
  width: 200rpx;
}

.quiz-copy .tag {
  margin-bottom: 12rpx;
}

.phonetic,
.example,
.hint,
.tip {
  display: block;
  margin-top: 12rpx;
  color: #6b7c8f;
}

.choices {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16rpx;
  margin-top: 8rpx;
}

.choice {
  min-height: 100rpx;
  margin: 0;
  padding: 0 18rpx;
  display: flex;
  align-items: center;
  gap: 14rpx;
  background: #ffffff;
  color: #1d3557;
  border-radius: 24rpx;
  font-size: 28rpx;
  border: 3rpx solid #e6eee9;
  font-weight: 700;
  text-align: left;
}

.letter {
  width: 44rpx;
  height: 44rpx;
  border-radius: 12rpx;
  background: #e8f7f0;
  color: #249672;
  text-align: center;
  line-height: 44rpx;
  font-size: 22rpx;
  flex-shrink: 0;
}

.right {
  background: #e8f8ee;
  color: #15803d;
  border-color: #9ad7b5;
}

.wrong {
  background: #fdecec;
  color: #b91c1c;
  border-color: #f0b4b4;
}

.rate-card {
  text-align: center;
  margin-top: 8rpx;
}

.rate-title {
  display: block;
  font-weight: 800;
  margin-bottom: 20rpx;
}

.rate-row {
  display: flex;
  gap: 12rpx;
}

.rate {
  flex: 1;
  height: 96rpx;
  line-height: 1.2;
  padding: 18rpx 8rpx;
  border-radius: 24rpx;
  font-size: 24rpx;
  font-weight: 700;
  background: #f7faf8;
  color: #1d3557;
  border: 3rpx solid #e6eee9;
}

.rate.again {
  background: #fff0f3;
  border-color: #ffc9d6;
  color: #ff5d8f;
}

.rate.hard {
  background: #fff7e0;
  border-color: #ffe29a;
  color: #c98500;
}

.rate.good {
  background: #e8f7f0;
  border-color: #9ad7b5;
  color: #249672;
}

.rate[disabled] {
  opacity: 0.35;
}

.write-box {
  margin-top: 20rpx;
}

.write-input {
  height: 96rpx;
  padding: 0 28rpx;
  border-radius: 28rpx;
  background: #ffffff;
  border: 3rpx solid #e6eee9;
  font-size: 34rpx;
  text-align: center;
}

.submit {
  margin-top: 20rpx;
}

.heading {
  font-size: 36rpx;
  font-weight: 800;
  margin-bottom: 8rpx;
}

.empty {
  text-align: center;
  padding: 48rpx 24rpx;
}

.empty-art {
  display: block;
  width: 100%;
  height: 260rpx;
  margin: 0 auto 16rpx;
  border-radius: 24rpx;
  background: #ffffff;
}

.action {
  margin-top: 28rpx;
}
.audio-notice { margin: 0; }
.audio-notice:not(:empty) { margin-top: 8px; }
</style>
