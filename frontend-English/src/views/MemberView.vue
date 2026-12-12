<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { createOrder, fetchMembership, fetchPlans, mockPay } from '../api'
import type { MembershipStatus, Plan } from '../types/api'
import { errorMessage, yuan } from '../utils/format'
import { capturePracticeProfile, practiceProfileIsCurrent, type PracticeProfile } from '../utils/practice-storage'

const plans = ref<Plan[]>([])
const status = ref<MembershipStatus | null>(null)
const buying = ref('')
const message = ref('')
const errorText = ref('')
const changed = ref(false)
let shown: PracticeProfile | undefined

function checkProfile() {
  if (shown && !practiceProfileIsCurrent(shown)) {
    shown = undefined
    plans.value = []
    status.value = null
    message.value = errorText.value = ''
    changed.value = true
  }
}

function current(profile: PracticeProfile) {
  checkProfile()
  return profile === shown
}

const statusText = computed(() => {
  if (!status.value?.active) return '当前是免费体验'
  const end = status.value.endAt ? status.value.endAt.slice(0, 10) : ''
  return `${status.value.planName} 生效中，至 ${end}`
})

async function load() {
  changed.value = false
  buying.value = ''
  const profile = capturePracticeProfile()
  shown = profile
  try {
    const [planResult, membership] = await Promise.all([fetchPlans(), fetchMembership()])
    if (!current(profile)) return
    plans.value = planResult.items
    status.value = membership
  } catch (error) {
    if (current(profile)) errorText.value = errorMessage(error)
  }
}

onMounted(() => {
  window.addEventListener('storage', checkProfile)
  window.addEventListener('focus', checkProfile)
  window.addEventListener('pageshow', checkProfile)
  document.addEventListener('visibilitychange', checkProfile)
  void load()
})

onUnmounted(() => {
  shown = undefined
  window.removeEventListener('storage', checkProfile)
  window.removeEventListener('focus', checkProfile)
  window.removeEventListener('pageshow', checkProfile)
  document.removeEventListener('visibilitychange', checkProfile)
})

async function buy(planId: string) {
  const profile = shown
  if (!profile || !current(profile) || buying.value || !plans.value.some(item => item.id === planId)) return
  buying.value = planId
  errorText.value = ''
  message.value = ''
  try {
    const order = await createOrder(planId)
    if (!current(profile)) return
    const canMock =
      order.allowMock === true ||
      order.payMode === 'mock' ||
      order.channel === 'mock' ||
      order.devPay === true
    if (!canMock) {
      errorText.value = '当前环境未开启模拟支付，请接入微信支付或联系开发配置'
      return
    }
    const membership = await mockPay(order.orderId)
    if (!current(profile)) return
    status.value = membership
    message.value = '开发环境已模拟支付成功，会员已开通，可直接测试完整词库。'
  } catch (error) {
    if (current(profile)) errorText.value = errorMessage(error)
  } finally {
    if (current(profile)) buying.value = ''
  }
}
</script>

<template>
  <section class="page plans">
    <router-link to="/parent" class="pill back">‹ 返回家长中心</router-link>
    <div v-if="changed" class="card" role="status">
      档案已切换，请确认当前档案后再操作。
      <button class="btn line" @click="load">重新加载当前档案</button>
    </div>
    <div v-else class="card plan-summary">
      <div class="kicker">家长中心 · 学习计划</div>
      <h1>{{ statusText }}</h1>
      <p class="muted">
        选择适合孩子的学习计划。本机演示支持模拟开通。
      </p>
      <p v-if="message" class="ok">{{ message }}</p>
      <p v-if="errorText" class="error">{{ errorText }}</p>
    </div>
    <article v-for="plan in plans" :key="plan.id" class="card" :class="{ hot: plan.highlight }">
      <div class="row">
        <div>
          <h2>{{ plan.name }}</h2>
          <span v-if="plan.days" class="duration">有效期 {{ plan.days }} 天</span>
          <p class="muted">{{ plan.desc }}</p>
        </div>
        <div class="price">{{ yuan(plan.price) }}</div>
      </div>
      <button class="btn" :disabled="!!buying" @click="buy(plan.id)">
        {{
          buying === plan.id
            ? '开通中...'
            : '模拟开通' + plan.name
        }}
      </button>
    </article>
  </section>
</template>

<style scoped>
.hot {
  border: 1px solid #f5c16c;
}

.price {
  color: #d97706;
  font-size: 28px;
  font-weight: 750;
}

.ok {
  color: var(--brand-dark);
  font-weight: 700;
}

.error {
  color: #b91c1c;
}

.plans { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(280px,100%),1fr)); gap:16px; }
.plans > .back, .plans > div { grid-column:1/-1; }.back {justify-self:start;}
.plans .card { margin:0; }

.plan-summary {background:linear-gradient(120deg,#dff7ed,#fffbee);border-color:#c2e0d6;}
.price {color:#964709;white-space:nowrap;flex:none;}
.hot {border-color:#e3b167;}
.duration {display:block;color:#165e52;font-size:14px;font-weight:650;margin:6px 0;}

.plans {max-width:1000px;grid-template-columns:repeat(auto-fit,minmax(min(330px,100%),1fr));gap:16px;}
article.card {display:flex;flex-direction:column;justify-content:space-between;gap:16px;}
article .row {flex-wrap:wrap;}
article .btn {width:100%;}
</style>
