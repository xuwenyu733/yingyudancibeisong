<script setup lang="ts">
import OptionPicker from './OptionPicker.vue';
import { nextTick, onUnmounted, watch } from 'vue';
import { useLearningHub, type HubPanel, type HubQuery } from '../utils/use-learning-hub';
import type { Textbook, TodayTask } from '../types/api';
const props = defineProps<{ plan: TodayTask; books: Textbook[]; mistakes?: number; status: 'loading' | 'ready' | 'failed' }>();
const emit = defineEmits<{ (event: 'start', query: HubQuery): void; (event: 'retry'): void }>();
const { active, title, actions, book, unit, bookIndex, unitIndex, bookLabels, unitLabels,
  search, group, groupLabels, remaining, nextCount, test, canTest, testLabel, due, wrong,
  reviewLeft, batch, error, loading, cover, revealed, show, pickBook, pickUnit, pickGroup,
  flip, load, clear, launch } = useLearningHub(props, query => emit('start', query));
watch(() => [active.value, unit.value?.id, unit.value?.learnedCount, props.plan.child?.id], () => void load(), { flush: 'sync' });
onUnmounted(clear);
function toggle(panel: HubPanel) {
  if (active.value === panel) active.value = undefined;
  else {
    show(panel);
    void nextTick(() => {
      if (active.value !== panel) return;
      // Opening a card should also expose its controls, even on a short screen.
      // #ifdef H5
      const hub = document.getElementById('learning-hub');
      const top = hub?.querySelector('.hub-content')?.getBoundingClientRect().top;
      if (top !== undefined && top + 335 > window.innerHeight - 70) {
        hub?.scrollIntoView({block:'start'});
      }
      // #endif
      // #ifndef H5
      uni.pageScrollTo({selector:'#hub-anchor', duration:0});
      // #endif
    });
  }
}
defineExpose({ show });
</script>

