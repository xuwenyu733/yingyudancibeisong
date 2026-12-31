<template>
  <view class="page">
    <view class="hero card">
      <image class="house-art" src="/static/illustrations/forest-house.svg" mode="aspectFit" aria-hidden="true" />
      <text class="kicker">我的伙伴</text>
      <view class="heading" role="heading" aria-level="1">学习赚积分，装扮伙伴小屋</view>
      <text v-if="player.walletStatus === 'checking'" class="muted" role="status">正在核对商城积分…</text>
      <view v-else-if="player.walletStatus !== 'ready'">
        <text v-if="lastChecked" class="muted" role="status">上次核对（{{ lastChecked }}）为 {{ player.points }} 分，当前余额待确认</text>
        <button class="btn btn-line" @click="updateBalance">暂时查不到商城积分，点此重试</button>
      </view>
      <view v-else class="points-row">
        <text class="num">{{ player.points }}</text>
        <text class="muted">商城积分</text>
      </view>
      <text class="muted point-note">学习奖励也会同步到小屋。这里的签到、任务只增加商城积分，小屋签到另算。</text>
      <text v-if="player.pendingCount" class="pending"
        >🎁 有 {{ player.pendingCount }} 条奖励待同步进小屋</text
      >
      <view class="room-links side-links">
        <button class="btn" @click="goRoom">🏠 进入学习小屋</button>
        <button class="btn btn-line task-entry" @click="goTasks">任务列表</button>
      </view>
      <view class="side-links">
        <button class="btn btn-line" @click="goShop">🛒 积分商城</button>
        <button class="btn btn-line" @click="goBag">🎒 我的背包</button>
      </view>
      <button class="btn btn-line" @click="goStudy">📚 去背单词赚积分</button>
    </view>

    <PointLedger ref="ledger" @wallet-read="board?.checkWallet($event)" />
    <TaskBoard ref="board" @balance-change="ledger?.refreshOpened()" />
    <BrandBar />
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { onHide, onShow } from "@dcloudio/uni-app";
import PointLedger from '../../components/PointLedger.vue';
import BrandBar from "../../components/BrandBar.vue";
import TaskBoard from "../../components/TaskBoard.vue";
import { usePlayerStore } from "../../stores/player";
import { ensureLogin } from "../../utils/auth";

const player = usePlayerStore();
const lastChecked = computed(() => {
  if (!player.balanceCheckedAt) return "";
  const date = new Date(player.balanceCheckedAt);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}/${two(date.getMonth() + 1)}/${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
});
function updateBalance() {
  void player.refreshWallet().catch(() => {
    // The store exposes the retry action only when no newer receipt arrived.
  });
}
const board = ref<InstanceType<typeof TaskBoard> | null>(null);
const ledger = ref<InstanceType<typeof PointLedger> | null>(null);
onHide(() => board.value?.dismiss());
onShow(() => {
  if (!ensureLogin()) return;
  player.hydrate();
  updateBalance();
  void board.value?.reload();
});

function goTasks() {
  uni.navigateTo({ url: "/pages/pet/tasks" });
}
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

.btn { margin-top: 16rpx; }
.hero {position:relative;padding:16px;overflow:hidden;background:linear-gradient(154deg,#dcf7ec,#fff5d9 53%,white);border-color:#bfdfd3;}
.house-art {display:block;width:100%;height:clamp(120px,21vh,240px);margin:0 auto;}
.hero .kicker {display:inline-block;color:#085744;background:#fffc;padding:4px 12px;border-radius:14px;font-size:13px;margin-top:4px;}
.hero .heading {font-size:clamp(19px,5vw,30px);margin-bottom:6px;}
.points-row {align-items:center;gap:8px;margin-bottom:0;}
.num {color:#096453;font-size:clamp(28px,7vw,40px);}
.hero .side-links {display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:14px 0 0;}
.side-links .btn {width:100%;margin:0;padding:10px 4px;}
.hero > .btn-line {background:transparent;border:none;margin-top:5px;}
.hero .room-links { grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr); }
.hero .room-links .btn { font-size: clamp(14px, 4vw, 19px); }
.pending {color:#794e0e;}
.point-note { display:block; line-height:1.55; text-align:left; margin:4px 0 10px; }
</style>
