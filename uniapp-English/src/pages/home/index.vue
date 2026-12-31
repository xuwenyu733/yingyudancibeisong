<template>
  <view class="page" :class="gradeTheme(task?.child?.grade)">

    <view class="top">
      <view>
        <view class="hello">{{ greeting }}</view>
        <text class="muted">{{ heroTitle }}</text>
      </view>
      <view class="meta">
        <text class="meta-item chip">📅 {{ errorText ? '本机练习' : streakMessage(task?.streak) }}</text>
        <template v-if="!errorText && task?.child">
          <text v-if="player.walletStatus==='ready'" class="meta-item chip">⭐ {{ player.points }} 商城积分</text>
          <text v-else-if="player.walletStatus==='checking'" class="meta-item chip" role="status">正在核对积分…</text>
          <button v-else class="meta-item parent wallet-retry" aria-label="重新核对商城积分" @click="retryWallet">
            {{ player.balanceCheckedAt ? '上次 '+player.points+' 分 · 点此核对' : '积分暂未确认 · 重试' }}
          </button>
        </template>
        <button v-if="syncLabel" class="meta-item parent" @click="continuity.refresh(true)">{{ syncLabel }}</button>
        <button class="meta-item parent" @click="goParent">家长入口</button>
      </view>
    </view>

    <!-- #ifdef H5 -->
    <view v-if="sharedDesign && task?.child && !errorText" class="card shared-design">
      <view>
        <text class="last-practice-title">收到一份小屋布置</text>
        <text class="muted last-practice-note">先看看摆设和需要的积分，预览不会改动你的小屋。</text>
      </view>
      <view class="design-actions">
        <button class="btn btn-line" @click="hideDesign">暂不查看</button>
        <button class="btn" :disabled="openingDesign" @click="previewDesign">预览装修</button>
      </view>
    </view>
    <!-- #endif -->

    <view v-for="entry in homePractice.cards" :key="entry.sessionId" class="card last-practice" aria-label="继续未完成的练习">
      <view>
        <text class="last-practice-title">{{ entry.title }}</text>
        <text class="muted last-practice-note">{{ practiceReturnLabel(entry) }}</text>
      </view>
      <button class="btn btn-line" @click="continuePractice(entry)">{{ entry.waiting ? '查看提交状态' : entry.fresh ? '从第一题开始' : '继续上次练习' }}</button>
    </view>

    <view v-if="homePractice.more.length" class="card extra-drafts">
      <button class="btn btn-line" :aria-expanded="showMoreDrafts" @click="showMoreDrafts = !showMoreDrafts">
        {{ showMoreDrafts ? '收起其他练习' : '其他未完成练习' }}（{{ homePractice.more.length }}）
      </button>
      <template v-if="showMoreDrafts">
        <view class="last-practice" v-for="entry in homePractice.more" :key="entry.sessionId">
          <view><text class="last-practice-title">{{ entry.title }}</text><text class="muted last-practice-note">{{ practiceReturnLabel(entry) }}</text></view>
          <button class="btn btn-line" :aria-label="entry.title + '，' + practiceReturnLabel(entry)" @click="continuePractice(entry)">{{entry.fresh ? '从第一题开始' : '继续练习'}}</button>
        </view>
      </template>
    </view>
    <view v-if="lastRecap || nextReview" class="card last-practice" aria-label="上次练习与下次复习">
      <view>
        <text v-if="lastRecap?.evidenceVersion === 2 && lastRecap.corrected.length" class="last-practice-title">上次自己改对了 {{ lastRecap.corrected.length }} 个词 · {{ lastRecap.corrected.slice(0, 3).join('、') }}</text>
        <text v-else-if="lastRecap" class="last-practice-title">{{ homePractice.score }}</text>
        <text v-if="nextReview" class="muted last-practice-note">{{ nextReview }}。</text>
      </view>
      <button v-if="lastRecap" class="btn btn-line" @click="openRecap">{{ homePractice.recapAction }}</button>
    </view>

    <view v-if="loading" class="card muted" role="status">正在加载今日计划…</view>
    <view v-else-if="errorText" class="card">{{ errorText }}<button class="btn btn-line" @click="load">刷新今日计划</button></view>

    <view v-else-if="task?.needChild" class="card">
      <view class="heading" role="heading" aria-level="1">先给孩子建档</view>
      <text class="muted">建档后才能开始今日任务。</text>
      <button class="btn action" @click="goCreate">创建档案</button>
    </view>

    <template v-else>
      <view class="card hero wq-lesson-hero">
        <view class="hero-plan">
          <view class="hero-copy">
            <text class="tag green">{{ homePractice.tag || (dueCount ? '今日任务' : task?.textbook?.name || shortTitle.tag) }}</text>
            <text v-if="!taskHeading && (task?.textbook || localDraft) && shortTitle.number" class="unit-prefix">{{ shortTitle.number }}</text>
            <view class="heading" role="heading" aria-level="1">{{ taskHeading || shortTitle.title }}</view>
            <view class="muted goal-line">
              <text>{{ workload.text }}</text>
              <text v-if="canStart && !homePractice.current?.waiting" class="estimate">预计 {{ studyMinutes(homePractice.current ? homePractice.current.total-homePractice.current.position+1 : dueCount ? Math.min(3,dueCount) : task?.newBatchSize || task?.words.length || 1,homePractice.current?.query.focus,task?.child?.grade) }}</text>
            </view>
            <text class="muted" v-if="workload.review">{{ workload.review }}</text>
            <view v-if="workload.goal" class="progress" role="progressbar" aria-label="今日新词进度"
              aria-valuemin="0" :aria-valuenow="workload.value" :aria-valuemax="workload.goal">
              <view class="progress-fill wq-fill" :style="{ width: workload.progress }" />
            </view>
            <text v-if="homePractice.current" class="muted batch-hint">{{ practiceReturnLabel(homePractice.current) }}</text>
            <text v-else-if="!localDraft && batchHint(task)" class="muted batch-hint">{{ batchHint(task) }}</text>
            <button class="btn action wq-start" @click="start">{{ startLabel }}</button>
              <button v-if="dueCount && task?.newBatchSize && !localDraft" class="batch-new" @click="startNewBatch">先学 {{ task.newBatchSize }} 个新词</button>
          </view>
          <image class="hero-art" aria-hidden="true" mode="aspectFit"
            :src="isJunior ? '/static/illustrations/home-junior.png' : '/static/illustrations/home-primary.png'" />
        </view>
        <view v-if="task?.recallReady || task?.recall30Ready" class="recall-row">
            <text class="muted recall-note">想看还记得多少？可以在复习前先试试，不计分。</text>
          <button v-if="task?.recallReady" class="btn btn-line" @click="startRecall(7)">七天记忆小测 · {{ task.recallReady }} 词{{ (task.recallTotal || 0) > task.recallReady ? '（共 ' + task.recallTotal + ' 词待测）' : '' }}</button>
          <button v-if="task?.recall30Ready" class="btn btn-line" @click="startRecall(30)">三十天记忆小测 · {{ task.recall30Ready }} 词{{ (task.recall30Total || 0) > task.recall30Ready ? '（共 ' + task.recall30Total + ' 词待测）' : '' }}</button>
        </view>
      </view>

      <view id="hub-anchor">
        <LearningHub v-if="task?.child" ref="hub" :key="task.child.id" :plan="task" :books="books" :drafts="localChoices" @resume="continuePractice"
          :status="routeStatus" :mistakes="wrongCount" :mistakes-failed="wrongFailed" @retry-mistakes="retrySection('wrong')" @start="startFromHub" @retry="loadRoute" />
      </view>
      <view class="card route">
        <view class="route-header">
          <view class="route-title" role="heading" aria-level="2">{{ isJunior ? "学习路线" : "我的冒险路线" }}</view>
          <button class="pick-book" @click="showHub('units')">按词书选单元</button>
        </view>
        <button v-for="(unit, index) in routeUnits" :key="unit.id"
          class="route-item" :aria-current="task?.unit?.id === unit.id ? 'step' : undefined" :class="{ current: task?.unit?.id === unit.id }" @click="showHub('units', unit.id)">
          <text class="dot">{{ unit.order ?? index + 1 }}</text>
          <view class="unit-detail">
            <text class="unit-name">{{ unit.title }}</text>
            <text class="muted">已学 {{ unit.learnedCount || 0 }} / {{ unit.wordCount }} 词{{ unit.unitTest?.status === 'done' ? ' · 已测试' : unit.unitTest?.status === 'started' ? ' · 待交卷' : '' }}</text>
          </view>
          <text aria-hidden="true">›</text>
        </button>
        <view v-if="routeStatus === 'loading'" role="status" class="muted">正在读取路线…</view>
        <view v-else-if="routeStatus === 'failed' || (task?.textbook && !currentBook)">
          <view class="muted" role="status">{{ canStart ? '路线暂时没加载出来，今天的练习可以照常做。' : '路线暂时没加载出来，请再试一次。' }}</view>
          <button class="btn btn-line" @click="loadRoute()">重新加载路线</button>
        </view>
        <text v-else-if="!routeUnits.length" class="muted">这本词书暂时没有单元</text>
      </view>
      <button v-if="weekFailed" :disabled="!!retrying" class="btn btn-line" @click="retrySection('week')">周报暂未读到，点此重新读取</button>
      <view v-if="isJunior" class="card">
        <view class="heading sm" role="heading" aria-level="1">我的学习节奏</view>
        <view v-if="weekly" class="bars" aria-label="近 7 天每天练习的词次">
          <view v-for="item in weekly?.daily || []" :key="item.date" class="bar-col">
            <text class="bar-num">{{ item.count }}</text>
            <view class="bar" :style="{ height: activityHeight(item.count, weeklyPeak) }" />
            <text class="muted">{{ item.date.slice(5) }}</text>
          </view>
        </view>
        <view class="goal-box">
          <text class="mod-title" role="heading" aria-level="2">{{ weekly ? '近 7 天共练习 ' + weekly.studiedCount + ' 词次' : '周报暂时无法读取' }}</text>
          <button class="report-link" @click="goReport">查看周报 ›</button>
        </view>
      </view>

      <view v-else class="card">
        <view class="row-between">
          <view>
            <view class="heading sm" role="heading" aria-level="1">每一点努力都算数</view>
            <text class="muted">{{weekFailed ? '暂时无法读取最近的练习记录' : '最近 '+(recentDays.length || 5)+' 天的学习记录'}}</text>
          </view>
          <button class="report-link" @click="goReport">查看学习周报 ›</button>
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
    <BrandBar :child-text="brandChildText" />
  </view>
