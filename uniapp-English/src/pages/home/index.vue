<template>
  <view class="page">

    <view class="top">
      <view>
        <view class="hello">{{ greeting }}</view>
        <text class="muted">{{ heroTitle }}</text>
      </view>
      <view class="meta">
        <text class="meta-item chip">📅 连续 {{ task?.streak || 0 }} 天</text>
        <text class="meta-item chip">⭐ {{ player.points }} 积分</text>
        <text class="meta-item parent" @click="goParent">家长入口</text>
      </view>
    </view>

    <view v-if="continuation && (!continuation.isDaily || dueCount || errorText || continuation.waiting)" class="card last-practice" aria-label="继续未完成的练习">
      <view>
        <text class="last-practice-title">{{ continuation.title }}</text>
        <text class="muted last-practice-note">{{ continuation.waiting ? '答案已写在这台设备上，等待提交。' : `上次做到第 ${continuation.position} / ${continuation.total} 题` }}</text>
      </view>
      <button class="btn btn-line" @click="continuePractice">{{ continuation.waiting ? '查看提交状态' : '继续上次练习' }}</button>
    </view>

    <view v-if="lastRecap || nextReview" class="card last-practice" aria-label="上次练习与下次复习">
      <view>
        <text v-if="lastRecap?.evidenceVersion === 2 && lastRecap.corrected.length" class="last-practice-title">上次自己改对了 {{ lastRecap.corrected.length }} 个词 · {{ lastRecap.corrected.slice(0, 3).join('、') }}</text>
        <text v-else-if="lastRecap" class="last-practice-title">上次练习已完成</text>
        <text v-if="nextReview" class="muted last-practice-note">{{ nextReview }}。</text>
      </view>
      <button v-if="lastRecap" class="btn btn-line" @click="openRecap">回看上次练习</button>
    </view>

    <view v-if="loading" class="card muted" role="status">正在加载今日计划…</view>
    <view v-else-if="errorText" class="card">{{ errorText }}<button class="btn btn-line" @click="load">刷新今日计划</button></view>

    <view v-else-if="task?.needChild" class="card">
      <view class="heading">先给孩子建档</view>
      <text class="muted">建档后才能开始今日任务。</text>
      <button class="btn action" @click="goCreate">创建档案</button>
    </view>

    <template v-else>
      <!-- 例图03 小学 / 例图05 初中：文案左、插画右撑满纵向 -->
      <view class="card hero">
        <view class="hero-copy">
          <view class="heading">{{ unitTitle }}</view>
          <text class="muted goal-line">
            {{ task?.reviewDue ? "预计 1–2 分钟" : "预计 3–5 分钟" }} · 每日新词目标 {{ dailyGoal }} 个
          </text>
          <view class="progress">
            <view class="progress-fill" :style="{ width: progress }" />
          </view>
          <button class="btn action" :disabled="!canStart" @click="start">{{ startLabel }}</button>
          <button v-if="task?.recallReady" class="btn btn-line" @click="startRecall(7)">七天记忆小测 · {{ task.recallReady }} 词</button>
          <button v-if="task?.recall30Ready" class="btn btn-line" @click="startRecall(30)">三十天记忆小测 · {{ task.recall30Ready }} 词</button>
        </view>
        <image
          class="hero-art"
          :src="isJunior ? '/static/illustrations/home-junior.png?v=20261110w' : '/static/illustrations/home-primary.png?v=20261110w'"
          mode="aspectFill"
        />
      </view>

      <view class="card route">
        <view class="route-title">{{ isJunior ? "学习路线" : "我的冒险路线" }}</view>
        <view
          v-for="(unit, index) in routeUnits"
          :key="unit.id"
          class="route-item"
          :class="{
            current: task?.unit?.id === unit.id,
            locked: unit.locked,
          }"
        >
          <text class="dot">{{ unit.locked ? "🔒" : index + 1 }}</text>
          <view>
            <text class="unit-name">
              {{ isJunior ? `主题 ${index + 1} · ${unit.title}` : unit.title }}
            </text>
            <text class="muted">{{ unit.locked ? "待解锁" : unit.wordCount + " 词" }}</text>
          </view>
        </view>
        <text v-if="!routeUnits.length" class="muted">{{ task ? "这本词书暂时没有单元" : "加载路线中…" }}</text>
      </view>

      <view class="modules">
        <view class="card module" @click="start">
          <text class="icon">📖</text>
          <text class="mod-title">今日练习</text>
          <text class="muted">今日可学新词 {{ task?.newRemaining ?? 0 }} 个</text>
        </view>
        <view class="card module" @click="goWrong">
          <text class="icon">🔁</text>
          <text class="mod-title">复习小站</text>
          <text class="muted">{{ dueCount ? dueCount + ' 个词已到期' : '错词本 ' + wrongCount + ' 词' }}</text>
        </view>
        <view v-if="isJunior" class="card module" @click="goReport">
          <text class="icon">📊</text>
          <text class="mod-title">本周练习</text>
          <text class="muted">{{ weekly?.studiedCount || 0 }} 词</text>
        </view>
        <view v-else class="card module" @click="goPet">
          <text class="icon">🏠</text>
          <text class="mod-title">伙伴小屋</text>
          <text class="muted">学习赚积分，装扮小屋</text>
        </view>
      </view>

      <view v-if="isJunior" class="card">
        <view class="heading sm">我的学习节奏</view>
        <view class="bars">
          <view v-for="(item, index) in weekly?.daily || []" :key="item.date" class="bar-col">
            <view class="bar" :style="{ height: Math.max(12, item.count * 4) + 'rpx' }" />
            <text class="muted">{{ weekdays[index] || item.date.slice(5) }}</text>
          </view>
        </view>
        <view class="goal-box">
          <text class="mod-title">给自己的小目标</text>
          <text class="muted">每天一点，稳稳向前</text>
        </view>
      </view>

      <view v-else class="card">
        <view class="row-between">
          <view>
            <view class="heading sm">每一点努力都算数</view>
            <text class="muted">最近 {{ recentDays.length || 5 }} 天的学习记录</text>
          </view>
          <text class="parent" @click="goReport">查看学习周报 ›</text>
        </view>
        <view class="days">
          <view
            v-for="day in recentDays"
            :key="day.label"
            class="day"
            :class="{ done: day.done, today: day.today }"
          >
            <text>{{ day.done ? "✓" : "·" }}</text>
            <text class="day-label">{{ day.label }}</text>
          </view>
        </view>
      </view>


    </template>
    <CoursePacks :child-id="practiceChild" :grade="task?.child?.grade" :receipt="lastRecap?.sessionId" />
    <BrandBar :child-text="brandChildText" />
  </view>
