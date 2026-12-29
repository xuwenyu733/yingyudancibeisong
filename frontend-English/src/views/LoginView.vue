<script setup lang="ts">
import PrivacyNotice from '../components/PrivacyNotice.vue'
import { onMounted, onUnmounted, ref, watch, computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { browserLogin, familyLogin, fetchChildren, fetchLoginOptions, resetFamilyPassword } from '../api'
import { useSessionStore } from '../stores/session'
import { captureLearningSession, learningSessionIsCurrent, requireLearningSession } from '../utils/learning-session'
import { ApiResponseError } from '../api/http'
import { errorMessage } from '../utils/format'
import { accountHint, codeHint, familyFormError, useFamilyEntry } from '../utils/family-entry'

const router = useRouter()
const route = useRoute()
const session = useSessionStore()
const loading = ref(false)
const errorText = ref('')
const boundDevice = ref('')
// #ifdef H5
onUnmounted(()=>window.removeEventListener('online',reloadOptions))
// #endif
let active = true
onUnmounted(() => { active = false })

async function startPreview(check: () => void) {
  const key = 'wq_browser_device_key'
  const device = () => localStorage.getItem(key) || ''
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
      localStorage.setItem(key, result.deviceKey)
      return result
    } catch (error) {
      check()
      if (previous && error instanceof ApiResponseError && error.status === 403) boundDevice.value = previous
      throw error
    }
  }
  if (navigator.locks) return navigator.locks.request('wq-browser-session', enter)
  return enter()
}