</template>

<script setup lang="ts">
import { streakMessage, activityHeight, studyMinutes } from "../../utils/learning-copy";
import { batchHint, dailyHeading, homeWorkload, studyAction, compactHeading } from '../../utils/today-plan';
import { practiceHome } from '../../utils/practice-home';
import { gradeTheme } from '../../../../packages/design-system/grade'
import { changedPlan, createContinuityMonitor } from '../../utils/continuity';
import { syncPendingPractice } from '../../utils/practice-submission';
import { syncRoomEvidence } from '../../utils/room-lesson';
import LearningHub from '../../components/LearningHub.vue';
import type { HubPanel, HubQuery } from '../../utils/use-learning-hub';
import { capturePracticeProfile, localPracticeChoices, type PracticeReturn, practiceReturnLabel, practiceProfileIsCurrent, readPractice, readPracticeRecap } from '../../utils/practice-storage';
import { reviewPreviewText } from '../../utils/practice-recap';
import { studyDay, untilNextStudyDay } from '../../utils/study-day';
import { takeSection } from '../../utils/home-section';
import { computed, nextTick, ref, watch } from "vue";
import { onHide, onShow } from "@dcloudio/uni-app";
import { fetchChildren, fetchTextbooks, fetchToday, fetchWeekly, fetchWrongWords } from "../../api";
import type { Textbook, TodayTask, WeeklyReport } from "../../types/api";
import BrandBar from "../../components/BrandBar.vue";
import { usePlayerStore } from "../../stores/player";
import { ensureLogin } from "../../utils/auth";
import { errorMessage, gradeLabel } from "../../utils/format";

