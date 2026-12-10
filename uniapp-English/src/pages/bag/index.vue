<template>
  <view class="page">
    <view class="page-head">
      <button class="page-back" aria-label="返回" @click="goBack" />
      <text class="page-title">我的背包</text>
    </view>

    <view class="card top">
      <text class="muted">背包 · 积分 {{ player.points }}</text>
    </view>

    <view v-if="loading" class="card">加载中...</view>
    <view v-else-if="errorText" class="card">{{ errorText }}<button class="btn btn-line" @click="load">重新加载背包</button></view>
    <view v-else-if="!player.ownedItems.length" class="card">
      <text class="muted">背包是空的，去商城兑换家具或外观吧。</text>
      <button class="btn" @click="goShop">去商城</button>
    </view>

    <view v-for="item in player.ownedItems" :key="item.id" class="card">
      <view class="name">{{ item.name }}</view>
      <text class="muted"
        >{{ CATEGORY_LABEL[item.category as keyof typeof CATEGORY_LABEL] || item.category }}
        · {{ item.desc }}</text
      >
      <view class="actions">
        <button
          v-if="item.category === 'outfit'"
          class="btn"
          :disabled="working || item.equipped"
          @click="updateItem(item.id,true)"
        >
          {{ item.equipped ? "穿戴中" : "穿戴" }}
        </button>
        <button v-else class="btn btn-line" :disabled="working || item.equipped" @click="updateItem(item.id,false)">
          {{ item.equipped ? "已标记应用" : "应用到房间" }}
        </button>
      </view>
    </view>

    <button class="btn room-btn" @click="goRoom">进入房间查看效果</button>
  </view>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { onShow } from "@dcloudio/uni-app";
import { CATEGORY_LABEL } from "../../data/catalog";
import { usePlayerStore } from "../../stores/player";
import { ensureLogin } from "../../utils/auth";
import { errorMessage } from "../../utils/format";

const player = usePlayerStore();
const loading = ref(false);
const working = ref(false);
const errorText = ref("");

async function updateItem(id: string, outfit: boolean) {
  if (working.value) return;
  working.value = true;
  try {
    const result = outfit ? await player.equipOutfit(id) : await player.applyOwnedDecor(id);
    uni.showToast({ title: result.message, icon: "none" });
  } finally { working.value = false; }
}

function goBack() {
  const pages = getCurrentPages();
  if (pages.length > 1) {
    uni.navigateBack();
    return;
  }
  uni.switchTab({ url: "/pages/pet/index" });
}

function goRoom() {
  uni.navigateTo({ url: "/pages/room/index" });
}

function goShop() {
  uni.navigateTo({ url: "/pages/shop/index" });
}

function load() {
  if (!ensureLogin()) return;
  errorText.value = "";
  player.hydrate();
  loading.value = true;
  player
    .refreshInventory()
    .catch((error: unknown) => {
      errorText.value = errorMessage(error);
    })
    .finally(() => {
      loading.value = false;
    });
}
onShow(load);
</script>

<style scoped>
.top {
  margin-bottom: 8rpx;
}

.name {
  font-size: 32rpx;
  font-weight: 700;
  margin-bottom: 8rpx;
}

.muted {
  display: block;
}

.actions {
  margin-top: 20rpx;
}

.actions .btn {
  margin-top: 0;
}

.room-btn {
  margin-top: 24rpx;
}
</style>
