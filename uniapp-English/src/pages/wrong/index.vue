<template>
  <view class="page">
    <view class="head">
      <view>
        <image v-if="items.length" class="review-mark" src="/static/illustrations/wrong-review.png" mode="aspectFit" aria-hidden="true" />
        <view class="title">复习小站 ✨</view>
        <text class="muted">把还不熟悉的单词，慢慢变成老朋友</text>
      </view>
      <view v-if="!loading && !errorText" class="counters">
        <text class="chip counter-item">📗 可练习 {{ items.length }} 词</text>
        <text v-if="weeklyCount !== undefined" class="chip star counter-item">⭐ 近 7 天练习 {{ weeklyCount }} 词次</text>
      </view>
    </view>

    <view v-if="loading" class="card">正在整理复习清单…</view>
    <view v-else-if="errorText" class="card">{{ errorText }}<button class="btn btn-line" @click="load">重新加载</button></view>

    <view v-else-if="items.length === 0" class="card empty">
      <image
        class="review-art-lg"
        src="/static/illustrations/wrong-review.png?v=20261110w3"
        mode="aspectFit"
      />
      <view class="review-copy">
        <view class="heading">暂时没有待复习的单词</view>
        <text class="muted">
          闯关时还没记牢的单词，会自动收进这里。多见几次面，就会越来越熟悉。
        </text>
        <button class="btn action" @click="goHome">继续今日冒险</button>
        <button class="btn btn-line" @click="goLibrary">去单词地图看看</button>
      </view>
    </view>

    <template v-else>
      <view class="card review-picker">
        <view v-if="!remaining" role="status" class="plan-done">
          <view class="heading">今天的复习计划已完成</view>
          <text>明天再来练习吧。现在可以翻翻词书，看看单词和意思。</text>
        </view>
        <view class="heading">{{ unit ? unit.title : book ? book.name : '选择复习词书' }}</view>
        <button v-if="dueCount && !book" class="btn action" @click="startDue">复习今天到期的 {{ dueCount }} 词</button>
        <button v-if="remaining && mistakes && !book" class="btn btn-line mistake-action" @click="startMistakes">只练错词（{{ Math.min(remaining, mistakes) }} 词）</button>
        <text v-if="remaining && !dueCount && !mistakes && !book" class="muted">今天没有到期词，也没有错词。可以选个单元，轻松回顾一下。</text>
        <text v-else class="muted">{{ unit ? '查看单词和意思' : book ? '选择一个单元' : '也可以按词书、单元找单词' }}</text>
        <button v-if="book" class="btn btn-line switch-level" @click="backLevel">{{ unit ? '返回单元' : '返回词书' }}</button>
        <template v-if="!book">
          <button v-for="entry in groups" :key="entry.id" class="review-row" @click="bookId=entry.id">
            <text>{{ entry.name }}</text><text class="count">{{ entry.units.length }} 单元 ›</text>
          </button>
        </template>
        <template v-else-if="!unit">
          <button v-for="entry in book.units" :key="entry.id" class="review-row" @click="unitId=entry.id">
            <text>{{ entry.title }}</text><text class="count">{{ entry.words.length }} 词 ›</text>
          </button>
        </template>
        <template v-else>
          <button class="btn btn-line cover-toggle" :aria-pressed="coverMeanings" @click="coverMeanings=!coverMeanings">{{ coverMeanings ? '显示全部释义' : '遮住中文，试试自己想' }}</button>
          <button v-for="word in unit.words" :key="word.id" class="word review-row" :disabled="!coverMeanings" @click="flipWord(word.id)">
            <view><view class="spell">{{ word.spelling }}</view><text v-if="!coverMeanings || revealed.includes(word.id)" class="muted">{{ word.meaning }}</text><text v-else class="reveal">点一下看中文</text></view>
          </button>
          <view v-if="count && count < unit.words.length" class="muted">今天先练前 {{ count }} 个词，其他的留到下次。</view>
          <button v-if="count" class="btn action" @click="startReview">开始复习本单元（{{ count }} 词）</button>
        </template>
      </view>
    </template>

    <view class="card tips">
      <view class="heading sm">让单词住进记忆里</view>
      <view class="tip-row">
        <text class="tip-icon">🎧</text>
        <view>
          <text class="tip-title">听一听</text>
          <text class="muted">用声音加深印象，记得更牢</text>
        </view>
      </view>
      <view class="tip-row">
        <text class="tip-icon">🗣</text>
        <view>
          <text class="tip-title">读一读</text>
          <text class="muted">开口读出单词，让记忆更清晰</text>
        </view>
      </view>
      <view class="tip-row">
        <text class="tip-icon">📅</text>
        <view>
          <text class="tip-title">隔天再见一面</text>
          <text class="muted">过一段时间再复习，记得更长久</text>
        </view>
      </view>
    </view>
    <BrandBar :child-text="childText" />
  </view>
</template>

<script setup lang="ts">
import { bookLabel } from "../../utils/learning-copy";
import { watch, computed, ref } from "vue";
import { onHide, onShow, onUnload } from "@dcloudio/uni-app";
import type { Word } from "../../types/api";
import BrandBar from "../../components/BrandBar.vue";
import { ensureLogin } from "../../utils/auth";
import { useReviewQueue } from "../../utils/use-review-queue";

const bookId = ref("");
const unitId = ref("");
const { words:items, books:catalog, due:dueCount, mistakes, weeklyCount, childText, remaining, loading, errorText, load, show, hide, canStart } = useReviewQueue(() => {
  bookId.value = unitId.value = "";
});

