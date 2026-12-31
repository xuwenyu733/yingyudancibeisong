<template>
  <view class="page">
    <view class="page-head">
      <button class="page-back" aria-label="返回" @click="goBack" />
      <text class="page-title" role="heading" aria-level="1">积分商城</text>
    </view>

    <view v-if="changed" class="card" role="status">
      档案已切换，请确认当前档案后再操作。
      <button class="btn btn-line" @click="load">重新加载当前档案</button>
    </view>
    <template v-else>
      <view class="card top">
        <image class="bag-art" src="/static/illustrations/cabin.svg" aria-hidden="true" mode="aspectFit" />
        <text class="muted">商城积分</text>
        <view v-if="loading || errorText" class="muted">{{ loading ? '正在核对…' : '余额待核对' }}</view>
        <view v-else class="points">{{ player.points }}</view>
      </view>

      <text class="muted wallet-note">在这里兑换摆放方案和外观。家具方案需要在背包里应用，不会增加一件新家具。小屋商店另用小屋积分。</text>
      <view class="card" v-if="reconciled" role="status">
        <text>{{reconciled}}</text>
        <button class="btn btn-line" @click="inspectBag">查看背包</button>
      </view>
      <view class="card" v-if="buying" role="status">正在兑换「{{buyName}}」，请勿重复操作。</view>
    <view class="tabs">
        <button
          v-for="tab in tabs"
          :key="tab.id"
          class="tab" :disabled="buying" :aria-pressed="category === tab.id"
          :class="{ on: category === tab.id }"
          @click="selectTab(tab.id)"
        >
          {{ tab.label }}
        </button>
      </view>

      <view v-if="!loading && !errorText && list.length && category !== 'furniture'" class="card look-guide">
        <text class="name">{{ category === 'outfit' ? '示例伙伴为云朵兔，实际以你的伙伴为准' : '同一间小屋，看看灯光变化' }}</text>
        <image class="look-image" mode="widthFix" :src="category === 'outfit' ? '/static/illustrations/shop-coats.jpg' : '/static/illustrations/shop-lights.jpg'"
          :aria-label="category === 'outfit' ? '云朵兔原色、薄荷绿、樱花粉对比' : '正常开灯和暖光夜灯对比'" />
        <view class="look-names" v-if="category === 'outfit'"><text>原色</text><text>薄荷绿</text><text>樱花粉</text></view>
        <view class="look-names" v-else><text>普通灯光</text><text>暖光夜灯</text></view>
      </view>
      <view v-if="loading" class="card">商城加载中…</view>
      <view v-else-if="errorText" class="card">{{ errorText }}<button class="btn btn-line" @click="load">重新加载商品</button></view>
      <view v-else-if="!list.length" class="card">这个分类暂时没有商品</view>
      <view v-for="item in list" :key="item.id" class="card item">
        <view class="row product-row">
          <image class="product-image" :src="shopArt(item.id)" mode="aspectFit" aria-hidden="true" />
          <view class="product-copy">
            <view class="name">{{ item.name }}</view>
            <text class="muted">{{ shopDescription(item.id, item.desc) }}</text>
          </view>
          <view class="price">{{ item.price ? item.price + " 积分" : "免费" }}</view>
        </view>
        <view v-if="offer && offer.id === item.id" id="shop-offer" class="offer"
          aria-live="polite" @keydown.esc="restoreButton">
          <text class="name">兑换「{{ item.name }}」？</text>
          <text v-if="item.price>player.points">积分已更新，还差 {{item.price-player.points}} 分。</text>
          <text v-else>花 {{ item.price }} 商城积分，兑换后还剩 {{ player.points - item.price }} 分。</text>
          <text class="muted">{{ offerDetail(item) }}</text>
          <view class="offer-actions">
            <button class="btn btn-line" @click="restoreButton">再想想</button>
            <button class="btn" :disabled="buying || item.price > player.points" @click="confirmOffer(item)">确认兑换</button>
          </view>
        </view>
        <button v-else
          class="btn" :id="'buy-'+item.id"
          :disabled="buying || (item.equipped && item.category === 'outfit') || (!item.owned && item.price > player.points)"
          @click="buy(item)"
        >
          {{ buttonText(item) }}
        </button>
      <button v-if="!item.owned && item.price>player.points" class="btn btn-line" :disabled="buying" @click="earn">去做任务赚积分</button>
      </view>
    </template>
  </view>
