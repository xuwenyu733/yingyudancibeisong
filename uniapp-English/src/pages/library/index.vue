<template>
  <view class="page">
    <view class="head">
      <view class="title">选一本单词书，开启新地图 ☀</view>
      <text class="muted">选择年级和册别，也可以直接搜索单元</text>
    </view>

    <view class="search">
      <text>🔍</text>
      <input aria-label="搜索词书、出版社或单元" v-model="keyword" placeholder="搜索词书、出版社或单元" />
    </view>

    <view class="filters">
      <view class="stage-switch">
        <button
          class="stage-item"
          :class="{ active: stage === 'primary' }"
          @click="switchStage('primary')"
        >
          小学
        </button>
        <button
          class="stage-item"
          :class="{ active: stage === 'junior' }"
          @click="switchStage('junior')"
        >
          初中
        </button>
      </view>

      <picker mode="selector" :range="gradeLabels" :value="gradePickerIndex" @change="onGrade">
        <view class="pill select">
          <text class="pill-text">{{ gradeFilterLabel }}</text>
          <text class="chevron">▾</text>
        </view>
      </picker>

      <picker mode="selector" :range="volumes" :value="volumePickerIndex" @change="onVolume">
        <view class="pill select">
          <text class="pill-text">{{ volumeFilterLabel }}</text>
          <text class="chevron">▾</text>
        </view>
      </picker>

      <button class="all-link" @click="showAllBooks">清除筛选</button>
    </view>

    <view v-if="loading" class="card" role="status">正在读取词书…</view>
    <view v-else-if="errorText" class="card" role="alert">{{ errorText }}<button class="btn btn-line" @click="loadBooks">重新加载词书</button></view>
    <view v-else-if="!currentBook" class="card">没找到符合条件的词书。可以换个关键词，或点上方的“清除筛选”。</view>
    <template v-else>
      <view class="card current">
        <view class="book-head">
          <image class="cover" src="/static/illustrations/story-book.svg" mode="aspectFit" aria-hidden="true" />
          <view>
            <view class="heading ellipsis">{{ bookTitle(currentBook) }}</view>
            <text class="muted ellipsis book-sub">
              {{ bookCaption(currentBook, gradeLabel(currentBook.grade)) }}
            </text>
          </view>
        </view>
        <view class="row-between muted">
          <text>{{ currentBook.units.length }} 个单元</text>
          <text>共 {{ totalWords }} 词</text>
        </view>


        <view
          v-for="unit in currentBook.units"
          :key="unit.id"
          class="unit" role="button"
          @click="openUnit(unit)"
        >
          <view>
            <view class="unit-title">{{ unit.title }}</view>
            <text class="muted">{{ unit.wordCount }} 词</text>
          </view>
          <text :class="unit.locked ? 'lock' : 'go'">
            {{ unit.locked ? "待解锁" : unit.id === currentUnitId ? "继续闯关 ›" : "去闯关 ›" }}
          </text>
        </view>
      </view>

      <view class="card map">
        <view class="heading sm">冒险地图</view>
        <image class="map-art" src="/static/illustrations/trail.svg" mode="aspectFit" aria-hidden="true" />
        <view
          v-for="unit in mapUnits"
          :key="unit.id"
          class="node" role="button" @click="openUnit(unit)"
          :class="{ active: !unit.locked && unit.id === currentUnitId, locked: unit.locked }"
        >
          <text class="node-icon">{{ unit.locked ? "🔒" : unit.id === currentUnitId ? "🦊" : "📍" }}</text>
          <view>
            <text class="unit-title">{{ unit.title }}</text>
            <text class="muted">{{ unit.locked ? "待解锁" : unit.id === currentUnitId ? "当前学习" : "可挑战" }}</text>
          </view>
        </view>
      </view>

      <view class="next">
        <view class="heading sm">🛤 下一段旅程</view>
        <view class="next-grid">
          <view v-for="book in nextBooks" :key="book.id" class="card next-card book-option" role="button" @click="selectBook(book.id)">
            <image class="cover small" src="/static/illustrations/story-book.svg" mode="aspectFit" aria-hidden="true" />
            <text class="unit-title">{{ bookTitle(book) }}</text>
            <text class="muted">{{ bookCaption(book, gradeLabel(book.grade)) }}</text>
            <text class="go">查看单元 ›</text>
          </view>
          <view v-if="!nextBooks.length" class="card next-card">
            <text class="unit-title">没有其他匹配的词书了</text>
            <text class="muted">切换年级或册别，可以查看其他词书。</text>
          </view>
        </view>
      </view>

      <button class="foot" @click="goParent">去家长中心切换词书 ›</button>
    </template>
    <BrandBar />
  </view>