</template>

<script setup lang="ts">
import { syncPendingPractice } from '../../utils/practice-submission';
import { syncRoomEvidence } from '../../utils/room-lesson';
import CoursePacks from '../../components/CoursePacks.vue';
import { capturePracticeProfile, latestPracticeToContinue, practiceProfileIsCurrent, readPractice, readPracticeRecap } from '../../utils/practice-storage';
import { reviewPreviewText } from '../../utils/practice-recap';
import { studyDay, untilNextStudyDay } from '../../utils/study-day';
import { computed, ref } from "vue";
import { onHide, onShow } from "@dcloudio/uni-app";
import { fetchChildren, fetchTextbooks, fetchToday, fetchWeekly, fetchWrongWords } from "../../api";
import type { Textbook, TodayTask, WeeklyReport } from "../../types/api";
import BrandBar from "../../components/BrandBar.vue";
import { usePlayerStore } from "../../stores/player";
import { ensureLogin } from "../../utils/auth";
import { errorMessage, gradeLabel } from "../../utils/format";

const player = usePlayerStore();
const task = ref<TodayTask | null>(null);
const books = ref<Textbook[]>([]);
const weekly = ref<WeeklyReport | null>(null);
const wrongCount = ref(0);
const errorText = ref("");
const loading = ref(true);
let loadVersion = 0;
let active = false;
let checkedDay = '';
let dayTimer: ReturnType<typeof setTimeout> | undefined;
const weekdays = ["一", "二", "三", "四", "五", "六", "日"];