// #ifdef H5
import { incomingDesign, dismissDesign } from '../../utils/shared-design';
const sharedDesign = ref(incomingDesign());
const openingDesign = ref(false);
function hideDesign() {
  sharedDesign.value = '';
  dismissDesign();
}
function previewDesign() {
  if (!sharedDesign.value || openingDesign.value || !stillShown(shownPlan)) return;
  openingDesign.value = true;
  uni.navigateTo({
    url: '/pages/room/index?design=' + encodeURIComponent(sharedDesign.value),
    success: hideDesign,
    complete: () => { openingDesign.value = false; },
  });
}
// #endif

const player = usePlayerStore();
const task = ref<TodayTask | null>(null);
const hub = ref<InstanceType<typeof LearningHub> | null>(null);
function showHub(panel: HubPanel, id?: string) {
  if (!stillShown(shownPlan)) return;
  hub.value?.show(panel, id);
  void nextTick(() => {
    // #ifdef H5
    document.getElementById('learning-hub')?.scrollIntoView({ block: 'start' });
    // #endif
    // #ifndef H5
    uni.pageScrollTo({ selector: '#hub-anchor', duration: 0 });
    // #endif
  });
}
let launching = false;
function startFromHub(query: HubQuery) {
  if (launching || !stillShown(shownPlan)) return;
  launching = true;
  const location = Object.entries(query).filter(([, v]) => !!v).map(([k, v]) => k + '=' + encodeURIComponent(v!)).join('&');
  uni.navigateTo({ url: '/pages/study/play?' + location, complete: () => { launching = false; } });
}
const books = ref<Textbook[]>([]);
const weekly = ref<WeeklyReport | null>(null);
const wrongFailed=ref(false), weekFailed=ref(false)
const retrying=ref('')
async function retrySection(section:'week'|'wrong'){
  if(retrying.value)return
  const owner=capturePracticeProfile()
  retrying.value=section
  try{
    if(section==='week'){
      const result=await fetchWeekly()
      if(practiceProfileIsCurrent(owner)&&result.child?.id===owner.childId){weekly.value=result;weekFailed.value=false}
    }else{
      const result=await fetchWrongWords()
      if(practiceProfileIsCurrent(owner)){wrongCount.value=result.items.length;wrongFailed.value=false}
    }
  }catch{/* The original, scoped retry stays visible. */}
  finally{retrying.value=''}
}
const wrongCount = ref<number>();
const errorText = ref("");
const loading = ref(true);
let loadVersion = 0;
let active = false;
let checkedDay = '';
let dayTimer: ReturnType<typeof setTimeout> | undefined;

