<template>
  <view class="page login">
    <view class="top">
      <view class="brand-row">
        <image class="brand-logo" src="/static/illustrations/fox.png?v=20261110w" mode="aspectFit" />
        <view>
          <text class="brand-title">单词闯关</text>
          <text class="brand-sub">小学 · 初中</text>
        </view>
      </view>
      <!-- #ifdef MP-WEIXIN -->
      <button class="parent-link" :disabled="loading" @click="login(true)">家长入口</button>
      <!-- #endif -->
    </view>

    <view class="headline">让每一个单词成为一次小冒险</view>
    <text class="muted lead">从小学同步到初中进阶，陪你一点点成长</text>
    <view class="features">
      <text class="chip">📚 同步教材</text>
      <text class="chip">🏔 闯关记单词</text>
      <text class="chip">🦊 伙伴陪伴</text>
    </view>

    <view class="hero">
      <image
        class="hero-art"
        src="/static/illustrations/login-hero.png?v=20261110w3"
        mode="aspectFit"
      />
    </view>

    <view class="card box">
      <view class="box-head">
        <MascotPlace size="sm" round />
        <view>
          <view class="box-title">准备好出发了吗？</view>
          <text class="muted">选择你的学段，开启学习之旅</text>
        </view>
      </view>

      <view class="stages">
        <view
          class="stage"
          :class="{ active: stage === 'primary' }"
          @click="chooseStage('primary')"
        >
          <text v-if="stage === 'primary'" class="check">✓</text>
          <text class="stage-icon">🌱</text>
          <text class="stage-name">小学</text>
          <text class="muted">1—6年级</text>
        </view>
        <view
          class="stage"
          :class="{ active: stage === 'junior' }"
          @click="chooseStage('junior')"
        >
          <text v-if="stage === 'junior'" class="check">✓</text>
          <text class="stage-icon">🧭</text>
          <text class="stage-name">初中</text>
          <text class="muted">7—9年级</text>
        </view>
      </view>

      <!-- #ifdef MP-WEIXIN -->
      <button class="btn" :disabled="loading" @click="login(false)">微信登录，开启学习</button>
      <!-- #endif -->
      <!-- #ifndef MP-WEIXIN -->
      <view ref="familyForm" class="family-form">
        <label for="family-username" data-native-input-label="family-username">家庭账号</label>
        <input id="family-username" v-model.trim="username" class="field" aria-label="家庭账号" aria-description="字母、数字或 . _ -" maxlength="32" placeholder="字母、数字或 . _ -" />
        <label v-if="recovering" for="family-recovery" data-native-input-label="family-recovery">一次性恢复码</label>
        <input v-if="recovering" id="family-recovery" class="field" v-model.trim="recoveryCode" maxlength="32" aria-label="一次性恢复码" />
        <label for="family-password" data-native-input-label="family-password">{{ recovering ? '新密码' : '密码' }}</label>
        <input id="family-password" v-model="password" class="field" :aria-label="recovering ? '新密码' : '密码'" aria-description="至少 10 个字符" :password="true" maxlength="128" placeholder="至少 10 个字符" />
        <button class="btn" :disabled="loading || !username || password.length < 10 || (recovering && recoveryCode.length !== 32)" @click="login(false)">{{ recovering ? "重置密码并登录" : creating ? "创建家庭并开始" : "进入学习" }}</button>
        <button v-if="!creating && !recovering" class="btn btn-line" :disabled="loading || !username || password.length < 10" @click="login(true)">进入家长中心</button>
        <button v-if="!recovering" class="btn btn-line" :disabled="loading" @click="creating = !creating">{{ creating ? "使用已有家庭账号" : "首次使用，创建家庭账号" }}</button>
        <button v-if="!creating" class="btn btn-line" :disabled="loading" @click="recovering = !recovering; password = ''; recoveryCode = ''">{{ recovering ? '返回登录' : '用恢复码找回账号' }}</button>
        <button v-if="browserEnabled && !recovering" class="btn btn-line" :disabled="loading" @click="login(false, true)">本机体验</button>
      </view>
      <!-- #endif -->
      <text class="muted tip">首次使用，可以请家长陪你一起完成</text>

    </view>
  </view>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import MascotPlace from "../../components/MascotPlace.vue";
import { browserLogin, familyLogin, fetchChildren, fetchLoginOptions, resetFamilyPassword, wechatLogin } from "../../api";
import { useSessionStore } from "../../stores/session";
import { errorMessage } from "../../utils/format";
// #ifdef H5
import { useH5InputLabels } from "../../utils/h5-input-labels";
const familyForm = ref<unknown>(null);
useH5InputLabels(familyForm,['family-username','family-password','family-recovery']);
// #endif

const loading = ref(false);
const session = useSessionStore();
const stage = ref<"primary" | "junior">(
  (uni.getStorageSync("wq_stage") as "primary" | "junior") || "primary",
);

