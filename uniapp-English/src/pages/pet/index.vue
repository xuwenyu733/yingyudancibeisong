<template>
  <view class="page">
    <view class="hero card">
      <image class="house-art" src="/static/illustrations/forest-house.svg" mode="aspectFit" aria-hidden="true" />
      <text class="kicker">我的伙伴</text>
      <view class="heading">学习赚积分，装扮伙伴小屋</view>
      <view class="points-row">
        <text class="num">{{ player.points }}</text>
        <text class="muted">商城积分</text>
      </view>
      <text class="muted point-note">学习奖励也会同步到小屋。这里的签到、任务只增加商城积分，小屋签到另算。</text>
      <text v-if="player.pendingCount" class="pending"
        >🎁 有 {{ player.pendingCount }} 条奖励待同步进小屋</text
      >
      <button class="btn" @click="goRoom">🏠 进入学习小屋</button>
      <view class="side-links">
        <button class="btn btn-line" @click="goShop">🛒 积分商城</button>
        <button class="btn btn-line" @click="goBag">🎒 我的背包</button>
      </view>
      <button class="btn btn-line" @click="goStudy">📚 去背单词赚积分</button>
    </view>

    <view class="card checkin-card">
      <view class="task checkin-row">
        <view class="task-main">
          <view class="task-title">每日签到</view>
          <text v-if="missions" class="muted">{{ checkInMessage(missions.checkIn) }}</text>
          <text v-else class="muted">{{ missionLoading ? "正在查询签到进度…" : "签到进度暂时不可用" }}</text>
        </view>
        <button
          class="btn mini"
          :disabled="checking || missionLoading || !missions || missions.checkIn.done"
          @click="doCheckIn"
        >
          {{ checking ? "签到中…" : missions?.checkIn.done ? "已签到" : "签到" }}
        </button>
      </view>
    </view>

    <view class="card">
      <view class="heading">今日任务</view>
      <text v-if="missions?.tasks.length" class="muted">完成任务后，点领取就能获得商城积分。</text>
      <view v-if="missionLoading" class="muted">正在加载任务…</view>
      <view v-else-if="missionError" role="status" class="muted">
        暂时没能加载签到和任务，请检查网络后重试。
        <button class="btn btn-line" @click="loadMissions">重新加载任务</button>
      </view>
      <view v-else-if="missions && !missions.tasks.length" class="muted">今天没有其他任务，去小屋看看伙伴吧。</view>
      <view v-for="task in missions?.tasks || []" :key="task.id" class="task">
        <view class="task-main">
          <view class="task-title">{{ task.title }}</view>
          <text class="muted"
            >{{ task.desc }}</text
          >
          <text class="task-progress">{{ task.progress }} / {{ task.target }} 次</text>
          <view class="bar">
            <view
              class="bar-fill"
              :style="{ width: `${(task.progress / Math.max(1, task.target)) * 100}%` }"
            />
          </view>
        </view>
        <button
          class="btn mini"
          :class="{ ghost: !task.claimable }"
          :disabled="claiming || !task.claimable"
          @click="claim(task.id)"
        >
          {{
            task.claimed
              ? "已领取"
              : task.claimable
                ? `领 ${task.reward} 分`
                : `+${task.reward} 分`
          }}
        </button>
      </view>
    </view>
    <BrandBar />
  </view>
</template>

<script setup lang="ts">
import { checkInMessage } from "../../utils/learning-copy";
import { ref } from "vue";
import { onShow } from "@dcloudio/uni-app";
import BrandBar from "../../components/BrandBar.vue";

import {
  claimDailyTask,
  fetchMissions,
  postCheckIn,
  type MissionStatus,
} from "../../api";
import { playerProfileScope, usePlayerStore } from "../../stores/player";
import { ensureLogin } from "../../utils/auth";
import { errorMessage } from "../../utils/format";
import { capturePracticeProfile, practiceProfileIsCurrent } from "../../utils/practice-storage";

const player = usePlayerStore();
const missions = ref<MissionStatus | null>(null);
const missionLoading = ref(false);
const missionError = ref(false);
const checking = ref(false);
const claiming = ref(false);
let missionsScope = "";
let missionRequest = 0;

async function loadMissions() {
  const scope = playerProfileScope();
  const profile = capturePracticeProfile();
  const serial = ++missionRequest;
  const current = () => serial === missionRequest && practiceProfileIsCurrent(profile);
  if (missionsScope !== scope) {
    missionsScope = scope;
    missions.value = null;
  }
  missionLoading.value = true;
  missionError.value = false;
  try {
    const result = await fetchMissions();
    if (!current()) return;
    missions.value = result;
    player.setBalance(missions.value.balance);
  } catch {
    if (current()) {
      missions.value = null;
      missionError.value = true;
    }
  } finally {
    if (current()) missionLoading.value = false;
  }
}