const brandChildText = computed(() => {
  const child = task.value?.child;
  if (!child) return "";
  return `${child.nickname} · ${gradeLabel(child.grade)}`;
});
const isJunior = computed(() => (task.value?.child?.grade || 0) >= 7);
const workload = computed(() => homeWorkload(task.value,homePractice.value.current));
const localDraft = ref(readPractice('normal||today|'));
const localChoices = ref(localPracticeChoices());
const lastRecap = ref(readPracticeRecap());
let shownPractice = capturePracticeProfile();
let shownPlan = shownPractice;
const nextReview = computed(() => reviewPreviewText(
  task.value ? task.value.nextReview : lastRecap.value?.result.nextReview,
  task.value?.day,
));
function refreshPractice() {
  shownPractice = capturePracticeProfile();
  player.hydrate();
  localDraft.value = readPractice('normal||today|');
  localChoices.value = localPracticeChoices();
  lastRecap.value = readPracticeRecap();
}
const canStart = computed(() => !!localDraft.value || (task.value?.words.length || 0) > 0);
const dueCount = computed(() => task.value?.reviewDue || 0);
const homePractice = computed(() => practiceHome(
  localChoices.value, localDraft.value?.sessionId, dueCount.value > 0, !!errorText.value, lastRecap.value,
));
const greeting = computed(() => {
  const name = task.value?.child?.nickname || "小朋友";
  return isJunior.value ? name + '，今天也进步一点点' : `你好，${name}！`;
});
const heroTitle = computed(() =>
  isJunior.value ? "按自己的节奏，完成今天的学习" : "每天一点点，英语大不同",
);
const unitTitle = computed(() =>
  isJunior.value
    ? task.value?.unit?.title || "今日单词练习"
    : task.value?.unit?.title || "今天一起学单词",
);
const startLabel = computed(() => homePractice.value.action || studyAction(task.value, localDraft.value));
const taskHeading = computed(() => dailyHeading(task.value, canStart.value,homePractice.value.current));
const shortTitle = computed(() => compactHeading(localDraft.value?.title || unitTitle.value));
const currentBook = computed(() => {
  const id = task.value?.textbook?.id;
  return books.value.find((item) => item.id === id) || null;
});
const routeUnits = computed(() => currentBook.value?.units || []);
const weeklyPeak = computed(() => Math.max(1, ...(weekly.value?.daily.map(item => item.count) || [])));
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

