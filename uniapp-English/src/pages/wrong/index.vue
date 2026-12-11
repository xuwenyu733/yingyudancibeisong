<template>
  <view class="page">
    <view class="head">
      <view>
        <view class="title">复习小站 ✨</view>
        <text class="muted">把还不熟悉的单词，慢慢变成老朋友</text>
      </view>
      <view class="counters">
        <text class="chip counter-item">📗 待复习 {{ items.length }} 词</text>
        <text class="chip star counter-item">⭐ 本周练习 {{ weeklyCount }} 词次</text>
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
        <button class="btn action" @click="goHome">继续今日冒险 ></button>
        <button class="btn btn-line" @click="goLibrary">去单词地图看看 ></button>
      </view>
    </view>

    <template v-else>
      <view class="card review-picker">
        <view class="heading">{{ unit ? unit.title : book ? book.name : '选择复习词书' }}</view>
        <button v-if="dueCount && !book" class="btn action" @click="startDue">复习今天到期的 {{ dueCount }} 词</button>
        <text class="muted">{{ unit ? '查看本次要练的单词' : book ? '选一个单元，集中练习' : '按词书和单元整理了需要复习的单词' }}</text>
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
          <view v-for="word in unit.words" :key="word.id" class="word review-row">
            <view><view class="spell">{{ word.spelling }}</view><text class="muted">{{ word.meaning }}</text></view>
          </view>
          <button class="btn action" @click="startReview">开始复习本单元（{{ unit.words.length }} 词）</button>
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
    <BrandBar />
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { onShow } from "@dcloudio/uni-app";
import { fetchChildren, fetchReview, fetchToday, fetchTextbooks, fetchWeekly, fetchWrongWords } from "../../api";
import type { Textbook, Word } from "../../types/api";
import BrandBar from "../../components/BrandBar.vue";
import { ensureLogin } from "../../utils/auth";
import { errorMessage } from "../../utils/format";
import { capturePracticeProfile, requirePracticeProfile } from "../../utils/practice-storage";

const items = ref<Word[]>([]);
const dueCount = ref(0);
const catalog = ref<Textbook[]>([]);
const weeklyCount = ref(0);
const loading = ref(true);
const errorText = ref("");
const bookId = ref("");
const unitId = ref("");
let requestId = 0;

const groups = computed(() => {
  const words = new Map<string, Word[]>();
  for (const word of items.value) {
    const key = word.unitId || "unassigned";
    const list = words.get(key) || [];
    list.push(word);
    words.set(key, list);
  }
  const result = catalog.value.map(book => ({
    id: book.id, name: book.name,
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

function backLevel() {
  if (unit.value) unitId.value = "";
  else { bookId.value = ""; unitId.value = ""; }
}
function startDue() { uni.navigateTo({ url: '/pages/study/play?mode=review' }); }

function startReview() {
  if (unit.value) uni.navigateTo({ url: "/pages/study/play?mode=review&unitId="+encodeURIComponent(unit.value.id) });
}
function goHome() { uni.switchTab({ url: "/pages/home/index" }); }
function goLibrary() { uni.switchTab({ url: "/pages/library/index" }); }
async function load() {
  const id = ++requestId;
  loading.value = true;
  errorText.value = "";
  try {
    await fetchChildren();
    if (id !== requestId) return;
    const profile = capturePracticeProfile();
    const [wrong, due, weekly, books, today] = await Promise.all([fetchWrongWords(), fetchReview(), fetchWeekly(), fetchTextbooks(), fetchToday()]);
    if (id !== requestId) return;
    requirePracticeProfile(profile);
    dueCount.value = today.reviewDue || 0;
    catalog.value = books.items;
    items.value = [...new Map([...wrong.items, ...due.words].map(word => [word.id, word])).values()];
    weeklyCount.value = weekly.studiedCount;
    if (!book.value) bookId.value = "";
    if (!unit.value) unitId.value = "";
  } catch (error) {
    if (id === requestId) errorText.value = errorMessage(error);
  } finally {
    if (id === requestId) loading.value = false;
  }
}
onShow(() => { if (ensureLogin()) void load(); });
</script>

<style scoped>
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
</style>
