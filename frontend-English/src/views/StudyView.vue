<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { courseRoomActivity, isCourseId } from '../utils/course-packs';
import { readPracticeRecap } from '../utils/practice-storage';
import { usePractice } from '../utils/use-practice'

const route = useRoute()
const router = useRouter()
const review = route.query.mode === 'review'
let complete = false
let focusResult = false
const promptHeading = ref<HTMLHeadingElement | null>(null)
const nextButton = ref<HTMLButtonElement | null>(null)
const spellingInput = ref<HTMLInputElement | null>(null)
const retestUnavailable = ref(false)
const practice = usePractice((result, recap, alreadyCompleted) => {
  complete = true
  const { correct, total, earnedPoints, balance, learned, reviewed, retryWords } = result
  const days = result.assessmentDays ?? (result.assessment ? 7 : undefined)
  const course = route.query.course
  const activity = recap ? recap.roomActivity : courseRoomActivity(draft.value?.words ?? [], days, isCourseId(course) ? course : undefined)
  void router.replace({ path: '/result', state: { focusStudyResult: focusResult && document.activeElement === nextButton.value }, query: { receipt:recap?.sessionId, alreadyCompleted: alreadyCompleted ? '1' : undefined, correct, total, earned: earnedPoints, balance, learned, reviewed, retryWords, mode: result.mode, assessment: result.assessment ? '1' : undefined, days, independent: result.independentCorrect, outside: result.outsideWindow, uncredited: result.uncreditedAnswers, activity } })
})
const { draft, word, currentStep, typed, title, exercise, prompt, options, expected, error, audioNotice, loading, saving, saveFailed, storageFailed, spellingHint, cloze, expression, answerFeedback, typedExercise, listeningReady, assessment, canShowHint, pictureStyle, choose, next, replay, replayExample, useReading, showHint, picture, persist } = practice
const letters = ['A', 'B', 'C', 'D']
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

function onKey(event: KeyboardEvent) {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.isComposing || typedExercise.value || draft.value?.picked || (event.target as HTMLElement)?.matches('input, button, textarea')) return
  const option = options.value[Number(event.key) - 1]
  if (option) void answer(option, true)
}
function onStudyStorage(event: StorageEvent) {
  practice.checkAudioProfile()
  if (event.key?.startsWith('wq-practice-recap-v1:')) practice.checkSettled()
}
onMounted(() => {
  window.addEventListener('keydown', onKey)
  window.addEventListener('online', practice.resumePending)
  window.addEventListener('storage', onStudyStorage)
  window.addEventListener('focus', practice.checkAudioProfile)
  window.addEventListener('beforeunload', beforeUnload)
  const focus = route.query.focus
  const course = route.query.course
  const retest = route.query.retestReceipt
  const wordIds = retest === undefined ? undefined : readPracticeRecap(typeof retest === 'string' ? retest : '')?.wrongs.map(item => item.wordId)
  if ((retest !== undefined || route.query.retest === '1') && !wordIds?.length) { retestUnavailable.value = true; return }
  void practice.load({ mode: review ? 'review' : 'normal', unitId: typeof route.query.unitId === 'string' ? route.query.unitId : undefined, focus: focus === 'recall' || focus === 'recall30' || focus === 'today' ? focus : undefined, wordIds }, isCourseId(course) ? course : undefined)
})
onBeforeRouteLeave(() => complete || (!saving.value && (!unsaved() || window.confirm('这组答案还在当前页面，离开后可能丢失。确定离开？'))))
onUnmounted(() => { window.removeEventListener('keydown', onKey); window.removeEventListener('online', practice.resumePending); window.removeEventListener('storage', onStudyStorage); window.removeEventListener('focus', practice.checkAudioProfile); window.removeEventListener('beforeunload', beforeUnload); practice.dispose() })
function back() { void router.push(review && route.query.focus !== 'today' ? '/wrong' : '/home') }
</script>

