<template>
  <view class="room-page">
    <view class="bar" :style="barStyle">
      <button class="page-back" :aria-label="fromPracticeResult ? '返回练习结果' : '返回伙伴页'" @click="back" />
      <text class="title" :class="{ 'title-feedback': roomSrc && tip, fade: roomSrc && tipFading }" role="status" aria-live="polite">{{ roomSrc && tip ? tip : slowEntry ? "小屋还没显示？" : "学习小屋" }}</text>
      <view class="bar-actions">
        <button v-if="roomSrc && !profileChanged" class="back task-entry" @click="openTasks">任务列表</button>
        <!-- #ifdef APP-PLUS -->
        <button class="back ghost" @click="toggleOrientation">横竖切换</button>
        <!-- #endif -->
        <!-- #ifdef H5 -->
        <button v-if="!profileChanged && slowEntry" class="back ghost" :disabled="connecting" @click="reload">重新连接</button>
        <!-- #endif -->
        <button v-if="!profileChanged && !slowEntry" class="back ghost" :disabled="connecting" @click="reload">刷新</button>
      </view>
    </view>

    <view class="stage">
      <view v-if="profileChanged" class="profile-change">
        <text role="status">{{ signedOut ? "账号已退出，之前的小屋已关闭。" : "档案已切换，之前的小屋已关闭。" }}</text>
        <button class="btn" @click="reload">{{ signedOut ? "返回登录" : "进入我的小屋" }}</button>
      </view>
      <!-- #ifdef H5 -->
      <iframe
        v-if="roomSrc"
        :key="handoff?.hostId"
        class="frame"
        :src="roomSrc"
        title="我的学习小屋"
        allow="autoplay; fullscreen"
        allowfullscreen
      />
      <!-- #endif -->

      <!-- #ifdef APP-PLUS || MP-WEIXIN -->
      <web-view v-if="roomSrc" :key="handoff?.hostId" class="frame" :src="roomSrc" @message="onMessage" @error="roomLoadFailed" />
      <!-- #endif -->

      <!-- Keep transient feedback in the header. The live room has controls along every edge. -->
      <view v-if="tip && !roomSrc" class="tip" role="status">
        {{ tip }}
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from "vue";
import { onHide, onLoad, onReady, onShow } from "@dcloudio/uni-app";
import { usePlayerStore } from "../../stores/player";
import { roomActivity, recordRoomEvidence, syncRoomEvidence, type RoomActivity } from "../../utils/room-lesson";
import { buildAuthenticatedRoomUrl, createNativeRoomOrientation } from "../../utils/room-bridge";
import { capturePracticeProfile, practiceProfileIsCurrent, type PracticeProfile } from "../../utils/practice-storage";
import { acknowledgedRoomRewards, readRoomHostMessage } from "../../utils/room-entry-contract";
import { chromePadStyle, hydrateSafeArea, statusBarPx } from "../../utils/safe-area";

const BAR_CONTENT = 44;
const barStyle = computed(() => chromePadStyle(BAR_CONTENT));

const player = usePlayerStore();
const roomOrientation = createNativeRoomOrientation();
const roomSrc = ref("");
const connecting = ref(false);
const slowEntry = ref(false);
let entryTimer: ReturnType<typeof setTimeout> | undefined;
function clearEntryHint() {
  if (entryTimer !== undefined) clearTimeout(entryTimer);
  entryTimer = undefined;
  slowEntry.value = false;
}
const profileChanged = ref(false);
const signedOut = ref(false);
let openingProfile: PracticeProfile | undefined;
const tip = ref("");
const tipFading = ref(false);
let activity: RoomActivity | undefined;
let handoff: Awaited<ReturnType<typeof buildAuthenticatedRoomUrl>> | undefined;
const fromPracticeResult = ref(false);
onLoad(query => {
  activity = roomActivity(query?.activity);
  const pages = getCurrentPages();
  fromPracticeResult.value = !!activity && pages[pages.length - 2]?.route === 'pages/study/result';
});
let roomGeneration = 0;
let pageActive = false;
let layoutTimer: ReturnType<typeof setTimeout> | null = null;
let tipTimer: ReturnType<typeof setTimeout> | null = null;

function clearTipTimer() {
  if (tipTimer) {
    clearTimeout(tipTimer);
    tipTimer = null;
  }
}

