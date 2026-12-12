<template>
  <view class="page">
    <view class="page-head">
      <button class="page-back" aria-label="返回" @click="goBack" />
      <text class="page-title">学习会员</text>
    </view>

    <view v-if="changed" class="card" role="status">
      档案已切换，请确认当前档案后再操作。
      <button class="btn btn-line" @click="load">重新加载当前档案</button>
    </view>
    <template v-else>
      <view class="card plan-summary">
        <text class="kicker">家长中心 · 学习计划</text>
        <view class="heading">{{ statusText }}</view>
        <text v-if="status" class="muted">{{ checkoutHint(mode) }}</text>
        <view v-if="errorText" role="alert" class="order-error">
          <text>{{ errorText }}</text>
          <button class="btn btn-line" @click="load">重新查看套餐</button>
        </view>
      </view>

      <view v-for="plan in plans" :key="plan.id" class="card" :class="{ hot: plan.highlight }">
        <view class="plan-row">
          <view>
            <view class="plan-name">{{ plan.name }}</view>
            <text v-if="plan.days" class="duration">有效期 {{ plan.days }} 天</text>
            <text class="muted">{{ plan.desc }}</text>
          </view>
          <view class="price">{{ yuan(plan.price) }}</view>
        </view>
        <button v-if="(mode === 'mock' || mode === 'wechat') && !errorText" class="btn action" :disabled="buying" @click="buy(plan.id)">
          {{ (mode === 'mock' ? '模拟开通' : '开通') + plan.name }}
        </button>
      </view>

      <view v-if="orders.length" class="card">
        <view class="heading">订单记录</view>
        <view v-for="order in orders" :key="order.id" class="order">
          <view class="order-row">
            <text class="spell">{{ order.planName }}</text>
            <text :class="order.status === 'paid' ? 'ok' : 'wait'">{{
              orderStatusLabel(order.status, order.channel)
            }}</text>
          </view>
          <text class="muted"
            >{{ yuan(order.amount) }}{{ order.planDays ? " · " + order.planDays + " 天" : "" }} · {{ chinaDateTime(order.createdAt) }}</text
          >
        </view>
      </view>
    </template>
  </view>
</template>

<script setup lang="ts">
import { checkoutHint, checkoutMode, membershipTitle, orderMatchesOffer, orderStatusLabel, chinaDateTime } from "../../utils/membership-display";
import { computed, ref } from "vue";
import { onShow } from "@dcloudio/uni-app";
import {
  createOrder,
  fetchMembership,
  fetchOrders,
  fetchPlans,
  mockPay,
  syncOrder,
} from "../../api";
import type { MembershipOrder, MembershipStatus, Plan } from "../../types/api";
import { ensureLogin } from "../../utils/auth";
import { useCommerceProfile } from "../../utils/commerce-profile";
import { errorMessage, yuan } from "../../utils/format";

const { changed, bind, current, action, check } = useCommerceProfile();
const plans = ref<Plan[]>([]);
const status = ref<MembershipStatus | null>(null);
const orders = ref<MembershipOrder[]>([]);
const buying = ref(false);
const errorText = ref("");
let inWechat = false;
// #ifdef MP-WEIXIN
inWechat = true;
// #endif
const mode = computed(() => checkoutMode(status.value, inWechat));
const statusText = computed(() => !status.value && errorText.value ? "会员状态暂时无法读取" : membershipTitle(status.value));

function goBack() {
  uni.navigateBack({
    fail: () => uni.switchTab({ url: "/pages/parent/index" }),
  });
}

async function load() {
  if (!ensureLogin()) return;
  const profile = bind();
  buying.value = false;
  plans.value = [];
  status.value = null;
  orders.value = [];
  errorText.value = "";
  try {
    const [planResult, membership, orderResult] = await Promise.all([
      fetchPlans(),
      fetchMembership(),
      fetchOrders().catch(() => ({ items: [] as MembershipOrder[] })),
    ]);
    if (!current(profile)) return;
    plans.value = planResult.items;
    status.value = membership;
    orders.value = orderResult.items;
  } catch (error) {
    if (current(profile)) errorText.value = errorMessage(error);
  }
}

