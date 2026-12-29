<script setup lang="ts">
import { onMounted, ref, computed, watch } from 'vue'
import { beijingTime } from '../beijing-time'
import { creditWallet, fetchChildren, fetchParents, manualCredits } from '../api'
import { AdminRequestError } from '../api/http'
import { useSessionStore } from '../stores/session'
import type { ChildRow, ParentRow } from '../types'

const session = useSessionStore()
const parents = ref<ParentRow[]>([])
const children = ref<ChildRow[]>([])
const parentTotal = ref(0)
const childTotal = ref(0)
const parentPage = ref(1)
const childPage = ref(1)
const parentQ = ref('')
const childQ = ref('')
const pageSize = 20
const loading = ref(false)
const error = ref('')
const message = ref('')
const creditInput = ref<HTMLInputElement | null>(null)
const crediting = ref(false)
const creditForm = ref({ childId: '', amount: 10, reason: '后台手动加积分' })

type Credit = typeof creditForm.value & { eventId: string }
const receiptKey = 'wq-admin-credit:' + session.user?.id
const pending = ref<Credit | null>(null)
try {
  const saved = JSON.parse(sessionStorage.getItem(receiptKey) || 'null')
  if (
    typeof saved?.childId === 'string' &&
    typeof saved.reason === 'string' &&
    typeof saved.eventId === 'string' &&
    Number.isSafeInteger(saved.amount) &&
    saved.amount > 0
  ) {
    pending.value = saved
    creditForm.value = { childId: saved.childId, amount: saved.amount, reason: saved.reason }
  }
} catch {
  /* A new operation checks that it can persist before sending. */
}

const target = computed(() => children.value.find((c) => c.id === creditForm.value.childId))
const lookup = ref('')
const records = ref<Awaited<ReturnType<typeof manualCredits>>['items']>()
const lookupNote = ref('')
const childError = ref('')
const parentError = ref('')
let receiptVersion = 0
watch(
  () => creditForm.value.childId,
  (next, prior) => {
    receiptVersion++
    records.value = undefined
    lookupNote.value = lookup.value = ''
    if (!pending.value && prior && prior !== next) {
      creditForm.value.amount = 10
      creditForm.value.reason = '后台手动加积分'
    }
  },
  { flush: 'sync' },
)
watch(
  lookup,
  () => {
    receiptVersion++
    records.value = undefined
    lookupNote.value = ''
  },
  { flush: 'sync' },
)
const receipt = ref<Credit & { balance?: number; blocked?: boolean }>()
const copied = ref('')
async function copyReceipt() {
  if (!receipt.value) return
  try {
    await navigator.clipboard.writeText(receipt.value.eventId)
    copied.value = '编号已复制'
  } catch {
    copied.value = '请选中编号复制'
  }
}
const unsearched = ref(false)
const parentUnsearched = ref(false)
const parentSearching = ref(false)
let parentUntil: string | undefined, childUntil: string | undefined
let parentsVersion = 0
let childrenVersion = 0
const childSearching = ref(false)
watch(
  parentQ,
  () => {
    parentsVersion++
    parentUnsearched.value = true
    parentSearching.value = false
    parentError.value = ''
    parentPage.value = 1
    parentUntil = undefined
    parents.value = []
    parentTotal.value = 0
  },
  { flush: 'sync' },
)
watch(
  childQ,
  () => {
    unsearched.value = true
    childrenVersion++
    childSearching.value = false
    childError.value = ''
    childPage.value = 1
    childUntil = undefined
    children.value = []
    childTotal.value = 0
    if (!pending.value) creditForm.value.childId = ''
  },
  { flush: 'sync' },
)
const lookupDay = ref(''),
  next = ref<string>(),
  lookupAmount = ref<number>()
watch([lookupAmount, lookupDay], () => {
  receiptVersion++
  records.value = undefined
  lookupNote.value = ''
  next.value = undefined
})
async function checkHistory(append = false) {
  if (!target.value && !pending.value) return
  const version = ++receiptVersion
  if (!append) {
    records.value = undefined
    next.value = undefined
  }
  lookupNote.value = '正在核对…'
  try {
    const matches = await manualCredits(
      creditForm.value.childId,
      lookup.value.trim() || undefined,
      append ? next.value : undefined,
      lookupAmount.value || undefined,
      lookupDay.value || undefined,
    )
    if (version !== receiptVersion) return
    next.value = matches.next
    records.value = [...(records.value || []), ...matches.items]
    lookupNote.value = matches.items.length
      ? '已入账的人工发放记录'
      : '暂未查到入账记录，请核对孩子与编号，勿直接重复发放。'
  } catch {
    if (version === receiptVersion) lookupNote.value = '查询失败，请稍后重新查询。'
  }
}
async function loadParents() {
  const version = ++parentsVersion
  parentSearching.value = true
  try {
    const res = await fetchParents({
      until: parentUntil,
      q: parentQ.value.trim() || undefined,
      page: parentPage.value,
      pageSize,
    })
    if (version !== parentsVersion) return
    parentUntil = res.until
    parentError.value = ''
    parentUnsearched.value = false
    parents.value = res.items
    parentTotal.value = res.total
  } catch (error) {
    if (version === parentsVersion) throw error
  } finally {
    if (version === parentsVersion) parentSearching.value = false
  }
}

