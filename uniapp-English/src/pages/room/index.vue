<template>
  <view class="room-page" :data-entry-state="surfaceReady ? 'ready' : slowEntry ? 'delayed' : roomSrc || connecting ? 'opening' : 'unavailable'">
    <view class="bar" :style="barStyle">
      <button class="page-back" :aria-label="fromTaskList ? '返回任务列表' : fromPracticeResult ? '返回练习结果' : sharedDesign ? '返回今日冒险' : fromBag ? '返回背包' : '返回伙伴页'" @click="back" />
      <text class="title" :class="{ 'title-feedback': roomSrc && tip, fade: roomSrc && tipFading }" role="status" aria-live="polite">{{ roomSrc && tip ? tip : slowEntry ? "小屋还没显示？" : "学习小屋" }}</text>
      <view class="bar-actions">
        <button v-if="roomSrc && !profileChanged && !fromTaskList" class="back task-entry" @click="openTasks">任务列表</button>
        <!-- #ifdef APP-PLUS -->
        <button class="back ghost" @click="toggleOrientation">横竖切换</button>
        <!-- #endif -->
        <button v-if="!profileChanged && slowEntry" class="back ghost" :disabled="connecting" @click="reload">重新连接</button>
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
        allow="autoplay"
        allowfullscreen
      />
      <!-- #endif -->

      <!-- #ifdef APP-PLUS || MP-WEIXIN -->
      <web-view v-if="roomSrc" :key="handoff?.hostId" class="frame" :src="roomSrc" :data-host-id="handoff?.hostId" @message="onMessage" @error="roomLoadFailed" />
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
import { roomActivity, takeCourseActivity, recordRoomReport, syncRoomEvidence, type RoomActivity } from "../../utils/room-lesson";
import { buildAuthenticatedRoomUrl, createNativeRoomOrientation } from "../../utils/room-bridge";
import { capturePracticeProfile, practiceProfileIsCurrent, readPracticeRecap, type PracticeProfile } from "../../utils/practice-storage";
import { acknowledgedRoomRewards, readRoomHostMessage } from "../../utils/room-entry-contract";
import { chromePadStyle, hydrateSafeArea, statusBarPx } from "../../utils/safe-area";

const BAR_CONTENT = 44;
const barStyle = computed(() => chromePadStyle(BAR_CONTENT));

const player = usePlayerStore();
const roomOrientation = createNativeRoomOrientation();
const roomSrc = ref("");
const connecting = ref(false);
const slowEntry = ref(false);
const surfaceReady = ref(false);
let entryTimer: ReturnType<typeof setTimeout> | undefined;
function clearEntryHint() {
  if (entryTimer !== undefined) clearTimeout(entryTimer);
  entryTimer = undefined;
  slowEntry.value = false;
  surfaceReady.value = false;
}
const profileChanged = ref(false);
const signedOut = ref(false);
let openingProfile: PracticeProfile | undefined;
const tip = ref("");
const tipFading = ref(false);
import { designReference } from '../../utils/shared-design';
let sharedDesign = '';
const fromBag=ref(false);
let activity: RoomActivity | undefined;
let lessonReceipt = '';
let handoff: Awaited<ReturnType<typeof buildAuthenticatedRoomUrl>> | undefined;
const fromPracticeResult = ref(false);
const fromTaskList = ref(false);
onLoad(query => {
  const pages = getCurrentPages();
  fromBag.value=query?.from==='bag'&&pages[pages.length-2]?.route==='pages/bag/index';
  fromTaskList.value = query?.from === 'tasks' && pages[pages.length - 2]?.route === 'pages/pet/tasks';
  activity = fromTaskList.value ? takeCourseActivity() : roomActivity(query?.activity);
  // #ifdef H5
  if (import.meta.env.VITE_PAIRED_LAN === '1' && !activity && !fromTaskList.value) {
    sharedDesign = designReference(query?.design);
  }
  // #endif
  if (fromTaskList.value && !activity) {
    uni.showToast({ title: '任务已更新，请重新选择。', icon: 'none' });
    uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/pet/index' }) });
  }
  fromPracticeResult.value = !!activity && pages[pages.length - 2]?.route === 'pages/study/result';
  lessonReceipt = activity && !fromTaskList.value && typeof query?.returnReceipt === 'string' ? query.returnReceipt : '';
});
let roomGeneration = 0;
let stopReport: (() => void) | undefined;