function showTip(message: string, sticky = false) {
  clearTipTimer();
  tipFading.value = false;
  tip.value = message;
  if (sticky) return;
  tipTimer = setTimeout(() => {
    tipFading.value = true;
    tipTimer = setTimeout(() => {
      tip.value = "";
      tipFading.value = false;
      tipTimer = null;
    }, 320);
  }, 3200);
}

function dismissTip() {
  clearTipTimer();
  tip.value = "";
  tipFading.value = false;
}

function handleCreditsApplied(room: NonNullable<typeof handoff>, detail: unknown) {
  if (!room.pendingIds.length) return;
  const acknowledged = new Set(acknowledgedRoomRewards(room.pendingIds, detail));
  if (acknowledged.size && player.clearPending(acknowledged)) {
    room.pendingIds = room.pendingIds.filter(id => !acknowledged.has(id));
  }
  if (!pageActive) return;
  if (room.pendingIds.length) showTip("部分奖励下次进屋继续同步");
  else showTip(`学习奖励已同步 · ${acknowledged.size} 条`);
}

/** App：把原生子 webview 顶下去，露出自定义薄荷绿顶栏 */
function layoutAppWebview() {
  // #ifdef APP-PLUS
  try {
    if (!pageActive || !roomSrc.value) return;
    hydrateSafeArea();
    const pages = getCurrentPages();
    const page = pages[pages.length - 1] as {
      $getAppWebview?: () => {
        children: () => Array<{ setStyle: (style: Record<string, unknown>) => void }>;
      };
    };
    const current = page?.$getAppWebview?.();
    const child = current?.children?.()?.[0];
    if (!child) return;
    const top = Math.max(statusBarPx.value, 0) + BAR_CONTENT;
    const screenHeight = Number(plus.display.resolutionHeight) || uni.getSystemInfoSync().windowHeight;
    const height = Math.max(120, screenHeight - top);
    child.setStyle({
      top: `${top}px`,
      height: `${height}px`,
      scalable: false,
    });
  } catch {
    /* 基座差异忽略 */
  }
  // #endif
}

function scheduleLayout() {
  // #ifdef APP-PLUS
  clearLayoutTimer();
  if (!pageActive) return;
  layoutTimer = setTimeout(() => {
    layoutAppWebview();
    layoutTimer = null;
  }, 320);
  // #endif
}

function clearLayoutTimer() {
  if (layoutTimer) clearTimeout(layoutTimer);
  layoutTimer = null;
}

function checkRoomProfile() {
  const profile = handoff?.profile ?? openingProfile;
  if (profile && practiceProfileIsCurrent(profile)) return;
  if (!profile && !profileChanged.value) return;
  ++roomGeneration;
  clearEntryHint();
  connecting.value = false;
  handoff = undefined;
  openingProfile = undefined;
  roomSrc.value = "";
  activity = undefined;
  fromPracticeResult.value = false;
  clearLayoutTimer();
  dismissTip();
  signedOut.value = !capturePracticeProfile().session.token;
  profileChanged.value = true;
}

async function refresh() {
  if (!pageActive) return;
  const serial = ++roomGeneration;
  clearEntryHint();
  connecting.value = true;
  handoff = undefined;
  openingProfile = capturePracticeProfile();
  player.hydrate(); hydrateSafeArea(); roomSrc.value = "";
  showTip("正在连接你的小屋…", true);
  try {
    const entry = await buildAuthenticatedRoomUrl(activity);
    if (serial !== roomGeneration) return;
    if (!practiceProfileIsCurrent(entry.profile)) throw new Error("档案刚发生切换，请重新打开小屋。");
    handoff = entry;
    roomSrc.value = entry.url;
    // #ifdef H5
    // Unreachable iframes can still fire load. Never reload a slow or lightweight room automatically.
    entryTimer = setTimeout(() => { slowEntry.value = true; }, 12000);
    // #endif
    dismissTip();
    await nextTick();
    if (serial === roomGeneration) scheduleLayout();
  } catch (error) {
    if (serial === roomGeneration) checkRoomProfile();
    if (serial === roomGeneration) showTip(error instanceof Error ? error.message : "小屋连接未完成，请点击刷新重试", true);
  } finally {
    if (serial === roomGeneration) connecting.value = false;
  }
}

function reload() {
  if (connecting.value) return;
  if (!profileChanged.value) {
    checkRoomProfile();
    if (profileChanged.value) return;
  }
  if (profileChanged.value && !capturePracticeProfile().session.token) {
    uni.reLaunch({ url: "/pages/auth/login" });
    return;
  }
  profileChanged.value = false;
  signedOut.value = false;
  void refresh();
}

