<script setup lang="ts">
import OptionPicker from './OptionPicker.vue';
import { onHide, onShow } from '@dcloudio/uni-app';
import { nextTick, onMounted, onUnmounted, watch } from 'vue';
import { useLearningHub, type HubPanel, type HubQuery } from '../utils/use-learning-hub';
import type { Textbook, TodayTask } from '../types/api';
import type { PracticeReturn } from '../utils/practice-storage';
const props = defineProps<{ plan: TodayTask; books: Textbook[]; drafts?: PracticeReturn[]; mistakes?: number; mistakesFailed?:boolean; status: 'loading' | 'ready' | 'failed' }>();
const emit = defineEmits<{ (event: 'start', query: HubQuery): void; (event: 'resume', draft: PracticeReturn): void; (event: 'retry'): void; (event:'retryMistakes'):void }>();
const {missingOpen,picking,previousSelection,selectedCards,clearSelected,undoSelection,cardsNotice,retryCards,recheckCards,lookup,matches,chosen,located,selectWord,locate,selectedReview,pickNotice,excluded,lastMissed,absent,showStorage,cacheNote,cardPack, packLabel, packRetry, prepareCards, reconnectCards, active, title, actions, book, unit, bookIndex, unitIndex, bookLabels, unitLabels,
  search, group, groupLabels, remaining, nextCount, test, canTest, testLabel, testJumps, due, wrong, dueLabel, wrongLabel,
  dueDraft, wrongDraft, unitDraft, drillLabel,
  reviewLeft, batch, error, loading, cover, revealed, show, pickBook, pickUnit, pickGroup,
  flip, load, clear, launch, reverse, toggleCover, hidden, cardDue, cardSound, voice, feedback, stopCardVoice,
  slowCards, cardAudioAvailable, toggleCardSpeed,
  exampleId, exampleParts, toggleExample, feedbackFor,
  eligible, trail, target, choices, collected, missed, found, clue, startTrail, endTrail, chooseMeaning, nextTreasure } = useLearningHub(props, query => emit('start', query), draft => emit('resume', draft));
