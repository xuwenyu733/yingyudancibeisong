<template>
  <view ref="studyForm" class="study">
    <view class="bar">
      <button class="exit" :disabled="saving" @click="back">← {{ recalling ? '返回本题' : '返回' }}</button>
      <text v-if="!paused && !progressChanged && draft" class="muted">{{ progress.label }}</text>
      <text v-if="!paused && !progressChanged" class="tag">{{ title }}</text>
    </view>
    <view v-if="!paused && !progressChanged && draft && draft.steps.length" class="progress lesson-meter" aria-hidden="true">
      <view class="progress-fill" :style="{ width: progress.percent + '%' }" />
    </view>
    <view v-if="paused" class="card" role="status">
      <view class="prompt">学习档案已切换</view>
      <text v-if="!canResume">练习已暂停。请切回原来的档案再继续。</text>
      <button v-else class="btn" :disabled="saving" @click="practice.resumeProfile">继续这组练习</button>
    </view>
    <view v-else-if="progressChanged" class="card" role="status">
      <view class="prompt">{{ elsewhere || newerOnDevice ? '另一台设备有新进度' : '另一页更新了这组练习' }}</view>
      <view>{{ elsewhere ? '两边的答案有差异。继续后会用最新进度，本机答案会另存一份。' : storageFailed ? '本页还有未保存的内容，继续后将使用另一页的进度。' : '接着上次的进度做，已经答过的题不用重来。' }}</view>
      <button class="btn" :disabled="saving" @click="practice.reload">继续最新进度</button>
        <view v-if="elsewhere && syncNotice" class="muted">{{ syncNotice }}</view>
    </view>
    <template v-else>
    <view v-if="draft && syncNotice && !storageFailed && !loading && !saving && !saveFailed" class="muted sync-note" role="status">{{ syncNotice }}</view>
      <view v-if="draft && storageFailed" class="card unsaved-note" role="alert">
      <text>这组进度暂时没保存。答案还在当前页面，可以重新保存。离开后可能丢失。</text>
      <button class="btn btn-line" @click="persist">重新保存进度</button>
    </view>
    <view v-if="retestUnavailable" class="card" role="status">当前档案没有这组错词记录。自选练习若已过期，请回到首页重新选词。<button class="btn btn-line" @click="back">回到今日冒险</button></view>
    <view v-else-if="loading" class="card">正在加载本组练习…</view>
    <view v-else-if="!word || !draft" class="card">{{ error || '这一组暂时没有单词' }} <button v-if="error" class="btn btn-line" @click="practice.reload">重试</button></view>
    <view v-else :key="feedbackStage">
      <view v-show="!recalling" class="study-source">
      <view v-if="reviewNotice" class="review-notice" role="status">{{reviewNotice}}</view>
      <view class="prompt" role="heading" aria-level="1" tabindex="-1" :aria-label="progress.label + '。' + (currentStep?.retry ? '再试一次。' : '') + prompt">{{ currentStep?.retry ? '再试一次 · ' : '' }}{{ prompt }}</view>
      <view class="card quiz" :class="{ auditory: audioSpelling, expanded: revealed || exercise === 'context' || word.spelling.length > 9 || word.meaning.length > 7 }">
        <view class="quiz-copy">
          <button v-if="revealed || exercise === 'read'" class="spell sound-target" :aria-label="'听单词发音 ' + word.spelling" @click="replay">{{ word.spelling }}</button>
          <button v-else-if="hearing" class="spell ghost sound-target" aria-label="播放题目发音" @click="replay">🔊</button>
          <view v-else class="meaning" :class="{ 'cloze-cue': cloze }">{{ targetMeaning(word,cloze) }}</view>
          <text v-if="usageCue" class="usage-cue">本课用法 · {{ usageCue }}</text>
          <text v-if="revealed && word.phonetic" class="phonetic"><text v-if="word.recordingPhonetic" class="clip-label">本课读音 </text><text lang="en">{{ word.phonetic }}</text></text>
          <text v-if="revealed" class="meaning-line"><text v-if="memoryPicture" aria-hidden="true" class="symbol">{{ memoryPicture }}</text>{{ word.meaning }}</text>
          <text v-if="revealed && word.example && speaking !== 2" lang="en" class="example"><text v-for="(part, i) in exampleParts" :key="i" :class="{ focusWord: part.mark }">{{ part.text }}</text></text>
          <text v-if="revealed && word.exampleZh" class="example-zh">{{ word.exampleZh }}</text>
          <text v-if="revealed && word.exampleForm && speaking !== 2" class="example-tip">用法 · {{ word.exampleForm.note }}</text>
          <SenseReview v-if="revealed && !assessment && !draft.unitTest && draft.picked" :key="word.id" :word="word" />
            <text v-if="cloze" lang="en" class="blank">{{ cloze }}</text>
          <text v-if="soundCue" class="sound-cue" role="status">这里指「{{ soundCue }}」</text>
          <text v-if="hasGap" class="word-lengths">省略号不用写，前后用空格隔开。</text>
          <text v-if="wordLengths" class="word-lengths">{{ wordLengths }}</text>
          <text v-if="spellingHint" role="status" class="initial-hint">以 {{ spellingHint }} 开头</text>
          <text v-if="preview" class="preview-note" role="status">这次会记作借提示，合上后再试一次。</text>
          <text v-if="!assessment && expression" class="example">{{ expression }}</text>
          <view class="muted assist-status" v-if="!draft.picked && !assessment && !preview && (canPreview || draft.readingFallbackNow)" role="status">{{ !listeningReady && !typedExercise ? "先点「听发音」，再选答案。" : draft.readingFallbackNow ? "本题已看过文字，切回听音后仍记为改读。" : draft.assisted ? "本题已经使用提示。" : "点「先学一遍」会记作借提示。" }}</view>
            <view class="study-tools" :class="{ previewing: preview }">
            <button v-if="revealed || hearing || exercise === 'read' || (audioSpelling && !assessment)" class="play" :class="{ preparing: audioWaiting === 'word' }" :aria-busy="audioWaiting === 'word'" @click="replay">{{ hearing && draft.audioStarted && !draft.picked ? '再听一次' : '听发音' }}</button>
            <button v-if="revealed || hearing || exercise === 'read' || (audioSpelling && !assessment)" class="play slow-play" :class="{ preparing: audioWaiting === 'slow' }" :aria-busy="audioWaiting === 'slow'" @click="replaySlow">慢速听</button>
            <button v-if="revealed && word.exampleAudioUrl" class="play" :class="{ preparing: audioWaiting === 'example' }" :aria-busy="audioWaiting === 'example'" @click="replayExample">{{completedContext && completedContext!==word.example ? "听教材例句" : "听例句"}}</button>
            <button v-if="canPreview" class="play memory-toggle" :aria-expanded="preview" @click="togglePreview">{{ preview ? '合上卡片，自己试试' : '先学一遍' }}</button>
            <button v-if="canShowHint" class="play" @click="showHint">看首字母提示</button>
            <button v-if="hearing && !draft.picked" class="play" @click="useReading">{{ audioSpelling ? '听不清？看中文继续' : '听不清？看词作答' }}</button>
            <button v-if="canRestoreListening" class="play resume-listening" @click="restoreListening">{{ audioSpelling ? (isTiles ? '切回听音拼词' : '切回听写') : '切回听音' }}</button>
          </view>
          <view class="muted audio-notice" :class="{ preparing: !!audioWaiting }" role="status" aria-live="polite" aria-atomic="true">{{ audioNotice }}</view>
        </view>
        <image class="quiz-art" src="/static/illustrations/study-card.png" mode="aspectFit" aria-hidden="true" />
      </view>

        <view v-if="isTiles && !draft.picked" class="tiles-box">
          <view class="tile-answer" tabindex="0" role="group" aria-label="拼词区，可输入字母，退格撤回，回车提交" aria-live="polite">{{ tileAnswer || (listeningReady ? '点字母，拼出单词' : '先点「听发音」') }}</view>
          <text class="tile-count" aria-live="polite">{{ tiles.length===typed.length ? '字母已拼完，检查后提交' : '还剩 '+(tiles.length-typed.length)+' 个字母' }}</text>
          <view class="tile-letters">
            <button v-for="tile in tiles" :key="tile.id" class="tile-key" :class="{ placed: tile.used }" :data-letter="tile.letter" :aria-label="tile.letter + '，第 ' + (tile.id+1) + ' 块'"
              :disabled="tile.used || !listeningReady" @click="addLetter(tile.id)">{{ tile.letter }}</button>
          </view>
          <view class="tile-edit">
            <button :disabled="!typed" @click="removeLetter()">撤回一个</button>
            <button :disabled="!typed" @click="removeLetter(true)">清空</button>
          </view>
        </view>
        <view v-if="typedExercise && !draft.picked && !preview" class="write-box">
        <input id="study-spelling" v-if="!isTiles" :disabled="!listeningReady" autocapitalize="off" autocorrect="off" autocomplete="off" :spellcheck="false" v-model="typed" @input="persist" class="write-input" type="text" aria-label="英文拼写" maxlength="200" :placeholder="inputCue" @confirm="confirmSpelling" />
        <button class="btn submit" :disabled="!listeningReady || !typed.trim()" @click="choose(typed)">提交</button>
        <button class="btn btn-line" :disabled="!listeningReady" @click="choose('—')">我想不起来</button>
      </view>
      <view v-else-if="options.length" class="choices">
        <button v-for="(option, i) in options" :key="option" class="choice" :class="choiceState(option)" :disabled="!!draft.picked || !listeningReady" @click="choose(option)">
          <text class="letter">{{ choiceMark(option, i) }}</text><view v-if="pictureStyle(option)" class="choice-illustration" :style="pictureStyle(option)" /><text v-else-if="picture(option)" class="symbol" aria-hidden="true">{{ picture(option) }}</text><text>{{ option }}</text>
        </button>
      </view>
      <!-- Keep the action and feedback together in each accessibility group. -->
      <view v-show="!!draft.picked" class="rate-card card" :class="{ corrected: !assessment && draft.correct, retry: !assessment && !draft.correct }" role="group" aria-label="答题反馈">
        <text class="rate-title" role="status" aria-live="polite">{{ answerFeedback }}</text>
        <button class="btn" tabindex="0" :aria-label="nextLabel" :disabled="!draft.picked || saving" @click="next">{{ nextLabel }}</button>
      </view>
        <view v-if="draft.picked && typedExercise" class="own-answer" role="status">你的回答 · {{draft.picked==="—"?"已跳过":draft.picked}}</view>
      <text v-show="completedContext && completedContext !== word.example && speaking !== 2" class="say-full" lang="en">本题完整句 · {{ completedContext }}</text>
        </view>
        <RecallCard v-if="extraKey" :key="extraKey" :word="word" :active="recalling" :notice="audioNotice"
          @toggle="toggleRecall" @listen="listenAgain" />
        <view v-show="!recalling && draft.picked && !assessment && word.example && !saving && !saveFailed" class="say-step" :class="{ open: !!speaking }">
          <view v-if="speaking" class="say-card" role="status" aria-live="polite">
            <text v-if="speaking === 1">{{ word.exampleAudioUrl ? '先听一句，跟着读一遍。' : '边看边读一遍。' }}</text>
            <text v-if="speaking === 2">不看英文原句，用「{{ word.spelling }}」说完整句话。</text>
            <text v-if="speaking !== 2" class="say-english" lang="en">{{ word.example }}</text>
            <text v-if="speaking === 3">词序和词尾一样吗？再换个人或地点，说一句自己的话。</text>
            <text class="say-safe">自己对照，不录音、不计分。</text>
          </view>
          <button :aria-expanded="!!speaking" @click="speakAlong">{{ speakingLabel }}</button>
          <button v-if="speaking && word.exampleAudioUrl" @click="replayExample">重听原句</button>
          <button v-if="speaking" @click="stopSpeaking">收起跟读</button>
        </view>
      <view v-if="error" class="card" role="status">{{ error }}</view>
      <view v-if="voiceLabel" class="voice-pack" :class="{ ready: voiceStatus?.state === 'ready' }">
        <text role="status">{{ voiceLabel }}</text>
        <button v-if="voiceRetry" @click="practice.prepareAudio(true)">{{ voiceStatus?.state === 'limited' || voiceStatus?.state === 'manual' ? '准备录音' : '补齐录音' }}</button>
      </view>
    </view>
    </template>
  </view>