</template>

<script setup lang="ts">
import { bookTitle, bookCaption, matchesBook } from "../../utils/learning-copy";
import { computed, ref } from "vue";
import { onShow } from "@dcloudio/uni-app";
import { fetchChildren, fetchTextbooks, fetchToday } from "../../api";
import type { Textbook, TodayTask, UnitView } from "../../types/api";
import BrandBar from "../../components/BrandBar.vue";
import { ensureLogin } from "../../utils/auth";
import { errorMessage, gradeLabel } from "../../utils/format";

const books = ref<Textbook[]>([]);
const task = ref<TodayTask | null>(null);
const errorText = ref("");
const loading = ref(true);
let refreshId = 0;
const stage = ref<"primary" | "junior">(
  (uni.getStorageSync("wq_stage") as "primary" | "junior") || "primary",
);
const grade = ref(3);
const volume = ref("全部");
const keyword = ref("");
const selectedBookId = ref("");

const gradeOptions = computed(() =>
  stage.value === "junior" ? [7, 8, 9] : [1, 2, 3, 4, 5, 6],
);
const gradeLabels = computed(() => ["全部年级", ...gradeOptions.value.map((item) => gradeLabel(item))]);
const gradePickerIndex = computed(() => {
  if (!grade.value) return 0;
  const index = gradeOptions.value.findIndex((item) => item === grade.value);
  return index >= 0 ? index + 1 : 0;
});
const gradeFilterLabel = computed(() =>
  grade.value ? gradeLabel(grade.value) : "全部年级",
);
const filteredByStage = computed(() =>
  books.value.filter((item) =>
    stage.value === "junior" ? item.grade >= 7 : item.grade <= 6,
  ),
);
const volumes = computed(() => {
  const set = new Set(filteredByStage.value.map((item) => item.volume).filter(Boolean));
  return ["全部册别", ...set];
});
const volumeFilterLabel = computed(() =>
  volume.value === "全部" || volume.value === "全部册别" ? "全部册别" : volume.value,
);
const volumePickerIndex = computed(() =>
  Math.max(0, volumes.value.findIndex((item) => item === volumeFilterLabel.value)),
);
const filtered = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  return filteredByStage.value.filter((item) => {
    if (grade.value && item.grade !== grade.value) return false;
    if (volume.value !== "全部" && volume.value !== "全部册别" && item.volume !== volume.value) {
      return false;
    }
    return matchesBook(item, q);
  });
});
const currentBook = computed(() => {
  const id = selectedBookId.value || task.value?.textbook?.id;
  return filtered.value.find((item) => item.id === id) || filtered.value[0] || null;
});

// Keep the active lesson in view even when it is beyond the first four units.
const currentUnitId = computed(() => currentBook.value && currentBook.value.id === task.value?.textbook?.id
  ? task.value.unit?.id : undefined)
const mapUnits = computed(() => {
  const units = currentBook.value?.units || []
  const current = units.findIndex(unit => unit.id === currentUnitId.value)
  const start = Math.max(0, Math.min(current - 1, units.length - 4))
  return units.slice(start, start + 4)
})

const totalWords = computed(
  () => currentBook.value?.units.reduce((sum, unit) => sum + unit.wordCount, 0) || 0,
);

const nextBooks = computed(() =>
  filtered.value.filter((item) => item.id !== currentBook.value?.id),
);