const brandChildText = computed(() => {
  const child = task.value?.child;
  if (!child) return "";
  return `${child.nickname} · ${gradeLabel(child.grade)}`;
});
const isJunior = computed(() => (task.value?.child?.grade || 0) >= 7);
const dailyGoal = computed(() =>
  Number(task.value?.child?.newWordsPerDay || (task.value?.child && uni.getStorageSync("wq_goal_"+task.value.child.id)) || task.value?.dailyLimit || 10),
);
const progress = computed(() => {
  const limit = task.value?.newLimit || task.value?.dailyLimit || 1;
  const done = Math.max(0, limit - (task.value?.newRemaining ?? limit));
  return `${Math.min(100, Math.round((done / limit) * 100))}%`;
});
const localDraft = ref(readPractice('normal||today|'));
const continuation = ref(latestPracticeToContinue());
const lastRecap = ref(readPracticeRecap());
let shownPractice = capturePracticeProfile();
let shownPlan = shownPractice;
const practiceChild = ref(shownPractice.childId);
const nextReview = computed(() => reviewPreviewText(
  task.value ? task.value.nextReview : lastRecap.value?.result.nextReview,
  task.value?.day,
));
function refreshPractice() {
  shownPractice = capturePracticeProfile();
  practiceChild.value = shownPractice.childId;
  player.hydrate();
  localDraft.value = readPractice('normal||today|');
  continuation.value = latestPracticeToContinue();
  lastRecap.value = readPracticeRecap();
}
const canStart = computed(() => !!localDraft.value || (task.value?.words.length || 0) > 0);
const dueCount = computed(() => task.value?.reviewDue || 0);
const greeting = computed(() => {
  const name = task.value?.child?.nickname || "小朋友";
  return isJunior.value ? "今天，也进步一点点" : `你好，${name}！`;
});
const heroTitle = computed(() =>
  isJunior.value ? "按自己的节奏，完成今天的学习" : "每天一点点，英语大不同",
);
const unitTitle = computed(() =>
  isJunior.value
    ? task.value?.unit?.title || "Unit · School life"
    : task.value?.unit?.title || "打个招呼，认识新朋友",
);
const startLabel = computed(() => {
  if (dueCount.value) return "先复习 " + Math.min(3, dueCount.value) + " 个词";
  if (localDraft.value?.waitingForSync) return "查看练习结果";
  if (localDraft.value) return "继续上次练习";
  if (!task.value) return "加载中...";
  if (!canStart.value) return "今天的练习已完成";
  return task.value.unit ? "继续 · " + task.value.unit.title : "开始今日练习";
});
const currentBook = computed(() => {
  const id = task.value?.textbook?.id;
  return books.value.find((item) => item.id === id) || books.value[0] || null;
});
const routeUnits = computed(() => currentBook.value?.units || []);
const recentDays = computed(() => {
  const days = weekly.value?.daily.slice(-5) || [];
  return days.map((item, index) => ({
    label: item.date.slice(5),
    done: item.count > 0,
    today: index === days.length - 1,
  }));
});

function isInForeground() {
  // #ifdef H5
  return active && !document.hidden;
  // #endif
  // #ifndef H5
  return active;
  // #endif
}

function scheduleDayCheck() {
  clearTimeout(dayTimer);
  if (isInForeground()) dayTimer = setTimeout(checkStudyDay, untilNextStudyDay() + 50);
}

function checkStudyDay() {
  if (!isInForeground()) { clearTimeout(dayTimer); return; }
  if (checkedDay !== studyDay() || !practiceProfileIsCurrent(shownPractice)) void load();
  else scheduleDayCheck();
}

