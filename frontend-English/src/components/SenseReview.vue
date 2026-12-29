<script setup lang="ts">
import { computed, ref, nextTick } from 'vue'
import { comparisonFocusAfterRender } from '../utils/dialog-focus'
import { contrast, contrastChecks } from '../utils/sense-review'

const props = defineProps<{ word: { id?: string; spelling: string; meaning: string; audioUrl?: string } }>()
const note = computed(() => contrast(props.word))
const checks = computed(() => contrastChecks(props.word))
// Keep these optional, ungraded attempts only for the lifetime of this card.
const opened = ref(false)
const position = ref(0)
const replies = ref<string[][]>([])
const check = computed(() => checks.value[position.value])
const attempts = computed(() => replies.value[position.value] ?? [])
const choice = computed(() => attempts.value[attempts.value.length - 1])
const solved = computed(() => !!choice.value && choice.value === check.value?.answer)
const firstTry = computed(() => checks.value.filter((q, i) => replies.value[i]?.[0] === q.answer).length)

function answer(option: string) {
  if (solved.value || choice.value === option || !check.value?.options.includes(option)) return
  replies.value[position.value] = [...attempts.value, option]
}
function advance() {
  if (!solved.value || position.value + 1 >= checks.value.length) return
  const focus = comparisonFocusAfterRender()
  position.value++
  if (focus) void nextTick(focus)
}
</script>
<template>
  <div v-if="note" class="compare-card">
    <button type="button" class="compare-toggle" :aria-expanded="opened" @click="opened = !opened">
      {{ opened ? '收起辨析' : '辨一辨 · 不计分' }}
    </button>
    <div v-if="opened" class="comparison">
      <div v-if="check">
        <div v-if="checks.length > 1" class="step">辨析 {{ position + 1 }} / {{ checks.length }}</div>
        <div class="question" tabindex="-1" role="heading" aria-level="3" aria-live="polite">{{ check.prompt }}</div>
        <div class="options">
          <button type="button"
            v-for="option in check.options" :key="option" class="compare-option"
            :class="{ correct: solved && choice === option, retry: !solved && choice === option }"
            :aria-pressed="choice === option" :aria-disabled="solved" @click="answer(option)"
          ><span v-if="choice === option" aria-hidden="true">{{ solved ? '✓ ' : '↻ ' }}</span>{{ option }}</button>
        </div>
        <div class="explanation" role="status" aria-live="polite">
          <span v-if="choice">{{ solved ? (attempts.length === 1 ? '答对了！' : '这次改对了！') : '再试一次。' }}{{ check.explanation }}</span>
          <div v-if="solved && position + 1 === checks.length && checks.length > 1" class="step">
            首次答对 {{ firstTry }} 题 · 改对 {{ checks.length - firstTry }} 题
          </div>
        </div>
        <button type="button" v-if="solved && position + 1 < checks.length" class="compare-toggle continue" @click="advance">换个例子试试</button>
      </div>
      <div v-if="!check || (solved && position + 1 === checks.length)" class="compare-note">{{ note }}</div>
    </div>
  </div>
</template>
<style scoped>
.compare-card {
  width: 100%;
  min-width: 0;
  max-width: 36em;
  margin: 6px auto;
  color: var(--text, #234d46);
  font-size: 15px;
  line-height: 1.65;
  text-align: left;
  overflow-wrap: anywhere;
}
.comparison {
  padding: 12px 14px;
  background: #f5fbf6;
  color: #193e39;
  border-radius: 16px;
  border: 1px solid #cce6d9;
}
.step { font-size: 14px; font-weight: 650; color: #366956; }
.question { font-weight: 650; scroll-margin-block: 16px; }
.question:focus-visible { outline: 2px solid #a85c14; outline-offset: 3px; border-radius: 4px; }
.options { display: flex; gap: 8px; flex-wrap: wrap; margin: 8px 0; }
.compare-option,
.compare-toggle {
  box-sizing: border-box;
  max-width: 100%;
  font-size: 15px;
  color: #07594c;
  background: #e9f6f0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #afdbcb;
  line-height: 1.5;
  border-radius: 13px;
  padding: 8px 12px;
  min-height: 44px;
  margin: 4px 0;
  white-space: normal;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.compare-option { background: #fff; flex: 1 1 7.5em; margin: 0; }
.compare-option.correct, .compare-toggle.continue { background: #116c56; border-color: #116c56; color: white; }
.compare-option.retry { background: #fff4df; color: #814818; border-color: #e2ac66; }
.compare-option:focus-visible, .compare-toggle:focus-visible { outline: 3px solid #a85c14; outline-offset: 2px; }
.compare-note { color: #36554b; }
.explanation + .continue, .explanation .step { margin-top: 8px; }
</style>
