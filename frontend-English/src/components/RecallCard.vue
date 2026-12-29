<script setup lang="ts">
import { nextTick, watch } from 'vue'
import { optionName, useRecallRound, type RecallMode, type RecallWord } from '../utils/recall-round'

const props = defineProps<{ word: RecallWord; active: boolean; notice: string }>()
const emit = defineEmits<{ (event: 'toggle', active: boolean): void; (event: 'listen', example: boolean): void }>()
const { spelling, phrase, mode, letters, picks, ordered, atEnd, guess, solved, message, begin, choose, pick, undo } =
  useRecallRound(() => props.word)

function launch(next: RecallMode) {
  begin(next)
  emit('toggle', true)
}

watch(() => props.active, async active => {
  await nextTick()
  if (typeof document !== 'undefined') {
    const el = document.querySelector<HTMLElement>(active ? '.recall-heading' :
      (letters.value ? '.recall-spelling' : '.recall-phrase'))
    el?.focus?.({ preventScroll: true })
    el?.scrollIntoView?.({ block: 'nearest' })
  }
})
</script>
<template>
  <div v-if="spelling || phrase" class="recall">
    <div v-if="!active" class="recall-actions">
      <span class="recall-caption">选练 · 不计分</span>
      <button type="button" v-if="spelling" class="recall-btn recall-spelling" @click="launch('letters')">补全拼写</button>
      <button type="button" v-if="phrase" class="recall-btn recall-phrase" @click="launch('phrase')">还原例句</button>
    </div>
    <div v-else class="recall-panel" @keydown.esc.prevent.stop="emit('toggle', false)">
      <div class="recall-header">
        <span class="recall-caption">选练 · 不计分</span>
        <button type="button" v-if="letters || word.exampleAudioUrl" class="recall-btn recall-play" @click="emit('listen', !letters)">{{ letters ? '听单词' : '听原句' }}</button>
      </div>
      <div class="recall-heading" role="heading" aria-level="2" tabindex="-1">
        {{ letters ? '补上空缺的部分' : '按原句顺序点选' }}
      </div>
      <span v-if="notice" class="recall-audio" role="status">{{ notice }}</span>
      <div v-if="letters && spelling">
        <div class="recall-meaning">{{ word.meaning }}</div>
        <div class="recall-board recall-word" lang="en" :class="{ 'is-done': solved }">
          <span v-if="solved">{{ word.spelling }}</span>
          <span v-else>{{ spelling.before }}<span class="recall-gap" aria-label="空缺">＿</span>{{ spelling.after }}</span>
        </div>
        <div class="recall-options">
          <button type="button" v-for="option in spelling.options" :key="option" class="recall-btn recall-part"
            :aria-pressed="guess === option" :aria-disabled="solved"
            :class="{ 'is-right': solved && option === guess, 'is-wrong': !solved && option === guess }"
            @click="choose(option)">
            <span v-if="option === guess" aria-hidden="true">{{ solved ? '✓ ' : '↻ ' }}</span>{{ optionName(option) }}
          </button>
        </div>
      </div>
      <div v-else-if="phrase">
        <div class="recall-meaning">{{ phrase.hint }}</div>
        <div class="recall-board" :class="{ 'is-done': solved }" aria-live="polite">
          <span v-if="solved" lang="en">{{ phrase.sentence }}</span>
          <span v-else-if="ordered.length" lang="en">{{ ordered.join(' ') }}</span>
          <span v-else class="recall-placeholder">选中的片段会排在这里</span>
        </div>
        <div class="recall-options">
          <button type="button" v-for="i in phrase.order" :key="i" class="recall-btn recall-part" lang="en"
            :class="{ 'is-used': picks.includes(i) }" :aria-disabled="picks.includes(i)"
            :aria-pressed="picks.includes(i)" @click="pick(i)">{{ phrase.pieces[i] }}</button>
        </div>
        <div v-if="!solved" class="recall-edit">
          <span class="recall-caption">{{ picks.length }} / {{ phrase.pieces.length }}</span>
          <button type="button" class="recall-btn" :disabled="!picks.length" @click="undo">{{ atEnd ? '从不同处重排' : '撤回一片' }}</button>
        </div>
      </div>
      <div class="recall-note" role="status" aria-live="polite">
        <span v-if="solved && letters" class="recall-ok">补对啦！</span>{{ message }}
      </div>
      <div class="recall-footer">
        <button type="button" v-if="solved" class="recall-btn" @click="begin(mode)">再来一次</button>
        <button type="button" class="recall-btn recall-done" @click="emit('toggle', false)">返回本题</button>
      </div>
    </div>
  </div>
</template>
<style scoped src="../../../packages/design-system/recall-round.css"></style>