async function load() {
  const version = ++loadVersion;
  const current = () => active && version === loadVersion;
  checkedDay = studyDay();
  scheduleDayCheck();
  loading.value = true;
  errorText.value = "";
  refreshPractice();
  task.value = null;
  weekly.value = null;
  wrongCount.value = 0;
  // #ifdef H5
  if (navigator.onLine === false) {
    errorText.value = '当前离线。联网后会刷新今日计划。';
    loading.value = false;
    return;
  }
  // #endif
  void syncRoomEvidence();
  if (!books.value.length) void fetchTextbooks().then(result => { if (current()) books.value = result.items; }).catch(() => {});
  try {
    await fetchChildren();
    if (!current()) return;
    const profile = capturePracticeProfile();
    const stillSelected = () => current() && practiceProfileIsCurrent(profile);
    refreshPractice();
    void player.refreshWallet().catch(() => undefined);
    let request = 0;
    async function readPlan() {
      const serial = ++request;
      const latest = () => current() && serial === request;
      void fetchWeekly().then(result => { if (latest() && stillSelected()) weekly.value = result; }).catch(() => {});
      void fetchWrongWords().then(result => { if (latest() && stillSelected()) wrongCount.value = result.items.length; }).catch(() => {});
      try {
        const result = await fetchToday();
        if (latest()) {
          shownPlan = capturePracticeProfile();
          task.value = result;
          errorText.value = '';
          refreshPractice();
        }
      } catch (error) { if (latest()) errorText.value = errorMessage(error); }
    }
    void syncPendingPractice().then(submitted => {
      if (!stillSelected()) return;
      refreshPractice();
      if (submitted) {
        void player.refreshWallet().catch(() => undefined);
        void readPlan();
      }
    });
    await readPlan();
  } catch (error) {
    if (current()) errorText.value = errorMessage(error);
  } finally {
    if (current()) loading.value = false;
  }
}

function stillShown(profile: typeof shownPractice) {
  if (practiceProfileIsCurrent(profile)) return true;
  void load();
  return false;
}

function startRecall(days: 7 | 30) {
  if (stillShown(shownPlan)) uni.navigateTo({ url: "/pages/study/play?focus=" + (days === 30 ? 'recall30' : 'recall') });
}

function openRecap() {
  if (stillShown(shownPractice) && lastRecap.value) {
    uni.navigateTo({ url: '/pages/study/result?receipt=' + encodeURIComponent(lastRecap.value.sessionId) });
  }
}

function start() {
  if (!stillShown(task.value ? shownPlan : shownPractice)) return;
  if (!canStart.value) { uni.showToast({ title: startLabel.value, icon: "none" }); return; }
  uni.navigateTo({ url: "/pages/study/play?focus=today" + (dueCount.value ? "&mode=review" : "") });
}

function continuePractice() {
  if (!stillShown(shownPractice) || !continuation.value) return;
  const query = Object.entries(continuation.value.query).filter(([, value]) => value)
    .map(([key, value]) => key + '=' + encodeURIComponent(value!)).join('&');
  uni.navigateTo({ url: '/pages/study/play?' + query });
}

function goCreate() {
  uni.navigateTo({ url: "/pages/child/create" });
}

function goWrong() {
  uni.switchTab({ url: "/pages/wrong/index" });
}
function goPet() {
  uni.switchTab({ url: "/pages/pet/index" });
}
function goParent() {
  uni.switchTab({ url: "/pages/parent/index" });
}
function goReport() {
  uni.navigateTo({ url: "/pages/report/index" });
}

function connectivityChanged(event: { isConnected: boolean }) {
  if (event.isConnected && active) void load();
}

// #ifdef H5
function storageChanged(event: StorageEvent) {
  if (!active) return;
  if (!practiceProfileIsCurrent(shownPractice) || event.key === null || event.key === 'wq_token' ||
    event.key.startsWith('wq-practice-child:')) void load();
  else refreshPractice();
}
// #endif

onShow(() => {
  if (!ensureLogin()) return;
  if (!active) {
    // #ifndef H5
    uni.onNetworkStatusChange?.(connectivityChanged);
    // #endif
    // #ifdef H5
    document.addEventListener('visibilitychange',checkStudyDay);
    window.addEventListener('focus',checkStudyDay);
    window.addEventListener('storage',storageChanged);
    window.addEventListener('online',load);
    // #endif
  }
  active = true;
  void load();
});
onHide(() => {
  active = false;
  loadVersion++;
  clearTimeout(dayTimer);
  // #ifndef H5
  uni.offNetworkStatusChange?.(connectivityChanged);
  // #endif
  // #ifdef H5
  document.removeEventListener('visibilitychange',checkStudyDay);
  window.removeEventListener('focus',checkStudyDay);
  window.removeEventListener('storage',storageChanged);
  window.removeEventListener('online',load);
  // #endif
});
</script>

<style scoped>
.last-practice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 24rpx 32rpx;
}

.last-practice-title { display: block; font-weight: 750; overflow-wrap: anywhere; }
.last-practice-note { display: block; margin-top: 8rpx; }
.last-practice .btn { width: auto; margin: 0; }