</template>

<script setup lang="ts">
import { shopArt, shopDescription, offerDetail } from "../../utils/shop-art";
import { computed, ref, nextTick, shallowRef, watch } from "vue";
import { onHide, onShow } from "@dcloudio/uni-app";
import { CATEGORY_LABEL, type ShopCategory } from "../../data/catalog";
import type { ShopGoods } from "../../types/api";
import { usePlayerStore } from "../../stores/player";
import { ensureLogin } from "../../utils/auth";
import { useCommerceProfile } from "../../utils/commerce-profile";
import { errorMessage } from "../../utils/format";

const { changed, bind, current, action, check } = useCommerceProfile();
const player = usePlayerStore();
const category = ref<ShopCategory>("furniture");
const loading = ref(false);
const errorText = ref("");
const buying = ref(false);
const buyName=ref('')
const reconciled=ref('')
function inspectBag(){if(!buying.value && action())uni.navigateTo({url:'/pages/bag/index'})}
function earn(){if(!buying.value && action())uni.navigateTo({url:'/pages/pet/tasks'})}
async function restoreButton(){
  const id=offer.value?.id
  cancelOffer()
  // #ifdef H5
  await nextTick()
  if(id)document.getElementById('buy-'+id)?.focus()
  // #endif
}
// Keep the offer inside its owning page. A platform modal can outlive a child switch.
type ShopProfile = NonNullable<ReturnType<typeof action>>;
const offer = shallowRef<{ id: string; price: number; profile: ShopProfile }>();
function cancelOffer() {
  offer.value = undefined;
}
onHide(cancelOffer);
watch(changed, cancelOffer);
function selectTab(id: ShopCategory) {
  cancelOffer();
  category.value = id;
}
const tabs = (Object.keys(CATEGORY_LABEL) as ShopCategory[]).map((id) => ({
  id,
  label: CATEGORY_LABEL[id],
}));

const list = computed(() =>
  loading.value || errorText.value ? [] : player.shopItems.filter((item) => item.category === category.value),
);

