<script setup lang="ts">
import { beijingTime as shortTime } from '../beijing-time'
import { statusLabel } from '../order-status'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { fetchDashboard, fetchOrders, reviews, acknowledge, type ReviewTicket } from '../api'
import { useSessionStore } from '../stores/session'
import type { DashboardStats, OrderRow } from '../types'

const session = useSessionStore()
const router = useRouter()
async function openFamilyOrders(id: string) {
  if (!session.isSuper || !id) return
  const cancelSelection = session.selectReviewFamily(id)
  try {
    const failed = await router.push({ path: '/orders', state: { fromReview: true } })
    if (failed) cancelSelection()
  } catch {
    if (cancelSelection()) reviewError.value = '未能打开历史订单，请重试。'
  }
}
const stats = ref<DashboardStats | null>(null)
const orders = ref<OrderRow[]>([])
const error = ref('')

const maxDayTotal = computed(() => {
  if (!stats.value?.last7Days?.length) return 1
  return Math.max(1, ...stats.value.last7Days.map((d) => d.total))
})

const maxStatusCount = computed(() => {
  if (!stats.value?.orderByStatus?.length) return 1
  return Math.max(1, ...stats.value.orderByStatus.map((d) => d.count))
})

function statusClass(status: string) {
  if (status === 'paid') return 'on'
  if (status === 'pending' || status === 'created') return 'warn'
  if (status === 'failed' || status === 'closed') return 'off'
  return 'info'
}

function shortDay(day: string) {
  return day.slice(5)
}

const tickets = ref<ReviewTicket[]>([])
const reviewError = ref('')
const orderError = ref('')
const busy = ref(false)
const modes: Record<string, string> = { learn: '新词', review: '复习', test: '测验', unit_test: '单元测试' }
const stage = ref(''),
  q = ref(''),
  page = ref(1),
  checked = ref(''),
  status = ref('')