<template>
  <div class="study">
    <header class="bar">
      <button class="exit" :disabled="saving" type="button" @click="back">← 返回</button>
      <div v-if="draft" class="track">
        <div class="progress"><span :style="{ width: Math.round(draft.cursor / draft.steps.length * 100) + '%' }" /></div>
        <span>第 {{ draft.cursor + 1 }} / {{ draft.steps.length }} 题</span>
      </div>
      <span class="tag">{{ title }}</span>
    </header>
    <section class="content">
      <aside v-if="draft && storageFailed" class="card unsaved-note" role="alert">
        <div>这组进度暂时没保存。答案还在当前页面，可以重新保存。离开后可能丢失。</div>
        <button class="btn line" type="button" @click="persist">重新保存进度</button>
      </aside>
      <div v-if="retestUnavailable" class="card" role="status">当前档案没有这组错词记录。<button class="btn line" type="button" @click="router.push('/wrong')">回到复习小站</button></div>
      <div v-else-if="loading" class="card" role="status">正在加载本组练习…</div>
      <div v-else-if="!word || !draft" class="card">{{ error || '这一组暂时没有单词' }} <button v-if="error" class="btn line" @click="practice.reload">重试</button></div>
      <template v-else>
        <h1 ref="promptHeading" class="prompt" tabindex="-1" :aria-label="'第 ' + (draft.cursor + 1) + ' / ' + draft.steps.length + ' 题。' + (currentStep?.retry ? '再试一次。' : '') + prompt">{{ currentStep?.retry ? '再试一次 · ' : '' }}{{ prompt }}</h1>
        <div class="card quiz">
          <div class="quiz-body"><div>
            <div v-if="(draft.picked && !assessment) || exercise === 'read'" class="spell">{{ word.spelling }}</div>
            <div v-else-if="exercise === 'listen'" class="spell ghost">🔊</div>
            <div v-else-if="exercise !== 'context'" class="meaning">{{ word.meaning }}</div>
            <p v-if="draft.picked && !assessment" class="meaning-line">{{ word.meaning }}</p>
            <p v-if="draft.picked && !assessment" class="muted example">{{ word.example }}</p>
            <p v-else-if="cloze || spellingHint" class="muted">{{ cloze || '以 ' + spellingHint + ' 开头' }}</p>
            <button v-if="(draft.picked && !assessment) || exercise === 'listen' || exercise === 'read'" class="play" type="button" @click="replay">听发音</button>
            <p v-if="!assessment && expression" class="muted">{{ expression }}</p>
            <button v-if="canShowHint" class="play" type="button" @click="showQuestionHelp($event, showHint, true)">看首字母提示</button>
            <button v-if="!assessment && draft.picked && word.exampleAudioUrl" class="play" type="button" @click="replayExample">听例句</button>
            <button v-if="exercise === 'listen' && !draft.picked" class="play" type="button" @click="showQuestionHelp($event, useReading)">音频播不了？看词作答</button>
            <p class="muted audio-notice" role="status" aria-live="polite" aria-atomic="true">{{ audioNotice }}</p>
          </div></div>
          <img class="study-art" src="/illustrations/study-card.webp" alt="" />
        </div>
        <form v-if="typedExercise && !draft.picked" class="write-box" @submit.prevent="answer(typed, true)">
          <input ref="spellingInput" v-model="typed" @input="persist" type="text" class="write-input" aria-label="英文拼写" maxlength="200" autocapitalize="off" spellcheck="false" autocomplete="off" placeholder="输入英文单词" />
          <button class="btn" type="submit" :disabled="!typed.trim()" @click.prevent="answer(typed, $event.detail === 0)">提交</button>
          <button class="btn line" type="button" @click="answer('—', $event.detail === 0)">我想不起来</button>
        </form>
        <div v-else-if="options.length" class="choices">
          <button v-for="(option, i) in options" :key="option" class="choice" :class="draft.picked && !assessment ? (option === expected ? 'right' : option === draft.picked ? 'wrong' : '') : ''"  :disabled="!!draft.picked || !listeningReady" @click="answer(option, $event.detail === 0)">
            <span class="letter">{{ letters[i] }}</span><span><span v-if="pictureStyle(option)" class="choice-illustration" :style="pictureStyle(option)" aria-hidden="true" /><span v-else-if="picture(option)" aria-hidden="true">{{ picture(option) }} </span>{{ option }}</span>
          </button>
        </div>
        <footer v-if="draft.picked" class="foot">
          <div id="question-feedback" role="status" :class="assessment ? 'muted' : draft.correct ? 'ok' : 'bad'">{{ answerFeedback }}</div>
          <button ref="nextButton" class="btn next" type="button" :aria-disabled="saving" aria-describedby="question-feedback" @click="advance">{{ saving ? '保存中…' : draft.settlementUnconfirmed ? '查看已提交的结果' : saveFailed ? '重试保存' : draft.cursor + 1 === draft.steps.length ? '完成练习' : '下一题' }}</button>
        </footer>
        <p v-if="error" class="error" role="status">{{ error }}</p>
      </template>
    </section>
  </div>
</template>

<style scoped>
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

.spell.ghost {
  color: #9ab0a4;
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
.audio-notice:not(:empty) { margin-top: 8px; }
</style>
