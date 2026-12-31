<script setup lang="ts">
import RecallCard from "../components/RecallCard.vue"
import SenseReview from "../components/SenseReview.vue"
import { targetMeaning } from "../utils/sense-review"
import { practiceFocus, practiceGroup, installTileKeyboard } from '../utils/learning-drills';
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { isCourseId } from '../utils/course-packs';
import { readWordSelection, resolveRetest } from '../utils/practice-storage';
import { usePractice } from '../utils/use-practice'

const route = useRoute()
const router = useRouter()
const review = route.query.mode === 'review'
const origin = route.query.from === 'tasks' || route.query.from === 'partner' ? route.query.from : undefined
let complete = false
let focusResult = false
const promptHeading = ref<HTMLHeadingElement | null>(null)
const nextButton = ref<HTMLButtonElement | null>(null)
const spellingInput = ref<HTMLInputElement | null>(null)
const retestUnavailable = ref(false)
const practice = usePractice((_result, recap, alreadyCompleted) => {
  complete = true
  void router.replace({
    path: '/result',
    state: { focusStudyResult: focusResult && document.activeElement === nextButton.value },
    query: { receipt: recap.sessionId, from: origin, alreadyCompleted: alreadyCompleted ? '1' : undefined },
  })
})
const { reviewNotice, speaking, speakingLabel, speakAlong, stopSpeaking, completedContext, voiceStatus, voiceLabel, voiceRetry, preview, canPreview, revealed, togglePreview, isTiles, tileAnswer, hearing, audioSpelling, tiles, addLetter, removeLetter, paused, canResume, progressChanged, elsewhere, newerOnDevice, syncNotice, draft, word, progress, currentStep, typed, title, exercise, prompt, options, expected, error, audioNotice, audioWaiting, loading, saving, saveFailed, storageFailed, spellingHint, cloze, usageCue, soundCue, inputCue, hasGap, wordLengths, exampleParts, expression, answerFeedback, typedExercise, listeningReady, assessment, canShowHint, memoryPicture, pictureStyle, choose, next, replay, replaySlow, replayExample, useReading, restoreListening, canRestoreListening, showHint, picture, persist } = practice
const recalling = ref(false)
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
const letters = ['A', 'B', 'C', 'D']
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

const unsaved = () => !complete && !!draft.value && storageFailed.value

function beforeUnload(event: BeforeUnloadEvent) {
  if (!unsaved()) return
  event.preventDefault()
  event.returnValue = ''
}

function focusAfterUpdate(target: HTMLElement | null, from: Element | null) {
  if (target?.isConnected && (document.activeElement === from || document.activeElement === document.body)) target.focus()
}

async function answer(value: string, byKeyboard: boolean) {
  const from = document.activeElement
  const wasAnswered = !!draft.value?.picked
  choose(value)
  if (byKeyboard && !wasAnswered && draft.value?.picked) {
    await nextTick()
    focusAfterUpdate(nextButton.value, from)
  }
}

async function advance(event: MouseEvent) {
  if (saving.value || !draft.value?.picked) return
  const from = document.activeElement
  const cursor = draft.value.cursor
  const byKeyboard = event.detail === 0
  focusResult = byKeyboard && cursor + 1 === draft.value.steps.length
  next()
  if (byKeyboard && draft.value?.cursor !== cursor) {
    await nextTick()
    focusAfterUpdate(promptHeading.value, from)
  }
}

async function showQuestionHelp(event: MouseEvent, action: () => void, opensSpelling = false) {
  const from = document.activeElement
  action()
  if (event.detail === 0) {
    await nextTick()
    focusAfterUpdate(opensSpelling ? spellingInput.value ?? promptHeading.value : promptHeading.value, from)
  }
}

