<template>
  <view class="page login">
    <view class="top">
      <view class="brand-row">
        <image class="brand-logo" aria-hidden="true" src="/static/illustrations/fox.png?v=20261110w" mode="aspectFit" />
        <view>
          <text class="brand-title" role="heading" aria-level="2">单词闯关</text>
          <text class="brand-sub">小学 · 初中</text>
        </view>
      </view>
      <!-- #ifdef MP-WEIXIN -->
      <button class="parent-link" :disabled="loading" @click="enterWechatParent">家长入口</button>
      <!-- #endif -->
    </view>

    <view class="intro">
      <view class="headline">让每一个单词<text class="accent">成为一次小冒险</text></view>
      <image class="hero-art" src="/static/illustrations/login-hero.png" mode="aspectFit" aria-hidden="true" />
    </view>
    <view class="card box">
      <view class="box-head">
        <image class="head-img" src="/static/illustrations/parent-tip.png" mode="aspectFit" aria-hidden="true" />
        <view>
          <view class="box-title">准备好出发了吗？</view>
          <text class="muted">选择你的学段，开启学习之旅</text>
        </view>
      </view>

      <view class="stages">
        <button
          :disabled="loading" class="stage" :aria-pressed="stage === 'primary'"
          :class="{ active: stage === 'primary' }"
          @click="chooseStage('primary')"
        >
          <text v-if="stage === 'primary'" class="check">✓</text>
          <text class="stage-icon">🌱</text>
          <text class="stage-name">小学</text>
          <text class="muted">1—6年级</text>
        </button>
        <button
          :disabled="loading" class="stage" :aria-pressed="stage === 'junior'"
          :class="{ active: stage === 'junior' }"
          @click="chooseStage('junior')"
        >
          <text v-if="stage === 'junior'" class="check">✓</text>
          <text class="stage-icon">🧭</text>
          <text class="stage-name">初中</text>
          <text class="muted">7—9年级</text>
        </button>
      </view>

      <view v-if="pendingEntry">
        <button class="btn" :disabled="loading" @click="login(false)">{{ loading ? '正在读取…' : '重新读取档案' }}</button>
        <button class="btn btn-line" :disabled="loading" @click="leavePending">返回登录</button>
      </view>
      <template v-else>
      <!-- #ifdef MP-WEIXIN -->
      <PrivacyNotice v-model="consent" />
      <button class="btn" :disabled="loading || !consent" @click="login(false,false,true)">微信登录，开启学习</button>
      <!-- #endif -->
      <view ref="familyForm" class="family-form">
        <text v-if="uncertain" role="status" class="muted full">{{ uncertain === 'reset' ? '密码重置结果未确认，恢复码可能已使用。' : '创建结果未确认，账号可能已创建。' }}请先登录核对，未成功再返回原操作。</text>
        <text class="muted full">{{ accountHint }}</text>
        <text v-if="recovering" class="muted full">{{ codeHint }}</text>
        <text v-if="pairedPreview" class="muted full">已连接家庭电脑。使用和电脑相同的家庭账号，选同一个孩子继续学习。</text>
        <label for="family-username" data-native-input-label="family-username">家庭账号</label>
        <input id="family-username" :disabled="loading" v-model.trim="username" class="field" aria-label="家庭账号" aria-description="字母、数字或 . _ -" maxlength="32" placeholder="字母、数字或 . _ -" />
        <label v-if="recovering" for="family-recovery" data-native-input-label="family-recovery">一次性恢复码</label>
        <input v-if="recovering" id="family-recovery" class="field" :disabled="loading" v-model.trim="recoveryCode" maxlength="32" aria-label="一次性恢复码" />
        <label for="family-password" data-native-input-label="family-password">{{ recovering ? '新密码' : '密码' }}</label>
        <input id="family-password" :key="passwordVersion" :disabled="loading" v-model="password" class="field" :aria-label="recovering ? '新密码' : '密码'" aria-description="至少 10 个字符" :password="!visiblePassword" autocomplete="current-password" maxlength="128" placeholder="至少 10 个字符" confirm-type="done" @confirm="onConfirm" />
        <!-- #ifndef MP-WEIXIN -->
        <PrivacyNotice v-if="creating || needsConsent" v-model="consent" />
        <!-- #endif -->
        <button class="show-password" :disabled="loading" :aria-pressed="visiblePassword" @blur="visiblePassword=false" @click="visiblePassword=!visiblePassword">{{ visiblePassword ? "隐藏密码" : "查看密码" }}</button>
        <button class="btn" :class="{ full: creating || recovering || !!uncertain }" :disabled="loading || ((creating || needsConsent) && !consent) || !username || !enough || (recovering && recoveryCode.length !== 32)" @click="login(false)">{{ recovering ? "重置密码并登录" : creating ? "创建家庭并开始" : uncertain === 'reset' ? '用新密码登录核对' : uncertain ? '用刚设置的密码登录核对' : "进入学习" }}</button>
        <button v-if="!creating && !recovering" class="btn btn-line" :disabled="loading || !username || !enough" @click="login(true)">进入家长中心</button>
        <button v-if="!recovering" class="account-link" :disabled="loading" @click="changeMode(); creating = !creating">{{ creating ? "使用已有家庭账号" : "创建家庭账号" }}</button>
        <button v-if="!creating" class="account-link" :disabled="loading" @click="changeMode(); recovering = !recovering">{{ recovering ? '返回登录' : '用恢复码找回账号' }}</button>
        <button v-if="browserEnabled && !recovering" class="btn btn-line trial" :disabled="loading" @click="login(false, true)">{{ boundDevice ? '开始新的独立体验' : '本机体验' }}</button>
      </view>
      </template>
      <button v-if="optionError && !recovering" :disabled="optionBusy" class="show-password" @click="reloadOptions">其他登录方式暂时没读到，点此重试</button>
      <view v-if="errorText" class="login-error" role="alert">{{ errorText }}</view>
      <text v-if="browserEnabled" class="muted tip">请用昵称。本机体验仅限个人设备和虚构资料。</text>

    </view>
  </view>
