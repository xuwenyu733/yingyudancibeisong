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
        <text class="kicker">家长付费</text>
        <view class="heading">{{ statusText }}</view>
        <text class="muted">{{ payHint }}</text>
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
        <button class="btn action" :disabled="buying" @click="buy(plan.id)">
          {{ '开通' + plan.name }}
        </button>
      </view>

      <view v-if="orders.length" class="card">
        <view class="heading">订单记录</view>
        <view v-for="order in orders" :key="order.id" class="order">
          <view class="order-row">
            <text class="spell">{{ order.planName }}</text>
            <text :class="order.status === 'paid' ? 'ok' : 'wait'">{{
              order.status === "paid" ? "已支付" : "待支付"
            }}</text>
          </view>
          <text class="muted"
            >{{ yuan(order.amount) }} · {{ order.channel }} ·
            {{ order.createdAt.slice(0, 16).replace("T", " ") }}</text
          >
        </view>
      </view>
    </template>
  </view>
</template>

<script setup lang="ts">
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
const wechatReady = ref(false);

const statusText = computed(() => {
  if (!status.value?.active) return "当前是免费体验";
  const end = status.value.endAt ? status.value.endAt.slice(0, 10) : "";
  return `${status.value.planName} 生效中，至 ${end}`;
});

const payHint = computed(() => {
  if (wechatReady.value) {
    return "请家长在微信小程序内确认支付金额。";
  }
  return "当前为体验环境，模拟开通不会扣款。";
});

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
  wechatReady.value = false;
  try {
    const [planResult, membership, orderResult] = await Promise.all([
      fetchPlans(),
      fetchMembership(),
      fetchOrders().catch(() => ({ items: [] as MembershipOrder[] })),
    ]);
    if (!current(profile)) return;
    plans.value = planResult.items;
    status.value = membership;
    wechatReady.value = Boolean(
      (membership as MembershipStatus & { wechatPayReady?: boolean }).wechatPayReady,
    );
    orders.value = orderResult.items;
  } catch (error) {
    if (current(profile)) uni.showToast({ title: errorMessage(error), icon: "none" });
  }
}

async function buy(planId: string) {
  const profile = action();
  if (!profile || buying.value || !plans.value.some(item => item.id === planId)) return;
  buying.value = true;
  try {
    const order = await createOrder(planId);
    if (!current(profile)) return;
    if (order.payMode === "wechat" && order.payParams) {
      await requestWechatPay(order.payParams);
      if (!current(profile)) return;
      const synced = await syncOrder(order.orderId);
      if (!current(profile)) return;
      status.value = synced.membership;
      if (synced.membership.active) {
        uni.showToast({ title: "开通成功", icon: "success" });
      } else {
        uni.showToast({ title: "支付结果确认中，稍后刷新", icon: "none" });
      }
    } else if (order.allowMock === true || order.devPay === true) {
      const membership = await mockPay(order.orderId);
      if (!current(profile)) return;
      status.value = membership;
      uni.showToast({ title: "模拟开通成功", icon: "success" });
    } else {
      uni.showToast({ title: "请配置微信支付或使用开发环境", icon: "none" });
    }
    await load();
  } catch (error) {
    if (current(profile)) uni.showToast({ title: errorMessage(error), icon: "none" });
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
    reject(new Error("请在微信小程序内完成支付；H5 请用模拟开通"));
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