watch(()=>draft.value?.picked,async (picked,before)=>{
  if(!picked&&!before)return
  await nextTick()
  const el=picked?document.querySelector<HTMLElement>('.study .foot'):document.querySelector<HTMLElement>('.study .bar')
  if(!el)return
  const box=el.getBoundingClientRect()
  if(picked&&box.bottom>window.innerHeight-8)el.scrollIntoView({block:'nearest'})
  if(!picked&&box.top<0)el.scrollIntoView({block:'start'})
})
function onKey(event: KeyboardEvent) {
  if (progressChanged.value || paused.value || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.isComposing || typedExercise.value || draft.value?.picked || (event.target as HTMLElement)?.matches('input, button, textarea')) return
  const index=/^[a-d]$/i.test(event.key)?'ABCD'.indexOf(event.key.toUpperCase()):Number(event.key)-1
  const option = options.value[index]
  if (option) void answer(option, true)
}
function onStudyStorage(event: StorageEvent) {
  if (event.key?.startsWith('wq-practice-')) practice.checkProgress()
  else practice.checkProfile()
}
const studyRoot = ref<HTMLElement>()
let removeTileKeys:(()=>void)|undefined
onMounted(() => {
  if (studyRoot.value)removeTileKeys=installTileKeyboard(studyRoot.value)
  window.addEventListener('keydown', onKey)
  window.addEventListener('online', practice.reconnect)
  window.addEventListener('storage', onStudyStorage)
  window.addEventListener('focus', practice.checkOnReturn)
  window.addEventListener('pageshow', practice.checkOnReturn)
  document.addEventListener('visibilitychange', practice.visibilityChanged)
  window.addEventListener('beforeunload', beforeUnload)
  const focus = route.query.focus
  if (route.query?.selection!==undefined) {
    const wordIds=readWordSelection(route.query.selection)
    if(!wordIds || !review )retestUnavailable.value=true
    else void practice.load({ mode:"review", wordIds })
    return
  }
  const course = route.query.course
  const { retestReceipt, retestDraft } = route.query
  if (retestReceipt !== undefined || retestDraft !== undefined || route.query.retest === '1') {
    const request = review && resolveRetest(retestReceipt, retestDraft, focus)
    if (request) void practice.load({...request,alternate:String(route.query.alternate || '')})
    else retestUnavailable.value = true
    return
  }
  void practice.load({ mode: review ? 'review' : 'normal', unitId: typeof route.query.unitId === 'string' ? route.query.unitId : undefined, focus: practiceFocus(focus), group: practiceGroup(route.query.group), alternate:String(route.query.alternate||'') }, isCourseId(course) ? course : undefined)
})
onBeforeRouteLeave(() => complete || (!saving.value && (!unsaved() || window.confirm('这组答案还在当前页面，离开后可能丢失。确定离开？'))))
onUnmounted(() => {
  removeTileKeys?.()
  window.removeEventListener('pageshow', practice.checkOnReturn)
  document.removeEventListener('visibilitychange', practice.visibilityChanged)
  window.removeEventListener('keydown', onKey); window.removeEventListener('online', practice.reconnect); window.removeEventListener('storage', onStudyStorage); window.removeEventListener('focus', practice.checkOnReturn); window.removeEventListener('beforeunload', beforeUnload); practice.dispose() })
function back() {
  if (recalling.value) { toggleRecall(false); return }
  if (origin) {
    const to = origin === 'tasks' ? '/partner/tasks' : '/partner'
    if (window.history.state?.back?.split('?')[0] === to) router.back()
    else void router.replace(to)
  } else if (window.history.state?.back?.split('?')[0]==='/home') router.back()
  else void router.replace(review && route.query.focus !== 'today' ? '/home?section=review' : '/home')
}
</script>