function chooseStage(next: "primary" | "junior") {
  stage.value = next;
  uni.setStorageSync("wq_stage", next);
}

const username = ref("");
const password = ref("");
const creating = ref(false);
const recovering = ref(false);
const recoveryCode = ref("");
const browserEnabled = ref(false);
// #ifndef MP-WEIXIN
onMounted(async () => {
  try { browserEnabled.value = (await fetchLoginOptions()).browserEnabled; } catch { /* family form still allows retry */ }
});
// #endif

async function enter(parent: boolean) {
  uni.setStorageSync("wq_stage", stage.value);
  const children = await fetchChildren();
  if (parent) { uni.switchTab({ url: "/pages/parent/index" }); return; }
  if (children.items.length === 0) {
    uni.redirectTo({ url: "/pages/child/create" });
    return;
  }
  uni.switchTab({ url: "/pages/home/index" });
}

async function login(parent = false, preview = false) {
  if (loading.value) return;
  loading.value = true;
  try {
    {
      // #ifdef MP-WEIXIN
      const loginResult = await new Promise<UniApp.LoginRes>((resolve, reject) => {
        uni.login({
          provider: "weixin",
          success: resolve,
          fail: reject,
        });
      });
      if (!loginResult.code) throw new Error("获取微信登录码失败");
      session.setToken((await wechatLogin(loginResult.code)).token);
      // #endif
      // #ifndef MP-WEIXIN
      if (preview) {
        const key = uni.getStorageSync("wq_browser_device_key");
        const result = await browserLogin(typeof key === "string" ? key : undefined);
        if (result.deviceKey) uni.setStorageSync("wq_browser_device_key", result.deviceKey);
        session.setToken(result.token);
      } else {
        const result = recovering.value
          ? await resetFamilyPassword(username.value.trim(), recoveryCode.value.trim(), password.value)
          : await familyLogin(username.value.trim(), password.value, creating.value);
        recoveryCode.value = "";
        session.setToken(result.token);
        password.value = "";
      }
      // #endif
    }
    await enter(parent);
  } catch (error) {
    uni.showToast({ title: errorMessage(error), icon: "none" });
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.login {
  padding-top: calc(48rpx + env(safe-area-inset-top));
  padding-bottom: 40rpx;
}

.top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 28rpx;
}

.brand-row {
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.brand-logo {
  width: 72rpx;
  height: 72rpx;
  border-radius: 50%;
  background: #ffffff;
  flex-shrink: 0;
}

.brand-title {
  display: block;
  font-size: 32rpx;
  font-weight: 800;
}

.brand-sub {
  display: block;
  color: #6b7c8f;
  font-size: 22rpx;
}

.parent-link {
  background:#f3f8ef; min-height:44px; padding:8px 16px; border-radius:16px; border:1px solid #d6e4d6; display:flex; align-items:center;
  color: #249672;
  font-weight: 700;
  font-size: 26rpx;
}

.headline {
  font-size: 48rpx;
  font-weight: 850;
  line-height: 1.35;
  color: #1d3557;
}

.lead {
  display: block;
  margin-top: 12rpx;
}

.features {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 20rpx;
}

.hero {
  position: relative;
  margin: 28rpx 0;
  height: clamp(100px,18vh,180px);
  border-radius: 36rpx;
  background: #fff9f0;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.hero-art {
  width: 100%;
  height: 100%;
  display: block;
}

.box {
  margin-bottom: 0;
}

.box-head {
  display: flex;
  gap: 16rpx;
  align-items: center;
  margin-bottom: 24rpx;
}

.box-title {
  font-size: 34rpx;
  font-weight: 800;
}

.stages {
  display: flex;
  gap: 16rpx;
}

.stage {
  position: relative;
  flex: 1;
  padding: 24rpx 20rpx;
  border-radius: 24rpx;
  border: 3rpx solid #e6eee9;
  background: #fcfdfc;
}

.stage.active {
  border-color: #2eb086;
  background: #e8f7f0;
}

.stage-icon {
  display: block;
  font-size: 40rpx;
  margin-bottom: 8rpx;
}

.stage-name {
  display: block;
  font-size: 32rpx;
  font-weight: 800;
}

.check {
  position: absolute;
  top: 12rpx;
  right: 12rpx;
  width: 36rpx;
  height: 36rpx;
  border-radius: 50%;
  background: #2eb086;
  color: #fff;
  font-size: 20rpx;
  text-align: center;
  line-height: 36rpx;
}

.btn {
  margin-top: 28rpx;
}

.tip {
  display: block;
  text-align: center;
  margin-top: 18rpx;
}

.foot {
  display: flex;
  justify-content: center;
  gap: 12rpx;
  margin-top: 12rpx;
  color: #249672;
  font-size: 22rpx;
  font-weight: 650;
}

.sep {
  color: #c9e8da;
}
.family-form { display: flex; flex-direction: column; gap: 12rpx; margin-top: 22rpx; }
</style>