</template>

<script setup lang="ts">
import PrivacyNotice from '../../components/PrivacyNotice.vue'
import { onMounted, onUnmounted, ref, watch, computed } from "vue";
import { browserLogin, familyLogin, fetchChildren, fetchLoginOptions, resetFamilyPassword, wechatLogin } from "../../api";
import { useSessionStore } from "../../stores/session";
import { captureLearningSession, learningSessionIsCurrent, requireLearningSession } from '../../utils/learning-session'
import { ApiResponseError } from '../../api/http'
import { errorMessage } from "../../utils/format";
import { accountHint, codeHint, familyFormError, useFamilyEntry } from '../../utils/family-entry'
// #ifdef H5
import { useH5InputLabels } from "../../utils/h5-input-labels";
const familyForm = ref<unknown>(null);
useH5InputLabels(familyForm,['family-username','family-password','family-recovery']);
// A browser's fill/blur and Enter events may arrive in the same frame.
// Confirm what is visible in this form even if the uni-input model is late.
function commitFamilyInputs() {
  const wrapper = familyForm.value as { $el?: unknown } | HTMLElement | null;
  const form = wrapper instanceof HTMLElement ? wrapper : wrapper?.$el;
  if (!(form instanceof HTMLElement)) return;
  const read = (id:string) => form.querySelector<HTMLInputElement>('#' + id + ' input')?.value;
  username.value = read('family-username')?.trim() ?? username.value;
  password.value = read('family-password') ?? password.value;
  if (recovering.value) recoveryCode.value = read('family-recovery')?.trim() ?? recoveryCode.value;
}
// #endif

const loading = ref(false);
const session = useSessionStore();
const stage = ref<"primary" | "junior">(
  (uni.getStorageSync("wq_stage") as "primary" | "junior") || "primary",
);

function chooseStage(next: "primary" | "junior") {
  stage.value = next;
  try { uni.setStorageSync("wq_stage", next); } catch { errorText.value = storageNotice; }
}

const username = ref("");
const password = ref("");
const consent = ref(false)
const needsConsent = ref(false)
const creating = ref(false);
const recovering = ref(false);
const recoveryCode = ref("");
const passwordVersion = ref(0);
const optionBusy=ref(false), optionError=ref(false)
import {onHide} from '@dcloudio/uni-app'
const visiblePassword=ref(false)
function conceal(){visiblePassword.value=false}
onHide(conceal)
// #ifdef H5
onMounted(()=>{window.addEventListener('blur',conceal);document.addEventListener('visibilitychange',conceal)})
onUnmounted(()=>{window.removeEventListener('blur',conceal);document.removeEventListener('visibilitychange',conceal)})
// #endif
const enough=computed(()=> Array.from(password.value).length>=10)
const accountPending=ref('')
function changeMode() {
  entry.clear()
  password.value=recoveryCode.value=errorText.value=''
  visiblePassword.value=false
  passwordVersion.value++
  consent.value=false
}
async function reloadOptions(){
 if(optionBusy.value)return
 optionBusy.value=true
 try{browserEnabled.value=(await fetchLoginOptions()).browserEnabled;optionError.value=false}
 catch{optionError.value=true}
 finally{optionBusy.value=false}
}
watch(username,next=>{ if(uncertain.value && accountPending.value && next.trim()!==accountPending.value)entry.clear() })

