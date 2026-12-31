<template>
  <view class="page">
    <view class="page-head">
      <button class="page-back" aria-label="返回" @click="goBack" />
      <text class="page-title" role="heading" aria-level="1">我的背包</text>
    </view>

    <view v-if="changed" class="card" role="status">
      档案已切换，请确认当前档案后再操作。
      <button class="btn btn-line" @click="load">重新加载当前档案</button>
    </view>
    <template v-else>
      <view class="card top">
        <image class="bag-art" src="/static/illustrations/cabin.svg" aria-hidden="true" mode="aspectFit" />
        <text class="muted">商城积分</text><text class="points">{{ player.points }}</text>
      </view>

      <view v-if="loading" class="card">加载中...</view>
      <view v-else-if="errorText" class="card">{{ errorText }}<button class="btn btn-line" @click="load">重新加载背包</button></view>
      <view v-else-if="!player.ownedItems.length" class="card">
        <text class="muted">背包是空的，去商城兑换家具或外观吧。</text>
        <button class="btn" @click="goShop">去商城</button>
      </view>

      <view v-for="item in (loading || errorText ? [] : player.ownedItems)" :key="item.id" :id="'owned-'+item.id" class="card item" :class="{target:destination===item.id}">
        <view class="product-row">
          <image class="product-image" :src="shopArt(item.id)" mode="aspectFit" aria-hidden="true" />
          <view class="product-copy">
            <view class="name">{{ item.name }}</view>
            <text class="muted">{{ CATEGORY_LABEL[item.category as keyof typeof CATEGORY_LABEL] || item.category }} · {{ shopDescription(item.id, item.desc) }}</text>
          </view>
        </view>
        <text v-if="item.usable===false" class="muted">这件旧物品仍在背包，当前版本暂不能使用。</text>
        <view v-else class="actions">
          <button
            v-if="item.category === 'outfit'"
            class="btn"
            :disabled="working || item.equipped"
            @click="updateItem(item.id,true)"
          >
            {{ item.equipped ? "穿戴中" : "穿戴" }}
          </button>
          <button v-else-if="item.id === 'lamp-night' && item.equipped" class="btn btn-line" :disabled="working" @click="updateItem(item.id,false,false)">关闭暖光预设</button>
          <button v-else class="btn btn-line" :disabled="working" @click="updateItem(item.id,false)">
            {{ item.equipped ? "重新应用到房间" : "应用到房间" }}
          </button>
        </view>
      </view>

      <text v-if="!loading && !errorText && hasFurniture" class="muted">下次进屋时应用。家具只移动一次，重新应用不扣分。</text>
      <button class="btn room-btn" @click="goRoom">进入房间查看效果</button>
    </template>
  </view>
</template>

<script setup lang="ts">
import { shopArt, shopDescription } from "../../utils/shop-art";
import { ref,computed,nextTick } from "vue";
import { onShow, onLoad } from "@dcloudio/uni-app";
import { CATEGORY_LABEL } from "../../data/catalog";
import { usePlayerStore } from "../../stores/player";
import { ensureLogin } from "../../utils/auth";
import { useCommerceProfile } from "../../utils/commerce-profile";
import { errorMessage } from "../../utils/format";

const { changed, bind, current, action, check } = useCommerceProfile();
const player = usePlayerStore();
const hasFurniture=computed(()=>player.ownedItems.some(item=>item.category==='furniture'))
const destination=ref('')
onLoad(query=>{if(typeof query?.item==='string'&&/^[\w-]+$/.test(query.item))destination.value=query.item})
async function showTarget(){
 if(!destination.value)return
 await nextTick()
 if(player.ownedItems.some(item=>item.id===destination.value))uni.pageScrollTo({selector:'#owned-'+destination.value,duration:0})
 else if(!errorText.value)uni.showToast({title:'未找到这件物品，已刷新背包。',icon:'none'})
}
const loading = ref(false);
const working = ref(false);
const errorText = ref("");

async function updateItem(id: string, outfit: boolean, enabled = true) {
  const profile = action();
  if (!profile || loading.value || errorText.value || working.value) return;
  working.value = true;
  try {
    const result = outfit ? await player.equipOutfit(id) : await player.applyOwnedDecor(id, enabled);
    if (current(profile)) uni.showToast({ title: result.message, icon: "none" });
  } finally { if (current(profile)) working.value = false; }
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
  if (!action()) return;
  uni.navigateTo({ url: "/pages/room/index?from=bag" });
}

function goShop() {
  if (!action()) return;
  uni.navigateTo({ url: "/pages/shop/index" });
}

function load() {
  if (!ensureLogin()) return;
  const profile = bind();
  working.value = false;
  errorText.value = "";
  player.hydrate();
  loading.value = true;
  player
    .refreshInventory()
    .catch((error: unknown) => {
      if (current(profile)) errorText.value = errorMessage(error);
    })
    .finally(() => {
      if (current(profile)){loading.value = false;void showTarget()}
    });
}
onShow(() => {
  check();
  if (!changed.value) load();
});
</script>

<style scoped>
.item.target{outline:3px solid #106b55;outline-offset:2px}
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
.top {display:flex;align-items:center;justify-content:flex-start;gap:11px;background:linear-gradient(116deg,#fff4d7,#e2f6e8);border-color:#d4e4ce;}
.top .bag-art {width:52px;height:52px;flex:none;padding:4px;background:#fffc;border-radius:15px;box-sizing:border-box;}
.top .points {margin-left:auto;font-size:clamp(25px,7vw,38px);font-weight:800;color:#076653;}
.item {border-left:4px solid #83cbbb;}
.item .name {font-size:clamp(17px,4.4vw,22px);color:#153f47;}
.item .product-image {width:clamp(54px,15vw,86px);height:clamp(54px,15vw,86px);flex:none;}
.item .product-copy {flex:1;min-width:0;overflow-wrap:anywhere;}
.item .product-row {display:flex;gap:12px;align-items:center;}
.item .muted {line-height:1.45;}
@media(max-width:360px) {.item .product-row {gap:8px;}}
</style>
