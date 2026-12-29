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
  // #ifdef H5
  if (typeof document !== 'undefined') {
    const el = document.querySelector<HTMLElement>(active ? '.recall-heading' :
      (letters.value ? '.recall-spelling' : '.recall-phrase'))
    el?.focus?.({ preventScroll: true })
    el?.scrollIntoView?.({ block: 'nearest' })
  }
  // #endif
  // #ifndef H5
  if (active) uni.pageScrollTo({ scrollTop: 0, duration: 0 })
  else uni.pageScrollTo({ selector: '.recall-actions', duration: 0 })
  // #endif
})
</script>
<template>
  <view v-if="spelling || phrase" class="recall">
    <view v-if="!active" class="recall-actions">
      <text class="recall-caption">选练 · 不计分</text>
      <button v-if="spelling" class="recall-btn recall-spelling" @click="launch('letters')">补全拼写</button>
      <button v-if="phrase" class="recall-btn recall-phrase" @click="launch('phrase')">还原例句</button>
    </view>
    <view v-else class="recall-panel">
      <view class="recall-header">
        <text class="recall-caption">选练 · 不计分</text>
        <button v-if="letters || word.exampleAudioUrl" class="recall-btn recall-play" @click="emit('listen', !letters)">{{ letters ? '听单词' : '听原句' }}</button>
      </view>
      <view class="recall-heading" role="heading" aria-level="2" tabindex="-1">
        {{ letters ? '补上空缺的部分' : '按原句顺序点选' }}
      </view>
      <text v-if="notice" class="recall-audio" role="status">{{ notice }}</text>
      <view v-if="letters && spelling">
        <view class="recall-meaning">{{ word.meaning }}</view>
        <view class="recall-board recall-word" lang="en" :class="{ 'is-done': solved }">
          <text v-if="solved">{{ word.spelling }}</text>
          <text v-else>{{ spelling.before }}<text class="recall-gap" aria-label="空缺">＿</text>{{ spelling.after }}</text>
        </view>
        <view class="recall-options">
          <button v-for="option in spelling.options" :key="option" class="recall-btn recall-part"
            :aria-pressed="guess === option" :aria-disabled="solved"
            :class="{ 'is-right': solved && option === guess, 'is-wrong': !solved && option === guess }"
            @click="choose(option)">
            <text v-if="option === guess" aria-hidden="true">{{ solved ? '✓ ' : '↻ ' }}</text>{{ optionName(option) }}
          </button>
        </view>
      </view>
      <view v-else-if="phrase">
        <view class="recall-meaning">{{ phrase.hint }}</view>
        <view class="recall-board" :class="{ 'is-done': solved }" aria-live="polite">
          <text v-if="solved" lang="en">{{ phrase.sentence }}</text>
          <text v-else-if="ordered.length" lang="en">{{ ordered.join(' ') }}</text>
          <text v-else class="recall-placeholder">选中的片段会排在这里</text>
        </view>
        <view class="recall-options">
          <button v-for="i in phrase.order" :key="i" class="recall-btn recall-part" lang="en"
            :class="{ 'is-used': picks.includes(i) }" :aria-disabled="picks.includes(i)"
            :aria-pressed="picks.includes(i)" @click="pick(i)">{{ phrase.pieces[i] }}</button>
        </view>
        <view v-if="!solved" class="recall-edit">
          <text class="recall-caption">{{ picks.length }} / {{ phrase.pieces.length }}</text>
          <button class="recall-btn" :disabled="!picks.length" @click="undo">{{ atEnd ? '从不同处重排' : '撤回一片' }}</button>
        </view>
      </view>
      <view class="recall-note" role="status" aria-live="polite">
        <text v-if="solved && letters" class="recall-ok">补对啦！</text>{{ message }}
      </view>
      <view class="recall-footer">
        <button v-if="solved" class="recall-btn" @click="begin(mode)">再来一次</button>
        <button class="recall-btn recall-done" @click="emit('toggle', false)">返回本题</button>
      </view>
    </view>
  </view>
</template>
<style scoped src="../../../packages/design-system/recall-round.css"></style>
