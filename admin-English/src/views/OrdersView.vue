<script setup lang="ts">
import { beijingTime as shortTime } from '../beijing-time'
import { useSessionStore } from '../stores/session'
import { statusLabel } from '../order-status'
import { onMounted, ref, watch } from 'vue'
import { fetchOrders } from '../api'
import type { OrderRow } from '../types'

const session = useSessionStore()
const rows = ref<OrderRow[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = 20
const fromReview = history.state?.fromReview === true || typeof history.state?.family === 'string'
if (typeof history.state?.family === 'string') {
  const state = { ...history.state, fromReview: true }
  delete state.family
  history.replaceState(state, '')
}
const q = ref(fromReview ? session.takeReviewFamily() : '')
const reviewScope = ref(fromReview)
const needsSearch = ref(fromReview && !q.value)
const status = ref('')
const loading = ref(false)
const error = ref('')

let until: string | undefined
let requestId = 0
watch([q, status], () => {
  requestId++
  rows.value = []
  page.value = 1
  total.value = 0
  until = undefined
  error.value = ''
  loading.value = false
  needsSearch.value = true
}, { flush: 'sync' })
async function load(target = page.value) {
  if (reviewScope.value && !q.value.trim()) return
  const id = ++requestId
  loading.value = true
  error.value = ''
  try {
    const res = await fetchOrders({
      q: q.value.trim() || undefined,
      status: status.value || undefined,
      until,
      page: target,
      pageSize,
    })
    if (id !== requestId) return
    until = res.until
    page.value = target
    rows.value = res.items
    needsSearch.value = false
    total.value = res.total
  } catch (e) {
    if (id !== requestId) return
    error.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    if (id === requestId) loading.value = false
  }
}

function search() {
  until = undefined
  void load(1)
}

function showAllFamilies() {
  reviewScope.value = false
  history.replaceState({ ...history.state, fromReview: false }, '')
  search()
}

function changePage(delta: number) {
  if (!loading.value) void load(Math.max(1, page.value + delta))
}

onMounted(() => {
  if (!needsSearch.value) void load()
})
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h1>历史订单</h1>
        <p>搜索家庭编号 / 家长 / 套餐 / 单号，按状态筛选</p>
      </div>
    </div>
    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <div class="panel">
      <div class="toolbar">
        <input
          aria-label="查询订单"
          v-model="q"
          placeholder="搜索家庭编号 / 家长 / 套餐 / 单号"
          @keyup.enter="search"
        />
        <select aria-label="按订单状态筛选" v-model="status" @change="search">
          <option value="">全部状态</option>
          <option value="paid">已支付</option>
          <option value="pending">待支付</option>
          <option value="created">已创建</option>
          <option value="failed">失败</option>
          <option value="closed">已关闭</option>
        </select>
        <button class="btn ghost sm" type="button" @click="search">搜索</button>
        <button v-if="reviewScope && !q.trim()" class="btn ghost sm" type="button" @click="showAllFamilies">
          查看全部家庭订单
        </button>
        <span class="hint" role="status">{{ loading ? '正在查询…' : needsSearch ? '待查询' : '共 ' + total }}</span>
      </div>
      <div class="table-wrap" tabindex="0">
        <table>
          <thead>
            <tr>
              <th>家长</th>
              <th>套餐</th>
              <th>金额（元）</th>
              <th>状态</th>
              <th>渠道</th>
              <th>支付时间</th>
              <th>创建时间</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="o in rows" :key="o.id">
              <td>
                {{ o.parentNickname }}
                <details v-if="session.isSuper && o.outTradeNo">
                  <summary>单号尾号 {{ o.outTradeNo.slice(-6) }}</summary>
                  <code>{{ o.outTradeNo }}</code>
                </details>
              </td>
              <td>{{ o.planId }}</td>
              <td>¥{{ (o.amount / 100).toFixed(2) }}</td>
              <td>
                <span
                  class="badge"
                  :class="
                    o.status === 'paid'
                      ? 'on'
                      : o.status === 'pending' || o.status === 'created'
                        ? 'warn'
                        : 'off'
                  "
                >
                  {{ statusLabel(o.status) }}
                </span>
              </td>
              <td>{{ o.channel }}</td>
              <td>{{ o.paidAt ? shortTime(o.paidAt) : '—' }}</td>
              <td>{{ shortTime(o.createdAt) }}</td>
            </tr>
            <tr v-if="!rows.length && !loading && !error">
              <td colspan="7" class="hint">
                {{ needsSearch ? (reviewScope && !q.trim() ? '请从核对申请重新打开，或输入新的查询条件。' : '条件已变化，请点击搜索。') : '暂无订单' }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="pager">
        <button class="btn ghost sm" type="button" :disabled="page <= 1" @click="changePage(-1)">上一页</button>
        <span>第 {{ page }} 页</span>
        <button class="btn ghost sm" type="button" :disabled="page * pageSize >= total" @click="changePage(1)">
          下一页
        </button>
      </div>
    </div>
  </div>
</template>