</template>

<script setup lang="ts">
import RecallCard from "../../components/RecallCard.vue"
import SenseReview from "../../components/SenseReview.vue"
import { targetMeaning } from "../../utils/sense-review"
import { practiceFocus, practiceGroup, installTileKeyboard } from '../../utils/learning-drills';
import { onHide, onLoad, onShow, onUnload } from '@dcloudio/uni-app';
// #ifdef APP-PLUS
import { onBackPress } from '@dcloudio/uni-app';
// #endif
import { computed, ref, watch, onUnmounted } from 'vue';
import { usePlayerStore } from '../../stores/player';
import { isCourseId, type CourseId } from '../../utils/course-packs';
import { readWordSelection, resolveRetest } from '../../utils/practice-storage';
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
let unitId = '';
let courseId: CourseId | undefined;
const player = usePlayerStore();
const letters = ['A', 'B', 'C', 'D'];
function choiceState(option: string) {
  const picked = draft.value?.picked
  if (!picked || assessment.value) return ''
  if (option === expected.value) return 'right'
  return option === picked ? 'wrong' : ''
}
function choiceMark(option: string, index: number) {
  const state = choiceState(option)
  return state === 'right' ? '✓' : state === 'wrong' ? '×' : letters[index]
}

const retestUnavailable = ref(false);
import { returnToTasks } from '../../utils/task-origin';
let taskOrigin: 'tasks' | 'partner' | undefined;
let completed = false;
let visible = true;
let disposed = false;
let pendingReceipt = '';
function openResult(query: string) {
  if (disposed) return;
  if (!visible) { pendingReceipt = query; return; }
  pendingReceipt = '';
  uni.redirectTo({ url: '/pages/study/result?' + query });
}
let permittedExit = false;
let confirmingExit = false;
const practice = usePractice((result, recap, alreadyCompleted) => {
  completed = true;
  if (alreadyCompleted) void player.refreshWallet().catch(() => undefined);
  else if (!result.unitTest) player.applySessionReward({ earnedPoints: result.earnedPoints ?? 0, balance: result.balance, eventId: result.eventId, learned: result.learned, reviewed: result.reviewed, activeSeconds: result.activeSeconds, childId: draft.value?.childId });
  const query = 'receipt=' + encodeURIComponent(recap.sessionId) + (taskOrigin ? '&from=' + taskOrigin : '') + (alreadyCompleted ? '&alreadyCompleted=1' : '');
  // #ifdef H5
  if (keyboardFinishSession && draft.value?.sessionId === keyboardFinishSession && document.activeElement?.matches('.rate-card .btn')) {
    rememberPracticeResultFocus(recap?.sessionId);
  }
  keyboardFinishSession = '';
  // #endif
  openResult(query);
});
const { reviewNotice, speaking, speakingLabel, speakAlong, stopSpeaking, completedContext, voiceStatus, voiceLabel, voiceRetry, preview, canPreview, revealed, togglePreview, isTiles, tileAnswer, hearing, audioSpelling, tiles, addLetter, removeLetter, paused, canResume, progressChanged, elsewhere, newerOnDevice, syncNotice, draft, word, progress, currentStep, typed, title, exercise, prompt, options, expected, error, audioNotice, audioWaiting, loading, saving, saveFailed, storageFailed, spellingHint, cloze, usageCue, soundCue, inputCue, hasGap, wordLengths, exampleParts, expression, answerFeedback, typedExercise, listeningReady, assessment, canShowHint, memoryPicture, pictureStyle, choose, next, replay, replaySlow, replayExample, useReading, restoreListening, canRestoreListening, showHint, picture, persist } = practice;
const recalling = ref(false)
// Android WebView can keep the unanswered accessibility subtree when a
// choice grid is disabled in place. Refresh the group on that transition,
// never while typing, replaying sound or toggling an optional activity.
const feedbackStage = computed(() => !typedExercise.value && draft.value?.picked ? 'choice-feedback' : 'question')
const extraKey = computed(() => {
  const group = draft.value
  if (!group?.picked || !word.value || assessment.value || group.unitTest || group.waitingForSync ||
      group.settlementUnconfirmed || group.syncedResult || paused.value || progressChanged.value ||
      saving.value || loading.value || saveFailed.value) return ''
  return group.sessionId + ':' + group.cursor + ':' + word.value.id
})
watch(extraKey, () => { recalling.value = false }, { flush: 'sync' })
function toggleRecall(open: boolean) {
  if (open && (!extraKey.value || !practice.checkProfile())) return
  stopSpeaking()
  recalling.value = open
}
function listenAgain(example: boolean) {
  if (recalling.value && extraKey.value && practice.checkProfile()) {
    if (example) replayExample()
    else replay()
  }
}
const nextLabel = computed(() => {
  const current = draft.value;
  if (saving.value) return '保存中…';
  if (current?.settlementUnconfirmed) return '查看已提交的结果';
  if (saveFailed.value) return '重试保存';
  if (current && current.cursor + 1 === current.steps.length) return current.unitTest ? '交卷' : '完成练习';
  return '下一题';
});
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
  const removeTileKeys = installTileKeyboard(root);
  let latestActivation = 0;
  // Keep the full action in reach even when the example adds several lines.
  // Scroll the minimum distance, never move focus away from the current control.
  watch(() => draft.value?.picked, (picked, previous) => {
    if ((!picked && !previous) || disposed || !visible) return;
    const serial = draft.value?.sessionId;
    requestAnimationFrame(() => {
      if (disposed || !visible || serial !== draft.value?.sessionId ||
          picked !== draft.value?.picked || !root.getClientRects().length) return;
      const action = root.querySelector<HTMLElement>(picked ? '.rate-card .btn' : '.bar');
      if (!action) return;
      const box = action.getBoundingClientRect();
      if (picked && box.bottom > window.innerHeight - 6) {
        action.scrollIntoView({ block:'nearest', behavior:'instant' });
      } else if (!picked && box.top < -1) {
        action.scrollIntoView({ block:'start', behavior:'instant' });
      }
    });
  }, { flush:'post' });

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
    if (event.key === 'Escape' && recalling.value) { toggleRecall(false); return }
    if (event.key === 'Enter' && !event.isComposing && !event.repeat &&
        event.target instanceof HTMLInputElement && event.target.closest('.write-box')) moveAfterActivation('answer');
  }
  const onPointer = () => { latestActivation++; keyboardFinishSession = ''; };
  root.addEventListener('click', onClick, true);
  root.addEventListener('keyup', onConfirm, true);
  root.addEventListener('pointerdown', onPointer, true);
  removePracticeFocus = () => {
    removeTileKeys();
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
  if (recalling.value) { toggleRecall(false); return true }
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
  if (query?.from === 'tasks' || query?.from === 'partner') taskOrigin = query.from;
  // #ifdef H5
  watchBrowserExit();
  window.addEventListener('storage',onStudyStorage);
  window.addEventListener('focus',practice.checkOnReturn);
  window.addEventListener('pageshow',practice.checkOnReturn);
  document.addEventListener('visibilitychange', practice.visibilityChanged);
  // #endif
  discardUnscopedWrongDetails();
  mode = query?.mode === 'review' ? 'review' : 'normal';
  unitId = String(query?.unitId || '');
  const focus = query?.focus;
  if (query?.selection!==undefined) {
    const wordIds=readWordSelection(query.selection)
    if(!wordIds || mode!=='review' )retestUnavailable.value=true
    else void practice.load({ mode:"review", wordIds })
    return
  }
  if (query?.retestReceipt !== undefined || query?.retestDraft !== undefined || query?.retest === '1') {
    const request = mode === 'review' && resolveRetest(query?.retestReceipt, query?.retestDraft, focus);
    if (request) void practice.load({...request,alternate:String(query?.alternate || '')});
    else retestUnavailable.value = true;
    return;
  }
  const course = query?.course;
  courseId = isCourseId(course) ? course : undefined;
  void practice.load({ mode, unitId: unitId || undefined, focus: practiceFocus(focus), group: practiceGroup(query?.group), alternate:String(query?.alternate||'') }, courseId);
});
function onReconnect() {
  if (disposed || completed || !visible) return;
  // #ifdef H5
  // A cached hash route can briefly outlive its DOM and its page unload hook.
  const value = studyForm.value as { $el?: unknown } | HTMLElement | null;
  const root = value instanceof HTMLElement ? value : value?.$el;
  if (!(root instanceof HTMLElement) || !root.isConnected || !root.getClientRects().length) return;
  // #endif
  practice.reconnect();
}
function networkChanged(event: { isConnected: boolean }) { if (event.isConnected) onReconnect(); }
function stopListening() {
  // #ifdef H5
  window.removeEventListener('online', onReconnect);
  // #endif
  // #ifndef H5
  uni.offNetworkStatusChange?.(networkChanged);
  // #endif
}
onShow(() => {
  if (disposed) return;
  visible = true;
  practice.showPractice(true);
  // #ifdef H5
  window.addEventListener('online', onReconnect);
  // #endif
  // #ifndef H5
  uni.onNetworkStatusChange?.(networkChanged);
  // #endif
  if (practice.checkProfile() && pendingReceipt) openResult(pendingReceipt);
  else practice.checkOnReturn();
});
onHide(() => {
  recalling.value = false
  visible = false;
  practice.showPractice(false);
  stopListening();
  practice.silencePractice();
});
// #ifdef H5
function onStudyStorage(event: StorageEvent) {
  if (visible && event.key?.startsWith('wq-practice-')) practice.checkProgress();
  else practice.checkProfile();
}
// #endif
function cleanup() {
  if (disposed) return;
  disposed = true;
  stopListening();
  // #ifdef H5
  removeBrowserGuard?.();
  removePracticeFocus?.();
  window.removeEventListener('beforeunload',beforeUnload);
  window.removeEventListener('storage',onStudyStorage);
  window.removeEventListener('focus',practice.checkOnReturn);
  window.removeEventListener('pageshow',practice.checkOnReturn);
  document.removeEventListener('visibilitychange', practice.visibilityChanged);
  // #endif
  practice.dispose();
}
onUnload(cleanup);
onUnmounted(cleanup);
function back() {
  if (recalling.value) { toggleRecall(false); return }
  const origin = taskOrigin;
  if (origin) return askToLeave(() => returnToTasks(origin, () => { permittedExit = false; }));
  askToLeave(() => uni.switchTab({
    url: '/pages/home/index',
    fail: () => { permittedExit = false; },
  }));
}
</script>