.top {
  margin-bottom: 16rpx;
}

.hello {
  font-size: 40rpx;
  font-weight: 800;
}

.meta {
  display: flex;
  width: 100%;
  gap: 12rpx;
  align-items: stretch;
  margin-top: 14rpx;
  box-sizing: border-box;
}

.meta-item {
  flex: 1;
  min-width: 0;
  justify-content: center;
  text-align: center;
  box-sizing: border-box;
}

.parent {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 10rpx 12rpx;
  border-radius: 999rpx;
  background: rgba(255, 255, 255, 0.8);
  border: 2rpx solid #e6eee9;
  color: #249672;
  font-weight: 750;
  font-size: 22rpx;
}

.hero {
  position: relative;
  overflow: hidden;
  background: #ffffff;
  min-height: 280rpx;
  padding: 28rpx 24rpx;
  display: flex;
  align-items: center;
}

.hero-copy {
  position: relative;
  z-index: 2;
  flex: 1;
  min-width: 0;
  max-width: 52%;
  padding-right: 12rpx;
}

.hero-art {
  position: absolute;
  top: 0;
  right: -20rpx;
  bottom: 0;
  z-index: 1;
  width: 56%;
  height: 100%;
  pointer-events: none;
}

.hero-copy .heading {
  margin: 0 0 10rpx;
  font-size: 30rpx;
  font-weight: 800;
  line-height: 1.3;
}

.goal-line {
  display: block;
  font-size: 22rpx;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.heading {
  margin: 12rpx 0;
  font-size: 36rpx;
  font-weight: 800;
}

.heading.sm {
  font-size: 30rpx;
  margin-bottom: 6rpx;
}

.progress {
  margin: 14rpx 0 18rpx;
}

.hero-copy .action {
  margin-top: 0;
  width: auto;
  min-width: 200rpx;
  height: 72rpx;
  line-height: 72rpx;
  padding: 0 24rpx;
  font-size: 26rpx;
}

.action {
  margin-top: 4rpx;
}

.modules {
  display: grid;
  grid-template-columns: 1fr 1fr 1fr;
  gap: 12rpx;
  margin-bottom: 20rpx;
}

.module {
  margin: 0;
  padding: 20rpx 16rpx;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.icon {
  font-size: 36rpx;
}

.mod-title {
  font-weight: 800;
  font-size: 26rpx;
}

.route-title {
  font-weight: 800;
  margin-bottom: 16rpx;
}

.route-item {
  display: flex;
  gap: 16rpx;
  align-items: flex-start;
  padding: 14rpx 0;
  opacity: 0.55;
}

.route-item.current,
.route-item.done {
  opacity: 1;
}

.route-item.current {
  padding: 14rpx;
  border-radius: 20rpx;
  background: #e8f7f0;
}

.dot {
  width: 44rpx;
  height: 44rpx;
  border-radius: 50%;
  background: #eef3f0;
  text-align: center;
  line-height: 44rpx;
  font-size: 20rpx;
  flex-shrink: 0;
}

.route-item.done .dot,
.route-item.current .dot {
  background: #2eb086;
  color: #fff;
}

.unit-name {
  display: block;
  font-weight: 750;
}

.bars {
  display: flex;
  align-items: flex-end;
  gap: 10rpx;
  height: 160rpx;
  margin-top: 16rpx;
}

.bar-col {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8rpx;
}

.bar {
  width: 18rpx;
  border-radius: 999rpx;
  background: #2eb086;
}

.goal-box {
  margin-top: 18rpx;
  padding: 16rpx;
  border-radius: 20rpx;
  background: #fff3e4;
}

.row-between {
  display: flex;
  justify-content: space-between;
  gap: 12rpx;
  align-items: flex-start;
}

.days {
  display: flex;
  gap: 12rpx;
  margin-top: 18rpx;
}

.day {
  flex: 1;
  height: 100rpx;
  border-radius: 20rpx;
  background: #f3f7f5;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6rpx;
  color: #6b7c8f;
}

.day.done {
  background: #e8f7f0;
  color: #249672;
}

.day.today {
  background: #fff3e4;
  color: #c56a12;
}

.day-label {
  font-size: 20rpx;
}
</style>
