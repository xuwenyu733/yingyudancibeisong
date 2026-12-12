<script setup lang="ts">
import { checkoutHint, checkoutMode, membershipTitle, orderMatchesOffer } from '../utils/membership-display'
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

const mode = computed(() => checkoutMode(status.value))
const statusText = computed(() => !status.value && errorText.value ? '会员状态暂时无法读取' : membershipTitle(status.value))

async function load() {
  changed.value = false
  plans.value = []
  status.value = null
  errorText.value = message.value = ''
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
  const plan = plans.value.find(item => item.id === planId)
  if (!profile || !current(profile) || buying.value || !plan || mode.value !== 'mock') return
  buying.value = planId
  errorText.value = ''
  message.value = ''
  try {
    const order = await createOrder(plan)
    if (!current(profile)) return
    if (!orderMatchesOffer(order,plan)) {
      errorText.value = '套餐信息已更新，请重新确认价格和有效期。'
      return
    }
    if (order.allowMock !== true || order.payMode !== 'mock' || order.channel !== 'mock') {
      errorText.value = '开通方式已变更，请重新查看套餐。'
      return
    }
    const membership = await mockPay(order.orderId)
    if (!current(profile)) return
    status.value = membership
    message.value = '已模拟开通，没有扣款。'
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
      <p v-if="status" class="muted">{{ checkoutHint(mode) }}</p>
      <p v-if="message" class="ok" role="status">{{ message }}</p>
      <p v-if="errorText" class="error" role="alert">{{ errorText }}</p>
      <button v-if="errorText" class="btn line" @click="load">重新查看套餐</button>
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
      <button v-if="mode === 'mock' && !errorText" class="btn" :disabled="!!buying" @click="buy(plan.id)">
        {{
          buying === plan.id
            ? '正在模拟开通…'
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
