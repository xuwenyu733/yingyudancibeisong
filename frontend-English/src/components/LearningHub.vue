<script setup lang="ts">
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
watch([() => trail.value.length, () => target.value?.id, found], async ([size], [was]) => {
  if ((!size && !was) || !document.querySelector('.learning-hub button:focus-visible, .learning-hub uni-button:focus-visible')) return;
  await nextTick();
  const button = document.querySelector<HTMLElement>(size
    ? '.treasure .trail-next, .treasure .trail-option, .treasure .hub-shortcuts button, .treasure .hub-shortcuts uni-button'
    : '.trail-open');
  button?.focus();
});
watch(exampleId, async id => {
  if (!id) return;
  await nextTick();
  if (exampleId.value !== id) return;
  const card = document.querySelector<HTMLElement>('.learning-hub .recall-card.example-open');
  if (!card) return;
  const rect = card.getBoundingClientRect();
  if (rect.top < 0 || rect.bottom > window.innerHeight - 80) {
    card.scrollIntoView({ block: rect.height > window.innerHeight - 96 ? 'start' : 'nearest' });
  }
});
watch([active, () => unit.value?.id, () => unit.value?.learnedCount, () => props.plan.child?.id], () => void load(), { flush: 'sync' });
onUnmounted(clear);
function onVisibility() {
  if (document.hidden) stopCardVoice();
  else void recheckCards();
}
onMounted(() => document.addEventListener('visibilitychange', onVisibility));
onMounted(() => window.addEventListener('online', reconnectCards));
onUnmounted(() => window.removeEventListener('online', reconnectCards));
onUnmounted(() => document.removeEventListener('visibilitychange', onVisibility));
function toggle(panel: HubPanel) {
  if (active.value === panel) active.value = undefined;
  else {
    show(panel);
    void nextTick(() => {
      if (active.value !== panel) return;
      // Opening a card should also expose its controls, even on a short screen.
      const hub = document.getElementById('learning-hub');
      const top = hub?.querySelector('.hub-content')?.getBoundingClientRect().top;
      if (top !== undefined && top + 335 > window.innerHeight - 70) {
        hub?.scrollIntoView({block:'start'});
      }
    });
  }
}
// Clearing and locating the same ID happen in one Vue tick. Observe both.
watch(located, async key => {
  if (!key) return;
  await nextTick();
  if (key !== located.value) return;
  document.querySelector('.learning-hub .highlight-word')?.scrollIntoView({block:'center'});
}, { flush: 'sync' });
defineExpose({ show });
</script>

