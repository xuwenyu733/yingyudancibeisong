<script setup lang="ts">
import { beijingTime as shortTime } from '../beijing-time'
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { fetchAudits, retention } from '../api'
import type { AuditRow } from '../types'

const rows = ref<AuditRow[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = 20
const q = ref('')
const settings = ref<Awaited<ReturnType<typeof retention>>>()
const start = ref(''),
  end = ref(''),
  outcome = ref(''),
  method = ref(''),
  action = ref('')
const tags: Record<string, string> = {
  outcome: '结果',
  target: '对象尾号',
  mode: '模式',
  amount: '数量',
  price: '价格',
  enabled: '启用',
  role: '角色',
  active: '在用',
  grade: '年级',
  revision: '批次',
  count: '总数',
  updated: '已更新',
  reward: '奖励',
}
function details(text: string) {
  try {
    const data = JSON.parse(text)
    return (
      Object.entries(data)
        .filter(([k]) => tags[k])
        .map(([k, v]) => tags[k] + ' ' + String(v))
        .join(' · ') || '旧版摘要'
    )
  } catch {
    return '旧版记录，详情不完整'
  }
}
const retentionError = ref(false)
const readingSettings = ref(false)
const visibleIp = ref('')
function concealAddress() { visibleIp.value = '' }
async function readSettings() {
  if (readingSettings.value) return
  readingSettings.value = true
  retentionError.value = false
  try {
    const data = await retention()
    if (!Number.isInteger(data?.pending)) throw new Error()
    settings.value = data
  } catch {
    retentionError.value = true
  } finally {
    readingSettings.value = false
  }
}
onMounted(() => {
  void readSettings()
  window.addEventListener('pagehide', concealAddress)
  document.addEventListener('visibilitychange', concealAddress)
})
onUnmounted(() => {
  window.removeEventListener('pagehide', concealAddress)
  document.removeEventListener('visibilitychange', concealAddress)
})
const loading = ref(false)
const error = ref('')

let until: string | undefined
let requestId = 0
const needsSearch = ref(false)
watch([q, start, end, method, outcome, action], () => {
  requestId++
  concealAddress()
  rows.value = []
  total.value = 0
  page.value = 1
  until = undefined
  error.value = ''
  loading.value = false
  needsSearch.value = true
}, { flush: 'sync' })
async function load(target = page.value) {
  if (start.value && end.value && start.value > end.value) {
    error.value = '起始日不能晚于结束日，请调整日期。'
    return
  }
  const id = ++requestId
  concealAddress()
  loading.value = true
  error.value = ''
  try {
    const res = await fetchAudits({
      q: q.value.trim() || undefined,
      until,
      page: target,
      start: start.value,
      end: end.value,
      outcome: outcome.value,
      method: method.value,
      action: action.value,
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

function changePage(delta: number) {
  if (!loading.value && !needsSearch.value) void load(Math.max(1, page.value + delta))
}

onMounted(() => load())
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h1>操作审计</h1>
        <p>记录变更、拒绝及重要资料查阅 · 北京时间</p>
      </div>
    </div>
    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <p v-if="retentionError" class="err" role="alert">
      暂时无法确认审计保留设置。
      <button class="btn line" type="button" @click="readSettings">重新读取保留设置</button>
    </p>
    <p v-else-if="readingSettings" role="status">正在核对保留设置…</p>
    <p class="hint" v-else-if="settings">
      待补记 {{ settings.pending }} 条 · 审计保留 {{ settings.days ? settings.days + ' 天' : '待配置' }}（待处理
      {{ settings.expired }}） · 地址保留 {{ settings.ipDays ? settings.ipDays + ' 天' : '待配置' }}（待处理
      {{ settings.addresses }}）
    </p>
    <div class="panel">
      <div class="toolbar">
        <label>起始日<input type="date" v-model="start" /></label>
        <label>结束日<input type="date" v-model="end" /></label>
        <select v-model="method" aria-label="请求方法">
          <option value="">所有方法</option>
          <option v-for="v in ['GET', 'POST', 'DELETE', 'PATCH']" :key="v">{{ v }}</option>
        </select>
        <select v-model="outcome" aria-label="操作结果">
          <option value="">所有结果</option>
          <option>成功</option>
          <option>拒绝</option>
        </select>
        <label>动作<input v-model="action" placeholder="例如 发布词表" /></label>
      </div>
      <div class="toolbar">
        <input
          aria-label="搜索审计记录"
          v-model="q"
          placeholder="搜索账号 / 动作 / 路径"
          @keyup.enter="search"
        />
        <button class="btn ghost sm" type="button" @click="search">搜索</button>
        <span class="hint" role="status">{{ loading ? '正在查询…' : needsSearch ? '待查询' : '共 ' + total }}</span>
      </div>
      <div class="table-wrap" tabindex="0">
        <table>
          <thead>
            <tr>
              <th>时间</th>
              <th>账号</th>
              <th>角色</th>
              <th>动作</th>
              <th>方法</th>
              <th>路径</th>
              <th>IP</th>
              <th>详情</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.id">
              <td>{{ shortTime(row.createdAt) }}</td>
              <td>{{ row.username }}</td>
              <td>{{ row.role }}</td>
              <td>{{ row.action }}</td>
              <td>{{ row.method }}</td>
              <td>{{ row.path }}</td>
              <td>
                <template v-if="row.ip">
                  <span v-if="visibleIp===row.id">{{ row.ip }}</span>
                  <button type="button" class="btn ghost sm"
                    :aria-expanded="visibleIp===row.id"
                    :aria-label="(visibleIp===row.id ? '收起来源地址' : '查看来源地址')+' · '+shortTime(row.createdAt)"
                    @click="visibleIp=visibleIp===row.id?'':row.id">
                    {{ visibleIp===row.id ? '收起' : '查看地址' }}
                  </button>
                </template>
                <span v-else>—</span>
              </td>
              <td style="white-space: normal; min-width: 180px">{{ details(row.detail) }}</td>
            </tr>
            <tr v-if="!rows.length && !loading && !error">
              <td colspan="8" class="hint">{{ needsSearch ? '条件已变化，请点击搜索。' : '暂无审计记录' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="pager">
        <button class="btn ghost sm" type="button" :disabled="loading || needsSearch || page <= 1" @click="changePage(-1)">上一页</button>
        <span>第 {{ page }} 页</span>
        <button class="btn ghost sm" type="button" :disabled="loading || needsSearch || page * pageSize >= total" @click="changePage(1)">
          下一页
        </button>
      </div>
    </div>
  </div>
</template>