function buttonText(item: ShopGoods) {
  if (item.equipped && item.category === "outfit") return "已装备";
  if (!item.owned && item.price > player.points) return `还差 ${item.price-player.points} 积分`;
  if (item.owned) return item.id==="outfit-default" ? "装备原色" : "已拥有 · 去背包";
  if (item.category === "outfit" && item.price === 0) return item.id==="outfit-default" ? "装备原色" : "免费装备 · "+item.name;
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

function buy(item: ShopGoods) {
  const profile = action();
  if (!profile || loading.value || errorText.value || buying.value) return;
  cancelOffer();
  if (item.owned && item.id==="outfit-default") {
    if(!item.equipped)void redeem(item,profile);
    return;
  }
  if (item.owned) {
    uni.navigateTo({url:"/pages/bag/index?item="+encodeURIComponent(item.id)});
    return;
  }
  if (item.price === 0) {
    void redeem(item, profile);
    return;
  }
  if (item.price > player.points) return;
  offer.value = { id: item.id, price: item.price, profile };
  // #ifdef H5
  void nextTick(() => {
    const panel = document.getElementById("shop-offer");
    panel?.scrollIntoView({ block: "nearest" });
    panel?.querySelector<HTMLElement>("uni-button,button")?.focus({ preventScroll: true });
  });
  // #endif
}

function confirmOffer(item: ShopGoods) {
  const pending = offer.value;
  if (!pending || pending.id !== item.id || !current(pending.profile)) return;
  cancelOffer();
  if (item.price !== pending.price || item.owned || item.price > player.points) return;
  return redeem(item, pending.profile);
}

async function redeem(item: ShopGoods, profile: ShopProfile) {
  if (buying.value || loading.value || !current(profile)) return;
  reconciled.value='';
  buyName.value=item.name;
  buying.value = true;
  try {
    // Purchase replay deliberately preserves a newer outfit. Restoring
    // an owned coat is an explicit equip action and never another debit.
    const result = item.owned && item.id==="outfit-default"
      ? await player.equipOutfit(item.id) : await player.redeem(item);
    if(current(profile)){
      if('rechecked' in result && result.rechecked)reconciled.value=result.message;
      else uni.showToast({ title: result.message, icon: "none" });
    }
  } finally {
    if (current(profile)) buying.value = false;
  }
}

function load() {
  if (!ensureLogin()) return;
  cancelOffer();
  const profile = bind();
  reconciled.value='';
  buying.value = false;
  errorText.value = "";
  player.hydrate();
  loading.value = true;
  player
    .refreshShop()
    .catch((error: unknown) => {
      if (current(profile)) errorText.value = errorMessage(error);
    })
    .finally(() => {
      if (current(profile)) loading.value = false;
    });
}
onShow(() => {
  check();
  if (!changed.value) load();
});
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
.top {display:flex;align-items:center;justify-content:flex-start;gap:11px;background:linear-gradient(116deg,#fff4d7,#e2f6e8);border-color:#d4e4ce;}
.top .bag-art {width:52px;height:52px;flex:none;padding:4px;background:#fffc;border-radius:15px;box-sizing:border-box;}
.top .points {margin-left:auto;font-size:clamp(25px,7vw,38px);font-weight:800;color:#076653;}
.item {border-left:4px solid #83cbbb;}
.item .name {font-size:clamp(17px,4.4vw,22px);color:#153f47;}

.tabs .tab {background:#fff;border:1px solid #cadedb;color:#335952;min-height:44px;display:flex;align-items:center;justify-content:center;padding:8px 2px;font-size:clamp(13px,3.3vw,17px);}
.tabs .tab.on {background:#097764;color:white;}
.item .price {color:#0a684f;}
.item .product-image {width:clamp(54px,15vw,86px);height:clamp(54px,15vw,86px);flex:none;}
.item .product-copy {flex:1;min-width:0;overflow-wrap:anywhere;}
.item .product-row {display:flex;gap:12px;align-items:center;}
.item .muted {line-height:1.45;}
@media(max-width:360px) {.item .product-row {gap:8px;}}
.item .price {font-weight:700;font-size:15px;max-width:42%;white-space:normal;overflow-wrap:anywhere;text-align:right;}
.item .row {margin-bottom:14px;}
@media(max-width:360px) {
  .item .row {display:grid;grid-template-columns:auto 1fr;row-gap:4px;}
  .item .product-image {grid-row:1 / 3;}
  .item .price {grid-column:2;max-width:none;text-align:left;}
}
.wallet-note { display:block; line-height:1.55; padding:6px 10px 0; }
.look-guide { display:flex; flex-direction:column; gap:8px; text-align:center; }
.look-image { width:100%; max-width:540px; align-self:center; border-radius:16px; background:#f6f0dd; }
.look-names { display:flex; width:100%; max-width:540px; align-self:center; color:#2f604c; font-size:14px; font-weight:650; }
.look-names text { flex:1; }
.offer { display:flex; flex-direction:column; gap:8px; padding:12px; border-radius:16px; background:#ecf8ef; color:#184a41; line-height:1.5; }
.offer .name { margin:0; }
.offer-actions { display:flex; gap:8px; }
.offer-actions .btn { flex:1; min-width:0; min-height:44px; margin:0; padding:6px 2px; font-size:clamp(14px,4vw,17px); }
</style>