<style scoped>
.sync-note { font-size: 13px; line-height: 1.4; text-align: center; color: #446860; }
.voice-pack { display:flex; flex-wrap:wrap; gap:4px 10px; align-items:center; justify-content:center; color:#536675; margin:12px auto 0; font-size:13px; line-height:1.55; text-align:center; }
.voice-pack.ready { color:#22634f }
.voice-pack button { margin:0; padding:0 13px; font:inherit; font-weight:bold; background:#effaf4; color:#126048; min-height:44px; border:1px solid #a8d8c6; border-radius:14px; cursor:pointer; }
.voice-pack button::after { border:0; }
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

.spell.sound-target {
  display:block; width:fit-content; min-width:44px; min-height:44px; max-width:100%;
  padding:0; margin:0; border:0; border-radius:10px; background:transparent;
  color:#1d3557; text-align:inherit; white-space:normal; overflow-wrap:anywhere;
  cursor:pointer; touch-action:manipulation; font-family:inherit;
}
.spell.sound-target::after { border:0; }
.spell.sound-target:focus-visible { outline:3px solid #ba620d; outline-offset:3px; }
.spell.sound-target:active { background:#daf3e9; }
@media (hover:hover) {
  .spell.sound-target:hover { color:#086450; background:#ebf9f2; }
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
/* Keep the live announcement available without moving the answers under a finger. */
.quiz .audio-notice.preparing:not(:empty) {
  position:absolute; width:1px; height:1px; padding:0; margin:0; overflow:hidden; clip-path:inset(50%);
}
.quiz .study-tools .play.preparing { position:relative; color:transparent; background:#d6efe7; }
.quiz .study-tools .play.preparing::before {
  content:'准备中'; position:absolute; inset:0; display:flex; align-items:center; justify-content:center;
  color:#095d50; pointer-events:none;
}
.audio-notice:not(:empty) { margin-top: 8px; }
.study {background:radial-gradient(ellipse at 100% 0%,#fff6db,transparent 46%),linear-gradient(140deg,#e1f6ef,#f4faf8 70%);}
.exit {min-height:44px;border-radius:14px;color:#194942;font-size:14px;line-height:1.3;}
.quiz {background:linear-gradient(117deg,white 33%,#fcffef 100%);border-color:#cce7df;}
.play {color:#066752;background:#ebf9f2;min-height:44px;height:auto;width:auto;max-width:100%;padding:9px 14px;line-height:1.35;margin:12px 8px 0 0;border:1px solid #a6d9c9;border-radius:14px;}
.choices {grid-template-columns:repeat(2,minmax(0,1fr));}
.choice {min-width:0;border:1px solid #ccdfdd;box-shadow:0 4px 0 #dae9e4;overflow-wrap:anywhere;}
.letter {flex:none;background:#e9f3f3;color:#265762;}
.choice.right {background:#dbf7e9;border-color:#55ad87;box-shadow:0 3px 0 #84cfad;color:#105840;}
.choice.wrong {background:#fff0ec;border-color:#e49584;box-shadow:0 3px 0 #f1bcb1;color:#922f24;}
.right .letter,.wrong .letter {color:white;background:#087856;display:flex;align-items:center;justify-content:center;font-size:17px;line-height:1;}
.wrong .letter {background:#b64131;}
.corrected {background:#e1f8e9;border-color:#a4d9bd;}
.retry {background:#fff5e8;border-color:#f0d2ae;}
.write-input {box-sizing:border-box;width:100%;min-width:0;border-color:#a1cabb;color:#163544;}
.example {color:#395767;}
.audio-notice:not(:empty) {background:#fff3d6;color:#7c4a14;border-radius:10px;padding:8px 10px;}

.study {max-width:820px;margin:0 auto;}
.bar .muted {color:#385d5b;font-size:13px;flex:none;}
.bar .exit { flex:none }
.bar .tag {height:auto;min-width:0;max-width:48%;padding:5px 7px;font-size:12px;line-height:1.42;text-align:center;text-wrap:balance;overflow-wrap:anywhere}
.lesson-meter {margin:14px 0 22px;height:8px;background:#cfe6de;}
.prompt {font-size:clamp(21px,5.8vw,33px);margin:12px 0 16px;}
.quiz {min-height:clamp(155px,23vh,255px);padding:18px 15px;display:grid;grid-template-columns:minmax(0,58fr) minmax(0,42fr);}
.quiz-copy {max-width:none;overflow-wrap:anywhere;}
.spell {font-size:clamp(27px,7.5vw,54px);letter-spacing:-.02em;}
.meaning {font-size:clamp(23px,6.8vw,42px);}
.blank {color:#065f4c;font-size:17px;}
.quiz .play {display:inline-flex;align-items:center;font-size:14px;}
.quiz-art {position:static;width:139%;height:clamp(108px,16vh,180px);margin-left:-22%;mix-blend-mode:multiply;}
.quiz.expanded {grid-template-columns:1fr;min-height:0;}
.quiz.expanded .quiz-art {display:none;}
.choices {gap:13px 10px;margin-top:16px;}
.choice {color:#173942;font-size:clamp(16px,4vw,23px);min-height:clamp(62px,8vh,85px);gap:6px;padding:10px;border-radius:16px;}
.choice-illustration {margin-right:0;}
.letter {width:25px;height:25px;line-height:25px;font-size:13px;}
.choice[disabled]:not(.right):not(.wrong) {color:#51666c;}
.rate-card {margin-top:18px;padding:14px;}
.rate-title {line-height:1.6;font-size:16px;}
.rate-card.retry {color:#84351e;}
.rate-card.corrected {color:#075546;}
@media (max-width:360px){.choice {font-size:15px;padding:8px 6px;gap:4px;} .quiz-art{width:128%;margin-left:-15%;} .spell{font-size:25px;} }
@media (max-height:700px){.lesson-meter{margin:10px 0;} .quiz{min-height:0;padding:13px;} .prompt{margin:10px 0;} .choice {min-height:53px;} }

.tiles-box {display:grid;gap:10px;margin:14px auto 0;max-width:650px}
.tile-answer {background:white;border:2px dashed #8ac8b2;color:#165b4b;border-radius:16px;min-height:50px;font-size:21px;line-height:1.4;font-weight:700;text-align:center;padding:10px;overflow-wrap:anywhere}
.tile-count {font-size:14px;line-height:1.4;text-align:center;color:#356950;}
.tile-answer:focus-visible{outline:3px solid #ae5b12;outline-offset:2px;}
.tile-letters,.tile-edit {display:flex;gap:8px;justify-content:center;flex-wrap:wrap}
.tile-edit button,.tile-key {margin:0;padding:0 14px;min-height:44px;border:1px solid #badcd1;background:#f3fbf7;color:#185749;font-size:15px;font-weight:650;line-height:1.2;border-radius:12px;display:flex;align-items:center;justify-content:center;cursor:pointer}
.tile-key {width:46px;height:50px;padding:0;background:#fff;color:#153e4b;border-color:#a3cbbf;box-shadow:0 3px 0 #a9d5c5;font-size:23px}
.tile-key:disabled,.tile-key[disabled],.tile-edit button:disabled,.tile-edit button[disabled]{opacity:.5;box-shadow:none}
.tiles-box .tile-key.placed[disabled],.tiles-box .tile-key.placed:disabled{opacity:1;color:#516963;background:#e1eee7;border:1px dashed #7a9d90;box-shadow:none;text-decoration:line-through;text-decoration-thickness:1px;}
.tile-key::after,.tile-edit button::after{border:0}
.quiz.auditory {min-height:135px;padding-block:14px;grid-template-columns:minmax(0,1fr)}
.quiz.auditory .spell.ghost {font-size:40px}
.quiz.auditory .quiz-art,.quiz.auditory .study-art {display:none}
.quiz.auditory .quiz-copy,.quiz.auditory .quiz-body {max-width:100%;width:100%}
@media(max-width:420px){.tile-letters{gap:7px}.tile-key{width:44px;height:46px}.tile-answer{font-size:18px}.quiz.auditory .play{font-size:14px}}
.quiz .phonetic,.quiz .example-zh,.quiz .initial-hint,.quiz .preview-note {display:block;margin:5px 0;color:#45636b;font-size:15px;line-height:1.55}
.quiz .phonetic {font-size:17px;color:#396354}
.quiz .clip-label {font-size:14px}
.quiz .example-tip {display:block;margin:6px 0;color:#155b4b;font-size:15px;line-height:1.55;overflow-wrap:anywhere}
.quiz .example {display:block;line-height:1.52;overflow-wrap:anywhere;margin:6px 0 0;font-size:18px}
.quiz .example .focusWord {color:#075e49;font-weight:800;background:#d9f5e7;border-radius:4px}
.symbol {flex:none;display:inline-block;color:#16684d;line-height:1.2;vertical-align:middle;margin-right:5px;font-size:22px}
.choice .symbol {margin:0 4px 0 0;font-size:21px}
.quiz .usage-cue {display:block;margin:5px 0;color:#385c61;font-size:15px;line-height:1.5;overflow-wrap:anywhere}
.quiz .meaning.cloze-cue {font-size:21px;font-weight:750;line-height:1.4;margin:0 0 6px}
.quiz .sound-cue {display:block;color:#155e4d;font-size:17px;font-weight:700;margin:4px 0 6px}
.quiz .word-lengths {display:block;font-size:14px;line-height:1.5;color:#496571;margin:4px 0 8px}
.quiz .blank {display:block;color:#174f45;font-size:18px;line-height:1.46;overflow-wrap:anywhere}
.quiz .initial-hint {color:#8a4913;font-weight:700}
.quiz .play {min-height:44px;max-width:100%;height:auto;white-space:normal;line-height:1.4;box-sizing:border-box;padding:9px 13px}
.quiz .memory-toggle {background:#fdf6de;color:#714911;border:1px solid #e8ce90;margin:5px 3px}
.quiz .memory-toggle[aria-expanded="true"] {background:#125d4c;color:white;border-color:#125d4c}
.quiz .preview-note {color:#69491e;font-size:14px}
.quiz .study-tools {display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:12px}
.quiz .study-tools:empty {display:none}
.quiz .study-tools .play {margin:0;flex:0 1 auto}
@media(max-height:760px) and (orientation:portrait) {
  .rate-card {display:flex;align-items:center;gap:10px;padding:10px 12px;margin-top:12px;}
  .rate-card .rate-title {flex:1;min-width:0;font-size:15px;line-height:1.45;margin:0;text-align:left;overflow-wrap:anywhere;}
  .rate-card .btn {flex:none;margin:0;width:auto;min-width:104px;max-width:51%;min-height:44px;line-height:1.35;padding:10px;white-space:normal;}
}
.rate-card .btn {scroll-margin-bottom:calc(10px + env(safe-area-inset-bottom));}
@media(max-width:540px){
  .quiz .study-tools .play {padding-inline:10px}
  .quiz .study-tools.previewing .play {flex:1 1 auto}
  .quiz .study-tools.previewing .memory-toggle {flex-basis:100%}
}
.quiz .play:focus-visible {outline:3px solid #ba620d;outline-offset:2px}
.quiz .study-tools .play.resume-listening { color:#fff; background:#08745b; border-color:#07654f; font-weight:700; }

.say-step{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center;margin:10px 0 4px;min-width:0}
.say-step.open{padding:12px;border:1px solid #bcded5;background:#f1faf6;border-radius:16px;color:#184d42}
.say-card{flex-basis:100%;text-align:center;overflow-wrap:anywhere;display:grid;gap:5px;font-size:14px;line-height:1.6}
.say-english{font-size:18px;font-weight:750}
.say-safe{color:#46645d;font-size:13px}
.say-step button{margin:0;min-height:44px;padding:8px 14px;border-radius:14px;box-sizing:border-box;line-height:1.5;font-size:14px;font-weight:700;background:#e6f6ee;color:#075a4a;border:1px solid #a5d8c7}
.say-step button::after{border:none}
.say-step button:first-of-type{background:#116959;color:white;border-color:#116959}
.say-step button:focus-visible{outline:3px solid #995e00;outline-offset:3px}
.say-full{display:block;margin:10px 0 2px;color:#184d42;font-size:16px;overflow-wrap:anywhere;text-align:center}

.review-notice{padding:8px 12px;background:#fff5d9;color:#765018;border:1px solid #e7d7a3;border-radius:12px;margin:8px 0;font-size:14px;line-height:1.5}
.assist-status{margin:6px 0;font-size:13px;line-height:1.5;color:#765322}.own-answer{font-size:15px;text-align:center;overflow-wrap:anywhere;color:#183d36;user-select:text}
</style>