async function loadChildren() {
  const version = ++childrenVersion
  childSearching.value = true
  try {
    const res = await fetchChildren({
      until: childUntil,
      q: childQ.value.trim() || undefined,
      page: childPage.value,
      pageSize,
    })
    if (version !== childrenVersion) return
    childUntil = res.until
    childError.value = ''
    children.value = res.items
    unsearched.value = false
    if (!pending.value && !target.value) creditForm.value.childId = ''
    childTotal.value = res.total
  } catch (error) {
    if (version === childrenVersion) throw error
  } finally {
    if (version === childrenVersion) childSearching.value = false
  }
}

async function reload() {
  loading.value = true
  error.value = ''
  try {
    await Promise.all([loadParents(), loadChildren()])
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

onMounted(reload)

async function searchParents() {
  parentUntil = undefined
  parentError.value = ''
  parentPage.value = 1
  try {
    await loadParents()
  } catch (e) {
    parentError.value = e instanceof Error ? e.message : '加载失败'
  }
}

async function searchChildren() {
  childUntil = undefined
  childError.value = ''
  childPage.value = 1
  try {
    await loadChildren()
  } catch (e) {
    childError.value = e instanceof Error ? e.message : '加载失败'
  }
}

async function changeParentPage(delta: number) {
  if (loading.value) return
  const previous = parentPage.value
  parentPage.value = Math.max(1, previous + delta)
  loading.value = true
  error.value = ''
  try {
    await loadParents()
  } catch (e) {
    parentPage.value = previous
    error.value = e instanceof Error ? e.message : '翻页失败，请重试'
  } finally {
    loading.value = false
  }
}

async function changeChildPage(delta: number) {
  if (loading.value) return
  const previous = childPage.value
  childPage.value = Math.max(1, previous + delta)
  loading.value = true
  error.value = ''
  try {
    await loadChildren()
  } catch (e) {
    childPage.value = previous
    error.value = e instanceof Error ? e.message : '翻页失败，请重试'
  } finally {
    loading.value = false
  }
}

function pickChild(c: ChildRow) {
  if (pending.value || crediting.value) return
  creditForm.value.childId = c.id
  creditInput.value?.focus()
}

function clearCredit() {
  pending.value = null
  try {
    sessionStorage.removeItem(receiptKey)
  } catch {
    /* replay is idempotent */
  }
}

async function doCredit() {
  if (crediting.value || !session.isSuper) return
  if (!pending.value && (!target.value || loading.value)) {
    error.value = '请在当前列表重新选择要加分的孩子。'
    return
  }
  const { childId, amount, reason } = pending.value || creditForm.value
  if (!childId.trim() || !Number.isSafeInteger(amount) || amount < 1 || !reason.trim()) {
    error.value = '请填写孩子 ID、正整数积分和发放原因'
    return
  }
  error.value = ''
  message.value = ''
  if (!pending.value) {
    try {
      const eventId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
        n.toString(16).padStart(2, '0'),
      ).join('')
      const operation = { childId: childId.trim(), amount, reason: reason.trim(), eventId }
      sessionStorage.setItem(receiptKey, JSON.stringify(operation))
      pending.value = operation
    } catch {
      error.value = '无法保存操作编号，本次没有发放。请检查浏览器存储后再试。'
      return
    }
  }
  const operation = pending.value
  crediting.value = true
  try {
    const result = await creditWallet(operation.childId, {
      amount: operation.amount,
      reason: operation.reason,
      eventId: operation.eventId,
    })
    receipt.value = { ...operation, balance: result.balance }
    copied.value = ''
    clearCredit()
    creditForm.value.childId = ''
    message.value = result.applied ? '积分已发放' : '这笔积分已入账，没有重复发放。'
    try {
      await loadChildren()
    } catch {
      error.value = '列表暂时无法刷新，积分已入账，请勿重新发放。'
    }
  } catch (e) {
    if (e instanceof AdminRequestError && e.status >= 400 && e.status < 500 && e.status !== 408) {
      if (e.status === 409) {
        receipt.value = { ...operation, blocked: true }
        copied.value = ''
      }
      clearCredit()
      error.value = e.message
    } else {
      error.value = '未收到发放结果，请核对这笔操作。重试不会重复发放。'
    }
  } finally {
    crediting.value = false
  }
}
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h1>家长 / 孩子</h1>
        <p>支持搜索分页{{ session.isSuper ? ' · 超管可调积分' : '' }}</p>
      </div>
    </div>
    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <p v-if="message" class="ok" role="status">{{ message }}</p>
    <p v-if="loading" class="hint">加载中…</p>

    <div v-if="session.isSuper" class="panel" style="margin-bottom: 14px">
      <div class="toolbar"><strong>手动加积分</strong></div>
      <div v-if="receipt" class="receipt">
        <strong>{{ receipt.blocked ? '该编号存在冲突，请核对原单，勿重复发放' : '发放回单' }}</strong>
        · 档案尾号 {{ receipt.childId.slice(-6) }} · {{ receipt.blocked ? '申请' : '入账' }}
        {{ receipt.amount }} 分
        <span v-if="!receipt.blocked"> · 余额 {{ receipt.balance }}</span>
        <div>
          <code>{{ receipt.eventId }}</code>
          <button class="btn ghost sm" type="button" @click="copyReceipt">复制编号</button> {{ copied }}
        </div>
      </div>
      <p v-if="target" role="status">
        发给 {{ target.nickname }} · 尾号 {{ target.id.slice(-6) }} · {{ target.grade }} 年级 · 家长
        {{ target.parentNickname }} · 当前 {{ target.balance }} 分
      </p>
      <p v-else-if="!pending" class="hint">请先在下方孩子列表选中并核对档案。</p>
      <p v-if="pending" style="overflow-wrap: anywhere">
        原操作编号 {{ pending.eventId }} · 孩子 {{ pending.childId }} · {{ pending.amount }} 分
      </p>
      <p v-if="pending && !crediting" role="status">上次发放结果待确认，请用原操作编号核对。</p>
      <div class="form-grid">
        <label>
          孩子 ID
          <input :disabled="crediting || !!pending" v-model="creditForm.childId" list="child-ids" />
          <datalist id="child-ids">
            <option v-for="c in children" :key="c.id" :value="c.id">
              {{ c.nickname }}
            </option>
          </datalist>
        </label>
        <label
          >数量<input
            :disabled="crediting || !!pending"
            ref="creditInput"
            v-model.number="creditForm.amount"
            type="number"
            min="1"
        /></label>
        <label class="full"
          >原因<input :disabled="crediting || !!pending" v-model="creditForm.reason" maxlength="200"
        /></label>
      </div>
      <button
        class="btn"
        type="button"
        @click="doCredit"
        :disabled="
          crediting ||
          (!pending && (!target || loading)) ||
          !creditForm.childId.trim() ||
          !creditForm.reason.trim() ||
          !Number.isSafeInteger(creditForm.amount) ||
          creditForm.amount < 1
        "
      >
        {{ crediting ? '核对中…' : pending ? '核对并完成发放' : '发放积分' }}
      </button>
      <details v-if="target || pending" style="margin-top: 12px">
        <summary>查这位孩子的人工加分记录</summary>
        <div class="toolbar">
          <input aria-label="操作编号" v-model="lookup" placeholder="留空查最近 20 笔" maxlength="200" />
          <button class="btn line" type="button" @click="checkHistory()">只查入账结果</button>
          <input type="date" aria-label="按北京时间查账" v-model="lookupDay" />
          <input
            aria-label="按加分金额"
            v-model.number="lookupAmount"
            placeholder="可选金额"
            type="number"
            min="1"
          />
          <button
            class="btn line"
            type="button"
            v-if="records?.length && next"
            :disabled="lookupNote === '正在核对…'"
            @click="checkHistory(true)"
          >
            更早的记录
          </button>
        </div>
        <p role="status">{{ lookupNote }}</p>
        <p v-for="r in records" :key="r.eventId">
          {{ beijingTime(r.createdAt) }} · 加 {{ r.delta }} 分 · 余额 {{ r.balanceAfter }} · 编号
          {{ r.eventId }}
        </p>
      </details>
    </div>

    <div class="panel" style="margin-bottom: 14px">
      <div class="toolbar">
        <strong>家长</strong><span role="alert" class="err" v-if="parentError">{{ parentError }}</span>
        <input
          aria-label="搜索家长"
          v-model="parentQ"
          placeholder="昵称 / 完整账号标识 / ID"
          @keyup.enter="searchParents"
        />
        <button class="btn ghost sm" type="button" @click="searchParents">搜索</button>
        <span class="hint" role="status">{{
          parentSearching ? '正在查找…' : parentUnsearched ? '输入后请搜索' : '共 ' + parentTotal
        }}</span>
      </div>
      <div class="table-wrap" tabindex="0">
        <table>
          <thead>
            <tr>
              <th>昵称</th>
              <th>账号标识（尾号）</th>
              <th>孩子数</th>
              <th>订单数</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in parents" :key="p.id">
              <td>
                {{ p.nickname }} <small>· 家庭尾号 {{ p.id.slice(-6) }}</small>
              </td>
              <td>{{ p.openid }}</td>
              <td>{{ p.childrenCount }}</td>
              <td>{{ p.ordersCount }}</td>
            </tr>
            <tr v-if="!parents.length && !parentUnsearched && !parentSearching">
              <td colspan="4" class="hint">暂无数据</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="pager">
        <button class="btn ghost sm" type="button" :disabled="parentPage <= 1" @click="changeParentPage(-1)">
          上一页
        </button>
        <span>第 {{ parentPage }} 页</span>
        <button
          class="btn ghost sm"
          type="button"
          :disabled="parentPage * pageSize >= parentTotal"
          @click="changeParentPage(1)"
        >
          下一页
        </button>
      </div>
    </div>

    <div class="panel">
      <div class="toolbar">
        <strong>孩子</strong><span role="alert" class="err" v-if="childError">{{ childError }}</span>
        <input
          aria-label="搜索孩子"
          v-model="childQ"
          placeholder="搜索昵称 / 家长 / ID"
          @keyup.enter="searchChildren"
        />
        <button class="btn ghost sm" type="button" @click="searchChildren">搜索</button>
        <span class="hint">{{
          childSearching ? '正在查找…' : unsearched ? '输入后请搜索' : '共 ' + childTotal
        }}</span>
      </div>
      <div class="table-wrap" tabindex="0">
        <table>
          <thead>
            <tr>
              <th>昵称</th>
              <th>年级</th>
              <th>家长</th>
              <th>积分</th>
              <th>累计学习（已结算组 / 正式词次 / 诊断题）</th>
              <th>ID</th>
              <th v-if="session.isSuper"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="c in children" data-child-row :key="c.id" :class="{ selected: target?.id === c.id }">
              <td>{{ c.nickname }}</td>
              <td>{{ c.grade }}</td>
              <td>{{ c.parentNickname }}</td>
              <td>{{ c.balance }}</td>
              <td>{{ c.sets ?? '—' }} / {{ c.attempts }} / {{ c.diagnostic ?? '—' }}</td>
              <td>{{ c.id }}</td>
              <td v-if="session.isSuper">
                <button
                  class="btn ghost sm"
                  type="button"
                  :disabled="crediting || !!pending"
                  @click="pickChild(c)"
                  :aria-description="c.nickname + ' · 档案尾号 ' + c.id.slice(-6)"
                >
                  选中加分
                </button>
              </td>
            </tr>
            <tr v-if="!children.length && !unsearched && !childSearching">
              <td :colspan="session.isSuper ? 7 : 6" class="hint">暂无数据</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="pager">
        <button class="btn ghost sm" type="button" :disabled="childPage <= 1" @click="changeChildPage(-1)">
          上一页
        </button>
        <span>第 {{ childPage }} 页</span>
        <button
          class="btn ghost sm"
          type="button"
          :disabled="childPage * pageSize >= childTotal"
          @click="changeChildPage(1)"
        >
          下一页
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.receipt {
  padding: 14px;
  border-radius: 14px;
  background: #e5f6ec;
  overflow-wrap: anywhere;
}
tr.selected td {
  background: #e3f5ec;
}
@media (max-width: 680px) {
  .table-wrap:has([data-child-row]) table,
  .table-wrap:has([data-child-row]) tbody {
    display: block;
    width: 100%;
    min-width: 0;
  }
  .table-wrap:has([data-child-row]) thead {
    display: none;
  }
  tr[data-child-row] {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    border-bottom: 2px solid #bfdbd2;
  }
  tr[data-child-row] td {
    white-space: normal;
    overflow-wrap: anywhere;
    text-align: left;
    padding: 8px;
  }
  tr[data-child-row] td:first-child {
    font-weight: bold;
  }
  tr[data-child-row] td:nth-child(2)::after {
    content: ' 年级';
  }
  tr[data-child-row] td:nth-child(3)::before {
    content: '家长 ';
  }
  tr[data-child-row] td:nth-child(4)::after {
    content: ' 分';
  }
  tr[data-child-row] td:nth-child(5),
  tr[data-child-row] td:nth-child(6) {
    grid-column: 1/-1;
  }
  tr[data-child-row] td:nth-child(5)::before {
    content: '组 / 正式 / 诊断　';
  }
  tr[data-child-row] td:nth-child(7) {
    grid-column: 2;
    grid-row: 1;
  }
}
</style>