function dismissReport() {
  stopReport?.();
  stopReport = undefined;
}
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
  dismissReport();
  handoff = undefined;
  openingProfile = undefined;
  roomSrc.value = "";
  activity = undefined;
  sharedDesign = '';
  fromPracticeResult.value = false;
  fromTaskList.value = false;
  fromBag.value=false;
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
  dismissReport();
  handoff = undefined;
  openingProfile = capturePracticeProfile();
  player.hydrate(); hydrateSafeArea(); roomSrc.value = "";
  showTip("正在连接你的小屋…", true);
  try {
    const entry = await buildAuthenticatedRoomUrl(activity,sharedDesign,() => serial === roomGeneration && pageActive);
    if (serial !== roomGeneration) return;
    if (!practiceProfileIsCurrent(entry.profile)) throw new Error("档案刚发生切换，请重新打开小屋。");
    handoff = entry;
    const recap = lessonReceipt ? readPracticeRecap(lessonReceipt) : null;
    const wordId = activity && recap && recap.childId === entry.childId && recap.roomActivity === activity ? recap.roomWordId : undefined;
    const term = wordId && /^pep-g[1-9](?:[ab](?:-classic|-start)?|-all)-v1-u\d{2}-w\d{3}$/.test(wordId) ? wordId : '';
    roomSrc.value = entry.url + (term ? (entry.url.includes('#') ? '&' : '#') + 'roomWord=' + term : '');
    entryTimer = setTimeout(() => {
      if (serial === roomGeneration && handoff === entry && roomSrc.value) slowEntry.value = true;
    }, 12000);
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
  // Mini-program and native webviews can delay messages until navigation.
  // A missing signal on these platforms is not proof of an empty editor.
  let confirmRefresh = !slowEntry.value;
  // #ifndef H5
  confirmRefresh = true;
  // #endif
  if(roomSrc.value && !profileChanged.value && confirmRefresh){
    const current=roomGeneration
    uni.showModal({title:'确定刷新小屋吗？',content:'未保存的试摆和本页临时作品可能丢失。先回小屋保存，再刷新更稳妥。',cancelText:'先不刷新',confirmText:'确认刷新',success:r=>{if(r.confirm && current===roomGeneration && pageActive)void refresh()}})
    return
  }
  void refresh();
}

function roomLoadFailed(event?: { currentTarget?: { dataset?: {hostId?:string} } }) {
  const source=event?.currentTarget?.dataset?.hostId;
  if(source && source!==handoff?.hostId)return;
  if (!pageActive || !roomSrc.value) return;
  clearEntryHint();
  dismissReport();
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
  let returnToPreviousPage = fromBag.value || fromPracticeResult.value || fromTaskList.value ||
    (!!sharedDesign && !profileChanged.value && getCurrentPages().length > 1);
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
  surfaceReady.value = true;
  if (message.event === "room-lesson-completed") {
    // Validate the lesson completed in the current handoff, including follow-up
    // activities selected in the same visit after the requested lesson.
    dismissReport();
    stopReport = recordRoomReport(message.detail, room.childId, text => {
      if (pageActive && room === handoff) showTip(text);
    });
  } else if (message.event === "host-credits-applied") {
    handleCreditsApplied(room, message.detail);
  } else {
    return message.event === "room-access-exit" || message.event === "host-exit";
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
  // #ifdef H5
  window.addEventListener("message", onWindowMessage);
  window.addEventListener("storage", checkRoomProfile);
  window.addEventListener("focus", checkRoomProfile);
  window.addEventListener("pageshow", checkRoomProfile);
  document.addEventListener("visibilitychange", checkRoomProfile);
  // #endif
});