<template>
  <view id="learning-hub" class="learning-hub" aria-label="复习与单元测试">
    <view class="hub-actions">
      <button v-for="item in actions" :key="item.id" class="hub-card"
        :class="[item.id, { chosen: active === item.id }]" :aria-expanded="active === item.id" @click="toggle(item.id)">
        <view class="hub-symbol"><image class="hub-icon" mode="aspectFit" aria-hidden="true" :src="'/static/illustrations/learn-' + item.id + '.svg'" /></view>
        <view class="hub-info"><text class="hub-name">{{ item.name }}</text><text class="hub-note">{{ item.note }}</text></view>
      </button>
    </view>
    <view v-if="active" class="card hub-content">
      <view class="hub-head">
        <text class="hub-title">{{ title }}</text>
        <button class="hub-link" @click="active = undefined">收起 ↑</button>
      </view>
      <view v-if="active === 'learned' && (due || wrong)" class="hub-shortcuts">
        <button v-if="due" class="hub-action" @click="launch('due')">复习今天到期的 {{ due }} 词</button>
        <button v-if="wrong" class="hub-action pale" @click="launch('mistakes')">只练错词（{{ wrong }} 词）</button>
      </view>
      <view v-if="status === 'loading'" class="hub-tip" role="status">正在整理词书…</view>
      <view v-else-if="status === 'failed'" class="hub-tip" role="status">
        词书暂时没加载出来。<button class="hub-link" @click="emit('retry')">重新加载</button>
      </view>
      <template v-else>
        <input v-if="active === 'units'" class="hub-search" type="text" aria-label="搜索词书或单元" placeholder="搜索词书、出版社或单元" v-model="search" />
        <view v-if="!book" class="hub-tip" role="status">{{ search ? '没有找到，换个关键词试试。' : active === 'units' || active === 'unitTest' ? '这本词书暂时没有单元。' : '还没有学过的单词。先完成上面的新词任务，再来这里练习吧。' }}</view>
        <template v-else>
          <view class="hub-selects">
            <view class="hub-field"><text>词书</text>
              <OptionPicker label="选择复习词书" :range="bookLabels" :value="bookIndex" @change="pickBook(Number($event.detail.value))">
                <view class="hub-selected">▾ {{ bookLabels[bookIndex] }}</view>
              </OptionPicker>
            </view>
            <view v-if="unit" class="hub-field"><text>单元</text>
              <OptionPicker label="选择单元" :range="unitLabels" :value="unitIndex" @change="pickUnit(Number($event.detail.value))">
                <view class="hub-selected">▾ {{ unitLabels[unitIndex] }}</view>
              </OptionPicker>
            </view>
            <view v-if="groupLabels.length > 1" class="hub-field"><text>词组</text>
              <OptionPicker label="选择词组" :range="groupLabels" :value="group" @change="pickGroup(Number($event.detail.value))">
                <view class="hub-selected">▾ {{ groupLabels[group] }}</view>
              </OptionPicker>
            </view>
          </view>
          <view v-if="!unit" class="hub-tip">这本词书还没有单元，换一本试试。</view>
          <template v-else-if="active === 'units' || active === 'unitTest'">
            <view v-if="active === 'unitTest'" class="hub-tip">
              <text v-if="test?.status === 'done'">已完成 · 答对 {{ test.correct }} / {{ test.total }} 题。可以回看成绩和练习错词。</text>
              <text v-else-if="test?.status === 'started'">这次测试还没交卷。继续作答，交卷后可以查看成绩。</text>
              <text v-else-if="canTest">看中文写英文，{{ unit.wordCount > 40 ? '从本单元 ' + unit.wordCount + ' 个词中抽取 40 题' : '共 ' + unit.wordCount + ' 题' }}。每个单元只交卷一次，交卷后看答案。</text>
              <text v-else>学完这个单元就能测试。还剩 {{ remaining }} 个新词。</text>
            </view>
            <view v-else class="hub-tip">本单元已学 {{ unit.learnedCount || 0 }} / {{ unit.wordCount }} 词。这里只选本次练习，不会更换家长设置的教材。</view>
            <view class="hub-shortcuts">
              <button v-if="active === 'unitTest' && canTest" class="hub-action" @click="launch('unitTest')">{{ testLabel }}</button>
              <button v-else-if="nextCount" class="hub-action" @click="launch('units')">学习本单元 {{ nextCount }} 个新词</button>
              <button v-if="active === 'units' && canTest" class="hub-action pale" @click="show('unitTest', unit.id)">{{ test?.status === 'done' ? '查看单元成绩' : '去单元测试' }}</button>
              <button v-if="unit.learnedCount" class="hub-action pale" @click="show('learned', unit.id)">复习本单元</button>
            </view>
            <view v-if="remaining && !nextCount && !test" class="hub-tip">今天的新词目标已完成，明天再学吧。</view>
          </template>
          <view v-else-if="loading" class="hub-tip" role="status">正在读取学过的词…</view>
          <view v-else-if="error" class="hub-tip" role="alert">{{ error }}<button class="hub-link" @click="load">重试</button></view>
          <view v-else-if="!batch.length" class="hub-tip">这个单元暂时没有学过的词，换个单元试试。</view>
          <template v-else>
            <view class="hub-tip" v-if="active !== 'learned'">{{ active === 'dictation' ? '先听发音，再用键盘写出英文。' : '先听发音，再按顺序点字母。点错了可以撤回。' }}可以多听几遍。</view>
            <view class="hub-shortcuts">
              <button class="hub-action" @click="launch(active)">{{ active === 'learned' ? '开始复习' : active === 'dictation' ? '开始听写' : '开始拼词' }} · {{ batch.length }} 个词</button>
              <button v-if="active === 'learned'" class="hub-link" :aria-pressed="cover" @click="cover = !cover; revealed = []">{{ cover ? '显示全部释义' : '遮住中文，试试自己想' }}</button>
            </view>
            <view class="hub-tip" v-if="batch.length > reviewLeft">今天还可计入 {{ reviewLeft }} 个复习词，其余只作巩固，不重复发积分。</view>
            <view v-if="active === 'learned'" class="hub-words">
              <button v-for="item in batch" :key="item.id" class="hub-word"
                :disabled="!cover" :aria-pressed="!cover || revealed.includes(item.id)" @click="flip(item.id)">
                <text class="hub-english">{{ item.spelling }}</text>
                <text>{{ cover && !revealed.includes(item.id) ? '点一下看中文' : item.meaning }}</text>
              </button>
            </view>
          </template>
        </template>
      </template>
    </view>
  </view>
</template>

<style scoped src="../../../packages/design-system/learning-hub.css"></style>