const entry = useFamilyEntry()
const { uncertain } = entry
function dismissAttempt() { entry.clear(); errorText.value=''; }
function onConfirm(event: { isComposing?:boolean; detail?: { value?:string } }) {
  if (loading.value || event.isComposing) return
  if (typeof event.detail?.value === 'string') password.value = event.detail.value
  void login(false)
}
const pairedPreview = import.meta.env.VITE_PAIRED_LAN === '1';
const browserEnabled = ref(false);
function enterWechatParent() {
  if (!consent.value) { uni.showToast({title:'请家长先阅读并确认儿童信息保护规则',icon:'none'});return }
  void login(true,false,true)
}
onMounted(async () => {
  try {
    const tip=uni.getStorageSync("wq_exit_message")
    if(typeof tip==='string' && tip) { errorText.value=tip; uni.removeStorageSync("wq_exit_message") }
  } catch { /* storage may be unavailable */ }
  // #ifndef MP-WEIXIN
  await reloadOptions()
  // #ifdef H5
  window.addEventListener('online',reloadOptions)
  // #endif
  // #endif
});

const errorText = ref('')
const boundDevice = ref('')
// #ifdef H5
onUnmounted(()=>window.removeEventListener('online',reloadOptions))
// #endif
let active = true
onUnmounted(() => { active = false })

async function startPreview(check: () => void) {
  const key = 'wq_browser_device_key'
  const device = () => (uni.getStorageSync(key) as string) || ''
  const enter = async () => {
    check()
    const previous = device()
    // Only replace a device key after the server confirms it is bound and
    // the user explicitly chooses to start a separate trial.
    const fresh = previous && previous === boundDevice.value
    try {
      const result = await browserLogin(fresh ? undefined : previous || undefined)
      check()
      if (previous !== device()) throw new Error('体验档案已更新，请重新进入。')
      uni.setStorageSync(key, result.deviceKey)
      return result
    } catch (error) {
      check()
      if (previous && error instanceof ApiResponseError && error.status === 403) boundDevice.value = previous
      throw error
    }
  }
  // #ifdef H5
  if (navigator.locks) return navigator.locks.request('wq-browser-session', enter)
  // #endif
  return enter()
}

const storageNotice = "这台设备暂时无法保存登录信息，请腾出空间并保留原有学习数据。";
const pendingEntry = ref<{ session: ReturnType<typeof captureLearningSession>; parent: boolean } | null>(null);
function leavePending() {
  if (pendingEntry.value && learningSessionIsCurrent(pendingEntry.value.session)) session.logout();
  pendingEntry.value = null;
  errorText.value = "";
}
async function enter(parent: boolean) {
  const entered = captureLearningSession();
  const children = await fetchChildren();
  if (!active) return;
  requireLearningSession(entered);
  if (parent) { uni.switchTab({ url: "/pages/parent/index" }); return; }
  if (children.items.length === 0) {
    uni.redirectTo({ url: "/pages/child/create" });
    return;
  }
  uni.switchTab({ url: "/pages/home/index" });
}