onUnmounted(() => {
  clearEntryHint();
  pageActive = false;
  uni.offWindowResize(scheduleLayout);
  clearLayoutTimer();
  ++roomGeneration;
  dismissReport();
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
      sharedDesign = '';
      fromPracticeResult.value = false;
      fromTaskList.value = false;
  fromBag.value=false;
    } else checkRoomProfile();
  }
  if (profileChanged.value || (fromTaskList.value && !activity)) return;
  // #ifdef H5
  // The system photo picker temporarily backgrounds this same document. Its
  // FileList is delivered to the original iframe on return, never a new frame.
  if (roomSrc.value && handoff && practiceProfileIsCurrent(handoff.profile)) {
    scheduleLayout();
    return;
  }
  // #endif
  void refresh();
});
onHide(() => {
  // #ifdef H5
  // A visible page navigating elsewhere still releases its room as usual.
  if (document.visibilityState === "hidden" && roomSrc.value && handoff && practiceProfileIsCurrent(handoff.profile)) {
    pageActive = false;
    clearLayoutTimer();
    return;
  }
  // #endif
  clearEntryHint();
  // #ifdef H5
  scheduleOrientationCheck();
  // #endif
  pageActive = false;
  clearLayoutTimer();
  ++roomGeneration;
  roomSrc.value = "";
  dismissReport();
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
  padding-right: max(10px,env(safe-area-inset-right));
  padding-left: max(8px,env(safe-area-inset-left));
  background: linear-gradient(105deg,#fffdf6,#f4fbf4 58%,#e9f7f1);
  border-bottom: 1px solid #c9e1d5;
}

.title {
  flex: 1;
  min-width: 0;
  text-align: left;
  letter-spacing: .035em;
  font-weight: 800;
  font-size: 15px;
  color: #194837;
}

.bar-actions { display: flex; align-items: center; gap: 6px; }

.back {
  min-width: 56px;
  margin: 0;
  border: 0;
}

.back.ghost {
  background: #fffefa;
  color: #225947;
  border: 1px solid #cde1d5;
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
  .title { font-size: 13px; }
  .tip { left: max(10px, env(safe-area-inset-left)); right: calc(86px + env(safe-area-inset-right)); padding: 5px 9px; font-size: 11px; pointer-events: none; }
}
.bar .page-back {
  flex:none;width:44px;height:44px;padding:0;margin:0;border:0;border-radius:50%;
  background:radial-gradient(circle,#fffefa 55%,#cde1d5 57%,transparent 61%);
}
.room-page .bar .page-back::before {margin-left:3px;border-color:#12634f;}
.bar .back {
  display:flex;align-items:center;justify-content:center;gap:6px;
  height:40px;line-height:1.2;font-size:13px;font-weight:650;border-radius:24px;
  padding:0 14px;white-space:nowrap;box-sizing:border-box;
}
.bar .task-entry {
  color:#fff;background:linear-gradient(#10826b,#086b57);border:1px solid #086b57;
  box-shadow:inset 0 1px #ffffff30,0 3px 7px #086b571a;
}
.bar .task-entry::before {
  content:"";width:12px;height:14px;box-sizing:border-box;border:1.5px solid currentColor;border-radius:3px;
  background:linear-gradient(currentColor,currentColor) center 30% / 60% 1.5px no-repeat,
             linear-gradient(currentColor,currentColor) center 70% / 60% 1.5px no-repeat;
}
.bar button:active {filter:brightness(.95);}
.bar button:focus-visible {outline:2px solid #b47d29;outline-offset:-2px;}
@media(max-width:480px) {
  .bar .back {padding:0 11px;min-width:46px;}
  .bar .bar-actions {gap:6px;}
  .bar .title {overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
}
@media(max-width:359px) {
  .room-page .bar {gap:4px;padding-left:max(5px,env(safe-area-inset-left));padding-right:max(5px,env(safe-area-inset-right));}
  .bar .back {min-width:42px;padding:0 7px;font-size:12px;}
  .bar .bar-actions {gap:4px;}
  .bar .task-entry::before {display:none;}
  .bar .title {letter-spacing:0;font-size:14px;}
}
</style>