function switchStage(next: "primary" | "junior") {
  stage.value = next;
  try { uni.setStorageSync("wq_stage", next); } catch { /* The filter still works in this view. */ }
  grade.value = 0;
  volume.value = "全部";
}
function onGrade(event: { detail: { value: string | number } }) {
  const index = Number(event.detail.value);
  grade.value = index <= 0 ? 0 : gradeOptions.value[index - 1] || 0;
}
function onVolume(event: { detail: { value: string | number } }) {
  const next = volumes.value[Number(event.detail.value)] || "全部册别";
  volume.value = next === "全部册别" ? "全部" : next;
}
function showAllBooks() {
  grade.value = 0;
  volume.value = "全部";
  keyword.value = "";
  selectedBookId.value = "";
}
function selectBook(id: string) {
  selectedBookId.value = id;
  uni.pageScrollTo({scrollTop:0,duration:180});
}
function openUnit(unit: UnitView) {
  if (unit.locked) {
    goParent();
    return;
  }
  uni.navigateTo({ url: `/pages/study/play?unitId=${unit.id}` });
}
function goParent() {
  uni.switchTab({ url: "/pages/parent/index" });
}

onShow(loadBooks);
function loadBooks() {
  if (!ensureLogin()) return;
  const request = ++refreshId;
  loading.value = true;
  errorText.value = "";
  fetchChildren()
    .then(async (children) => {
      const [textbookResult, today] = await Promise.all([fetchTextbooks(), fetchToday()]);
      if (request !== refreshId) return;
      books.value = textbookResult.items;
      task.value = today;
      const current =
        children.items.find((item) => item.id === children.currentChildId) || children.items[0];
      if (current) {
        selectedBookId.value = current.textbookId || "";
        grade.value = current.grade;
        stage.value = current.grade >= 7 ? "junior" : "primary";
      }
    })
    .catch((error: unknown) => {
      if (request === refreshId) errorText.value = errorMessage(error);
    }).finally(() => { if (request === refreshId) loading.value = false; });
}
</script>

<style scoped>
.head {
  margin-bottom: 16rpx;
}

.title {
  font-size: 38rpx;
  font-weight: 800;
  line-height: 1.35;
}

.search {
  display: flex;
  align-items: center;
  gap: 12rpx;
  height: 80rpx;
  padding: 0 24rpx;
  border-radius: 999rpx;
  background: #fff;
  border: 2rpx solid #e6eee9;
  margin-bottom: 16rpx;
}

.search input {
  flex: 1;
  font-size: 26rpx;
}

.filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8rpx;
  width: 100%;
  margin-bottom: 18rpx;
  overflow: hidden;
}

.filters > picker {
  flex: 1 1 0;
  min-width: 0;
  max-width: 160rpx;
}

.stage-switch {
  flex: 0 1 auto;
  display: flex;
  align-items: center;
  padding: 3rpx;
  border-radius: 999rpx;
  background: #eef3f0;
  border: 2rpx solid #e6eee9;
  min-width: 0;
}

.stage-item {
  min-width: 0;
  height: 48rpx;
  padding: 0 12rpx;
  border-radius: 999rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #6b7c8f;
  font-size: 20rpx;
  font-weight: 700;
  white-space: nowrap;
}

.stage-item.active {
  background: #2eb086;
  color: #fff;
}

.pill.select {
  width: 100%;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 4rpx;
  height: 52rpx;
  padding: 0 12rpx;
  min-width: 0;
}

.pill-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 20rpx;
}

.chevron {
  flex: none;
  color: #506677;
  font-size: 12px;
  line-height: 1;
}

.all-link {
  flex: 0 1 auto;
  margin-left: 4rpx;
  min-width: 0;
  max-width: 160rpx;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: #249672;
  font-size: 20rpx;
  font-weight: 750;
}

.book-head {
  display: flex;
  gap: 16rpx;
  align-items: center;
  margin-bottom: 16rpx;
}

.book-head > view:last-child {
  flex: 1;
  min-width: 0;
}

.book-sub {
  display: block;
}