const outcomes = ['待补充资料，请联系服务管理员', '已核对，仍需保留历史订单', '已核对，请重新检查注销条件']
const needsSearch = ref(false)
watch([q, stage], () => {
  tickets.value = []
  reviewError.value = checked.value = status.value = ''
  page.value = 1
  needsSearch.value = true
}, { flush: 'sync' })
const evidenceTypes: Record<string, string> = {
  choice: '选择辨认',
  independent: '独立写出',
  hint: '借助提示',
  reading: '看词补答',
  unknown: '其他',
}
async function refreshReviews(ticket?: string, outcome?: string, requested = page.value) {
  if (!session.isSuper || busy.value || (ticket && reviewError.value)) return
  busy.value = true
  reviewError.value = ''
  let wrote = false
  status.value = ''
  try {
    if (ticket) {
      const ack = await acknowledge(ticket, outcome)
      wrote = ack.updated > 0
      status.value = wrote
        ? outcome
          ? '已提交处理结果。'
          : '已由你受理。'
        : '申请已由他人处理或状态已变化，请查看最新信息。'
    }
    const result = await reviews(requested, q.value.trim(), stage.value)
    if (!Array.isArray(result)) throw new Error('核对申请格式异常')
    tickets.value = result
    needsSearch.value = false
    page.value = requested
    checked.value = shortTime(new Date().toISOString())
  } catch {
    if(ticket){
      // Once a write is sent these rows may refer to an obsolete decision.
      tickets.value = []
      checked.value = ''
      needsSearch.value = true
    }
    reviewError.value = wrote
      ? '操作已保存，但清单未更新。请重新读取。'
      : ticket
        ? '受理状态未确认，先重新读取。'
        : '无法读取核对申请，请重试。'
  } finally {
    busy.value = false
  }
}
let turn = 0
async function pastOrders(event: Event) {
  const id = ++turn
  orders.value = []
  if (!(event.currentTarget as HTMLDetailsElement).open) return
  orderError.value = ''
  try {
    const res = await fetchOrders({ page: 1, pageSize: 8 })
    if (turn === id) orders.value = res.items
  } catch {
    if (turn === id) orderError.value = '暂时无法读取历史订单，请重新展开。'
  }
}
async function metrics() {
  error.value = ''
  try {
    stats.value = await fetchDashboard()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '数据暂不可用'
  }
}
function refresh() {
  if (!document.hidden) void refreshReviews()
}
onMounted(() => {
  void metrics()
  refresh()
  document.addEventListener('visibilitychange', refresh)
})
onUnmounted(() => document.removeEventListener('visibilitychange', refresh))
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h1>数据看板</h1>
        <p>学习进度与待处理事项 · 北京时间</p>
      </div>
    </div>

    <section class="panel" v-if="session.isSuper">
      <h2 class="panel-title">家庭注销前的历史订单核对</h2>
      <p class="hint">受理只更新进度，不删除档案和订单。{{ checked ? '上次读取 ' + checked : '' }}</p>
      <div class="toolbar">
        <select
          v-model="stage"
          :disabled="busy"
          aria-label="申请状态"
          @change="refreshReviews(undefined, undefined, 1)"
        >
          <option value="">全部状态</option>
          <option value="new">未受理</option>
          <option value="open">处理中</option>
          <option value="done">已回复</option>
        </select>
        <input
          v-model="q"
          aria-label="申请号或尾号"
          placeholder="申请号或尾号"
          :disabled="busy"
          @keyup.enter="refreshReviews(undefined, undefined, 1)"
        />
        <button class="btn line" :disabled="busy" @click="refreshReviews(undefined, undefined, 1)">
          读取申请
        </button>
        <button
          class="btn ghost"
          v-if="page > 1"
          :disabled="busy"
          @click="refreshReviews(undefined, undefined, page - 1)"
        >
          前 50 条
        </button>
        <button
          class="btn ghost"
          v-if="tickets.length === 50"
          :disabled="busy"
          @click="refreshReviews(undefined, undefined, page + 1)"
        >
          后 50 条
        </button>
      </div>
      <p v-if="reviewError" class="err" role="alert">{{ reviewError }}</p>
      <p role="status">{{ status }}</p>
      <p class="hint" v-if="!reviewError && !busy && !tickets.length">{{ needsSearch ? '请点「读取申请」查看新条件下的结果。' : '本页没有核对申请' }}</p>
      <div v-for="t in tickets" :key="t.reviewTicket" class="toolbar">
        <span
          >申请 {{ t.reviewTicket.slice(-8) }} · {{ shortTime(t.reviewOpenedAt) }} · 家庭尾号
          {{ t.parentId.slice(-6) }}</span
        >
        <button type="button" class="btn ghost" :disabled="busy" @click="openFamilyOrders(t.parentId)">核对此家庭订单</button>
        <span v-if="t.reviewSeenAt"
          >经办 {{ t.reviewOwner || '未标注' }} · {{ t.reviewOutcome || '已受理' }}</span
        >
        <button v-else class="btn" :disabled="busy || !!reviewError" @click="refreshReviews(t.reviewTicket)">
          开始核对
        </button>
        <template v-if="!t.reviewClosedAt && t.reviewSeenAt && t.reviewOwner === session.user?.username">
          <button
            class="btn ghost"
            :disabled="busy"
            v-for="choice in outcomes"
            :key="choice"
            @click="refreshReviews(t.reviewTicket, choice)"
          >
            {{ choice }}
          </button>
        </template>
      </div>
    </section>
    <p v-if="error" class="err" role="alert">
      {{ error }}<button class="btn" @click="metrics">重新加载学习汇总</button>
    </p>

    <template v-else-if="stats">
      <template v-if="stats.learning">
        <h2 class="panel-title">近七天学习情况</h2>
        <div class="stats">
          <div class="stat">
            <span>本期开课完成率</span
            ><b>{{
              stats.learning.opened
                ? Math.round((100 * stats.learning.finished) / stats.learning.opened) + '%'
                : '—'
            }}</b
            ><em>已结算 {{ stats.learning.finished }} / 开始 {{ stats.learning.opened }} 组</em>
          </div>
          <div class="stat">
            <span>正式作答</span><b>{{ stats.learning.formal }}</b
            ><em>词次 · 不含诊断题</em>
          </div>
          <div class="stat">
            <span>单独诊断</span><b>{{ stats.learning.diagnostic }}</b
            ><em>题次</em>
          </div>
          <div class="stat">
            <span>当前到期复习</span><b>{{ stats.learning.due }}</b
            ><em>各孩子到期的在用词合计</em>
          </div>
        </div>
        <p class="hint">
          本期开课尚未结算（含进行中）　<span v-for="row in stats.learning.unsettled" :key="row.mode"
            >{{ modes[row.mode] || '其他练习' }} {{ row.count }} 组　</span
          ><span v-if="!stats.learning.unsettled.length">暂无</span>
        </p>
      </template>
      <div v-if="stats.learning" class="panel">
        <h2 class="panel-title">复习负担与作答方式</h2>
        <p>
          到期 {{ stats.learning.duePeople }} 人 · 每人到期词数中位数 {{ stats.learning.median }} 词 · 最久逾期
          {{ stats.learning.oldest }} 天
        </p>
        <p>半小时未更新的练习 {{ stats.learning.quiet }} 组 · 暂无进度信息 {{ stats.learning.unseen }} 组</p>
        <p>
          <span v-for="m of stats.learning.methods" :key="m.name"
            >{{ evidenceTypes[m.name] || m.name }} {{ m.count }}　</span
          >
        </p>
        <p v-if="stats.learning.delayed">符合窗口条件的小测独立答对 {{ stats.learning.retained }} / {{ stats.learning.delayed }} 题</p>
        <p v-else>本期没有符合间隔条件的小测记录。</p>
      </div>
      <div class="stats">
        <div v-if="session.user?.role !== 'EDITOR'" class="stat">
          <span>注册家长</span>
          <b>{{ stats.parents }}</b>
          <em>账号总量</em>
        </div>
        <div v-if="session.user?.role !== 'EDITOR'" class="stat">
          <span>孩子档案</span>
          <b>{{ stats.children }}</b>
          <em>已建立的学习档案</em>
        </div>
        <div class="stat">
          <span>词库单词</span>
          <b>{{ stats.words.toLocaleString() }}</b>
          <em>使用中的词条</em>
        </div>
        <div v-if="session.user?.role !== 'EDITOR'" class="stat">
          <span>历史订单</span>
          <b>{{ stats.paidOrders }}</b>
          <em>已支付 / 共 {{ stats.orders }}</em>
        </div>
      </div>

      <details v-if="session.user?.role !== 'EDITOR'" class="panel" @toggle="pastOrders">
        <summary>查看历史订单趋势和明细</summary>
        <p v-if="orderError" role="alert">{{ orderError }}</p>
        <div class="charts">
          <div class="panel">
            <h2 class="panel-title">近 7 日订单</h2>
            <div class="bars">
              <div v-for="d in stats.last7Days" :key="d.day" class="bar-col">
                <div class="bar-track">
                  <div
                    class="bar-fill paid"
                    :style="{ height: `${(d.paid / maxDayTotal) * 100}%` }"
                    :title="`已支付 ${d.paid}`"
                  />
                  <div
                    class="bar-fill total"
                    :style="{ height: `${(d.total / maxDayTotal) * 100}%` }"
                    :title="`下单 ${d.total}`"
                  />
                </div>
                <span>{{ shortDay(d.day) }}</span>
                <em>{{ d.total }} / {{ d.paid }}</em>
              </div>
            </div>
            <p class="hint">每日下单数（蓝） / 已支付数（绿）</p>
          </div>

          <div class="panel">
            <h2 class="panel-title">订单状态分布</h2>
            <div v-if="stats.orderByStatus?.length" class="status-bars">
              <div v-for="row in stats.orderByStatus" :key="row.status" class="status-row">
                <span>{{ statusLabel(row.status) }}</span>
                <div class="status-track">
                  <div class="status-fill" :style="{ width: `${(row.count / maxStatusCount) * 100}%` }" />
                </div>
                <b>{{ row.count }}</b>
              </div>
            </div>
            <p v-else class="hint">暂无订单</p>
          </div>
        </div>

        <div class="charts" style="margin-top: 14px">
          <div class="panel">
            <h2 class="panel-title">近期订单动态</h2>
            <div class="table-wrap" tabindex="0">
              <table>
                <thead>
                  <tr>
                    <th>时间</th>
                    <th>事件</th>
                    <th>对象</th>
                    <th>状态</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="o in orders" :key="o.id">
                    <td>{{ shortTime(o.createdAt) }}</td>
                    <td>历史订单 · {{ o.planId }}</td>
                    <td>{{ o.parentNickname }} · ¥{{ (o.amount / 100).toFixed(2) }}</td>
                    <td>
                      <span class="badge" :class="statusClass(o.status)">
                        {{ statusLabel(o.status) }}
                      </span>
                    </td>
                  </tr>
                  <tr v-if="!orders.length">
                    <td colspan="4" class="hint">暂无订单记录</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </details>
      <div>
        <div class="panel">
          <h2 class="panel-title">
            {{ session.isSuper ? '最近操作' : '我的最近操作' }}
            <router-link v-if="session.isSuper" to="/audits" class="panel-link"> 查看全部 </router-link>
          </h2>
          <div class="table-wrap" tabindex="0">
            <table>
              <thead>
                <tr>
                  <th>时间</th>
                  <th>账号</th>
                  <th>动作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="a in stats.recentAudits" :key="a.id">
                  <td>{{ shortTime(a.createdAt) }}</td>
                  <td>{{ a.username }}</td>
                  <td>{{ a.action }}</td>
                </tr>
                <tr v-if="!stats.recentAudits.length">
                  <td colspan="3" class="hint">暂无写操作记录</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </template>

    <p v-else class="hint">加载中…</p>
  </div>
</template>