<template>
  <div class="study" ref="studyRoot">
    <header class="bar">
      <button class="exit" :disabled="saving" type="button" @click="back">← {{ recalling ? '返回本题' : '返回' }}</button>
      <div v-if="!paused && !progressChanged && draft" class="track">
        <div class="progress"><span :style="{ width: progress.percent + '%' }" /></div>
        <span>{{ progress.label }}</span>
      </div>
      <span v-if="!paused && !progressChanged" class="tag">{{ title }}</span>
    </header>
    <section v-if="paused" class="content">
      <div class="card" role="status">
        <h1>学习档案已切换</h1>
        <p v-if="!canResume">练习已暂停。请切回原来的档案再继续。</p>
        <button v-else class="btn" type="button" :disabled="saving" @click="practice.resumeProfile">继续这组练习</button>
      </div>
    </section>
    <section v-else-if="progressChanged" class="content">
      <div class="card" role="status">
        <h1>{{ elsewhere || newerOnDevice ? '另一台设备有新进度' : '另一页更新了这组练习' }}</h1>
        <p>{{ elsewhere ? '两边的答案有差异。继续后会用最新进度，本机答案会另存一份。' : storageFailed ? '本页还有未保存的内容，继续后将使用另一页的进度。' : '接着上次的进度做，已经答过的题不用重来。' }}</p>
        <button class="btn" type="button" :disabled="saving" @click="practice.reload">继续最新进度</button>
        <div v-if="elsewhere && syncNotice" class="muted">{{ syncNotice }}</div>
      </div>
    </section>
    <section v-else class="content">
      <div v-if="draft && syncNotice && !storageFailed && !loading && !saving && !saveFailed" class="muted sync-note" role="status">{{ syncNotice }}</div>
      <aside v-if="draft && storageFailed" class="card unsaved-note" role="alert">
        <div>这组进度暂时没保存。答案还在当前页面，可以重新保存。离开后可能丢失。</div>
        <button class="btn line" type="button" @click="persist">重新保存进度</button>
      </aside>
      <div v-if="retestUnavailable" class="card" role="status">当前档案没有这组错词记录。自选练习若已过期，请回到首页重新选词。<button class="btn line" type="button" @click="back">回到今日冒险</button></div>
      <div v-else-if="loading" class="card" role="status">正在加载本组练习…</div>
      <div v-else-if="!word || !draft" class="card">{{ error || '这一组暂时没有单词' }} <button v-if="error" class="btn line" @click="practice.reload">重试</button></div>
      <template v-else>
      <div v-show="!recalling" class="study-source">
      <p v-if="reviewNotice" class="review-notice" role="status">{{reviewNotice}}</p>
        <h1 ref="promptHeading" class="prompt" tabindex="-1" :aria-label="progress.label + '。' + (currentStep?.retry ? '再试一次。' : '') + prompt">{{ currentStep?.retry ? '再试一次 · ' : '' }}{{ prompt }}</h1>
        <div class="card quiz" :class="{ auditory: audioSpelling }">
          <div class="quiz-body"><div>
            <button v-if="revealed || exercise === 'read'" type="button" class="spell sound-target" :aria-label="'听单词发音 ' + word.spelling" @click="replay">{{ word.spelling }}</button>
            <button v-else-if="hearing" type="button" class="spell ghost sound-target" aria-label="播放题目发音" @click="replay">🔊</button>
            <div v-else class="meaning" :class="{ 'cloze-cue': cloze }">{{ targetMeaning(word,cloze) }}</div>
            <p v-if="usageCue" class="usage-cue">本课用法 · {{ usageCue }}</p>
            <p v-if="revealed && word.phonetic" class="phonetic"><span v-if="word.recordingPhonetic" class="clip-label">本课读音 </span><span lang="en">{{ word.phonetic }}</span></p>
            <p v-if="revealed" class="meaning-line"><span v-if="memoryPicture" aria-hidden="true" class="symbol">{{ memoryPicture }}</span>{{ word.meaning }}</p>
            <p v-if="revealed && word.example && speaking !== 2" lang="en" class="muted example"><span v-for="(part, i) in exampleParts" :key="i" :class="{ focusWord: part.mark }">{{ part.text }}</span></p>
            <p v-if="revealed && word.exampleZh" class="example-zh">{{ word.exampleZh }}</p>
            <p v-if="revealed && word.exampleForm && speaking !== 2" class="example-tip">用法 · {{ word.exampleForm.note }}</p>
            <SenseReview v-if="revealed && !assessment && !draft.unitTest && draft.picked" :key="word.id" :word="word" />
            <p v-if="cloze" lang="en" class="blank">{{ cloze }}</p>
              <p v-if="soundCue" class="sound-cue" role="status">这里指「{{ soundCue }}」</p>
              <p v-if="hasGap" class="word-lengths">省略号不用写，前后用空格隔开。</p>
              <p v-if="wordLengths" class="word-lengths">{{ wordLengths }}</p>
            <p v-if="spellingHint" role="status" class="initial-hint">以 {{ spellingHint }} 开头</p>
            <p v-if="preview" class="preview-note" role="status">这次会记作借提示，合上后再试一次。</p>
            <p v-if="!assessment && expression" class="muted">{{ expression }}</p>
            <p class="muted assist-status" v-if="!draft.picked && !assessment && !preview && (canPreview || draft.readingFallbackNow)" role="status">{{ !listeningReady && !typedExercise ? "先点「听发音」，再选答案。" : draft.readingFallbackNow ? "本题已看过文字，切回听音后仍记为改读。" : draft.assisted ? "本题已经使用提示。" : "点「先学一遍」会记作借提示。" }}</p>
            <div class="study-tools" :class="{ previewing: preview }">
              <button v-if="revealed || hearing || exercise === 'read' || (audioSpelling && !assessment)" class="play" type="button" :class="{ preparing: audioWaiting === 'word' }" :aria-busy="audioWaiting === 'word'" @click="replay">{{ hearing && draft.audioStarted && !draft.picked ? '再听一次' : '听发音' }}</button>
              <button v-if="revealed || hearing || exercise === 'read' || (audioSpelling && !assessment)" class="play slow-play" type="button" :class="{ preparing: audioWaiting === 'slow' }" :aria-busy="audioWaiting === 'slow'" @click="replaySlow">慢速听</button>
              <button v-if="revealed && word.exampleAudioUrl" class="play" type="button" :class="{ preparing: audioWaiting === 'example' }" :aria-busy="audioWaiting === 'example'" @click="replayExample">{{completedContext && completedContext!==word.example ? "听教材例句" : "听例句"}}</button>
              <button v-if="canPreview" type="button" class="play memory-toggle" :aria-expanded="preview" @click="togglePreview">{{ preview ? '合上卡片，自己试试' : '先学一遍' }}</button>
              <button v-if="canShowHint" class="play" type="button" @click="showQuestionHelp($event, showHint, true)">看首字母提示</button>
              <button v-if="hearing && !draft.picked" class="play" type="button" @click="showQuestionHelp($event, useReading)">{{ audioSpelling ? '听不清？看中文继续' : '听不清？看词作答' }}</button>
              <button v-if="canRestoreListening" class="play resume-listening" type="button" @click="restoreListening">{{ audioSpelling ? (isTiles ? '切回听音拼词' : '切回听写') : '切回听音' }}</button>
            </div>
            <p class="muted audio-notice" :class="{ preparing: !!audioWaiting }" role="status" aria-live="polite" aria-atomic="true">{{ audioNotice }}</p>
          </div></div>
          <img class="study-art" src="/illustrations/study-card.webp" alt="" />
        </div>

        <div v-if="isTiles && !draft.picked" class="tiles-box">
          <div class="tile-answer" tabindex="0" role="group" aria-label="拼词区，可输入字母，退格撤回，回车提交" aria-live="polite">{{ tileAnswer || (listeningReady ? '点字母，拼出单词' : '先点「听发音」') }}</div>
          <span class="tile-count" aria-live="polite">{{ tiles.length===typed.length ? '字母已拼完，检查后提交' : '还剩 '+(tiles.length-typed.length)+' 个字母' }}</span>
          <div class="tile-letters">
            <button type="button" v-for="tile in tiles" :key="tile.id" class="tile-key" :class="{ placed: tile.used }" :data-letter="tile.letter" :aria-label="tile.letter + '，第 ' + (tile.id+1) + ' 块'"
              :disabled="tile.used || !listeningReady" @click="addLetter(tile.id)">{{ tile.letter }}</button>
          </div>
          <div class="tile-edit">
            <button type="button" :disabled="!typed" @click="removeLetter()">撤回一个</button>
            <button type="button" :disabled="!typed" @click="removeLetter(true)">清空</button>
          </div>
        </div>
        <form v-if="typedExercise && !draft.picked && !preview" class="write-box" @submit.prevent="answer(typed, true)">
          <input ref="spellingInput" v-if="!isTiles" :disabled="!listeningReady" v-model="typed" @input="persist" type="text" class="write-input" aria-label="英文拼写" maxlength="200" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off" :placeholder="inputCue" />
          <button class="btn" type="submit" :disabled="!listeningReady || !typed.trim()" @click.prevent="answer(typed, $event.detail === 0)">提交</button>
          <button class="btn line" type="button" :disabled="!listeningReady" @click="answer('—', $event.detail === 0)">我想不起来</button>
        </form>
        <div v-else-if="options.length" class="choices" aria-label="可按 A 到 D 或数字 1 到 4 选择">
          <button v-for="(option, i) in options" :key="option" class="choice" :class="choiceState(option)" :disabled="!!draft.picked || !listeningReady" @click="answer(option, $event.detail === 0)">
            <span class="letter">{{ choiceMark(option, i) }}</span><span><span v-if="pictureStyle(option)" class="choice-illustration" :style="pictureStyle(option)" aria-hidden="true" /><span v-else-if="picture(option)" class="symbol" aria-hidden="true">{{ picture(option) }}</span>{{ option }}</span>
          </button>
        </div>
        <footer v-if="draft.picked" class="foot" :class="{ corrected: !assessment && draft.correct, retry: !assessment && !draft.correct }">
          <div id="question-feedback" role="status" :class="assessment ? 'muted' : draft.correct ? 'ok' : 'bad'">{{ answerFeedback }}</div>
          <button ref="nextButton" class="btn next" type="button" :aria-disabled="saving" aria-describedby="question-feedback" @click="advance">{{ saving ? '保存中…' : draft.settlementUnconfirmed ? '查看已提交的结果' : saveFailed ? '重试保存' : draft.cursor + 1 === draft.steps.length ? (draft.unitTest ? '交卷' : '完成练习') : '下一题' }}</button>
        </footer>
        <p v-if="draft.picked && typedExercise" class="own-answer" role="status">你的回答 · {{draft.picked==="—"?"已跳过":draft.picked}}</p>
      <span v-if="completedContext && completedContext !== word.example && speaking !== 2" class="say-full" lang="en">本题完整句 · {{ completedContext }}</span>
        </div>
        <RecallCard v-if="extraKey" :key="extraKey" :word="word" :active="recalling" :notice="audioNotice"
          @toggle="toggleRecall" @listen="listenAgain" />
        <div v-if="!recalling && draft.picked && !assessment && word.example && !saving && !saveFailed" class="say-step" :class="{ open: !!speaking }">
          <div v-if="speaking" class="say-card" role="status" aria-live="polite">
            <span v-if="speaking === 1">{{ word.exampleAudioUrl ? '先听一句，跟着读一遍。' : '边看边读一遍。' }}</span>
            <span v-if="speaking === 2">不看英文原句，用「{{ word.spelling }}」说完整句话。</span>
            <span v-if="speaking !== 2" class="say-english" lang="en">{{ word.example }}</span>
            <span v-if="speaking === 3">词序和词尾一样吗？再换个人或地点，说一句自己的话。</span>
            <span class="say-safe">自己对照，不录音、不计分。</span>
          </div>
          <button type="button" :aria-expanded="!!speaking" @click="speakAlong">{{ speakingLabel }}</button>
          <button v-if="speaking && word.exampleAudioUrl" type="button" @click="replayExample">重听原句</button>
          <button v-if="speaking" type="button" @click="stopSpeaking">收起跟读</button>
        </div>
        <p v-if="error" class="error" role="status">{{ error }}</p>
        <div v-if="voiceLabel" class="voice-pack" :class="{ ready: voiceStatus?.state === 'ready' }">
          <span role="status">{{ voiceLabel }}</span>
          <button type="button" v-if="voiceRetry" @click="practice.prepareAudio(true)">{{ voiceStatus?.state === 'limited' || voiceStatus?.state === 'manual' ? '准备录音' : '补齐录音' }}</button>
        </div>
      </template>
    </section>
  </div>