const syncLabel = ref('');
const showMoreDrafts = ref(false);
watch(() => task.value?.child?.id, () => { showMoreDrafts.value = false; });
const continuity = createContinuityMonitor(isInForeground, value => { syncLabel.value = value; });

function scheduleDayCheck() {
  clearTimeout(dayTimer);
  if (isInForeground()) dayTimer = setTimeout(checkStudyDay, untilNextStudyDay() + 50);
}

function checkStudyDay() {
  continuity.refresh();
  if (!isInForeground()) { clearTimeout(dayTimer); return; }
  if (checkedDay !== studyDay() || !practiceProfileIsCurrent(shownPractice)) void load();
  else scheduleDayCheck();
}

const routeStatus = ref<'loading' | 'ready' | 'failed'>('loading');
let routeRevision = 0;

async function loadRoute(keepCurrent = false) {
  const serial = ++routeRevision;
  const version = loadVersion;
  const profile = capturePracticeProfile();
  const current = () => serial === routeRevision && version === loadVersion && practiceProfileIsCurrent(profile);
  if (!keepCurrent) {
    routeStatus.value = 'loading';
    books.value = [];
  }
  try {
    const result = await fetchTextbooks();
    if (!current()) return;
    books.value = result.items;
    routeStatus.value = 'ready';
  } catch {
    if (current() && !keepCurrent) routeStatus.value = 'failed';
  }
}

function retryWallet(){
  if (!active || !practiceProfileIsCurrent(shownPlan)) { void load(); return; }
  if (player.walletStatus!=='checking') void player.refreshWallet().catch(()=>undefined);
}
function load() { return readHome(false); }
function reconnectHome() {
  // Keep the open unit and flipped cards while reconciling the same plan.
  const sameDay = checkedDay === studyDay();
  void readHome(sameDay && !!task.value?.child && !errorText.value &&
    routeStatus.value === 'ready' && practiceProfileIsCurrent(shownPlan));
}