async function buy(planId: string) {
  const profile = action();
  const plan = plans.value.find(item => item.id === planId);
  if (!profile || buying.value || !plan || (mode.value !== "mock" && mode.value !== "wechat")) return;
  buying.value = true;
  try {
    const order = await createOrder(plan);
    if (!current(profile)) return;
    if (!orderMatchesOffer(order,plan)) {
      errorText.value = "套餐信息已更新，请重新确认价格和有效期。";
      return;
    }
    if (mode.value === "wechat" && order.payMode === "wechat" && order.channel === "wechat" && order.payParams) {
      await requestWechatPay(order.payParams);
      if (!current(profile)) return;
      const synced = await syncOrder(order.orderId);
      if (!current(profile)) return;
      status.value = synced.membership;
      if (synced.order.status === "paid" && synced.membership.active) {
        uni.showToast({ title: "开通成功", icon: "success" });
      } else {
        uni.showToast({ title: "支付结果确认中，稍后刷新", icon: "none" });
      }
    } else if (mode.value === "mock" && order.allowMock === true && order.payMode === "mock" && order.channel === "mock") {
      const membership = await mockPay(order.orderId);
      if (!current(profile)) return;
      status.value = membership;
      uni.showToast({ title: "模拟开通成功", icon: "success" });
    } else {
      errorText.value = "开通方式已变更，请重新查看套餐。";
      return;
    }
    await load();
  } catch (error) {
    if (current(profile)) errorText.value = errorMessage(error);
  } finally {
    if (current(profile)) buying.value = false;
  }
}

function requestWechatPay(payParams: {
  timeStamp: string;
  nonceStr: string;
  package: string;
  signType: string;
  paySign: string;
}) {
  return new Promise<void>((resolve, reject) => {
    // #ifdef MP-WEIXIN
    uni.requestPayment({
      provider: "wxpay",
      timeStamp: payParams.timeStamp,
      nonceStr: payParams.nonceStr,
      package: payParams.package,
      signType: payParams.signType as "RSA",
      paySign: payParams.paySign,
      success: () => resolve(),
      fail: (err) => reject(err),
    });
    // #endif
    // #ifndef MP-WEIXIN
    reject(new Error("请家长在微信小程序中完成支付。"));
    // #endif
  });
}

onShow(() => {
  check();
  // WeChat may resume this page while the payment callback is still in flight.
  if (!changed.value && !buying.value) void load();
});
</script>

<style scoped>
.order-error { display: grid; gap: 8px; margin: 10px 0; color: #9a401c; }
.heading {
  margin: 8rpx 0 12rpx;
  font-size: 36rpx;
  font-weight: 800;
}

.hot {
  border: 3rpx solid #ffc857;
  background: linear-gradient(180deg, #fff9e8 0%, #ffffff 60%);
}

.plan-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.plan-name {
  font-size: 32rpx;
  font-weight: 700;
}

.price {
  color: #d97706;
  font-size: 40rpx;
  font-weight: 700;
}

.action {
  margin-top: 24rpx;
}

.order {
  padding: 16rpx 0;
  border-top: 1rpx solid #ffe8e0;
}

.order:first-of-type {
  border-top: none;
}

.order-row {
  display: flex;
  justify-content: space-between;
  margin-bottom: 6rpx;
}

.spell {
  font-weight: 700;
}

.ok {
  color: #1aa894;
  font-weight: 700;
}

.wait {
  color: #c98500;
  font-weight: 700;
}

.muted {
  display: block;
}
.plan-summary {background:linear-gradient(120deg,#dff7ed,#fffbee);border-color:#c2e0d6;}
.price {color:#964709;white-space:nowrap;flex:none;}
.hot {border-color:#e3b167;}
.duration {display:block;color:#165e52;font-size:14px;font-weight:650;margin:6px 0;}
.plan-row {gap:8px;flex-wrap:wrap;}
</style>