.cover {
  width: 88rpx;
  height: 108rpx;
  border-radius: 18rpx;
  background: linear-gradient(160deg, #dff4ea, #fff4df);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 40rpx;
}

.cover.small {
  width: 64rpx;
  height: 80rpx;
  font-size: 28rpx;
}

.heading {
  font-size: 34rpx;
  font-weight: 800;
}

.heading.sm {
  font-size: 30rpx;
  font-weight: 800;
  margin-bottom: 12rpx;
}

.row-between {
  display: flex;
  justify-content: space-between;
  gap: 12rpx;
}

.progress {
  margin: 12rpx 0 8rpx;
}

.unit {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 18rpx;
  padding-top: 18rpx;
  border-top: 1rpx solid #eef2f7;
}

.unit-title {
  display: block;
  font-size: 28rpx;
  font-weight: 750;
}

.go {
  color: #249672;
  font-weight: 750;
}

.lock {
  color: #9aa7b5;
  font-weight: 700;
}

.map {
  background: linear-gradient(180deg, #f7fcf9 0%, #eef7f2 100%);
}

.node {
  display: flex;
  gap: 16rpx;
  align-items: center;
  padding: 16rpx;
  border-radius: 20rpx;
  background: rgba(255, 255, 255, 0.85);
  border: 2rpx solid #e6eee9;
  margin-top: 12rpx;
}

.node.active {
  border-color: #2eb086;
  background: #e8f7f0;
}

.node.locked {
  opacity: 0.65;
}

.node-icon {
  font-size: 34rpx;
}

.next {
  margin-top: 8rpx;
}

.next-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12rpx;
}

.next-card {
  margin: 0;
}

.foot {
  display: block;
  margin-top: 16rpx;
  color: #249672;
  font-weight: 750;
  font-size: 24rpx;
}
.title {font-size:clamp(18px,5.2vw,28px);}
.search {border-radius:15px;height:46px;}
.search input {font-size:15px;}
.filters {overflow:visible;gap:5px;margin-bottom:14px;}
.filters > picker {max-width:none;flex:1 1 0;}
.pill.select {height:42px;padding:0 6px;}
.stage-item,.pill-text,.all-link {font-size:clamp(12px,3.1vw,16px);}
.all-link,.foot {padding:0 2px;line-height:1.4;background:transparent;}
.all-link::after,.foot::after {border:0;}
.all-link {margin:0;color:#086553;min-width:54px;min-height:44px;display:flex;justify-content:center;align-items:center;}
.stage-item {height:40px;padding:0 8px;background:transparent;color:#455e65;}
.stage-item.active {background:#067b67;}
.cover {background:#e1f2ff;flex:none;border-radius:14px;}
.book-head > view {min-width:0;}
.book-head .heading {font-size:clamp(16px,4.5vw,25px);white-space:normal;}
.unit {border-radius:13px;padding:12px;background:#f3f8f6;border:1px solid #e2efe8;gap:8px;}
.go,.lock {flex:none;font-size:13px;}
.go {color:#076151;}
.lock {color:#586974;}
.map {position:relative;overflow:hidden;background:#e2f6ee;}
.map .heading {margin-top:0;line-height:38px;}
.map-art {position:absolute;right:10px;top:2px;width:38%;height:56px;pointer-events:none;}
.node {position:relative;margin-top:8px;background:rgba(255,255,255,.93);gap:10px;min-height:44px;}
.node.active {border-color:#198469;background:rgba(250,255,250,.86);}
.node.locked {opacity:1;}
.node .muted {margin-left:8px;}
@media(max-width:359px){.filters{display:grid;grid-template-columns:1fr 1fr;} .stage-item {flex:1;} .all-link {max-width:none;} }
.next-grid .next-card {display:grid;align-content:center;gap:4px 10px;}
.next-grid .book-option {grid-template-columns:40px minmax(0,1fr) auto;align-items:center;min-height:80px;}
.book-option .cover {grid-area:1/1/3/2;width:40px;height:44px;}
.book-option .unit-title {grid-area:1/2/2/3;}
.book-option .muted {grid-area:2/2/3/3;}
.book-option .go {grid-area:1/3/3/4;font-size:13px;font-weight:700;white-space:nowrap;}
.book-option .muted,.book-option .unit-title {overflow-wrap:anywhere;line-height:1.4;}
.next-grid .book-option:active {background:#e6f6ee;}
.foot {display:flex;align-items:center;justify-content:center;min-height:44px;font-size:14px;color:#096151;}
@media(min-width:700px){.next-grid {grid-template-columns:repeat(auto-fit,minmax(278px,1fr));}}
</style>