function roomLoadFailed() {
  if (!pageActive || !roomSrc.value) return;
  roomSrc.value = "";
  showTip("小屋网页未能打开，请检查网络后点刷新。", true);
}

// #ifdef APP-PLUS
function toggleOrientation() {
  const { windowWidth, windowHeight } = uni.getSystemInfoSync();
  const direction = windowWidth > windowHeight ? "portrait" : "landscape";
  if (!roomOrientation.set(direction)) showTip("暂时无法切换屏幕方向");
  else scheduleLayout();
}
// #endif

let openingTasks = false;
function openTasks() {
  checkRoomProfile();
  if (!roomSrc.value || profileChanged.value || openingTasks) return;
  openingTasks = true;
  uni.navigateTo({ url: '/pages/pet/tasks', complete: () => { openingTasks = false; } });
}

function back() {
  checkRoomProfile();
  clearEntryHint();
  pageActive = false;
  clearLayoutTimer();
  ++roomGeneration;
  roomOrientation.leave();
  let returnToPreviousPage = fromPracticeResult.value;
  // #ifdef APP-PLUS
  returnToPreviousPage = !profileChanged.value && getCurrentPages().length > 1;
  // #endif
  if (returnToPreviousPage) {
    uni.navigateBack({ fail: () => uni.switchTab({ url: "/pages/pet/index" }) });
    return;
  }
  uni.switchTab({ url: "/pages/pet/index" });
}

function acceptRoomMessage(value: unknown) {
  // Mini Program WebViews can deliver a final batch while the room page is closing.
  checkRoomProfile();
  const room = handoff;
  if (!room || !practiceProfileIsCurrent(room.profile)) return false;
  const message = readRoomHostMessage(room.hostId, value);
  if (!message) return false;
  clearEntryHint();
  if (message.event === "room-lesson-completed") {
    // Validate the lesson completed in the current handoff, including follow-up
    // activities selected in the same visit after the requested lesson.
    const recorded = recordRoomEvidence(message.detail, room.childId);
    if (pageActive) showTip(recorded ? "已存到本机，联网后同步" : "暂时无法保存任务记录。");
  } else if (message.event === "host-credits-applied") {
    handleCreditsApplied(room, message.detail);
  } else {
    return true;
  }
  return false;
}

function onMessage(event: { detail?: { data?: unknown[] } }) {
  const messages = event.detail?.data;
  if (!Array.isArray(messages)) return;
  let exit = false;
  for (const value of messages.slice(0, 50)) if (acceptRoomMessage(value)) exit = true;
  if (exit && pageActive) back();
}

// #ifdef H5
// A tab switch can unmount this page without onHide, hashchange or
// another resize. Read the destination on the next task, after uni routes.
function scheduleOrientationCheck() {
  setTimeout(() => window.dispatchEvent(new Event("learning-route-change")), 0);
}

function onWindowMessage(event: MessageEvent) {
  const frame = document.querySelector(".room-page iframe") as HTMLIFrameElement | null;
  if (!frame || event.source !== frame.contentWindow || !roomSrc.value || event.origin !== new URL(roomSrc.value, location.href).origin) return;
  const data = event.data as { protocolVersion?: number; type?: string };
  if (data?.protocolVersion !== 1 || data.type !== "event") return;
  if (acceptRoomMessage(data) && pageActive) back();
}
// #endif

onReady(scheduleLayout);

onMounted(() => {
  uni.onWindowResize(scheduleLayout);
  uni.onNetworkStatusChange?.(onRoomNetworkChange);
  // #ifdef H5
  window.addEventListener("message", onWindowMessage);
  window.addEventListener("storage", checkRoomProfile);
  window.addEventListener("focus", checkRoomProfile);
  window.addEventListener("pageshow", checkRoomProfile);
  document.addEventListener("visibilitychange", checkRoomProfile);
  // #endif
});

function onRoomNetworkChange(event: { isConnected: boolean }) { if (event.isConnected) void syncRoomEvidence(); }

