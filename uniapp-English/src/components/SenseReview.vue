<script setup lang="ts">
import { computed, ref } from 'vue'
import { contrast, contrastQuestion } from '../utils/sense-review'
const props = defineProps<{ word: { id?: string; spelling: string; meaning: string } }>()
const note = computed(() => contrast(props.word))
const check = computed(() => contrastQuestion(props.word))
const opened = ref(false),
  reply = ref('')
</script>
<template>
  <view v-if="note" class="compare-card">
    <button class="compare-toggle" :aria-expanded="opened" @click="opened = !opened">
      {{ opened ? '收起辨析' : '辨一辨 · 不计分' }}
    </button>
    <view v-if="opened">
      <view v-if="check">
        <view>{{ check.prompt }}</view>
        <button v-for="choice in check.options" :key="choice" class="compare-option" @click="reply = choice">
          {{ choice }}
        </button>
        <view v-if="reply" role="status">{{
          reply === check.answer ? '答对了！' : '换个意思试试，再看看下面的例子。'
        }}</view>
      </view>
      <view>{{ note }}</view>
    </view>
  </view>
</template>
<style scoped>
.compare-card {
  max-width: 36em;
  margin: 6px auto;
  color: var(--text, #234d46);
  font-size: 15px;
  line-height: 1.7;
  text-align: left;
  overflow-wrap: anywhere;
}
.compare-option,
.compare-toggle {
  font-size: 14px;
  color: #07594c;
  background: #e9f6f0;
  display: inline-flex;
  align-items: center;
  border: 1px solid #bfdfd0;
  line-height: 1.4;
  border-radius: 14px;
  padding: 7px 12px;
  min-height: 40px;
  margin: 4px 6px 4px 0;
}
</style>