const groups = computed(() => {
  const words = new Map<string, Word[]>();
  for (const word of items.value) {
    const key = word.unitId || "unassigned";
    const list = words.get(key) || [];
    list.push(word);
    words.set(key, list);
  }
  const result = catalog.value.map(book => ({
    id: book.id, name: bookLabel(book),
    units: book.units.filter(unit => words.has(unit.id)).map(unit => {
      const list = words.get(unit.id)!;
      words.delete(unit.id);
      return { id: unit.id, title: unit.title, words: list };
    }),
  })).filter(book => book.units.length);
  if (words.size) result.push({id:"other", name:"其他词书", units:Array.from(words, ([id, list]) => ({id, title:"未归类单元", words:list}))});
  return result;
});
const book = computed(() => groups.value.find(entry => entry.id === bookId.value));
const unit = computed(() => book.value?.units.find(entry => entry.id === unitId.value));

const coverMeanings = ref(false)
const revealed = ref<string[]>([])
function flipWord(id: string) {
  if (!coverMeanings.value) return
  revealed.value = revealed.value.includes(id)
    ? revealed.value.filter(item => item !== id)
    : [...revealed.value, id]
}
watch([unit, coverMeanings], () => { revealed.value = [] })
watch(unit, () => { coverMeanings.value = false })

const count = computed(() => Math.min(unit.value?.words.length ?? 0, remaining.value));

function backLevel() {
  if (unit.value) unitId.value = "";
  else { bookId.value = ""; unitId.value = ""; }
}
function startMistakes() {
  if (canStart() && mistakes.value) uni.navigateTo({ url: '/pages/study/play?mode=review&focus=mistakes' });
}
function startDue() { if (canStart()) uni.navigateTo({ url: '/pages/study/play?mode=review' }); }

function startReview() {
  if (unit.value && canStart()) uni.navigateTo({ url: "/pages/study/play?mode=review&unitId="+encodeURIComponent(unit.value.id) });
}
function goHome() { uni.switchTab({ url: "/pages/home/index" }); }
function goLibrary() { uni.switchTab({ url: "/pages/library/index" }); }
onShow(() => { if (ensureLogin()) show(); });
onHide(hide);
onUnload(hide);
</script>

<style scoped>
.mistake-action { margin: 12px 0; }
.plan-done { padding: 14px; margin-bottom: 16px; background: #e5f6ed; border-radius: 14px; color: #205d48; }
.review-row { display:flex; align-items:center; justify-content:space-between; gap:12px; width:100%; text-align:left; padding:14px 4px; box-sizing:border-box; border-radius:0; background:transparent; border-bottom:1px solid #dce6df; color:#264a3d; font-size:16px; }
.review-row .count { flex-shrink:0; }
.switch-level { width:fit-content; padding-inline:14px; }
.review-picker .action { margin-top:16px; }

.head {
  margin-bottom: 16rpx;
}

.title {
  font-size: 42rpx;
  font-weight: 800;
}

.counters {
  display: flex;
  width: 100%;
  gap: 12rpx;
  margin-top: 14rpx;
  box-sizing: border-box;
}

.counter-item {
  flex: 1;
  min-width: 0;
  justify-content: center;
  text-align: center;
  box-sizing: border-box;
}

.chip.star {
  background: #fff3e4;
  border-color: #f4d2a8;
}

.empty {
  position: relative;
  text-align: center;
  background: #ffffff;
  overflow: hidden;
  padding-top: 8rpx;
}

.review-hero {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  background: #ffffff;
  overflow: hidden;
  padding-top: 8rpx;
  padding-bottom: 28rpx;
}

.review-copy {
  position: relative;
  z-index: 2;
  width: 100%;
  min-width: 0;
  margin-top: -28rpx;
  padding-top: 8rpx;
  padding-bottom: 4rpx;
}

.empty .review-copy {
  text-align: center;
}

.review-art-lg {
  position: relative;
  z-index: 1;
  display: block;
  width: 108%;
  max-width: none;
  height: 400rpx;
  margin: -24rpx -4% -24rpx;
  background: transparent;
  pointer-events: none;
}

.heading {
  font-size: 34rpx;
  font-weight: 800;
  margin-bottom: 8rpx;
}

.heading.sm {
  font-size: 30rpx;
}

.review-copy .action {
  margin-top: 16rpx;
  width: auto;
  min-width: 240rpx;
  height: 72rpx;
  line-height: 72rpx;
  font-size: 26rpx;
  padding: 0 28rpx;
  box-shadow: 0 8rpx 16rpx rgba(46, 176, 134, 0.22);
}

.word {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16rpx;
}

.spell {
  font-size: 34rpx;
  font-weight: 800;
}

.count {
  color: #d97706;
  font-weight: 750;
}

.tip-row {
  display: flex;
  gap: 16rpx;
  align-items: flex-start;
  margin-top: 18rpx;
}

.tip-icon {
  font-size: 36rpx;
}

.tip-title {
  display: block;
  font-weight: 750;
}
.review-mark {float:right;width:32%;height:66px;mix-blend-mode:multiply;}
.title {font-size:clamp(22px,6vw,30px);}
.counters {clear:both;gap:8px;}
.review-picker > .muted {display:block;margin-top:10px;}
.review-row {gap:8px;min-height:54px;color:#143d42;}
.review-row .count {flex:none;color:#925111;}
.review-row.word,.review-row.word[disabled] {width:100%;background:#f2faf6;color:#174639;border-radius:13px;padding:12px;margin-top:8px;opacity:1;}
.review-row .spell {font-size:19px;}
.reveal {color:#076452;font-size:14px;font-weight:650;}
.cover-toggle[aria-pressed="true"] {background:#076452;color:#fff;}
.tip-row {padding:10px 12px;background:#eff7ff;border-radius:14px;}
.tip-row:nth-child(3){background:#fff5df;}
.tip-row:nth-child(4){background:#eef9ee;}
@media(max-width:360px){.review-mark{display:none;}}
</style>
