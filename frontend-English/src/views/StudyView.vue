<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { usePractice } from '../utils/use-practice'

const route = useRoute()
const router = useRouter()
const review = route.query.mode === 'review'
let complete = false
const practice = usePractice((result) => {
  complete = true
  const { correct, total, earnedPoints, balance, learned, reviewed, retryWords } = result
  void router.replace({ path: '/result', query: { correct, total, earned: earnedPoints, balance, learned, reviewed, retryWords, mode: review ? 'review' : 'normal' } })
})
const { draft, word, currentStep, typed, title, exercise, prompt, options, expected, error, loading, saving, saveFailed, storageFailed, spellingHint, cloze, expression, wrongHint, choose, next, replay, useReading, picture, persist } = practice
const letters = ['A', 'B', 'C', 'D']

function onKey(event: KeyboardEvent) {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.isComposing || exercise.value === 'write' || draft.value?.picked || (event.target as HTMLElement)?.matches('input, button, textarea')) return
  const option = options.value[Number(event.key) - 1]
  if (option) choose(option)
}
onMounted(() => {
  window.addEventListener('keydown', onKey)
  void practice.load({ mode: review ? 'review' : 'normal', unitId: typeof route.query.unitId === 'string' ? route.query.unitId : undefined, focus: route.query.focus === 'today' ? 'today' : undefined })
})
onBeforeRouteLeave(() => complete || (!saving.value && (!storageFailed.value || window.confirm('本浏览器无法保存本组进度。确定离开？'))))
onUnmounted(() => { window.removeEventListener('keydown', onKey); practice.dispose() })
function back() { void router.push(review ? '/wrong' : '/home') }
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
      <div v-if="loading" class="card" role="status">正在加载本组练习…</div>
      <div v-else-if="!word || !draft" class="card">{{ error || '这一组暂时没有单词' }} <button v-if="error" class="btn line" @click="practice.reload">重试</button></div>
      <template v-else>
        <h1 class="prompt">{{ currentStep?.retry ? '再试一次 · ' : '' }}{{ prompt }}</h1>
        <div class="card quiz">
          <div class="quiz-body"><div>
            <div v-if="draft.picked || exercise === 'read'" class="spell">{{ word.spelling }}</div>
            <div v-else-if="exercise === 'listen'" class="spell ghost">🔊</div>
            <div v-else class="meaning">{{ word.meaning }}</div>
            <p v-if="draft.picked" class="meaning-line">{{ word.meaning }}</p>
            <p v-if="draft.picked" class="muted example">{{ word.example }}</p>
            <p v-else-if="cloze || spellingHint" class="muted">{{ cloze || '以 ' + spellingHint + ' 开头' }}</p>
            <button v-if="draft.picked || exercise === 'listen' || exercise === 'read'" class="play" type="button" @click="replay">听发音</button>
            <p v-if="expression" class="muted">{{ expression }}</p>
            <button v-if="exercise === 'listen' && !draft.picked" class="play" type="button" @click="useReading">音频播不了？看词作答</button>
          </div></div>
          <img class="study-art" src="/illustrations/study-card.webp" alt="" />
        </div>
        <form v-if="exercise === 'write' && !draft.picked" class="write-box" @submit.prevent="choose(typed)">
          <input v-model="typed" @input="persist" type="text" class="write-input" aria-label="英文拼写" maxlength="200" autocapitalize="off" spellcheck="false" autocomplete="off" placeholder="输入英文单词" />
          <button class="btn" type="submit" :disabled="!typed.trim()">提交</button>
        </form>
        <div v-else-if="options.length" class="choices">
          <button v-for="(option, i) in options" :key="option" class="choice" :class="draft.picked ? (option === expected ? 'right' : option === draft.picked ? 'wrong' : '') : ''" :disabled="!!draft.picked" @click="choose(option)">
            <span class="letter">{{ letters[i] }}</span><span><span v-if="picture(option)" aria-hidden="true">{{ picture(option) }} </span>{{ option }}</span>
          </button>
        </div>
        <footer v-if="draft.picked" class="foot" aria-live="polite">
          <div :class="draft.correct ? 'ok' : 'bad'">{{ draft.correct ? '答对了' : wrongHint }}</div>
          <button class="btn next" type="button" :disabled="saving" @click="next">{{ saving ? '保存中…' : saveFailed ? '重试保存' : draft.cursor + 1 === draft.steps.length ? '完成练习' : '下一题' }}</button>
        </footer>
        <p v-if="error" class="error" role="status">{{ error }} · {{ storageFailed ? '请留在本页重试' : '本组答案保存在这台设备' }}</p>
      </template>
    </section>
  </div>
</template>

<style scoped>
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

</style>