async function readHome(keepCurrent: boolean) {
  continuity.stop();
  const version = ++loadVersion;
  const current = () => active && version === loadVersion;
  checkedDay = studyDay();
  scheduleDayCheck();
  loading.value = !keepCurrent;
  errorText.value = "";
  refreshPractice();
  if (!keepCurrent) {
    task.value = null;
    weekly.value = null;
    wrongFailed.value=weekFailed.value=false
    wrongCount.value = undefined;
  }
  // #ifdef H5
  if (navigator.onLine === false) {
    errorText.value = '当前离线。联网后会刷新今日计划。';
    loading.value = false;
    return;
  }
  // #endif
  void syncRoomEvidence();
  try {
    await fetchChildren();
    if (!current()) return;
    if (keepCurrent && !practiceProfileIsCurrent(shownPlan)) { void load(); return; }
    void loadRoute(keepCurrent);
    const profile = capturePracticeProfile();
    const stillSelected = () => current() && practiceProfileIsCurrent(profile);
    refreshPractice();
    void player.refreshWallet().catch(() => undefined);
    let request = 0;
    async function readPlan() {
      const serial = ++request;
      const latest = () => current() && serial === request;
      void fetchWeekly().then(result => { if (latest() && stillSelected()) {weekly.value=result;weekFailed.value=false}; }).catch(()=>{if(latest()&&stillSelected())weekFailed.value=true});
      void fetchWrongWords().then(result => { if (latest() && stillSelected()) {wrongCount.value=result.items.length;wrongFailed.value=false}; }).catch(()=>{if(latest()&&stillSelected())wrongFailed.value=true});
      try {
        const result = await fetchToday();
        if (latest() && stillSelected()) {
          shownPlan = capturePracticeProfile();
          task.value = result;
          errorText.value = '';
          refreshPractice();
        }
      } catch (error) { if (latest()) errorText.value = errorMessage(error); }
    }
    const monitoring = continuity.start(profile, async (settled, manual, plan) => {
      if (!stillSelected()) return;
      refreshPractice();
      if (settled || manual) void player.refreshWallet().catch(() => undefined);
      if (settled || manual || changedPlan(plan, task.value?.child)) {
        await Promise.all([loadRoute(true), readPlan()]);
      }
    });
    if (!monitoring) void syncPendingPractice().then(submitted => {
      if (!stillSelected()) return;
      refreshPractice();
      if (submitted) {
        void player.refreshWallet().catch(() => undefined);
        void loadRoute();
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

function startNewBatch() {
  if (task.value?.newBatchSize && stillShown(shownPlan)) uni.navigateTo({ url: "/pages/study/play?focus=today" });
}

function start() {
  if (!stillShown(task.value ? shownPlan : shownPractice)) return;
  if (homePractice.value.current) return continuePractice(homePractice.value.current);
  if (!canStart.value) { showHub(task.value?.studiedToday ? 'learned' : 'units'); return; }
  uni.navigateTo({ url: "/pages/study/play?focus=today" + (dueCount.value ? "&mode=review" : "") });
}

function continuePractice(entry: PracticeReturn) {
  if (!stillShown(shownPractice)) return;
  // A second tab may have finished or replaced the draft since the last paint.
  const saved = localPracticeChoices().find(item => item.sessionId === entry.sessionId);
  if (!saved) { void load(); return; }
  const query = Object.entries(saved.query).filter(([, value]) => value)
    .map(([key, value]) => key + '=' + encodeURIComponent(value!)).join('&');
  uni.navigateTo({ url: '/pages/study/play?' + query });
}

function goCreate() {
  uni.navigateTo({ url: "/pages/child/create" });
}

watch(hub, component => {
  const pending = component && takeSection();
  if (pending) showHub(pending);
}, { flush: 'post' });
function goParent() {
  uni.switchTab({ url: "/pages/parent/index" });
}
function goReport() {
  uni.navigateTo({ url: "/pages/report/index" });
}

function connectivityChanged(event: { isConnected: boolean }) {
  if (event.isConnected && active) reconnectHome();
}

// #ifdef H5
function storageChanged(event: StorageEvent) {
  if (!active) return;
  if (!practiceProfileIsCurrent(shownPractice) || event.key === null || event.key === 'wq_token' || event.key === 'wq-daily-goal-change' ||
    event.key === 'wq-practice-recap-v1:' + shownPractice.account + ':' + shownPractice.childId ||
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
    window.addEventListener('online',reconnectHome);
    // #endif
  }
  active = true;
  // Returning to this same unit should refresh the plan, without unmounting
  // its mask and selection. Never retain the previous child's cards.
  const keepCards=hub.value?.hasOpenCards() && task.value?.child?.id===shownPlan.childId &&
    practiceProfileIsCurrent(shownPlan) && checkedDay===studyDay();
  void readHome(!!keepCards);
});
onHide(() => {
  continuity.stop();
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
  window.removeEventListener('online',reconnectHome);
  // #endif
});
</script>

<style scoped>
.extra-drafts{display:grid;gap:12px;margin:12px 0;}
.extra-drafts .last-practice{margin:0;border-top:1px solid #dce9e1;padding-top:12px}
.extra-drafts .btn{white-space:normal;min-height:44px;height:auto}
.recall-row button.btn{height:auto;white-space:normal;line-height:1.45;min-width:0;overflow-wrap:anywhere}

.shared-design { margin: 20rpx 0; border-color: #9ed7c9; }
.design-actions { display: flex; flex-wrap: wrap; gap: 16rpx; margin-top: 20rpx; }
.design-actions .btn { flex: 1 0 210rpx; margin: 0; min-height: 44px; }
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
  flex: 1 1 auto;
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
  color: #075e50;
  font-weight: 750;
  font-size: 22rpx;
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
  color: #516a72;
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
  color: #075e50;
}

.day.today {
  background: #fff3e4;
  color: #964d06;
}

.day-label {
  font-size: 20rpx;
}
.hello {font-size:clamp(22px,5.8vw,33px);line-height:1.32;}
.top {margin-bottom:14px;}
.meta-item {font-size:clamp(12px,3.1vw,16px);padding:6px 2px;color:#204d50;min-height:36px;}
.hero {padding:clamp(15px,4vw,26px);overflow:hidden;
  }
.hero-plan {display:grid;grid-template-columns:minmax(0,54fr) minmax(0,46fr);align-items:center;}
.hero-copy {min-width:0;position:relative;z-index:1;}
@media(max-width:375px){
  .hero .hero-plan {grid-template-columns:minmax(0,61fr) minmax(0,39fr)}
  .hero .hero-plan .hero-art {width:116%;margin-left:-4%;}
  .hero .hero-copy .batch-hint {text-wrap:pretty;}
}
.hero-copy .unit-prefix {display:block;color:var(--wq-accent);font-size:14px;line-height:1.45;font-weight:700;margin-top:6px;}
.hero-copy .unit-prefix + .heading {margin-top:1px;}
.hero-copy .heading {text-wrap:balance;overflow-wrap:anywhere;color:var(--wq-ink);line-height:1.25;font-size:clamp(21px,5.8vw,33px);}
.hero-copy .tag {white-space:normal;max-width:100%;box-sizing:border-box;background:#fffefa;color:var(--wq-accent);height:auto;padding:4px 9px;}
.hero-art {display:block;width:122%;margin-left:-7%;height:clamp(140px,41vw,265px);mix-blend-mode:multiply;pointer-events:none;}
.goal-line {font-size:clamp(12px,3vw,16px);color:#395d5a;}
.hero .progress {margin:10px 0 14px;background:var(--wq-rail);}
.hero .btn.action {width:100%;margin:0;min-height:46px;padding:10px 5px;}
.recall-row {display:flex;gap:7px;margin-top:16px;flex-wrap:wrap;}
.hero .recall-row .btn {flex:auto;margin:0;padding:8px 4px;font-size:clamp(12px,3.2vw,16px);}
.module {align-items:center;text-align:center;padding:12px 5px;min-width:0;}
.module .icon {width:clamp(38px,10vw,57px);height:clamp(38px,10vw,57px);border-radius:14px;background:#e7f4ff;}
.module:nth-child(2) .icon {background:#f3edff;}
.module:nth-child(3) .icon {background:#fff2db;}
.module .muted {font-size:clamp(12px,2.8vw,15px);line-height:1.45;}
.mod-title,.route-title {font-size:clamp(15px,3.8vw,19px);}
.route-item {align-items:center;gap:12px;}
.route-item .dot {width:30px;height:30px;line-height:30px;font-size:14px;}
.route-item.current .dot {background:#087660;}
.meta {flex-wrap:wrap;align-items:stretch;}
.meta-item {min-height:44px;line-height:1.4;overflow-wrap:anywhere;}
.parent {color:#075c51;white-space:nowrap;margin:0;padding:5px 9px;min-width:74px;}
.parent::after {border:0;}
.parent:focus-visible {outline:3px solid #08775b;outline-offset:2px;}
.day-label,.bar-col .muted {font-size:clamp(11px,2.8vw,15px);}
.hero.wq-lesson-hero {
  border-color:var(--wq-edge);border-radius:var(--wq-curve);
  background:var(--wq-hero);
}
.hero-copy .goal-line {display:flex;flex-wrap:wrap;gap:3px 12px;align-items:center;font-size:13px;line-height:1.45;}
.goal-line .estimate {white-space:nowrap;}
.bars {height:120px;gap:2px;}
.bar-col {min-width:0;gap:4px;}
.bar-num {font-size:12px;color:var(--wq-ink);font-weight:700;}
.bar-col .muted {white-space:nowrap;font-variant-numeric:tabular-nums;}
.goal-box {display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;padding:6px 9px;}
.goal-box .mod-title {font-size:13px;}
.report-link {display:flex;align-items:center;justify-content:center;min-height:40px;line-height:1.4;margin:0;background:transparent;color:#086052;font-size:13px;font-weight:700;padding:3px 6px;}
.report-link::after {border:0;}
.route-header{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.pick-book{font-size:14px;color:#09674b;background:#e4f6ec;margin:0;line-height:44px;min-height:44px;font-weight:650;padding:0 11px;border-radius:14px}
.route-item{width:100%;box-sizing:border-box;text-align:left;line-height:1.45;color:#18364b;background:#f8fbf9;padding:10px;margin:8px 0 0;border-radius:15px}
.unit-detail{flex:1;min-width:0;overflow-wrap:anywhere;display:flex;flex-direction:column}
.route-item .unit-name{font-size:16px}
.route-item::after,.pick-book::after{border:0}
.batch-hint,.recall-note {display:block;text-wrap:balance;line-height:1.55;font-size:14px;margin:7px 0;flex-basis:100%;grid-column:1 / -1}
.batch-new {background:#fff;border:1px solid #badccc;padding:9px 15px;border-radius:16px;min-height:44px;color:#116049;font-size:15px;font-weight:700;cursor:pointer;line-height:1.35;margin:10px 0 0;width:100%}
</style>