onUnmounted(() => {
  clearEntryHint();
  uni.offNetworkStatusChange?.(onRoomNetworkChange);
  pageActive = false;
  uni.offWindowResize(scheduleLayout);
  clearLayoutTimer();
  ++roomGeneration;
  handoff = undefined;
  openingProfile = undefined;
  clearTipTimer();
  roomOrientation.leave();
  // #ifdef H5
  scheduleOrientationCheck();
  window.removeEventListener("message", onWindowMessage);
  window.removeEventListener("storage", checkRoomProfile);
  window.removeEventListener("focus", checkRoomProfile);
  window.removeEventListener("pageshow", checkRoomProfile);
  document.removeEventListener("visibilitychange", checkRoomProfile);
  // #endif
});

onShow(() => {
  // #ifdef H5
  scheduleOrientationCheck();
  // #endif
  roomOrientation.enter();
  void syncRoomEvidence();
  pageActive = true;
  const previous = handoff?.profile ?? openingProfile;
  if (previous && !practiceProfileIsCurrent(previous)) {
    // A restored selection still needs a fresh ticket. Never carry the previous task across profiles.
    const current = capturePracticeProfile();
    if (previous.childId === current.childId && previous.session.token === current.session.token &&
        previous.session.generation === current.session.generation) {
      activity = undefined;
      fromPracticeResult.value = false;
    } else checkRoomProfile();
  }
  if (profileChanged.value) return;
  void refresh();
});
onHide(() => {
  clearEntryHint();
  // #ifdef H5
  scheduleOrientationCheck();
  // #endif
  pageActive = false;
  clearLayoutTimer();
  ++roomGeneration;
  roomSrc.value = "";
  clearTipTimer();
  roomOrientation.leave();
});
</script>

<style scoped>
.room-page {
  height: 100vh;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  background: #f3eddd;
  overflow: hidden;
}

.bar {
  position: relative;
  z-index: 20;
  box-sizing: border-box;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-right: 12px;
  padding-left: 8px;
  background: rgba(247, 244, 238, 0.98);
  border-bottom: 1px solid #e5dcc7;
  backdrop-filter: blur(8px);
}

.title {
  flex: 1;
  min-width: 0;
  text-align: center;
  font-weight: 800;
  font-size: 15px;
  color: #465341;
}

.bar-actions { display: flex; align-items: center; gap: 6px; }

.back {
  min-width: 56px;
  height: 32px;
  line-height: 32px;
  padding: 0 12px;
  border-radius: 999px;
  margin: 0;
  border: 0;
  background: #587553;
  color: #ffffff;
  font-size: 12px;
}

.back.ghost {
  background: #fffdfa;
  color: #53674e;
  border: 1px solid #dddcc9;
}
.back::after { border: 0; }

.stage {
  position: relative;
  flex: 1;
  min-height: 0;
  width: 100%;
}

.profile-change {
  display: grid;
  place-items: center;
  align-content: center;
  height: 100%;
  gap: 16px;
  padding: 0 20px;
  text-align: center;
  color: #465341;
}

.frame {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border: 0;
  background: #f3eddd;
}

.tip {
  position: absolute;
  left: 10px;
  right: 10px;
  bottom: calc(10px + env(safe-area-inset-bottom));
  z-index: 5;
  padding: 8px 12px;
  border-radius: 12px;
  font-size: 12px;
  line-height: 1.45;
  color: #5b4636;
  background: rgba(255, 249, 235, 0.94);
  border: 1px solid rgba(214, 184, 140, 0.55);
  box-shadow: 0 6px 18px rgba(70, 50, 20, 0.12);
  pointer-events: none;
}
.bar .title-feedback {
  font-size: 12px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.bar .title-feedback.fade { opacity: 0; transition: opacity 0.28s ease; }
@media (orientation: landscape) and (max-height: 500px) {
  .bar { padding-right: max(10px, env(safe-area-inset-right)); padding-left: max(10px, env(safe-area-inset-left)); gap: 6px; }
  .back { height: 28px; line-height: 28px; font-size: 11px; }
  .title { font-size: 13px; }
  .tip { left: max(10px, env(safe-area-inset-left)); right: calc(86px + env(safe-area-inset-right)); padding: 5px 9px; font-size: 11px; pointer-events: none; }
}
.bar {background:#f9faf1; border-bottom-color:#d5e5d8;}
.bar .title {color:#245343;}
.bar .back {height:40px;line-height:38px;font-size:13px;border-radius:14px;}
.room-page .page-back {background:#fff;border-color:#d1e0d3;}
@media(max-width: 480px) {
  .bar .back { padding: 0 7px; min-width: 42px; font-size: 12px; white-space: nowrap; }
  .bar .bar-actions { gap: 4px; }
  .bar .title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
}
</style>
