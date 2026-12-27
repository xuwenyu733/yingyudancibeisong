<script setup lang="ts">
import { beijingTime as shortTime } from '../beijing-time'
import { statusLabel } from '../order-status'
import { computed, onMounted, ref } from 'vue'
import { fetchDashboard, fetchOrders, reviews, acknowledge, type ReviewTicket } from '../api'
import { useSessionStore } from '../stores/session'
import type { DashboardStats, OrderRow } from '../types'

const session = useSessionStore()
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
const modes:Record<string,string>={learn:'新词',review:'复习',test:'测验',unit_test:'单元测试'}
async function refreshReviews(ticket?:string) {
  if(!session.isSuper || busy.value)return
  busy.value=true
  reviewError.value=''
  try{
    if(ticket)await acknowledge(ticket)
    tickets.value=await reviews()
  } catch { reviewError.value='暂时无法读取核对申请，请重新读取。' }
  finally {busy.value=false}
}
async function pastOrders(event:Event) {
  if(!(event.currentTarget as HTMLDetailsElement).open)return
  orderError.value=''
  try { orders.value=(await fetchOrders({page:1,pageSize:8})).items }
  catch {orderError.value='暂时无法读取历史订单，请重新展开。'}
}
onMounted(async () => {
  try {
    stats.value = await fetchDashboard()
    if(session.isSuper) void refreshReviews()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败'
  }
})
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h1>数据看板</h1>
        <p>学习进度与待处理事项 · 北京时间</p>
      </div>
    </div>

    <p v-if="error" class="err" role="alert">{{ error }}</p>

    <template v-else-if="stats">
      <template v-if="stats.learning">
        <h2 class="panel-title">近七天学习情况</h2>
        <div class="stats">
          <div class="stat"><span>本期开课完成率</span><b>{{stats.learning.opened?Math.round(100*stats.learning.finished/stats.learning.opened)+'%':'—'}}</b><em>已结算 {{stats.learning.finished}} / 开始 {{stats.learning.opened}} 组</em></div>
          <div class="stat"><span>正式作答</span><b>{{stats.learning.formal}}</b><em>词次 · 不含诊断题</em></div>
          <div class="stat"><span>单独诊断</span><b>{{stats.learning.diagnostic}}</b><em>题次</em></div>
          <div class="stat"><span>当前到期复习</span><b>{{stats.learning.due}}</b><em>各孩子到期的在用词合计</em></div>
        </div>
        <p class="hint">本期开课尚未结算（含进行中）　<span v-for="row in stats.learning.unsettled" :key="row.mode">{{ modes[row.mode] || '其他练习' }} {{row.count}} 组　</span><span v-if="!stats.learning.unsettled.length">暂无</span></p>
      </template>
      <section class="panel" v-if="session.isSuper && (reviewError || tickets.length)">
        <h2 class="panel-title">家庭注销前的历史订单核对</h2>
        <p class="hint">受理仅更新处理进度，不删除档案或订单。请在订单管理核实保留要求。</p>
        <button v-if="reviewError" :disabled="busy" class="btn" @click="refreshReviews()">{{reviewError}}</button>
        <div v-for="t in tickets" :key="t.reviewTicket" class="toolbar">
          <span>申请 {{ t.reviewTicket.slice(-8) }} · {{shortTime(t.reviewOpenedAt)}} · 家庭 {{t.parentId}}</span>
          <span v-if="t.reviewSeenAt">已受理</span><button v-else class="btn" :disabled="busy" @click="refreshReviews(t.reviewTicket)">开始核对</button>
        </div>
      </section>
      <div class="stats">
        <div class="stat">
          <span>注册家长</span>
          <b>{{ stats.parents }}</b>
          <em>账号总量</em>
        </div>
        <div class="stat">
          <span>孩子档案</span>
          <b>{{ stats.children }}</b>
          <em>已建立的学习档案</em>
        </div>
        <div class="stat">
          <span>词库单词</span>
          <b>{{ stats.words.toLocaleString() }}</b>
          <em>已收录的单词</em>
        </div>
        <div class="stat">
          <span>历史订单</span>
          <b>{{ stats.paidOrders }}</b>
          <em>已支付 / 共 {{ stats.orders }}</em>
        </div>
      </div>

      <details class="panel" @toggle="pastOrders">
        <summary>查看历史订单趋势和明细</summary>
        <p v-if="orderError" role="alert">{{orderError}}</p>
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
          <div v-if="stats.orderByStatus.length" class="status-bars">
            <div v-for="row in stats.orderByStatus" :key="row.status" class="status-row">
              <span>{{ statusLabel(row.status) }}</span>
              <div class="status-track">
                <div
                  class="status-fill"
                  :style="{ width: `${(row.count / maxStatusCount) * 100}%` }"
                />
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
                  <td>
                    {{ o.parentNickname }} · ¥{{ (o.amount / 100).toFixed(2) }}
                  </td>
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
            <router-link
              v-if="session.isSuper"
              to="/audits"
              class="panel-link"
            >
              查看全部
            </router-link>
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
