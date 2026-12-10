<template>
  <view class="page">
    <view class="page-head">
      <button class="page-back" aria-label="返回" @click="goBack" />
      <text class="page-title">积分商城</text>
    </view>

    <view class="card top">
      <text class="muted">当前积分</text>
      <view class="points">{{ player.points }}</view>
    </view>

    <view class="tabs">
      <view
        v-for="tab in tabs"
        :key="tab.id"
        class="tab"
        :class="{ on: category === tab.id }"
        @click="category = tab.id"
      >
        {{ tab.label }}
      </view>
    </view>

    <view v-if="loading" class="card">商城加载中...</view>
    <view v-else-if="errorText" class="card">{{ errorText }}<button class="btn btn-line" @click="load">重新加载商品</button></view>
    <view v-else-if="!list.length" class="card">这个分类暂时没有商品</view>
    <view v-for="item in list" :key="item.id" class="card item">
      <view class="row">
        <view>
          <view class="name">{{ item.name }}</view>
          <text class="muted">{{ item.desc }}</text>
        </view>
        <view class="price">{{ item.price ? item.price + " 积分" : "免费" }}</view>
      </view>
      <button
        class="btn"
        :disabled="buying || item.equipped || (item.owned && item.price > 0) || item.price > player.points"
        @click="buy(item)"
      >
        {{ buttonText(item) }}
      </button>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { onShow } from "@dcloudio/uni-app";
import { CATEGORY_LABEL, type ShopCategory } from "../../data/catalog";
import type { ShopGoods } from "../../types/api";
import { usePlayerStore } from "../../stores/player";
import { ensureLogin } from "../../utils/auth";
import { errorMessage } from "../../utils/format";

const player = usePlayerStore();
const category = ref<ShopCategory>("furniture");
const loading = ref(false);
const errorText = ref("");
const buying = ref(false);
const tabs = (Object.keys(CATEGORY_LABEL) as ShopCategory[]).map((id) => ({
  id,
  label: CATEGORY_LABEL[id],
}));

const list = computed(() =>
  player.shopItems.filter((item) => item.category === category.value),
);

function buttonText(item: ShopGoods) {
  if (item.equipped) return "已装备";
  if (!item.owned && item.price > player.points) return `还差 ${item.price-player.points} 积分`;
  if (item.owned && item.price > 0) return "已拥有";
  if (item.category === "outfit" && item.price === 0) return "装备原色";
  return `兑换 · ${item.price}`;
}

function goBack() {
  const pages = getCurrentPages();
  if (pages.length > 1) {
    uni.navigateBack();
    return;
  }
  uni.switchTab({ url: "/pages/pet/index" });
}

async function buy(item: ShopGoods) {
  if (buying.value) return;
  buying.value = true;
  try {
    const result = await player.redeem(item);
    uni.showToast({ title: result.message, icon: "none" });
  } finally {
    buying.value = false;
  }
}

function load() {
  if (!ensureLogin()) return;
  errorText.value = "";
  player.hydrate();
  loading.value = true;
  player
    .refreshShop()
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
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.points {
  font-size: 40rpx;
  font-weight: 800;
  color: #2eb086;
}

.tabs {
  display: flex;
  gap: 12rpx;
  margin-bottom: 20rpx;
}

.tab {
  flex: 1;
  text-align: center;
  padding: 16rpx 0;
  border-radius: 999rpx;
  background: #eef3f0;
  color: #6b7c8f;
  border: 2rpx solid #e6eee9;
  font-size: 24rpx;
  font-weight: 700;
}

.tab.on {
  background: #2eb086;
  color: #ffffff;
  border-color: #2eb086;
}

.item .row {
  display: flex;
  justify-content: space-between;
  gap: 16rpx;
  margin-bottom: 20rpx;
}

.name {
  font-size: 32rpx;
  font-weight: 700;
  margin-bottom: 6rpx;
}

.price {
  font-weight: 800;
  color: #249672;
  white-space: nowrap;
}

.muted {
  display: block;
}
</style>