</template>

<style scoped>
.sync-note { font-size: 13px; line-height: 1.4; text-align: center; color: #446860; }
.voice-pack { display:flex; flex-wrap:wrap; gap:4px 10px; align-items:center; justify-content:center; color:#536675; margin:12px auto 0; font-size:13px; line-height:1.55; text-align:center; }
.voice-pack.ready { color:#22634f }
.voice-pack button { margin:0; padding:0 13px; font:inherit; font-weight:bold; background:#effaf4; color:#126048; min-height:44px; border:1px solid #a8d8c6; border-radius:14px; cursor:pointer; }
.voice-pack button::after { border:0; }
.unsaved-note { display: grid; gap: 10px; justify-items: start; border: 1px solid #dbc49f; background: #fff8e9; color: #634827; }
.choice-illustration { display: inline-block; width: 40px; height: 40px; margin-right: 8px; vertical-align: middle; border-radius: 8px; background-repeat: no-repeat; }

.study {
  min-height: 100vh;
  padding: 20px 28px 36px;
  background:
    radial-gradient(900px 320px at 10% 0%, #fff6df 0%, transparent 55%),
    linear-gradient(180deg, #fbfaf7 0%, #eef6ef 100%);
}

.bar {
  display: grid;
  grid-template-columns: auto 1fr auto auto;
  gap: 16px;
  align-items: center;
  margin-bottom: 28px;
}

.brand {
  justify-self: end;
  text-align: right;
}

.brand strong {
  display: block;
}

.brand span {
  color: var(--muted);
  font-size: 12px;
}

.exit {
  height: 40px;
  padding: 0 16px;
  border-radius: 999px;
  border: 1.5px solid var(--line);
  background: #fff;
  font-weight: 700;
}

.track {
  display: flex;
  align-items: center;
  gap: 12px;
  color: var(--muted);
  font-size: 14px;
}

.track .progress {
  flex: 1;
  height: 8px;
}

.content {
  max-width: 920px;
  margin: 0 auto;
}

.prompt {
  text-align: center;
  font-size: 32px;
  margin-bottom: 18px;
}

.prompt:focus-visible { outline: 3px solid var(--brand-dark); outline-offset: 4px; }
.foot .next[aria-disabled='true'] { opacity: .65; cursor: wait; }

.prompt span {
  color: var(--orange);
}

.quiz {
  padding: 28px;
}

.quiz-body {
  margin-top: 12px;
}

.spell {
  font-size: 64px;
  font-weight: 850;
  line-height: 1.1;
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
  font-size: 48px;
  font-weight: 850;
}

.meaning-line {
  margin-top: 10px;
  font-size: 22px;
}

.your-answer {
  margin-top: 10px;
  color: var(--danger);
}

.play {
  margin-top: 18px;
  height: 44px;
  padding: 0 18px;
  border-radius: 999px;
  border: 1.5px solid #c9e8da;
  background: #fff;
  color: var(--brand-dark);
  font-weight: 750;
}

.example {
  margin-top: 12px;
}

.write-box {
  display: grid;
  gap: 12px;
  margin-top: 16px;
}

.write-input {
  height: 64px;
  border: 1.5px solid var(--line);
  border-radius: 18px;
  background: #fff;
  text-align: center;
  font-size: 24px;
  padding: 0 16px;
}

.choices {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
  margin-top: 16px;
}

.choice {
  min-height: 72px;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 0 18px;
  border-radius: 18px;
  border: 1.5px solid var(--line);
  background: #fff;
  text-align: left;
  font-size: 18px;
  font-weight: 700;
}

.letter {
  width: 32px;
  height: 32px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  background: var(--brand-soft);
  color: var(--brand-dark);
  font-size: 14px;
}

.right {
  background: #e8f8ee;
  border-color: #9ad7b5;
  color: #15803d;
}

.wrong {
  background: #fdecec;
  border-color: #f0b4b4;
  color: #b91c1c;
}

.foot {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  margin-top: 22px;
  flex-wrap: wrap;
}

.foot .ok {
  color: #15803d;
  font-weight: 750;
}

.foot .bad {
  color: #b91c1c;
  font-weight: 750;
}

.foot .next {
  margin-left: auto;
  height: 44px;
  padding: 0 18px;
  font-size: 15px;
}

.error {
  margin-top: 12px;
  color: var(--danger);
  text-align: center;
}

.empty {
  text-align: center;
  padding: 48px 24px;
}

@media (max-width: 860px) {
  .bar {
    grid-template-columns: auto 1fr auto;
  }

  .bar .tag {
    display: none;
  }

  .choices {
    grid-template-columns: 1fr;
  }
}

.quiz { display:grid;grid-template-columns:minmax(0,1fr) minmax(110px,26%); align-items:center; column-gap:20px; }
.quiz .tag { justify-self:start; }.quiz-body {grid-column:1; }.study-art {grid-column:2; grid-row:1 / 3; width:100%; max-height:165px; object-fit:contain;}
.spell,.meaning { overflow-wrap:anywhere; }
@media(max-width:600px){.quiz{display:block;}.study-art{display:none;}.spell{font-size:clamp(36px,12vw,62px);}}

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
.exit {min-height:44px;border-radius:14px;color:#194942;}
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

.bar {max-width:1060px;margin:0 auto 34px;grid-template-columns:auto minmax(0,1fr) auto;}
.track .progress {background:#cbe6dc;height:10px;}
.track > span {font-weight:700;}
.content {max-width:850px;}
.choice {padding:12px 20px;font-size:20px;min-height:82px;color:var(--ink);}
.choice:enabled:hover {border-color:#17947a;box-shadow:0 4px 0 #aadacb;}
.quiz {padding:28px 36px;min-height:208px;border-radius:26px;}
.quiz-body {margin:0;min-width:0;}
.spell {letter-spacing:-.025em;font-size:clamp(42px,4.6vw,68px);}
.study-art {mix-blend-mode:multiply;}
.play:hover {border-color:var(--brand);}
.foot {padding:14px 18px;border:1px solid #c7dfdb;border-radius:18px;}
.foot.retry {border-color:#eccba2;}
.foot .bad {color:#853d1a;}
.foot .next {min-width:140px;min-height:46px;height:auto;}
.write-box {grid-template-columns:minmax(0,1fr) minmax(0,1fr);}
.write-input {grid-column:1/-1;}
@media (max-width:700px){.study{padding:16px;}.quiz{padding:20px;min-height:145px;} .choices{grid-template-columns:1fr;} .choice{min-height:60px;font-size:17px;} .prompt{font-size:24px;} .bar{margin-bottom:18px;} }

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
.quiz .memory-toggle {background:#fdf6de;color:#714911;border:1px solid #e8ce90;margin:6px}
.quiz .memory-toggle[aria-expanded="true"] {background:#125d4c;color:white;border-color:#125d4c}
.quiz .preview-note {color:#69491e;font-size:14px}
.quiz .study-tools {display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:12px}
.quiz .study-tools:empty {display:none}
.quiz .study-tools .play {margin:0;flex:0 1 auto}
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