async function login(parent = false, preview = false, wechat = false) {
  if (loading.value) return;
  if (!pendingEntry.value && !preview && !wechat) {
    // #ifdef H5
    commitFamilyInputs()
    // #endif
    errorText.value=familyFormError(username.value,password.value,recovering.value ? recoveryCode.value : undefined)
    if (errorText.value) return
    if ((creating.value || needsConsent.value) && !consent.value) {
      errorText.value='请家长先阅读并确认儿童个人信息保护规则。'
      return
    }
  }
  let attempt: ReturnType<typeof entry.begin> | undefined
  loading.value = true;
  errorText.value = '';
  const started = captureLearningSession()
  const check = () => {
    if (!active) throw new Error('已离开登录页面。')
    requireLearningSession(started)
  }
  try {
    if (!pendingEntry.value) {
      try { uni.setStorageSync("wq_stage", stage.value); }
      catch { throw new Error(storageNotice); }
      // #ifdef MP-WEIXIN
      if (wechat) {
      if (!consent.value) throw new Error("请监护人确认儿童个人信息保护规则。");
      const loginResult = await new Promise<UniApp.LoginRes>((resolve, reject) => {
        uni.login({
          provider: "weixin",
          success: resolve,
          fail: reject,
        });
      });
      if (!loginResult.code) throw new Error("获取微信登录码失败");
      check();
      const response = await wechatLogin(loginResult.code,consent.value);
      check();
      session.setToken(response.token);
      } else
      // #endif
      if (preview) {
        const result = await startPreview(check);
        check();
        session.setToken(result.token);
      } else {
        if (recovering.value || creating.value) attempt = entry.begin(recovering.value ? 'reset' : 'create')
      accountPending.value=username.value.trim()
      visiblePassword.value=false
        const result = recovering.value
          ? await resetFamilyPassword(username.value.trim(), recoveryCode.value.trim(), password.value, consent.value)
          : await familyLogin(username.value.trim(), password.value, creating.value, consent.value);
        check();
        recoveryCode.value = "";
        session.setToken(result.token);
        password.value = "";
      }
      entry.clear(attempt)
      attempt = undefined
      consent.value = needsConsent.value = false;
      creating.value = recovering.value = false;
      pendingEntry.value = {session:captureLearningSession(),parent};
    }
    requireLearningSession(pendingEntry.value.session);
    await enter(pendingEntry.value.parent);
  } catch (error) {
    if (!active) return;
    if (pendingEntry.value && !learningSessionIsCurrent(pendingEntry.value.session)) pendingEntry.value = null;
    if (learningSessionIsCurrent(started) && entry.failed(attempt,error)) {
      password.value = recoveryCode.value = ''
      passwordVersion.value++
      creating.value = recovering.value = false
      errorText.value = '请重新输入刚才设置的密码，确认是否已经生效。'
      return
    }
    if (errorMessage(error).includes('儿童个人信息保护规则')) needsConsent.value = true
    errorText.value = pendingEntry.value ? '登录成功，档案暂时没读到。请重新读取，无需再次登录。' : errorMessage(error);
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.login {max-width:630px; padding-bottom:calc(22px + env(safe-area-inset-bottom));}
.top,.brand-row,.intro,.box-head {display:flex;align-items:center;justify-content:space-between;gap:9px;}
.brand-logo {width:40px;height:40px;border-radius:13px;background:white;}
.brand-title {display:block;font-size:18px;font-weight:800;}
.brand-sub {font-size:12px;color:#516a72;}
.parent-link {min-height:44px;background:#fff;color:#075e51;font-size:14px;border-radius:14px;padding:8px 12px;}
.intro {margin:10px 0 12px;position:relative;min-height:clamp(92px,14vh,160px);}
.headline {font-size:clamp(20px,6vw,34px);font-weight:800;line-height:1.32;z-index:1;}
.accent {display:block;color:#077764;}
.hero-art {width:52%;height:100%;position:absolute;right:-3%;top:0;mix-blend-mode:multiply;}
.box {padding:clamp(14px,4vw,28px);margin:0;border-radius:23px;}
.box-head {flex-direction:row-reverse;margin-bottom:10px;}
.head-img {width:62px;height:50px;flex-shrink:0;}
.box-title {font-weight:800;font-size:clamp(18px,5vw,24px);}
.stages,.family-form {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px 10px;}
.stage { display:grid;align-items:center;grid-template-columns:auto 1fr;gap:0 6px;position:relative;text-align:left;margin:0;
  padding:9px 8px;border-radius:14px;border:1px solid #dce8e5;background:#fafcfb;color:#193644;}
.stage.active {border-color:#077961;box-shadow:0 0 0 1px #077961;background:#e9faf1;}
.stage-icon {font-size:22px;grid-row:span 2;}
.stage-name {font-size:16px;font-weight:800;}
.stage .muted {font-size:12px;}
.check {position:absolute;top:6px;right:6px;background:#067b67;color:white;line-height:17px;font-size:11px;width:17px;height:17px;text-align:center;border-radius:50%;}
.family-form {margin-top:12px;}
.family-form label,.family-form .field,.family-form .trial,.family-form .full {grid-column:1/-1;}
.family-form label {font-weight:650;font-size:14px;}
.family-form .field {margin:0;height:46px;font-size:16px;}
.family-form .btn {margin:5px 0 0;padding:10px 5px;}
.box > .btn {margin-top:18px;}
.family-form .trial {margin:0;background:#edf8f4;}
.account-link {color:#086553;min-height:44px;background:transparent;font-weight:650;font-size:13px;}
.tip {display:block;text-align:center;margin-top:10px;}
.login-error {margin-top:10px;color:#9d3022;}
@media(max-height:710px){.intro {min-height:74px;margin:4px 0 10px;} .box-head .muted,.head-img{display:none;} .box-head{justify-content:flex-end;} .headline{font-size:20px;} .tip{margin-top:5px;}}
@media(max-width:355px){.account-link {font-size:12px;} .stage-icon{display:none;} .stage{grid-template-columns:1fr;} .hero-art{width:49%;} .head-img{width:46px;}}
.hero-art {border-radius:45%;mask-image:radial-gradient(ellipse at center,black 58%, transparent 75%);}
.show-password {grid-column:1/-1;justify-self:end;align-self:end;min-height:40px;background:transparent;border:none;color:#126253;font-weight:600;padding:4px 10px;cursor:pointer;margin:0}
.show-password::after{border:0}
</style>