async function doCheckIn() {
  if (checking.value || missionLoading.value || !missions.value || missions.value.checkIn.done) return;
  const profile = capturePracticeProfile();
  checking.value = true;
  try {
    const result = await postCheckIn();
    if (!practiceProfileIsCurrent(profile)) return;
    player.setBalance(result.balance, result.reward);
    await loadMissions();
    if (!practiceProfileIsCurrent(profile)) return;
    uni.showToast({
      title: result.already
        ? "今天已经签过啦"
        : `签到成功 +${result.reward} · 连续${result.streak}天`,
      icon: "none",
    });
  } catch (error) {
    if (practiceProfileIsCurrent(profile)) uni.showToast({ title: errorMessage(error), icon: "none" });
  } finally {
    checking.value = false;
  }
}

async function claim(taskId: string) {
  if (claiming.value) return;
  const profile = capturePracticeProfile();
  claiming.value = true;
  try {
    const result = await claimDailyTask(taskId);
    if (!practiceProfileIsCurrent(profile)) return;
    player.setBalance(result.balance, result.reward);
    missions.value = result.status;
    uni.showToast({
      title: result.already ? "已经领过啦" : `任务奖励 +${result.reward}`,
      icon: "none",
    });
  } catch (error) {
    if (practiceProfileIsCurrent(profile)) uni.showToast({ title: errorMessage(error), icon: "none" });
  } finally {
    claiming.value = false;
  }
}

onShow(() => {
  if (!ensureLogin()) return;
  player.hydrate();
  void player.refreshWallet().catch(() => undefined);
  void loadMissions();
});

function goRoom() {
  uni.navigateTo({ url: "/pages/room/index" });
}
function goShop() {
  uni.navigateTo({ url: "/pages/shop/index" });
}
function goBag() {
  uni.navigateTo({ url: "/pages/bag/index" });
}
function goStudy() {
  uni.switchTab({ url: "/pages/home/index" });
}
</script>

<style scoped>
.hero {
  text-align: center;
  background: linear-gradient(165deg, #fff9ef 0%, #f4fbf7 55%, #ffffff 100%);
}

.fox-img {
  margin: 0 auto 12rpx;
}

.hero .heading {
  font-size: 36rpx;
  font-weight: 800;
  margin: 8rpx 0 20rpx;
}

.points-row {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 12rpx;
  margin-bottom: 12rpx;
  flex-wrap: wrap;
}

.num {
  font-size: 64rpx;
  font-weight: 800;
  color: #2eb086;
}

.pending {
  display: block;
  margin-bottom: 8rpx;
  color: #249672;
  font-size: 24rpx;
  font-weight: 700;
}

.heading {
  font-size: 32rpx;
  font-weight: 800;
  margin-bottom: 8rpx;
}

.muted {
  display: block;
  margin-top: 6rpx;
}

.checkin-card {
  background: linear-gradient(180deg, #e8f7f0 0%, #ffffff 70%);
  border-color: #c9e8da;
}

.checkin-row {
  padding: 0;
  border-top: none;
}

.task {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 20rpx 0;
  border-top: 1rpx solid #e6eee9;
}

.task:first-of-type {
  border-top: none;
  padding-top: 8rpx;
}

.task-main {
  flex: 1;
  min-width: 0;
}

.task-title {
  font-weight: 800;
  font-size: clamp(14px,3.6vw,18px);
}

.bar {
  margin-top: 12rpx;
  height: 12rpx;
  border-radius: 999rpx;
  background: #e8eef0;
  overflow: hidden;
}

.bar-fill {
  height: 100%;
  background: linear-gradient(90deg, #49c295, #2eb086);
}

.btn {
  margin-top: 16rpx;
}

.btn.mini {
  margin: 0 0 0 auto;
  width: 160rpx;
  min-width: 160rpx;
  height: 72rpx;
  line-height: 72rpx;
  padding: 0;
  font-size: 24rpx;
  flex-shrink: 0;
  align-self: center;
}

.btn.mini::after {
  border: none;
}

.btn.ghost {
  background: #e8f7f0;
  color: #249672;
  box-shadow: none;
}
.hero {position:relative;padding:16px;overflow:hidden;background:linear-gradient(154deg,#dcf7ec,#fff5d9 53%,white);border-color:#bfdfd3;}
.house-art {display:block;width:100%;height:clamp(120px,21vh,240px);margin:0 auto;}
.hero .kicker {display:inline-block;color:#085744;background:#fffc;padding:4px 12px;border-radius:14px;font-size:13px;margin-top:4px;}
.hero .heading {font-size:clamp(19px,5vw,30px);margin-bottom:6px;}
.points-row {align-items:center;gap:8px;margin-bottom:0;}
.num {color:#096453;font-size:clamp(28px,7vw,40px);}
.hero .side-links {display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:14px 0 0;}
.side-links .btn {width:100%;margin:0;padding:10px 4px;}
.hero > .btn-line {background:transparent;border:none;margin-top:5px;}
.checkin-card {background:linear-gradient(125deg,#fff1cc,#fffefa);border-color:#f2d99e;}
.checkin-card .task {padding:0;}
.btn.mini {width:auto;min-width:78px;line-height:1.3;font-size:14px;min-height:44px;}
.btn.mini.ghost[disabled] {color:#11614e;opacity:1;background:#e5f4ef;}
.pending {color:#794e0e;}
.task-progress { display: block; margin-top: 4px; font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--wq-muted, #476573); }
.point-note { display:block; line-height:1.55; text-align:left; margin:4px 0 10px; }
</style>