<template>
  <section id="learning-hub" class="learning-hub" aria-label="复习与单元测试">
    <div class="hub-actions">
      <button v-for="item in actions" :key="item.id" type="button" class="hub-card"
        :class="[item.id, { chosen: active === item.id }]" :aria-expanded="active === item.id" @click="toggle(item.id)">
        <span class="hub-symbol"><img alt="" :src="'/illustrations/learn-' + item.id + '.svg'" /></span>
        <span class="hub-info"><span class="hub-name">{{ item.name }}</span><span class="hub-note">{{ item.note }}</span></span>
      </button>
    </div>
    <div v-if="active" class="card hub-content">
      <div class="hub-head">
        <span class="hub-title">{{ title }}</span>
        <button type="button" class="hub-link" @click="active = undefined">收起 ↑</button>
      </div>
      <div v-if="cardsNotice" role="status" class="hub-tip">
        <span>{{ cardsNotice }}</span>
        <button type="button" v-if="retryCards" class="hub-link" @click="recheckCards">重新核对词卡</button>
      </div>
      <div v-if="active === 'learned' && (dueLabel || wrongLabel || mistakesFailed)" class="hub-shortcuts">
        <button v-if="dueLabel" type="button" class="hub-action" @click="launch('due')">{{ dueLabel }}</button>
        <p v-if="dueDraft" class="hub-tip">今日计划有 {{ due }} 个到期词。上次的题组已保留，完成后再看新计划。</p>
        <p v-else-if="due" class="muted">按北京时间的日期安排，今天晚些时候才满间隔的词也能提前练。</p>
        <button v-if="wrongLabel" type="button" class="hub-action pale" @click="launch('mistakes')">{{ wrongLabel }}</button>
        <p v-if="wrongDraft && mistakes != null && !mistakesFailed" class="hub-tip">错词本现在有 {{ wrong }} 词。先接着练上次的题组。</p>
        <button v-if="mistakesFailed" class="hub-link" @click="emit('retryMistakes')">错词暂未读到，点此重试</button>
        <span v-if="wrong && !reviewLeft">今日复习额度已用完，仍可巩固，不重复加分。</span>
      </div>
      <div v-if="status === 'loading'" class="hub-tip" role="status">正在整理词书…</div>
      <div v-else-if="status === 'failed'" class="hub-tip" role="status">
        词书暂时没加载出来。<button type="button" class="hub-link" @click="emit('retry')">重新加载</button>
      </div>
      <template v-else>
        <input v-if="active === 'units'" class="hub-search" type="text" aria-label="搜索词书或单元" placeholder="搜索词书、出版社或单元" v-model="search" />
        <div v-if="!book" class="hub-tip" role="status">{{ search ? '没有找到，换个关键词试试。' : active === 'units' || active === 'unitTest' ? '这本词书暂时没有单元。' : '还没有学过的单词。先完成上面的新词任务，再来这里练习吧。' }}</div>
        <template v-else>
          <div v-if="testJumps.length" class="test-jumps" role="group" aria-label="按单元测试状态定位">
            <button v-for="jump in testJumps" :key="jump.label" class="hub-link test-jump" :class="{ selected: jump.selected }"
              :aria-label="jump.hint" :aria-current="jump.selected ? 'true' : undefined" :disabled="jump.disabled"
              @click="show('unitTest',jump.next)">{{ jump.label }} {{ jump.count }}</button>
          </div>
          <div class="hub-selects">
            <label class="hub-field">词书
              <select aria-label="选择复习词书" :value="bookIndex" @change="pickBook(Number(($event.target as HTMLSelectElement).value))">
                <option v-for="(name, index) in bookLabels" :key="index" :value="index">{{ name }}</option>
              </select>
            </label>
            <label v-if="unit" class="hub-field">单元
              <select aria-label="选择单元" :value="unitIndex" @change="pickUnit(Number(($event.target as HTMLSelectElement).value))">
                <option v-for="(name, index) in unitLabels" :key="index" :value="index">{{ name }}</option>
              </select>
            </label>
            <label v-if="groupLabels.length > 1" class="hub-field">词组
              <select aria-label="选择词组" :value="group" @change="pickGroup(Number(($event.target as HTMLSelectElement).value))">
                <option v-for="(name, index) in groupLabels" :key="index" :value="index">{{ name }}</option>
              </select>
            </label>
          </div>
          <div v-if="!unit" class="hub-tip">这本词书还没有单元，换一本试试。</div>
          <template v-else-if="active === 'units' || active === 'unitTest'">
            <div v-if="active === 'unitTest'" class="hub-tip">
              <span v-if="test?.status === 'done'">已完成 · 答对 {{ test.correct }} / {{ test.total }} 题。可以回看成绩和练习错词。</span>
              <span v-else-if="test?.status === 'started'">这次测试还没交卷。继续作答，交卷后可以查看成绩。</span>
              <span v-else-if="canTest">看中文写英文，{{ unit.wordCount > 40 ? '从本单元 ' + unit.wordCount + ' 个词中抽取 40 题' : '共 ' + unit.wordCount + ' 题' }}。每个单元只交卷一次，交卷后看答案。</span>
              <span v-else>学完这个单元就能测试。还剩 {{ remaining }} 个新词。</span>
            </div>
            <div v-else class="hub-tip">本单元已学 {{ unit.learnedCount || 0 }} / {{ unit.wordCount }} 词。这里只选本次练习，不会更换家长设置的教材。</div>
            <div class="hub-shortcuts">
              <button v-if="active === 'unitTest' && canTest" class="hub-action" type="button" @click="launch('unitTest')">{{ testLabel }}</button>
              <button v-else-if="nextCount" class="hub-action" type="button" @click="launch('units')">学习本单元 {{ nextCount }} 个新词</button>
              <button v-if="active === 'units' && canTest" class="hub-action pale" type="button" @click="show('unitTest', unit.id)">{{ test?.status === 'done' ? '查看单元成绩' : '去单元测试' }}</button>
              <button v-if="unit.learnedCount" class="hub-action pale" type="button" @click="show('learned', unit.id)">复习本单元</button>
            </div>
            <div v-if="remaining && !nextCount && !test" class="hub-tip">今天的新词目标已完成，明天再学吧。</div>
          </template>
          <div v-else-if="loading" class="hub-tip" role="status">正在读取学过的词…</div>
          <div v-else-if="error" class="hub-tip" role="alert">{{ error }}<button type="button" class="hub-link" @click="load">重试</button></div>
          <div v-else-if="!batch.length" class="hub-tip">这个单元暂时没有学过的词，换个单元试试。</div>
          <div v-else-if="active === 'learned' && trail.length" class="treasure" aria-label="词义寻宝">
            <div class="trail-head">
              <span>词义寻宝</span>
              <span class="trail-stars" aria-hidden="true"><span v-for="(w,i) in trail" :key="w.id" :class="{ lit:i < collected || (i === collected && found) }">★</span></span>
              <button type="button" class="hub-link" @click="endTrail">回到词卡</button>
            </div>
            <template v-if="target">
              <div class="trail-cue" role="status" aria-live="polite">
                <span>第 {{ collected + 1 }} / {{ trail.length }} 个 · 找到它的中文意思</span>
                <span class="trail-word" lang="en">{{ target.spelling }}</span>
              </div>
              <button v-if="target.audioUrl" type="button" class="recall-voice" @click="cardSound(target)">{{ voice === target.id ? '准备中' : '听发音' }}</button>
              <div v-if="feedback" role="status" class="hub-tip">{{ feedback }}</div>
              <div v-if="!found" class="trail-grid" :class="{ trio: choices.length === 3 }">
                <button type="button" class="trail-option" :disabled="excluded.includes(choice.id)" v-for="choice in choices" :key="choice.id" @click="chooseMeaning(choice)">{{ choice.meaning }}</button>
              </div>
              <div class="trail-feedback" role="status" aria-live="polite">{{ clue }}</div>
              <div v-if="found && target.example" class="trail-example">
                <span lang="en" class="example-copy"><span v-for="(part,k) in exampleParts" :key="k" :class="{ 'example-mark': part.mark }">{{ part.text }}</span></span>
                <span v-if="target.exampleZh">{{ target.exampleZh }}</span>
                <span v-if="target.exampleForm" class="example-note">用法 · {{ target.exampleForm.note }}</span>
                <button v-if="target.exampleAudioUrl" type="button" class="recall-voice trail-example-voice" @click="cardSound(target, true)">{{ voice === 'example:' + target.id ? '准备中' : '听例句' }}</button>
              </div>
              <button v-if="found" type="button" class="hub-action trail-next" @click="nextTreasure">{{ collected + 1 === trail.length ? '查看收获' : '找下一个' }}</button>
            </template>
            <template v-else>
              <div class="trail-cue" role="status">
                <span class="trail-word">收集了 {{ collected }} 颗星</span><span v-if="lastMissed.length">上次未认出 {{lastMissed.length}} 个，这次一次认出 {{collected - missed.length}} 个。</span>
                <span>一次找到 {{ collected - missed.length }} 个{{ missed.length ? '，再试找到 ' + missed.length + ' 个' : '，全找对啦！' }}</span>
              </div>
              <div class="hub-shortcuts">
                <button v-if="missed.length" type="button" class="hub-action retry-trail" @click="startTrail(true)">再练刚才的 {{ missed.length }} 个词</button>
                <button type="button" class="hub-link" @click="startTrail()">再玩一次</button>
              </div>
            </template>
            <div class="trail-note">自由练习，不加分，不改复习计划。</div>
          </div>
          <template v-else>
            <div class="hub-tip" v-if="active !== 'learned'">{{ active === 'dictation' ? '先听发音，再用键盘写出英文。' : '先听发音，再按顺序点字母。点错了可以撤回。' }}可以多听几遍。</div>
            <div class="hub-shortcuts">
              <button type="button" class="hub-action" @click="launch(active)">{{ drillLabel }}</button>
              <button v-if="active === 'learned'" class="hub-link" type="button" :aria-pressed="cover && !reverse" @click="toggleCover(false)">{{ cover && !reverse ? '显示全部释义' : '遮住中文' }}</button>
              <button type="button" v-if="active === 'learned'" class="hub-link" :aria-pressed="reverse" @click="toggleCover(true)">{{ reverse ? '显示全部英文' : '遮住英文' }}</button>
              <button v-if="active === 'learned' && eligible.length > 1" type="button" class="hub-link trail-open" @click="startTrail()">词义寻宝</button>
            </div>
            <div v-if="active === 'learned' && (packLabel || cardAudioAvailable)" class="hub-tip card-audio-status" :class="{ ready: cardPack?.state === 'ready' }">
              <button v-if="cardAudioAvailable" type="button" class="hub-link card-speed" :aria-pressed="slowCards" aria-label="词卡和例句慢速播放" @click="toggleCardSpeed">{{ slowCards ? '慢速听 · 0.8×' : '慢速听' }}</button>
              <span role="status">{{ packLabel }}</span>
              <span v-if="absent.length && absent.length<=2">还需补齐 {{ absent.join('、') }}</span>
              <template v-else-if="absent.length">
                <button type="button" class="hub-link missing-toggle" :aria-expanded="missingOpen" @click="missingOpen=!missingOpen">{{ missingOpen?'收起缺少的录音':'还需补齐 · '+absent.length+' 个词' }}</button>
                <div v-if="missingOpen" class="missing-voices" aria-label="缺少录音的词" role="region" tabindex="0">
                  <span v-for="(line,i) in absent" :key="i">{{ line }}</span>
                </div>
              </template>
                <!-- #ifdef H5 -->
                <button class="hub-link" @click="showStorage">查看录音占用</button><span v-if="cacheNote" role="status">{{cacheNote}}</span>
                <!-- #endif -->
              <button type="button" v-if="packRetry" class="hub-link" @click="prepareCards(true)">{{ cardPack?.state === 'limited' || cardPack?.state === 'manual' ? '准备录音' : '补齐录音' }}</button>
            </div>
            <div class="hub-tip" v-if="(unitDraft?.total ?? batch.length) > reviewLeft">今天还可计入 {{ reviewLeft }} 个复习词，其余只作巩固，不重复发积分。</div>
            <div v-if="active === 'learned' && cover" class="hub-tip" role="status">{{ reverse ? '看中文，试着说出英文。' : '看英文，试着说出中文。' }}点卡片核对，再点就能盖住。已翻开 {{ revealed.length }} / {{ batch.length }} 张</div>
            <div v-if="active === 'learned' && (!cover || chosen.length || previousSelection.length || pickNotice)" class="focus-panel">
              <template v-if="!cover">
                <input class="hub-search" aria-label="查询本单元已学词" placeholder="在本单元查英文或中文" v-model="lookup" />
                <span v-if="matches.length" class="hub-tip" role="status">共找到 {{ matches.length }} 个词</span>
                <div v-if="matches.length" class="hub-results">
                  <button type="button" class="hub-link" v-for="hit in matches" :key="hit.item.id" @click="locate(hit.index)">
                    {{ hit.item.spelling }} · {{ hit.item.meaning }} · 第{{ hit.index+1 }}词
                  </button>
                </div>
                <span v-if="lookup.trim() && !matches.length" role="status">本单元没有这个已学词</span>
              </template>
              <button type="button" class="hub-action" v-if="chosen.length" @click="selectedReview">只练选中 {{ chosen.length }} 词</button>
              <button type="button" v-if="chosen.length" class="hub-link" :aria-expanded="picking" @click="picking = !picking">{{ picking ? '收起清单' : '查看已选' }}</button>
              <button type="button" v-if="previousSelection.length" class="hub-link" @click="undoSelection">撤销清空</button>
              <div v-if="picking && chosen.length" class="picked-list">
                <div class="picked-summary">
                  <span role="status">已选 {{ chosen.length }}/20 · 还可选 {{ 20-chosen.length }} 个</span>
                  <button type="button" class="hub-link" @click="clearSelected">清空选择</button>
                </div>
                <div class="hub-results">
                  <div v-for="entry in selectedCards" :key="entry.item.id" class="picked-row">
                    <button type="button" class="hub-link" @click="locate(entry.index)">第 {{ entry.index+1 }} 词 · {{ reverse && hidden(entry.item.id) ? entry.item.meaning : entry.item.spelling }}</button>
                    <button type="button" class="hub-link" :aria-label="'移除第 '+(entry.index+1)+' 词'" @click="selectWord(entry.item.id)">移除</button>
                  </div>
                </div>
              </div>
              <span v-if="pickNotice" role="status">{{ pickNotice }}</span>
            </div>
            <div v-if="active === 'learned'" class="hub-words">
              <div v-for="(item,i) in batch" :key="item.id" class="recall-card" :class="{ 'highlight-word':located===item.id,'example-open': exampleId === item.id }">
                <div v-if="!cover" class="hub-word">
                  <span class="hub-english" lang="en">{{ item.spelling }}</span>
                  <span>{{ item.meaning }}</span>
                </div>
                <button type="button" v-else class="hub-word" :aria-pressed="!hidden(item.id)" @click="flip(item.id)">
                  <span class="hub-english" lang="en" v-if="!reverse || !hidden(item.id)">{{ item.spelling }}</span>
                  <span v-else class="recall-peek">点一下看英文</span>
                  <span :class="{ 'recall-peek': !reverse && hidden(item.id) }">{{ !reverse && hidden(item.id) ? '点一下看中文' : item.meaning }}</span>
                </button>
                <span v-if="item.phonetic && !hidden(item.id) && exampleId!==item.id" class="example-note">{{ item.phonetic }}</span>
                <button type="button" class="hub-link select-word" :aria-label="(chosen.includes(item) ? '已选，取消选择' : '选这个词') + '，第 ' + (group*20+i+1) + ' 个词'" :aria-pressed="chosen.includes(item)" @click="selectWord(item.id)">
                  {{ chosen.includes(item) ? "已选" : "选这个词" }}
                </button>
                <span v-if="item.nextReviewAt" class="recall-due">{{ cardDue(item) }}</span>
                <div v-if="(item.audioUrl && (!reverse || !hidden(item.id))) || (item.example && !hidden(item.id))" class="recall-foot">
                  <button type="button" v-if="item.audioUrl && (!reverse || !hidden(item.id))" class="recall-voice" :aria-label="'听第 ' + (group*20 + i + 1) + ' 个词的发音 '+ item.spelling" @click="cardSound(item)">{{ voice === item.id ? '准备中' : '听读' }}</button>
                  <button type="button" v-if="item.example && !hidden(item.id)" class="recall-voice example-toggle" :aria-label="(exampleId === item.id ? '收起' : '查看') + item.spelling + ' 的例句'" :aria-expanded="exampleId === item.id" @click="toggleExample(item)">{{ exampleId === item.id ? '收起' : '看例句' }}</button>
                  <button type="button" v-if="exampleId === item.id && !hidden(item.id) && item.exampleAudioUrl" class="recall-voice example-play" @click="cardSound(item, true)">{{ voice === 'example:' + item.id ? '准备中' : '听例句' }}</button>
                </div>
                <div v-if="exampleId === item.id && !hidden(item.id)" class="card-example">
                  <span v-if="item.phonetic" class="example-note">{{ item.recordingPhonetic ? '本课读音 ' : '' }}{{ item.phonetic }}</span>
                  <span lang="en" class="example-copy"><span v-for="(part,k) in exampleParts" :key="k" :class="{ 'example-mark': part.mark }">{{ part.text }}</span></span>
                  <span v-if="item.exampleZh">{{ item.exampleZh }}</span>
                  <span v-if="item.exampleForm" class="example-note">用法 · {{ item.exampleForm.note }}</span>
                </div>
                <div v-if="feedbackFor === item.id && feedback" class="hub-tip" role="status">{{ feedback }}</div>
              </div>
            </div>
          </template>
        </template>
      </template>
    </div>
  </section>
</template>

<style scoped src="../../../packages/design-system/learning-hub.css"></style>