const username = ref('')
const password = ref('')
const consent = ref(false)
const needsConsent = ref(false)
const creating = ref(false)
const recovering = ref(false)
const recoveryCode = ref('')
const entry = useFamilyEntry()
const { uncertain } = entry
const browserEnabled = ref(false)
const optionBusy=ref(false), optionError=ref(false)
const visiblePassword=ref(false)
function conceal(){visiblePassword.value=false}
onMounted(()=>{window.addEventListener('blur',conceal);document.addEventListener('visibilitychange',conceal)})
onUnmounted(()=>{window.removeEventListener('blur',conceal);document.removeEventListener('visibilitychange',conceal)})
const enough=computed(()=> Array.from(password.value).length>=10)
const accountPending=ref('')
function changeMode() {
  entry.clear()
  password.value=recoveryCode.value=errorText.value=''
  visiblePassword.value=false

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

onMounted(async () => {
  try {
    const tip=localStorage.getItem("wq_exit_message")
    if(typeof tip==='string' && tip) { errorText.value=tip; localStorage.removeItem("wq_exit_message") }
  } catch { /* storage may be unavailable */ }
  await reloadOptions()
  // #ifdef H5
  window.addEventListener('online',reloadOptions)
  // #endif
})
const stage = ref<'primary' | 'junior'>(
  (localStorage.getItem('wq_stage') as 'primary' | 'junior') || 'primary',
)

function chooseStage(next: 'primary' | 'junior') {
  stage.value = next
  try { localStorage.setItem('wq_stage', next) } catch { errorText.value = storageNotice }
}

const storageNotice = '这台设备暂时无法保存登录信息，请腾出空间并保留原有学习数据。'
const pendingEntry = ref<{ session: ReturnType<typeof captureLearningSession>; destination?: string } | null>(null)

function leavePending() {
  if (pendingEntry.value && learningSessionIsCurrent(pendingEntry.value.session)) session.logout()
  pendingEntry.value = null
  errorText.value = ''
}

async function login(destination?: string, preview = false) {
  if (loading.value) return
  if (!pendingEntry.value && !preview) {
    errorText.value = familyFormError(username.value,password.value,recovering.value ? recoveryCode.value : undefined)
    if (errorText.value) return
    if ((creating.value || needsConsent.value) && !consent.value) {
      errorText.value='请家长先阅读并确认儿童个人信息保护规则。'
      return
    }
  }
  let attempt: ReturnType<typeof entry.begin> | undefined
  loading.value = true
  errorText.value = ''
  const started = captureLearningSession()
  const check = () => {
    if (!active) throw new Error('已离开登录页面。')
    requireLearningSession(started)
  }
  try {
    if (!pendingEntry.value) {
      try { localStorage.setItem('wq_stage', stage.value) }
      catch { throw new Error(storageNotice) }
      if (!preview && (recovering.value || creating.value)) attempt = entry.begin(recovering.value ? 'reset' : 'create')
      accountPending.value=username.value.trim()
      visiblePassword.value=false
      const result = preview ? await startPreview(check)
        : recovering.value ? await resetFamilyPassword(username.value.trim(), recoveryCode.value.trim(), password.value, consent.value)
        : await familyLogin(username.value.trim(), password.value, creating.value, consent.value)
      check()
      recoveryCode.value = ''
      password.value = ''
      creating.value = recovering.value = false
      consent.value = needsConsent.value = false
      session.setToken(result.token)
      entry.clear(attempt)
      attempt = undefined
      pendingEntry.value = { session: captureLearningSession(), destination }
    }
    const entered = pendingEntry.value.session
    destination = pendingEntry.value.destination
    requireLearningSession(entered)
    const children = await fetchChildren()
    if (!active) return
    requireLearningSession(entered)
    const design = route.query.design
    if (typeof design === 'string' && /^(?:\d{4}|s[0-9a-f]{24})$/.test(design)) {
      await router.replace({ path: children.items.length ? '/partner' : '/child', query: { design } })
      return
    }
    await router.replace(destination === '/parent' || (!destination && route.query.from === 'parent') ? '/parent' : children.items.length === 0 ? '/child' : '/home')
  } catch (error) {
    if (!active) return
    if (pendingEntry.value && !learningSessionIsCurrent(pendingEntry.value.session)) pendingEntry.value = null
    if (learningSessionIsCurrent(started) && entry.failed(attempt,error)) {
      password.value = recoveryCode.value = ''
      creating.value = recovering.value = false
      errorText.value = '请重新输入刚才设置的密码，确认是否已经生效。'
      return
    }
    if (errorMessage(error).includes('儿童个人信息保护规则')) needsConsent.value = true
    errorText.value = pendingEntry.value ? '登录成功，档案暂时没读到。请重新读取，无需再次登录。' : errorMessage(error)
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="login">
    <div class="panel left">
      <div class="brand-row">
        <img src="/illustrations/fox.png" alt="" />
        <div>
          <strong>单词闯关</strong>
          <span>小学 · 初中</span>
        </div>
      </div>
      <h1>让每一个单词<br /><span>成为一次小冒险</span></h1>
      <p class="muted lead">从小学同步到初中进阶，陪你一点点成长</p>
      <div class="features">
        <span class="chip">📚 按年级选词书</span>
        <span class="chip">🏔 闯关记单词</span>
        <span class="chip">🦊 伙伴陪伴</span>
      </div>
      <div class="hero-art">
        <img src="/illustrations/login-hero.webp" alt="" />
      </div>
    </div>

    <div class="panel right">

      <div class="card box">
        <div class="box-head">
          <img class="login-mascot" alt="" src="/illustrations/parent-tip.webp" />
          <div>
            <h2>准备好出发了吗？</h2>
            <p class="muted">选择你的学段，开启学习之旅</p>
          </div>
        </div>

        <div class="stages">
          <button
            type="button"
            :disabled="loading" class="stage"
            :class="{ active: stage === 'primary' }"
            :aria-pressed="stage === 'primary'"
            @click="chooseStage('primary')"
          >
            <span class="check" v-if="stage === 'primary'">✓</span>
            <div class="stage-icon">🌱</div>
            <strong>小学</strong>
            <span>1—6年级</span>
          </button>
          <button
            type="button"
            :disabled="loading" class="stage"
            :class="{ active: stage === 'junior' }"
            :aria-pressed="stage === 'junior'"
            @click="chooseStage('junior')"
          >
            <span class="check" v-if="stage === 'junior'">✓</span>
            <div class="stage-icon">🧭</div>
            <strong>初中</strong>
            <span>7—9年级</span>
          </button>
        </div>

        <div v-if="pendingEntry" class="access-links">
          <button class="btn block" :disabled="loading" @click="login()">{{ loading ? '正在读取…' : '重新读取档案' }}</button>
          <button class="btn line block" :disabled="loading" @click="leavePending">返回登录</button>
        </div>
        <form v-else class="family-form" @submit.prevent="login('/home')">
          <p v-if="uncertain" role="status" class="muted">{{uncertain === 'reset' ? '密码重置结果未确认，恢复码可能已使用。' : '创建结果未确认，账号可能已创建。'}} 请先登录核对，未成功再返回原操作。</p>
          <span class="muted">{{ accountHint }}</span>
          <span v-if="recovering" class="muted">{{codeHint}}</span>
          <label>家庭账号<input :disabled="loading" v-model.trim="username" class="field" required autocomplete="username" maxlength="32" placeholder="字母、数字或 . _ -" /></label>
          <label v-if="recovering">一次性恢复码<input :disabled="loading" v-model.trim="recoveryCode" class="field" required maxlength="32" autocomplete="off" /></label>
          <label>{{ recovering ? '新密码' : '密码' }}<input :disabled="loading" v-model="password" class="field" required :type="visiblePassword?'text':'password'" :autocomplete="creating || recovering ? 'new-password' : 'current-password'" minlength="10" maxlength="128" placeholder="至少 10 个字符" /></label>
          <PrivacyNotice v-if="creating || needsConsent" v-model="consent" />
        <button type="button" class="show-password" :disabled="loading" :aria-pressed="visiblePassword" @blur="visiblePassword=false" @click="visiblePassword=!visiblePassword">{{ visiblePassword ? "隐藏密码" : "查看密码" }}</button>
          <button class="btn block" :disabled="loading || ((creating || needsConsent) && !consent) || !username || !enough || (recovering && recoveryCode.length !== 32)">{{ loading ? "登录中…" : recovering ? "重置密码并登录" : creating ? "创建家庭并开始" : uncertain === 'reset' ? '用新密码登录核对' : uncertain ? '用刚设置的密码登录核对' : "进入学习" }}</button>
          <button v-if="!creating && !recovering" class="btn line block" type="button" :disabled="loading || !username || !enough" @click="login('/parent')">进入家长中心</button>
        </form>
        <div v-if="!pendingEntry" class="access-links">
          <button v-if="!recovering" class="btn line block" type="button" :disabled="loading" @click="changeMode(); creating = !creating; errorText = ''">{{ creating ? "使用已有家庭账号" : "首次使用，创建家庭账号" }}</button>
          <button v-if="!creating" class="btn line block" type="button" :disabled="loading" @click="changeMode(); recovering = !recovering">{{ recovering ? '返回登录' : '用恢复码找回账号' }}</button>
          <button v-if="browserEnabled && !recovering" class="btn line trial" type="button" :disabled="loading" @click="login(undefined, true)">{{ boundDevice ? '开始新的独立体验' : '本机体验' }}</button>
        </div>
        <button v-if="optionError && !recovering" :disabled="optionBusy" class="show-password" @click="reloadOptions">其他登录方式暂时没读到，点此重试</button>
      <p v-if="errorText" role="alert" class="error">{{ errorText }}</p>
        <p v-if="browserEnabled" class="muted tip">请用昵称。本机体验仅限个人设备和虚构资料。</p>
        <p class="muted foot">用同一家庭账号，可以在电脑和手机继续学习</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.login {
  min-height:100vh; display:grid; align-items:center; justify-content:center;
  grid-template-columns:minmax(350px,620px) minmax(420px,480px);
  padding:clamp(20px,4vh,60px) 4vw; gap:clamp(42px,7vw,140px);
  background:radial-gradient(circle at 8% 67%,#fff2cf,transparent 36%),
    radial-gradient(ellipse at 92% 5%,#d9f4ed,transparent 54%), #fffdf7;
}
.brand-row, .box-head, .features { display:flex; align-items:center; gap:12px; }
.brand-row img {width:50px;height:50px;object-fit:contain;border-radius:16px;background:white;box-shadow:var(--shadow);}
.brand-row strong {display:block;font-size:21px;}
.brand-row span {font-size:13px;color:var(--muted);}
h1 {margin:clamp(20px,5vh,55px) 0 10px;font-size:clamp(40px,4vw,64px);line-height:1.2;letter-spacing:.02em;}
h1 span {color:var(--brand);}
.lead {font-size:17px;margin:12px 0 20px;}
.features {flex-wrap:wrap;gap:8px;}
.hero-art { margin:20px auto 0; max-width:580px; }
.hero-art img {display:block;width:100%;max-height:36vh;object-fit:contain;mix-blend-mode:multiply;}
.box {margin:0;padding:clamp(22px,2.3vw,34px);border-radius:30px;box-shadow:0 7px 0 #176d5210,0 25px 75px #23564315;}
.box-head {flex-direction:row-reverse;justify-content:space-between;margin-bottom:18px;}
.login-mascot {width:72px;height:62px;object-fit:contain;}
.box-head h2 { font-size:25px;margin:0; }
.box-head p {margin:4px 0 0;}
.stages, .family-form {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;}
.stage {display:grid;align-items:center;grid-template-columns:auto 1fr;gap:2px 10px;position:relative;
  border:1px solid var(--line);border-radius:17px;padding:13px;text-align:left;background:#fafcfb;color:var(--ink);}
.stage strong {font-size:17px;}
.stage-icon {grid-row:span 2;font-size:28px;}
.stage span:not(.check) {font-size:13px;color:var(--muted);}
.stage.active {border-color:var(--brand);box-shadow:0 0 0 1px var(--brand);background:#e9faf1;}
.check {position:absolute;top:8px;right:8px;background:var(--brand);color:white;width:19px;height:19px;display:grid;place-items:center;border-radius:50%;font-size:12px;}
.family-form {margin-top:18px;gap:14px 10px;}
.family-form label {font-weight:650;font-size:14px;grid-column:1/-1;}
.field {margin:5px 0 0;font-weight:400;font-size:16px;height:46px;border-radius:13px;}
.family-form .btn {margin:4px 0 0;padding-inline:8px;}
.family-form .btn:only-of-type {grid-column:1/-1;}
.access-links {margin-top:12px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:2px 6px;}
.access-links .block {border:0;background:none;font-size:14px;width:auto;padding:6px 2px;margin:0;min-height:42px;}
.trial {width:100%;background:#edf8f4;}
.tip,.foot,.error {text-align:center;font-size:13px;margin:12px 0 0;}
.foot {margin-top:2px;}
.error {color:var(--danger);}
@media(max-width:900px){
  .login{grid-template-columns:minmax(0,510px);align-content:center;gap:16px;padding:18px 15px;}
  .left{position:relative;}
  h1{font-size:clamp(23px,5vw,33px);margin:15px 0 5px;}
  .lead,.features{display:none;}
  .hero-art {position:absolute;right:-3%;bottom:0;width:49%;}
  .box {padding:18px;}
  .box-head h2{font-size:21px;}
  .stage{padding:10px 8px;gap:2px 5px;}
  .stage-icon{font-size:20px;}
  .access-links .block{font-size:13px;}
  .login-mascot{width:55px;}
}
@media(max-width:355px){ .stage-icon,.hero-art,.login-mascot {display:none;} .stage{grid-template-columns:1fr;} }
.hero-art img {mask-image:radial-gradient(ellipse at center,black 58%,transparent 75%);}
.show-password {grid-column:1/-1;justify-self:end;align-self:end;min-height:40px;background:transparent;border:none;color:#126253;font-weight:600;padding:4px 10px;cursor:pointer;margin:0}
.show-password::after{border:0}
</style>