// #ifdef H5
watch([() => trail.value.length, () => target.value?.id, found], async ([size], [was]) => {
  if ((!size && !was) || !document.querySelector('.learning-hub button:focus-visible, .learning-hub uni-button:focus-visible')) return;
  await nextTick();
  const button = document.querySelector<HTMLElement>(size
    ? '.treasure .trail-next, .treasure .trail-option, .treasure .hub-shortcuts button, .treasure .hub-shortcuts uni-button'
    : '.trail-open');
  button?.focus();
});
// #endif
watch(exampleId, async id => {
  if (!id) return;
  await nextTick();
  if (exampleId.value !== id) return;
  // #ifdef H5
  const card = document.querySelector<HTMLElement>('.learning-hub .recall-card.example-open');
  if (!card) return;
  const rect = card.getBoundingClientRect();
  if (rect.top < 0 || rect.bottom > window.innerHeight - 80) {
    card.scrollIntoView({ block: rect.height > window.innerHeight - 96 ? 'start' : 'nearest' });
  }
  // #endif
  // #ifndef H5
  uni.pageScrollTo({selector:'.recall-card.example-open',duration:0});
  // #endif
});
watch([active, () => unit.value?.id, () => unit.value?.learnedCount, () => props.plan.child?.id], () => void load(), { flush: 'sync' });
onUnmounted(clear);
onHide(stopCardVoice);
// #ifdef H5
function onVisibility() {
  if (document.hidden) stopCardVoice();
  else void recheckCards();
}
onMounted(() => document.addEventListener('visibilitychange', onVisibility));
onMounted(() => window.addEventListener('online', reconnectCards));
onUnmounted(() => window.removeEventListener('online', reconnectCards));
onUnmounted(() => document.removeEventListener('visibilitychange', onVisibility));
// #endif
// #ifndef H5
onShow(() => void recheckCards());
// #endif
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
// Clearing and locating the same ID happen in one Vue tick. Observe both.
watch(located, async key => {
  if (!key) return;
  await nextTick();
  if (key !== located.value) return;
  // #ifdef H5
  document.querySelector('.learning-hub .highlight-word')?.scrollIntoView({block:'center'})
  // #endif
  // #ifndef H5
  uni.pageScrollTo({selector:'.highlight-word',duration:0});
  // #endif
}, { flush: 'sync' });
defineExpose({ show, hasOpenCards:()=>active.value==='learned' });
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
      <view v-if="cardsNotice" role="status" class="hub-tip">
        <text>{{ cardsNotice }}</text>
        <button v-if="retryCards" class="hub-link" @click="recheckCards">重新核对词卡</button>
      </view>
      <view v-if="active === 'learned' && (dueLabel || wrongLabel || mistakesFailed)" class="hub-shortcuts">
        <button v-if="dueLabel" class="hub-action" @click="launch('due')">{{ dueLabel }}</button>
        <text v-if="dueDraft" class="hub-tip">今日计划有 {{ due }} 个到期词。上次的题组已保留，完成后再看新计划。</text>
        <text v-else-if="due" class="muted">按北京时间的日期安排，今天晚些时候才满间隔的词也能提前练。</text>
        <button v-if="wrongLabel" class="hub-action pale" @click="launch('mistakes')">{{ wrongLabel }}</button>
        <text v-if="wrongDraft && mistakes != null && !mistakesFailed" class="hub-tip">错词本现在有 {{ wrong }} 词。先接着练上次的题组。</text>
        <button v-if="mistakesFailed" class="hub-link" @click="emit('retryMistakes')">错词暂未读到，点此重试</button>
        <text v-if="wrong && !reviewLeft">今日复习额度已用完，仍可巩固，不重复加分。</text>
      </view>
      <view v-if="status === 'loading'" class="hub-tip" role="status">正在整理词书…</view>
      <view v-else-if="status === 'failed'" class="hub-tip" role="status">
        词书暂时没加载出来。<button class="hub-link" @click="emit('retry')">重新加载</button>
      </view>
      <template v-else>
        <input v-if="active === 'units'" class="hub-search" type="text" aria-label="搜索词书或单元" placeholder="搜索词书、出版社或单元" v-model="search" />
        <view v-if="!book" class="hub-tip" role="status">{{ search ? '没有找到，换个关键词试试。' : active === 'units' || active === 'unitTest' ? '这本词书暂时没有单元。' : '还没有学过的单词。先完成上面的新词任务，再来这里练习吧。' }}</view>
        <template v-else>
          <view v-if="testJumps.length" class="test-jumps" role="group" aria-label="按单元测试状态定位">
            <button v-for="jump in testJumps" :key="jump.label" class="hub-link test-jump" :class="{ selected: jump.selected }"
              :aria-label="jump.hint" :aria-current="jump.selected ? 'true' : undefined" :disabled="jump.disabled"
              @click="show('unitTest',jump.next)">{{ jump.label }} {{ jump.count }}</button>
          </view>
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
          <view v-else-if="active === 'learned' && trail.length" class="treasure" aria-label="词义寻宝">
            <view class="trail-head">
              <text>词义寻宝</text>
              <text class="trail-stars" aria-hidden="true"><text v-for="(w,i) in trail" :key="w.id" :class="{ lit:i < collected || (i === collected && found) }">★</text></text>
              <button class="hub-link" @click="endTrail">回到词卡</button>
            </view>
            <template v-if="target">
              <view class="trail-cue" role="status" aria-live="polite">
                <text>第 {{ collected + 1 }} / {{ trail.length }} 个 · 找到它的中文意思</text>
                <text class="trail-word" lang="en">{{ target.spelling }}</text>
              </view>
              <button v-if="target.audioUrl" class="recall-voice" @click="cardSound(target)">{{ voice === target.id ? '准备中' : '听发音' }}</button>
              <view v-if="feedback" role="status" class="hub-tip">{{ feedback }}</view>
              <view v-if="!found" class="trail-grid" :class="{ trio: choices.length === 3 }">
                <button class="trail-option" :disabled="excluded.includes(choice.id)" v-for="choice in choices" :key="choice.id" @click="chooseMeaning(choice)">{{ choice.meaning }}</button>
              </view>
              <view class="trail-feedback" role="status" aria-live="polite">{{ clue }}</view>
              <view v-if="found && target.example" class="trail-example">
                <text lang="en" class="example-copy"><text v-for="(part,k) in exampleParts" :key="k" :class="{ 'example-mark': part.mark }">{{ part.text }}</text></text>
                <text v-if="target.exampleZh">{{ target.exampleZh }}</text>
                <text v-if="target.exampleForm" class="example-note">用法 · {{ target.exampleForm.note }}</text>
                <button v-if="target.exampleAudioUrl" class="recall-voice trail-example-voice" @click="cardSound(target, true)">{{ voice === 'example:' + target.id ? '准备中' : '听例句' }}</button>
              </view>
              <button v-if="found" class="hub-action trail-next" @click="nextTreasure">{{ collected + 1 === trail.length ? '查看收获' : '找下一个' }}</button>
            </template>
            <template v-else>
              <view class="trail-cue" role="status">
                <text class="trail-word">收集了 {{ collected }} 颗星</text><text v-if="lastMissed.length">上次未认出 {{lastMissed.length}} 个，这次一次认出 {{collected - missed.length}} 个。</text>
                <text>一次找到 {{ collected - missed.length }} 个{{ missed.length ? '，再试找到 ' + missed.length + ' 个' : '，全找对啦！' }}</text>
              </view>
              <view class="hub-shortcuts">
                <button v-if="missed.length" class="hub-action retry-trail" @click="startTrail(true)">再练刚才的 {{ missed.length }} 个词</button>
                <button class="hub-link" @click="startTrail()">再玩一次</button>
              </view>
            </template>
            <view class="trail-note">自由练习，不加分，不改复习计划。</view>
          </view>
          <template v-else>
            <view class="hub-tip" v-if="active !== 'learned'">{{ active === 'dictation' ? '先听发音，再用键盘写出英文。' : '先听发音，再按顺序点字母。点错了可以撤回。' }}可以多听几遍。</view>
            <view class="hub-shortcuts">
              <button class="hub-action" @click="launch(active)">{{ drillLabel }}</button>
              <button v-if="active === 'learned'" class="hub-link" :aria-pressed="cover && !reverse" @click="toggleCover(false)">{{ cover && !reverse ? '显示全部释义' : '遮住中文' }}</button>
              <button v-if="active === 'learned'" class="hub-link" :aria-pressed="reverse" @click="toggleCover(true)">{{ reverse ? '显示全部英文' : '遮住英文' }}</button>
              <button v-if="active === 'learned' && eligible.length > 1" class="hub-link trail-open" @click="startTrail()">词义寻宝</button>
            </view>
            <view v-if="active === 'learned' && (packLabel || cardAudioAvailable)" class="hub-tip card-audio-status" :class="{ ready: cardPack?.state === 'ready' }">
              <button v-if="cardAudioAvailable" class="hub-link card-speed" :aria-pressed="slowCards" aria-label="词卡和例句慢速播放" @click="toggleCardSpeed">{{ slowCards ? '慢速听 · 0.8×' : '慢速听' }}</button>
              <text role="status">{{ packLabel }}</text>
              <text v-if="absent.length && absent.length<=2">还需补齐 {{ absent.join('、') }}</text>
              <template v-else-if="absent.length">
                <button class="hub-link missing-toggle" :aria-expanded="missingOpen" @click="missingOpen=!missingOpen">{{ missingOpen?'收起缺少的录音':'还需补齐 · '+absent.length+' 个词' }}</button>
                <view v-if="missingOpen" class="missing-voices" aria-label="缺少录音的词">
                  <text v-for="(line,i) in absent" :key="i">{{ line }}</text>
                </view>
              </template>
                <!-- #ifdef H5 -->
                <button class="hub-link" @click="showStorage">查看录音占用</button><text v-if="cacheNote" role="status">{{cacheNote}}</text>
                <!-- #endif -->
              <button v-if="packRetry" class="hub-link" @click="prepareCards(true)">{{ cardPack?.state === 'limited' || cardPack?.state === 'manual' ? '准备录音' : '补齐录音' }}</button>
            </view>
            <view class="hub-tip" v-if="(unitDraft?.total ?? batch.length) > reviewLeft">今天还可计入 {{ reviewLeft }} 个复习词，其余只作巩固，不重复发积分。</view>
            <view v-if="active === 'learned' && cover" class="hub-tip" role="status">{{ reverse ? '看中文，试着说出英文。' : '看英文，试着说出中文。' }}点卡片核对，再点就能盖住。已翻开 {{ revealed.length }} / {{ batch.length }} 张</view>
            <view v-if="active === 'learned' && (!cover || chosen.length || previousSelection.length || pickNotice)" class="focus-panel">
              <template v-if="!cover">
                <input class="hub-search" aria-label="查询本单元已学词" placeholder="在本单元查英文或中文" v-model="lookup" />
                <text v-if="matches.length" class="hub-tip" role="status">共找到 {{ matches.length }} 个词</text>
                <view v-if="matches.length" class="hub-results">
                  <button class="hub-link" v-for="hit in matches" :key="hit.item.id" @click="locate(hit.index)">
                    {{ hit.item.spelling }} · {{ hit.item.meaning }} · 第{{ hit.index+1 }}词
                  </button>
                </view>
                <text v-if="lookup.trim() && !matches.length" role="status">本单元没有这个已学词</text>
              </template>
              <button class="hub-action" v-if="chosen.length" @click="selectedReview">只练选中 {{ chosen.length }} 词</button>
              <button v-if="chosen.length" class="hub-link" :aria-expanded="picking" @click="picking = !picking">{{ picking ? '收起清单' : '查看已选' }}</button>
              <button v-if="previousSelection.length" class="hub-link" @click="undoSelection">撤销清空</button>
              <view v-if="picking && chosen.length" class="picked-list">
                <view class="picked-summary">
                  <text role="status">已选 {{ chosen.length }}/20 · 还可选 {{ 20-chosen.length }} 个</text>
                  <button class="hub-link" @click="clearSelected">清空选择</button>
                </view>
                <view class="hub-results">
                  <view v-for="entry in selectedCards" :key="entry.item.id" class="picked-row">
                    <button class="hub-link" @click="locate(entry.index)">第 {{ entry.index+1 }} 词 · {{ reverse && hidden(entry.item.id) ? entry.item.meaning : entry.item.spelling }}</button>
                    <button class="hub-link" :aria-label="'移除第 '+(entry.index+1)+' 词'" @click="selectWord(entry.item.id)">移除</button>
                  </view>
                </view>
              </view>
              <text v-if="pickNotice" role="status">{{ pickNotice }}</text>
            </view>
            <view v-if="active === 'learned'" class="hub-words">
              <view v-for="(item,i) in batch" :key="item.id" class="recall-card" :class="{ 'highlight-word':located===item.id,'example-open': exampleId === item.id }">
                <view v-if="!cover" class="hub-word">
                  <text class="hub-english" lang="en">{{ item.spelling }}</text>
                  <text>{{ item.meaning }}</text>
                </view>
                <button v-else class="hub-word" :aria-pressed="!hidden(item.id)" @click="flip(item.id)">
                  <text class="hub-english" lang="en" v-if="!reverse || !hidden(item.id)">{{ item.spelling }}</text>
                  <text v-else class="recall-peek">点一下看英文</text>
                  <text :class="{ 'recall-peek': !reverse && hidden(item.id) }">{{ !reverse && hidden(item.id) ? '点一下看中文' : item.meaning }}</text>
                </button>
                <text v-if="item.phonetic && !hidden(item.id) && exampleId!==item.id" class="example-note">{{ item.phonetic }}</text>
                <button class="hub-link select-word" :aria-label="(chosen.includes(item) ? '已选，取消选择' : '选这个词') + '，第 ' + (group*20+i+1) + ' 个词'" :aria-pressed="chosen.includes(item)" @click="selectWord(item.id)">
                  {{ chosen.includes(item) ? "已选" : "选这个词" }}
                </button>
                <text v-if="item.nextReviewAt" class="recall-due">{{ cardDue(item) }}</text>
                <view v-if="(item.audioUrl && (!reverse || !hidden(item.id))) || (item.example && !hidden(item.id))" class="recall-foot">
                  <button v-if="item.audioUrl && (!reverse || !hidden(item.id))" class="recall-voice" :aria-label="'听第 ' + (group*20 + i + 1) + ' 个词的发音 '+ item.spelling" @click="cardSound(item)">{{ voice === item.id ? '准备中' : '听读' }}</button>
                  <button v-if="item.example && !hidden(item.id)" class="recall-voice example-toggle" :aria-label="(exampleId === item.id ? '收起' : '查看') + item.spelling + ' 的例句'" :aria-expanded="exampleId === item.id" @click="toggleExample(item)">{{ exampleId === item.id ? '收起' : '看例句' }}</button>
                  <button v-if="exampleId === item.id && !hidden(item.id) && item.exampleAudioUrl" class="recall-voice example-play" @click="cardSound(item, true)">{{ voice === 'example:' + item.id ? '准备中' : '听例句' }}</button>
                </view>
                <view v-if="exampleId === item.id && !hidden(item.id)" class="card-example">
                  <text v-if="item.phonetic" class="example-note">{{ item.recordingPhonetic ? '本课读音 ' : '' }}{{ item.phonetic }}</text>
                  <text lang="en" class="example-copy"><text v-for="(part,k) in exampleParts" :key="k" :class="{ 'example-mark': part.mark }">{{ part.text }}</text></text>
                  <text v-if="item.exampleZh">{{ item.exampleZh }}</text>
                  <text v-if="item.exampleForm" class="example-note">用法 · {{ item.exampleForm.note }}</text>
                </view>
                <view v-if="feedbackFor === item.id && feedback" class="hub-tip" role="status">{{ feedback }}</view>
              </view>
            </view>
          </template>
        </template>
      </template>
    </view>
  </view>
</template>

<style scoped src="../../../packages/design-system/learning-hub.css"></style>
