<template>
  <view class="page">
    <view class="hero card">
      <MascotPlace class="fox-img" size="lg" />
      <text class="kicker">杏橘狐 · 我的伙伴</text>
      <view class="heading">学习赚积分，装扮伙伴小屋</view>
      <view class="points-row">
        <text class="num">{{ player.points }}</text>
        <text class="muted">账户积分</text>
      </view>
      <text v-if="player.pendingCount" class="pending"
        >🎁 有 {{ player.pendingCount }} 条奖励待同步进小屋</text
      >
      <button class="btn" @click="goRoom">🏠 进入学习小屋</button>
      <button class="btn btn-line" @click="goShop">🛒 积分商城</button>
      <button class="btn btn-line" @click="goBag">🎒 我的背包</button>
      <button class="btn btn-line" @click="goStudy">📚 去背单词赚积分</button>
    </view>

    <view class="card checkin-card">
      <view class="task checkin-row">
        <view class="task-main">
          <view class="task-title">每日签到</view>
          <text class="muted"
            >连续 {{ missions?.checkIn.streak || 0 }} 天 · 今日
            +{{ missions?.checkIn.rewardPreview || 10 }}</text
          >
        </view>
        <button
          class="btn mini"
          :disabled="checking || missions?.checkIn.done"
          @click="doCheckIn"
        >
          {{ missions?.checkIn.done ? "已签到" : "签到" }}
        </button>
      </view>
    </view>

    <view class="card">
      <view class="heading">今日任务</view>
      <view v-if="missionLoading" class="muted">任务加载中...</view>
      <view v-for="task in missions?.tasks || []" :key="task.id" class="task">
        <view class="task-main">
          <view class="task-title">{{ task.title }}</view>
          <text class="muted"
            >{{ task.desc }} · {{ task.progress }}/{{ task.target }}</text
          >
          <view class="bar">
            <view
              class="bar-fill"
              :style="{ width: `${(task.progress / task.target) * 100}%` }"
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
              ? "已领"
              : task.claimable
                ? `领 +${task.reward}`
                : `+${task.reward}`
          }}
        </button>
      </view>
    </view>
    <BrandBar />
  </view>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { onShow } from "@dcloudio/uni-app";
import BrandBar from "../../components/BrandBar.vue";
import MascotPlace from "../../components/MascotPlace.vue";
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
  try {
    const result = await fetchMissions();
    if (!current()) return;
    missions.value = result;
    player.setBalance(missions.value.balance);
  } catch (error) {
    if (current()) uni.showToast({ title: errorMessage(error), icon: "none" });
  } finally {
    if (current()) missionLoading.value = false;
  }
}

async function doCheckIn() {
  if (checking.value || missions.value?.checkIn.done) return;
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
  font-size: 28rpx;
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
</style>
